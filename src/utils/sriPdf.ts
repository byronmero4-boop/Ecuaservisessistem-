import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import JsBarcode from 'jsbarcode';
import { Comprobante } from '../types/sri';
import {
  calculateItemLine,
  formatDecimal,
  formatMoney,
  getFormaPagoLabel,
  getTarifaInfo,
  isoToSriDate,
  normalizeEcuadorId,
} from './sri';

function renderBarcodePng(value: string): string | null {
  try {
    const canvas = document.createElement('canvas');
    JsBarcode(canvas, value, {
      format: 'CODE128',
      width: 2,
      height: 54,
      displayValue: false,
      margin: 2,
      background: '#ffffff',
      lineColor: '#000000',
    });
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

/**
 * Generates an official-layout SRI Ecuador RIDE PDF (Factura 01 or Nota de Crédito 04),
 * faithful to the attached model FACTURA_001-020-79057_70a006f3.PDF.
 */
export function generateRidePdf(comp: Comprobante, openPrint = false): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth(); // 210mm
  const margin = 10;
  const contentWidth = pageWidth - margin * 2; // 190mm
  const colGap = 5;
  const leftWidth = 89;
  const rightX = margin + leftWidth + colGap;
  const rightWidth = contentWidth - leftWidth - colGap; // 96mm

  // Website header top-right (mirrors attached PDF)
  if (comp.emisor.sitioWeb) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text(comp.emisor.sitioWeb, pageWidth - margin, 10, { align: 'right' });
  }

  let yTop = 14;

  // --- LEFT COLUMN: LOGO (only if uploaded) + ISSUER BOX ---
  const logoMaxW = 60;
  const logoMaxH = 26;
  let logoDrawn = false;
  if (comp.emisor.logoDataUrl && comp.emisor.logoDataUrl.startsWith('data:image/')) {
    try {
      const format = comp.emisor.logoDataUrl.includes('image/png') ? 'PNG' : 'JPEG';
      doc.addImage(comp.emisor.logoDataUrl, format, margin + 4, yTop + 2, logoMaxW, logoMaxH, undefined, 'FAST');
      logoDrawn = true;
    } catch {
      logoDrawn = false;
    }
  }

  const issuerBoxY = logoDrawn ? yTop + 34 : yTop;
  const issuerLines: { label?: string; text: string; bold?: boolean }[] = [
    { text: comp.emisor.razonSocial, bold: true },
    { label: 'DIRECCIÓN MATRIZ: ', text: comp.emisor.dirMatriz || '-' },
    { label: 'DIRECCIÓN SUCURSAL: ', text: comp.emisor.dirEstablecimiento || comp.emisor.dirMatriz || '-' },
  ];
  if (comp.emisor.contribuyenteEspecial) {
    issuerLines.push({
      label: 'Contribuyente Especial Nro: ',
      text: comp.emisor.contribuyenteEspecial,
    });
  }
  issuerLines.push({
    label: 'OBLIGADO A LLEVAR CONTABILIDAD: ',
    text: comp.emisor.obligadoContabilidad,
    bold: true,
  });
  if (comp.emisor.agenteRetencion) {
    issuerLines.push({
      label: 'Agente de Retención Resolución No. ',
      text: comp.emisor.agenteRetencion,
    });
  }
  if (comp.emisor.contribuyenteRimpe) {
    issuerLines.push({ text: comp.emisor.contribuyenteRimpe, bold: true });
  }

  // Measure issuer box height dynamically
  let cursorY = issuerBoxY + 6;
  doc.setFontSize(8.5);
  const measuredIssuer: { textLines: string[]; bold?: boolean }[] = [];
  for (const item of issuerLines) {
    const full = item.label ? `${item.label}${item.text}` : item.text;
    const wrapped = doc.splitTextToSize(full, leftWidth - 6);
    measuredIssuer.push({ textLines: wrapped, bold: item.bold });
    cursorY += wrapped.length * 4 + 2.2;
  }
  const issuerBoxH = Math.max(46, cursorY - issuerBoxY + 3);

  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.35);
  doc.roundedRect(margin, issuerBoxY, leftWidth, issuerBoxH, 1.5, 1.5);

  let textY = issuerBoxY + 6;
  doc.setTextColor(15, 23, 42);
  for (let i = 0; i < measuredIssuer.length; i++) {
    const entry = measuredIssuer[i];
    doc.setFont('helvetica', entry.bold || i === 0 ? 'bold' : 'normal');
    doc.setFontSize(i === 0 ? 9.5 : 8);
    doc.text(entry.textLines, margin + 3, textY);
    textY += entry.textLines.length * 4 + 2.2;
  }

  // --- RIGHT COLUMN: AUTHORIZATION BOX ---
  const rightBoxH = Math.max(issuerBoxY + issuerBoxH - yTop, 80);
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.35);
  doc.roundedRect(rightX, yTop, rightWidth, rightBoxH, 1.5, 1.5);

  let ry = yTop + 7;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text(`RUC:  ${comp.emisor.ruc}`, rightX + 4, ry);

  ry += 7;
  doc.setFontSize(11);
  doc.text(comp.tipoDocumento === '01' ? 'FACTURA' : 'NOTA DE CRÉDITO', rightX + 4, ry);

  ry += 5.5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`NO.  ${comp.numeroCompleto}`, rightX + 4, ry);

  ry += 7;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text('NÚMERO DE AUTORIZACIÓN', rightX + 4, ry);
  ry += 4;
  doc.setFont('courier', 'normal');
  doc.setFontSize(7.3);
  doc.text(comp.numeroAutorizacion || comp.claveAcceso, rightX + 4, ry);

  ry += 6.5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text('FECHA Y HORA DE AUTORIZACIÓN', rightX + 4, ry);
  ry += 4;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(comp.fechaAutorizacionISO || '-', rightX + 4, ry);

  ry += 6;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  const ambText = comp.ambiente === '2' ? 'PRODUCCIÓN' : 'PRUEBAS';
  doc.text(`AMBIENTE:  `, rightX + 4, ry);
  doc.setFont('helvetica', 'normal');
  doc.text(ambText, rightX + 24, ry);

  ry += 5;
  doc.setFont('helvetica', 'bold');
  doc.text(`EMISIÓN:  `, rightX + 4, ry);
  doc.setFont('helvetica', 'normal');
  doc.text('NORMAL', rightX + 21, ry);

  ry += 6.5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text('CLAVE DE ACCESO', rightX + 4, ry);

  const barcodePng = renderBarcodePng(comp.claveAcceso);
  if (barcodePng) {
    ry += 2;
    doc.addImage(barcodePng, 'PNG', rightX + 3, ry, rightWidth - 6, 13.5, undefined, 'FAST');
    ry += 17;
  } else {
    ry += 6;
  }
  doc.setFont('courier', 'normal');
  doc.setFontSize(7.2);
  doc.text(comp.claveAcceso, rightX + rightWidth / 2, ry, { align: 'center' });

  if (comp.estado !== 'AUTORIZADO') {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    if (comp.estado === 'ANULADO') {
      doc.setTextColor(185, 28, 28);
      doc.text(
        'DOCUMENTO ANULADO EN REGISTRO LOCAL',
        rightX + rightWidth / 2,
        ry + 3.8,
        { align: 'center' }
      );
    } else {
      doc.setTextColor(71, 85, 105);
      doc.text(
        'REPRESENTACIÓN IMPRESA (RIDE) — REGISTRO LOCAL',
        rightX + rightWidth / 2,
        ry + 3.8,
        { align: 'center' }
      );
    }
    doc.setTextColor(15, 23, 42);
  }

  // --- BUYER DETAILS BOX ---
  let yAfterHeader = Math.max(issuerBoxY + issuerBoxH, yTop + rightBoxH) + 5;

  if (comp.tipoDocumento === '01') {
    autoTable(doc, {
      startY: yAfterHeader,
      margin: { left: margin, right: margin },
      theme: 'grid',
      styles: {
        fontSize: 7.5,
        cellPadding: 1.5,
        lineColor: [15, 23, 42],
        lineWidth: 0.25,
        textColor: [15, 23, 42],
        valign: 'middle',
      },
      columnStyles: {
        0: { cellWidth: 22 },
        1: { cellWidth: 36 },
        2: { cellWidth: 20 },
        3: { cellWidth: 57 },
        4: { cellWidth: 27 },
        5: { cellWidth: 28 },
      },
      body: [
        [
          { content: 'Cliente', styles: { fontStyle: 'bold' } },
          { content: comp.comprador.razonSocial, colSpan: 3 },
          { content: 'Fecha Emisión', styles: { fontStyle: 'bold' } },
          { content: isoToSriDate(comp.fechaEmision) },
        ],
        [
          { content: 'CI / RUC', styles: { fontStyle: 'bold' } },
          { content: normalizeEcuadorId(comp.comprador.identificacion) },
          { content: 'Celular', styles: { fontStyle: 'bold' } },
          { content: comp.comprador.celular || '' },
          { content: 'Fecha Vencimiento', styles: { fontStyle: 'bold' } },
          { content: isoToSriDate(comp.fechaVencimiento || comp.fechaEmision) },
        ],
        [
          { content: 'Teléfono', styles: { fontStyle: 'bold' } },
          { content: comp.comprador.telefono || '' },
          { content: 'Forma Pago', styles: { fontStyle: 'bold' } },
          { content: comp.formaPagoEtiqueta || 'OTROS' },
          { content: 'Provincia', styles: { fontStyle: 'bold' } },
          { content: comp.comprador.provincia || '' },
        ],
        [
          { content: 'Dirección', styles: { fontStyle: 'bold' } },
          { content: comp.comprador.direccion || '-', colSpan: 3 },
          { content: 'Plaza', styles: { fontStyle: 'bold' } },
          { content: comp.comprador.plaza || '' },
        ],
        [
          { content: 'Lugar', styles: { fontStyle: 'bold' } },
          { content: comp.comprador.lugar || comp.comprador.ciudad || '', colSpan: 3 },
          { content: 'Ciudad', styles: { fontStyle: 'bold' } },
          { content: comp.comprador.ciudad || '' },
        ],
      ],
    });
  } else {
    const mod = comp.docModificado;
    autoTable(doc, {
      startY: yAfterHeader,
      margin: { left: margin, right: margin },
      theme: 'grid',
      styles: {
        fontSize: 7.5,
        cellPadding: 1.7,
        lineColor: [15, 23, 42],
        lineWidth: 0.25,
        textColor: [15, 23, 42],
      },
      columnStyles: {
        0: { cellWidth: 42 },
        1: { cellWidth: 22 },
        2: { cellWidth: 48 },
        3: { cellWidth: 34 },
        4: { cellWidth: 44 },
      },
      body: [
        [
          { content: 'Razón Social / Nombres', styles: { fontStyle: 'bold' } },
          { content: comp.comprador.razonSocial, colSpan: 2 },
          { content: 'Identificación', styles: { fontStyle: 'bold' } },
          { content: normalizeEcuadorId(comp.comprador.identificacion) },
        ],
        [
          { content: 'Fecha Emisión', styles: { fontStyle: 'bold' } },
          { content: isoToSriDate(comp.fechaEmision), colSpan: 2 },
          { content: 'Dirección', styles: { fontStyle: 'bold' } },
          { content: comp.comprador.direccion || '-' },
        ],
        [
          { content: 'Comprobante que se modifica', styles: { fontStyle: 'bold' } },
          { content: 'FACTURA' },
          { content: mod?.numDocModificado || '-' },
          { content: 'Fecha Emisión (Mod.)', styles: { fontStyle: 'bold' } },
          { content: mod?.fechaEmisionDocSustento ? isoToSriDate(mod.fechaEmisionDocSustento) : '-' },
        ],
        [
          { content: 'Razón de Modificación', styles: { fontStyle: 'bold' } },
          { content: mod?.motivo || '-', colSpan: 4 },
        ],
      ],
    });
  }

  // --- ITEMS TABLE ---
  const afterBuyerY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 4;

  const itemRows = comp.items.map((item) => {
    const line = calculateItemLine(item);
    const tarifaInfo = getTarifaInfo(item.ivaCodigo);
    return [
      item.codigoPrincipal,
      formatDecimal(item.cantidad, 2),
      item.unidad || 'UN',
      item.descripcion,
      tarifaInfo.shortLabel,
      formatDecimal(item.precioUnitario, 6),
      formatDecimal(item.descuentoPorcentaje || 0, 2),
      formatDecimal(line.baseImponible, 3),
    ];
  });

  autoTable(doc, {
    startY: afterBuyerY,
    margin: { left: margin, right: margin },
    theme: 'grid',
    headStyles: {
      fillColor: [255, 255, 255],
      textColor: [15, 23, 42],
      fontStyle: 'bold',
      fontSize: 7.5,
      lineColor: [15, 23, 42],
      lineWidth: 0.35,
      halign: 'center',
    },
    styles: {
      fontSize: 7.2,
      cellPadding: 1.5,
      lineColor: [15, 23, 42],
      lineWidth: 0.25,
      textColor: [15, 23, 42],
    },
    columnStyles: {
      0: { cellWidth: 22 },
      1: { cellWidth: 14, halign: 'right' },
      2: { cellWidth: 11, halign: 'center' },
      3: { cellWidth: 74 },
      4: { cellWidth: 11, halign: 'center' },
      5: { cellWidth: 22, halign: 'right' },
      6: { cellWidth: 14, halign: 'right' },
      7: { cellWidth: 22, halign: 'right' },
    },
    head: [['Código', 'Cant', 'Uni', 'Descripción', 'IVA', 'Valor Unit', 'Desc %', 'Valor Tot']],
    body: itemRows,
  });

  // --- FOOTER SPLIT: INFO ADICIONAL + FORMAS DE PAGO | TOTALES ---
  let footerY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 5;
  if (footerY > 225) {
    doc.addPage();
    footerY = 15;
  }

  const footerLeftW = 104;
  const footerRightX = margin + footerLeftW + 4;
  const footerRightW = contentWidth - footerLeftW - 4; // 82mm

  // Info Adicional
  const infoFields = comp.camposAdicionales.filter((f) => f.nombre.trim() && f.valor.trim());
  autoTable(doc, {
    startY: footerY,
    margin: { left: margin },
    tableWidth: footerLeftW,
    theme: 'plain',
    headStyles: {
      fontSize: 8,
      fontStyle: 'bold',
      textColor: [15, 23, 42],
      cellPadding: { top: 1.8, bottom: 1, left: 2.5, right: 2.5 },
    },
    styles: {
      fontSize: 7.2,
      textColor: [15, 23, 42],
      cellPadding: { top: 1, bottom: 1, left: 2.5, right: 2.5 },
    },
    columnStyles: {
      0: { cellWidth: 32, fontStyle: 'bold' },
      1: { cellWidth: footerLeftW - 32 },
    },
    head: [[{ content: 'Información Adicional', colSpan: 2 }]],
    body:
      infoFields.length > 0
        ? infoFields.map((f) => [f.nombre.toUpperCase(), f.valor])
        : [['EMAIL', comp.comprador.email || '-']],
    didDrawPage: undefined,
  });
  const infoBottomY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 2;
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.35);
  doc.rect(margin, footerY, footerLeftW, Math.max(24, infoBottomY - footerY));

  // Totals table (Right)
  const totalsRows: [string, string][] = [
    ['SUBTOTAL IVA 15%', formatDecimal(comp.totales.subtotalIva15, 2)],
  ];
  if (comp.totales.subtotalIva12 > 0) {
    totalsRows.push(['SUBTOTAL IVA 12%', formatDecimal(comp.totales.subtotalIva12, 2)]);
  }
  if (comp.totales.subtotalIva5 > 0) {
    totalsRows.push(['SUBTOTAL IVA 5%', formatDecimal(comp.totales.subtotalIva5, 2)]);
  }
  totalsRows.push(['SUBTOTAL 0%', formatDecimal(comp.totales.subtotalIva0, 2)]);
  if (comp.totales.subtotalNoObjeto > 0) {
    totalsRows.push(['SUBTOTAL NO OBJETO IVA', formatDecimal(comp.totales.subtotalNoObjeto, 2)]);
  }
  if (comp.totales.subtotalExento > 0) {
    totalsRows.push(['SUBTOTAL EXENTO IVA', formatDecimal(comp.totales.subtotalExento, 2)]);
  }
  totalsRows.push(['SUBTOTAL SIN IMPUESTOS', formatDecimal(comp.totales.totalSinImpuestos, 2)]);
  if (comp.totales.totalDescuento > 0) {
    totalsRows.push(['TOTAL DESCUENTO', formatDecimal(comp.totales.totalDescuento, 2)]);
  }
  totalsRows.push(['ICE', formatDecimal(comp.totales.totalIce, 2)]);
  if (comp.totales.iva15 > 0 || comp.totales.totalIva === 0) {
    totalsRows.push(['IVA 15%', formatDecimal(comp.totales.iva15, 2)]);
  }
  if (comp.totales.iva12 > 0) {
    totalsRows.push(['IVA 12%', formatDecimal(comp.totales.iva12, 2)]);
  }
  if (comp.totales.iva5 > 0) {
    totalsRows.push(['IVA 5%', formatDecimal(comp.totales.iva5, 2)]);
  }
  if (comp.totales.propina > 0) {
    totalsRows.push(['PROPINA', formatDecimal(comp.totales.propina, 2)]);
  }
  totalsRows.push(['VALOR TOTAL', formatDecimal(comp.totales.importeTotal, 2)]);

  autoTable(doc, {
    startY: footerY,
    margin: { left: footerRightX },
    tableWidth: footerRightW,
    theme: 'grid',
    styles: {
      fontSize: 7.5,
      cellPadding: 1.4,
      lineColor: [15, 23, 42],
      lineWidth: 0.25,
      textColor: [15, 23, 42],
    },
    columnStyles: {
      0: { cellWidth: 54 },
      1: { cellWidth: 28, halign: 'right' },
    },
    body: totalsRows.map((row, idx) =>
      idx === totalsRows.length - 1
        ? [
            { content: row[0], styles: { fontStyle: 'bold' } },
            { content: row[1], styles: { fontStyle: 'bold' } },
          ]
        : row
    ),
  });
  const totalsBottomY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;

  // Forma de Pago box (below Info Adicional, for Factura)
  let leftAfterPayments = infoBottomY + 4;
  if (comp.tipoDocumento === '01' && comp.pagos.length > 0) {
    autoTable(doc, {
      startY: Math.max(infoBottomY + 4, footerY + 28),
      margin: { left: margin },
      tableWidth: footerLeftW,
      theme: 'grid',
      headStyles: {
        fillColor: [255, 255, 255],
        textColor: [15, 23, 42],
        fontStyle: 'bold',
        fontSize: 7.5,
        lineColor: [15, 23, 42],
        lineWidth: 0.25,
        halign: 'center',
      },
      styles: {
        fontSize: 7.2,
        cellPadding: 1.4,
        lineColor: [15, 23, 42],
        lineWidth: 0.25,
        textColor: [15, 23, 42],
      },
      columnStyles: {
        0: { cellWidth: 80 },
        1: { cellWidth: 24, halign: 'right' },
      },
      head: [['Forma de pago', 'Valor']],
      body: comp.pagos.map((p) => [getFormaPagoLabel(p.formaPago), formatDecimal(p.total, 2)]),
    });
    leftAfterPayments = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
  }

  // --- SIGNATURE LINES ---
  const sigY = Math.max(leftAfterPayments, totalsBottomY) + 18;
  if (sigY < 278) {
    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.3);
    doc.setLineDashPattern([1, 1], 0);
    doc.line(margin + 22, sigY, margin + 78, sigY);
    doc.line(margin + 114, sigY, margin + 170, sigY);
    doc.setLineDashPattern([], 0);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(15, 23, 42);
    doc.text('Entrega Conforme', margin + 50, sigY + 4, { align: 'center' });
    doc.text('Recibe Conforme', margin + 142, sigY + 4, { align: 'center' });

    doc.setFontSize(7);
    doc.text('Nombre ........................................................', margin + 114, sigY + 8.5);
    doc.text('CI       ........................................................', margin + 114, sigY + 12.5);
    doc.text('Fecha  ........................................................', margin + 114, sigY + 16.5);
  }

  // Subtle footer attribution
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.8);
  doc.setTextColor(100, 116, 139);
  doc.text('RIDE generado en Sistema Contable y Facturación Ecuaservises · Ecuador (SRI)', pageWidth / 2, 289, {
    align: 'center',
  });

  const prefix = comp.tipoDocumento === '01' ? 'FACTURA' : 'NOTA_CREDITO';
  const filename = `${prefix}_${comp.numeroCompleto}.pdf`;

  if (openPrint) {
    doc.autoPrint();
    const blobUrl = doc.output('bloburl');
    const frame = document.createElement('iframe');
    frame.style.position = 'fixed';
    frame.style.right = '0';
    frame.style.bottom = '0';
    frame.style.width = '0';
    frame.style.height = '0';
    frame.style.border = '0';
    frame.src = String(blobUrl);
    document.body.appendChild(frame);
    setTimeout(() => {
      document.body.removeChild(frame);
    }, 60_000);
    return;
  }

  doc.save(filename);
}

