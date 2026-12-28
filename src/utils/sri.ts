import {
  CodigoPorcentajeIVA,
  DocumentItem,
  FORMAS_PAGO_SRI,
  FormaPagoCodigoSRI,
  TARIFAS_IVA_SRI,
  TipoDocumentoSRI,
  TipoIdentificacionSRI,
  TotalsSummary,
} from '../types/sri';

import type { NumberFormatMode } from '../types/sri';

const NUM_FORMAT_STORAGE_KEY = 'contaec_num_format';

let activeNumberFormat: NumberFormatMode = (() => {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const saved = window.localStorage.getItem(NUM_FORMAT_STORAGE_KEY);
      if (saved === 'comma' || saved === 'dot') return saved;
    }
  } catch {
    // Ignore storage access errors
  }
  return 'dot';
})();

export function getNumberFormatMode(): NumberFormatMode {
  return activeNumberFormat;
}

export function setNumberFormatMode(mode: NumberFormatMode): void {
  activeNumberFormat = mode === 'comma' ? 'comma' : 'dot';
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(NUM_FORMAT_STORAGE_KEY, activeNumberFormat);
    }
  } catch {
    // Ignore storage access errors
  }
}

/** Parses user input accepting both "1,234.56" and "1.234,56" (or plain comma/dot decimals). */
export function parseFlexibleNumber(raw: string | number): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  let str = String(raw ?? '')
    .trim()
    .replace(/[$\s]/g, '');
  if (!str) return 0;
  const hasComma = str.includes(',');
  const hasDot = str.includes('.');
  if (hasComma && hasDot) {
    if (str.lastIndexOf(',') > str.lastIndexOf('.')) {
      str = str.replace(/\./g, '').replace(',', '.');
    } else {
      str = str.replace(/,/g, '');
    }
  } else if (hasComma) {
    const parts = str.split(',');
    if (parts.length > 2) {
      str = str.replace(/,/g, '');
    } else if (parts[1].length <= 2) {
      str = str.replace(',', '.');
    } else if (parts[1].length === 3 && parts[0].replace(/^-/, '').length <= 3) {
      str = str.replace(/,/g, '');
    } else {
      str = str.replace(',', '.');
    }
  } else if (hasDot) {
    const parts = str.split('.');
    if (parts.length > 2) {
      str = str.replace(/\./g, '');
    }
  }
  const n = parseFloat(str);
  return Number.isFinite(n) ? n : 0;
}

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function round6(value: number): number {
  return Math.round((value + Number.EPSILON) * 1_000_000) / 1_000_000;
}

/** Display decimal obeying active thousands/decimal separator ('dot': 1,234.56 | 'comma': 1.234,56). */
export function formatDisplayDecimal(
  value: number,
  decimals = 2,
  mode: NumberFormatMode = activeNumberFormat
): string {
  const num = Number.isFinite(value) ? value : 0;
  const sign = num < 0 ? '-' : '';
  const [intPart, decPart] = Math.abs(num).toFixed(decimals).split('.');
  const thousandsSep = mode === 'comma' ? '.' : ',';
  const decimalSep = mode === 'comma' ? ',' : '.';
  const intFormatted = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, thousandsSep);
  return decPart !== undefined ? `${sign}${intFormatted}${decimalSep}${decPart}` : `${sign}${intFormatted}`;
}

export function formatMoney(value: number): string {
  const num = Number.isFinite(value) ? value : 0;
  const formatted = formatDisplayDecimal(Math.abs(num), 2);
  return num < 0 ? `-$${formatted}` : `$${formatted}`;
}

/** Strictly dot-decimal with NO thousands separator — safe for SRI XML & CSV exports. */
export function formatDecimal(value: number, decimals = 2): string {
  const num = Number.isFinite(value) ? value : 0;
  return num.toFixed(decimals);
}

export function padLeft(val: string | number, length: number): string {
  return String(val).replace(/\D/g, '').padStart(length, '0').slice(-length);
}

