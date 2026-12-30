import { and, asc, desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import {
  empleados,
  parametrosLaboralesEcuador,
  platformConfig,
  rolesPago,
  rolesPagoDetalle,
  rubrosNomina,
} from './schema.ts';
import {
  createAsientoContable,
  ensurePlanCuentasSeeded,
  ensureRubrosNominaBaseSeeded,
} from './accountingRepository.ts';
import { recordAuditEvent } from './erpRepository.ts';
import { parseSafeDateISO, toNumericString } from '../lib/sriValidators.ts';

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export interface LaborParamsEcuador {
  anio: number;
  sbu: number;
  pctIessPersonal: number;
  pctIessPatronal: number;
  pctFondoReserva: number;
  pctProvXiii: number;
  pctProvVacaciones: number;
  vigenteDesde: string;
  fuenteOficial: string;
  source: 'parametros_laborales_ecuador' | 'platform_config' | 'fallback_default';
}

const ULTIMO_FALLBACK_LABOR_PARAMS = {
  sbu: 470,
  pctIessPersonal: 9.45,
  pctIessPatronal: 12.15,
  pctFondoReserva: 8.333,
  pctProvXiii: 8.333,
  pctProvVacaciones: 4.167,
};

export async function getLaborParamsForYear(anio: number): Promise<LaborParamsEcuador> {
  const safeYear = Number.isInteger(anio) && anio >= 2020 && anio <= 2100 ? anio : new Date().getFullYear();

  try {
    const [row] = await db
      .select()
      .from(parametrosLaboralesEcuador)
      .where(eq(parametrosLaboralesEcuador.anio, safeYear))
      .limit(1);
    if (row) {
      return {
        anio: row.anio,
        sbu: Number(row.sbu),
        pctIessPersonal: Number(row.pctIessPersonal),
        pctIessPatronal: Number(row.pctIessPatronal),
        pctFondoReserva: Number(row.pctFondoReserva),
        pctProvXiii: Number(row.pctProvXiii),
        pctProvVacaciones: Number(row.pctProvVacaciones),
        vigenteDesde: String(row.vigenteDesde),
        fuenteOficial: row.fuenteOficial,
        source: 'parametros_laborales_ecuador',
      };
    }
  } catch {
    // Fallback below if table missing in older schema
  }

  try {
    const [cfg] = await db
      .select()
      .from(platformConfig)
      .where(eq(platformConfig.key, 'ecuador_labor_params'))
      .limit(1);
    const dict = (cfg?.value && typeof cfg.value === 'object' ? cfg.value : {}) as Record<
      string,
      Partial<typeof ULTIMO_FALLBACK_LABOR_PARAMS>
    >;
    const yearEntry = dict[String(safeYear)];
    if (yearEntry && Number(yearEntry.sbu) > 0) {
      return {
        anio: safeYear,
        sbu: Number(yearEntry.sbu),
        pctIessPersonal: Number(yearEntry.pctIessPersonal ?? ULTIMO_FALLBACK_LABOR_PARAMS.pctIessPersonal),
        pctIessPatronal: Number(yearEntry.pctIessPatronal ?? ULTIMO_FALLBACK_LABOR_PARAMS.pctIessPatronal),
        pctFondoReserva: Number(yearEntry.pctFondoReserva ?? ULTIMO_FALLBACK_LABOR_PARAMS.pctFondoReserva),
        pctProvXiii: Number(yearEntry.pctProvXiii ?? ULTIMO_FALLBACK_LABOR_PARAMS.pctProvXiii),
        pctProvVacaciones: Number(yearEntry.pctProvVacaciones ?? ULTIMO_FALLBACK_LABOR_PARAMS.pctProvVacaciones),
        vigenteDesde: `${safeYear}-01-01`,
        fuenteOficial: 'platform_config (ecuador_labor_params)',
        source: 'platform_config',
      };
    }
  } catch {
    // Ultimate fallback below
  }

  return {
    anio: safeYear,
    ...ULTIMO_FALLBACK_LABOR_PARAMS,
    vigenteDesde: `${safeYear}-01-01`,
    fuenteOficial: 'Fallback base (sin registro en BD)',
    source: 'fallback_default',
  };
}

export async function listParametrosLaborales(): Promise<LaborParamsEcuador[]> {
  const rows = await db
    .select()
    .from(parametrosLaboralesEcuador)
    .orderBy(desc(parametrosLaboralesEcuador.anio));
  return rows.map((row) => ({
    anio: row.anio,
    sbu: Number(row.sbu),
    pctIessPersonal: Number(row.pctIessPersonal),
    pctIessPatronal: Number(row.pctIessPatronal),
    pctFondoReserva: Number(row.pctFondoReserva),
    pctProvXiii: Number(row.pctProvXiii),
    pctProvVacaciones: Number(row.pctProvVacaciones),
    vigenteDesde: String(row.vigenteDesde),
    fuenteOficial: row.fuenteOficial,
    source: 'parametros_laborales_ecuador' as const,
  }));
}

export async function upsertParametroLaboral(
  input: {
    anio: number;
    sbu: number;
    pctIessPersonal: number;
    pctIessPatronal: number;
    pctFondoReserva: number;
    pctProvXiii?: number;
    pctProvVacaciones?: number;
    vigenteDesde?: string;
    fuenteOficial?: string;
  },
  auditContext?: {
    adminEmail?: string | null;
    ipAddress?: string | null;
    userAgent?: string | null;
  }
): Promise<LaborParamsEcuador> {
  const anio = Math.trunc(Number(input.anio));
  const sbu = round2(Number(input.sbu));
  const pctIessPersonal = Number(input.pctIessPersonal);
  const pctIessPatronal = Number(input.pctIessPatronal);
  const pctFondoReserva = Number(input.pctFondoReserva);
  const pctProvXiii = Number(input.pctProvXiii ?? ULTIMO_FALLBACK_LABOR_PARAMS.pctProvXiii);
  const pctProvVacaciones = Number(input.pctProvVacaciones ?? ULTIMO_FALLBACK_LABOR_PARAMS.pctProvVacaciones);

  const inPctRange = (v: number) => Number.isFinite(v) && v >= 0 && v <= 100;
  if (
    !Number.isInteger(anio) ||
    anio < 2020 ||
    anio > 2100 ||
    !Number.isFinite(sbu) ||
    !(sbu > 0) ||
    !inPctRange(pctIessPersonal) ||
    !inPctRange(pctIessPatronal) ||
    !inPctRange(pctFondoReserva) ||
    !inPctRange(pctProvXiii) ||
    !inPctRange(pctProvVacaciones)
  ) {
    throw new Error('PARAMETROS_LABORALES_INVALIDOS');
  }
  const vigenteDesde = parseSafeDateISO(input.vigenteDesde) || `${anio}-01-01`;
  const fuenteOficial = (input.fuenteOficial || 'Configuración de Plataforma').trim().slice(0, 250);

  const [prev] = await db
    .select()
    .from(parametrosLaboralesEcuador)
    .where(eq(parametrosLaboralesEcuador.anio, anio))
    .limit(1);

  const [saved] = await db
    .insert(parametrosLaboralesEcuador)
    .values({
      anio,
      sbu: toNumericString(sbu, 2),
      pctIessPersonal: toNumericString(pctIessPersonal, 3),
      pctIessPatronal: toNumericString(pctIessPatronal, 3),
      pctFondoReserva: toNumericString(pctFondoReserva, 3),
      pctProvXiii: toNumericString(pctProvXiii, 3),
      pctProvVacaciones: toNumericString(pctProvVacaciones, 3),
      vigenteDesde,
      fuenteOficial,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: parametrosLaboralesEcuador.anio,
      set: {
        sbu: toNumericString(sbu, 2),
        pctIessPersonal: toNumericString(pctIessPersonal, 3),
        pctIessPatronal: toNumericString(pctIessPatronal, 3),
        pctFondoReserva: toNumericString(pctFondoReserva, 3),
        pctProvXiii: toNumericString(pctProvXiii, 3),
        pctProvVacaciones: toNumericString(pctProvVacaciones, 3),
        vigenteDesde,
        fuenteOficial,
        updatedAt: new Date(),
      },
    })
    .returning();

  // Keep platform_config fast-lookup copy synchronized
  const allRows = await listParametrosLaborales();
  const cfgPayload: Record<string, Record<string, number>> = {};
  for (const r of allRows) {
    cfgPayload[String(r.anio)] = {
      sbu: r.sbu,
      pctIessPersonal: r.pctIessPersonal,
      pctIessPatronal: r.pctIessPatronal,
      pctFondoReserva: r.pctFondoReserva,
      pctProvXiii: r.pctProvXiii,
      pctProvVacaciones: r.pctProvVacaciones,
    };
  }
  await db
    .insert(platformConfig)
    .values({ key: 'ecuador_labor_params', value: cfgPayload, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: platformConfig.key,
      set: { value: cfgPayload, updatedAt: new Date() },
    });

  const result: LaborParamsEcuador = {
    anio: saved.anio,
    sbu: Number(saved.sbu),
    pctIessPersonal: Number(saved.pctIessPersonal),
    pctIessPatronal: Number(saved.pctIessPatronal),
    pctFondoReserva: Number(saved.pctFondoReserva),
    pctProvXiii: Number(saved.pctProvXiii),
    pctProvVacaciones: Number(saved.pctProvVacaciones),
    vigenteDesde: String(saved.vigenteDesde),
    fuenteOficial: saved.fuenteOficial,
    source: 'parametros_laborales_ecuador',
  };

  await recordAuditEvent({
    actorUserId: null,
    rucAccountId: null,
    tabla: 'parametros_laborales_ecuador',
    registroId: anio,
    accion: prev ? 'UPDATE' : 'INSERT',
    antes: prev
      ? {
          anio: prev.anio,
          sbu: Number(prev.sbu),
          pctIessPersonal: Number(prev.pctIessPersonal),
          pctIessPatronal: Number(prev.pctIessPatronal),
          pctFondoReserva: Number(prev.pctFondoReserva),
          pctProvXiii: Number(prev.pctProvXiii),
          pctProvVacaciones: Number(prev.pctProvVacaciones),
          vigenteDesde: String(prev.vigenteDesde),
          fuenteOficial: prev.fuenteOficial,
        }
      : undefined,
    despues: {
      ...result,
      actualizadoPor: auditContext?.adminEmail || 'platform-admin',
    },
    ipAddress: auditContext?.ipAddress ?? null,
    userAgent: auditContext?.userAgent ?? null,
  });

  return result;
}

export async function ensureRubrosNominaSeeded(rucAccountId: number) {
  await ensureRubrosNominaBaseSeeded(rucAccountId);
}

export async function listEmpleados(rucAccountId: number) {
  const rows = await db
    .select()
    .from(empleados)
    .where(eq(empleados.rucAccountId, rucAccountId))
    .orderBy(asc(empleados.apellidos), asc(empleados.nombres));
  return rows.map((e) => ({
    ...e,
    sueldoBase: Number(e.sueldoBase),
    createdAt: e.createdAt.toISOString(),
    updatedAt: e.updatedAt.toISOString(),
  }));
}

export async function upsertEmpleado(
  rucAccountId: number,
  input: {
    identificacion: string;
    tipoIdentificacion?: string;
    nombres: string;
    apellidos: string;
    email?: string | null;
    fechaIngreso: string;
    fechaSalida?: string | null;
    tipoContrato?: string;
    cargo?: string;
    sueldoBase: number;
    acumulaXiii?: boolean;
    acumulaXiv?: boolean;
    acumulaFondoReserva?: boolean;
    aplicaFondoReserva?: boolean;
    bancoNombre?: string | null;
    tipoCuenta?: string | null;
    numeroCuenta?: string | null;
    activo?: boolean;
  }
) {
  const ident = typeof input.identificacion === 'string' ? input.identificacion.trim() : '';
  const nombres = typeof input.nombres === 'string' ? input.nombres.trim() : '';
  const apellidos = typeof input.apellidos === 'string' ? input.apellidos.trim() : '';
  const email = typeof input.email === 'string' ? input.email.trim() || null : null;
  const cargo = (typeof input.cargo === 'string' ? input.cargo.trim() : '') || 'COLABORADOR';
  const bancoNombre = typeof input.bancoNombre === 'string' ? input.bancoNombre.trim() || null : null;
  const tipoCuenta = typeof input.tipoCuenta === 'string' ? input.tipoCuenta.trim() || null : null;
  const numeroCuenta = typeof input.numeroCuenta === 'string' ? input.numeroCuenta.trim() || null : null;
  const sueldo = round2(Number(input.sueldoBase || 0));
  if (!ident || !nombres || !apellidos || sueldo <= 0) {
    throw new Error('DATOS_EMPLEADO_INVALIDOS: identificacion, nombres, apellidos y sueldoBase > 0 son requeridos.');
  }
  const fechaIng = parseSafeDateISO(input.fechaIngreso) || new Date().toISOString().slice(0, 10);
  const fechaSal = parseSafeDateISO(input.fechaSalida);

  const [saved] = await db
    .insert(empleados)
    .values({
      rucAccountId,
      identificacion: ident.slice(0, 20),
      tipoIdentificacion: (typeof input.tipoIdentificacion === 'string' ? input.tipoIdentificacion : '05').slice(0, 2),
      nombres,
      apellidos,
      email,
      fechaIngreso: fechaIng,
      fechaSalida: fechaSal,
      tipoContrato: (typeof input.tipoContrato === 'string' ? input.tipoContrato : 'INDEFINIDO').slice(0, 24),
      cargo,
      sueldoBase: toNumericString(sueldo, 2),
      acumulaXiii: input.acumulaXiii !== false,
      acumulaXiv: input.acumulaXiv !== false,
      acumulaFondoReserva: input.acumulaFondoReserva !== false,
      aplicaFondoReserva: Boolean(input.aplicaFondoReserva),
      bancoNombre,
      tipoCuenta,
      numeroCuenta,
      activo: input.activo !== false,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [empleados.rucAccountId, empleados.identificacion],
      set: {
        nombres,
        apellidos,
        email,
        fechaIngreso: fechaIng,
        fechaSalida: fechaSal,
        tipoContrato: (typeof input.tipoContrato === 'string' ? input.tipoContrato : 'INDEFINIDO').slice(0, 24),
        cargo,
        sueldoBase: toNumericString(sueldo, 2),
        acumulaXiii: input.acumulaXiii !== false,
        acumulaXiv: input.acumulaXiv !== false,
        acumulaFondoReserva: input.acumulaFondoReserva !== false,
        aplicaFondoReserva: Boolean(input.aplicaFondoReserva),
        bancoNombre,
        tipoCuenta,
        numeroCuenta,
        activo: input.activo !== false,
        updatedAt: new Date(),
      },
    })
    .returning();

  return { ...saved, sueldoBase: Number(saved.sueldoBase) };
}

export async function listRubrosNomina(rucAccountId: number) {
  await ensureRubrosNominaSeeded(rucAccountId);
  const rows = await db
    .select()
    .from(rubrosNomina)
    .where(eq(rubrosNomina.rucAccountId, rucAccountId))
    .orderBy(asc(rubrosNomina.id));
  return rows.map((r) => ({
    ...r,
    porcentaje: Number(r.porcentaje),
    montoFijo: Number(r.montoFijo),
  }));
}

export async function generateRolPago(params: {
  rucAccountId: number;
  periodoClave: string; // YYYY-MM
  fechaPago?: string;
  sbuVigente?: number;
  novedades?: Record<
    number,
    { diasTrabajados?: number; horasExtra?: number; bonificaciones?: number; otrosIngresos?: number; otrosDescuentos?: number }
  >;
  contabilizar?: boolean;
  actorUserId?: number | null;
}) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(params.periodoClave)) {
    throw new Error('PERIODO_NOMINA_INVALIDO');
  }
  await ensureRubrosNominaSeeded(params.rucAccountId);
  await ensurePlanCuentasSeeded(params.rucAccountId);

  const idemKey = `ROL_PAGO:${params.periodoClave}`;
  const [existing] = await db
    .select()
    .from(rolesPago)
    .where(and(eq(rolesPago.rucAccountId, params.rucAccountId), eq(rolesPago.idempotencyKey, idemKey)))
    .limit(1);
  if (existing && existing.estado !== 'ANULADO') {
    const det = await getRolPagoDetalle(params.rucAccountId, existing.id);
    return { duplicated: true, rol: det };
  }

  const activos = (await listEmpleados(params.rucAccountId)).filter((e) => e.activo);
  if (activos.length === 0) throw new Error('SIN_EMPLEADOS_ACTIVOS');

  const anioPeriodo = Number(params.periodoClave.slice(0, 4));
  const laborParams = await getLaborParamsForYear(anioPeriodo);
  const sbu =
    params.sbuVigente && Number(params.sbuVigente) > 0
      ? round2(Number(params.sbuVigente))
      : round2(laborParams.sbu);
  const fechaPagoIso = parseSafeDateISO(params.fechaPago) || `${params.periodoClave}-28`;

  const pctIessPers = laborParams.pctIessPersonal / 100;
  const pctIessPat = laborParams.pctIessPatronal / 100;
  const pctFondoReserva = laborParams.pctFondoReserva / 100;
  const pctProvXiii = laborParams.pctProvXiii / 100;
  const pctProvVac = laborParams.pctProvVacaciones / 100;

  let totalIngresos = 0;
  let totalDescuentos = 0;
  let totalIessPersonal = 0;
  let totalIessPatronal = 0;
  let totalProvisiones = 0;
  let totalNetoPagar = 0;
  let sumBeneficiosSociales = 0;
  let sumFondosReserva = 0;

  const detLines = activos.map((emp) => {
    const nov = params.novedades?.[emp.id] || {};
    const dias = Math.min(Math.max(Math.round(Number(nov.diasTrabajados ?? 30)), 1), 30);
    const sueldoGanado = round2((emp.sueldoBase * dias) / 30);
    const horasExtra = round2(Math.max(Number(nov.horasExtra || 0), 0));
    const bonificaciones = round2(Math.max(Number(nov.bonificaciones || 0), 0));
    const otrosIngresos = round2(Math.max(Number(nov.otrosIngresos || 0), 0));
    const otrosDescuentos = round2(Math.max(Number(nov.otrosDescuentos || 0), 0));

    const materiaGravada = round2(sueldoGanado + horasExtra + bonificaciones);
    const aporteIessPersonal = round2(materiaGravada * pctIessPers);
    const aporteIessPatronal = round2(materiaGravada * pctIessPat);

    const provXiii = round2(materiaGravada * pctProvXiii);
    const provXiv = round2(((sbu / 12) * dias) / 30);
    const provVacaciones = round2(materiaGravada * pctProvVac);
    const provFondoReserva = emp.aplicaFondoReserva ? round2(materiaGravada * pctFondoReserva) : 0;

    // Si no acumula XIII/XIV/FR, se paga mensualizado en ingresos del rol
    const pagoMensualXiii = emp.acumulaXiii ? 0 : provXiii;
    const pagoMensualXiv = emp.acumulaXiv ? 0 : provXiv;
    const pagoMensualFr = emp.aplicaFondoReserva && !emp.acumulaFondoReserva ? provFondoReserva : 0;

    const ingresosEmp = round2(materiaGravada + otrosIngresos + pagoMensualXiii + pagoMensualXiv + pagoMensualFr);
    const descuentosEmp = round2(aporteIessPersonal + otrosDescuentos);
    const liquidoRecibir = round2(ingresosEmp - descuentosEmp);

    totalIngresos = round2(totalIngresos + ingresosEmp);
    totalDescuentos = round2(totalDescuentos + descuentosEmp);
    totalIessPersonal = round2(totalIessPersonal + aporteIessPersonal);
    totalIessPatronal = round2(totalIessPatronal + aporteIessPatronal);
    totalNetoPagar = round2(totalNetoPagar + liquidoRecibir);

    const benefAcum = round2((emp.acumulaXiii ? provXiii : 0) + (emp.acumulaXiv ? provXiv : 0) + provVacaciones);
    const frAcum = emp.aplicaFondoReserva && emp.acumulaFondoReserva ? provFondoReserva : 0;
    sumBeneficiosSociales = round2(sumBeneficiosSociales + benefAcum);
    sumFondosReserva = round2(sumFondosReserva + frAcum);
    totalProvisiones = round2(totalProvisiones + benefAcum + frAcum);

    return {
      empleadoId: emp.id,
      diasTrabajados: dias,
      sueldoGanado,
      horasExtra,
      bonificaciones,
      otrosIngresos: round2(otrosIngresos + pagoMensualXiii + pagoMensualXiv + pagoMensualFr),
      aporteIessPersonal,
      otrosDescuentos,
      liquidoRecibir,
      aporteIessPatronal,
      provXiii,
      provXiv,
      provVacaciones,
      provFondoReserva,
      desgloseJson: {
        materiaGravada,
        pagoMensualXiii,
        pagoMensualXiv,
        pagoMensualFr,
        parametrosLaborales: {
          anio: laborParams.anio,
          source: laborParams.source,
          sbu,
          pctIessPersonal: laborParams.pctIessPersonal,
          pctIessPatronal: laborParams.pctIessPatronal,
          pctFondoReserva: laborParams.pctFondoReserva,
          pctProvXiii: laborParams.pctProvXiii,
          pctProvVacaciones: laborParams.pctProvVacaciones,
        },
      },
    };
  });

  const savedRol = await db.transaction(async (tx) => {
    const [hdr] = await tx
      .insert(rolesPago)
      .values({
        rucAccountId: params.rucAccountId,
        periodoClave: params.periodoClave,
        fechaPago: fechaPagoIso,
        sbuVigente: toNumericString(sbu, 2),
        totalIngresos: toNumericString(totalIngresos, 2),
        totalDescuentos: toNumericString(totalDescuentos, 2),
        totalIessPersonal: toNumericString(totalIessPersonal, 2),
        totalIessPatronal: toNumericString(totalIessPatronal, 2),
        totalProvisiones: toNumericString(totalProvisiones, 2),
        totalNetoPagar: toNumericString(totalNetoPagar, 2),
        estado: params.contabilizar !== false ? 'CONTABILIZADO' : 'APROBADO',
        idempotencyKey: idemKey,
        createdByUserId: params.actorUserId ?? null,
      })
      .returning();

    await tx.insert(rolesPagoDetalle).values(
      detLines.map((d) => ({
        rucAccountId: params.rucAccountId,
        rolId: hdr.id,
        empleadoId: d.empleadoId,
        diasTrabajados: d.diasTrabajados,
        sueldoGanado: toNumericString(d.sueldoGanado, 2),
        horasExtra: toNumericString(d.horasExtra, 2),
        bonificaciones: toNumericString(d.bonificaciones, 2),
        otrosIngresos: toNumericString(d.otrosIngresos, 2),
        aporteIessPersonal: toNumericString(d.aporteIessPersonal, 2),
        otrosDescuentos: toNumericString(d.otrosDescuentos, 2),
        liquidoRecibir: toNumericString(d.liquidoRecibir, 2),
        aporteIessPatronal: toNumericString(d.aporteIessPatronal, 2),
        provXiii: toNumericString(d.provXiii, 2),
        provXiv: toNumericString(d.provXiv, 2),
        provVacaciones: toNumericString(d.provVacaciones, 2),
        provFondoReserva: toNumericString(d.provFondoReserva, 2),
        desgloseJson: d.desgloseJson,
      }))
    );

    return hdr;
  });

  // Balanced double-entry accounting journal entry for payroll + IESS + provisions
  let asientoId: number | null = null;
  if (params.contabilizar !== false) {
    const otrosDescTotal = round2(totalDescuentos - totalIessPersonal);
    const totalIessPagar = round2(totalIessPersonal + totalIessPatronal + sumFondosReserva);
    const gastoSueldosYBenef = round2(totalIngresos + sumBeneficiosSociales + sumFondosReserva);

    const lineas: Array<{ cuentaCodigo: string; descripcion: string; debe: number; haber: number }> = [
      { cuentaCodigo: '6.01.01.01', descripcion: `Sueldos y beneficios rol ${params.periodoClave}`, debe: gastoSueldosYBenef, haber: 0 },
    ];
    if (totalIessPatronal > 0) {
      lineas.push({ cuentaCodigo: '6.01.01.02', descripcion: `Aporte patronal IESS ${params.periodoClave}`, debe: totalIessPatronal, haber: 0 });
    }
    if (totalNetoPagar > 0) {
      lineas.push({ cuentaCodigo: '2.01.07.06', descripcion: `Sueldos por pagar ${params.periodoClave}`, debe: 0, haber: totalNetoPagar });
    }
    if (totalIessPagar > 0) {
      lineas.push({ cuentaCodigo: '2.01.07.05', descripcion: `IESS por pagar (pers+pat+FR) ${params.periodoClave}`, debe: 0, haber: totalIessPagar });
    }
    if (sumBeneficiosSociales > 0) {
      lineas.push({ cuentaCodigo: '2.01.07.07', descripcion: `Provisiones XIII/XIV/Vac ${params.periodoClave}`, debe: 0, haber: sumBeneficiosSociales });
    }
    if (otrosDescTotal > 0) {
      lineas.push({ cuentaCodigo: '1.01.02.01', descripcion: `Descuentos/anticipos rol ${params.periodoClave}`, debe: 0, haber: otrosDescTotal });
    }

    const asientoRes = await createAsientoContable(params.rucAccountId, {
      fecha: fechaPagoIso,
      glosa: `Rol de pagos ${params.periodoClave} (${activos.length} colaboradores)`,
      tipoAsiento: 'NOMINA',
      origenModulo: 'NOMINA',
      origenId: String(savedRol.id),
      idempotencyKey: `NOMINA_ROL:${savedRol.id}`,
      createdByUserId: params.actorUserId ?? null,
      lineas,
    });
    asientoId = asientoRes.asiento.id;

    await db
      .update(rolesPago)
      .set({ asientoId, updatedAt: new Date() })
      .where(and(eq(rolesPago.id, savedRol.id), eq(rolesPago.rucAccountId, params.rucAccountId)));
  }

  await recordAuditEvent({
    actorUserId: params.actorUserId ?? null,
    rucAccountId: params.rucAccountId,
    tabla: 'roles_pago',
    registroId: savedRol.id,
    accion: 'INSERT',
    despues: {
      periodoClave: params.periodoClave,
      empleadosCount: activos.length,
      totalIngresos,
      totalIessPersonal,
      totalIessPatronal,
      totalProvisiones,
      totalNetoPagar,
      asientoId,
    },
  });

  return { duplicated: false, rol: await getRolPagoDetalle(params.rucAccountId, savedRol.id) };
}

