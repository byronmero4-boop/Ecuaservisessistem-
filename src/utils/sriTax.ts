import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { Comprobante, ComprobanteRecibido, IssuerConfig } from '../types/sri';
import { downloadTextFile, formatMoney, round2 } from './sri';

export type IvaPeriodType = 'mensual' | 'semestral';

/** Códigos de sustento tributario SRI (ATS / F104) con derecho a crédito tributario de IVA. */
export const CREDITO_TRIBUTARIO_SUSTENTOS: ReadonlySet<string> = new Set([
  '01', // Crédito tributario para declaración de IVA
  '03', // Activo fijo — Crédito tributario para declaración de IVA
  '06', // Inventario — Crédito tributario para declaración de IVA
  '08', // Valor pagado para solicitar reembolso de gasto (intermediario)
  '09', // Reembolso por siniestros
]);

export function resolveSustentoTributario(
  r: Pick<ComprobanteRecibido, 'sustentoTributario' | 'tipo'>
): string {
  const code = (r.sustentoTributario || '').trim();
  if (code) return code.padStart(2, '0').slice(-2);
  return r.tipo === '02' ? '02' : '01';
}

export function hasDerechoCreditoTributario(
  r: Pick<ComprobanteRecibido, 'sustentoTributario' | 'tipo'>
): boolean {
  return CREDITO_TRIBUTARIO_SUSTENTOS.has(resolveSustentoTributario(r));
}

export function toggleSustentoTributario(
  r: Pick<ComprobanteRecibido, 'sustentoTributario' | 'tipo'>
): string {
  const current = resolveSustentoTributario(r);
  if (current === '06') return '07';
  if (current === '07') return '06';
  if (current === '03') return '04';
  if (current === '04') return '03';
  return hasDerechoCreditoTributario(r) ? '02' : '01';
}

export interface IvaManualAdjustments {
  c605CreditoMesAntAdq: number; // Saldo CT mes anterior por adquisiciones
  c606CreditoMesAntRet: number; // Saldo CT mes anterior por retenciones de IVA
  c903InteresMora: number;
  c904Multa: number;
}

export interface IvaCasilleroRow {
  casillero: string;
  descripcion: string;
  valor: number;
  editable?: boolean;
  field?: keyof IvaManualAdjustments;
  highlight?: boolean;
  section?: string;
}

export interface IvaDeclarationResult {
  periodKey: string;
  periodLabel: string;
  dateFrom: string;
  dateTo: string;
  // Section 400 - Ventas
  c401: number; // Ventas tarifa != 0% (bruto)
  c411: number; // Ventas tarifa != 0% (neto - NC)
  c421: number; // Impuesto generado tarifa != 0%
  c403: number; // Ventas tarifa 0% con derecho a CT (bruto)
  c413: number; // Ventas tarifa 0% con derecho a CT (neto)
  c405: number; // Ventas no objeto de IVA (bruto)
  c415: number; // Ventas no objeto de IVA (neto)
  c407: number; // Ventas exentas de IVA (bruto)
  c417: number; // Ventas exentas de IVA (neto)
  c409: number; // Total ventas y otras operaciones (bruto)
  c419: number; // Total ventas y otras operaciones (neto)
  c429: number; // Total impuesto generado
  c499: number; // Total impuesto generado (referencial)
  // Informative breakdown by rate
  ventasBase15: number;
  ventasIva15: number;
  ventasBase5: number;
  ventasIva5: number;
  ventasBase12: number;
  ventasIva12: number;
  ncVentasBase: number;
  ncVentasIva: number;
  // Section 500 - Compras
  c500: number; // Compras gravadas != 0% con derecho a CT (bruto + ND)
  c510: number; // Compras gravadas != 0% con derecho a CT (neto - NC recibidas)
  c520: number; // IVA en compras gravadas con derecho a CT
  c501: number; // Compras gravadas != 0% sin derecho a CT — al gasto/costo IR (bruto + ND)
  c511: number; // Compras gravadas != 0% sin derecho a CT — al gasto/costo IR (neto - NC recibidas)
  c521: number; // IVA en compras sin derecho a CT (va al gasto/costo IR)
  c507: number; // Compras gravadas 0% (bruto)
  c517: number; // Compras gravadas 0% (neto)
  c509: number; // Total adquisiciones (bruto)
  c519: number; // Total adquisiciones (neto)
  c529: number; // Total IVA compras con derecho a crédito tributario
  c563: number; // Factor de proporcionalidad (0.0000 - 1.0000)
  c564: number; // Crédito tributario aplicable en el período
  ivaAlGastoInfo: number; // Referencia: IVA de compras enviado al gasto/costo IR (= c521)
  // Section 600 - Resumen impositivo
  c601: number; // Impuesto causado
  c602: number; // Crédito tributario aplicable en este período
  c605: number;
  c606: number;
  c609: number; // Retenciones de IVA efectuadas en este período
  c615: number; // Saldo CT próximo mes (adquisiciones)
  c617: number; // Saldo CT próximo mes (retenciones IVA)
  c620: number; // Subtotal a pagar
  c699: number; // Total impuesto a pagar por percepción
  c902: number; // Total impuesto a pagar
  c903: number; // Interés por mora
  c904: number; // Multa
  c999: number; // Total pagado / a pagar
  // Counts
  facturasEmitidasCount: number;
  ncEmitidasCount: number;
  comprasRecibidasCount: number;
  comprasConCreditoCount: number;
  comprasAlGastoCount: number;
  ncRecibidasCount: number;
  ndRecibidasCount: number;
  retencionesRecibidasCount: number;
  retencionesRentaInfo: number;
}