export function todayISO(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Converts YYYY-MM-DD to DD/MM/YYYY (SRI format) */
export function isoToSriDate(isoDate: string): string {
  if (!isoDate) return '';
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(isoDate)) return isoDate;
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

/** Converts YYYY-MM-DD to DDMMYYYY (Clave de Acceso format) */
export function isoToClaveDate(isoDate: string): string {
  if (!isoDate) return '';
  const parts = isoDate.split('-');
  if (parts.length !== 3) return '';
  return `${parts[2]}${parts[1]}${parts[0]}`;
}

/** Current local Ecuador timestamp in ISO format with -05:00 offset */
export function nowEcuadorISO(): string {
  const now = new Date();
  const utcMs = now.getTime() + now.getTimezoneOffset() * 60_000;
  const ec = new Date(utcMs - 5 * 3_600_000);
  const y = ec.getFullYear();
  const m = String(ec.getMonth() + 1).padStart(2, '0');
  const d = String(ec.getDate()).padStart(2, '0');
  const hh = String(ec.getHours()).padStart(2, '0');
  const mm = String(ec.getMinutes()).padStart(2, '0');
  const ss = String(ec.getSeconds()).padStart(2, '0');
  return `${y}-${m}-${d}T${hh}:${mm}:${ss}-05:00`;
}

export function formatNumeroCompleto(estab: string, ptoEmi: string, secuencial: number | string): string {
  return `${padLeft(estab, 3)}-${padLeft(ptoEmi, 3)}-${padLeft(secuencial, 9)}`;
}

/** SRI Modulo 11 check digit calculation (weights 2..7 right-to-left) */
export function calcularDigitoVerificadorMod11(cadena48: string): string {
  let factor = 2;
  let suma = 0;
  for (let i = cadena48.length - 1; i >= 0; i--) {
    suma += parseInt(cadena48[i], 10) * factor;
    factor = factor === 7 ? 2 : factor + 1;
  }
  const residuo = suma % 11;
  let dv = 11 - residuo;
  if (dv === 11) dv = 0;
  if (dv === 10) dv = 1;
  return String(dv);
}

/** Generates an official-format 49-digit SRI Clave de Acceso */
export function generarClaveAcceso(params: {
  fechaEmisionISO: string;
  codDoc: TipoDocumentoSRI;
  ruc: string;
  ambiente: '1' | '2';
  estab: string;
  ptoEmi: string;
  secuencial: string | number;
  codigoNumerico?: string;
  tipoEmision?: '1';
}): string {
  const fecha = isoToClaveDate(params.fechaEmisionISO);
  const ruc = padLeft(params.ruc, 13);
  const estab = padLeft(params.estab, 3);
  const ptoEmi = padLeft(params.ptoEmi, 3);
  const sec = padLeft(params.secuencial, 9);
  const codNum = params.codigoNumerico
    ? padLeft(params.codigoNumerico, 8)
    : padLeft(Math.floor(10_000_000 + Math.random() * 89_999_999), 8);
  const tipoEmi = params.tipoEmision || '1';
  const base48 = `${fecha}${params.codDoc}${ruc}${params.ambiente}${estab}${ptoEmi}${sec}${codNum}${tipoEmi}`;
  if (base48.length !== 48) {
    throw new Error(`Clave de acceso base inválida (${base48.length} dígitos)`);
  }
  return base48 + calcularDigitoVerificadorMod11(base48);
}

export function getTarifaInfo(codigo: CodigoPorcentajeIVA) {
  return TARIFAS_IVA_SRI.find((t) => t.codigo === codigo) || TARIFAS_IVA_SRI[0];
}

export function getFormaPagoLabel(codigo: FormaPagoCodigoSRI): string {
  return FORMAS_PAGO_SRI.find((f) => f.codigo === codigo)?.label || 'OTROS CON UTILIZACIÓN DEL SISTEMA FINANCIERO';
}

export function getFormaPagoShortLabel(codigo: FormaPagoCodigoSRI): string {
  return FORMAS_PAGO_SRI.find((f) => f.codigo === codigo)?.shortLabel || 'Otros';
}

export function calculateItemLine(item: DocumentItem): {
  subtotalBruto: number;
  descuentoAplicado: number;
  baseImponible: number;
  ivaValor: number;
  totalLineaConIva: number;
  tarifa: number;
} {
  const qty = Number(item.cantidad) || 0;
  const unit = Number(item.precioUnitario) || 0;
  const bruto = qty * unit;
  const rawDesc =
    item.descuentoValor > 0
      ? item.descuentoValor
      : (bruto * (Number(item.descuentoPorcentaje) || 0)) / 100;
  const descuentoAplicado = round2(Math.min(Math.max(rawDesc, 0), bruto));
  const baseImponible = round2(Math.max(bruto - descuentoAplicado, 0));
  const tarifa = getTarifaInfo(item.ivaCodigo).porcentaje;
  const ivaValor = round2((baseImponible * tarifa) / 100);
  const ice = round2(Number(item.iceValor) || 0);
  return {
    subtotalBruto: round2(bruto),
    descuentoAplicado,
    baseImponible,
    ivaValor,
    totalLineaConIva: round2(baseImponible + ivaValor + ice),
    tarifa,
  };
}

export function calculateTotals(items: DocumentItem[], propina = 0): TotalsSummary {
  let subtotalIva15 = 0;
  let subtotalIva12 = 0;
  let subtotalIva5 = 0;
  let subtotalIva0 = 0;
  let subtotalNoObjeto = 0;
  let subtotalExento = 0;
  let totalDescuento = 0;
  let totalIce = 0;

  const byCode = new Map<CodigoPorcentajeIVA, { tarifa: number; baseImponible: number; valor: number }>();

  for (const item of items) {
    const line = calculateItemLine(item);
    totalDescuento += line.descuentoAplicado;
    totalIce += Number(item.iceValor) || 0;

    switch (item.ivaCodigo) {
      case '4':
        subtotalIva15 += line.baseImponible;
        break;
      case '2':
        subtotalIva12 += line.baseImponible;
        break;
      case '5':
        subtotalIva5 += line.baseImponible;
        break;
      case '0':
        subtotalIva0 += line.baseImponible;
        break;
      case '6':
        subtotalNoObjeto += line.baseImponible;
        break;
      case '7':
        subtotalExento += line.baseImponible;
        break;
    }

    const existing = byCode.get(item.ivaCodigo);
    if (existing) {
      existing.baseImponible = round2(existing.baseImponible + line.baseImponible);
    } else {
      byCode.set(item.ivaCodigo, {
        tarifa: line.tarifa,
        baseImponible: line.baseImponible,
        valor: 0,
      });
    }
  }

  subtotalIva15 = round2(subtotalIva15);
  subtotalIva12 = round2(subtotalIva12);
  subtotalIva5 = round2(subtotalIva5);
  subtotalIva0 = round2(subtotalIva0);
  subtotalNoObjeto = round2(subtotalNoObjeto);
  subtotalExento = round2(subtotalExento);
  totalDescuento = round2(totalDescuento);
  totalIce = round2(totalIce);

  // Calculate IVA on grouped bases (matches SRI XML validation rules & reference invoice 30.87 * 0.15 = 4.63)
  const impuestosAgrupados: TotalsSummary['impuestosAgrupados'] = [];
  let iva15 = 0;
  let iva12 = 0;
  let iva5 = 0;

  for (const [codigoPorcentaje, group] of byCode.entries()) {
    const valor = round2((group.baseImponible * group.tarifa) / 100);
    if (codigoPorcentaje === '4') iva15 = valor;
    if (codigoPorcentaje === '2') iva12 = valor;
    if (codigoPorcentaje === '5') iva5 = valor;
    impuestosAgrupados.push({
      codigo: '2',
      codigoPorcentaje,
      tarifa: group.tarifa,
      baseImponible: group.baseImponible,
      valor,
    });
  }

  const totalSinImpuestos = round2(
    subtotalIva15 + subtotalIva12 + subtotalIva5 + subtotalIva0 + subtotalNoObjeto + subtotalExento
  );
  const totalIva = round2(iva15 + iva12 + iva5);
  const cleanPropina = round2(Number(propina) || 0);
  const importeTotal = round2(totalSinImpuestos + totalIce + totalIva + cleanPropina);

  return {
    subtotalIva15,
    subtotalIva12,
    subtotalIva5,
    subtotalIva0,
    subtotalNoObjeto,
    subtotalExento,
    totalSinImpuestos,
    totalDescuento,
    totalIce,
    iva15,
    iva12,
    iva5,
    totalIva,
    propina: cleanPropina,
    importeTotal,
    impuestosAgrupados,
  };
}

/** Validates Ecuadorian Cédula (10 digits) */
export function validarCedulaEcuador(cedula: string): boolean {
  const clean = cedula.replace(/\D/g, '');
  if (clean.length !== 10) return false;
  const prov = parseInt(clean.slice(0, 2), 10);
  if ((prov < 1 || prov > 24) && prov !== 30) return false;
  const tercer = parseInt(clean[2], 10);
  if (tercer >= 6) return false;
  const coef = [2, 1, 2, 1, 2, 1, 2, 1, 2];
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    let val = parseInt(clean[i], 10) * coef[i];
    if (val >= 10) val -= 9;
    sum += val;
  }
  const mod = sum % 10;
  const dv = mod === 0 ? 0 : 10 - mod;
  return dv === parseInt(clean[9], 10);
}

