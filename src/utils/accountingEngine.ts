import type { Comprobante, ComprobanteRecibido } from '../types/sri';
import {
  AsientoContable,
  AsientoLinea,
  ConciliacionBancaria,
  ContabilidadData,
  CuentaBancaria,
  CuentaContable,
  MovimientoBancario,
  isBankInflow,
} from '../types/accounting';
import { round2 } from './sri';
import { hasDerechoCreditoTributario, resolveSustentoTributario } from './sriTax';

function makeLineId(): string {
  return `ln-${Math.random().toString(36).slice(2, 9)}`;
}

export function getAsientoTotals(lineas: AsientoLinea[]): {
  debe: number;
  haber: number;
  diferencia: number;
  cuadrado: boolean;
} {
  const debe = round2(lineas.reduce((s, l) => s + (Number(l.debe) || 0), 0));
  const haber = round2(lineas.reduce((s, l) => s + (Number(l.haber) || 0), 0));
  const diferencia = round2(debe - haber);
  return {
    debe,
    haber,
    diferencia,
    cuadrado: debe > 0 && Math.abs(diferencia) < 0.01,
  };
}

export function nextAsientoNumber(asientos: AsientoContable[], fecha: string): string {
  const year = (fecha || new Date().toISOString().slice(0, 10)).slice(0, 4);
  const prefix = `AS-${year}-`;
  let maxNum = 0;
  for (const a of asientos) {
    if (a.numero.startsWith(prefix)) {
      const n = parseInt(a.numero.slice(prefix.length), 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return `${prefix}${String(maxNum + 1).padStart(4, '0')}`;
}

function resolveSalesPaymentDebitAccount(c: Comprobante): string {
  const pagos = c.pagos || [];
  if (pagos.some((p) => (Number(p.plazo) || 0) > 0)) {
    return '1.01.02.01'; // Clientes por cobrar (crédito)
  }
  const firstCode = pagos[0]?.formaPago;
  if (firstCode === '01') return '1.01.01.01'; // Caja general
  if (firstCode === '16' || firstCode === '19' || firstCode === '20') {
    return '1.01.01.03'; // Bancos — Cuenta corriente
  }
  return '1.01.02.01';
}

function resolvePurchaseCreditAccount(r: ComprobanteRecibido): string {
  if (r.formaPago === '01') return '1.01.01.01'; // Caja general
  if (r.formaPago === '16' || r.formaPago === '19' || r.formaPago === '20') {
    return '1.01.01.03'; // Bancos — Cuenta corriente
  }
  return '2.01.03.01'; // Proveedores por pagar
}

/**
 * Genera asientos contables balanceados (partida doble) desde comprobantes SRI
 * emitidos y recibidos. Es idempotente: no duplica documentos ya sincronizados.
 * Respeta la clasificación tributaria de Crédito IVA vs IVA al gasto / IR.
 */
export function generateAsientosFromSriDocs(params: {
  data: ContabilidadData;
  comprobantes: Comprobante[];
  recibidos: ComprobanteRecibido[];
}): { nextData: ContabilidadData; added: number; skipped: number } {
  const existingOrigins = new Set<string>();
  for (const a of params.data.asientos) {
    if (a.origenModulo && a.origenId && a.estado !== 'ANULADO') {
      existingOrigins.add(`${a.origenModulo}:${a.origenId}`);
    }
  }

  const created: AsientoContable[] = [];
  const workingList = [...params.data.asientos];
  let skipped = 0;

  const pushEntry = (entry: Omit<AsientoContable, 'id' | 'numero' | 'createdAt'>) => {
    const key = `${entry.origenModulo}:${entry.origenId}`;
    if (existingOrigins.has(key)) {
      skipped += 1;
      return;
    }
    const cleanLines = entry.lineas.filter((l) => l.debe > 0.004 || l.haber > 0.004);
    const check = getAsientoTotals(cleanLines);
    if (!check.cuadrado) {
      skipped += 1;
      return;
    }
    const numero = nextAsientoNumber(workingList, entry.fecha);
    const full: AsientoContable = {
      ...entry,
      lineas: cleanLines,
      id: `as-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      numero,
      createdAt: new Date().toISOString(),
    };
    workingList.push(full);
    created.push(full);
    existingOrigins.add(key);
  };

  // 1. Ventas emitidas (01) y Notas de crédito ventas (04)
  for (const c of params.comprobantes) {
    if (c.estado === 'ANULADO') continue;
    const total = round2(c.totales.importeTotal);
    const iva = round2(c.totales.totalIva);
    const baseGrav = round2(
      c.totales.subtotalIva15 + c.totales.subtotalIva12 + c.totales.subtotalIva5
    );
    const base0 = round2(
      c.totales.subtotalIva0 + c.totales.subtotalNoObjeto + c.totales.subtotalExento
    );
    if (total <= 0) continue;

    if (c.tipoDocumento === '01') {
      const debitAcc = resolveSalesPaymentDebitAccount(c);
      const lineas: AsientoLinea[] = [
        {
          id: makeLineId(),
          cuentaCodigo: debitAcc,
          descripcion: `Cobro / CXC Factura ${c.numeroCompleto}`,
          debe: total,
          haber: 0,
        },
      ];
      if (baseGrav > 0) {
        lineas.push({
          id: makeLineId(),
          cuentaCodigo: '4.01.01.01',
          descripcion: 'Ventas gravadas IVA',
          debe: 0,
          haber: baseGrav,
        });
      }
      if (base0 > 0) {
        lineas.push({
          id: makeLineId(),
          cuentaCodigo: '4.01.01.02',
          descripcion: 'Ventas tarifa 0% / no objeto',
          debe: 0,
          haber: base0,
        });
      }
      if (iva > 0) {
        lineas.push({
          id: makeLineId(),
          cuentaCodigo: '2.01.07.01',
          descripcion: 'IVA en ventas por pagar',
          debe: 0,
          haber: iva,
        });
      }
      const residual = round2(total - (baseGrav + base0 + iva));
      if (Math.abs(residual) >= 0.01) {
        if (residual > 0) {
          lineas.push({
            id: makeLineId(),
            cuentaCodigo: '4.03.01.01',
            descripcion: 'Propina / ajuste redondeo',
            debe: 0,
            haber: residual,
          });
        } else {
          lineas.push({
            id: makeLineId(),
            cuentaCodigo: '6.01.10.01',
            descripcion: 'Ajuste redondeo',
            debe: Math.abs(residual),
            haber: 0,
          });
        }
      }
      pushEntry({
        fecha: c.fechaEmision,
        tipo: 'AUTO_VENTA',
        glosa: `Venta Factura ${c.numeroCompleto} — ${c.comprador.razonSocial}`,
        referencia: c.numeroCompleto,
        origenModulo: 'VENTA',
        origenId: c.id,
        estado: 'CONTABILIZADO',
        lineas,
      });
    } else if (c.tipoDocumento === '04') {
      const creditAcc = resolveSalesPaymentDebitAccount(c);
      const subTotal = round2(baseGrav + base0);
      const lineas: AsientoLinea[] = [
        {
          id: makeLineId(),
          cuentaCodigo: '4.01.09.01',
          descripcion: `Devolución / descuento NC ${c.numeroCompleto}`,
          debe: subTotal,
          haber: 0,
        },
        ...(iva > 0
          ? [
              {
                id: makeLineId(),
                cuentaCodigo: '2.01.07.01',
                descripcion: 'Reverso IVA en ventas',
                debe: iva,
                haber: 0,
              },
            ]
          : []),
        {
          id: makeLineId(),
          cuentaCodigo: creditAcc,
          descripcion: `Aplicación NC ${c.numeroCompleto}`,
          debe: 0,
          haber: total,
        },
      ];
      pushEntry({
        fecha: c.fechaEmision,
        tipo: 'AUTO_VENTA',
        glosa: `Nota de crédito venta ${c.numeroCompleto} — ${c.comprador.razonSocial}`,
        referencia: c.numeroCompleto,
        origenModulo: 'NC_VENTA',
        origenId: c.id,
        estado: 'CONTABILIZADO',
        lineas,
      });
    }
  }

  // 2. Compras recibidas (01, 02, 03, 05), NC recibidas (04) y Retenciones (07)
  for (const r of params.recibidos) {
    if (r.tipo === '07') {
      const retIva = round2(r.valorRetencionIva || 0);
      const retIr = round2(r.valorRetencionRenta || 0);
      const sumRet = round2(retIva + retIr);
      if (sumRet <= 0) continue;
      pushEntry({
        fecha: r.fechaEmision,
        tipo: 'AUTO_RETENCION',
        glosa: `Retención recibida ${r.numeroComprobante} — ${r.razonSocialEmisor}`,
        referencia: r.numeroComprobante,
        origenModulo: 'RETENCION',
        origenId: r.id,
        estado: 'CONTABILIZADO',
        lineas: [
          ...(retIva > 0
            ? [
                {
                  id: makeLineId(),
                  cuentaCodigo: '1.01.05.02',
                  descripcion: 'Crédito tributario retención IVA',
                  debe: retIva,
                  haber: 0,
                },
              ]
            : []),
          ...(retIr > 0
            ? [
                {
                  id: makeLineId(),
                  cuentaCodigo: '1.01.05.03',
                  descripcion: 'Crédito tributario retención Renta IR',
                  debe: retIr,
                  haber: 0,
                },
              ]
            : []),
          {
            id: makeLineId(),
            cuentaCodigo: '1.01.02.01',
            descripcion: `Cruce retención ${r.numeroComprobante}`,
            debe: 0,
            haber: sumRet,
          },
        ],
      });
      continue;
    }

    const total = round2(r.importeTotal || 0);
    const iva = round2(r.iva || 0);
    const sub = round2(r.valorSinImpuestos || total - iva);
    if (total <= 0) continue;

    const isCT = hasDerechoCreditoTributario(r);
    const sustento = resolveSustentoTributario(r);
    const baseAccount =
      sustento === '06' || sustento === '07'
        ? '5.01.02.01'
        : sustento === '03' || sustento === '04'
          ? '1.02.01.02'
          : '6.01.10.01';
    const ivaAccount = isCT ? '1.01.05.01' : '6.01.09.01';
    const payAccount = resolvePurchaseCreditAccount(r);

    if (r.tipo === '04') {
      const lineas: AsientoLinea[] = [
        {
          id: makeLineId(),
          cuentaCodigo: payAccount,
          descripcion: `NC recibida ${r.numeroComprobante}`,
          debe: total,
          haber: 0,
        },
        {
          id: makeLineId(),
          cuentaCodigo: baseAccount,
          descripcion: `Reverso compra NC ${r.numeroComprobante}`,
          debe: 0,
          haber: sub,
        },
        ...(iva > 0
          ? [
              {
                id: makeLineId(),
                cuentaCodigo: ivaAccount,
                descripcion: isCT
                  ? 'Reverso crédito tributario IVA'
                  : 'Reverso IVA cargado al gasto',
                debe: 0,
                haber: iva,
              },
            ]
          : []),
      ];
      pushEntry({
        fecha: r.fechaEmision,
        tipo: 'AUTO_COMPRA',
        glosa: `Nota de crédito compra ${r.numeroComprobante} — ${r.razonSocialEmisor}`,
        referencia: r.numeroComprobante,
        origenModulo: 'NC_COMPRA',
        origenId: r.id,
        estado: 'CONTABILIZADO',
        lineas,
      });
    } else {
      const lineas: AsientoLinea[] = [
        {
          id: makeLineId(),
          cuentaCodigo: baseAccount,
          descripcion: `Compra sustento ${sustento} — ${r.razonSocialEmisor}`,
          debe: sub,
          haber: 0,
        },
        ...(iva > 0
          ? [
              {
                id: makeLineId(),
                cuentaCodigo: ivaAccount,
                descripcion: isCT
                  ? 'Crédito tributario IVA (F104 520)'
                  : 'IVA al gasto / costo IR (F104 521)',
                debe: iva,
                haber: 0,
              },
            ]
          : []),
        {
          id: makeLineId(),
          cuentaCodigo: payAccount,
          descripcion: `Obligación / pago ${r.numeroComprobante}`,
          debe: 0,
          haber: total,
        },
      ];
      pushEntry({
        fecha: r.fechaEmision,
        tipo: 'AUTO_COMPRA',
        glosa: `${r.tipo === '02' ? 'Nota de venta' : 'Compra'} ${r.numeroComprobante} — ${r.razonSocialEmisor}`,
        referencia: r.numeroComprobante,
        origenModulo: 'COMPRA',
        origenId: r.id,
        estado: 'CONTABILIZADO',
        lineas,
      });
    }
  }

  return {
    nextData: {
      ...params.data,
      asientos: [...params.data.asientos, ...created].sort((a, b) =>
        a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : b.numero.localeCompare(a.numero)
      ),
      lastAutoSyncAt: new Date().toISOString(),
    },
    added: created.length,
    skipped,
  };
}

export interface TrialBalanceRow {
  cuenta: CuentaContable;
  saldoInicialDebe: number;
  saldoInicialHaber: number;
  movimientoDebe: number;
  movimientoHaber: number;
  sumaDebe: number;
  sumaHaber: number;
  saldoDeudor: number;
  saldoAcreedor: number;
  /** Positive balance in the account's natural direction. */
  saldoNetoNatural: number;
}

export interface TrialBalanceResult {
  rows: TrialBalanceRow[];
  totalSumaDebe: number;
  totalSumaHaber: number;
  totalSaldoDeudor: number;
  totalSaldoAcreedor: number;
  cuadrado: boolean;
}

export interface LedgerEntry {
  asientoId: string;
  numero: string;
  fecha: string;
  glosa: string;
  debe: number;
  haber: number;
  saldoAcumulado: number;
}

export function calculateTrialBalance(
  data: ContabilidadData,
  dateFrom?: string,
  dateTo?: string
): TrialBalanceResult {
  const posted = data.asientos.filter((a) => a.estado === 'CONTABILIZADO');

  const agg = new Map<
    string,
    { preDebe: number; preHaber: number; movDebe: number; movHaber: number }
  >();
  for (const acc of data.planCuentas) {
    agg.set(acc.codigo, {
      preDebe: Number(acc.saldoInicialDebe) || 0,
      preHaber: Number(acc.saldoInicialHaber) || 0,
      movDebe: 0,
      movHaber: 0,
    });
  }

  for (const a of posted) {
    if (dateTo && a.fecha > dateTo) continue;
    const isBeforeRange = Boolean(dateFrom && a.fecha < dateFrom);
    for (const l of a.lineas) {
      let cur = agg.get(l.cuentaCodigo);
      if (!cur) {
        cur = { preDebe: 0, preHaber: 0, movDebe: 0, movHaber: 0 };
        agg.set(l.cuentaCodigo, cur);
      }
      if (isBeforeRange) {
        cur.preDebe += Number(l.debe) || 0;
        cur.preHaber += Number(l.haber) || 0;
      } else {
        cur.movDebe += Number(l.debe) || 0;
        cur.movHaber += Number(l.haber) || 0;
      }
    }
  }

  const rows: TrialBalanceRow[] = [];
  let totalSumaDebe = 0;
  let totalSumaHaber = 0;
  let totalSaldoDeudor = 0;
  let totalSaldoAcreedor = 0;

  for (const acc of data.planCuentas) {
    const cur = agg.get(acc.codigo);
    if (!cur) continue;
    const sumaDebe = round2(cur.preDebe + cur.movDebe);
    const sumaHaber = round2(cur.preHaber + cur.movHaber);
    if (sumaDebe === 0 && sumaHaber === 0) continue;

    const diff = round2(sumaDebe - sumaHaber);
    const saldoDeudor = diff > 0 ? diff : 0;
    const saldoAcreedor = diff < 0 ? Math.abs(diff) : 0;
    const saldoNetoNatural =
      acc.naturaleza === 'DEUDORA' ? round2(sumaDebe - sumaHaber) : round2(sumaHaber - sumaDebe);

    totalSumaDebe = round2(totalSumaDebe + sumaDebe);
    totalSumaHaber = round2(totalSumaHaber + sumaHaber);
    totalSaldoDeudor = round2(totalSaldoDeudor + saldoDeudor);
    totalSaldoAcreedor = round2(totalSaldoAcreedor + saldoAcreedor);

    rows.push({
      cuenta: acc,
      saldoInicialDebe: round2(cur.preDebe),
      saldoInicialHaber: round2(cur.preHaber),
      movimientoDebe: round2(cur.movDebe),
      movimientoHaber: round2(cur.movHaber),
      sumaDebe,
      sumaHaber,
      saldoDeudor,
      saldoAcreedor,
      saldoNetoNatural,
    });
  }

  rows.sort((a, b) => a.cuenta.codigo.localeCompare(b.cuenta.codigo));

  return {
    rows,
    totalSumaDebe,
    totalSumaHaber,
    totalSaldoDeudor,
    totalSaldoAcreedor,
    cuadrado:
      Math.abs(totalSumaDebe - totalSumaHaber) < 0.01 &&
      Math.abs(totalSaldoDeudor - totalSaldoAcreedor) < 0.01,
  };
}

export function calculateAccountLedger(
  data: ContabilidadData,
  cuentaCodigo: string,
  dateFrom?: string,
  dateTo?: string
): { saldoInicial: number; movimientos: LedgerEntry[]; saldoFinal: number } {
  const cuenta = data.planCuentas.find((c) => c.codigo === cuentaCodigo);
  const nature = cuenta?.naturaleza || 'DEUDORA';
  let running =
    nature === 'DEUDORA'
      ? round2((cuenta?.saldoInicialDebe || 0) - (cuenta?.saldoInicialHaber || 0))
      : round2((cuenta?.saldoInicialHaber || 0) - (cuenta?.saldoInicialDebe || 0));

  const posted = data.asientos
    .filter((a) => a.estado === 'CONTABILIZADO')
    .slice()
    .sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : a.numero.localeCompare(b.numero)));

  const movimientos: LedgerEntry[] = [];
  let saldoInicial = running;

  for (const a of posted) {
    if (dateTo && a.fecha > dateTo) continue;
    for (const l of a.lineas) {
      if (l.cuentaCodigo !== cuentaCodigo) continue;
      const d = round2(Number(l.debe) || 0);
      const h = round2(Number(l.haber) || 0);
      const delta = nature === 'DEUDORA' ? d - h : h - d;
      running = round2(running + delta);
      if (dateFrom && a.fecha < dateFrom) {
        saldoInicial = running;
      } else {
        movimientos.push({
          asientoId: a.id,
          numero: a.numero,
          fecha: a.fecha,
          glosa: l.descripcion ? `${a.glosa} — ${l.descripcion}` : a.glosa,
          debe: d,
          haber: h,
          saldoAcumulado: running,
        });
      }
    }
  }

  return { saldoInicial, movimientos, saldoFinal: running };
}

export interface StatementLine {
  codigo: string;
  nombre: string;
  valor: number;
}

export interface EstadoResultadosResult {
  ingresosOperacionales: StatementLine[];
  devolucionesVentas: StatementLine[];
  otrosIngresos: StatementLine[];
  costoVentas: StatementLine[];
  gastosOperacionales: StatementLine[];
  gastosFinancieros: StatementLine[];
  otrosGastos: StatementLine[];
  totalIngresosBrutos: number;
  totalDevoluciones: number;
  ventasNetas: number;
  totalCostoVentas: number;
  utilidadBruta: number;
  totalGastosOperacionales: number;
  utilidadOperativa: number;
  totalOtrosIngresos: number;
  totalGastosFinancieros: number;
  totalOtrosGastos: number;
  utilidadAntesImpuestos: number;
  participacionTrabajadores: number;
  baseImponibleIr: number;
  impuestoRenta: number;
  utilidadNeta: number;
}

export function calculateEstadoResultados(
  data: ContabilidadData,
  dateFrom?: string,
  dateTo?: string
): EstadoResultadosResult {
  const tb = calculateTrialBalance(data, dateFrom, dateTo);
  const ingresosOperacionales: StatementLine[] = [];
  const devolucionesVentas: StatementLine[] = [];
  const otrosIngresos: StatementLine[] = [];
  const costoVentas: StatementLine[] = [];
  const gastosOperacionales: StatementLine[] = [];
  const gastosFinancieros: StatementLine[] = [];
  const otrosGastos: StatementLine[] = [];

  for (const r of tb.rows) {
    const val = round2(r.cuenta.naturaleza === 'ACREEDORA' ? r.movimientoHaber - r.movimientoDebe : r.movimientoDebe - r.movimientoHaber);
    if (Math.abs(val) < 0.005) continue;
    const item = { codigo: r.cuenta.codigo, nombre: r.cuenta.nombre, valor: val };
    switch (r.cuenta.subgrupo) {
      case 'INGRESOS_OPERACIONALES':
        ingresosOperacionales.push(item);
        break;
      case 'DEVOLUCIONES_VENTAS':
        devolucionesVentas.push(item);
        break;
      case 'OTROS_INGRESOS':
        otrosIngresos.push(item);
        break;
      case 'COSTO_VENTAS':
        costoVentas.push(item);
        break;
      case 'GASTOS_OPERACIONALES':
        gastosOperacionales.push(item);
        break;
      case 'GASTOS_FINANCIEROS':
        gastosFinancieros.push(item);
        break;
      case 'OTROS_GASTOS':
        otrosGastos.push(item);
        break;
      default:
        break;
    }
  }

  const sum = (arr: StatementLine[]) => round2(arr.reduce((s, x) => s + x.valor, 0));

  const totalIngresosBrutos = sum(ingresosOperacionales);
  const totalDevoluciones = sum(devolucionesVentas);
  const ventasNetas = round2(totalIngresosBrutos - totalDevoluciones);
  const totalCostoVentas = sum(costoVentas);
  const utilidadBruta = round2(ventasNetas - totalCostoVentas);
  const totalGastosOperacionales = sum(gastosOperacionales);
  const utilidadOperativa = round2(utilidadBruta - totalGastosOperacionales);
  const totalOtrosIngresos = sum(otrosIngresos);
  const totalGastosFinancieros = sum(gastosFinancieros);
  const totalOtrosGastos = sum(otrosGastos);
  const utilidadAntesImpuestos = round2(
    utilidadOperativa + totalOtrosIngresos - totalGastosFinancieros - totalOtrosGastos
  );

  const calcPart = data.calcularParticipacionTrabajadores !== false;
  const irRate =
    typeof data.tarifaIrSociedades === 'number' ? Math.max(0, data.tarifaIrSociedades) : 25;

  const participacionTrabajadores =
    calcPart && utilidadAntesImpuestos > 0 ? round2(utilidadAntesImpuestos * 0.15) : 0;
  const baseImponibleIr = round2(utilidadAntesImpuestos - participacionTrabajadores);
  const impuestoRenta = baseImponibleIr > 0 ? round2((baseImponibleIr * irRate) / 100) : 0;
  const utilidadNeta = round2(baseImponibleIr - impuestoRenta);

  return {
    ingresosOperacionales,
    devolucionesVentas,
    otrosIngresos,
    costoVentas,
    gastosOperacionales,
    gastosFinancieros,
    otrosGastos,
    totalIngresosBrutos,
    totalDevoluciones,
    ventasNetas,
    totalCostoVentas,
    utilidadBruta,
    totalGastosOperacionales,
    utilidadOperativa,
    totalOtrosIngresos,
    totalGastosFinancieros,
    totalOtrosGastos,
    utilidadAntesImpuestos,
    participacionTrabajadores,
    baseImponibleIr,
    impuestoRenta,
    utilidadNeta,
  };
}

export interface BalanceGeneralResult {
  activoCorriente: StatementLine[];
  activoNoCorriente: StatementLine[];
  pasivoCorriente: StatementLine[];
  pasivoNoCorriente: StatementLine[];
  patrimonio: StatementLine[];
  totalActivoCorriente: number;
  totalActivoNoCorriente: number;
  totalActivos: number;
  totalPasivoCorriente: number;
  totalPasivoNoCorriente: number;
  totalPasivos: number;
  totalPatrimonioSinResultado: number;
  resultadoEjercicio: number;
  totalPatrimonio: number;
  totalPasivoPatrimonio: number;
  diferencia: number;
  cuadrado: boolean;
  efectivoYEquivalentes: number;
  inventarios: number;
}

export function calculateBalanceGeneral(
  data: ContabilidadData,
  dateTo?: string
): BalanceGeneralResult {
  const tb = calculateTrialBalance(data, undefined, dateTo);
  const activoCorriente: StatementLine[] = [];
  const activoNoCorriente: StatementLine[] = [];
  const pasivoCorriente: StatementLine[] = [];
  const pasivoNoCorriente: StatementLine[] = [];
  const patrimonio: StatementLine[] = [];

  let resultadoEjercicio = 0;
  let efectivoYEquivalentes = 0;
  let inventarios = 0;

  for (const r of tb.rows) {
    const val = round2(r.saldoDeudor - r.saldoAcreedor);
    if (r.cuenta.grupo === 'ACTIVO') {
      const item = { codigo: r.cuenta.codigo, nombre: r.cuenta.nombre, valor: val };
      if (r.cuenta.subgrupo === 'ACTIVO_CORRIENTE') activoCorriente.push(item);
      else activoNoCorriente.push(item);
      if (r.cuenta.flujoEfectivo === 'EFECTIVO') {
        efectivoYEquivalentes = round2(efectivoYEquivalentes + val);
      }
      if (r.cuenta.codigo.startsWith('1.01.03')) {
        inventarios = round2(inventarios + val);
      }
    } else if (r.cuenta.grupo === 'PASIVO') {
      const pVal = round2(r.saldoAcreedor - r.saldoDeudor);
      const item = { codigo: r.cuenta.codigo, nombre: r.cuenta.nombre, valor: pVal };
      if (r.cuenta.subgrupo === 'PASIVO_CORRIENTE') pasivoCorriente.push(item);
      else pasivoNoCorriente.push(item);
    } else if (r.cuenta.grupo === 'PATRIMONIO') {
      const patVal = round2(r.saldoAcreedor - r.saldoDeudor);
      patrimonio.push({ codigo: r.cuenta.codigo, nombre: r.cuenta.nombre, valor: patVal });
    } else if (r.cuenta.grupo === 'INGRESO') {
      resultadoEjercicio = round2(resultadoEjercicio + (r.saldoAcreedor - r.saldoDeudor));
    } else if (r.cuenta.grupo === 'COSTO' || r.cuenta.grupo === 'GASTO') {
      resultadoEjercicio = round2(resultadoEjercicio - (r.saldoDeudor - r.saldoAcreedor));
    }
  }

  const sum = (arr: StatementLine[]) => round2(arr.reduce((s, x) => s + x.valor, 0));
  const totalActivoCorriente = sum(activoCorriente);
  const totalActivoNoCorriente = sum(activoNoCorriente);
  const totalActivos = round2(totalActivoCorriente + totalActivoNoCorriente);

  const totalPasivoCorriente = sum(pasivoCorriente);
  const totalPasivoNoCorriente = sum(pasivoNoCorriente);
  const totalPasivos = round2(totalPasivoCorriente + totalPasivoNoCorriente);

  const totalPatrimonioSinResultado = sum(patrimonio);
  const totalPatrimonio = round2(totalPatrimonioSinResultado + resultadoEjercicio);
  const totalPasivoPatrimonio = round2(totalPasivos + totalPatrimonio);
  const diferencia = round2(totalActivos - totalPasivoPatrimonio);

  return {
    activoCorriente,
    activoNoCorriente,
    pasivoCorriente,
    pasivoNoCorriente,
    patrimonio,
    totalActivoCorriente,
    totalActivoNoCorriente,
    totalActivos,
    totalPasivoCorriente,
    totalPasivoNoCorriente,
    totalPasivos,
    totalPatrimonioSinResultado,
    resultadoEjercicio,
    totalPatrimonio,
    totalPasivoPatrimonio,
    diferencia,
    cuadrado: Math.abs(diferencia) < 0.01,
    efectivoYEquivalentes,
    inventarios,
  };
}

export interface FlujoEfectivoResult {
  utilidadAntesImpuestos: number;
  depreciacion: number;
  cambiosCapitalTrabajo: StatementLine[];
  flujoOperacion: number;
  actividadesInversion: StatementLine[];
  flujoInversion: number;
  actividadesFinanciamiento: StatementLine[];
  flujoFinanciamiento: number;
  variacionNeta: number;
  efectivoInicial: number;
  efectivoFinal: number;
}

export function calculateFlujoEfectivo(
  data: ContabilidadData,
  dateFrom?: string,
  dateTo?: string
): FlujoEfectivoResult {
  const tb = calculateTrialBalance(data, dateFrom, dateTo);
  const er = calculateEstadoResultados(data, dateFrom, dateTo);

  const cambiosCapitalTrabajo: StatementLine[] = [];
  const actividadesInversion: StatementLine[] = [];
  const actividadesFinanciamiento: StatementLine[] = [];
  let depreciacion = 0;
  let efectivoInicial = 0;
  let efectivoFinal = 0;

  for (const r of tb.rows) {
    const movNetoDebe = round2(r.movimientoDebe - r.movimientoHaber);
    const movNetoHaber = round2(r.movimientoHaber - r.movimientoDebe);

    if (r.cuenta.flujoEfectivo === 'EFECTIVO') {
      const ini = round2(r.saldoInicialDebe - r.saldoInicialHaber);
      const fin = round2(r.saldoDeudor - r.saldoAcreedor);
      efectivoInicial = round2(efectivoInicial + ini);
      efectivoFinal = round2(efectivoFinal + fin);
      continue;
    }

    if (r.cuenta.codigo === '6.01.07.01') {
      depreciacion = round2(depreciacion + movNetoDebe);
      continue;
    }

    if (r.cuenta.grupo === 'ACTIVO') {
      const cashImpact = round2(-movNetoDebe); // Aumento de activo = salida de efectivo
      if (Math.abs(cashImpact) < 0.005) continue;
      if (r.cuenta.codigo === '1.02.01.09') {
        // Depreciación acumulada se ajusta arriba en depreciación
        continue;
      }
      if (r.cuenta.flujoEfectivo === 'INVERSION') {
        actividadesInversion.push({
          codigo: r.cuenta.codigo,
          nombre: r.cuenta.nombre,
          valor: cashImpact,
        });
      } else {
        cambiosCapitalTrabajo.push({
          codigo: r.cuenta.codigo,
          nombre: r.cuenta.nombre,
          valor: cashImpact,
        });
      }
    } else if (r.cuenta.grupo === 'PASIVO') {
      const cashImpact = movNetoHaber; // Aumento de pasivo = entrada de efectivo
      if (Math.abs(cashImpact) < 0.005) continue;
      if (r.cuenta.flujoEfectivo === 'FINANCIAMIENTO') {
        actividadesFinanciamiento.push({
          codigo: r.cuenta.codigo,
          nombre: r.cuenta.nombre,
          valor: cashImpact,
        });
      } else {
        cambiosCapitalTrabajo.push({
          codigo: r.cuenta.codigo,
          nombre: r.cuenta.nombre,
          valor: cashImpact,
        });
      }
    } else if (r.cuenta.grupo === 'PATRIMONIO') {
      const cashImpact = movNetoHaber;
      if (Math.abs(cashImpact) < 0.005) continue;
      actividadesFinanciamiento.push({
        codigo: r.cuenta.codigo,
        nombre: r.cuenta.nombre,
        valor: cashImpact,
      });
    }
  }

  const sum = (arr: StatementLine[]) => round2(arr.reduce((s, x) => s + x.valor, 0));
  const flujoOperacion = round2(
    er.utilidadAntesImpuestos + depreciacion + sum(cambiosCapitalTrabajo)
  );
  const flujoInversion = sum(actividadesInversion);
  const flujoFinanciamiento = sum(actividadesFinanciamiento);
  const variacionNeta = round2(flujoOperacion + flujoInversion + flujoFinanciamiento);

  return {
    utilidadAntesImpuestos: er.utilidadAntesImpuestos,
    depreciacion,
    cambiosCapitalTrabajo,
    flujoOperacion,
    actividadesInversion,
    flujoInversion,
    actividadesFinanciamiento,
    flujoFinanciamiento,
    variacionNeta,
    efectivoInicial,
    efectivoFinal,
  };
}

export interface FinancialRatio {
  id: string;
  categoria: 'Liquidez' | 'Endeudamiento' | 'Rentabilidad';
  nombre: string;
  formula: string;
  valorTexto: string;
  valorNumerico: number | null;
  estado: 'SALUDABLE' | 'ATENCION' | 'CRITICO' | 'NEUTRO';
  interpretacion: string;
}

export function calculateIndicadoresFinancieros(
  bg: BalanceGeneralResult,
  er: EstadoResultadosResult
): FinancialRatio[] {
  const safeDiv = (num: number, den: number): number | null =>
    Math.abs(den) < 0.005 ? null : num / den;

  const razonCorriente = safeDiv(bg.totalActivoCorriente, bg.totalPasivoCorriente);
  const pruebaAcida = safeDiv(
    bg.totalActivoCorriente - bg.inventarios,
    bg.totalPasivoCorriente
  );
  const capitalTrabajo = round2(bg.totalActivoCorriente - bg.totalPasivoCorriente);
  const endeudamiento = safeDiv(bg.totalPasivos, bg.totalActivos);
  const apalancamiento = safeDiv(bg.totalPasivos, bg.totalPatrimonio);
  const margenBruto = safeDiv(er.utilidadBruta, er.ventasNetas);
  const margenOperativo = safeDiv(er.utilidadOperativa, er.ventasNetas);
  const margenNeto = safeDiv(er.utilidadNeta, er.ventasNetas);
  const roa = safeDiv(er.utilidadNeta, bg.totalActivos);
  const roe = safeDiv(er.utilidadNeta, bg.totalPatrimonio);

  const fmtX = (v: number | null) => (v === null ? 'N/A' : `${v.toFixed(2)}x`);
  const fmtPct = (v: number | null) => (v === null ? 'N/A' : `${(v * 100).toFixed(1)}%`);

  return [
    {
      id: 'razon-corriente',
      categoria: 'Liquidez',
      nombre: 'Razón corriente',
      formula: 'Activo corriente / Pasivo corriente',
      valorTexto: fmtX(razonCorriente),
      valorNumerico: razonCorriente,
      estado:
        razonCorriente === null
          ? 'NEUTRO'
          : razonCorriente >= 1.5
            ? 'SALUDABLE'
            : razonCorriente >= 1
              ? 'ATENCION'
              : 'CRITICO',
      interpretacion:
        razonCorriente === null
          ? 'Sin pasivos corrientes registrados.'
          : razonCorriente >= 1.5
            ? 'Cobertura holgada para obligaciones a corto plazo.'
            : razonCorriente >= 1
              ? 'Liquidez ajustada; monitorear cobranza.'
              : 'Riesgo de liquidez a corto plazo (< 1.0x).',
    },
    {
      id: 'prueba-acida',
      categoria: 'Liquidez',
      nombre: 'Prueba ácida',
      formula: '(Activo cte. − Inventario) / Pasivo cte.',
      valorTexto: fmtX(pruebaAcida),
      valorNumerico: pruebaAcida,
      estado:
        pruebaAcida === null
          ? 'NEUTRO'
          : pruebaAcida >= 1
            ? 'SALUDABLE'
            : pruebaAcida >= 0.7
              ? 'ATENCION'
              : 'CRITICO',
      interpretacion:
        pruebaAcida === null
          ? 'Sin pasivos corrientes registrados.'
          : pruebaAcida >= 1
            ? 'Capacidad inmediata de pago sin depender de inventarios.'
            : 'Dependencia parcial del inventario para cubrir deudas.',
    },
    {
      id: 'capital-trabajo',
      categoria: 'Liquidez',
      nombre: 'Capital de trabajo neto',
      formula: 'Activo corriente − Pasivo corriente',
      valorTexto: `$${capitalTrabajo.toFixed(2)}`,
      valorNumerico: capitalTrabajo,
      estado: capitalTrabajo > 0 ? 'SALUDABLE' : capitalTrabajo === 0 ? 'NEUTRO' : 'CRITICO',
      interpretacion:
        capitalTrabajo > 0
          ? 'Colchón financiero positivo para operar.'
          : capitalTrabajo < 0
            ? 'Déficit operativo de corto plazo.'
            : 'Equilibrio neutro.',
    },
    {
      id: 'endeudamiento',
      categoria: 'Endeudamiento',
      nombre: 'Nivel de endeudamiento',
      formula: 'Total pasivo / Total activo',
      valorTexto: fmtPct(endeudamiento),
      valorNumerico: endeudamiento,
      estado:
        endeudamiento === null
          ? 'NEUTRO'
          : endeudamiento <= 0.5
            ? 'SALUDABLE'
            : endeudamiento <= 0.7
              ? 'ATENCION'
              : 'CRITICO',
      interpretacion:
        endeudamiento === null
          ? 'Sin activos registrados.'
          : endeudamiento <= 0.5
            ? 'Estructura financiera conservadora.'
            : endeudamiento <= 0.7
              ? 'Deuda moderada; cuidar carga financiera.'
              : 'Endeudamiento elevado sobre activos.',
    },
    {
      id: 'apalancamiento',
      categoria: 'Endeudamiento',
      nombre: 'Apalancamiento financiero',
      formula: 'Total pasivo / Patrimonio',
      valorTexto: fmtX(apalancamiento),
      valorNumerico: apalancamiento,
      estado:
        apalancamiento === null
          ? 'NEUTRO'
          : apalancamiento <= 1
            ? 'SALUDABLE'
            : apalancamiento <= 2
              ? 'ATENCION'
              : 'CRITICO',
      interpretacion:
        apalancamiento === null
          ? 'Sin patrimonio registrado.'
          : apalancamiento <= 1
            ? 'Mayor respaldo propio que deuda con terceros.'
            : 'Financiamiento apoyado principalmente en terceros.',
    },
    {
      id: 'margen-bruto',
      categoria: 'Rentabilidad',
      nombre: 'Margen bruto',
      formula: 'Utilidad bruta / Ventas netas',
      valorTexto: fmtPct(margenBruto),
      valorNumerico: margenBruto,
      estado:
        margenBruto === null
          ? 'NEUTRO'
          : margenBruto >= 0.3
            ? 'SALUDABLE'
            : margenBruto >= 0.15
              ? 'ATENCION'
              : 'CRITICO',
      interpretacion:
        margenBruto === null
          ? 'Sin ventas en el período.'
          : 'Porcentaje retenido tras cubrir el costo de ventas.',
    },
    {
      id: 'margen-operativo',
      categoria: 'Rentabilidad',
      nombre: 'Margen operativo',
      formula: 'Utilidad operativa / Ventas netas',
      valorTexto: fmtPct(margenOperativo),
      valorNumerico: margenOperativo,
      estado:
        margenOperativo === null
          ? 'NEUTRO'
          : margenOperativo >= 0.15
            ? 'SALUDABLE'
            : margenOperativo > 0
              ? 'ATENCION'
              : 'CRITICO',
      interpretacion:
        margenOperativo === null
          ? 'Sin ventas en el período.'
          : 'Eficiencia del negocio antes de impuestos e intereses.',
    },
    {
      id: 'margen-neto',
      categoria: 'Rentabilidad',
      nombre: 'Margen neto',
      formula: 'Utilidad neta / Ventas netas',
      valorTexto: fmtPct(margenNeto),
      valorNumerico: margenNeto,
      estado:
        margenNeto === null
          ? 'NEUTRO'
          : margenNeto >= 0.1
            ? 'SALUDABLE'
            : margenNeto > 0
              ? 'ATENCION'
              : 'CRITICO',
      interpretacion:
        margenNeto === null
          ? 'Sin ventas en el período.'
          : 'Ganancia neta final después de 15% trabajadores e IR.',
    },
    {
      id: 'roa',
      categoria: 'Rentabilidad',
      nombre: 'ROA (Retorno sobre activos)',
      formula: 'Utilidad neta / Total activo',
      valorTexto: fmtPct(roa),
      valorNumerico: roa,
      estado: roa === null ? 'NEUTRO' : roa >= 0.05 ? 'SALUDABLE' : roa > 0 ? 'ATENCION' : 'CRITICO',
      interpretacion:
        roa === null
          ? 'Sin activos registrados.'
          : 'Capacidad de los activos para generar utilidad neta.',
    },
    {
      id: 'roe',
      categoria: 'Rentabilidad',
      nombre: 'ROE (Retorno sobre patrimonio)',
      formula: 'Utilidad neta / Patrimonio',
      valorTexto: fmtPct(roe),
      valorNumerico: roe,
      estado: roe === null ? 'NEUTRO' : roe >= 0.1 ? 'SALUDABLE' : roe > 0 ? 'ATENCION' : 'CRITICO',
      interpretacion:
        roe === null
          ? 'Sin patrimonio registrado.'
          : 'Rentabilidad generada sobre el capital de los socios.',
    },
  ];
}

export function calculateConciliacion(params: {
  cuenta: CuentaBancaria;
  movimientos: MovimientoBancario[];
  fechaCorte: string;
  saldoEstadoCuentaBanco: number;
  periodo: string;
}): Omit<ConciliacionBancaria, 'id' | 'cerrada' | 'cerradaAt' | 'notas'> {
  const movs = params.movimientos.filter(
    (m) => m.cuentaBancariaId === params.cuenta.id && m.fecha <= params.fechaCorte
  );

  let saldoLibrosAntes = round2(params.cuenta.saldoInicialLibro || 0);
  let depositosTransito = 0;
  let chequesTransito = 0;
  let notasCreditoNoReg = 0;
  let notasDebitoNoReg = 0;

  for (const m of movs) {
    const inflow = isBankInflow(m.tipo);
    const amount = round2(Math.abs(Number(m.monto) || 0));

    if (m.enLibros) {
      saldoLibrosAntes = round2(saldoLibrosAntes + (inflow ? amount : -amount));
      if (!m.conciliado) {
        if (inflow) depositosTransito = round2(depositosTransito + amount);
        else chequesTransito = round2(chequesTransito + amount);
      }
    } else {
      // Aparece en el estado de cuenta bancario pero aún no está registrado en libros
      if (inflow) notasCreditoNoReg = round2(notasCreditoNoReg + amount);
      else notasDebitoNoReg = round2(notasDebitoNoReg + amount);
    }
  }

  const saldoConciliadoBanco = round2(
    params.saldoEstadoCuentaBanco + depositosTransito - chequesTransito
  );
  const saldoConciliadoLibros = round2(
    saldoLibrosAntes + notasCreditoNoReg - notasDebitoNoReg
  );
  const diferencia = round2(saldoConciliadoBanco - saldoConciliadoLibros);

  return {
    cuentaBancariaId: params.cuenta.id,
    periodo: params.periodo,
    fechaCorte: params.fechaCorte,
    saldoEstadoCuentaBanco: round2(params.saldoEstadoCuentaBanco),
    saldoLibrosAntes,
    depositosTransito,
    chequesTransito,
    notasCreditoNoReg,
    notasDebitoNoReg,
    saldoConciliadoBanco,
    saldoConciliadoLibros,
    diferencia,
  };
}
