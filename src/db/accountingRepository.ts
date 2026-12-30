import { and, asc, desc, eq, gte, lte, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  asientosContables,
  asientosDetalle,
  periodosContables,
  planCuentas,
  rubrosNomina,
  type AsientoEstado,
  type CuentaGrupo,
  type CuentaNaturaleza,
  type PeriodoContableEstado,
  type RubroNominaTipo,
} from './schema.ts';
import { DEFAULT_NIIF_ACCOUNTS } from '../data/niifChartOfAccounts.ts';
import { recordAuditEvent } from './erpRepository.ts';
import { parseSafeDateISO, toNumericString } from '../lib/sriValidators.ts';

export const DEFAULT_RUBROS_NOMINA_ECUADOR: Array<{
  codigo: string;
  nombre: string;
  tipo: RubroNominaTipo;
  porcentaje: string;
  esIess: boolean;
  gravableIess: boolean;
  cuentaDebeCodigo: string | null;
  cuentaHaberCodigo: string | null;
}> = [
  { codigo: 'SUELDO', nombre: 'Sueldo unificado', tipo: 'INGRESO', porcentaje: '0.000', esIess: false, gravableIess: true, cuentaDebeCodigo: '6.01.01.01', cuentaHaberCodigo: '2.01.07.06' },
  { codigo: 'HE_50', nombre: 'Horas suplementarias (50%)', tipo: 'INGRESO', porcentaje: '50.000', esIess: false, gravableIess: true, cuentaDebeCodigo: '6.01.01.01', cuentaHaberCodigo: '2.01.07.06' },
  { codigo: 'HE_100', nombre: 'Horas extraordinarias (100%)', tipo: 'INGRESO', porcentaje: '100.000', esIess: false, gravableIess: true, cuentaDebeCodigo: '6.01.01.01', cuentaHaberCodigo: '2.01.07.06' },
  { codigo: 'IESS_PERS', nombre: 'Aporte personal IESS (9.45%)', tipo: 'APORTE_PERSONAL', porcentaje: '9.450', esIess: true, gravableIess: false, cuentaDebeCodigo: '2.01.07.06', cuentaHaberCodigo: '2.01.07.05' },
  { codigo: 'IESS_PAT', nombre: 'Aporte patronal IESS + SECAP + IECE (12.15%)', tipo: 'APORTE_PATRONAL', porcentaje: '12.150', esIess: true, gravableIess: false, cuentaDebeCodigo: '6.01.01.02', cuentaHaberCodigo: '2.01.07.05' },
  { codigo: 'PROV_XIII', nombre: 'Provisión Décimo Tercero (1/12)', tipo: 'PROVISION', porcentaje: '8.333', esIess: false, gravableIess: false, cuentaDebeCodigo: '6.01.01.01', cuentaHaberCodigo: '2.01.07.07' },
  { codigo: 'PROV_XIV', nombre: 'Provisión Décimo Cuarto (SBU/12)', tipo: 'PROVISION', porcentaje: '0.000', esIess: false, gravableIess: false, cuentaDebeCodigo: '6.01.01.01', cuentaHaberCodigo: '2.01.07.07' },
  { codigo: 'PROV_VAC', nombre: 'Provisión Vacaciones (1/24)', tipo: 'PROVISION', porcentaje: '4.167', esIess: false, gravableIess: false, cuentaDebeCodigo: '6.01.01.01', cuentaHaberCodigo: '2.01.07.07' },
  { codigo: 'PROV_FR', nombre: 'Fondos de reserva IESS (8.33%)', tipo: 'PROVISION', porcentaje: '8.333', esIess: true, gravableIess: false, cuentaDebeCodigo: '6.01.01.01', cuentaHaberCodigo: '2.01.07.05' },
];

export async function ensureRubrosNominaBaseSeeded(rucAccountId: number): Promise<number> {
  let inserted = 0;
  for (const r of DEFAULT_RUBROS_NOMINA_ECUADOR) {
    const res = await db
      .insert(rubrosNomina)
      .values({
        rucAccountId,
        codigo: r.codigo,
        nombre: r.nombre,
        tipo: r.tipo,
        porcentaje: r.porcentaje,
        montoFijo: '0.00',
        esIess: r.esIess,
        gravableIess: r.gravableIess,
        cuentaDebeCodigo: r.cuentaDebeCodigo,
        cuentaHaberCodigo: r.cuentaHaberCodigo,
        esSistema: true,
        activo: true,
      })
      .onConflictDoNothing()
      .returning({ id: rubrosNomina.id });
    if (res.length > 0) inserted++;
  }
  return inserted;
}

