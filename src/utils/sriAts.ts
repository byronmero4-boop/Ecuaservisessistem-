import { Comprobante, ComprobanteRecibido, IssuerConfig } from '../types/sri';
import { downloadTextFile, isoToSriDate, normalizeEcuadorId, padLeft, round2 } from './sri';

/** Tabla 4 — Tipos de comprobantes autorizados (Ficha Técnica ATS SRI) */
export const ATS_TIPO_DOC_LABELS: Record<string, string> = {
  '01': 'FACTURA',
  '02': 'NOTA O BOLETA DE VENTA',
  '03': 'LIQUIDACIÓN DE COMPRA',
  '04': 'NOTAS DE CREDITO',
  '05': 'NOTAS DE DEBITO',
  '11': 'PASAJES EXPEDIDOS POR EMPRESAS DE AVIACIÓN',
  '12': 'DOCUMENTOS EMITIDOS POR INSTITUCIONES FINANCIERAS',
  '18': 'FACTURA',
  '19': 'COMPROBANTES DE PAGO DE CUOTAS O APORTES',
  '20': 'DOCUMENTOS POR SERVICIOS ADMINISTRATIVOS ESTADO',
  '41': 'COMPROBANTE DE VENTA POR REEMBOLSO',
};

/** Tabla 3.10 — Conceptos de retención en la fuente de Impuesto a la Renta (AIR, vigente 01/07/2024) */
export const ATS_RET_IR_CONCEPTS: Record<string, string> = {
  '303': 'HONORARIOS PROFESIONALES Y DEMÁS PAGOS POR SERVICIOS RELACIONADOS CON EL TÍTULO PROFESIONAL',
  '303A': 'SERVICIOS PROFESIONALES PRESTADOS POR SOCIEDADES RESIDENTES',
  '304': 'SERVICIOS PREDOMINA EL INTELECTO NO RELACIONADOS CON EL TÍTULO PROFESIONAL',
  '304A': 'COMISIONES Y DEMÁS PAGOS POR SERVICIOS PREDOMINA INTELECTO NO RELACIONADOS CON EL TÍTULO PROFESIONAL',
  '304B': 'PAGOS A NOTARIOS Y REGISTRADORES DE LA PROPIEDAD Y MERCANTIL',
  '304C': 'PAGOS A DEPORTISTAS, ENTRENADORES, ÁRBITROS Y CUERPO TÉCNICO',
  '304D': 'PAGOS A ARTISTAS POR SUS ACTIVIDADES EJERCIDAS COMO TALES',
  '304E': 'HONORARIOS Y DEMÁS PAGOS POR SERVICIOS DE DOCENCIA',
  '307': 'SERVICIOS PREDOMINA LA MANO DE OBRA',
  '308': 'UTILIZACIÓN O APROVECHAMIENTO DE LA IMAGEN O RENOMBRE',
  '309': 'SERVICIOS PRESTADOS POR MEDIOS DE COMUNICACIÓN Y AGENCIAS DE PUBLICIDAD',
  '310': 'SERVICIO DE TRANSPORTE PRIVADO DE PASAJEROS O TRANSPORTE PÚBLICO O PRIVADO DE CARGA',
  '311': 'PAGOS A TRAVÉS DE LIQUIDACIÓN DE COMPRA (NIVEL CULTURAL O RUSTICIDAD)',
  '312': 'TRANSFERENCIA DE BIENES MUEBLES DE NATURALEZA CORPORAL',
  '312A': 'COMPRAS AL PRODUCTOR: BIENES DE ORIGEN BIOACUÁTICO, FORESTAL (ART. 27.1 LRTI)',
  '312C': 'COMPRAS AL COMERCIALIZADOR: BIENES DE ORIGEN BIOACUÁTICO, FORESTAL (ART. 27.1 LRTI)',
  '314A': 'REGALÍAS POR FRANQUICIAS (COESCCI) - PERSONAS NATURALES',
  '314B': 'CÁNONES, DERECHOS DE AUTOR, MARCAS Y PATENTES (COESCCI) - PERSONAS NATURALES',
  '314C': 'REGALÍAS POR FRANQUICIAS (COESCCI) - SOCIEDADES',
  '314D': 'CÁNONES, DERECHOS DE AUTOR, MARCAS Y PATENTES (COESCCI) - SOCIEDADES',
  '319': 'CUOTAS DE ARRENDAMIENTO MERCANTIL (INCLUSIVE OPCIÓN DE COMPRA)',
  '320': 'ARRENDAMIENTO BIENES INMUEBLES',
  '322': 'SEGUROS Y REASEGUROS (PRIMAS Y CESIONES)',
  '323': 'RENDIMIENTOS FINANCIEROS PAGADOS A NATURALES Y SOCIEDADES (NO A IFIS)',
  '332': 'OTRAS COMPRAS DE BIENES Y SERVICIOS NO SUJETAS A RETENCIÓN',
  '332B': 'COMPRA DE BIENES INMUEBLES',
  '332C': 'TRANSPORTE PÚBLICO DE PASAJEROS',
  '332D': 'TRANSPORTE INTERNACIONAL DE PASAJEROS O CARGA',
  '332G': 'PAGOS CON TARJETA DE CRÉDITO',
  '343': 'OTRAS RETENCIONES APLICABLES EL 1% (INCLUYE RIMPE - EMPRENDEDORES)',
  '343A': 'ENERGÍA ELÉCTRICA',
  '343B': 'ACTIVIDADES DE CONSTRUCCIÓN DE OBRA MATERIAL INMUEBLE',
  '3440': 'OTRAS RETENCIONES APLICABLES EL 2,75%',
  '346': 'OTRAS RETENCIONES APLICABLES A OTROS PORCENTAJES',
  '350': 'OTRAS AUTORRETENCIONES (INCISO 1 Y 2 ART. 92.1 RLRTI)',
};

/** Tabla 5 — Códigos vigentes de sustento tributario (00 caducó en feb 2015) */
export const ATS_VALID_SUSTENTOS = new Set([
  '01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12', '13', '14', '15',
]);

/** Tabla 13 — Formas de pago / cobro vigentes */
export const ATS_VALID_FORMAS_PAGO = new Set([
  '01', '15', '16', '17', '18', '19', '20', '21',
]);

