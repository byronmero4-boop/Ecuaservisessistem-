import type { PagoEstado, SriEstado } from '../db/schema.ts';

export const CONSUMIDOR_FINAL_RUC = '9999999999999';
export const CONSUMIDOR_FINAL_MAX_USD = 50;

export function onlyDigits(value: unknown): string {
  return String(value ?? '').replace(/\D/g, '');
}

/** Módulo 10 check digit (Cédula and natural-person RUC). */
export function isValidCedulaEcuador(raw: string): boolean {
  const ci = onlyDigits(raw);
  if (!/^\d{10}$/.test(ci)) return false;
  const prov = Number(ci.slice(0, 2));
  if (!((prov >= 1 && prov <= 24) || prov === 30)) return false;
  const third = Number(ci[2]);
  if (third >= 6) return false;
  const coeffs = [2, 1, 2, 1, 2, 1, 2, 1, 2];
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    let prod = Number(ci[i]) * coeffs[i];
    if (prod >= 10) prod -= 9;
    sum += prod;
  }
  const check = (10 - (sum % 10)) % 10;
  return check === Number(ci[9]);
}

/** Módulo 11 check digit for RUC (public sector 3rd digit 6, private society 3rd digit 9). */
function checkMod11(digits: string, coeffs: number[], verifierIndex: number): boolean {
  let sum = 0;
  for (let i = 0; i < coeffs.length; i++) {
    sum += Number(digits[i]) * coeffs[i];
  }
  const rem = sum % 11;
  const expected = rem === 0 ? 0 : 11 - rem;
  if (expected === 10) return false;
  return expected === Number(digits[verifierIndex]);
}

export interface RucValidationResult {
  valid: boolean;
  formatValid: boolean;
  tipo: 'NATURAL' | 'PUBLICA' | 'PRIVADA' | 'CONSUMIDOR_FINAL' | 'DESCONOCIDO';
  reason?: string;
}

/** Validates an Ecuadorian 13-digit RUC (modulo 10/11 + establishment check). */
export function validateRucEcuador(raw: string): RucValidationResult {
  const ruc = onlyDigits(raw);
  if (ruc === CONSUMIDOR_FINAL_RUC) {
    return { valid: true, formatValid: true, tipo: 'CONSUMIDOR_FINAL' };
  }
  if (!/^\d{13}$/.test(ruc)) {
    return {
      valid: false,
      formatValid: false,
      tipo: 'DESCONOCIDO',
      reason: 'El RUC debe tener exactamente 13 dígitos numéricos.',
    };
  }
  const prov = Number(ruc.slice(0, 2));
  if (!((prov >= 1 && prov <= 24) || prov === 30)) {
    return {
      valid: false,
      formatValid: false,
      tipo: 'DESCONOCIDO',
      reason: 'Código de provincia inválido en el RUC.',
    };
  }
  const third = Number(ruc[2]);
  if (third <= 5) {
    const estab = ruc.slice(10, 13);
    if (estab === '000') {
      return {
        valid: false,
        formatValid: true,
        tipo: 'NATURAL',
        reason: 'El establecimiento del RUC no puede ser 000.',
      };
    }
    const ok = isValidCedulaEcuador(ruc.slice(0, 10));
    return {
      valid: ok,
      formatValid: true,
      tipo: 'NATURAL',
      reason: ok ? undefined : 'Dígito verificador de RUC de persona natural no coincide (módulo 10).',
    };
  }
  if (third === 6) {
    const estab = ruc.slice(9, 13);
    if (estab === '0000') {
      return {
        valid: false,
        formatValid: true,
        tipo: 'PUBLICA',
        reason: 'El establecimiento público no puede ser 0000.',
      };
    }
    const ok = checkMod11(ruc, [3, 2, 7, 6, 5, 4, 3, 2], 8);
    return {
      valid: ok,
      formatValid: true,
      tipo: 'PUBLICA',
      reason: ok ? undefined : 'Dígito verificador de RUC público no coincide (módulo 11).',
    };
  }
  if (third === 9) {
    const estab = ruc.slice(10, 13);
    if (estab === '000') {
      return {
        valid: false,
        formatValid: true,
        tipo: 'PRIVADA',
        reason: 'El establecimiento jurídico no puede ser 000.',
      };
    }
    const ok = checkMod11(ruc, [4, 3, 2, 7, 6, 5, 4, 3, 2], 9);
    return {
      valid: ok,
      formatValid: true,
      tipo: 'PRIVADA',
      reason: ok ? undefined : 'Dígito verificador de RUC jurídico no coincide (módulo 11).',
    };
  }
  return {
    valid: false,
    formatValid: true,
    tipo: 'DESCONOCIDO',
    reason: 'Tercer dígito de RUC no corresponde a persona natural, pública ni privada.',
  };
}

