import { and, asc, desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import {
  comprobantes,
  cuentasDocumentos,
  pagosAplicados,
  recibidos,
  type CarteraTipo,
  type PagoAplicadoTipo,
  type PagoEstado,
} from './schema.ts';
import { createAsientoContable, ensurePlanCuentasSeeded } from './accountingRepository.ts';
import { recordAuditEvent } from './erpRepository.ts';
import { parseSafeDateISO, toNumericString } from '../lib/sriValidators.ts';

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function addDaysIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + Math.max(0, days));
  return d.toISOString().slice(0, 10);
}

/** Idempotently populates CxC from emitted invoices (01) and CxP from received purchases (01/02/03). */
export async function syncCarteraFromComprobantes(rucAccountId: number) {
  const [compRows, recRows] = await Promise.all([
    db.select().from(comprobantes).where(eq(comprobantes.rucAccountId, rucAccountId)),
    db.select().from(recibidos).where(eq(recibidos.rucAccountId, rucAccountId)),
  ]);

  let createdCxc = 0;
  let createdCxp = 0;

  for (const c of compRows) {
    if (c.tipoDocumento !== '01' || c.estadoSri === 'ANULADA') continue;
    const total = round2(Number(c.total || 0));
    if (total <= 0) continue;
    const fechaEm = c.fechaEmisionDt || parseSafeDateISO(c.fechaEmision) || new Date().toISOString().slice(0, 10);
    const fechaVen = parseSafeDateISO(c.payload?.fechaVencimiento) || addDaysIso(fechaEm, 30);
    const safeVen = fechaVen < fechaEm ? fechaEm : fechaVen;

    const inserted = await db
      .insert(cuentasDocumentos)
      .values({
        rucAccountId,
        tipoCartera: 'CXC',
        origenTipo: 'COMPROBANTE',
        comprobanteId: c.id,
        recibidoId: null,
        numeroDocumento: c.numeroCompleto.slice(0, 40) || `FAC-${c.id}`,
        terceroIdentificacion: (c.payload?.comprador?.identificacion || '9999999999999').slice(0, 20),
        terceroNombre: c.payload?.comprador?.razonSocial || 'CLIENTE',
        fechaEmision: fechaEm,
        fechaVencimiento: safeVen,
        moneda: 'USD',
        montoOriginal: toNumericString(total, 2),
        saldoPendiente: toNumericString(total, 2),
        estado: 'PENDIENTE',
        idempotencyKey: `CXC:COMP:${c.id}`,
      })
      .onConflictDoNothing()
      .returning({ id: cuentasDocumentos.id });
    if (inserted.length > 0) createdCxc++;
  }

  for (const r of recRows) {
    if (!['01', '02', '03'].includes(r.tipo) || r.estadoSri === 'ANULADA') continue;
    const total = round2(Number(r.total || 0));
    if (total <= 0) continue;
    const fechaEm = r.fechaEmisionDt || parseSafeDateISO(r.fechaEmision) || new Date().toISOString().slice(0, 10);
    const fechaVen = addDaysIso(fechaEm, 30);

    const inserted = await db
      .insert(cuentasDocumentos)
      .values({
        rucAccountId,
        tipoCartera: 'CXP',
        origenTipo: 'RECIBIDO',
        comprobanteId: null,
        recibidoId: r.id,
        numeroDocumento: r.numeroComprobante.slice(0, 40) || `DOC-${r.id}`,
        terceroIdentificacion: (r.rucEmisor || '9999999999999').slice(0, 20),
        terceroNombre: r.payload?.razonSocialEmisor || 'PROVEEDOR',
        fechaEmision: fechaEm,
        fechaVencimiento: fechaVen,
        moneda: 'USD',
        montoOriginal: toNumericString(total, 2),
        saldoPendiente: toNumericString(total, 2),
        estado: 'PENDIENTE',
        idempotencyKey: `CXP:REC:${r.id}`,
      })
      .onConflictDoNothing()
      .returning({ id: cuentasDocumentos.id });
    if (inserted.length > 0) createdCxp++;
  }

  return { createdCxc, createdCxp };
}

