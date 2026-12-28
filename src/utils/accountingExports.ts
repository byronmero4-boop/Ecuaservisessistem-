import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { IssuerConfig } from '../types/sri';
import type {
  AsientoContable,
  ConciliacionBancaria,
  CuentaBancaria,
} from '../types/accounting';
import type {
  BalanceGeneralResult,
  EstadoResultadosResult,
  FlujoEfectivoResult,
  TrialBalanceResult,
} from './accountingEngine';
import { downloadTextFile, formatMoney } from './sri';

function drawHeader(doc: jsPDF, title: string, issuer: IssuerConfig, subtitle: string): void {
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  doc.setTextColor(15, 23, 42);
  doc.text(title, 12, 16);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`${issuer.razonSocial} · RUC ${issuer.ruc}`, 12, 22);
  doc.text(subtitle, 12, 27);
}

export function exportBalanceGeneralPdf(
  bg: BalanceGeneralResult,
  issuer: IssuerConfig,
  dateTo: string
): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  drawHeader(
    doc,
    'ESTADO DE SITUACIÓN FINANCIERA (BALANCE GENERAL — NIIF)',
    issuer,
    `Al corte del ${dateTo || 'ejercicio actual'} · Valores expresados en USD`
  );

  const body: [string, string, string][] = [
    ['', 'ACTIVO CORRIENTE', ''],
    ...bg.activoCorriente.map((l): [string, string, string] => [l.codigo, l.nombre, formatMoney(l.valor)]),
    ['', 'Total Activo Corriente', formatMoney(bg.totalActivoCorriente)],
    ['', 'ACTIVO NO CORRIENTE', ''],
    ...bg.activoNoCorriente.map((l): [string, string, string] => [l.codigo, l.nombre, formatMoney(l.valor)]),
    ['', 'Total Activo No Corriente', formatMoney(bg.totalActivoNoCorriente)],
    ['', 'TOTAL ACTIVOS', formatMoney(bg.totalActivos)],
    ['', 'PASIVO CORRIENTE', ''],
    ...bg.pasivoCorriente.map((l): [string, string, string] => [l.codigo, l.nombre, formatMoney(l.valor)]),
    ['', 'Total Pasivo Corriente', formatMoney(bg.totalPasivoCorriente)],
    ['', 'PASIVO NO CORRIENTE', ''],
    ...bg.pasivoNoCorriente.map((l): [string, string, string] => [l.codigo, l.nombre, formatMoney(l.valor)]),
    ['', 'Total Pasivo No Corriente', formatMoney(bg.totalPasivoNoCorriente)],
    ['', 'TOTAL PASIVOS', formatMoney(bg.totalPasivos)],
    ['', 'PATRIMONIO', ''],
    ...bg.patrimonio.map((l): [string, string, string] => [l.codigo, l.nombre, formatMoney(l.valor)]),
    ['', 'Resultado del ejercicio', formatMoney(bg.resultadoEjercicio)],
    ['', 'TOTAL PATRIMONIO', formatMoney(bg.totalPatrimonio)],
    ['', 'TOTAL PASIVO + PATRIMONIO', formatMoney(bg.totalPasivoPatrimonio)],
  ];

  autoTable(doc, {
    startY: 33,
    margin: { left: 12, right: 12 },
    theme: 'grid',
    headStyles: { fillColor: [26, 74, 158], fontSize: 8 },
    styles: { fontSize: 7.5, cellPadding: 1.8 },
    columnStyles: {
      0: { cellWidth: 26, fontStyle: 'bold' },
      2: { cellWidth: 34, halign: 'right' },
    },
    head: [['Código', 'Cuenta contable', 'Saldo USD']],
    body,
  });

  doc.save(`Balance_General_${dateTo || 'actual'}.pdf`);
}