const MONTH_NAMES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

export function getPeriodDateRange(
  type: IvaPeriodType,
  year: number,
  monthOrSemester: number
): { periodKey: string; periodLabel: string; dateFrom: string; dateTo: string } {
  if (type === 'mensual') {
    const m = Math.max(1, Math.min(12, monthOrSemester));
    const mm = String(m).padStart(2, '0');
    const lastDay = new Date(year, m, 0).getDate();
    return {
      periodKey: `${year}-${mm}`,
      periodLabel: `${MONTH_NAMES[m - 1]} ${year} (Mensual)`,
      dateFrom: `${year}-${mm}-01`,
      dateTo: `${year}-${mm}-${String(lastDay).padStart(2, '0')}`,
    };
  }
  if (monthOrSemester === 1) {
    return {
      periodKey: `${year}-S1`,
      periodLabel: `1er Semestre ${year} (Ene–Jun)`,
      dateFrom: `${year}-01-01`,
      dateTo: `${year}-06-30`,
    };
  }
  return {
    periodKey: `${year}-S2`,
    periodLabel: `2do Semestre ${year} (Jul–Dic)`,
    dateFrom: `${year}-07-01`,
    dateTo: `${year}-12-31`,
  };
}

export function calculateIvaDeclaration(params: {
  comprobantes: Comprobante[];
  recibidos: ComprobanteRecibido[];
  type: IvaPeriodType;
  year: number;
  monthOrSemester: number;
  adjustments: IvaManualAdjustments;
}): IvaDeclarationResult {
  const { periodKey, periodLabel, dateFrom, dateTo } = getPeriodDateRange(
    params.type,
    params.year,
    params.monthOrSemester
  );

  const inRange = (d: string) => d >= dateFrom && d <= dateTo;

  const sales = params.comprobantes
    .filter((c) => c.estado !== 'ANULADO')
    .filter((c) => inRange(c.fechaEmision));
  const facturas = sales.filter((c) => c.tipoDocumento === '01');
  const ncVentas = sales.filter((c) => c.tipoDocumento === '04');

  // --- SALES (Section 400) ---
  const ventasBase15Bruto = facturas.reduce((s, f) => s + f.totales.subtotalIva15, 0);
  const ventasBase5Bruto = facturas.reduce((s, f) => s + f.totales.subtotalIva5, 0);
  const ventasBase12Bruto = facturas.reduce((s, f) => s + f.totales.subtotalIva12, 0);
  const ventasIva15Bruto = facturas.reduce((s, f) => s + f.totales.iva15, 0);
  const ventasIva5Bruto = facturas.reduce((s, f) => s + f.totales.iva5, 0);
  const ventasIva12Bruto = facturas.reduce((s, f) => s + f.totales.iva12, 0);

  const ncBase15 = ncVentas.reduce((s, n) => s + n.totales.subtotalIva15, 0);
  const ncBase5 = ncVentas.reduce((s, n) => s + n.totales.subtotalIva5, 0);
  const ncBase12 = ncVentas.reduce((s, n) => s + n.totales.subtotalIva12, 0);
  const ncIva15 = ncVentas.reduce((s, n) => s + n.totales.iva15, 0);
  const ncIva5 = ncVentas.reduce((s, n) => s + n.totales.iva5, 0);
  const ncIva12 = ncVentas.reduce((s, n) => s + n.totales.iva12, 0);

  const c401 = round2(ventasBase15Bruto + ventasBase5Bruto + ventasBase12Bruto);
  const ncVentasGrav = round2(ncBase15 + ncBase5 + ncBase12);
  const c411 = round2(Math.max(0, c401 - ncVentasGrav));

  const ivaBruto = round2(ventasIva15Bruto + ventasIva5Bruto + ventasIva12Bruto);
  const ncVentasIva = round2(ncIva15 + ncIva5 + ncIva12);
  const c421 = round2(Math.max(0, ivaBruto - ncVentasIva));

  const c403 = round2(facturas.reduce((s, f) => s + f.totales.subtotalIva0, 0));
  const ncVentas0 = round2(ncVentas.reduce((s, n) => s + n.totales.subtotalIva0, 0));
  const c413 = round2(Math.max(0, c403 - ncVentas0));

  const c405 = round2(facturas.reduce((s, f) => s + f.totales.subtotalNoObjeto, 0));
  const ncNoObj = round2(ncVentas.reduce((s, n) => s + n.totales.subtotalNoObjeto, 0));
  const c415 = round2(Math.max(0, c405 - ncNoObj));

  const c407 = round2(facturas.reduce((s, f) => s + f.totales.subtotalExento, 0));
  const ncExento = round2(ncVentas.reduce((s, n) => s + n.totales.subtotalExento, 0));
  const c417 = round2(Math.max(0, c407 - ncExento));

  const c409 = round2(c401 + c403 + c405 + c407);
  const c419 = round2(c411 + c413 + c415 + c417);
  const c429 = c421;
  const c499 = c429;

  // --- PURCHASES (Section 500) ---
  const rec = params.recibidos.filter((r) => inRange(r.fechaEmision));
  const compras = rec.filter((r) => r.tipo === '01' || r.tipo === '02' || r.tipo === '03');
  const ncRec = rec.filter((r) => r.tipo === '04');
  const ndRec = rec.filter((r) => r.tipo === '05');
  const rets = rec.filter((r) => r.tipo === '07');

  const getGravBase = (r: ComprobanteRecibido) =>
    r.baseIvaGravada !== undefined || r.baseIva0 !== undefined
      ? r.baseIvaGravada || 0
      : r.iva > 0
        ? r.valorSinImpuestos
        : 0;
  const getZeroBase = (r: ComprobanteRecibido) =>
    r.baseIvaGravada !== undefined || r.baseIva0 !== undefined
      ? r.baseIva0 || 0
      : r.iva === 0
        ? r.valorSinImpuestos
        : 0;

  const comprasCT = compras.filter(hasDerechoCreditoTributario);
  const ndRecCT = ndRec.filter(hasDerechoCreditoTributario);
  const ncRecCT = ncRec.filter(hasDerechoCreditoTributario);

  const comprasGasto = compras.filter((r) => !hasDerechoCreditoTributario(r));
  const ndRecGasto = ndRec.filter((r) => !hasDerechoCreditoTributario(r));
  const ncRecGasto = ncRec.filter((r) => !hasDerechoCreditoTributario(r));

  // 500/510/520 — Solo adquisiciones gravadas CON derecho a crédito tributario de IVA
  const compGravCTBruto =
    comprasCT.reduce((s, c) => s + getGravBase(c), 0) +
    ndRecCT.reduce((s, c) => s + getGravBase(c), 0);
  const ncCompGravCT = ncRecCT.reduce((s, c) => s + getGravBase(c), 0);

  const c500 = round2(compGravCTBruto);
  const c510 = round2(Math.max(0, compGravCTBruto - ncCompGravCT));

  const ivaCompCTBruto =
    comprasCT.reduce((s, c) => s + c.iva, 0) + ndRecCT.reduce((s, c) => s + c.iva, 0);
  const ivaCompCTNc = ncRecCT.reduce((s, c) => s + c.iva, 0);
  const c520 = round2(Math.max(0, ivaCompCTBruto - ivaCompCTNc));

  // 501/511/521 — Adquisiciones gravadas SIN derecho a crédito tributario (van al gasto / costo IR)
  const compGravGastoBruto =
    comprasGasto.reduce((s, c) => s + getGravBase(c), 0) +
    ndRecGasto.reduce((s, c) => s + getGravBase(c), 0);
  const ncCompGravGasto = ncRecGasto.reduce((s, c) => s + getGravBase(c), 0);

  const c501 = round2(compGravGastoBruto);
  const c511 = round2(Math.max(0, compGravGastoBruto - ncCompGravGasto));

  const ivaCompGastoBruto =
    comprasGasto.reduce((s, c) => s + c.iva, 0) + ndRecGasto.reduce((s, c) => s + c.iva, 0);
  const ivaCompGastoNc = ncRecGasto.reduce((s, c) => s + c.iva, 0);
  const c521 = round2(Math.max(0, ivaCompGastoBruto - ivaCompGastoNc));

  // 507/517 — Adquisiciones tarifa 0% / Notas de venta RIMPE
  const comp0Bruto =
    compras.reduce((s, c) => s + getZeroBase(c), 0) +
    ndRec.reduce((s, c) => s + getZeroBase(c), 0);
  const ncComp0 = ncRec.reduce((s, c) => s + getZeroBase(c), 0);

  const c507 = round2(comp0Bruto);
  const c517 = round2(Math.max(0, comp0Bruto - ncComp0));

  const c509 = round2(c500 + c501 + c507);
  const c519 = round2(c510 + c511 + c517);
  const c529 = c520; // Solo IVA con derecho a crédito tributario (c521 se lleva al gasto / IR)

  // Proportionality factor 563: (411 + 413) / (419) — if no sales, default 1.0000
  const baseDerechoCT = c411 + c413;
  const c563 = c419 > 0 ? Math.min(1, Math.round((baseDerechoCT / c419) * 10000) / 10000) : 1;
  const c564 = round2(c520 * c563);

  // --- SUMMARY (Section 600) ---
  const c601 = c499 > c564 ? round2(c499 - c564) : 0;
  const c602 = c564 >= c499 ? round2(c564 - c499) : 0;

  const c605 = round2(Math.max(0, params.adjustments.c605CreditoMesAntAdq || 0));
  const c606 = round2(Math.max(0, params.adjustments.c606CreditoMesAntRet || 0));
  const c609 = round2(rets.reduce((s, r) => s + r.valorRetencionIva, 0));
  const retencionesRentaInfo = round2(rets.reduce((s, r) => s + r.valorRetencionRenta, 0));

  // Apply credit from previous month acquisitions (605) against impuesto causado (601)
  let restantePagar = c601;
  let c615 = 0;

  const dispAdq = round2(c602 + c605);
  if (dispAdq >= restantePagar) {
    c615 = round2(dispAdq - restantePagar);
    restantePagar = 0;
  } else {
    restantePagar = round2(restantePagar - dispAdq);
    c615 = 0;
  }

  // Apply withholdings (606 + 609) against remaining payable
  const dispRet = round2(c606 + c609);
  let c617 = 0;
  if (dispRet >= restantePagar) {
    c617 = round2(dispRet - restantePagar);
    restantePagar = 0;
  } else {
    restantePagar = round2(restantePagar - dispRet);
    c617 = 0;
  }

  const c620 = round2(restantePagar);
  const c699 = c620;
  const c902 = c699;
  const c903 = round2(Math.max(0, params.adjustments.c903InteresMora || 0));
  const c904 = round2(Math.max(0, params.adjustments.c904Multa || 0));
  const c999 = round2(c902 + c903 + c904);

  return {
    periodKey,
    periodLabel,
    dateFrom,
    dateTo,
    c401,
    c411,
    c421,
    c403,
    c413,
    c405,
    c415,
    c407,
    c417,
    c409,
    c419,
    c429,
    c499,
    ventasBase15: round2(Math.max(0, ventasBase15Bruto - ncBase15)),
    ventasIva15: round2(Math.max(0, ventasIva15Bruto - ncIva15)),
    ventasBase5: round2(Math.max(0, ventasBase5Bruto - ncBase5)),
    ventasIva5: round2(Math.max(0, ventasIva5Bruto - ncIva5)),
    ventasBase12: round2(Math.max(0, ventasBase12Bruto - ncBase12)),
    ventasIva12: round2(Math.max(0, ventasIva12Bruto - ncIva12)),
    ncVentasBase: round2(ncVentasGrav + ncVentas0 + ncNoObj + ncExento),
    ncVentasIva,
    c500,
    c510,
    c520,
    c501,
    c511,
    c521,
    c507,
    c517,
    c509,
    c519,
    c529,
    c563,
    c564,
    ivaAlGastoInfo: c521,
    c601,
    c602,
    c605,
    c606,
    c609,
    c615,
    c617,
    c620,
    c699,
    c902,
    c903,
    c904,
    c999,
    facturasEmitidasCount: facturas.length,
    ncEmitidasCount: ncVentas.length,
    comprasRecibidasCount: compras.length,
    comprasConCreditoCount: comprasCT.length,
    comprasAlGastoCount: comprasGasto.length,
    ncRecibidasCount: ncRec.length,
    ndRecibidasCount: ndRec.length,
    retencionesRecibidasCount: rets.length,
    retencionesRentaInfo,
  };
}