function getGuayaquilCurrentAndNextMonthDates(): string[] {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Guayaquil',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = Number(parts.find((p) => p.type === 'year')?.value || new Date().getUTCFullYear());
  const m = Number(parts.find((p) => p.type === 'month')?.value || new Date().getUTCMonth() + 1);
  const curr = `${y}-${String(m).padStart(2, '0')}-01`;
  const nextY = m === 12 ? y + 1 : y;
  const nextM = m === 12 ? 1 : m + 1;
  const next = `${nextY}-${String(nextM).padStart(2, '0')}-01`;
  return [curr, next];
}

/**
 * Idempotently provisions default Ecuador NIIF chart of accounts, open accounting
 * periods (current + next month in America/Guayaquil), and base payroll items.
 */
export async function provisionTenantAccountingDefaults(rucAccountId: number): Promise<{
  cuentasInserted: number;
  periodosOpened: string[];
  rubrosInserted: number;
}> {
  const cuentasInserted = await ensurePlanCuentasSeeded(rucAccountId);
  const fechas = getGuayaquilCurrentAndNextMonthDates();
  const periodosOpened: string[] = [];
  for (const f of fechas) {
    const p = await ensurePeriodoForDate(rucAccountId, f);
    if (p) periodosOpened.push(p.periodoClave);
  }
  const rubrosInserted = await ensureRubrosNominaBaseSeeded(rucAccountId);
  return { cuentasInserted, periodosOpened, rubrosInserted };
}

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function inferNivel(codigo: string): number {
  return Math.min(Math.max(codigo.split('.').filter(Boolean).length, 1), 8);
}

function buildParentCode(codigo: string): string | null {
  const parts = codigo.split('.').filter(Boolean);
  if (parts.length <= 1) return null;
  return parts.slice(0, -1).join('.');
}

const ROOT_GROUP_META: Record<string, { nombre: string; grupo: CuentaGrupo; naturaleza: CuentaNaturaleza; subgrupo: string }> = {
  '1': { nombre: 'ACTIVOS', grupo: 'ACTIVO', naturaleza: 'DEUDORA', subgrupo: 'ACTIVO' },
  '2': { nombre: 'PASIVOS', grupo: 'PASIVO', naturaleza: 'ACREEDORA', subgrupo: 'PASIVO' },
  '3': { nombre: 'PATRIMONIO', grupo: 'PATRIMONIO', naturaleza: 'ACREEDORA', subgrupo: 'PATRIMONIO' },
  '4': { nombre: 'INGRESOS', grupo: 'INGRESO', naturaleza: 'ACREEDORA', subgrupo: 'INGRESO' },
  '5': { nombre: 'COSTOS', grupo: 'COSTO', naturaleza: 'DEUDORA', subgrupo: 'COSTO' },
  '6': { nombre: 'GASTOS', grupo: 'GASTO', naturaleza: 'DEUDORA', subgrupo: 'GASTO' },
};

/** Idempotently seeds hierarchical NIIF Ecuador chart of accounts for a tenant. */
export async function ensurePlanCuentasSeeded(rucAccountId: number): Promise<number> {
  const existing = await db
    .select({ id: planCuentas.id, codigo: planCuentas.codigo })
    .from(planCuentas)
    .where(eq(planCuentas.rucAccountId, rucAccountId));

  const idByCode = new Map<string, number>(existing.map((r) => [r.codigo, r.id]));
  let insertedCount = 0;

  // 1) Ensure group parent headers (level 1, 2, 3) exist
  const headerDefs = new Map<
    string,
    { codigo: string; nombre: string; grupo: CuentaGrupo; naturaleza: CuentaNaturaleza; subgrupo: string; nivel: number }
  >();
  for (const a of DEFAULT_NIIF_ACCOUNTS) {
    const parts = a.codigo.split('.').filter(Boolean);
    for (let i = 1; i < parts.length; i++) {
      const prefix = parts.slice(0, i).join('.');
      if (!headerDefs.has(prefix)) {
        const root = ROOT_GROUP_META[parts[0]] || ROOT_GROUP_META['1'];
        headerDefs.set(prefix, {
          codigo: prefix,
          nombre: i === 1 ? root.nombre : `${a.subgrupo.replace(/_/g, ' ')} (${prefix})`,
          grupo: a.grupo,
          naturaleza: a.naturaleza,
          subgrupo: a.subgrupo,
          nivel: i,
        });
      }
    }
  }

  const sortedHeaders = Array.from(headerDefs.values()).sort((x, y) => x.nivel - y.nivel || x.codigo.localeCompare(y.codigo));
  for (const h of sortedHeaders) {
    if (idByCode.has(h.codigo)) continue;
    const parentCode = buildParentCode(h.codigo);
    const [row] = await db
      .insert(planCuentas)
      .values({
        rucAccountId,
        parentId: parentCode ? idByCode.get(parentCode) ?? null : null,
        codigo: h.codigo,
        nombre: h.nombre,
        nivel: h.nivel,
        grupo: h.grupo,
        naturaleza: h.naturaleza,
        subgrupo: h.subgrupo,
        flujoEfectivo: 'OPERACION',
        esMovimiento: false,
        esSistema: true,
        activa: true,
      })
      .onConflictDoNothing()
      .returning({ id: planCuentas.id, codigo: planCuentas.codigo });
    if (row) {
      idByCode.set(row.codigo, row.id);
      insertedCount++;
    } else {
      const [found] = await db
        .select({ id: planCuentas.id })
        .from(planCuentas)
        .where(and(eq(planCuentas.rucAccountId, rucAccountId), eq(planCuentas.codigo, h.codigo)))
        .limit(1);
      if (found) idByCode.set(h.codigo, found.id);
    }
  }

  // 2) Ensure movement accounts exist
  for (const a of DEFAULT_NIIF_ACCOUNTS) {
    if (idByCode.has(a.codigo)) continue;
    const parentCode = buildParentCode(a.codigo);
    const [row] = await db
      .insert(planCuentas)
      .values({
        rucAccountId,
        parentId: parentCode ? idByCode.get(parentCode) ?? null : null,
        codigo: a.codigo,
        nombre: a.nombre,
        nivel: inferNivel(a.codigo),
        grupo: a.grupo,
        naturaleza: a.naturaleza,
        subgrupo: a.subgrupo,
        flujoEfectivo: a.flujoEfectivo || 'OPERACION',
        esMovimiento: a.esMovimiento,
        saldoInicialDebe: toNumericString(a.saldoInicialDebe, 2),
        saldoInicialHaber: toNumericString(a.saldoInicialHaber, 2),
        esSistema: true,
        activa: true,
      })
      .onConflictDoNothing()
      .returning({ id: planCuentas.id, codigo: planCuentas.codigo });
    if (row) {
      idByCode.set(row.codigo, row.id);
      insertedCount++;
    }
  }

  return insertedCount;
}