/** Umbral de bancarización vigente desde 20/12/2023 (Ficha Técnica ATS p. 24: estrictamente > USD 500,00) */
export const ATS_FORMA_PAGO_THRESHOLD = 500;

export interface AtsAirRow {
  codRetAir: string;
  baseImpAir: number;
  porcentajeAir: number;
  valRetAir: number;
}

export interface AtsCompraRow {
  codSustento: string;
  tpIdProv: '01' | '02' | '03';
  idProv: string;
  razonSocial: string;
  tipoComprobante: string;
  parteRel: 'NO';
  fechaRegistro: string; // DD/MM/YYYY
  establecimiento: string;
  puntoEmision: string;
  secuencial: string;
  fechaEmision: string; // DD/MM/YYYY
  autorizacion: string;
  baseNoGraIva: number;
  baseImponible: number; // 0%
  baseImpGrav: number; // 15% / 12% / 5%
  baseImpExe: number;
  montoIce: number;
  montoIva: number;
  valRetBien10: number;
  valRetServ20: number;
  valorRetBienes: number; // 30%
  valRetServ50: number;
  valorRetServicios: number; // 70%
  valRetServ100: number;
  formaPago: string;
  air: AtsAirRow[];
  docModificado?: {
    tipo: '01';
    estab: string;
    ptoEmi: string;
    secuencial: string;
    autorizacion: string;
  };
}

export interface AtsVentaRow {
  tpIdCliente: '04' | '05' | '06' | '07' | '08';
  idCliente: string;
  razonSocial: string;
  parteRelVtas: 'NO' | null;
  tipoComprobante: '18' | '04'; // 18 = Factura electrónica/física de venta, 04 = Nota de crédito
  tipoEmision: 'E' | 'F';
  numeroComprobantes: number;
  baseNoGraIva: number;
  baseImponible: number; // 0%
  baseImpGrav: number; // 15% / 12% / 5%
  montoIva: number;
  montoIce: number;
  valorRetIva: number;
  valorRetRenta: number;
  formaPago: string;
}

export interface AtsAnuladoRow {
  tipoComprobante: '01' | '04';
  establecimiento: string;
  puntoEmision: string;
  secuencialInicio: string;
  secuencialFin: string;
  autorizacion: string;
}

export interface AtsTalonCompraGroup {
  cod: string;
  transaccion: string;
  numRegistros: number;
  bi0: number;
  biGrav: number;
  biNoObj: number;
  iva: number;
}

export interface AtsTalonIrGroup {
  cod: string;
  concepto: string;
  numRegistros: number;
  baseImponible: number;
  valorRetenido: number;
}

export interface AtsTalonIvaRow {
  operacion: 'COMPRA';
  concepto: string;
  porcentaje: 10 | 20 | 30 | 50 | 70 | 100;
  valorRetenido: number;
}

export interface AtsTalonVentaGroup {
  cod: string;
  transaccion: string;
  tipoEmision: 'E' | 'F';
  numRegistros: number;
  bi0: number;
  biGrav: number;
  biNoObj: number;
  iva: number;
  retIva: number;
  retRenta: number;
}

export interface AtsTalonResumen {
  generatedAt: string; // DD/MM/YYYY HH:mm:ss
  periodoLabel: string; // MM-YYYY
  comprasByTipo: AtsTalonCompraGroup[];
  comprasTotal: {
    numRegistros: number;
    bi0: number;
    biGrav: number;
    biNoObj: number;
    iva: number;
  };
  retencionesIr: AtsTalonIrGroup[];
  retencionesIrTotal: {
    numRegistros: number;
    baseImponible: number;
    valorRetenido: number;
  };
  retencionesIva: AtsTalonIvaRow[];
  retencionesIvaTotal: number;
  ventasByTipo: AtsTalonVentaGroup[];
  ventasFisicasTotal: number;
  ventasElectronicasTotal: number;
  anuladosTotal: number;
}

export interface AtsCheckItem {
  id: string;
  label: string;
  detail: string;
  ok: boolean;
}

export interface AtsData {
  year: number;
  month: number;
  monthStr: string;
  rucInformante: string;
  razonSocial: string;
  numEstabRuc: string;
  totalVentas: number; // Solo comprobantes físicos (tipoEmision = 'F'), exigido por AT.xsd / DIMM SRI
  totalVentasElectronicas: number; // Informativo: facturas menos NC electrónicas (tipoEmision = 'E') para cruce F104
  compras: AtsCompraRow[];
  ventas: AtsVentaRow[];
  anulados: AtsAnuladoRow[];
  talonResumen: AtsTalonResumen;
  checks: AtsCheckItem[];
  xml: string;
  warnings: string[];
}

function escapeXml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Strips accents and disallowed symbols for strict SRI DIMM ATS header compatibility */
export function sanitizeAtsText(value: string): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9\s.,-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

/** Valida RUC ecuatoriano (13 dígitos, termina en 001..999 y dígito verificador Módulo 10/11). */
export function isValidEcuadorRucBasic(rawRuc: string): boolean {
  const ruc = String(rawRuc || '').replace(/\D/g, '');
  if (!/^\d{13}$/.test(ruc)) return false;
  const prov = parseInt(ruc.slice(0, 2), 10);
  if (prov < 1 || (prov > 24 && prov !== 30)) return false;
  if (ruc.slice(10, 13) === '000') return false;
  const third = parseInt(ruc[2], 10);
  const digits = ruc.split('').map(Number);

  if (third >= 0 && third <= 5) {
    // Persona natural (Módulo 10 sobre los 10 primeros dígitos)
    const coeffs = [2, 1, 2, 1, 2, 1, 2, 1, 2];
    const sum = coeffs.reduce((acc, c, idx) => {
      const p = digits[idx] * c;
      return acc + (p >= 10 ? p - 9 : p);
    }, 0);
    const check = (10 - (sum % 10)) % 10;
    return check === digits[9];
  }
  if (third === 6) {
    // Entidad pública (Módulo 11, verificador posición 9 -> índice 8)
    const coeffs = [3, 2, 7, 6, 5, 4, 3, 2];
    const sum = coeffs.reduce((acc, c, idx) => acc + digits[idx] * c, 0);
    const rem = sum % 11;
    const check = rem === 0 ? 0 : 11 - rem;
    return check === digits[8] && ruc.slice(9, 13) !== '0000';
  }
  if (third === 9) {
    // Sociedad privada / extranjera (Módulo 11, verificador posición 10 -> índice 9)
    const coeffs = [4, 3, 2, 7, 6, 5, 4, 3, 2];
    const sum = coeffs.reduce((acc, c, idx) => acc + digits[idx] * c, 0);
    const rem = sum % 11;
    const check = rem === 0 ? 0 : 11 - rem;
    return check === digits[9];
  }
  return false;
}