/** Generates a printable Daily Sales Closure Report PDF */
export function generateDailyReportPdf(params: {
  emisorNombre: string;
  emisorRuc: string;
  fechaDesde: string;
  fechaHasta: string;
  totalFacturas: number;
  totalNotasCredito: number;
  ventasBrutas: number;
  notasCreditoMonto: number;
  ventasNetas: number;
  totalIvaNeto: number;
  porFormaPago: { label: string; monto: number }[];
  porTarifaIva: { tarifa: string; base: number; iva: number }[];
  movimientos: Comprobante[];
}): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 12;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(15, 23, 42);
  doc.text('REPORTE DE VENTAS DIARIAS', margin, 18);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text(`${params.emisorNombre} · RUC: ${params.emisorRuc}`, margin, 24);
  const rangeText =
    params.fechaDesde === params.fechaHasta
      ? `Fecha: ${isoToSriDate(params.fechaDesde)}`
      : `Período: ${isoToSriDate(params.fechaDesde)} al ${isoToSriDate(params.fechaHasta)}`;
  doc.text(rangeText, pageWidth - margin, 18, { align: 'right' });

  // KPI summary table
  autoTable(doc, {
    startY: 30,
    margin: { left: margin, right: margin },
    theme: 'grid',
    headStyles: { fillColor: [15, 76, 129], textColor: [255, 255, 255], fontSize: 8.5 },
    styles: { fontSize: 9.5, halign: 'right', cellPadding: 3 },
    head: [['Facturas Emitidas', 'Notas de Crédito', 'Ventas Brutas', 'Total NC', 'Ventas Netas', 'IVA Neto']],
    body: [
      [
        { content: String(params.totalFacturas), styles: { halign: 'center' } },
        { content: String(params.totalNotasCredito), styles: { halign: 'center' } },
        formatMoney(params.ventasBrutas),
        `-${formatMoney(params.notasCreditoMonto)}`,
        { content: formatMoney(params.ventasNetas), styles: { fontStyle: 'bold' } },
        formatMoney(params.totalIvaNeto),
      ],
    ],
  });

  const afterKpiY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 7;

  // Payment method breakdown (left) & IVA breakdown (right)
  autoTable(doc, {
    startY: afterKpiY,
    margin: { left: margin },
    tableWidth: 90,
    theme: 'grid',
    headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontSize: 8 },
    styles: { fontSize: 8, cellPadding: 2 },
    columnStyles: { 1: { halign: 'right', cellWidth: 28 } },
    head: [['Forma de Pago (Facturas)', 'Total']],
    body:
      params.porFormaPago.length > 0
        ? params.porFormaPago.map((p) => [p.label, formatMoney(p.monto)])
        : [['Sin movimientos', '$0.00']],
  });
  const payEndY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;

  autoTable(doc, {
    startY: afterKpiY,
    margin: { left: margin + 96 },
    tableWidth: 90,
    theme: 'grid',
    headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontSize: 8 },
    styles: { fontSize: 8, cellPadding: 2 },
    columnStyles: { 1: { halign: 'right', cellWidth: 26 }, 2: { halign: 'right', cellWidth: 24 } },
    head: [['Desglose IVA Neto', 'Base Imp.', 'Valor IVA']],
    body: params.porTarifaIva.map((t) => [t.tarifa, formatMoney(t.base), formatMoney(t.iva)]),
  });
  const ivaEndY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;

  const listStartY = Math.max(payEndY, ivaEndY) + 8;

  autoTable(doc, {
    startY: listStartY,
    margin: { left: margin, right: margin },
    theme: 'grid',
    headStyles: { fillColor: [15, 76, 129], textColor: [255, 255, 255], fontSize: 7.5 },
    styles: { fontSize: 7.5, cellPadding: 2 },
    columnStyles: {
      0: { cellWidth: 18 },
      1: { cellWidth: 20 },
      2: { cellWidth: 30 },
      3: { cellWidth: 50 },
      4: { cellWidth: 24 },
      5: { cellWidth: 15, halign: 'right' },
      6: { cellWidth: 14, halign: 'right' },
      7: { cellWidth: 15, halign: 'right' },
    },
    head: [['Fecha', 'Tipo', 'Número', 'Cliente / Razón Social', 'RUC/CI', 'Subt.', 'IVA', 'Total']],
    body: params.movimientos.map((m) => {
      const sign = m.tipoDocumento === '04' ? '-' : '';
      return [
        isoToSriDate(m.fechaEmision),
        m.tipoDocumento === '01' ? 'Factura' : 'N. Crédito',
        m.numeroCompleto,
        m.comprador.razonSocial,
        normalizeEcuadorId(m.comprador.identificacion),
        `${sign}${formatDecimal(m.totales.totalSinImpuestos, 2)}`,
        `${sign}${formatDecimal(m.totales.totalIva, 2)}`,
        `${sign}${formatDecimal(m.totales.importeTotal, 2)}`,
      ];
    }),
  });

  doc.save(`REPORTE_VENTAS_${params.fechaDesde}_${params.fechaHasta}.pdf`);
}