export async function listPlanCuentas(rucAccountId: number) {
  const rows = await db
    .select()
    .from(planCuentas)
    .where(eq(planCuentas.rucAccountId, rucAccountId))
    .orderBy(asc(planCuentas.codigo));

  return rows.map((r) => ({
    ...r,
    saldoInicialDebe: Number(r.saldoInicialDebe),
    saldoInicialHaber: Number(r.saldoInicialHaber),
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }));
}

export async function upsertCuentaContable(
  rucAccountId: number,
  input: {
    codigo: string;
    nombre: string;
    grupo: CuentaGrupo;
    naturaleza: CuentaNaturaleza;
    subgrupo: string;
    flujoEfectivo?: string;
    esMovimiento?: boolean;
    saldoInicialDebe?: number;
    saldoInicialHaber?: number;
    activa?: boolean;
  }
) {
  const codigo = input.codigo.trim();
  if (!codigo || !input.nombre.trim()) {
    throw new Error('CODIGO_Y_NOMBRE_REQUERIDOS');
  }
  const parentCode = buildParentCode(codigo);
  let parentId: number | null = null;
  if (parentCode) {
    const [p] = await db
      .select({ id: planCuentas.id })
      .from(planCuentas)
      .where(and(eq(planCuentas.rucAccountId, rucAccountId), eq(planCuentas.codigo, parentCode)))
      .limit(1);
    parentId = p?.id ?? null;
  }

  const [saved] = await db
    .insert(planCuentas)
    .values({
      rucAccountId,
      parentId,
      codigo,
      nombre: input.nombre.trim(),
      nivel: inferNivel(codigo),
      grupo: input.grupo,
      naturaleza: input.naturaleza,
      subgrupo: input.subgrupo || input.grupo,
      flujoEfectivo: input.flujoEfectivo || 'OPERACION',
      esMovimiento: input.esMovimiento !== false,
      saldoInicialDebe: toNumericString(Math.max(Number(input.saldoInicialDebe || 0), 0), 2),
      saldoInicialHaber: toNumericString(Math.max(Number(input.saldoInicialHaber || 0), 0), 2),
      activa: input.activa !== false,
      esSistema: false,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [planCuentas.rucAccountId, planCuentas.codigo],
      set: {
        nombre: input.nombre.trim(),
        grupo: input.grupo,
        naturaleza: input.naturaleza,
        subgrupo: input.subgrupo || input.grupo,
        flujoEfectivo: input.flujoEfectivo || 'OPERACION',
        esMovimiento: input.esMovimiento !== false,
        saldoInicialDebe: toNumericString(Math.max(Number(input.saldoInicialDebe || 0), 0), 2),
        saldoInicialHaber: toNumericString(Math.max(Number(input.saldoInicialHaber || 0), 0), 2),
        activa: input.activa !== false,
        updatedAt: new Date(),
      },
    })
    .returning();

  return {
    ...saved,
    saldoInicialDebe: Number(saved.saldoInicialDebe),
    saldoInicialHaber: Number(saved.saldoInicialHaber),
  };
}

// --- Períodos contables (MENSUAL / SEMESTRAL) ---