/** Soft-validates Ecuadorian identification according to SRI type */
export function validarIdentificacion(
  tipo: TipoIdentificacionSRI,
  valor: string
): { valid: boolean; warning?: string } {
  const clean = valor.trim();
  if (tipo === '07') {
    return clean === '9999999999999'
      ? { valid: true }
      : { valid: false, warning: 'Consumidor Final debe usar 9999999999999' };
  }
  if (tipo === '05') {
    if (!/^\d{10}$/.test(clean)) {
      return { valid: false, warning: 'La cédula debe tener 10 dígitos numéricos' };
    }
    if (!validarCedulaEcuador(clean)) {
      return { valid: true, warning: 'El dígito verificador de la cédula no coincide (verifique antes de emitir al SRI)' };
    }
    return { valid: true };
  }
  if (tipo === '04') {
    if (!/^\d{13}$/.test(clean)) {
      return { valid: false, warning: 'El RUC debe tener 13 dígitos numéricos' };
    }
    if (!clean.endsWith('001') && clean.slice(10) === '000') {
      return { valid: true, warning: 'Los 3 últimos dígitos del RUC normalmente son 001 o superior' };
    }
    return { valid: true };
  }
  if (!clean) {
    return { valid: false, warning: 'Ingrese un número de identificación' };
  }
  return { valid: true };
}