export function exportEstadoResultadosPdf(
  er: EstadoResultadosResult,
  issuer: IssuerConfig,
  periodLabel: string
): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  drawHeader(
    doc,
    'ESTADO DE RESULTADOS INTEGRAL (NIIF)',
    issuer,
    `Período: ${periodLabel} · Valores expresados en USD`
  );

  const body: [string, string, string][] = [
    ...er.ingresosOperacionales.map((l): [string, string, string] => [l.codigo, l.nombre, formatMoney(l.valor)]),
    ...er.devolucionesVentas.map((l): [string, string, string] => [l.codigo, l.nombre, `-${formatMoney(l.valor)}`]),
    ['', 'VENTAS NETAS', formatMoney(er.ventasNetas)],
    ...er.costoVentas.map((l): [string, string, string] => [l.codigo, l.nombre, `-${formatMoney(l.valor)}`]),
    ['', 'UTILIDAD BRUTA', formatMoney(er.utilidadBruta)],
    ...er.gastosOperacionales.map((l): [string, string, string] => [l.codigo, l.nombre, `-${formatMoney(l.valor)}`]),
    ['', 'UTILIDAD OPERATIVA', formatMoney(er.utilidadOperativa)],
    ...er.otrosIngresos.map((l): [string, string, string] => [l.codigo, l.nombre, formatMoney(l.valor)]),
    ...er.gastosFinancieros.map((l): [string, string, string] => [l.codigo, l.nombre, `-${formatMoney(l.valor)}`]),
    ...er.otrosGastos.map((l): [string, string, string] => [l.codigo, l.nombre, `-${formatMoney(l.valor)}`]),
    ['', 'UTILIDAD ANTES DE PARTICIPACIÓN E IMPUESTOS', formatMoney(er.utilidadAntesImpuestos)],
    ['', '(-) 15% Participación trabajadores', formatMoney(er.participacionTrabajadores)],
    ['', '(-) Impuesto a la renta causado', formatMoney(er.impuestoRenta)],
    ['', 'UTILIDAD NETA DEL EJERCICIO', formatMoney(er.utilidadNeta)],
  ];

  autoTable(doc, {
    startY: 33,
    margin: { left: 12, right: 12 },
    theme: 'grid',
    headStyles: { fillColor: [26, 74, 158], fontSize: 8 },
    styles: { fontSize: 7.5, cellPadding: 1.8 },
    columnStyles: {
      0: { cellWidth: 26, fontStyle: 'bold' },
      2: { cellWidth: 34, halign: 'right' },
    },
    head: [['Código', 'Concepto', 'Valor USD']],
    body,
  });

  doc.save(`Estado_Resultados_${periodLabel.replace(/\s+/g, '_')}.pdf`);
}

export function exportBalanceComprobacionCsv(tb: TrialBalanceResult, periodLabel: string): void {
  const header = 'Código,Cuenta,Grupo,Suma Debe,Suma Haber,Saldo Deudor,Saldo Acreedor';
  const rows = tb.rows.map(
    (r) =>
      `"${r.cuenta.codigo}","${r.cuenta.nombre.replace(/"/g, '""')}",${r.cuenta.grupo},${r.sumaDebe.toFixed(2)},${r.sumaHaber.toFixed(2)},${r.saldoDeudor.toFixed(2)},${r.saldoAcreedor.toFixed(2)}`
  );
  rows.push(
    `"TOTAL","Totales de comprobación","",${tb.totalSumaDebe.toFixed(2)},${tb.totalSumaHaber.toFixed(2)},${tb.totalSaldoDeudor.toFixed(2)},${tb.totalSaldoAcreedor.toFixed(2)}`
  );
  downloadTextFile(
    `Balance_Comprobacion_${periodLabel.replace(/\s+/g, '_')}.csv`,
    `\uFEFF${header}\r\n${rows.join('\r\n')}`,
    'text/csv;charset=utf-8'
  );
}

export function exportLibroDiarioCsv(asientos: AsientoContable[], periodLabel: string): void {
  const header = 'Asiento,Fecha,Tipo,Estado,Glosa,Cuenta,Detalle,Debe,Haber';
  const rows: string[] = [];
  for (const a of asientos) {
    for (const l of a.lineas) {
      rows.push(
        `"${a.numero}","${a.fecha}","${a.tipo}","${a.estado}","${a.glosa.replace(/"/g, '""')}","${l.cuentaCodigo}","${(l.descripcion || '').replace(/"/g, '""')}",${l.debe.toFixed(2)},${l.haber.toFixed(2)}`
      );
    }
  }
  downloadTextFile(
    `Libro_Diario_${periodLabel.replace(/\s+/g, '_')}.csv`,
    `\uFEFF${header}\r\n${rows.join('\r\n')}`,
    'text/csv;charset=utf-8'
  );
}

