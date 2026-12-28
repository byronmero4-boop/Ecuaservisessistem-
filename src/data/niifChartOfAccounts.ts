import type { ContabilidadData, CuentaContable } from '../types/accounting';

const acc = (
  codigo: string,
  nombre: string,
  grupo: CuentaContable['grupo'],
  naturaleza: CuentaContable['naturaleza'],
  subgrupo: CuentaContable['subgrupo'],
  flujoEfectivo: CuentaContable['flujoEfectivo'],
  esMovimiento = true
): CuentaContable => ({
  codigo,
  nombre,
  grupo,
  naturaleza,
  subgrupo,
  flujoEfectivo,
  esMovimiento,
  saldoInicialDebe: 0,
  saldoInicialHaber: 0,
  activa: true,
  esSistema: true,
});

/**
 * Plan de cuentas base alineado a NIIF para PYMES y estructura de la
 * Superintendencia de Compañías, Valores y Seguros del Ecuador.
 */
export const DEFAULT_NIIF_ACCOUNTS: CuentaContable[] = [
  // 1. ACTIVO
  acc('1.01.01.01', 'Caja general', 'ACTIVO', 'DEUDORA', 'ACTIVO_CORRIENTE', 'EFECTIVO'),
  acc('1.01.01.02', 'Caja chica', 'ACTIVO', 'DEUDORA', 'ACTIVO_CORRIENTE', 'EFECTIVO'),
  acc('1.01.01.03', 'Bancos — Cuenta corriente', 'ACTIVO', 'DEUDORA', 'ACTIVO_CORRIENTE', 'EFECTIVO'),
  acc('1.01.01.04', 'Bancos — Cuenta de ahorros', 'ACTIVO', 'DEUDORA', 'ACTIVO_CORRIENTE', 'EFECTIVO'),
  acc('1.01.02.01', 'Cuentas y documentos por cobrar clientes', 'ACTIVO', 'DEUDORA', 'ACTIVO_CORRIENTE', 'OPERACION'),
  acc('1.01.02.02', 'Provisión cuentas incobrables (-)', 'ACTIVO', 'ACREEDORA', 'ACTIVO_CORRIENTE', 'OPERACION'),
  acc('1.01.03.01', 'Inventario de mercaderías', 'ACTIVO', 'DEUDORA', 'ACTIVO_CORRIENTE', 'OPERACION'),
  acc('1.01.05.01', 'Crédito tributario a favor IVA (F104 520)', 'ACTIVO', 'DEUDORA', 'ACTIVO_CORRIENTE', 'OPERACION'),
  acc('1.01.05.02', 'Crédito tributario retenciones IVA recibidas', 'ACTIVO', 'DEUDORA', 'ACTIVO_CORRIENTE', 'OPERACION'),
  acc('1.01.05.03', 'Crédito tributario retenciones Renta (IR)', 'ACTIVO', 'DEUDORA', 'ACTIVO_CORRIENTE', 'OPERACION'),
  acc('1.01.05.04', 'Anticipo de Impuesto a la Renta', 'ACTIVO', 'DEUDORA', 'ACTIVO_CORRIENTE', 'OPERACION'),
  acc('1.02.01.01', 'Muebles y enseres', 'ACTIVO', 'DEUDORA', 'ACTIVO_NO_CORRIENTE', 'INVERSION'),
  acc('1.02.01.02', 'Equipos de computación y software', 'ACTIVO', 'DEUDORA', 'ACTIVO_NO_CORRIENTE', 'INVERSION'),
  acc('1.02.01.03', 'Vehículos', 'ACTIVO', 'DEUDORA', 'ACTIVO_NO_CORRIENTE', 'INVERSION'),
  acc('1.02.01.04', 'Maquinaria y equipo', 'ACTIVO', 'DEUDORA', 'ACTIVO_NO_CORRIENTE', 'INVERSION'),
  acc('1.02.01.09', 'Depreciación acumulada PPE (-)', 'ACTIVO', 'ACREEDORA', 'ACTIVO_NO_CORRIENTE', 'OPERACION'),

  // 2. PASIVO
  acc('2.01.03.01', 'Cuentas y documentos por pagar proveedores', 'PASIVO', 'ACREEDORA', 'PASIVO_CORRIENTE', 'OPERACION'),
  acc('2.01.07.01', 'IVA en ventas por pagar (F104 421)', 'PASIVO', 'ACREEDORA', 'PASIVO_CORRIENTE', 'OPERACION'),
  acc('2.01.07.02', 'Retenciones en la fuente IR por pagar (F103)', 'PASIVO', 'ACREEDORA', 'PASIVO_CORRIENTE', 'OPERACION'),
  acc('2.01.07.03', 'Retenciones de IVA por pagar', 'PASIVO', 'ACREEDORA', 'PASIVO_CORRIENTE', 'OPERACION'),
  acc('2.01.07.04', 'Impuesto a la Renta por pagar', 'PASIVO', 'ACREEDORA', 'PASIVO_CORRIENTE', 'OPERACION'),
  acc('2.01.07.05', 'Obligaciones con el IESS por pagar', 'PASIVO', 'ACREEDORA', 'PASIVO_CORRIENTE', 'OPERACION'),
  acc('2.01.07.06', 'Sueldos y salarios por pagar', 'PASIVO', 'ACREEDORA', 'PASIVO_CORRIENTE', 'OPERACION'),
  acc('2.01.07.07', 'Beneficios sociales por pagar (13ro / 14to)', 'PASIVO', 'ACREEDORA', 'PASIVO_CORRIENTE', 'OPERACION'),
  acc('2.01.07.08', 'Participación trabajadores 15% por pagar', 'PASIVO', 'ACREEDORA', 'PASIVO_CORRIENTE', 'OPERACION'),
  acc('2.02.03.01', 'Obligaciones bancarias a largo plazo', 'PASIVO', 'ACREEDORA', 'PASIVO_NO_CORRIENTE', 'FINANCIAMIENTO'),
  acc('2.02.03.02', 'Préstamos de accionistas / socios LP', 'PASIVO', 'ACREEDORA', 'PASIVO_NO_CORRIENTE', 'FINANCIAMIENTO'),

  // 3. PATRIMONIO
  acc('3.01.01.01', 'Capital suscrito y/o asignado', 'PATRIMONIO', 'ACREEDORA', 'PATRIMONIO', 'FINANCIAMIENTO'),
  acc('3.04.01.01', 'Reserva legal', 'PATRIMONIO', 'ACREEDORA', 'PATRIMONIO', 'FINANCIAMIENTO'),
  acc('3.06.01.01', 'Utilidades acumuladas ejercicios anteriores', 'PATRIMONIO', 'ACREEDORA', 'PATRIMONIO', 'FINANCIAMIENTO'),
  acc('3.06.02.01', 'Pérdidas acumuladas ejercicios anteriores (-)', 'PATRIMONIO', 'DEUDORA', 'PATRIMONIO', 'FINANCIAMIENTO'),

  // 4. INGRESOS
  acc('4.01.01.01', 'Ventas locales gravadas IVA', 'INGRESO', 'ACREEDORA', 'INGRESOS_OPERACIONALES', 'OPERACION'),
  acc('4.01.01.02', 'Ventas locales tarifa 0%', 'INGRESO', 'ACREEDORA', 'INGRESOS_OPERACIONALES', 'OPERACION'),
  acc('4.01.02.01', 'Prestación de servicios gravada IVA', 'INGRESO', 'ACREEDORA', 'INGRESOS_OPERACIONALES', 'OPERACION'),
  acc('4.01.09.01', 'Descuentos y devoluciones en ventas (-)', 'INGRESO', 'DEUDORA', 'DEVOLUCIONES_VENTAS', 'OPERACION'),
  acc('4.03.01.01', 'Otros ingresos y rendimientos financieros', 'INGRESO', 'ACREEDORA', 'OTROS_INGRESOS', 'OPERACION'),

  // 5. COSTOS
  acc('5.01.01.01', 'Costo de ventas y producción', 'COSTO', 'DEUDORA', 'COSTO_VENTAS', 'OPERACION'),
  acc('5.01.02.01', 'Compras netas de mercadería / inventario', 'COSTO', 'DEUDORA', 'COSTO_VENTAS', 'OPERACION'),

  // 6. GASTOS
  acc('6.01.01.01', 'Sueldos, salarios y beneficios sociales', 'GASTO', 'DEUDORA', 'GASTOS_OPERACIONALES', 'OPERACION'),
  acc('6.01.01.02', 'Aporte patronal IESS', 'GASTO', 'DEUDORA', 'GASTOS_OPERACIONALES', 'OPERACION'),
  acc('6.01.02.01', 'Honorarios profesionales', 'GASTO', 'DEUDORA', 'GASTOS_OPERACIONALES', 'OPERACION'),
  acc('6.01.03.01', 'Arrendamientos de local u oficina', 'GASTO', 'DEUDORA', 'GASTOS_OPERACIONALES', 'OPERACION'),
  acc('6.01.04.01', 'Servicios básicos y telecomunicaciones', 'GASTO', 'DEUDORA', 'GASTOS_OPERACIONALES', 'OPERACION'),
  acc('6.01.05.01', 'Suministros y materiales de oficina', 'GASTO', 'DEUDORA', 'GASTOS_OPERACIONALES', 'OPERACION'),
  acc('6.01.06.01', 'Mantenimiento y reparaciones', 'GASTO', 'DEUDORA', 'GASTOS_OPERACIONALES', 'OPERACION'),
  acc('6.01.07.01', 'Depreciación de propiedad, planta y equipo', 'GASTO', 'DEUDORA', 'GASTOS_OPERACIONALES', 'OPERACION'),
  acc('6.01.08.01', 'Combustibles, lubricantes y movilización', 'GASTO', 'DEUDORA', 'GASTOS_OPERACIONALES', 'OPERACION'),
  acc('6.01.09.01', 'IVA cargado al gasto / costo (sin crédito)', 'GASTO', 'DEUDORA', 'GASTOS_OPERACIONALES', 'OPERACION'),
  acc('6.01.10.01', 'Otros gastos administrativos y operativos', 'GASTO', 'DEUDORA', 'GASTOS_OPERACIONALES', 'OPERACION'),
  acc('6.02.01.01', 'Publicidad, marketing y gastos de venta', 'GASTO', 'DEUDORA', 'GASTOS_OPERACIONALES', 'OPERACION'),
  acc('6.03.01.01', 'Comisiones y cargos bancarios', 'GASTO', 'DEUDORA', 'GASTOS_FINANCIEROS', 'OPERACION'),
  acc('6.03.02.01', 'Intereses financieros', 'GASTO', 'DEUDORA', 'GASTOS_FINANCIEROS', 'OPERACION'),
  acc('6.03.09.01', 'Impuestos, tasas y contribuciones', 'GASTO', 'DEUDORA', 'OTROS_GASTOS', 'OPERACION'),
];

