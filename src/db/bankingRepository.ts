import crypto from 'node:crypto';
import { and, asc, desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import {
  asientosContables,
  asientosDetalle,
  conciliacionItems,
  conciliacionesBancarias,
  cuentasBancarias,
  extractosBancarios,
  movimientosBancarios,
  planCuentas,
  type MovimientoBancarioTipo,
} from './schema.ts';
import { createAsientoContable, ensurePlanCuentasSeeded } from './accountingRepository.ts';
import { recordAuditEvent } from './erpRepository.ts';
import { parseSafeDateISO, toNumericString } from '../lib/sriValidators.ts';

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export async function listCuentasBancarias(rucAccountId: number) {
  const rows = await db
    .select({
      id: cuentasBancarias.id,
      banco: cuentasBancarias.banco,
      numeroCuenta: cuentasBancarias.numeroCuenta,
      tipoCuenta: cuentasBancarias.tipoCuenta,
      moneda: cuentasBancarias.moneda,
      cuentaContableId: cuentasBancarias.cuentaContableId,
      cuentaContableCodigo: planCuentas.codigo,
      cuentaContableNombre: planCuentas.nombre,
      saldoInicial: cuentasBancarias.saldoInicial,
      activa: cuentasBancarias.activa,
    })
    .from(cuentasBancarias)
    .innerJoin(planCuentas, eq(cuentasBancarias.cuentaContableId, planCuentas.id))
    .where(eq(cuentasBancarias.rucAccountId, rucAccountId))
    .orderBy(asc(cuentasBancarias.banco), asc(cuentasBancarias.numeroCuenta));

  return rows.map((r) => ({ ...r, saldoInicial: Number(r.saldoInicial) }));
}

export async function createCuentaBancaria(
  rucAccountId: number,
  input: {
    banco: string;
    numeroCuenta: string;
    tipoCuenta?: 'CORRIENTE' | 'AHORROS' | 'TARJETA';
    moneda?: string;
    cuentaContableCodigo?: string;
    saldoInicial?: number;
  }
) {
  const banco = typeof input.banco === 'string' ? input.banco.trim().toUpperCase() : '';
  const numeroCuenta = typeof input.numeroCuenta === 'string' ? input.numeroCuenta.trim() : '';
  if (!banco || !numeroCuenta) {
    throw new Error('DATOS_CUENTA_BANCARIA_INVALIDOS: banco y numeroCuenta son requeridos.');
  }
  await ensurePlanCuentasSeeded(rucAccountId);
  const codigo = (typeof input.cuentaContableCodigo === 'string' && input.cuentaContableCodigo.trim()) || '1.01.01.03';
  const [cta] = await db
    .select({ id: planCuentas.id })
    .from(planCuentas)
    .where(and(eq(planCuentas.rucAccountId, rucAccountId), eq(planCuentas.codigo, codigo)))
    .limit(1);
  if (!cta) throw new Error(`CUENTA_CONTABLE_NO_ENCONTRADA:${codigo}`);

  const [saved] = await db
    .insert(cuentasBancarias)
    .values({
      rucAccountId,
      banco,
      numeroCuenta,
      tipoCuenta: input.tipoCuenta || 'CORRIENTE',
      moneda: (typeof input.moneda === 'string' ? input.moneda : 'USD').slice(0, 3).toUpperCase(),
      cuentaContableId: cta.id,
      saldoInicial: toNumericString(Number(input.saldoInicial || 0), 2),
      activa: true,
    })
    .onConflictDoUpdate({
      target: [cuentasBancarias.rucAccountId, cuentasBancarias.banco, cuentasBancarias.numeroCuenta],
      set: {
        cuentaContableId: cta.id,
        tipoCuenta: input.tipoCuenta || 'CORRIENTE',
        saldoInicial: toNumericString(Number(input.saldoInicial || 0), 2),
        activa: true,
        updatedAt: new Date(),
      },
    })
    .returning();

  return { ...saved, saldoInicial: Number(saved.saldoInicial) };
}

export interface BankStatementRowInput {
  fecha: string;
  referencia?: string;
  descripcion: string;
  tipo: MovimientoBancarioTipo;
  monto: number;
}

/** Simple OFX parser for bank statement files (<STMTTRN> blocks). */
export function parseOfxStatementText(ofxText: string): BankStatementRowInput[] {
  const rows: BankStatementRowInput[] = [];
  const blocks = ofxText.split(/<STMTTRN>/i).slice(1);
  for (const blk of blocks) {
    const dt = /<DTPOSTED>(\d{8})/i.exec(blk)?.[1];
    const amtRaw = /<TRNAMT>([+-]?\d+(?:[.,]\d+)?)/i.exec(blk)?.[1];
    const ref = /<FITID>([^<\r\n]+)/i.exec(blk)?.[1]?.trim() || '';
    const memo =
      /<MEMO>([^<\r\n]+)/i.exec(blk)?.[1]?.trim() ||
      /<NAME>([^<\r\n]+)/i.exec(blk)?.[1]?.trim() ||
      'Movimiento bancario OFX';
    if (!dt || !amtRaw) continue;
    const fecha = `${dt.slice(0, 4)}-${dt.slice(4, 6)}-${dt.slice(6, 8)}`;
    const amt = Number(amtRaw.replace(',', '.'));
    if (!Number.isFinite(amt) || amt === 0) continue;
    rows.push({
      fecha,
      referencia: ref,
      descripcion: memo,
      tipo: amt >= 0 ? 'CREDITO' : 'DEBITO',
      monto: Math.abs(round2(amt)),
    });
  }
  return rows;
}

/** Idempotent import of bank statements (CSV/XLSX/OFX parsed rows). */
export async function importExtractoBancario(params: {
  rucAccountId: number;
  cuentaBancariaId: number;
  periodoClave: string;
  formato: 'CSV' | 'XLSX' | 'OFX' | 'MANUAL';
  nombreArchivo: string;
  saldoInicial?: number;
  saldoFinal?: number;
  rawContentForHash?: string;
  movimientos: BankStatementRowInput[];
  actorUserId?: number | null;
}) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(params.periodoClave)) {
    throw new Error('PERIODO_EXTRACTO_INVALIDO');
  }
  const [cta] = await db
    .select()
    .from(cuentasBancarias)
    .where(
      and(
        eq(cuentasBancarias.id, params.cuentaBancariaId),
        eq(cuentasBancarias.rucAccountId, params.rucAccountId)
      )
    )
    .limit(1);
  if (!cta) throw new Error('CUENTA_BANCARIA_NO_ENCONTRADA');

  const validRows = params.movimientos
    .map((m) => ({
      fecha: parseSafeDateISO(m.fecha) || '',
      referencia: (m.referencia || '').trim().slice(0, 100),
      descripcion: (m.descripcion || 'MOVIMIENTO').trim().slice(0, 300),
      tipo: (m.tipo === 'DEBITO' ? 'DEBITO' : 'CREDITO') as MovimientoBancarioTipo,
      monto: round2(Math.abs(Number(m.monto || 0))),
    }))
    .filter((m) => m.fecha && m.monto > 0);

  const hashPayload =
    params.rawContentForHash ||
    JSON.stringify({
      cta: params.cuentaBancariaId,
      periodo: params.periodoClave,
      rows: validRows,
    });
  const fileHashSha256 = crypto.createHash('sha256').update(hashPayload).digest('hex');

  const [existingExtracto] = await db
    .select()
    .from(extractosBancarios)
    .where(
      and(
        eq(extractosBancarios.rucAccountId, params.rucAccountId),
        eq(extractosBancarios.cuentaBancariaId, params.cuentaBancariaId),
        eq(extractosBancarios.fileHashSha256, fileHashSha256)
      )
    )
    .limit(1);

  if (existingExtracto) {
    return {
      duplicatedExtracto: true,
      extracto: existingExtracto,
      insertados: 0,
      duplicados: validRows.length,
    };
  }

  let insertados = 0;
  let duplicados = 0;

  const extracto = await db.transaction(async (tx) => {
    const [ext] = await tx
      .insert(extractosBancarios)
      .values({
        rucAccountId: params.rucAccountId,
        cuentaBancariaId: params.cuentaBancariaId,
        periodoClave: params.periodoClave,
        formato: params.formato,
        nombreArchivo: params.nombreArchivo.slice(0, 200),
        fileHashSha256,
        saldoInicial: toNumericString(Number(params.saldoInicial || 0), 2),
        saldoFinal: toNumericString(Number(params.saldoFinal || 0), 2),
        totalMovimientos: validRows.length,
        createdByUserId: params.actorUserId ?? null,
      })
      .returning();

    for (const m of validRows) {
      const fp = crypto
        .createHash('sha256')
        .update(`${m.fecha}|${m.tipo}|${m.monto.toFixed(2)}|${m.referencia}|${m.descripcion.toUpperCase()}`)
        .digest('hex');

      const inserted = await tx
        .insert(movimientosBancarios)
        .values({
          rucAccountId: params.rucAccountId,
          cuentaBancariaId: params.cuentaBancariaId,
          extractoId: ext.id,
          fecha: m.fecha,
          referencia: m.referencia,
          descripcion: m.descripcion,
          tipo: m.tipo,
          monto: toNumericString(m.monto, 2),
          fingerprintHash: fp,
          estadoConciliacion: 'PENDIENTE',
        })
        .onConflictDoNothing()
        .returning({ id: movimientosBancarios.id });
      if (inserted.length > 0) insertados++;
      else duplicados++;
    }
    return ext;
  });

  await recordAuditEvent({
    actorUserId: params.actorUserId ?? null,
    rucAccountId: params.rucAccountId,
    tabla: 'extractos_bancarios',
    registroId: extracto.id,
    accion: 'INSERT',
    despues: {
      cuentaBancariaId: params.cuentaBancariaId,
      periodoClave: params.periodoClave,
      formato: params.formato,
      insertados,
      duplicados,
    },
  });

  return { duplicatedExtracto: false, extracto, insertados, duplicados };
}