export function exportIvaForm104Pdf(res: IvaDeclarationResult, issuer: IssuerConfig): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const margin = 12;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('BORRADOR DECLARACIÓN DE IVA — FORMULARIO 104', margin, 16);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`${issuer.razonSocial} · RUC: ${issuer.ruc}`, margin, 22);
  doc.text(`Período: ${res.periodLabel}`, margin, 27);
  doc.text(
    `Documentos considerados: ${res.facturasEmitidasCount} fact. venta, ${res.ncEmitidasCount} NC venta, ${res.comprasRecibidasCount} compras, ${res.ncRecibidasCount} NC compra, ${res.ndRecibidasCount} ND compra, ${res.retencionesRecibidasCount} retenciones`,
    margin,
    32
  );

  const buildRows = (rows: [string, string, string][]) => rows;

  autoTable(doc, {
    startY: 38,
    margin: { left: margin, right: margin },
    theme: 'grid',
    headStyles: { fillColor: [15, 76, 129], textColor: [255, 255, 255], fontSize: 8 },
    styles: { fontSize: 7.8, cellPadding: 1.8 },
    columnStyles: {
      0: { cellWidth: 20, halign: 'center', fontStyle: 'bold' },
      2: { cellWidth: 32, halign: 'right' },
    },
    head: [['Casillero', 'Resumen de Ventas y Operaciones (Sección 400)', 'Valor USD']],
    body: buildRows([
      ['401', 'Ventas locales gravadas tarifa diferente de cero (Valor bruto)', formatMoney(res.c401)],
      ['411', 'Ventas locales gravadas tarifa diferente de cero (Valor neto)', formatMoney(res.c411)],
      ['421', 'Impuesto generado por ventas gravadas', formatMoney(res.c421)],
      ['403', 'Ventas locales tarifa 0% con derecho a crédito tributario (Bruto)', formatMoney(res.c403)],
      ['413', 'Ventas locales tarifa 0% con derecho a crédito tributario (Neto)', formatMoney(res.c413)],
      ['405 / 415', 'Ventas no objeto de IVA (Bruto / Neto)', `${formatMoney(res.c405)} / ${formatMoney(res.c415)}`],
      ['407 / 417', 'Ventas exentas de IVA (Bruto / Neto)', `${formatMoney(res.c407)} / ${formatMoney(res.c417)}`],
      ['409', 'Total ventas y otras operaciones (Valor bruto)', formatMoney(res.c409)],
      ['419', 'Total ventas y otras operaciones (Valor neto)', formatMoney(res.c419)],
      ['499', 'TOTAL IMPUESTO GENERADO', formatMoney(res.c499)],
    ]),
  });

  const y2 = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6;
  autoTable(doc, {
    startY: y2,
    margin: { left: margin, right: margin },
    theme: 'grid',
    headStyles: { fillColor: [15, 76, 129], textColor: [255, 255, 255], fontSize: 8 },
    styles: { fontSize: 7.8, cellPadding: 1.8 },
    columnStyles: {
      0: { cellWidth: 20, halign: 'center', fontStyle: 'bold' },
      2: { cellWidth: 32, halign: 'right' },
    },
    head: [['Casillero', 'Resumen de Adquisiciones y Pagos (Sección 500)', 'Valor USD']],
    body: buildRows([
      ['500', 'Adquisiciones gravadas con derecho a crédito tributario (Valor bruto)', formatMoney(res.c500)],
      ['510', 'Adquisiciones gravadas con derecho a crédito tributario (Valor neto)', formatMoney(res.c510)],
      ['520', 'IVA en adquisiciones con derecho a crédito tributario', formatMoney(res.c520)],
      ['501', 'Adquisiciones gravadas sin derecho a CT — al gasto / IR (Valor bruto)', formatMoney(res.c501)],
      ['511', 'Adquisiciones gravadas sin derecho a CT — al gasto / IR (Valor neto)', formatMoney(res.c511)],
      ['521', 'IVA en adquisiciones sin derecho a CT (al gasto / costo IR)', formatMoney(res.c521)],
      ['507 / 517', 'Adquisiciones gravadas tarifa 0% (Bruto / Neto)', `${formatMoney(res.c507)} / ${formatMoney(res.c517)}`],
      ['509', 'Total adquisiciones y pagos (Valor bruto)', formatMoney(res.c509)],
      ['519', 'Total adquisiciones y pagos (Valor neto)', formatMoney(res.c519)],
      ['529', 'Total IVA con derecho a crédito tributario', formatMoney(res.c529)],
      ['563', 'Factor de proporcionalidad para crédito tributario', res.c563.toFixed(4)],
      ['564', 'CRÉDITO TRIBUTARIO APLICABLE EN ESTE PERÍODO', formatMoney(res.c564)],
    ]),
  });

  const y3 = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6;
  autoTable(doc, {
    startY: y3,
    margin: { left: margin, right: margin },
    theme: 'grid',
    headStyles: { fillColor: [15, 76, 129], textColor: [255, 255, 255], fontSize: 8 },
    styles: { fontSize: 7.8, cellPadding: 1.8 },
    columnStyles: {
      0: { cellWidth: 20, halign: 'center', fontStyle: 'bold' },
      2: { cellWidth: 32, halign: 'right' },
    },
    head: [['Casillero', 'Resumen Impositivo y Valores a Pagar (Sección 600 y 900)', 'Valor USD']],
    body: buildRows([
      ['601', 'Impuesto causado (si 499 > 564)', formatMoney(res.c601)],
      ['602', 'Crédito tributario aplicable en este período (si 564 >= 499)', formatMoney(res.c602)],
      ['605', '(-) Saldo crédito tributario mes anterior (adquisiciones)', formatMoney(res.c605)],
      ['606', '(-) Saldo crédito tributario mes anterior (retenciones IVA)', formatMoney(res.c606)],
      ['609', '(-) Retenciones en la fuente de IVA que le han efectuado', formatMoney(res.c609)],
      ['615', 'Saldo crédito tributario próximo mes (adquisiciones)', formatMoney(res.c615)],
      ['617', 'Saldo crédito tributario próximo mes (retenciones IVA)', formatMoney(res.c617)],
      ['620', 'Subtotal a pagar', formatMoney(res.c620)],
      ['902', 'Total impuesto a pagar', formatMoney(res.c902)],
      ['903', 'Interés por mora', formatMoney(res.c903)],
      ['904', 'Multa', formatMoney(res.c904)],
      ['999', 'TOTAL A PAGAR', formatMoney(res.c999)],
    ]),
  });

  doc.setFontSize(7.2);
  doc.setTextColor(100, 116, 139);
  doc.text(
    'Documento de apoyo referencial generado por Sistema Contable y Facturación Ecuaservises. Verifique valores con su contador antes de presentar en SRI en línea.',
    margin,
    287
  );

  doc.save(`Borrador_F104_IVA_${res.periodKey}.pdf`);
}