export function normalizeEcuadorId(raw: string): string {
  const original = String(raw ?? '').trim();
  if (!original) return '';
  const clean = original.replace(/^'+/, '').replace(/\.0+$/, '').trim();
  if (/^\d+$/.test(clean)) {
    if (clean.length === 9 || clean.length === 12) return `0${clean}`;
    return clean;
  }
  return original;
}

export function detectTipoIdentificacion(valor: string): TipoIdentificacionSRI {
  const clean = normalizeEcuadorId(valor);
  if (clean === '9999999999999') return '07';
  if (/^\d{13}$/.test(clean)) return '04';
  if (/^\d{10}$/.test(clean)) return '05';
  return '06';
}

export function normalizeClientRecord<
  T extends { identificacion: string; tipoIdentificacion: TipoIdentificacionSRI },
>(client: T): T {
  const fixedId = normalizeEcuadorId(client.identificacion);
  if (fixedId === client.identificacion) return client;
  const fixedTipo =
    fixedId === '9999999999999'
      ? '07'
      : /^\d{13}$/.test(fixedId)
      ? '04'
      : /^\d{10}$/.test(fixedId)
      ? '05'
      : client.tipoIdentificacion;
  return {
    ...client,
    identificacion: fixedId,
    tipoIdentificacion: fixedTipo,
  };
}

export function normalizeComprobanteRecord<
  T extends { comprador: { identificacion: string; tipoIdentificacion: TipoIdentificacionSRI } },
>(doc: T): T {
  if (!doc?.comprador) return doc;
  const fixedId = normalizeEcuadorId(doc.comprador.identificacion);
  const fixedTipo =
    fixedId === '9999999999999'
      ? '07'
      : /^\d{13}$/.test(fixedId)
      ? '04'
      : /^\d{10}$/.test(fixedId)
      ? '05'
      : doc.comprador.tipoIdentificacion;
  if (fixedId === doc.comprador.identificacion && fixedTipo === doc.comprador.tipoIdentificacion) {
    return doc;
  }
  return {
    ...doc,
    comprador: {
      ...doc.comprador,
      identificacion: fixedId,
      tipoIdentificacion: fixedTipo,
    },
  };
}

const PLACEHOLDER_NOMBRE_COMERCIAL = new Set([
  'NO REGISTRA',
  'NO REGISTRADO',
  'SIN NOMBRE COMERCIAL',
  'SIN NOMBRE',
  'NINGUNO',
  'NINGUNA',
  'N/A',
  'NA',
  'NO APLICA',
  '-',
]);

/** Strips SRI placeholder strings like "NO REGISTRA" from commercial name fields. */
export function cleanNombreComercial(value?: string | null): string {
  const trimmed = String(value ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
  if (!trimmed || PLACEHOLDER_NOMBRE_COMERCIAL.has(trimmed)) return '';
  return trimmed;
}

/** Returns a real commercial name or falls back to razonSocial. */
export function resolveIssuerDisplayName(
  nombreComercial?: string | null,
  razonSocial?: string | null
): string {
  return cleanNombreComercial(nombreComercial) || String(razonSocial ?? '').trim();
}

export function downloadTextFile(filename: string, content: string, mimeType = 'application/xml;charset=utf-8') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