function computePeriodoBounds(periodoClave: string): { tipo: 'MENSUAL' | 'SEMESTRAL'; fechaInicio: string; fechaFin: string } {
  const mMonthly = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(periodoClave);
  if (mMonthly) {
    const year = Number(mMonthly[1]);
    const month = Number(mMonthly[2]);
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return {
      tipo: 'MENSUAL',
      fechaInicio: `${mMonthly[1]}-${mMonthly[2]}-01`,
      fechaFin: `${mMonthly[1]}-${mMonthly[2]}-${String(lastDay).padStart(2, '0')}`,
    };
  }
  const mSem = /^(\d{4})-S([12])$/.exec(periodoClave);
  if (mSem) {
    const y = mSem[1];
    return mSem[2] === '1'
      ? { tipo: 'SEMESTRAL', fechaInicio: `${y}-01-01`, fechaFin: `${y}-06-30` }
      : { tipo: 'SEMESTRAL', fechaInicio: `${y}-07-01`, fechaFin: `${y}-12-31` };
  }
  throw new Error('PERIODO_CLAVE_INVALIDO');
}

export async function listPeriodosContables(rucAccountId: number) {
  const rows = await db
    .select()
    .from(periodosContables)
    .where(eq(periodosContables.rucAccountId, rucAccountId))
    .orderBy(desc(periodosContables.fechaInicio));
  return rows.map((r) => ({
    ...r,
    cerradoAt: r.cerradoAt ? r.cerradoAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }));
}

export async function ensurePeriodoForDate(
  rucAccountId: number,
  fechaIso: string
) {
  const clean = parseSafeDateISO(fechaIso) || new Date().toISOString().slice(0, 10);
  const clave = clean.slice(0, 7);
  const bounds = computePeriodoBounds(clave);
  const [inserted] = await db
    .insert(periodosContables)
    .values({
      rucAccountId,
      periodoClave: clave,
      tipo: bounds.tipo,
      fechaInicio: bounds.fechaInicio,
      fechaFin: bounds.fechaFin,
      estado: 'ABIERTO',
    })
    .onConflictDoNothing()
    .returning();
  if (inserted) return inserted;
  const [existing] = await db
    .select()
    .from(periodosContables)
    .where(and(eq(periodosContables.rucAccountId, rucAccountId), eq(periodosContables.periodoClave, clave)))
    .limit(1);
  return existing;
}

export async function setPeriodoEstado(params: {
  rucAccountId: number;
  periodoClave: string;
  estado: PeriodoContableEstado;
  actorUserId?: number | null;
  motivo?: string;
}) {
  const bounds = computePeriodoBounds(params.periodoClave);
  const isClosing = params.estado === 'CERRADO' || params.estado === 'CONCILIADO';

  const [saved] = await db
    .insert(periodosContables)
    .values({
      rucAccountId: params.rucAccountId,
      periodoClave: params.periodoClave,
      tipo: bounds.tipo,
      fechaInicio: bounds.fechaInicio,
      fechaFin: bounds.fechaFin,
      estado: params.estado,
      cerradoAt: isClosing ? new Date() : null,
      cerradoByUserId: isClosing ? params.actorUserId ?? null : null,
      motivoCierre: params.motivo || null,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [periodosContables.rucAccountId, periodosContables.periodoClave],
      set: {
        estado: params.estado,
        cerradoAt: isClosing ? new Date() : null,
        cerradoByUserId: isClosing ? params.actorUserId ?? null : null,
        motivoCierre: params.motivo || null,
        updatedAt: new Date(),
      },
    })
    .returning();

  await recordAuditEvent({
    actorUserId: params.actorUserId ?? null,
    rucAccountId: params.rucAccountId,
    tabla: 'periodos_contables',
    registroId: saved.id,
    accion: isClosing ? 'CIERRE' : 'REABRIR',
    despues: {
      periodoClave: saved.periodoClave,
      estado: saved.estado,
      motivo: params.motivo || null,
    },
  });

  return {
    ...saved,
    cerradoAt: saved.cerradoAt ? saved.cerradoAt.toISOString() : null,
  };
}

// --- Asientos contables (partida doble + idempotencia + bloqueo período) ---

export interface AsientoLineaInput {
  cuentaCodigo: string;
  descripcion?: string;
  debe: number;
  haber: number;
  centroCosto?: string;
  terceroIdentificacion?: string;
}