/** Módulo 11 check digit for SRI 49-digit Clave de Acceso (weights 2..7 from right to left). */
export function computeClaveAccesoMod11(cadena48: string): string {
  const digits = onlyDigits(cadena48);
  let factor = 2;
  let sum = 0;
  for (let i = digits.length - 1; i >= 0; i--) {
    sum += Number(digits[i]) * factor;
    factor = factor === 7 ? 2 : factor + 1;
  }
  const rem = 11 - (sum % 11);
  if (rem === 11) return '0';
  if (rem === 10) return '1';
  return String(rem);
}

export function generateClaveAcceso49(params: {
  fechaEmisionISO: string;
  tipoDocumento: string;
  ruc: string;
  ambiente: '1' | '2';
  estab: string;
  ptoEmi: string;
  secuencial: number | string;
  codigoNumerico?: string;
}): string {
  const iso = (params.fechaEmisionISO || '').slice(0, 10);
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const dd = m ? m[3] : String(new Date().getDate()).padStart(2, '0');
  const mm = m ? m[2] : String(new Date().getMonth() + 1).padStart(2, '0');
  const yyyy = m ? m[1] : String(new Date().getFullYear());
  const fecha8 = `${dd}${mm}${yyyy}`;
  const tipo2 = onlyDigits(params.tipoDocumento).padStart(2, '0').slice(-2);
  const ruc13 = onlyDigits(params.ruc).padStart(13, '0').slice(-13);
  const amb1 = params.ambiente === '2' ? '2' : '1';
  const estab3 = onlyDigits(params.estab).padStart(3, '0').slice(-3);
  const pto3 = onlyDigits(params.ptoEmi).padStart(3, '0').slice(-3);
  const sec9 = onlyDigits(params.secuencial).padStart(9, '0').slice(-9);
  const cod8 = (onlyDigits(params.codigoNumerico) || '12345678').padStart(8, '0').slice(-8);
  const base48 = `${fecha8}${tipo2}${ruc13}${amb1}${estab3}${pto3}${sec9}${cod8}1`;
  return `${base48}${computeClaveAccesoMod11(base48)}`;
}

export function validateClaveAcceso49(raw: string): {
  valid: boolean;
  reason?: string;
  parsed?: {
    fecha: string;
    tipoDocumento: string;
    ruc: string;
    ambiente: string;
    estab: string;
    ptoEmi: string;
    secuencial: string;
    tipoEmision: string;
  };
} {
  const key = onlyDigits(raw);
  if (!/^\d{49}$/.test(key)) {
    return { valid: false, reason: 'La clave de acceso debe tener exactamente 49 dígitos.' };
  }
  const expectedDv = computeClaveAccesoMod11(key.slice(0, 48));
  if (expectedDv !== key[48]) {
    return {
      valid: false,
      reason: `Dígito verificador inválido (esperado ${expectedDv}, recibido ${key[48]}).`,
    };
  }
  return {
    valid: true,
    parsed: {
      fecha: `${key.slice(4, 8)}-${key.slice(2, 4)}-${key.slice(0, 2)}`,
      tipoDocumento: key.slice(8, 10),
      ruc: key.slice(10, 23),
      ambiente: key.slice(23, 24),
      estab: key.slice(24, 27),
      ptoEmi: key.slice(27, 30),
      secuencial: key.slice(30, 39),
      tipoEmision: key.slice(47, 48),
    },
  };
}