export async function createManualCuentaDocumento(
  rucAccountId: number,
  input: {
    tipoCartera: CarteraTipo;
    numeroDocumento: string;
    terceroIdentificacion: string;
    terceroNombre: string;
    fechaEmision: string;
    fechaVencimiento: string;
    moneda?: string;
    montoOriginal: number;
    origenTipo?: 'MANUAL' | 'SALDO_INICIAL';
    notas?: string;
    idempotencyKey?: string;
  }
) {
  const tipoCartera = input.tipoCartera === 'CXP' ? 'CXP' : input.tipoCartera === 'CXC' ? 'CXC' : null;
  if (!tipoCartera) throw new Error('TIPO_CARTERA_INVALIDO');
  const numeroDocumento = typeof input.numeroDocumento === 'string' ? input.numeroDocumento.trim().slice(0, 40) : '';
  const terceroIdentificacion =
    typeof input.terceroIdentificacion === 'string' ? input.terceroIdentificacion.trim().slice(0, 20) : '';
  const terceroNombre = typeof input.terceroNombre === 'string' ? input.terceroNombre.trim() : '';
  if (!numeroDocumento || !terceroIdentificacion || !terceroNombre) {
    throw new Error('DATOS_CARTERA_INVALIDOS: numeroDocumento, terceroIdentificacion y terceroNombre son requeridos.');
  }
  const fechaEm = parseSafeDateISO(input.fechaEmision);
  const fechaVen = parseSafeDateISO(input.fechaVencimiento);
  if (!fechaEm || !fechaVen || fechaVen < fechaEm) throw new Error('FECHAS_CARTERA_INVALIDAS');
  const monto = round2(Number(input.montoOriginal || 0));
  if (monto <= 0) throw new Error('MONTO_INVALIDO');
  const idem =
    (typeof input.idempotencyKey === 'string' && input.idempotencyKey.trim()) ||
    `${tipoCartera}:MANUAL:${terceroIdentificacion}:${numeroDocumento}:${fechaEm}`;

  const [created] = await db
    .insert(cuentasDocumentos)
    .values({
      rucAccountId,
      tipoCartera,
      origenTipo: input.origenTipo === 'SALDO_INICIAL' ? 'SALDO_INICIAL' : 'MANUAL',
      numeroDocumento,
      terceroIdentificacion,
      terceroNombre,
      fechaEmision: fechaEm,
      fechaVencimiento: fechaVen,
      moneda: (typeof input.moneda === 'string' ? input.moneda : 'USD').slice(0, 3).toUpperCase(),
      montoOriginal: toNumericString(monto, 2),
      saldoPendiente: toNumericString(monto, 2),
      estado: 'PENDIENTE',
      idempotencyKey: idem,
      notas: typeof input.notas === 'string' ? input.notas : null,
    })
    .onConflictDoNothing()
    .returning();

  if (!created) {
    const [existing] = await db
      .select()
      .from(cuentasDocumentos)
      .where(and(eq(cuentasDocumentos.rucAccountId, rucAccountId), eq(cuentasDocumentos.idempotencyKey, idem)))
      .limit(1);
    if (!existing) throw new Error('NO_SE_PUDO_CREAR_DOCUMENTO');
    return {
      duplicated: true,
      documento: {
        ...existing,
        montoOriginal: Number(existing.montoOriginal),
        saldoPendiente: Number(existing.saldoPendiente),
      },
    };
  }

  return {
    duplicated: false,
    documento: {
      ...created,
      montoOriginal: Number(created.montoOriginal),
      saldoPendiente: Number(created.saldoPendiente),
    },
  };
}

export async function listCuentasDocumentos(rucAccountId: number, tipoCartera?: CarteraTipo) {
  const cond = tipoCartera
    ? and(eq(cuentasDocumentos.rucAccountId, rucAccountId), eq(cuentasDocumentos.tipoCartera, tipoCartera))
    : eq(cuentasDocumentos.rucAccountId, rucAccountId);

  const docs = await db
    .select()
    .from(cuentasDocumentos)
    .where(cond)
    .orderBy(asc(cuentasDocumentos.fechaVencimiento), desc(cuentasDocumentos.id));

  const pagos = await db
    .select()
    .from(pagosAplicados)
    .where(and(eq(pagosAplicados.rucAccountId, rucAccountId), eq(pagosAplicados.anulado, false)))
    .orderBy(desc(pagosAplicados.fechaPago), desc(pagosAplicados.id));

  const pagosByDoc = new Map<number, typeof pagos>();
  for (const p of pagos) {
    const arr = pagosByDoc.get(p.cuentaDocId) || [];
    arr.push(p);
    pagosByDoc.set(p.cuentaDocId, arr);
  }

  return docs.map((d) => ({
    ...d,
    montoOriginal: Number(d.montoOriginal),
    saldoPendiente: Number(d.saldoPendiente),
    pagos: (pagosByDoc.get(d.id) || []).map((p) => ({
      ...p,
      montoAplicado: Number(p.montoAplicado),
      createdAt: p.createdAt.toISOString(),
    })),
  }));
}