export async function listMovimientosBancarios(
  rucAccountId: number,
  cuentaBancariaId: number,
  periodoClave?: string
) {
  const rows = await db
    .select()
    .from(movimientosBancarios)
    .where(
      and(
        eq(movimientosBancarios.rucAccountId, rucAccountId),
        eq(movimientosBancarios.cuentaBancariaId, cuentaBancariaId)
      )
    )
    .orderBy(asc(movimientosBancarios.fecha), asc(movimientosBancarios.id));

  return rows
    .filter((r) => (!periodoClave ? true : r.fecha.startsWith(periodoClave)))
    .map((r) => ({ ...r, monto: Number(r.monto) }));
}

export async function listConciliacionesBancarias(rucAccountId: number, cuentaBancariaId?: number) {
  const cond = cuentaBancariaId
    ? and(
        eq(conciliacionesBancarias.rucAccountId, rucAccountId),
        eq(conciliacionesBancarias.cuentaBancariaId, cuentaBancariaId)
      )
    : eq(conciliacionesBancarias.rucAccountId, rucAccountId);
  const rows = await db
    .select()
    .from(conciliacionesBancarias)
    .where(cond)
    .orderBy(desc(conciliacionesBancarias.periodoClave), desc(conciliacionesBancarias.id));
  return rows.map((r) => ({
    ...r,
    saldoBanco: Number(r.saldoBanco),
    saldoLibros: Number(r.saldoLibros),
    depositosTransito: Number(r.depositosTransito),
    chequesGiradosNoCobrados: Number(r.chequesGiradosNoCobrados),
    ndNoRegistradas: Number(r.ndNoRegistradas),
    ncNoRegistradas: Number(r.ncNoRegistradas),
    diferencia: Number(r.diferencia),
    cerradaAt: r.cerradaAt ? r.cerradaAt.toISOString() : null,
  }));
}