export function exportFlujoEfectivoCsv(fe: FlujoEfectivoResult, periodLabel: string): void {
  const rows: [string, string, string][] = [
    ['OPERACIÓN', 'Utilidad antes de impuestos', fe.utilidadAntesImpuestos.toFixed(2)],
    ['OPERACIÓN', '(+) Depreciación del período', fe.depreciacion.toFixed(2)],
    ...fe.cambiosCapitalTrabajo.map((c): [string, string, string] => [
      'OPERACIÓN',
      c.nombre,
      c.valor.toFixed(2),
    ]),
    ['OPERACIÓN', 'Total flujo actividades de operación', fe.flujoOperacion.toFixed(2)],
    ...fe.actividadesInversion.map((c): [string, string, string] => [
      'INVERSIÓN',
      c.nombre,
      c.valor.toFixed(2),
    ]),
    ['INVERSIÓN', 'Total flujo actividades de inversión', fe.flujoInversion.toFixed(2)],
    ...fe.actividadesFinanciamiento.map((c): [string, string, string] => [
      'FINANCIAMIENTO',
      c.nombre,
      c.valor.toFixed(2),
    ]),
    ['FINANCIAMIENTO', 'Total flujo actividades de financiamiento', fe.flujoFinanciamiento.toFixed(2)],
    ['RESUMEN', 'Variación neta de efectivo', fe.variacionNeta.toFixed(2)],
    ['RESUMEN', 'Efectivo inicial', fe.efectivoInicial.toFixed(2)],
    ['RESUMEN', 'Efectivo final', fe.efectivoFinal.toFixed(2)],
  ];
  const csv =
    '\uFEFFSección,Concepto,Valor USD\r\n' +
    rows.map((r) => `"${r[0]}","${r[1].replace(/"/g, '""')}",${r[2]}`).join('\r\n');
  downloadTextFile(
    `Flujo_Efectivo_${periodLabel.replace(/\s+/g, '_')}.csv`,
    csv,
    'text/csv;charset=utf-8'
  );
}

export function exportConciliacionPdf(
  conc: ConciliacionBancaria,
  cuenta: CuentaBancaria,
  issuer: IssuerConfig
): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  drawHeader(
    doc,
    'CONCILIACIÓN BANCARIA',
    issuer,
    `${cuenta.banco} · Cuenta ${cuenta.tipoCuenta} ${cuenta.numeroCuenta} · Corte ${conc.fechaCorte}`
  );

  autoTable(doc, {
    startY: 35,
    margin: { left: 12, right: 12 },
    theme: 'grid',
    headStyles: { fillColor: [26, 74, 158], fontSize: 8.5 },
    styles: { fontSize: 8.5, cellPadding: 2.5 },
    columnStyles: { 1: { cellWidth: 40, halign: 'right' } },
    head: [['Concepto de conciliación', 'Valor USD']],
    body: [
      ['Saldo según estado de cuenta bancario', formatMoney(conc.saldoEstadoCuentaBanco)],
      ['(+) Depósitos en tránsito (en libros, no en banco)', formatMoney(conc.depositosTransito)],
      ['(-) Cheques / pagos en tránsito (en libros, no en banco)', formatMoney(conc.chequesTransito)],
      ['SALDO CONCILIADO EN BANCO', formatMoney(conc.saldoConciliadoBanco)],
      ['Saldo según libros contables', formatMoney(conc.saldoLibrosAntes)],
      ['(+) Notas de crédito / intereses bancarios no registrados', formatMoney(conc.notasCreditoNoReg)],
      ['(-) Comisiones / notas de débito bancarias no registradas', formatMoney(conc.notasDebitoNoReg)],
      ['SALDO CONCILIADO EN LIBROS', formatMoney(conc.saldoConciliadoLibros)],
      ['DIFERENCIA (debe ser $0.00)', formatMoney(conc.diferencia)],
    ],
  });

  if (conc.notas) {
    const y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;
    doc.setFontSize(8);
    doc.text(`Observaciones: ${conc.notas}`, 12, y);
  }

  doc.save(`Conciliacion_${cuenta.banco.replace(/\s+/g, '_')}_${conc.periodo}.pdf`);
}