export async function createAsientoContable(
  rucAccountId: number,
  input: {
    fecha: string;
    glosa: string;
    tipoAsiento?: string;
    origenModulo?: string;
    origenId?: string;
    idempotencyKey?: string;
    estado?: AsientoEstado;
    reversoDeId?: number | null;
    autorizadoAjuste?: boolean;
    motivoAjuste?: string;
    createdByUserId?: number | null;
    lineas: AsientoLineaInput[];
  }
) {
  const fechaIso = parseSafeDateISO(input.fecha);
  if (!fechaIso) throw new Error('FECHA_INVALIDA');
  if (!Array.isArray(input.lineas) || input.lineas.length < 2) {
    throw new Error('ASIENTO_MIN_2_LINEAS');
  }

  // Idempotency shortcut
  if (input.idempotencyKey) {
    const [existing] = await db
      .select()
      .from(asientosContables)
      .where(
        and(
          eq(asientosContables.rucAccountId, rucAccountId),
          eq(asientosContables.idempotencyKey, input.idempotencyKey)
        )
      )
      .limit(1);
    if (existing) {
      return {
        duplicated: true,
        asiento: {
          ...existing,
          totalDebe: Number(existing.totalDebe),
          totalHaber: Number(existing.totalHaber),
        },
      };
    }
  }

  let totalDebe = 0;
  let totalHaber = 0;
  const cleanLineas = input.lineas.map((l, idx) => {
    const debe = round2(Math.max(Number(l.debe || 0), 0));
    const haber = round2(Math.max(Number(l.haber || 0), 0));
    if ((debe > 0 && haber > 0) || (debe === 0 && haber === 0)) {
      throw new Error(`LINEA_INVALIDA_${idx + 1}: cada línea debe tener solo debe > 0 o haber > 0.`);
    }
    totalDebe = round2(totalDebe + debe);
    totalHaber = round2(totalHaber + haber);
    return { ...l, debe, haber, linea: idx + 1 };
  });

  const targetEstado: AsientoEstado = input.estado || 'CONTABILIZADO';
  if (
    (targetEstado === 'CONTABILIZADO' || targetEstado === 'REVERSO') &&
    (totalDebe <= 0 || Math.abs(totalDebe - totalHaber) > 0.009)
  ) {
    throw new Error(`ASIENTO_DESBALANCEADO: debe=${totalDebe.toFixed(2)} haber=${totalHaber.toFixed(2)}`);
  }

  await ensurePlanCuentasSeeded(rucAccountId);
  const periodo = await ensurePeriodoForDate(rucAccountId, fechaIso);

  if (
    periodo &&
    (periodo.estado === 'CERRADO' || periodo.estado === 'CONCILIADO') &&
    !input.autorizadoAjuste &&
    targetEstado !== 'REVERSO'
  ) {
    throw new Error(`PERIODO_CERRADO: el período ${periodo.periodoClave} está ${periodo.estado}.`);
  }

  const allAccounts = await db
    .select({ id: planCuentas.id, codigo: planCuentas.codigo })
    .from(planCuentas)
    .where(eq(planCuentas.rucAccountId, rucAccountId));
  const idByCode = new Map(allAccounts.map((a) => [a.codigo, a.id]));

  const created = await db.transaction(async (tx) => {
    const seqRes = await tx.execute<{ cnt: string | number }>(sql`
      SELECT COUNT(*)::int + 1 AS cnt FROM asientos_contables WHERE ruc_account_id = ${rucAccountId}
    `);
    const nextNum = Number(seqRes.rows[0]?.cnt || 1);
    const numero = `AS-${fechaIso.slice(0, 4)}-${String(nextNum).padStart(6, '0')}`;

    const [draftHdr] = await tx
      .insert(asientosContables)
      .values({
        rucAccountId,
        periodoId: periodo?.id ?? null,
        numero,
        fecha: fechaIso,
        tipoAsiento: input.tipoAsiento || 'DIARIO',
        glosa: input.glosa.trim().slice(0, 500) || 'Asiento contable',
        origenModulo: input.origenModulo || 'MANUAL',
        origenId: input.origenId || null,
        idempotencyKey: input.idempotencyKey || null,
        estado: 'BORRADOR',
        reversoDeId: input.reversoDeId ?? null,
        totalDebe: '0.00',
        totalHaber: '0.00',
        autorizadoAjuste: Boolean(input.autorizadoAjuste),
        motivoAjuste: input.motivoAjuste || null,
        createdByUserId: input.createdByUserId ?? null,
      })
      .returning();

    const detValues = cleanLineas.map((l) => {
      const cuentaId = idByCode.get(l.cuentaCodigo);
      if (!cuentaId) {
        throw new Error(`CUENTA_NO_ENCONTRADA:${l.cuentaCodigo}`);
      }
      return {
        rucAccountId,
        asientoId: draftHdr.id,
        cuentaId,
        linea: l.linea,
        descripcion: (l.descripcion || input.glosa || '').slice(0, 300),
        debe: toNumericString(l.debe, 2),
        haber: toNumericString(l.haber, 2),
        centroCosto: l.centroCosto || null,
        terceroIdentificacion: l.terceroIdentificacion || null,
      };
    });

    await tx.insert(asientosDetalle).values(detValues);

    const sumRes = await tx.execute<{ sum_debe: string; sum_haber: string; cnt: number }>(sql`
      SELECT
        COALESCE(SUM(debe), 0)::numeric(14,2)::text AS sum_debe,
        COALESCE(SUM(haber), 0)::numeric(14,2)::text AS sum_haber,
        COUNT(*)::int AS cnt
      FROM asientos_detalle
      WHERE asiento_id = ${draftHdr.id} AND ruc_account_id = ${rucAccountId}
    `);
    const detDebe = round2(Number(sumRes.rows[0]?.sum_debe || 0));
    const detHaber = round2(Number(sumRes.rows[0]?.sum_haber || 0));
    const lineCount = Number(sumRes.rows[0]?.cnt || 0);

    if (
      (targetEstado === 'CONTABILIZADO' || targetEstado === 'REVERSO') &&
      (lineCount < 2 || detDebe <= 0 || detDebe !== detHaber)
    ) {
      throw new Error(
        `ASIENTO_DESBALANCEADO: lineas=${lineCount} debe=${detDebe.toFixed(2)} haber=${detHaber.toFixed(2)}`
      );
    }

    const [finalHdr] = await tx
      .update(asientosContables)
      .set({
        totalDebe: toNumericString(detDebe, 2),
        totalHaber: toNumericString(detHaber, 2),
        estado: targetEstado,
        updatedAt: new Date(),
      })
      .where(and(eq(asientosContables.id, draftHdr.id), eq(asientosContables.rucAccountId, rucAccountId)))
      .returning();

    return finalHdr;
  });

  const finalDebe = Number(created.totalDebe);
  const finalHaber = Number(created.totalHaber);

  await recordAuditEvent({
    actorUserId: input.createdByUserId ?? null,
    rucAccountId,
    tabla: 'asientos_contables',
    registroId: created.id,
    accion: 'INSERT',
    despues: {
      numero: created.numero,
      fecha: created.fecha,
      origenModulo: created.origenModulo,
      estado: created.estado,
      totalDebe: finalDebe,
      totalHaber: finalHaber,
      autorizadoAjuste: Boolean(input.autorizadoAjuste),
    },
  });

  return {
    duplicated: false,
    asiento: {
      ...created,
      totalDebe: finalDebe,
      totalHaber: finalHaber,
    },
  };
}