/** Auto-matches bank movements against book entries (asientos_detalle) by exact amount & date window (+/- 5 days) / ref. */
export async function runAutoConciliacionBancaria(params: {
  rucAccountId: number;
  cuentaBancariaId: number;
  periodoClave: string;
  saldoBancoReportado: number;
  actorUserId?: number | null;
}) {
  const [cta] = await db
    .select()
    .from(cuentasBancarias)
    .where(
      and(
        eq(cuentasBancarias.id, params.cuentaBancariaId),
        eq(cuentasBancarias.rucAccountId, params.rucAccountId)
      )
    )
    .limit(1);
  if (!cta) throw new Error('CUENTA_BANCARIA_NO_ENCONTRADA');

  const [existingConc] = await db
    .select()
    .from(conciliacionesBancarias)
    .where(
      and(
        eq(conciliacionesBancarias.rucAccountId, params.rucAccountId),
        eq(conciliacionesBancarias.cuentaBancariaId, params.cuentaBancariaId),
        eq(conciliacionesBancarias.periodoClave, params.periodoClave)
      )
    )
    .limit(1);
  if (existingConc && (existingConc.estado === 'CERRADA' || existingConc.estado === 'CONCILIADA')) {
    throw new Error(`CONCILIACION_CERRADA: el período ${params.periodoClave} ya está cerrado.`);
  }

  const bankMovs = await db
    .select()
    .from(movimientosBancarios)
    .where(
      and(
        eq(movimientosBancarios.rucAccountId, params.rucAccountId),
        eq(movimientosBancarios.cuentaBancariaId, params.cuentaBancariaId)
      )
    );
  const movsPeriodo = bankMovs.filter((m) => m.fecha.startsWith(params.periodoClave));

  const bookLinesAll = await db
    .select({
      detId: asientosDetalle.id,
      fecha: asientosContables.fecha,
      glosa: asientosContables.glosa,
      debe: asientosDetalle.debe,
      haber: asientosDetalle.haber,
      estado: asientosContables.estado,
    })
    .from(asientosDetalle)
    .innerJoin(asientosContables, eq(asientosDetalle.asientoId, asientosContables.id))
    .where(
      and(
        eq(asientosDetalle.rucAccountId, params.rucAccountId),
        eq(asientosDetalle.cuentaId, cta.cuentaContableId)
      )
    );
  const bookLines = bookLinesAll.filter(
    (b) => b.fecha.startsWith(params.periodoClave) && (b.estado === 'CONTABILIZADO' || b.estado === 'REVERSO')
  );

  const saldoLibros = round2(
    Number(cta.saldoInicial) +
      bookLinesAll
        .filter((b) => b.fecha.slice(0, 7) <= params.periodoClave && (b.estado === 'CONTABILIZADO' || b.estado === 'REVERSO'))
        .reduce((s, b) => s + Number(b.debe) - Number(b.haber), 0)
  );

  const lastDay = `${params.periodoClave}-${String(
    new Date(Date.UTC(Number(params.periodoClave.slice(0, 4)), Number(params.periodoClave.slice(5, 7)), 0)).getUTCDate()
  ).padStart(2, '0')}`;

  let conc = existingConc;
  if (!conc) {
    [conc] = await db
      .insert(conciliacionesBancarias)
      .values({
        rucAccountId: params.rucAccountId,
        cuentaBancariaId: params.cuentaBancariaId,
        periodoClave: params.periodoClave,
        fechaCorte: lastDay,
        saldoBanco: toNumericString(params.saldoBancoReportado, 2),
        saldoLibros: toNumericString(saldoLibros, 2),
        estado: 'BORRADOR',
      })
      .returning();
  }

  const usedBookIds = new Set<number>();
  let matchedCount = 0;
  let ndNoRegistradas = 0;
  let ncNoRegistradas = 0;

  for (const m of movsPeriodo) {
    const movMonto = round2(Number(m.monto));
    const movMs = new Date(`${m.fecha}T00:00:00.000Z`).getTime();
    const match = bookLines.find((b) => {
      if (usedBookIds.has(b.detId)) return false;
      const bMonto = m.tipo === 'CREDITO' ? round2(Number(b.debe)) : round2(Number(b.haber));
      if (Math.abs(bMonto - movMonto) > 0.01) return false;
      const bMs = new Date(`${b.fecha}T00:00:00.000Z`).getTime();
      const diffDays = Math.abs(bMs - movMs) / (1000 * 60 * 60 * 24);
      if (diffDays <= 5) return true;
      if (m.referencia && b.glosa.toUpperCase().includes(m.referencia.toUpperCase())) return true;
      return false;
    });

    if (match) {
      usedBookIds.add(match.detId);
      matchedCount++;
      await db
        .insert(conciliacionItems)
        .values({
          rucAccountId: params.rucAccountId,
          conciliacionId: conc.id,
          movimientoBancarioId: m.id,
          asientoDetalleId: match.detId,
          tipoMatch: 'AUTO',
          monto: toNumericString(movMonto, 2),
          confirmado: true,
        })
        .onConflictDoNothing();
      await db
        .update(movimientosBancarios)
        .set({ estadoConciliacion: 'CONCILIADO' })
        .where(and(eq(movimientosBancarios.id, m.id), eq(movimientosBancarios.rucAccountId, params.rucAccountId)));
    } else {
      if (m.tipo === 'DEBITO') ndNoRegistradas = round2(ndNoRegistradas + movMonto);
      else ncNoRegistradas = round2(ncNoRegistradas + movMonto);
    }
  }

  let depositosTransito = 0;
  let chequesGiradosNoCobrados = 0;
  for (const b of bookLines) {
    if (usedBookIds.has(b.detId)) continue;
    const deb = round2(Number(b.debe));
    const hab = round2(Number(b.haber));
    if (deb > 0) depositosTransito = round2(depositosTransito + deb);
    if (hab > 0) chequesGiradosNoCobrados = round2(chequesGiradosNoCobrados + hab);
  }

  const saldoBancoConciliado = round2(params.saldoBancoReportado + depositosTransito - chequesGiradosNoCobrados);
  const saldoLibrosConciliado = round2(saldoLibros + ncNoRegistradas - ndNoRegistradas);
  const diferencia = round2(saldoBancoConciliado - saldoLibrosConciliado);

  const [updated] = await db
    .update(conciliacionesBancarias)
    .set({
      saldoBanco: toNumericString(params.saldoBancoReportado, 2),
      saldoLibros: toNumericString(saldoLibros, 2),
      depositosTransito: toNumericString(depositosTransito, 2),
      chequesGiradosNoCobrados: toNumericString(chequesGiradosNoCobrados, 2),
      ndNoRegistradas: toNumericString(ndNoRegistradas, 2),
      ncNoRegistradas: toNumericString(ncNoRegistradas, 2),
      diferencia: toNumericString(diferencia, 2),
      updatedAt: new Date(),
    })
    .where(and(eq(conciliacionesBancarias.id, conc.id), eq(conciliacionesBancarias.rucAccountId, params.rucAccountId)))
    .returning();

  return {
    conciliacion: {
      ...updated,
      saldoBanco: Number(updated.saldoBanco),
      saldoLibros: Number(updated.saldoLibros),
      depositosTransito: Number(updated.depositosTransito),
      chequesGiradosNoCobrados: Number(updated.chequesGiradosNoCobrados),
      ndNoRegistradas: Number(updated.ndNoRegistradas),
      ncNoRegistradas: Number(updated.ncNoRegistradas),
      diferencia: Number(updated.diferencia),
    },
    matchedCount,
    totalMovsBanco: movsPeriodo.length,
    totalLineasLibros: bookLines.length,
  };
}