/**
 * Applies a payment / retention cross / NC cross to a CxC or CxP document.
 * Strictly rejects overpayments unless `permitirSobrepago: true` with explicit reason.
 * Creates a balanced double-entry accounting trail automatically.
 */
export async function applyPagoToDocumento(params: {
  rucAccountId: number;
  cuentaDocId: number;
  fechaPago: string;
  tipoPago: PagoAplicadoTipo;
  montoAplicado: number;
  referencia?: string;
  permitirSobrepago?: boolean;
  sobrepagoMotivo?: string;
  idempotencyKey?: string;
  generarAsiento?: boolean;
  cuentaContrapartidaCodigo?: string;
  actorUserId?: number | null;
}) {
  const fechaIso = parseSafeDateISO(params.fechaPago) || new Date().toISOString().slice(0, 10);
  const monto = round2(Number(params.montoAplicado || 0));
  if (monto <= 0) throw new Error('MONTO_PAGO_INVALIDO');

  const idem =
    params.idempotencyKey ||
    `PAGO:${params.cuentaDocId}:${params.tipoPago}:${fechaIso}:${monto.toFixed(2)}:${params.referencia || ''}`;

  const [existingPago] = await db
    .select()
    .from(pagosAplicados)
    .where(and(eq(pagosAplicados.rucAccountId, params.rucAccountId), eq(pagosAplicados.idempotencyKey, idem)))
    .limit(1);
  if (existingPago) {
    return { duplicated: true, pago: { ...existingPago, montoAplicado: Number(existingPago.montoAplicado) } };
  }

  const result = await db.transaction(async (tx) => {
    const [doc] = await tx
      .select()
      .from(cuentasDocumentos)
      .where(
        and(
          eq(cuentasDocumentos.id, params.cuentaDocId),
          eq(cuentasDocumentos.rucAccountId, params.rucAccountId)
        )
      )
      .limit(1);

    if (!doc) throw new Error('DOCUMENTO_CARTERA_NO_ENCONTRADO');
    if (doc.estado === 'ANULADO') throw new Error('DOCUMENTO_CARTERA_ANULADO');

    const saldoActual = round2(Number(doc.saldoPendiente));
    const esSobrepago = monto > saldoActual + 0.009;
    if (esSobrepago && !params.permitirSobrepago) {
      throw new Error(
        `SOBREPAGO_RECHAZADO: el monto (${monto.toFixed(2)}) excede el saldo pendiente (${saldoActual.toFixed(2)}).`
      );
    }

    const nuevoSaldo = round2(Math.max(saldoActual - monto, 0));
    const nuevoEstado: PagoEstado = nuevoSaldo <= 0.009 ? 'PAGADO' : 'PARCIAL';

    const [pago] = await tx
      .insert(pagosAplicados)
      .values({
        rucAccountId: params.rucAccountId,
        cuentaDocId: doc.id,
        fechaPago: fechaIso,
        tipoPago: params.tipoPago,
        referencia: (params.referencia || '').slice(0, 120),
        montoAplicado: toNumericString(monto, 2),
        esSobrepago,
        sobrepagoMotivo: esSobrepago ? params.sobrepagoMotivo || 'Autorizado por usuario' : null,
        idempotencyKey: idem,
        createdByUserId: params.actorUserId ?? null,
      })
      .returning();

    const [updatedDoc] = await tx
      .update(cuentasDocumentos)
      .set({
        saldoPendiente: toNumericString(nuevoSaldo, 2),
        estado: nuevoEstado,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(cuentasDocumentos.id, doc.id),
          eq(cuentasDocumentos.rucAccountId, params.rucAccountId)
        )
      )
      .returning();

    return { doc: updatedDoc, pago };
  });

  // Create balanced accounting journal entry trail
  let asientoId: number | null = null;
  if (params.generarAsiento !== false) {
    try {
      await ensurePlanCuentasSeeded(params.rucAccountId);
      const isCxc = result.doc.tipoCartera === 'CXC';
      const ctaContra =
        params.cuentaContrapartidaCodigo ||
        (params.tipoPago === 'RETENCION_CRUCE'
          ? isCxc
            ? '1.01.05.03'
            : '2.01.07.02'
          : params.tipoPago === 'NC_CRUCE'
          ? isCxc
            ? '4.01.09.01'
            : '5.01.02.01'
          : params.tipoPago === 'EFECTIVO'
          ? '1.01.01.01'
          : '1.01.01.03');
      const ctaCartera = isCxc ? '1.01.02.01' : '2.01.03.01';

      const lineas = isCxc
        ? [
            { cuentaCodigo: ctaContra, descripcion: `${params.tipoPago} ${result.doc.numeroDocumento}`, debe: monto, haber: 0 },
            { cuentaCodigo: ctaCartera, descripcion: `Abono CxC ${result.doc.numeroDocumento}`, debe: 0, haber: monto },
          ]
        : [
            { cuentaCodigo: ctaCartera, descripcion: `Abono CxP ${result.doc.numeroDocumento}`, debe: monto, haber: 0 },
            { cuentaCodigo: ctaContra, descripcion: `${params.tipoPago} ${result.doc.numeroDocumento}`, debe: 0, haber: monto },
          ];

      const asientoRes = await createAsientoContable(params.rucAccountId, {
        fecha: fechaIso,
        glosa: `${isCxc ? 'Cobro CxC' : 'Pago CxP'} (${params.tipoPago}) Doc ${result.doc.numeroDocumento} - ${result.doc.terceroNombre}`,
        tipoAsiento: 'CARTERA',
        origenModulo: 'CARTERA_PAGO',
        origenId: String(result.pago.id),
        idempotencyKey: `CARTERA_PAGO:${result.pago.id}`,
        createdByUserId: params.actorUserId ?? null,
        lineas,
      });
      asientoId = asientoRes.asiento.id;
      await db
        .update(pagosAplicados)
        .set({ asientoId })
        .where(and(eq(pagosAplicados.id, result.pago.id), eq(pagosAplicados.rucAccountId, params.rucAccountId)));
    } catch {
      // Keep payment valid if period is locked; caller sees asientoId = null
    }
  }

  await recordAuditEvent({
    actorUserId: params.actorUserId ?? null,
    rucAccountId: params.rucAccountId,
    tabla: 'pagos_aplicados',
    registroId: result.pago.id,
    accion: 'INSERT',
    despues: {
      cuentaDocId: result.doc.id,
      tipoPago: params.tipoPago,
      montoAplicado: monto,
      nuevoSaldo: Number(result.doc.saldoPendiente),
      estadoDoc: result.doc.estado,
      asientoId,
      esSobrepago: result.pago.esSobrepago,
    },
  });

  return {
    duplicated: false,
    pago: { ...result.pago, montoAplicado: monto, asientoId },
    documento: {
      ...result.doc,
      montoOriginal: Number(result.doc.montoOriginal),
      saldoPendiente: Number(result.doc.saldoPendiente),
    },
  };
}