/**
 * Promotes an existing BORRADOR journal entry to CONTABILIZADO atomically inside
 * a transaction, recomputing totals directly from asientos_detalle.
 */
export async function postBorradorAsiento(
  rucAccountId: number,
  asientoId: number,
  actorUserId?: number | null
) {
  const updated = await db.transaction(async (tx) => {
    const [hdr] = await tx
      .select()
      .from(asientosContables)
      .where(and(eq(asientosContables.id, asientoId), eq(asientosContables.rucAccountId, rucAccountId)))
      .limit(1);
    if (!hdr) throw new Error('ASIENTO_NO_ENCONTRADO');
    if (hdr.estado !== 'BORRADOR') {
      throw new Error(`ASIENTO_NO_ES_BORRADOR: estado actual ${hdr.estado}`);
    }

    if (hdr.periodoId) {
      const [per] = await tx
        .select({ estado: periodosContables.estado, periodoClave: periodosContables.periodoClave })
        .from(periodosContables)
        .where(and(eq(periodosContables.id, hdr.periodoId), eq(periodosContables.rucAccountId, rucAccountId)))
        .limit(1);
      if (per && (per.estado === 'CERRADO' || per.estado === 'CONCILIADO') && !hdr.autorizadoAjuste) {
        throw new Error(`PERIODO_CERRADO: el período ${per.periodoClave} está ${per.estado}.`);
      }
    }

    const sumRes = await tx.execute<{ sum_debe: string; sum_haber: string; cnt: number }>(sql`
      SELECT
        COALESCE(SUM(debe), 0)::numeric(14,2)::text AS sum_debe,
        COALESCE(SUM(haber), 0)::numeric(14,2)::text AS sum_haber,
        COUNT(*)::int AS cnt
      FROM asientos_detalle
      WHERE asiento_id = ${asientoId} AND ruc_account_id = ${rucAccountId}
    `);
    const detDebe = round2(Number(sumRes.rows[0]?.sum_debe || 0));
    const detHaber = round2(Number(sumRes.rows[0]?.sum_haber || 0));
    const lineCount = Number(sumRes.rows[0]?.cnt || 0);

    if (lineCount < 2 || detDebe <= 0 || detDebe !== detHaber) {
      throw new Error(
        `ASIENTO_DESBALANCEADO: lineas=${lineCount} debe=${detDebe.toFixed(2)} haber=${detHaber.toFixed(2)}`
      );
    }

    const [saved] = await tx
      .update(asientosContables)
      .set({
        totalDebe: toNumericString(detDebe, 2),
        totalHaber: toNumericString(detHaber, 2),
        estado: 'CONTABILIZADO',
        updatedAt: new Date(),
      })
      .where(and(eq(asientosContables.id, asientoId), eq(asientosContables.rucAccountId, rucAccountId)))
      .returning();

    return { beforeEstado: hdr.estado, saved };
  });

  await recordAuditEvent({
    actorUserId: actorUserId ?? null,
    rucAccountId,
    tabla: 'asientos_contables',
    registroId: updated.saved.id,
    accion: 'UPDATE',
    antes: { estado: updated.beforeEstado },
    despues: {
      estado: updated.saved.estado,
      totalDebe: Number(updated.saved.totalDebe),
      totalHaber: Number(updated.saved.totalHaber),
    },
  });

  return {
    ...updated.saved,
    totalDebe: Number(updated.saved.totalDebe),
    totalHaber: Number(updated.saved.totalHaber),
  };
}

