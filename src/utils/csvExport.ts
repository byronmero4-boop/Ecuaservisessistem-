import { Comprobante } from '../types/sri';
import {
  downloadTextFile,
  formatDecimal,
  getFormaPagoShortLabel,
  isoToSriDate,
  normalizeEcuadorId,
} from './sri';

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  if (/[",\n;]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportComprobantesCsv(comprobantes: Comprobante[], filename: string): void {
  const headers = [
    'Fecha Emisión',
    'Tipo',
    'Número',
    'Clave de Acceso',
    'Estado',
    'Identificación',
    'Razón Social',
    'Forma de Pago',
    'Subtotal 15%',
    'Subtotal 5%',
    'Subtotal 0%',
    'Descuento',
    'ICE',
    'IVA 15%',
    'IVA 5%',
    'Total',
    'Doc. Modificado',
  ];

  const rows = comprobantes.map((c) => {
    const sign = c.tipoDocumento === '04' ? -1 : 1;
    const fp = c.pagos.length > 0 ? getFormaPagoShortLabel(c.pagos[0].formaPago) : c.formaPagoEtiqueta || '';
    return [
      isoToSriDate(c.fechaEmision),
      c.tipoDocumento === '01' ? 'FACTURA' : 'NOTA DE CRÉDITO',
      c.numeroCompleto,
      `'${c.claveAcceso}`,
      c.estado,
      `'${normalizeEcuadorId(c.comprador.identificacion)}`,
      c.comprador.razonSocial,
      fp,
      formatDecimal(sign * c.totales.subtotalIva15, 2),
      formatDecimal(sign * c.totales.subtotalIva5, 2),
      formatDecimal(sign * c.totales.subtotalIva0, 2),
      formatDecimal(sign * c.totales.totalDescuento, 2),
      formatDecimal(sign * c.totales.totalIce, 2),
      formatDecimal(sign * c.totales.iva15, 2),
      formatDecimal(sign * c.totales.iva5, 2),
      formatDecimal(sign * c.totales.importeTotal, 2),
      c.docModificado?.numDocModificado || '',
    ].map(escapeCsvCell);
  });

  // UTF-8 BOM so Microsoft Excel reads Spanish accents cleanly
  const csv = '\uFEFF' + [headers.map(escapeCsvCell).join(','), ...rows.map((r) => r.join(','))].join('\r\n');
  downloadTextFile(filename, csv, 'text/csv;charset=utf-8');
}