export function parseSafeDateISO(raw: unknown): string | null {
  const str = String(raw ?? '').trim();
  if (!str) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 10);
  const dmy = str.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  return null;
}

export function parseSafeTimestamp(raw: unknown): Date | null {
  const str = String(raw ?? '').trim();
  if (!str) return null;
  const d = new Date(str);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function toNumericString(raw: unknown, decimals = 2, allowNegative = false): string {
  const n = Number(raw);
  if (!Number.isFinite(n)) return (0).toFixed(decimals);
  const safe = allowNegative ? n : Math.max(0, n);
  return safe.toFixed(decimals);
}

export function normalizeEstadoSri(raw: unknown, fallback: SriEstado = 'RECIBIDA'): SriEstado {
  const norm = String(raw ?? '')
    .trim()
    .toUpperCase();
  if (norm === 'AUTORIZADO' || norm === 'AUTORIZADA') return 'AUTORIZADA';
  if (norm === 'ANULADO' || norm === 'ANULADA') return 'ANULADA';
  if (norm === 'DEVUELTO' || norm === 'DEVUELTA') return 'DEVUELTA';
  if (norm === 'NO_AUTORIZADO' || norm === 'NO_AUTORIZADA') return 'NO_AUTORIZADA';
  if (norm === 'RECIBIDO' || norm === 'RECIBIDA') return 'RECIBIDA';
  return fallback;
}

export function normalizeEstadoPago(estadoSri: SriEstado, raw?: unknown): PagoEstado {
  if (estadoSri === 'ANULADA') return 'ANULADO';
  const norm = String(raw ?? '')
    .trim()
    .toUpperCase();
  if (norm === 'PAGADO' || norm === 'PARCIAL' || norm === 'ANULADO') return norm;
  return 'PENDIENTE';
}

export function normalizeSerieParts(
  estabRaw: unknown,
  ptoRaw: unknown,
  secRaw: unknown,
  numeroCompleto?: string
): { estab: string | null; ptoEmi: string | null; secuencial: string | null } {
  const m = String(numeroCompleto ?? '').match(/^(\d{1,3})-(\d{1,3})-(\d{1,9})$/);
  const estabD = onlyDigits(estabRaw || m?.[1] || '');
  const ptoD = onlyDigits(ptoRaw || m?.[2] || '');
  const secD = onlyDigits(secRaw || m?.[3] || '');
  return {
    estab: estabD ? estabD.padStart(3, '0').slice(-3) : null,
    ptoEmi: ptoD ? ptoD.padStart(3, '0').slice(-3) : null,
    secuencial: secD ? secD.padStart(9, '0').slice(-9) : null,
  };
}

export function normalizeClave49OrNull(raw: unknown): string | null {
  const d = onlyDigits(raw);
  return /^\d{49}$/.test(d) ? d : null;
}

export function normalizeSustento2OrNull(raw: unknown): string | null {
  const d = onlyDigits(raw);
  return /^\d{2}$/.test(d) ? d : null;
}

export function normalizePeriodoFiscalFromDate(isoDate: string | null): string | null {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  return `${isoDate.slice(5, 7)}/${isoDate.slice(0, 4)}`;
}

/** Strips sensitive secrets before saving snapshots to audit_log. */
export function sanitizeAuditPayload(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) return value.slice(0, 50).map(sanitizeAuditPayload);
  if (typeof value !== 'object') return value;
  const blocked = new Set([
    'password',
    'passwordhash',
    'passwordsalt',
    'p12base64',
    'p12password',
    'p12ciphertext',
    'passwordciphertext',
    'p12iv',
    'p12tag',
    'passwordiv',
    'passwordtag',
    'token',
    'tokenhash',
    'logodataurl',
  ]);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (blocked.has(k.toLowerCase())) continue;
    out[k] = sanitizeAuditPayload(v);
  }
  return out;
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