/** Creates a bank ND/NC adjustment journal entry inside an open reconciliation. */
export async function registerBankAdjustmentAsiento(params: {
  rucAccountId: number;
  conciliacionId: number;
  movimientoBancarioId: number;
  cuentaContrapartidaCodigo: string;
  actorUserId?: number | null;
}) {
  const [conc] = await db
    .select()
    .from(conciliacionesBancarias)
    .where(
      and(
        eq(conciliacionesBancarias.id, params.conciliacionId),
        eq(conciliacionesBancarias.rucAccountId, params.rucAccountId)
      )
    )
    .limit(1);
  if (!conc) throw new Error('CONCILIACION_NO_ENCONTRADA');
  if (conc.estado === 'CERRADA' || conc.estado === 'CONCILIADA') {
    throw new Error('CONCILIACION_CERRADA');
  }

  const [mov] = await db
    .select()
    .from(movimientosBancarios)
    .where(
      and(
        eq(movimientosBancarios.id, params.movimientoBancarioId),
        eq(movimientosBancarios.rucAccountId, params.rucAccountId)
      )
    )
    .limit(1);
  if (!mov) throw new Error('MOVIMIENTO_NO_ENCONTRADO');

  const [cta] = await db
    .select({ codigo: planCuentas.codigo })
    .from(cuentasBancarias)
    .innerJoin(planCuentas, eq(cuentasBancarias.cuentaContableId, planCuentas.id))
    .where(
      and(
        eq(cuentasBancarias.id, conc.cuentaBancariaId),
        eq(cuentasBancarias.rucAccountId, params.rucAccountId)
      )
    )
    .limit(1);
  if (!cta) throw new Error('CUENTA_BANCARIA_NO_ENCONTRADA');

  const monto = round2(Number(mov.monto));
  const isNd = mov.tipo === 'DEBITO';
  const lineas = isNd
    ? [
        { cuentaCodigo: params.cuentaContrapartidaCodigo, descripcion: mov.descripcion, debe: monto, haber: 0 },
        { cuentaCodigo: cta.codigo, descripcion: `ND Bancaria ${mov.referencia}`, debe: 0, haber: monto },
      ]
    : [
        { cuentaCodigo: cta.codigo, descripcion: `NC Bancaria ${mov.referencia}`, debe: monto, haber: 0 },
        { cuentaCodigo: params.cuentaContrapartidaCodigo, descripcion: mov.descripcion, debe: 0, haber: monto },
      ];

  const asientoRes = await createAsientoContable(params.rucAccountId, {
    fecha: mov.fecha,
    glosa: `Ajuste bancario (${isNd ? 'ND' : 'NC'}): ${mov.descripcion}`,
    tipoAsiento: 'BANCO',
    origenModulo: 'CONCILIACION',
    origenId: String(mov.id),
    idempotencyKey: `BANCO_AJUSTE:${mov.id}`,
    createdByUserId: params.actorUserId ?? null,
    lineas,
  });

  await db
    .update(movimientosBancarios)
    .set({ estadoConciliacion: 'AJUSTADO', asientoId: asientoRes.asiento.id })
    .where(and(eq(movimientosBancarios.id, mov.id), eq(movimientosBancarios.rucAccountId, params.rucAccountId)));

  await db
    .insert(conciliacionItems)
    .values({
      rucAccountId: params.rucAccountId,
      conciliacionId: conc.id,
      movimientoBancarioId: mov.id,
      tipoMatch: isNd ? 'AJUSTE_ND' : 'AJUSTE_NC',
      monto: toNumericString(monto, 2),
      confirmado: true,
      nota: `Asiento ajuste ${asientoRes.asiento.numero}`,
    })
    .onConflictDoNothing();

  return asientoRes;
}