export async function listRolesPago(rucAccountId: number) {
  const rows = await db
    .select()
    .from(rolesPago)
    .where(eq(rolesPago.rucAccountId, rucAccountId))
    .orderBy(desc(rolesPago.periodoClave), desc(rolesPago.id));
  return rows.map((r) => ({
    ...r,
    sbuVigente: Number(r.sbuVigente),
    totalIngresos: Number(r.totalIngresos),
    totalDescuentos: Number(r.totalDescuentos),
    totalIessPersonal: Number(r.totalIessPersonal),
    totalIessPatronal: Number(r.totalIessPatronal),
    totalProvisiones: Number(r.totalProvisiones),
    totalNetoPagar: Number(r.totalNetoPagar),
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function getRolPagoDetalle(rucAccountId: number, rolId: number) {
  const [hdr] = await db
    .select()
    .from(rolesPago)
    .where(and(eq(rolesPago.id, rolId), eq(rolesPago.rucAccountId, rucAccountId)))
    .limit(1);
  if (!hdr) return null;

  const det = await db
    .select({
      id: rolesPagoDetalle.id,
      empleadoId: rolesPagoDetalle.empleadoId,
      identificacion: empleados.identificacion,
      nombres: empleados.nombres,
      apellidos: empleados.apellidos,
      cargo: empleados.cargo,
      diasTrabajados: rolesPagoDetalle.diasTrabajados,
      sueldoGanado: rolesPagoDetalle.sueldoGanado,
      horasExtra: rolesPagoDetalle.horasExtra,
      bonificaciones: rolesPagoDetalle.bonificaciones,
      otrosIngresos: rolesPagoDetalle.otrosIngresos,
      aporteIessPersonal: rolesPagoDetalle.aporteIessPersonal,
      otrosDescuentos: rolesPagoDetalle.otrosDescuentos,
      liquidoRecibir: rolesPagoDetalle.liquidoRecibir,
      aporteIessPatronal: rolesPagoDetalle.aporteIessPatronal,
      provXiii: rolesPagoDetalle.provXiii,
      provXiv: rolesPagoDetalle.provXiv,
      provVacaciones: rolesPagoDetalle.provVacaciones,
      provFondoReserva: rolesPagoDetalle.provFondoReserva,
    })
    .from(rolesPagoDetalle)
    .innerJoin(empleados, eq(rolesPagoDetalle.empleadoId, empleados.id))
    .where(and(eq(rolesPagoDetalle.rucAccountId, rucAccountId), eq(rolesPagoDetalle.rolId, rolId)));

  return {
    ...hdr,
    sbuVigente: Number(hdr.sbuVigente),
    totalIngresos: Number(hdr.totalIngresos),
    totalDescuentos: Number(hdr.totalDescuentos),
    totalIessPersonal: Number(hdr.totalIessPersonal),
    totalIessPatronal: Number(hdr.totalIessPatronal),
    totalProvisiones: Number(hdr.totalProvisiones),
    totalNetoPagar: Number(hdr.totalNetoPagar),
    detalles: det.map((d) => ({
      ...d,
      sueldoGanado: Number(d.sueldoGanado),
      horasExtra: Number(d.horasExtra),
      bonificaciones: Number(d.bonificaciones),
      otrosIngresos: Number(d.otrosIngresos),
      aporteIessPersonal: Number(d.aporteIessPersonal),
      otrosDescuentos: Number(d.otrosDescuentos),
      liquidoRecibir: Number(d.liquidoRecibir),
      aporteIessPatronal: Number(d.aporteIessPatronal),
      provXiii: Number(d.provXiii),
      provXiv: Number(d.provXiv),
      provVacaciones: Number(d.provVacaciones),
      provFondoReserva: Number(d.provFondoReserva),
    })),
  };
}