function formatGenerationTimestamp(date: Date): string {
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = date.getFullYear();
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min}:${ss}`;
}

function parseSerieParts(serie: string): { estab: string; ptoEmi: string; sec: string } {
  const m = String(serie || '').match(/^(\d{3})-(\d{3})-(\d{1,9})$/);
  if (m) {
    return { estab: m[1], ptoEmi: m[2], sec: m[3].padStart(9, '0') };
  }
  const digits = String(serie || '').replace(/\D/g, '');
  if (digits.length >= 15) {
    return {
      estab: digits.slice(0, 3),
      ptoEmi: digits.slice(3, 6),
      sec: digits.slice(6, 15).padStart(9, '0'),
    };
  }
  return { estab: '001', ptoEmi: '001', sec: padLeft(digits || '1', 9) };
}

function detectTpIdProv(ruc: string): '01' | '02' | '03' {
  const clean = ruc.replace(/\D/g, '');
  if (clean.length === 13) return '01';
  if (clean.length === 10) return '02';
  return '03';
}

function buildCompraRetenciones(
  r: ComprobanteRecibido,
  baseTotal: number
): {
  valRetBien10: number;
  valRetServ20: number;
  valorRetBienes: number;
  valRetServ50: number;
  valorRetServicios: number;
  valRetServ100: number;
  air: AtsAirRow[];
} {
  let valRetBien10 = 0;
  let valRetServ20 = 0;
  let valorRetBienes = 0;
  let valRetServ50 = 0;
  let valorRetServicios = 0;
  let valRetServ100 = 0;
  const air: AtsAirRow[] = [];

  if (Array.isArray(r.detallesRetencion) && r.detallesRetencion.length > 0) {
    for (const det of r.detallesRetencion) {
      if (det.codigo === '1') {
        air.push({
          codRetAir: String(det.codigoRetencion || '332').trim(),
          baseImpAir: round2(det.baseImponible || 0),
          porcentajeAir: round2(det.porcentaje || 0),
          valRetAir: round2(det.valorRetenido || 0),
        });
      } else if (det.codigo === '2') {
        const pct = Math.round(det.porcentaje || 0);
        const val = round2(det.valorRetenido || 0);
        if (pct === 10) valRetBien10 = round2(valRetBien10 + val);
        else if (pct === 20) valRetServ20 = round2(valRetServ20 + val);
        else if (pct === 30) valorRetBienes = round2(valorRetBienes + val);
        else if (pct === 50) valRetServ50 = round2(valRetServ50 + val);
        else if (pct === 70) valorRetServicios = round2(valorRetServicios + val);
        else if (pct === 100) valRetServ100 = round2(valRetServ100 + val);
      }
    }
  }

  // Ficha Técnica ATS p. 22: si no hubo retención en la fuente de IR en una compra (no NC '04'),
  // debe reportarse bajo el concepto 332 (Otras compras de bienes y servicios no sujetas a retención).
  if (air.length === 0 && r.tipo !== '04' && baseTotal > 0) {
    air.push({
      codRetAir: '332',
      baseImpAir: round2(baseTotal),
      porcentajeAir: 0,
      valRetAir: 0,
    });
  }

  return {
    valRetBien10,
    valRetServ20,
    valorRetBienes,
    valRetServ50,
    valorRetServicios,
    valRetServ100,
    air,
  };
}

export function buildAtsData(params: {
  issuer: IssuerConfig;
  comprobantes: Comprobante[];
  recibidos: ComprobanteRecibido[];
  year: number;
  month: number;
  generatedAt?: Date;
}): AtsData {
  const monthStr = String(params.month).padStart(2, '0');
  const periodoLabel = `${monthStr}-${params.year}`;
  const lastDay = new Date(params.year, params.month, 0).getDate();
  const dateFrom = `${params.year}-${monthStr}-01`;
  const dateTo = `${params.year}-${monthStr}-${String(lastDay).padStart(2, '0')}`;
  const inMonth = (iso: string) => iso >= dateFrom && iso <= dateTo;

  const warnings: string[] = [];
  const rawRuc = params.issuer.ruc.trim();
  const rucInformante = rawRuc.replace(/\D/g, '').padStart(13, '0').slice(0, 13);
  const razonSocial = sanitizeAtsText(params.issuer.razonSocial);
  const numEstabRaw = padLeft(params.issuer.establecimiento || '001', 3);
  const numEstabRuc = numEstabRaw === '000' ? '001' : numEstabRaw;

  const rucFormatOk = /^\d{13}$/.test(rawRuc) && rawRuc.endsWith('001');
  const rucDigitOk = isValidEcuadorRucBasic(rawRuc);
  if (!/^\d{13}$/.test(rawRuc)) {
    warnings.push('El RUC del informante debe tener exactamente 13 dígitos en Configuración.');
  } else if (!rawRuc.endsWith('001')) {
    warnings.push('Según la Ficha Técnica ATS, los tres últimos dígitos del RUC informante deben ser 001.');
  } else if (!rucDigitOk) {
    warnings.push('El dígito verificador del RUC informante no coincide con el algoritmo SRI (Módulo 10/11).');
  }

  const razonSocialOk = razonSocial.length >= 5 && razonSocial.length <= 500;
  if (!razonSocialOk) {
    warnings.push('La razón social del informante debe tener entre 5 y 500 caracteres alfanuméricos.');
  }

  // --- COMPRAS (01, 02, 03, 04, 05, 11, 12, 19, 20, 41) ---
  const recCompras = params.recibidos
    .filter((r) => inMonth(r.fechaEmision))
    .filter((r) =>
      ['01', '02', '03', '04', '05', '11', '12', '19', '20', '41'].includes(r.tipo)
    );

  let shortAuthCount = 0;
  let zeroBaseCompraCount = 0;
  let invalidSustentoCount = 0;
  let invalidFormaPagoCompraCount = 0;
  let missingDocModCount = 0;

  const compras: AtsCompraRow[] = recCompras.map((r) => {
    const parts = parseSerieParts(r.numeroComprobante);
    const hasSplit = r.baseIva0 !== undefined || r.baseIvaGravada !== undefined;
    const isGrav = r.iva > 0;
    const baseImponible = hasSplit
      ? round2(r.baseIva0 || 0)
      : isGrav
        ? 0
        : round2(r.valorSinImpuestos);
    const baseImpGrav = hasSplit
      ? round2(r.baseIvaGravada || 0)
      : isGrav
        ? round2(r.valorSinImpuestos)
        : 0;
    const baseNoGraIva = 0;
    const baseTotal = round2(baseNoGraIva + baseImponible + baseImpGrav);

    if (baseTotal === 0) {
      zeroBaseCompraCount++;
    }

    const rawAuth = (r.numeroAutorizacion || r.claveAcceso || '').replace(/\D/g, '');
    const autorizacion = rawAuth.length >= 10 ? rawAuth.slice(0, 49) : '0000000000';
    if (rawAuth.length < 10) shortAuthCount++;

    const codSustento = r.sustentoTributario || (r.tipo === '02' ? '02' : '01');
    if (!ATS_VALID_SUSTENTOS.has(codSustento)) {
      invalidSustentoCount++;
    }

    const formaPago = r.formaPago || '20';
    const totalComprobante = baseTotal + round2(r.iva);
    if (
      r.tipo !== '04' &&
      totalComprobante > ATS_FORMA_PAGO_THRESHOLD &&
      !ATS_VALID_FORMAS_PAGO.has(formaPago)
    ) {
      invalidFormaPagoCompraCount++;
    }

    const modRow =
      (r.tipo === '04' || r.tipo === '05') && r.numDocModificado
        ? (() => {
            const mp = parseSerieParts(r.numDocModificado);
            return {
              tipo: '01' as const,
              estab: mp.estab,
              ptoEmi: mp.ptoEmi,
              secuencial: mp.sec,
              autorizacion,
            };
          })()
        : undefined;
    if ((r.tipo === '04' || r.tipo === '05') && !modRow) {
      missingDocModCount++;
    }

    const ret = buildCompraRetenciones(r, baseTotal);

    return {
      codSustento,
      tpIdProv: detectTpIdProv(r.rucEmisor),
      idProv: r.rucEmisor.replace(/\D/g, '') || '9999999999999',
      razonSocial: r.razonSocialEmisor,
      tipoComprobante: r.tipo,
      parteRel: 'NO',
      fechaRegistro: isoToSriDate(r.fechaEmision),
      establecimiento: parts.estab,
      puntoEmision: parts.ptoEmi,
      secuencial: parts.sec,
      fechaEmision: isoToSriDate(r.fechaEmision),
      autorizacion,
      baseNoGraIva,
      baseImponible,
      baseImpGrav,
      baseImpExe: 0,
      montoIce: 0,
      montoIva: round2(r.iva),
      valRetBien10: ret.valRetBien10,
      valRetServ20: ret.valRetServ20,
      valorRetBienes: ret.valorRetBienes,
      valRetServ50: ret.valRetServ50,
      valorRetServicios: ret.valorRetServicios,
      valRetServ100: ret.valRetServ100,
      formaPago,
      air: ret.air,
      docModificado: modRow,
    };
  });

  if (shortAuthCount > 0) {
    warnings.push(
      `${shortAuthCount} ${shortAuthCount === 1 ? 'compra/nota no tiene' : 'compras/notas no tienen'} autorización de 10–49 dígitos (importa el XML o TXT oficial del SRI para completarlas).`
    );
  }
  if (zeroBaseCompraCount > 0) {
    warnings.push(
      `${zeroBaseCompraCount} ${zeroBaseCompraCount === 1 ? 'compra tiene' : 'compras tienen'} todas las bases imponibles en $0.00 (la Ficha Técnica exige al menos una base > 0.00).`
    );
  }
  if (invalidSustentoCount > 0) {
    warnings.push(
      `${invalidSustentoCount} ${invalidSustentoCount === 1 ? 'compra usa' : 'compras usan'} un código de sustento tributario no vigente (Tabla 5: 01–15).`
    );
  }
  if (invalidFormaPagoCompraCount > 0) {
    warnings.push(
      `${invalidFormaPagoCompraCount} ${invalidFormaPagoCompraCount === 1 ? 'compra > $500 usa' : 'compras > $500 usan'} una forma de pago no vigente (Tabla 13: 01, 15–21).`
    );
  }
  if (missingDocModCount > 0) {
    warnings.push(
      `${missingDocModCount} ${missingDocModCount === 1 ? 'nota de crédito/débito recibida no indica' : 'notas de crédito/débito recibidas no indican'} el comprobante modificado (docModificado).`
    );
  }

  // --- RETENCIONES RECIBIDAS DEL MES (para sumar en ventas por cliente) ---
  const retsMonth = params.recibidos.filter((r) => inMonth(r.fechaEmision) && r.tipo === '07');
  const retByClientRuc = new Map<string, { retIva: number; retRenta: number }>();
  for (const ret of retsMonth) {
    const key = ret.rucEmisor.replace(/\D/g, '');
    const cur = retByClientRuc.get(key) || { retIva: 0, retRenta: 0 };
    cur.retIva = round2(cur.retIva + ret.valorRetencionIva);
    cur.retRenta = round2(cur.retRenta + ret.valorRetencionRenta);
    retByClientRuc.set(key, cur);
  }

  // --- VENTAS AGRUPADAS POR CLIENTE, TIPO DE COMPROBANTE Y TIPO DE EMISIÓN ---
  const activeSales = params.comprobantes
    .filter((c) => c.estado !== 'ANULADO')
    .filter((c) => inMonth(c.fechaEmision));

  const salesGrouped = new Map<string, AtsVentaRow>();
  for (const c of activeSales) {
    const atsTipo: '18' | '04' = c.tipoDocumento === '01' ? '18' : '04';
    const tipoEmision: 'E' | 'F' = 'E';
    const normalizedId = normalizeEcuadorId(c.comprador.identificacion);
    const normalizedTipo =
      normalizedId === '9999999999999'
        ? '07'
        : /^\d{13}$/.test(normalizedId)
          ? '04'
          : /^\d{10}$/.test(normalizedId)
            ? '05'
            : c.comprador.tipoIdentificacion;
    const key = `${normalizedTipo}|${normalizedId}|${atsTipo}|${tipoEmision}`;
    const existing = salesGrouped.get(key);
    const baseImpGrav = round2(
      c.totales.subtotalIva15 + c.totales.subtotalIva12 + c.totales.subtotalIva5
    );
    const baseImponible = round2(c.totales.subtotalIva0 + c.totales.subtotalExento);
    const baseNoGraIva = round2(c.totales.subtotalNoObjeto);
    const formaPago = c.pagos[0]?.formaPago || '20';

    if (existing) {
      existing.numeroComprobantes += 1;
      existing.baseNoGraIva = round2(existing.baseNoGraIva + baseNoGraIva);
      existing.baseImponible = round2(existing.baseImponible + baseImponible);
      existing.baseImpGrav = round2(existing.baseImpGrav + baseImpGrav);
      existing.montoIva = round2(existing.montoIva + c.totales.totalIva);
      existing.montoIce = round2(existing.montoIce + c.totales.totalIce);
    } else {
      salesGrouped.set(key, {
        tpIdCliente: normalizedTipo,
        idCliente: normalizedId,
        razonSocial: c.comprador.razonSocial,
        parteRelVtas: normalizedTipo === '07' ? null : 'NO',
        tipoComprobante: atsTipo,
        tipoEmision,
        numeroComprobantes: 1,
        baseNoGraIva,
        baseImponible,
        baseImpGrav,
        montoIva: round2(c.totales.totalIva),
        montoIce: round2(c.totales.totalIce),
        valorRetIva: 0,
        valorRetRenta: 0,
        formaPago,
      });
    }
  }

  let zeroBaseVentaCount = 0;
  // Attach withholdings to each client's sales invoice group (tipoComprobante === '18')
  const ventas = Array.from(salesGrouped.values()).map((v) => {
    if (v.baseNoGraIva + v.baseImponible + v.baseImpGrav === 0) {
      zeroBaseVentaCount++;
    }
    if (v.tipoComprobante === '18') {
      const cleanId = v.idCliente.replace(/\D/g, '');
      const ret = retByClientRuc.get(cleanId);
      if (ret) {
        return {
          ...v,
          valorRetIva: ret.retIva,
          valorRetRenta: ret.retRenta,
        };
      }
    }
    return v;
  });

  if (zeroBaseVentaCount > 0) {
    warnings.push(
      `${zeroBaseVentaCount} ${zeroBaseVentaCount === 1 ? 'grupo de ventas tiene' : 'grupos de ventas tienen'} todas las bases imponibles en $0.00 (la Ficha Técnica exige al menos una base > 0.00).`
    );
  }

  // Ficha Técnica ATS p. 35:
  // <totalVentas> y <ventasEstab> SOLO suman ventas con tipoEmision = 'F' (físicas/preimpresas).
  // Los comprobantes electrónicos (tipoEmision = 'E') NO se suman al talón resumen / <totalVentas>.
  const totalVentasFisicas = round2(
    ventas
      .filter((v) => v.tipoEmision === 'F')
      .reduce((s, v) => {
        const sumBase = v.baseNoGraIva + v.baseImponible + v.baseImpGrav;
        return v.tipoComprobante === '04' ? s - sumBase : s + sumBase;
      }, 0)
  );
  const totalVentasElectronicas = round2(
    ventas
      .filter((v) => v.tipoEmision === 'E')
      .reduce((s, v) => {
        const sumBase = v.baseNoGraIva + v.baseImponible + v.baseImpGrav;
        return v.tipoComprobante === '04' ? s - sumBase : s + sumBase;
      }, 0)
  );
  const totalVentas = Math.max(0, totalVentasFisicas);

  // --- ANULADOS ---
  const anulados: AtsAnuladoRow[] = params.comprobantes
    .filter((c) => c.estado === 'ANULADO')
    .filter((c) => inMonth(c.fechaEmision))
    .map((c) => ({
      tipoComprobante: c.tipoDocumento,
      establecimiento: c.estab,
      puntoEmision: c.ptoEmi,
      secuencialInicio: String(parseInt(c.secuencial, 10) || 1),
      secuencialFin: String(parseInt(c.secuencial, 10) || 1),
      autorizacion: c.numeroAutorizacion || c.claveAcceso,
    }));

  // --- BUILD TALÓN RESUMEN (Previsualización fiel al Talón Resumen oficial SRI) ---
  const comprasGroupMap = new Map<string, AtsTalonCompraGroup>();
  const irGroupMap = new Map<string, AtsTalonIrGroup>();
  let retIva10 = 0;
  let retIva20 = 0;
  let retIva30 = 0;
  let retIva50 = 0;
  let retIva70 = 0;
  let retIva100 = 0;

  for (const c of compras) {
    const cg = comprasGroupMap.get(c.tipoComprobante) || {
      cod: c.tipoComprobante,
      transaccion: ATS_TIPO_DOC_LABELS[c.tipoComprobante] || `COMPROBANTE ${c.tipoComprobante}`,
      numRegistros: 0,
      bi0: 0,
      biGrav: 0,
      biNoObj: 0,
      iva: 0,
    };
    cg.numRegistros += 1;
    cg.bi0 = round2(cg.bi0 + c.baseImponible);
    cg.biGrav = round2(cg.biGrav + c.baseImpGrav);
    cg.biNoObj = round2(cg.biNoObj + c.baseNoGraIva);
    cg.iva = round2(cg.iva + c.montoIva);
    comprasGroupMap.set(c.tipoComprobante, cg);

    for (const a of c.air) {
      const ig = irGroupMap.get(a.codRetAir) || {
        cod: a.codRetAir,
        concepto: ATS_RET_IR_CONCEPTS[a.codRetAir] || `CONCEPTO DE RETENCIÓN ${a.codRetAir}`,
        numRegistros: 0,
        baseImponible: 0,
        valorRetenido: 0,
      };
      ig.numRegistros += 1;
      ig.baseImponible = round2(ig.baseImponible + a.baseImpAir);
      ig.valorRetenido = round2(ig.valorRetenido + a.valRetAir);
      irGroupMap.set(a.codRetAir, ig);
    }

    retIva10 = round2(retIva10 + c.valRetBien10);
    retIva20 = round2(retIva20 + c.valRetServ20);
    retIva30 = round2(retIva30 + c.valorRetBienes);
    retIva50 = round2(retIva50 + c.valRetServ50);
    retIva70 = round2(retIva70 + c.valorRetServicios);
    retIva100 = round2(retIva100 + c.valRetServ100);
  }

  const comprasByTipo = Array.from(comprasGroupMap.values()).sort((a, b) =>
    a.cod.localeCompare(b.cod)
  );
  const comprasTotal = comprasByTipo.reduce(
    (acc, row) => {
      const sign = row.cod === '04' ? -1 : 1;
      return {
        numRegistros: acc.numRegistros + row.numRegistros,
        bi0: round2(acc.bi0 + sign * row.bi0),
        biGrav: round2(acc.biGrav + sign * row.biGrav),
        biNoObj: round2(acc.biNoObj + sign * row.biNoObj),
        iva: round2(acc.iva + sign * row.iva),
      };
    },
    { numRegistros: 0, bi0: 0, biGrav: 0, biNoObj: 0, iva: 0 }
  );

  const retencionesIr = Array.from(irGroupMap.values()).sort((a, b) =>
    a.cod.localeCompare(b.cod)
  );
  const retencionesIrTotal = retencionesIr.reduce(
    (acc, row) => ({
      numRegistros: acc.numRegistros + row.numRegistros,
      baseImponible: round2(acc.baseImponible + row.baseImponible),
      valorRetenido: round2(acc.valorRetenido + row.valorRetenido),
    }),
    { numRegistros: 0, baseImponible: 0, valorRetenido: 0 }
  );

  const retencionesIva: AtsTalonIvaRow[] = [
    { operacion: 'COMPRA', concepto: 'Retencion IVA 10%', porcentaje: 10, valorRetenido: retIva10 },
    { operacion: 'COMPRA', concepto: 'Retencion IVA 20%', porcentaje: 20, valorRetenido: retIva20 },
    { operacion: 'COMPRA', concepto: 'Retencion IVA 30%', porcentaje: 30, valorRetenido: retIva30 },
    { operacion: 'COMPRA', concepto: 'Retencion IVA 50%', porcentaje: 50, valorRetenido: retIva50 },
    { operacion: 'COMPRA', concepto: 'Retencion IVA 70%', porcentaje: 70, valorRetenido: retIva70 },
    { operacion: 'COMPRA', concepto: 'Retencion IVA 100%', porcentaje: 100, valorRetenido: retIva100 },
  ];
  const retencionesIvaTotal = round2(
    retencionesIva.reduce((s, row) => s + row.valorRetenido, 0)
  );

  const ventasGroupMap = new Map<string, AtsTalonVentaGroup>();
  for (const v of ventas) {
    const key = `${v.tipoComprobante}|${v.tipoEmision}`;
    const vg = ventasGroupMap.get(key) || {
      cod: v.tipoComprobante,
      transaccion: ATS_TIPO_DOC_LABELS[v.tipoComprobante] || `COMPROBANTE ${v.tipoComprobante}`,
      tipoEmision: v.tipoEmision,
      numRegistros: 0,
      bi0: 0,
      biGrav: 0,
      biNoObj: 0,
      iva: 0,
      retIva: 0,
      retRenta: 0,
    };
    vg.numRegistros += v.numeroComprobantes;
    vg.bi0 = round2(vg.bi0 + v.baseImponible);
    vg.biGrav = round2(vg.biGrav + v.baseImpGrav);
    vg.biNoObj = round2(vg.biNoObj + v.baseNoGraIva);
    vg.iva = round2(vg.iva + v.montoIva);
    vg.retIva = round2(vg.retIva + v.valorRetIva);
    vg.retRenta = round2(vg.retRenta + v.valorRetRenta);
    ventasGroupMap.set(key, vg);
  }
  const ventasByTipo = Array.from(ventasGroupMap.values()).sort((a, b) =>
    `${b.cod}-${a.tipoEmision}`.localeCompare(`${a.cod}-${b.tipoEmision}`)
  );

  const talonResumen: AtsTalonResumen = {
    generatedAt: formatGenerationTimestamp(params.generatedAt || new Date()),
    periodoLabel,
    comprasByTipo,
    comprasTotal,
    retencionesIr,
    retencionesIrTotal,
    retencionesIva,
    retencionesIvaTotal,
    ventasByTipo,
    ventasFisicasTotal: totalVentas,
    ventasElectronicasTotal: Math.max(0, totalVentasElectronicas),
    anuladosTotal: anulados.length,
  };

  // --- CHECKLIST DE VALIDACIÓN (Ficha Técnica ATS) ---
  const checks: AtsCheckItem[] = [
    {
      id: 'ruc',
      label: `RUC informante: ${rucInformante}`,
      detail:
        rucFormatOk && rucDigitOk
          ? '13 dígitos, termina en 001 y cumple dígito verificador SRI.'
          : 'Revisa el RUC en Configuración (debe tener 13 dígitos, terminar en 001 y ser válido).',
      ok: rucFormatOk && rucDigitOk,
    },
    {
      id: 'razonSocial',
      label: 'Razón social normalizada (sin tildes ni símbolos)',
      detail: razonSocial || 'Sin razón social configurada',
      ok: razonSocialOk,
    },
    {
      id: 'autorizaciones',
      label: 'Autorizaciones de compras (10–49 dígitos)',
      detail:
        shortAuthCount === 0
          ? 'Todas las compras cuentan con número de autorización válido.'
          : `${shortAuthCount} registro(s) sin clave/autorización completa; revisa Cruce SRI.`,
      ok: shortAuthCount === 0,
    },
    {
      id: 'bases',
      label: 'Regla de bases imponibles (> $0.00)',
      detail:
        zeroBaseCompraCount + zeroBaseVentaCount === 0
          ? 'Todos los registros tienen al menos una base imponible mayor a 0.00.'
          : `${zeroBaseCompraCount} compra(s) y ${zeroBaseVentaCount} grupo(s) de venta con todas las bases en $0.00.`,
      ok: zeroBaseCompraCount + zeroBaseVentaCount === 0,
    },
    {
      id: 'bancarizacion',
      label: 'Formas de pago (> $500,00) y concepto IR 332',
      detail:
        invalidFormaPagoCompraCount === 0 && invalidSustentoCount === 0
          ? 'Umbral vigente (> $500,00), sustento Tabla 5 válido y código 332 asignado a compras sin retención.'
          : `${invalidFormaPagoCompraCount} forma(s) de pago o ${invalidSustentoCount} sustento(s) por corregir.`,
      ok: invalidFormaPagoCompraCount === 0 && invalidSustentoCount === 0,
    },
    {
      id: 'docMod',
      label: 'Notas de crédito / débito recibidas (docModificado)',
      detail:
        missingDocModCount === 0
          ? 'Todas las NC/ND recibidas referencian el comprobante modificado (o no existen en el período).'
          : `${missingDocModCount} NC/ND sin número de comprobante modificado.`,
      ok: missingDocModCount === 0,
    },
  ];

  // --- BUILD OFFICIAL SRI ATS XML (orden estricto AT.xsd) ---
  const comprasXml = compras
    .map((c) => {
      const lines = [
        '    <detalleCompras>',
        `      <codSustento>${c.codSustento}</codSustento>`,
        `      <tpIdProv>${c.tpIdProv}</tpIdProv>`,
        `      <idProv>${escapeXml(c.idProv)}</idProv>`,
        `      <tipoComprobante>${c.tipoComprobante}</tipoComprobante>`,
        `      <parteRel>${c.parteRel}</parteRel>`,
        `      <fechaRegistro>${c.fechaRegistro}</fechaRegistro>`,
        `      <establecimiento>${c.establecimiento}</establecimiento>`,
        `      <puntoEmision>${c.puntoEmision}</puntoEmision>`,
        `      <secuencial>${c.secuencial}</secuencial>`,
        `      <fechaEmision>${c.fechaEmision}</fechaEmision>`,
        `      <autorizacion>${escapeXml(c.autorizacion)}</autorizacion>`,
        `      <baseNoGraIva>${c.baseNoGraIva.toFixed(2)}</baseNoGraIva>`,
        `      <baseImponible>${c.baseImponible.toFixed(2)}</baseImponible>`,
        `      <baseImpGrav>${c.baseImpGrav.toFixed(2)}</baseImpGrav>`,
        `      <baseImpExe>${c.baseImpExe.toFixed(2)}</baseImpExe>`,
        `      <montoIce>${c.montoIce.toFixed(2)}</montoIce>`,
        `      <montoIva>${c.montoIva.toFixed(2)}</montoIva>`,
        `      <valRetBien10>${c.valRetBien10.toFixed(2)}</valRetBien10>`,
        `      <valRetServ20>${c.valRetServ20.toFixed(2)}</valRetServ20>`,
        `      <valorRetBienes>${c.valorRetBienes.toFixed(2)}</valorRetBienes>`,
        `      <valRetServ50>${c.valRetServ50.toFixed(2)}</valRetServ50>`,
        `      <valorRetServicios>${c.valorRetServicios.toFixed(2)}</valorRetServicios>`,
        `      <valRetServ100>${c.valRetServ100.toFixed(2)}</valRetServ100>`,
        '      <totbasesImpReemb>0.00</totbasesImpReemb>',
        '      <pagoExterior>',
        '        <pagoLocExt>01</pagoLocExt>',
        '        <paisEfecPago>NA</paisEfecPago>',
        '        <aplicConvDobTrib>NA</aplicConvDobTrib>',
        '        <pagExtSujRetNorLeg>NA</pagExtSujRetNorLeg>',
        '      </pagoExterior>',
      ];

      // Ficha Técnica p. 24: desde 20/12/2023 se genera cuando bases + impuestos es estrictamente > USD 500,00.
      const totalParaBancarizacion = round2(
        c.baseNoGraIva + c.baseImponible + c.baseImpGrav + c.baseImpExe + c.montoIce + c.montoIva
      );
      if (c.tipoComprobante !== '04' && totalParaBancarizacion > ATS_FORMA_PAGO_THRESHOLD) {
        lines.push(
          '      <formasDePago>',
          `        <formaPago>${c.formaPago}</formaPago>`,
          '      </formasDePago>'
        );
      }

      // Ficha Técnica p. 22: <air> después de <formasDePago> y antes de <docModificado> (orden AT.xsd)
      if (c.air.length > 0) {
        lines.push('      <air>');
        for (const a of c.air) {
          lines.push(
            '        <detalleAir>',
            `          <codRetAir>${escapeXml(a.codRetAir)}</codRetAir>`,
            `          <baseImpAir>${a.baseImpAir.toFixed(2)}</baseImpAir>`,
            `          <porcentajeAir>${a.porcentajeAir.toFixed(2)}</porcentajeAir>`,
            `          <valRetAir>${a.valRetAir.toFixed(2)}</valRetAir>`,
            '        </detalleAir>'
          );
        }
        lines.push('      </air>');
      }

      if (c.docModificado) {
        lines.push(
          `      <docModificado>${c.docModificado.tipo}</docModificado>`,
          `      <estabModificado>${c.docModificado.estab}</estabModificado>`,
          `      <ptoEmiModificado>${c.docModificado.ptoEmi}</ptoEmiModificado>`,
          `      <secModificado>${c.docModificado.secuencial}</secModificado>`,
          `      <autModificado>${escapeXml(c.docModificado.autorizacion)}</autModificado>`
        );
      }
      lines.push('    </detalleCompras>');
      return lines.join('\n');
    })
    .join('\n');

  const ventasXml = ventas
    .map((v) => {
      const lines = [
        '    <detalleVentas>',
        `      <tpIdCliente>${v.tpIdCliente}</tpIdCliente>`,
        `      <idCliente>${escapeXml(v.idCliente)}</idCliente>`,
      ];
      if (v.parteRelVtas) {
        lines.push(`      <parteRelVtas>${v.parteRelVtas}</parteRelVtas>`);
      }
      lines.push(
        `      <tipoComprobante>${v.tipoComprobante}</tipoComprobante>`,
        `      <tipoEmision>${v.tipoEmision}</tipoEmision>`,
        `      <numeroComprobantes>${v.numeroComprobantes}</numeroComprobantes>`,
        `      <baseNoGraIva>${v.baseNoGraIva.toFixed(2)}</baseNoGraIva>`,
        `      <baseImponible>${v.baseImponible.toFixed(2)}</baseImponible>`,
        `      <baseImpGrav>${v.baseImpGrav.toFixed(2)}</baseImpGrav>`,
        `      <montoIva>${v.montoIva.toFixed(2)}</montoIva>`,
        `      <montoIce>${v.montoIce.toFixed(2)}</montoIce>`,
        `      <valorRetIva>${v.valorRetIva.toFixed(2)}</valorRetIva>`,
        `      <valorRetRenta>${v.valorRetRenta.toFixed(2)}</valorRetRenta>`
      );
      if (v.tipoComprobante === '18') {
        lines.push(
          '      <formasDePago>',
          `        <formaPago>${v.formaPago}</formaPago>`,
          '      </formasDePago>'
        );
      }
      lines.push('    </detalleVentas>');
      return lines.join('\n');
    })
    .join('\n');

  const anuladosXml = anulados
    .map((a) =>
      [
        '    <detalleAnulados>',
        `      <tipoComprobante>${a.tipoComprobante}</tipoComprobante>`,
        `      <establecimiento>${a.establecimiento}</establecimiento>`,
        `      <puntoEmision>${a.puntoEmision}</puntoEmision>`,
        `      <secuencialInicio>${a.secuencialInicio}</secuencialInicio>`,
        `      <secuencialFin>${a.secuencialFin}</secuencialFin>`,
        `      <autorizacion>${escapeXml(a.autorizacion)}</autorizacion>`,
        '    </detalleAnulados>',
      ].join('\n')
    )
    .join('\n');

  const xmlParts: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<iva>',
    '  <TipoIDInformante>R</TipoIDInformante>',
    `  <IdInformante>${rucInformante}</IdInformante>`,
    `  <razonSocial>${escapeXml(razonSocial)}</razonSocial>`,
    `  <Anio>${params.year}</Anio>`,
    `  <Mes>${monthStr}</Mes>`,
    `  <numEstabRuc>${numEstabRuc}</numEstabRuc>`,
    `  <totalVentas>${totalVentas.toFixed(2)}</totalVentas>`,
    '  <codigoOperativo>IVA</codigoOperativo>',
    // AT.xsd: omitir <compras> y <ventas> si no hay filas (evita nodos vacíos <compras/> o <ventas/> inválidos)
    ...(compras.length > 0 ? [`  <compras>\n${comprasXml}\n  </compras>`] : []),
    ...(ventas.length > 0 ? [`  <ventas>\n${ventasXml}\n  </ventas>`] : []),
    '  <ventasEstablecimiento>',
    '    <ventaEst>',
    `      <codEstab>${numEstabRuc}</codEstab>`,
    `      <ventasEstab>${totalVentas.toFixed(2)}</ventasEstab>`,
    '      <ivaComp>0.00</ivaComp>',
    '    </ventaEst>',
    '  </ventasEstablecimiento>',
    ...(anulados.length > 0 ? [`  <anulados>\n${anuladosXml}\n  </anulados>`] : []),
    '</iva>',
  ];

  return {
    year: params.year,
    month: params.month,
    monthStr,
    rucInformante,
    razonSocial,
    numEstabRuc,
    totalVentas,
    totalVentasElectronicas: Math.max(0, totalVentasElectronicas),
    compras,
    ventas,
    anulados,
    talonResumen,
    checks,
    xml: xmlParts.join('\n'),
    warnings,
  };
}

export function exportAtsSummaryCsv(ats: AtsData): void {
  const lines: string[] = [
    'Sección,Tipo Doc,ID / RUC,Razón Social,Nro Comprobante / Cant,Base 0%,Base Gravada,IVA,Ret. IVA,Ret. Renta,Cod. AIR',
  ];
  for (const c of ats.compras) {
    const retIva = round2(
      c.valRetBien10 +
        c.valRetServ20 +
        c.valorRetBienes +
        c.valRetServ50 +
        c.valorRetServicios +
        c.valRetServ100
    );
    const retIr = round2(c.air.reduce((s, a) => s + a.valRetAir, 0));
    const airCodes = c.air.map((a) => a.codRetAir).join('/');
    lines.push(
      `COMPRA,${c.tipoComprobante},'${c.idProv},"${c.razonSocial.replace(/"/g, '""')}",${c.establecimiento}-${c.puntoEmision}-${c.secuencial},${c.baseImponible.toFixed(2)},${c.baseImpGrav.toFixed(2)},${c.montoIva.toFixed(2)},${retIva.toFixed(2)},${retIr.toFixed(2)},${airCodes}`
    );
  }
  for (const v of ats.ventas) {
    lines.push(
      `VENTA (${v.tipoEmision}),${v.tipoComprobante},'${v.idCliente},"${v.razonSocial.replace(/"/g, '""')}",${v.numeroComprobantes},${v.baseImponible.toFixed(2)},${v.baseImpGrav.toFixed(2)},${v.montoIva.toFixed(2)},${v.valorRetIva.toFixed(2)},${v.valorRetRenta.toFixed(2)},`
    );
  }
  downloadTextFile(
    `ATS_Resumen_${ats.monthStr}${ats.year}.csv`,
    '\uFEFF' + lines.join('\r\n'),
    'text/csv;charset=utf-8'
  );
}