/** Closes & locks a bank reconciliation period; triggers enforce immutability on movements & items. */
export async function closeConciliacionBancaria(params: {
  rucAccountId: number;
  conciliacionId: number;
  actorUserId?: number | null;
}) {
  const [updated] = await db
    .update(conciliacionesBancarias)
    .set({
      estado: 'CONCILIADA',
      cerradaAt: new Date(),
      cerradaByUserId: params.actorUserId ?? null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(conciliacionesBancarias.id, params.conciliacionId),
        eq(conciliacionesBancarias.rucAccountId, params.rucAccountId)
      )
    )
    .returning();
  if (!updated) throw new Error('CONCILIACION_NO_ENCONTRADA');

  await recordAuditEvent({
    actorUserId: params.actorUserId ?? null,
    rucAccountId: params.rucAccountId,
    tabla: 'conciliaciones_bancarias',
    registroId: updated.id,
    accion: 'CONCILIAR',
    despues: {
      periodoClave: updated.periodoClave,
      cuentaBancariaId: updated.cuentaBancariaId,
      estado: updated.estado,
      diferencia: Number(updated.diferencia),
    },
  });

  return {
    ...updated,
    diferencia: Number(updated.diferencia),
    cerradaAt: updated.cerradaAt ? updated.cerradaAt.toISOString() : null,
  };
}