export async function reverseAsientoContable(params: {
  rucAccountId: number;
  asientoId: number;
  actorUserId?: number | null;
  motivo: string;
}) {
  const [original] = await db
    .select()
    .from(asientosContables)
    .where(
      and(
        eq(asientosContables.id, params.asientoId),
        eq(asientosContables.rucAccountId, params.rucAccountId)
      )
    )
    .limit(1);
  if (!original) throw new Error('ASIENTO_NO_ENCONTRADO');

  const lines = await db
    .select({
      debe: asientosDetalle.debe,
      haber: asientosDetalle.haber,
      descripcion: asientosDetalle.descripcion,
      codigo: planCuentas.codigo,
    })
    .from(asientosDetalle)
    .innerJoin(planCuentas, eq(asientosDetalle.cuentaId, planCuentas.id))
    .where(
      and(
        eq(asientosDetalle.rucAccountId, params.rucAccountId),
        eq(asientosDetalle.asientoId, original.id)
      )
    );

  return createAsientoContable(params.rucAccountId, {
    fecha: new Date().toISOString().slice(0, 10),
    glosa: `Reverso de ${original.numero}: ${params.motivo}`.slice(0, 500),
    tipoAsiento: 'REVERSO',
    origenModulo: 'REVERSO',
    origenId: String(original.id),
    idempotencyKey: `REVERSO:${original.id}`,
    estado: 'REVERSO',
    reversoDeId: original.id,
    autorizadoAjuste: true,
    motivoAjuste: params.motivo,
    createdByUserId: params.actorUserId ?? null,
    lineas: lines.map((l) => ({
      cuentaCodigo: l.codigo,
      descripcion: `Reverso: ${l.descripcion}`,
      debe: Number(l.haber),
      haber: Number(l.debe),
    })),
  });
}

export async function listAsientosContables(
  rucAccountId: number,
  filters?: { desde?: string; hasta?: string; limit?: number }
) {
  const conds = [eq(asientosContables.rucAccountId, rucAccountId)];
  const desde = parseSafeDateISO(filters?.desde);
  const hasta = parseSafeDateISO(filters?.hasta);
  if (desde) conds.push(gte(asientosContables.fecha, desde));
  if (hasta) conds.push(lte(asientosContables.fecha, hasta));

  const headers = await db
    .select()
    .from(asientosContables)
    .where(and(...conds))
    .orderBy(desc(asientosContables.fecha), desc(asientosContables.id))
    .limit(Math.min(Math.max(Number(filters?.limit || 120), 1), 500));

  if (headers.length === 0) return [];
  const details = await db
    .select({
      id: asientosDetalle.id,
      asientoId: asientosDetalle.asientoId,
      cuentaId: asientosDetalle.cuentaId,
      codigo: planCuentas.codigo,
      nombreCuenta: planCuentas.nombre,
      linea: asientosDetalle.linea,
      descripcion: asientosDetalle.descripcion,
      debe: asientosDetalle.debe,
      haber: asientosDetalle.haber,
    })
    .from(asientosDetalle)
    .innerJoin(planCuentas, eq(asientosDetalle.cuentaId, planCuentas.id))
    .where(eq(asientosDetalle.rucAccountId, rucAccountId))
    .orderBy(asc(asientosDetalle.linea));

  const detMap = new Map<number, typeof details>();
  for (const d of details) {
    const arr = detMap.get(d.asientoId) || [];
    arr.push(d);
    detMap.set(d.asientoId, arr);
  }

  return headers.map((h) => ({
    ...h,
    totalDebe: Number(h.totalDebe),
    totalHaber: Number(h.totalHaber),
    createdAt: h.createdAt.toISOString(),
    lineas: (detMap.get(h.id) || []).map((d) => ({
      ...d,
      debe: Number(d.debe),
      haber: Number(d.haber),
    })),
  }));
}