export function createEmptyContabilidadData(): ContabilidadData {
  return {
    planCuentas: DEFAULT_NIIF_ACCOUNTS.map((a) => ({ ...a })),
    asientos: [],
    cuentasBancarias: [],
    movimientosBancarios: [],
    conciliaciones: [],
    tarifaIrSociedades: 25,
    calcularParticipacionTrabajadores: true,
  };
}

export function ensureContabilidadData(raw?: ContabilidadData | null): ContabilidadData {
  if (!raw || !Array.isArray(raw.planCuentas) || raw.planCuentas.length === 0) {
    return createEmptyContabilidadData();
  }
  const existingCodes = new Set(raw.planCuentas.map((a) => a.codigo));
  const mergedPlan = [...raw.planCuentas];
  for (const def of DEFAULT_NIIF_ACCOUNTS) {
    if (!existingCodes.has(def.codigo)) {
      mergedPlan.push({ ...def });
    }
  }
  mergedPlan.sort((a, b) => a.codigo.localeCompare(b.codigo));
  return {
    planCuentas: mergedPlan,
    asientos: Array.isArray(raw.asientos) ? raw.asientos : [],
    cuentasBancarias: Array.isArray(raw.cuentasBancarias) ? raw.cuentasBancarias : [],
    movimientosBancarios: Array.isArray(raw.movimientosBancarios) ? raw.movimientosBancarios : [],
    conciliaciones: Array.isArray(raw.conciliaciones) ? raw.conciliaciones : [],
    tarifaIrSociedades:
      typeof raw.tarifaIrSociedades === 'number' && Number.isFinite(raw.tarifaIrSociedades)
        ? raw.tarifaIrSociedades
        : 25,
    calcularParticipacionTrabajadores: raw.calcularParticipacionTrabajadores !== false,
    lastAutoSyncAt: raw.lastAutoSyncAt,
  };
}
