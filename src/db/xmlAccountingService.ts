import crypto from 'node:crypto';
import { and, asc, desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import {
  comprobantes,
  importBatches,
  recibidos,
  reglasContables,
  type ImportBatchTipo,
  type ReglaAmbito,
} from './schema.ts';
import { createAsientoContable, ensurePlanCuentasSeeded } from './accountingRepository.ts';
import { recordAuditEvent } from './erpRepository.ts';

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export async function listReglasContables(rucAccountId: number) {
  const rows = await db
    .select()
    .from(reglasContables)
    .where(eq(reglasContables.rucAccountId, rucAccountId))
    .orderBy(asc(reglasContables.prioridad), asc(reglasContables.id));
  return rows.map((r) => ({
    ...r,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }));
}

export async function upsertReglaContable(
  rucAccountId: number,
  input: {
    id?: number;
    nombre: string;
    prioridad?: number;
    ambito: ReglaAmbito;
    rucContraparte?: string | null;
    codigoProducto?: string | null;
    sustentoTributario?: string | null;
    ivaCodigo?: string | null;
    codigoRetencion?: string | null;
    cuentaDebeCodigo: string;
    cuentaHaberCodigo: string;
    activa?: boolean;
  }
) {
  const nombre = typeof input.nombre === 'string' ? input.nombre.trim() : '';
  const cuentaDebeCodigo = typeof input.cuentaDebeCodigo === 'string' ? input.cuentaDebeCodigo.trim() : '';
  const cuentaHaberCodigo = typeof input.cuentaHaberCodigo === 'string' ? input.cuentaHaberCodigo.trim() : '';
  if (!nombre || !cuentaDebeCodigo || !cuentaHaberCodigo) {
    throw new Error('DATOS_REGLA_INVALIDOS: nombre, cuentaDebeCodigo y cuentaHaberCodigo son requeridos.');
  }
  const rucContraparte = typeof input.rucContraparte === 'string' ? input.rucContraparte.trim() || null : null;
  const codigoProducto = typeof input.codigoProducto === 'string' ? input.codigoProducto.trim() || null : null;
  const sustentoTributario = typeof input.sustentoTributario === 'string' ? input.sustentoTributario.trim() || null : null;
  const ivaCodigo = typeof input.ivaCodigo === 'string' ? input.ivaCodigo.trim() || null : null;
  const codigoRetencion = typeof input.codigoRetencion === 'string' ? input.codigoRetencion.trim() || null : null;

  if (input.id) {
    const [updated] = await db
      .update(reglasContables)
      .set({
        nombre,
        prioridad: Number(input.prioridad || 100),
        ambito: input.ambito,
        rucContraparte,
        codigoProducto,
        sustentoTributario,
        ivaCodigo,
        codigoRetencion,
        cuentaDebeCodigo,
        cuentaHaberCodigo,
        activa: input.activa !== false,
        updatedAt: new Date(),
      })
      .where(and(eq(reglasContables.id, input.id), eq(reglasContables.rucAccountId, rucAccountId)))
      .returning();
    if (!updated) throw new Error('REGLA_NO_ENCONTRADA');
    return updated;
  }

  const [created] = await db
    .insert(reglasContables)
    .values({
      rucAccountId,
      nombre,
      prioridad: Number(input.prioridad || 100),
      ambito: input.ambito,
      rucContraparte,
      codigoProducto,
      sustentoTributario,
      ivaCodigo,
      codigoRetencion,
      cuentaDebeCodigo,
      cuentaHaberCodigo,
      activa: input.activa !== false,
    })
    .returning();
  return created;
}

export async function deleteReglaContable(rucAccountId: number, id: number): Promise<boolean> {
  const deleted = await db
    .delete(reglasContables)
    .where(and(eq(reglasContables.id, id), eq(reglasContables.rucAccountId, rucAccountId)))
    .returning({ id: reglasContables.id });
  return deleted.length > 0;
}

export async function listImportBatches(rucAccountId: number, limit = 40) {
  const rows = await db
    .select()
    .from(importBatches)
    .where(eq(importBatches.rucAccountId, rucAccountId))
    .orderBy(desc(importBatches.createdAt), desc(importBatches.id))
    .limit(Math.min(Math.max(limit, 1), 100));
  return rows.map((r) => ({
    ...r,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }));
}

export interface PreviewAsientoCandidate {
  idempotencyKey: string;
  origenModulo: string;
  origenId: string;
  fecha: string;
  glosa: string;
  totalDebe: number;
  totalHaber: number;
  cuadrado: boolean;
  descuadre: number;
  lineas: Array<{ cuentaCodigo: string; descripcion: string; debe: number; haber: number }>;
}

function matchRegla(
  reglas: (typeof reglasContables.$inferSelect)[],
  ctx: {
    ambito: ReglaAmbito;
    rucContraparte?: string | null;
    sustentoTributario?: string | null;
    ivaCodigo?: string | null;
    codigoRetencion?: string | null;
  }
) {
  for (const r of reglas) {
    if (!r.activa || r.ambito !== ctx.ambito) continue;
    if (r.rucContraparte && r.rucContraparte !== ctx.rucContraparte) continue;
    if (r.sustentoTributario && r.sustentoTributario !== ctx.sustentoTributario) continue;
    if (r.ivaCodigo && r.ivaCodigo !== ctx.ivaCodigo) continue;
    if (r.codigoRetencion && r.codigoRetencion !== ctx.codigoRetencion) continue;
    return r;
  }
  return null;
}

/**
 * Generates an idempotent preview of automatic journal entries from stored
 * comprobantes (ventas) and recibidos (compras/retenciones), highlighting any imbalance.
 */
export async function previewAndCommitXmlAccountingBatch(params: {
  rucAccountId: number;
  tipo: ImportBatchTipo;
  nombreArchivo: string;
  rawPayloadForHash?: string;
  periodoClave?: string;
  commit?: boolean;
  actorUserId?: number | null;
}) {
  await ensurePlanCuentasSeeded(params.rucAccountId);
  const reglas = await db
    .select()
    .from(reglasContables)
    .where(and(eq(reglasContables.rucAccountId, params.rucAccountId), eq(reglasContables.activa, true)))
    .orderBy(asc(reglasContables.prioridad));

  const [compRows, recRows] = await Promise.all([
    db.select().from(comprobantes).where(eq(comprobantes.rucAccountId, params.rucAccountId)),
    db.select().from(recibidos).where(eq(recibidos.rucAccountId, params.rucAccountId)),
  ]);

  const filterPeriodo = params.periodoClave?.trim();
  const candidates: PreviewAsientoCandidate[] = [];

  for (const c of compRows) {
    if (c.estadoSri === 'ANULADA' || c.tipoDocumento !== '01') continue;
    const fecha = c.fechaEmisionDt || c.fechaEmision.slice(0, 10);
    if (filterPeriodo && !fecha.startsWith(filterPeriodo)) continue;
    const sub0 = round2(Number(c.subtotalNoIva || 0));
    const subIva = round2(Number(c.subtotalIva || 0));
    const iva = round2(Number(c.montoIva || 0));
    const total = round2(Number(c.total || 0));
    if (total <= 0) continue;

    const r = matchRegla(reglas, {
      ambito: 'VENTA',
      rucContraparte: c.payload?.comprador?.identificacion || null,
    });
    const ctaCxc = r?.cuentaDebeCodigo || '1.01.02.01';
    const ctaIngreso = r?.cuentaHaberCodigo || '4.01.01.01';

    const lineas: PreviewAsientoCandidate['lineas'] = [
      { cuentaCodigo: ctaCxc, descripcion: `CxC ${c.numeroCompleto}`, debe: total, haber: 0 },
    ];
    if (subIva > 0) {
      lineas.push({ cuentaCodigo: ctaIngreso, descripcion: `Venta gravada ${c.numeroCompleto}`, debe: 0, haber: subIva });
    }
    if (sub0 > 0) {
      lineas.push({ cuentaCodigo: '4.01.01.02', descripcion: `Venta 0% ${c.numeroCompleto}`, debe: 0, haber: sub0 });
    }
    if (iva > 0) {
      lineas.push({ cuentaCodigo: '2.01.07.01', descripcion: `IVA venta ${c.numeroCompleto}`, debe: 0, haber: iva });
    }
    const tDebe = round2(lineas.reduce((s, l) => s + l.debe, 0));
    const tHaber = round2(lineas.reduce((s, l) => s + l.haber, 0));
    const descuadre = round2(tDebe - tHaber);
    candidates.push({
      idempotencyKey: `AUTO_VENTA:${c.id}:${c.claveAcceso || c.numeroCompleto}`,
      origenModulo: 'XML_VENTA',
      origenId: String(c.id),
      fecha,
      glosa: `Venta Factura ${c.numeroCompleto} - ${c.payload?.comprador?.razonSocial || ''}`.trim(),
      totalDebe: tDebe,
      totalHaber: tHaber,
      cuadrado: Math.abs(descuadre) < 0.01,
      descuadre,
      lineas,
    });
  }

  for (const rc of recRows) {
    if (rc.estadoSri === 'ANULADA' || !['01', '02', '03'].includes(rc.tipo)) continue;
    const fecha = rc.fechaEmisionDt || rc.fechaEmision.slice(0, 10);
    if (filterPeriodo && !fecha.startsWith(filterPeriodo)) continue;
    const base = round2(Number(rc.subtotalNoIva || 0) + Number(rc.subtotalIva || 0));
    const iva = round2(Number(rc.montoIva || 0));
    const total = round2(Number(rc.total || 0));
    if (total <= 0) continue;

    const r = matchRegla(reglas, {
      ambito: 'COMPRA',
      rucContraparte: rc.rucEmisor || null,
      sustentoTributario: rc.sustentoTributario || null,
    });
    const esGastoDirecto = rc.sustentoTributario === '02' || rc.sustentoTributario === '07';
    const ctaBase = r?.cuentaDebeCodigo || (esGastoDirecto ? '6.01.10.01' : '5.01.02.01');
    const ctaCxp = r?.cuentaHaberCodigo || '2.01.03.01';

    const lineas: PreviewAsientoCandidate['lineas'] = [
      { cuentaCodigo: ctaBase, descripcion: `Compra ${rc.numeroComprobante}`, debe: base, haber: 0 },
    ];
    if (iva > 0) {
      lineas.push({
        cuentaCodigo: esGastoDirecto ? '6.01.09.01' : '1.01.05.01',
        descripcion: `IVA compra ${rc.numeroComprobante}`,
        debe: iva,
        haber: 0,
      });
    }
    lineas.push({ cuentaCodigo: ctaCxp, descripcion: `CxP ${rc.numeroComprobante}`, debe: 0, haber: total });

    const tDebe = round2(lineas.reduce((s, l) => s + l.debe, 0));
    const tHaber = round2(lineas.reduce((s, l) => s + l.haber, 0));
    const descuadre = round2(tDebe - tHaber);
    candidates.push({
      idempotencyKey: `AUTO_COMPRA:${rc.id}:${rc.claveAcceso || rc.numeroComprobante}`,
      origenModulo: 'XML_COMPRA',
      origenId: String(rc.id),
      fecha,
      glosa: `Compra Doc ${rc.numeroComprobante} - ${rc.payload?.razonSocialEmisor || ''}`.trim(),
      totalDebe: tDebe,
      totalHaber: tHaber,
      cuadrado: Math.abs(descuadre) < 0.01,
      descuadre,
      lineas,
    });
  }

  const hashInput =
    params.rawPayloadForHash ||
    JSON.stringify({
      tipo: params.tipo,
      periodo: filterPeriodo || 'ALL',
      keys: candidates.map((c) => c.idempotencyKey).sort(),
    });
  const fileHashSha256 = crypto.createHash('sha256').update(hashInput).digest('hex');

  const descuadrados = candidates.filter((c) => !c.cuadrado);
  let procesados = 0;
  let duplicados = 0;
  const erroresDetalle: string[] = [];

  if (params.commit) {
    for (const cand of candidates) {
      if (!cand.cuadrado) {
        erroresDetalle.push(`Descuadre en ${cand.glosa}: dif=${cand.descuadre.toFixed(2)}`);
        continue;
      }
      try {
        const res = await createAsientoContable(params.rucAccountId, {
          fecha: cand.fecha,
          glosa: cand.glosa,
          tipoAsiento: 'AUTOMATICO',
          origenModulo: cand.origenModulo,
          origenId: cand.origenId,
          idempotencyKey: cand.idempotencyKey,
          createdByUserId: params.actorUserId ?? null,
          lineas: cand.lineas,
        });
        if (res.duplicated) duplicados++;
        else procesados++;
      } catch (err) {
        erroresDetalle.push(`${cand.glosa}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  const estado = params.commit
    ? erroresDetalle.length > 0 && procesados === 0
      ? 'ERROR'
      : 'CONTABILIZADO'
    : 'PREVIEW';

  const [batch] = await db
    .insert(importBatches)
    .values({
      rucAccountId: params.rucAccountId,
      tipo: params.tipo,
      nombreArchivo: params.nombreArchivo.slice(0, 200),
      fileHashSha256,
      totalRegistros: candidates.length,
      procesados,
      duplicados,
      errores: erroresDetalle.length + (params.commit ? 0 : descuadrados.length),
      estado,
      resumenJson: {
        periodoClave: filterPeriodo || null,
        descuadradosCount: descuadrados.length,
        erroresDetalle,
      },
      createdByUserId: params.actorUserId ?? null,
    })
    .onConflictDoUpdate({
      target: [importBatches.rucAccountId, importBatches.tipo, importBatches.fileHashSha256],
      set: {
        procesados: params.commit ? procesados : undefined,
        duplicados: params.commit ? duplicados : undefined,
        errores: erroresDetalle.length + (params.commit ? 0 : descuadrados.length),
        estado,
        resumenJson: {
          periodoClave: filterPeriodo || null,
          descuadradosCount: descuadrados.length,
          erroresDetalle,
          reprocessedAt: new Date().toISOString(),
        },
        updatedAt: new Date(),
      },
    })
    .returning();

  if (params.commit) {
    await recordAuditEvent({
      actorUserId: params.actorUserId ?? null,
      rucAccountId: params.rucAccountId,
      tabla: 'import_batches',
      registroId: batch.id,
      accion: 'INSERT',
      despues: {
        tipo: batch.tipo,
        procesados,
        duplicados,
        errores: erroresDetalle.length,
        fileHashSha256,
      },
    });
  }

  return {
    batch,
    preview: candidates,
    summary: {
      total: candidates.length,
      cuadrados: candidates.length - descuadrados.length,
      descuadrados: descuadrados.length,
      procesados,
      duplicados,
      errores: erroresDetalle.length,
      erroresDetalle,
    },
  };
}