/** Reports: Libro Diario, Mayor, Balance de Comprobación, Estado de Resultados, Balance General. */
export async function getAccountingReports(
  rucAccountId: number,
  filters?: { desde?: string; hasta?: string }
) {
  await ensurePlanCuentasSeeded(rucAccountId);
  const accounts = await listPlanCuentas(rucAccountId);
  const entries = await listAsientosContables(rucAccountId, {
    desde: filters?.desde,
    hasta: filters?.hasta,
    limit: 500,
  });
  const activeEntries = entries.filter((e) => e.estado === 'CONTABILIZADO' || e.estado === 'REVERSO');

  const aggByCode = new Map<string, { debe: number; haber: number; movimientos: Array<{ fecha: string; numero: string; glosa: string; debe: number; haber: number }> }>();
  for (const a of accounts) {
    aggByCode.set(a.codigo, { debe: 0, haber: 0, movimientos: [] });
  }

  for (const e of activeEntries) {
    for (const l of e.lineas) {
      const bucket = aggByCode.get(l.codigo) || { debe: 0, haber: 0, movimientos: [] };
      bucket.debe = round2(bucket.debe + l.debe);
      bucket.haber = round2(bucket.haber + l.haber);
      bucket.movimientos.push({
        fecha: e.fecha,
        numero: e.numero,
        glosa: e.glosa,
        debe: l.debe,
        haber: l.haber,
      });
      aggByCode.set(l.codigo, bucket);
    }
  }

  const balanceComprobacion = accounts
    .filter((a) => a.esMovimiento)
    .map((a) => {
      const agg = aggByCode.get(a.codigo) || { debe: 0, haber: 0, movimientos: [] };
      const sumDebe = round2(a.saldoInicialDebe + agg.debe);
      const sumHaber = round2(a.saldoInicialHaber + agg.haber);
      const net = round2(sumDebe - sumHaber);
      return {
        codigo: a.codigo,
        nombre: a.nombre,
        grupo: a.grupo,
        naturaleza: a.naturaleza,
        saldoInicialDebe: a.saldoInicialDebe,
        saldoInicialHaber: a.saldoInicialHaber,
        movDebe: agg.debe,
        movHaber: agg.haber,
        saldoDeudor: net > 0 ? net : 0,
        saldoAcreedor: net < 0 ? Math.abs(net) : 0,
      };
    })
    .filter((r) => r.movDebe > 0 || r.movHaber > 0 || r.saldoInicialDebe > 0 || r.saldoInicialHaber > 0);

  const totalSumasDebe = round2(balanceComprobacion.reduce((s, r) => s + r.movDebe + r.saldoInicialDebe, 0));
  const totalSumasHaber = round2(balanceComprobacion.reduce((s, r) => s + r.movHaber + r.saldoInicialHaber, 0));
  const totalSaldoDeudor = round2(balanceComprobacion.reduce((s, r) => s + r.saldoDeudor, 0));
  const totalSaldoAcreedor = round2(balanceComprobacion.reduce((s, r) => s + r.saldoAcreedor, 0));

  const signedNet = (grupo: CuentaGrupo, nat: CuentaNaturaleza) =>
    round2(
      balanceComprobacion
        .filter((r) => r.grupo === grupo)
        .reduce((s, r) => {
          const val = r.naturaleza === 'DEUDORA' ? r.saldoDeudor - r.saldoAcreedor : r.saldoAcreedor - r.saldoDeudor;
          return s + (r.naturaleza === nat ? val : -val);
        }, 0)
    );

  const ingresos = signedNet('INGRESO', 'ACREEDORA');
  const costos = signedNet('COSTO', 'DEUDORA');
  const gastos = signedNet('GASTO', 'DEUDORA');
  const utilidadAntesImpuestos = round2(ingresos - costos - gastos);

  const activos = signedNet('ACTIVO', 'DEUDORA');
  const pasivos = signedNet('PASIVO', 'ACREEDORA');
  const patrimonioBase = signedNet('PATRIMONIO', 'ACREEDORA');
  const patrimonioTotal = round2(patrimonioBase + utilidadAntesImpuestos);

  return {
    libroDiario: activeEntries,
    libroMayor: balanceComprobacion.map((r) => ({
      ...r,
      movimientos: aggByCode.get(r.codigo)?.movimientos || [],
    })),
    balanceComprobacion: {
      filas: balanceComprobacion,
      totalSumasDebe,
      totalSumasHaber,
      totalSaldoDeudor,
      totalSaldoAcreedor,
      cuadrado: Math.abs(totalSumasDebe - totalSumasHaber) < 0.01,
    },
    estadoResultados: {
      ingresos,
      costos,
      utilidadBruta: round2(ingresos - costos),
      gastos,
      utilidadNeta: utilidadAntesImpuestos,
    },
    balanceGeneral: {
      activos,
      pasivos,
      patrimonioBase,
      utilidadEjercicio: utilidadAntesImpuestos,
      patrimonioTotal,
      ecuacionCuadrada: Math.abs(activos - (pasivos + patrimonioTotal)) < 0.01,
      diferencia: round2(activos - (pasivos + patrimonioTotal)),
    },
  };
}