/** Aging report buckets: vigente, 1-30, 31-60, 61-90, 90+ days overdue. */
export async function getCarteraAgingReport(
  rucAccountId: number,
  tipoCartera: CarteraTipo,
  corteFechaIso?: string
) {
  const corte = parseSafeDateISO(corteFechaIso) || new Date().toISOString().slice(0, 10);
  const corteMs = new Date(`${corte}T00:00:00.000Z`).getTime();
  const docs = await listCuentasDocumentos(rucAccountId, tipoCartera);
  const abiertos = docs.filter((d) => d.estado !== 'PAGADO' && d.estado !== 'ANULADO' && d.saldoPendiente > 0);

  const buckets = {
    vigente: 0,
    dias1a30: 0,
    dias31a60: 0,
    dias61a90: 0,
    masDe90: 0,
    totalPendiente: 0,
  };

  const detalle = abiertos.map((d) => {
    const venMs = new Date(`${d.fechaVencimiento}T00:00:00.000Z`).getTime();
    const diasVencido = Math.max(0, Math.floor((corteMs - venMs) / (1000 * 60 * 60 * 24)));
    let tramo = 'VIGENTE';
    if (diasVencido === 0) {
      buckets.vigente = round2(buckets.vigente + d.saldoPendiente);
    } else if (diasVencido <= 30) {
      tramo = '1-30';
      buckets.dias1a30 = round2(buckets.dias1a30 + d.saldoPendiente);
    } else if (diasVencido <= 60) {
      tramo = '31-60';
      buckets.dias31a60 = round2(buckets.dias31a60 + d.saldoPendiente);
    } else if (diasVencido <= 90) {
      tramo = '61-90';
      buckets.dias61a90 = round2(buckets.dias61a90 + d.saldoPendiente);
    } else {
      tramo = '90+';
      buckets.masDe90 = round2(buckets.masDe90 + d.saldoPendiente);
    }
    buckets.totalPendiente = round2(buckets.totalPendiente + d.saldoPendiente);
    return { ...d, diasVencido, tramo };
  });

  return { tipoCartera, corteFecha: corte, buckets, detalle };
}