export function exportIvaForm104Csv(res: IvaDeclarationResult): void {
  const rows: [string, string, string][] = [
    ['401', 'Ventas locales gravadas != 0% (Bruto)', res.c401.toFixed(2)],
    ['411', 'Ventas locales gravadas != 0% (Neto)', res.c411.toFixed(2)],
    ['421', 'Impuesto generado ventas gravadas', res.c421.toFixed(2)],
    ['403', 'Ventas locales tarifa 0% (Bruto)', res.c403.toFixed(2)],
    ['413', 'Ventas locales tarifa 0% (Neto)', res.c413.toFixed(2)],
    ['405', 'Ventas no objeto IVA (Bruto)', res.c405.toFixed(2)],
    ['415', 'Ventas no objeto IVA (Neto)', res.c415.toFixed(2)],
    ['407', 'Ventas exentas IVA (Bruto)', res.c407.toFixed(2)],
    ['417', 'Ventas exentas IVA (Neto)', res.c417.toFixed(2)],
    ['409', 'Total ventas (Bruto)', res.c409.toFixed(2)],
    ['419', 'Total ventas (Neto)', res.c419.toFixed(2)],
    ['499', 'Total impuesto generado', res.c499.toFixed(2)],
    ['500', 'Adquisiciones gravadas con derecho a CT (Bruto)', res.c500.toFixed(2)],
    ['510', 'Adquisiciones gravadas con derecho a CT (Neto)', res.c510.toFixed(2)],
    ['520', 'IVA adquisiciones con derecho a CT', res.c520.toFixed(2)],
    ['501', 'Adquisiciones gravadas sin derecho a CT — al gasto/IR (Bruto)', res.c501.toFixed(2)],
    ['511', 'Adquisiciones gravadas sin derecho a CT — al gasto/IR (Neto)', res.c511.toFixed(2)],
    ['521', 'IVA adquisiciones sin derecho a CT (al gasto/costo IR)', res.c521.toFixed(2)],
    ['507', 'Adquisiciones tarifa 0% (Bruto)', res.c507.toFixed(2)],
    ['517', 'Adquisiciones tarifa 0% (Neto)', res.c517.toFixed(2)],
    ['509', 'Total adquisiciones (Bruto)', res.c509.toFixed(2)],
    ['519', 'Total adquisiciones (Neto)', res.c519.toFixed(2)],
    ['529', 'Total IVA con derecho a crédito tributario', res.c529.toFixed(2)],
    ['563', 'Factor de proporcionalidad', res.c563.toFixed(4)],
    ['564', 'Crédito tributario aplicable', res.c564.toFixed(2)],
    ['601', 'Impuesto causado', res.c601.toFixed(2)],
    ['602', 'Crédito tributario período', res.c602.toFixed(2)],
    ['605', 'Saldo CT mes anterior adquisiciones', res.c605.toFixed(2)],
    ['606', 'Saldo CT mes anterior retenciones IVA', res.c606.toFixed(2)],
    ['609', 'Retenciones IVA recibidas período', res.c609.toFixed(2)],
    ['615', 'Saldo CT próximo mes adquisiciones', res.c615.toFixed(2)],
    ['617', 'Saldo CT próximo mes retenciones IVA', res.c617.toFixed(2)],
    ['620', 'Subtotal a pagar', res.c620.toFixed(2)],
    ['902', 'Total impuesto a pagar', res.c902.toFixed(2)],
    ['903', 'Interés por mora', res.c903.toFixed(2)],
    ['904', 'Multa', res.c904.toFixed(2)],
    ['999', 'Total a pagar', res.c999.toFixed(2)],
  ];
  const csv =
    '\uFEFFCasillero,Descripción,Valor\r\n' +
    rows.map((r) => `${r[0]},"${r[1]}",${r[2]}`).join('\r\n');
  downloadTextFile(`Formulario104_IVA_${res.periodKey}.csv`, csv, 'text/csv;charset=utf-8');
}
