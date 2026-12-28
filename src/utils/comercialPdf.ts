import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { DocumentoComercial, IssuerConfig } from '../types/sri';
import { calculateItemLine, formatDecimal, formatMoney, getTarifaInfo, isoToSriDate } from './sri';

export function generateComercialPdf(docData: DocumentoComercial, issuer: IssuerConfig): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const margin = 12;
  const pageWidth = 210;
  const isQuote = docData.tipo === 'COT';
  const title = isQuote ? 'COTIZACIÓN' : 'NOTA DE ENTREGA';

  // Left Issuer Header
  if (issuer.logoDataUrl) {
    try {
      doc.addImage(issuer.logoDataUrl, 'PNG', margin, 11, 34, 15, undefined, 'FAST');
    } catch {
      // Ignore logo failures
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  const issuerY = issuer.logoDataUrl ? 31 : 17;
  doc.text(issuer.razonSocial || 'EMISOR', margin, issuerY, { maxWidth: 105 });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text(`RUC: ${issuer.ruc}`, margin, issuerY + 5);
  if (issuer.dirMatriz) {
    doc.text(issuer.dirMatriz, margin, issuerY + 9.5, { maxWidth: 105 });
  }
  if (issuer.telefono || issuer.email) {
    doc.text([issuer.telefono, issuer.email].filter(Boolean).join(' · '), margin, issuerY + 14);
  }

  // Right Document Box
  const boxX = 126;
  const boxW = pageWidth - margin - boxX;
  doc.setDrawColor(15, 76, 129);
  doc.setLineWidth(0.5);
  doc.roundedRect(boxX, 11, boxW, 30, 2, 2);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 76, 129);
  doc.text(title, boxX + boxW / 2, 19, { align: 'center' });

  doc.setFont('courier', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`Nro. ${docData.numero}`, boxX + boxW / 2, 25.5, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text(`Emisión: ${isoToSriDate(docData.fechaEmision)}`, boxX + 5, 32);
  if (isQuote && docData.fechaValidez) {
    doc.text(`Válida hasta: ${isoToSriDate(docData.fechaValidez)}`, boxX + 5, 36.5);
  } else {
    doc.text(`Estado: ${docData.estado}`, boxX + 5, 36.5);
  }

  // Client Box
  const clientY = Math.max(issuerY + 20, 46);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.rect(margin, clientY, pageWidth - margin * 2, 20);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(15, 23, 42);
  doc.text('CLIENTE:', margin + 3, clientY + 5.5);
  doc.text('RUC / CI:', margin + 3, clientY + 11);
  doc.text('DIRECCIÓN:', margin + 3, clientY + 16.5);

  doc.setFont('helvetica', 'normal');
  doc.text(docData.cliente.razonSocial || 'CONSUMIDOR FINAL', margin + 23, clientY + 5.5, {
    maxWidth: 105,
  });
  doc.text(docData.cliente.identificacion || '9999999999999', margin + 23, clientY + 11);
  doc.text(docData.cliente.direccion || '-', margin + 23, clientY + 16.5, { maxWidth: 105 });

  if (docData.facturaNumero) {
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 76, 129);
    doc.text('FACTURA:', 132, clientY + 5.5);
    doc.setFont('courier', 'bold');
    doc.text(docData.facturaNumero, 150, clientY + 5.5);
  } else if (docData.origenCotizacionNumero) {
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(71, 85, 105);
    doc.text('COTIZACIÓN:', 130, clientY + 5.5);
    doc.setFont('courier', 'normal');
    doc.text(docData.origenCotizacionNumero, 152, clientY + 5.5);
  }
  if (docData.responsable) {
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text('RESP.:', 132, clientY + 11);
    doc.setFont('helvetica', 'normal');
    doc.text(docData.responsable, 145, clientY + 11, { maxWidth: 48 });
  }

  // Items Table
  const body = docData.items.map((item) => {
    const line = calculateItemLine(item);
    const tarifa = getTarifaInfo(item.ivaCodigo);
    return [
      item.codigoPrincipal,
      formatDecimal(item.cantidad, 2),
      item.unidad,
      item.descripcion,
      tarifa.shortLabel,
      formatDecimal(item.precioUnitario, 4),
      formatDecimal(line.descuentoAplicado, 2),
      formatDecimal(line.baseImponible, 2),
    ];
  });

  autoTable(doc, {
    startY: clientY + 25,
    margin: { left: margin, right: margin },
    theme: 'grid',
    headStyles: { fillColor: [15, 76, 129], textColor: [255, 255, 255], fontSize: 7.5 },
    styles: { fontSize: 7.5, cellPadding: 2 },
    columnStyles: {
      0: { cellWidth: 20, font: 'courier' },
      1: { cellWidth: 16, halign: 'right' },
      2: { cellWidth: 12, halign: 'center' },
      4: { cellWidth: 12, halign: 'center' },
      5: { cellWidth: 20, halign: 'right' },
      6: { cellWidth: 16, halign: 'right' },
      7: { cellWidth: 22, halign: 'right', fontStyle: 'bold' },
    },
    head: [['Código', 'Cant.', 'Unid.', 'Descripción', 'IVA', 'P. Unit.', 'Desc.', 'Subtotal']],
    body,
  });

  const afterTableY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 5;

  // Observations left
  doc.setDrawColor(203, 213, 225);
  doc.rect(margin, afterTableY, 108, 28);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(15, 23, 42);
  doc.text('OBSERVACIONES / CONDICIONES', margin + 3, afterTableY + 5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text(
    docData.observaciones ||
      (isQuote
        ? 'Cotización informativa sujeta a disponibilidad de inventario.'
        : 'Mercadería recibida conforme a entera satisfacción.'),
    margin + 3,
    afterTableY + 10.5,
    { maxWidth: 102 }
  );

  // Totals right
  autoTable(doc, {
    startY: afterTableY,
    margin: { left: 124, right: margin },
    theme: 'grid',
    styles: { fontSize: 7.8, cellPadding: 1.8 },
    columnStyles: {
      0: { cellWidth: 44 },
      1: { cellWidth: 30, halign: 'right' },
    },
    body: [
      ['Subtotal IVA 15%', formatMoney(docData.totales.subtotalIva15)],
      ['Subtotal IVA 0%', formatMoney(docData.totales.subtotalIva0)],
      ['Subtotal sin impuestos', formatMoney(docData.totales.totalSinImpuestos)],
      ['IVA total', formatMoney(docData.totales.totalIva)],
      [
        { content: 'TOTAL USD', styles: { fontStyle: 'bold', fillColor: [239, 246, 255] } },
        {
          content: formatMoney(docData.totales.importeTotal),
          styles: { fontStyle: 'bold', halign: 'right', fillColor: [239, 246, 255] },
        },
      ],
    ],
  });

  // Signatures
  const sigY = Math.max(afterTableY + 52, 230);
  if (sigY < 270) {
    doc.setDrawColor(100, 116, 139);
    doc.line(margin + 8, sigY, margin + 76, sigY);
    doc.line(124, sigY, pageWidth - margin - 8, sigY);
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text('Entregado por', margin + 42, sigY + 4.5, { align: 'center' });
    doc.text('Recibido conforme (Nombre / CI / Firma)', 158, sigY + 4.5, { align: 'center' });
  }

  doc.setFontSize(6.8);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `${title} generada en Sistema Contable y Facturación Ecuaservises · Documento comercial interno no válido como comprobante tributario SRI.`,
    pageWidth / 2,
    289,
    { align: 'center' }
  );

  doc.save(`${docData.numero}.pdf`);
}
