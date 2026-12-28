import * as XLSX from 'xlsx';
import {
  Client,
  CodigoPorcentajeIVA,
  Comprobante,
  DocumentItem,
  EstadoComprobante,
  FormaPagoCodigoSRI,
  IssuerConfig,
  TipoDocumentoSRI,
  TipoIdentificacionSRI,
} from '../types/sri';
import {
  calculateTotals,
  detectTipoIdentificacion,
  downloadTextFile,
  generarClaveAcceso,
  getFormaPagoLabel,
  normalizeComprobanteRecord,
  normalizeEcuadorId,
  padLeft,
  round2,
} from './sri';

function normalizeHeader(value: string): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function parseNumber(raw: unknown): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  let str = String(raw ?? '').trim().replace(/[$\s]/g, '');
  if (!str) return 0;
  if (str.includes(',') && str.includes('.')) {
    if (str.lastIndexOf(',') > str.lastIndexOf('.')) {
      str = str.replace(/\./g, '').replace(',', '.');
    } else {
      str = str.replace(/,/g, '');
    }
  } else if (str.includes(',')) {
    const parts = str.split(',');
    if (parts[parts.length - 1].length <= 2) {
      str = str.replace(',', '.');
    } else {
      str = str.replace(/,/g, '');
    }
  }
  const n = parseFloat(str);
  return Number.isFinite(n) ? n : 0;
}

function parseFechaISO(raw: unknown): string {
  if (!raw) return new Date().toISOString().slice(0, 10);
  if (typeof raw === 'number' && raw > 25000 && raw < 80000) {
    const date = XLSX.SSF.parse_date_code(raw);
    if (date) {
      return `${date.y}-${String(date.m).padStart(2, '0')}-${String(date.d).padStart(2, '0')}`;
    }
  }
  const str = String(raw).trim();
  const dmy = str.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  const ymd = str.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
  if (ymd) {
    return `${ymd[1]}-${ymd[2].padStart(2, '0')}-${ymd[3].padStart(2, '0')}`;
  }
  return new Date().toISOString().slice(0, 10);
}

function parseSerie(raw: string): { estab: string; ptoEmi: string; sec: string; full: string } {
  const clean = String(raw ?? '').trim();
  const m = clean.match(/^(\d{1,3})-(\d{1,3})-(\d{1,9})$/);
  if (m) {
    const estab = padLeft(m[1], 3);
    const ptoEmi = padLeft(m[2], 3);
    const sec = padLeft(m[3], 9);
    return { estab, ptoEmi, sec, full: `${estab}-${ptoEmi}-${sec}` };
  }
  const digits = clean.replace(/\D/g, '');
  if (digits.length >= 15) {
    const estab = digits.slice(0, 3);
    const ptoEmi = digits.slice(3, 6);
    const sec = digits.slice(6, 15).padStart(9, '0');
    return { estab, ptoEmi, sec, full: `${estab}-${ptoEmi}-${sec}` };
  }
  const sec = padLeft(digits || '1', 9);
  return { estab: '001', ptoEmi: '001', sec, full: `001-001-${sec}` };
}

function detectTipoDoc(raw: string): TipoDocumentoSRI {
  const norm = normalizeHeader(raw);
  if (
    raw.trim() === '04' ||
    norm.includes('NOTA_DE_CREDITO') ||
    norm.includes('NOTA_CREDITO') ||
    norm === 'NC'
  ) {
    return '04';
  }
  return '01';
}

function detectFormaPago(raw: string): FormaPagoCodigoSRI {
  const norm = normalizeHeader(raw);
  if (raw.trim() === '01' || norm.includes('EFECTIVO') || norm.includes('SIN_UTIL')) return '01';
  if (raw.trim() === '16' || norm.includes('DEBITO')) return '16';
  if (raw.trim() === '19' || norm.includes('CREDITO')) return '19';
  if (raw.trim() === '15' || norm.includes('COMPENSACION')) return '15';
  if (raw.trim() === '17' || norm.includes('DINERO_ELECTRONICO')) return '17';
  if (raw.trim() === '18' || norm.includes('PREPAGO')) return '18';
  if (raw.trim() === '21' || norm.includes('ENDOSO')) return '21';
  return '20';
}

function detectEstado(raw: string): EstadoComprobante {
  const norm = normalizeHeader(raw);
  if (norm.includes('ANULAD')) return 'ANULADO';
  if (norm.includes('REGISTRAD') || norm.includes('BORRADOR')) return 'REGISTRADO';
  return 'AUTORIZADO';
}

function pickField(
  row: Record<string, unknown>,
  aliases: string[],
  excludeSubstrings: string[] = []
): unknown {
  const isAllowed = (k: string) => !excludeSubstrings.some((ex) => k.includes(ex));
  for (const alias of aliases) {
    if (
      alias in row &&
      isAllowed(alias) &&
      row[alias] !== undefined &&
      row[alias] !== null &&
      String(row[alias]).trim() !== ''
    ) {
      return row[alias];
    }
  }
  const keys = Object.keys(row).filter(isAllowed);
  for (const alias of aliases) {
    const matchKey = keys.find((k) => k.includes(alias));
    if (matchKey && row[matchKey] !== undefined && String(row[matchKey]).trim() !== '') {
      return row[matchKey];
    }
  }
  return '';
}

function normalizeClientIdFromExcel(raw: unknown): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '9999999999999';
  return normalizeEcuadorId(trimmed);
}

function extractAuthDigits(raw: unknown): { digits: string; scientificNotation: boolean } {
  const str = String(raw ?? '').trim();
  if (!str) return { digits: '', scientificNotation: false };
  if (/e\+/i.test(str)) {
    return { digits: '', scientificNotation: true };
  }
  return { digits: str.replace(/\D/g, ''), scientificNotation: false };
}

function splitDelimitedLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function mapIvaCodigo(raw: string): CodigoPorcentajeIVA {
  if (raw === '0' || raw === '2' || raw === '4' || raw === '5' || raw === '6' || raw === '7') {
    return raw;
  }
  return '4';
}

function makeSummaryItem(
  codigo: string,
  descripcion: string,
  base: number,
  ivaCodigo: CodigoPorcentajeIVA
): DocumentItem {
  return {
    id: `imp-item-${codigo}-${Math.random().toString(36).slice(2, 7)}`,
    codigoPrincipal: codigo,
    codigoAuxiliar: '',
    descripcion,
    unidad: 'UN',
    cantidad: 1,
    precioUnitario: round2(base),
    descuentoPorcentaje: 0,
    descuentoValor: 0,
    ivaCodigo,
    iceValor: 0,
  };
}

function inferTaxBreakdownItems(params: {
  sub15: number;
  sub12: number;
  sub5: number;
  sub0: number;
  subNoObj: number;
  subExento: number;
  valorSinImpuestos: number;
  iva: number;
  descripcionBase: string;
}): DocumentItem[] {
  const items: DocumentItem[] = [];
  const hasExplicit =
    params.sub15 > 0 ||
    params.sub12 > 0 ||
    params.sub5 > 0 ||
    params.sub0 > 0 ||
    params.subNoObj > 0 ||
    params.subExento > 0;

  if (hasExplicit) {
    if (params.sub15 > 0) items.push(makeSummaryItem('MIG-15', `${params.descripcionBase} (IVA 15%)`, params.sub15, '4'));
    if (params.sub12 > 0) items.push(makeSummaryItem('MIG-12', `${params.descripcionBase} (IVA 12%)`, params.sub12, '2'));
    if (params.sub5 > 0) items.push(makeSummaryItem('MIG-05', `${params.descripcionBase} (IVA 5%)`, params.sub5, '5'));
    if (params.sub0 > 0) items.push(makeSummaryItem('MIG-00', `${params.descripcionBase} (IVA 0%)`, params.sub0, '0'));
    if (params.subNoObj > 0) items.push(makeSummaryItem('MIG-NO', `${params.descripcionBase} (No objeto)`, params.subNoObj, '6'));
    if (params.subExento > 0) items.push(makeSummaryItem('MIG-EX', `${params.descripcionBase} (Exento)`, params.subExento, '7'));
    return items;
  }

  // Infer from subtotal & IVA when file only has VALOR_SIN_IMPUESTOS + IVA
  if (params.iva <= 0) {
    const base = Math.max(0, round2(params.valorSinImpuestos));
    return [makeSummaryItem('MIG-00', `${params.descripcionBase} (IVA 0%)`, base, '0')];
  }

  // Choose closest rate (15%, 12%, or 5%) when subtotal & IVA are given
  const base = Math.max(0, round2(params.valorSinImpuestos));
  if (base > 0) {
    const effRate = (params.iva / base) * 100;
    if (Math.abs(effRate - 15) <= 1.2) {
      return [makeSummaryItem('MIG-15', `${params.descripcionBase} (IVA 15%)`, base, '4')];
    }
    if (Math.abs(effRate - 12) <= 1.2) {
      return [makeSummaryItem('MIG-12', `${params.descripcionBase} (IVA 12%)`, base, '2')];
    }
    if (Math.abs(effRate - 5) <= 0.8) {
      return [makeSummaryItem('MIG-05', `${params.descripcionBase} (IVA 5%)`, base, '5')];
    }
    // Mixed 15% + 0% sale inferred algebraically: base15 = iva / 0.15
    const inferredBase15 = round2(params.iva / 0.15);
    if (inferredBase15 <= base + 0.05) {
      const clamped15 = Math.min(base, inferredBase15);
      const rest0 = round2(Math.max(0, base - clamped15));
      items.push(makeSummaryItem('MIG-15', `${params.descripcionBase} (IVA 15%)`, clamped15, '4'));
      if (rest0 > 0) {
        items.push(makeSummaryItem('MIG-00', `${params.descripcionBase} (IVA 0%)`, rest0, '0'));
      }
      return items;
    }
  }

  return [makeSummaryItem('MIG-15', params.descripcionBase, base || round2(params.iva / 0.15), '4')];
}

function buildIssuerSnapshot(issuer: IssuerConfig): Comprobante['emisor'] {
  return {
    razonSocial: issuer.razonSocial,
    nombreComercial: issuer.nombreComercial,
    ruc: issuer.ruc,
    dirMatriz: issuer.dirMatriz,
    dirEstablecimiento: issuer.dirEstablecimiento,
    obligadoContabilidad: issuer.obligadoContabilidad,
    contribuyenteEspecial: issuer.contribuyenteEspecial,
    agenteRetencion: issuer.agenteRetencion,
    contribuyenteRimpe: issuer.contribuyenteRimpe,
    sitioWeb: issuer.sitioWeb,
    logoDataUrl: issuer.logoDataUrl,
  };
}

function rowsToComprobantes(
  rows: Record<string, unknown>[],
  issuer: IssuerConfig
): { docs: Comprobante[]; missingAuthCount: number; sciNotationCount: number } {
  const results: Comprobante[] = [];
  const issuerSnap = buildIssuerSnapshot(issuer);
  let missingAuthCount = 0;
  let sciNotationCount = 0;

  for (let i = 0; i < rows.length; i++) {
    const normRow: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rows[i])) {
      normRow[normalizeHeader(k)] = v;
    }

    const rawTipo = String(
      pickField(normRow, ['TIPO_COMPROBANTE', 'COMPROBANTE', 'TIPO_DOC', 'COD_DOC', 'TIPO']) || ''
    );
    const serieRaw = String(
      pickField(normRow, [
        'SERIE_COMPROBANTE',
        'NUMERO_COMPROBANTE',
        'NUMERO_FACTURA',
        'NRO_FACTURA',
        'NO_FACTURA',
        'FACTURA',
        'NUMERO',
        'SECUENCIAL',
      ]) || ''
    ).trim();
    const rawAuthValue = pickField(normRow, [
      'NUMERO_AUTORIZACION_SRI',
      'AUTORIZACION_SRI',
      'AUT_SRI',
      'NRO_AUTORIZACION',
      'NO_AUTORIZACION',
      'NUMERO_AUTORIZACION',
      'CLAVE_ACCESO',
      'CLAVE_DE_ACCESO',
      'AUTORIZACION',
    ]);
    const { digits: rawClave, scientificNotation } = extractAuthDigits(rawAuthValue);
    if (scientificNotation) sciNotationCount++;

    const rawClientId = pickField(
      normRow,
      [
        'IDENTIFICACION_RECEPTOR',
        'IDENTIFICACION_COMPRADOR',
        'RUC_CLIENTE',
        'CEDULA_CLIENTE',
        'IDENTIFICACION_CLIENTE',
        'IDENTIFICACION',
        'RUC_CI',
        'RUC_CEDULA',
        'RUC',
      ],
      ['EMISOR', 'PROVEEDOR']
    );
    const clientId = normalizeClientIdFromExcel(rawClientId);

    const clientName = String(
      pickField(
        normRow,
        [
          'RAZON_SOCIAL_RECEPTOR',
          'RAZON_SOCIAL_COMPRADOR',
          'NOMBRE_CLIENTE',
          'CLIENTE',
          'COMPRADOR',
          'RAZON_SOCIAL',
        ],
        ['EMISOR', 'PROVEEDOR']
      ) || 'CONSUMIDOR FINAL'
    )
      .trim()
      .toUpperCase();

    if (
      !serieRaw &&
      !rawClave &&
      !pickField(normRow, [
        'IMPORTE_TOTAL',
        'TOTAL',
        'VALOR_SIN_IMPUESTOS',
        'SUBTOTAL',
        'SUBTOTAL_15',
        'SUBTOTAL_0',
      ])
    ) {
      continue;
    }

    let tipoDocumento = detectTipoDoc(rawTipo);
    if (!rawTipo && rawClave.length === 49) {
      if (rawClave.slice(8, 10) === '04') tipoDocumento = '04';
    }

    const parsedSerie = serieRaw
      ? parseSerie(serieRaw)
      : rawClave.length === 49
      ? {
          estab: rawClave.slice(24, 27),
          ptoEmi: rawClave.slice(27, 30),
          sec: rawClave.slice(30, 39),
          full: `${rawClave.slice(24, 27)}-${rawClave.slice(27, 30)}-${rawClave.slice(30, 39)}`,
        }
      : {
          estab: issuer.establecimiento || '001',
          ptoEmi: issuer.puntoEmision || '001',
          sec: padLeft(i + 1, 9),
          full: `${issuer.establecimiento || '001'}-${issuer.puntoEmision || '001'}-${padLeft(i + 1, 9)}`,
        };

    const fechaEmision = parseFechaISO(
      pickField(normRow, ['FECHA_EMISION', 'FECHA_DE_EMISION', 'FECHA'], ['AUTORIZACION', 'AUT'])
    );
    const fechaAutRaw = String(
      pickField(normRow, ['FECHA_AUTORIZACION', 'FECHA_DE_AUTORIZACION', 'FECHA_AUT']) || ''
    ).trim();

    const sub15 = round2(
      parseNumber(
        pickField(normRow, ['SUBTOTAL_15', 'SUBTOTAL_IVA_15', 'BASE_15', 'BASE_GRAVADA_15', 'BASE_GRAVADA'])
      )
    );
    const sub12 = round2(parseNumber(pickField(normRow, ['SUBTOTAL_12', 'SUBTOTAL_IVA_12', 'BASE_12'])));
    const sub5 = round2(parseNumber(pickField(normRow, ['SUBTOTAL_5', 'SUBTOTAL_IVA_5', 'BASE_5'])));
    const sub0 = round2(
      parseNumber(pickField(normRow, ['SUBTOTAL_0', 'SUBTOTAL_IVA_0', 'BASE_0', 'BASE_TARIFA_0']))
    );
    const subNoObj = round2(
      parseNumber(pickField(normRow, ['NO_OBJETO', 'SUBTOTAL_NO_OBJETO', 'BASE_NO_OBJETO']))
    );
    const subExento = round2(
      parseNumber(pickField(normRow, ['EXENTO', 'SUBTOTAL_EXENTO', 'BASE_EXENTA']))
    );

    let valorSinImpuestos = round2(
      parseNumber(
        pickField(normRow, [
          'VALOR_SIN_IMPUESTOS',
          'SUBTOTAL_SIN_IMPUESTOS',
          'SUBTOTAL',
          'BASE_IMPONIBLE',
          'VALOR_SIN_IMP',
        ])
      )
    );
    const iva = round2(parseNumber(pickField(normRow, ['IVA', 'VALOR_IVA', 'TOTAL_IVA'])));
    const totalRaw = round2(
      parseNumber(pickField(normRow, ['IMPORTE_TOTAL', 'TOTAL', 'VALOR_TOTAL', 'MONTO_TOTAL']))
    );

    if (valorSinImpuestos === 0 && totalRaw > 0) {
      valorSinImpuestos = round2(Math.max(0, totalRaw - iva));
    }

    const descripcionBase =
      String(pickField(normRow, ['DESCRIPCION', 'DETALLE', 'CONCEPTO']) || '').trim() ||
      (tipoDocumento === '04' ? 'Nota de crédito importada' : 'Venta importada');

    const items = inferTaxBreakdownItems({
      sub15,
      sub12,
      sub5,
      sub0,
      subNoObj,
      subExento,
      valorSinImpuestos,
      iva,
      descripcionBase,
    });

    const totales = calculateTotals(items, 0);

    const formaPago = detectFormaPago(
      String(pickField(normRow, ['FORMA_PAGO', 'FORMA_DE_PAGO', 'PAGO']) || '')
    );
    const estado = detectEstado(String(pickField(normRow, ['ESTADO', 'STATUS']) || 'AUTORIZADO'));

    const hasValidAuth = rawClave.length >= 10 && rawClave.length <= 49;
    if (!hasValidAuth) missingAuthCount++;

    const claveAcceso =
      rawClave.length === 49
        ? rawClave
        : generarClaveAcceso({
            fechaEmisionISO: fechaEmision,
            codDoc: tipoDocumento,
            ruc: issuer.ruc,
            ambiente: issuer.ambiente,
            estab: parsedSerie.estab,
            ptoEmi: parsedSerie.ptoEmi,
            secuencial: parsedSerie.sec,
          });

    const docModRaw = String(
      pickField(normRow, [
        'NUMERO_DOCUMENTO_MODIFICADO',
        'NUM_DOC_MODIFICADO',
        'DOC_MODIFICADO',
        'FACTURA_MODIFICADA',
      ]) || ''
    ).trim();

    const tipoId: TipoIdentificacionSRI = detectTipoIdentificacion(clientId);

    results.push({
      id: `mig-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
      tipoDocumento,
      estado,
      emisor: issuerSnap,
      ambiente: issuer.ambiente,
      tipoEmision: '1',
      estab: parsedSerie.estab,
      ptoEmi: parsedSerie.ptoEmi,
      secuencial: parsedSerie.sec,
      numeroCompleto: parsedSerie.full,
      claveAcceso,
      numeroAutorizacion: hasValidAuth ? rawClave : claveAcceso,
      fechaEmision,
      fechaVencimiento: fechaEmision,
      fechaAutorizacionISO: fechaAutRaw || `${fechaEmision}T12:00:00-05:00`,
      comprador: {
        tipoIdentificacion: tipoId,
        identificacion: clientId,
        razonSocial: clientName,
        direccion: String(
          pickField(normRow, ['DIRECCION_CLIENTE', 'DIRECCION'], ['MATRIZ', 'EMISOR', 'PROVEEDOR']) || ''
        ).trim(),
        telefono: String(pickField(normRow, ['TELEFONO_CLIENTE', 'TELEFONO', 'CELULAR']) || '').trim(),
        celular: '',
        email: String(
          pickField(normRow, ['EMAIL_CLIENTE', 'CORREO_CLIENTE', 'CORREO', 'EMAIL']) || ''
        ).trim(),
        provincia: issuer.provincia,
        ciudad: issuer.ciudad,
        plaza: issuer.plaza,
        lugar: issuer.ciudad,
      },
      formaPagoEtiqueta: getFormaPagoLabel(formaPago),
      pagos: [{ formaPago, total: totales.importeTotal, plazo: 0, unidadTiempo: 'Dias' }],
      items,
      propina: 0,
      totales,
      camposAdicionales: [
        { nombre: 'ORIGEN', valor: hasValidAuth ? 'CARGA MASIVA SRI' : 'CARGA MASIVA (AUT. GENERADA)' },
      ],
      ...(tipoDocumento === '04' && docModRaw
        ? {
            docModificado: {
              codDocModificado: '01' as const,
              numDocModificado: parseSerie(docModRaw).full,
              fechaEmisionDocSustento: fechaEmision,
              motivo: String(pickField(normRow, ['MOTIVO']) || 'IMPORTACIÓN DE NOTA DE CRÉDITO'),
            },
          }
        : {}),
      createdAt: new Date().toISOString(),
    });
  }

  return { docs: results, missingAuthCount, sciNotationCount };
}

function tagText(parent: Element, tagName: string): string {
  const el = parent.getElementsByTagName(tagName)[0];
  return el?.textContent?.trim() || '';
}

export function parseSalesXmlDocument(xmlText: string, issuer: IssuerConfig): Comprobante | null {
  const parser = new DOMParser();
  const outer = parser.parseFromString(xmlText, 'text/xml');
  if (outer.querySelector('parsererror')) return null;

  let fechaAutorizacion = '';
  let numeroAutorizacion = '';
  let innerDoc: Document = outer;

  const authNode = outer.getElementsByTagName('autorizacion')[0];
  if (authNode) {
    fechaAutorizacion = tagText(authNode, 'fechaAutorizacion');
    numeroAutorizacion = tagText(authNode, 'numeroAutorizacion');
    const compNode = authNode.getElementsByTagName('comprobante')[0];
    const cdata = compNode?.textContent?.trim() || '';
    if (cdata) {
      const parsedInner = parser.parseFromString(cdata, 'text/xml');
      if (!parsedInner.querySelector('parsererror')) {
        innerDoc = parsedInner;
      }
    }
  }

  const root = innerDoc.documentElement;
  if (!root) return null;

  const infoTrib = innerDoc.getElementsByTagName('infoTributaria')[0];
  if (!infoTrib) return null;

  const codDoc = tagText(infoTrib, 'codDoc');
  const rootTag = root.tagName;
  if (codDoc !== '01' && codDoc !== '04' && rootTag !== 'factura' && rootTag !== 'notaCredito') {
    return null;
  }
  const tipoDocumento: TipoDocumentoSRI = codDoc === '04' || rootTag === 'notaCredito' ? '04' : '01';

  const estab = padLeft(tagText(infoTrib, 'estab') || '001', 3);
  const ptoEmi = padLeft(tagText(infoTrib, 'ptoEmi') || '001', 3);
  const secuencial = padLeft(tagText(infoTrib, 'secuencial') || '1', 9);
  const claveAcceso = tagText(infoTrib, 'claveAcceso');
  const ambienteRaw = tagText(infoTrib, 'ambiente');
  const ambiente: '1' | '2' = ambienteRaw === '1' ? '1' : '2';

  const info =
    tipoDocumento === '01'
      ? innerDoc.getElementsByTagName('infoFactura')[0]
      : innerDoc.getElementsByTagName('infoNotaCredito')[0];
  if (!info) return null;

  const fechaEmision = parseFechaISO(tagText(info, 'fechaEmision'));
  const rawTipoId = tagText(info, 'tipoIdentificacionComprador');
  const identificacion = normalizeEcuadorId(tagText(info, 'identificacionComprador') || '9999999999999');
  const tipoIdentificacion: TipoIdentificacionSRI =
    identificacion === '9999999999999'
      ? '07'
      : /^\d{13}$/.test(identificacion)
      ? '04'
      : /^\d{10}$/.test(identificacion)
      ? '05'
      : rawTipoId === '04' || rawTipoId === '05' || rawTipoId === '06' || rawTipoId === '07' || rawTipoId === '08'
      ? rawTipoId
      : detectTipoIdentificacion(identificacion);
  const razonSocialComprador = tagText(info, 'razonSocialComprador') || 'CONSUMIDOR FINAL';
  const direccionComprador = tagText(info, 'direccionComprador');
  const propina = round2(parseNumber(tagText(info, 'propina')));

  // Parse items
  const items: DocumentItem[] = [];
  const detalleNodes = Array.from(innerDoc.getElementsByTagName('detalle'));
  for (let i = 0; i < detalleNodes.length; i++) {
    const d = detalleNodes[i];
    const cantidad = parseNumber(tagText(d, 'cantidad')) || 1;
    const precioUnitario = parseNumber(tagText(d, 'precioUnitario'));
    const descuentoValor = round2(parseNumber(tagText(d, 'descuento')));
    const impNodes = Array.from(d.getElementsByTagName('impuesto'));
    const ivaImp = impNodes.find((n) => tagText(n, 'codigo') === '2');
    const iceImp = impNodes.find((n) => tagText(n, 'codigo') === '3');
    const ivaCodigo = ivaImp ? mapIvaCodigo(tagText(ivaImp, 'codigoPorcentaje')) : '0';
    const iceValor = iceImp ? round2(parseNumber(tagText(iceImp, 'valor'))) : 0;

    items.push({
      id: `xml-item-${i}-${Math.random().toString(36).slice(2, 6)}`,
      codigoPrincipal:
        tagText(d, 'codigoPrincipal') || tagText(d, 'codigoInterno') || `ITEM-${i + 1}`,
      codigoAuxiliar: tagText(d, 'codigoAuxiliar') || tagText(d, 'codigoAdicional'),
      descripcion: tagText(d, 'descripcion') || 'PRODUCTO / SERVICIO',
      unidad: 'UN',
      cantidad,
      precioUnitario,
      descuentoPorcentaje: 0,
      descuentoValor,
      ivaCodigo,
      iceValor,
    });
  }

  const totales = calculateTotals(
    items.length > 0
      ? items
      : [
          makeSummaryItem(
            'XML-1',
            tipoDocumento === '04' ? 'Nota de crédito XML' : 'Factura XML',
            parseNumber(tagText(info, 'totalSinImpuestos')),
            '4'
          ),
        ],
    propina
  );

  // Parse payments
  const pagoNodes = Array.from(info.getElementsByTagName('pago'));
  const pagos =
    pagoNodes.length > 0
      ? pagoNodes.map((p) => {
          const fp = (tagText(p, 'formaPago') || '20') as FormaPagoCodigoSRI;
          return {
            formaPago: fp,
            total: round2(parseNumber(tagText(p, 'total')) || totales.importeTotal),
            plazo: parseInt(tagText(p, 'plazo'), 10) || 0,
            unidadTiempo: 'Dias' as const,
          };
        })
      : [{ formaPago: '20' as FormaPagoCodigoSRI, total: totales.importeTotal, plazo: 0, unidadTiempo: 'Dias' as const }];

  // Additional fields
  const camposAdicionales = Array.from(innerDoc.getElementsByTagName('campoAdicional'))
    .map((n) => ({
      nombre: n.getAttribute('nombre') || 'INFO',
      valor: n.textContent?.trim() || '',
    }))
    .filter((f) => f.valor);

  const docModificado =
    tipoDocumento === '04'
      ? {
          codDocModificado: '01' as const,
          numDocModificado: parseSerie(tagText(info, 'numDocModificado')).full,
          fechaEmisionDocSustento: parseFechaISO(tagText(info, 'fechaEmisionDocSustento')),
          motivo: tagText(info, 'motivo') || 'NOTA DE CRÉDITO',
        }
      : undefined;

  return {
    id: `xml-sale-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    tipoDocumento,
    estado: 'AUTORIZADO',
    emisor: buildIssuerSnapshot(issuer),
    ambiente,
    tipoEmision: '1',
    estab,
    ptoEmi,
    secuencial,
    numeroCompleto: `${estab}-${ptoEmi}-${secuencial}`,
    claveAcceso:
      claveAcceso ||
      generarClaveAcceso({
        fechaEmisionISO: fechaEmision,
        codDoc: tipoDocumento,
        ruc: tagText(infoTrib, 'ruc') || issuer.ruc,
        ambiente,
        estab,
        ptoEmi,
        secuencial,
      }),
    numeroAutorizacion: numeroAutorizacion || claveAcceso,
    fechaEmision,
    fechaVencimiento: fechaEmision,
    fechaAutorizacionISO: fechaAutorizacion || `${fechaEmision}T12:00:00-05:00`,
    comprador: {
      tipoIdentificacion,
      identificacion,
      razonSocial: razonSocialComprador.toUpperCase(),
      direccion: direccionComprador,
      telefono: '',
      celular: '',
      email: camposAdicionales.find((f) => f.nombre.toUpperCase().includes('MAIL'))?.valor || '',
      provincia: issuer.provincia,
      ciudad: issuer.ciudad,
      plaza: issuer.plaza,
      lugar: issuer.ciudad,
    },
    formaPagoEtiqueta: getFormaPagoLabel(pagos[0].formaPago),
    pagos,
    items,
    propina,
    totales,
    camposAdicionales,
    docModificado,
    sriEstado: authNode ? 'AUTORIZADA' : undefined,
    sriXmlAutorizado: authNode ? xmlText : undefined,
    createdAt: new Date().toISOString(),
  };
}

/** Parses uploaded sales migration files: .xml, .csv, .tsv, .txt, .xlsx, .xls */
export async function parseSalesImportFiles(
  files: FileList | File[],
  issuer: IssuerConfig
): Promise<{
  records: Comprobante[];
  clients: Client[];
  errors: string[];
  warnings: string[];
}> {
  const list = Array.from(files);
  const records: Comprobante[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];
  let totalMissingAuth = 0;
  let totalSciNotation = 0;

  for (const file of list) {
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    try {
      if (ext === 'xml') {
        const text = await file.text();
        const doc = parseSalesXmlDocument(text, issuer);
        if (doc) records.push(doc);
        else errors.push(`${file.name}: no es una Factura (01) ni Nota de Crédito (04) XML SRI válida.`);
      } else if (ext === 'xlsx' || ext === 'xls') {
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf, { type: 'array' });
        const firstSheet = wb.SheetNames[0];
        if (!firstSheet) {
          errors.push(`${file.name}: hoja vacía.`);
          continue;
        }
        const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[firstSheet], {
          defval: '',
          raw: true,
        });
        const { docs, missingAuthCount, sciNotationCount } = rowsToComprobantes(rows, issuer);
        totalMissingAuth += missingAuthCount;
        totalSciNotation += sciNotationCount;
        if (docs.length === 0) {
          errors.push(`${file.name}: no se encontraron columnas compatibles de ventas.`);
        } else {
          records.push(...docs);
        }
      } else if (ext === 'txt' || ext === 'csv' || ext === 'tsv') {
        const buf = await file.arrayBuffer();
        let text = new TextDecoder('utf-8').decode(buf);
        if (text.includes('\uFFFD')) {
          text = new TextDecoder('iso-8859-1').decode(buf);
        }
        const cleaned = text.replace(/^\uFEFF/, '');
        const lines = cleaned.split(/\r?\n/).filter((l) => l.trim().length > 0);
        if (lines.length < 2) {
          errors.push(`${file.name}: el archivo no contiene filas de ventas.`);
          continue;
        }
        const first = lines[0];
        const tabCount = (first.match(/\t/g) || []).length;
        const semiCount = (first.match(/;/g) || []).length;
        const commaCount = (first.match(/,/g) || []).length;
        const delimiter =
          tabCount >= semiCount && tabCount >= commaCount ? '\t' : semiCount > commaCount ? ';' : ',';
        const headers = splitDelimitedLine(first, delimiter);
        const rows: Record<string, unknown>[] = [];
        for (let i = 1; i < lines.length; i++) {
          const vals = splitDelimitedLine(lines[i], delimiter);
          if (vals.every((v) => !v)) continue;
          const obj: Record<string, unknown> = {};
          headers.forEach((h, idx) => {
            obj[h] = vals[idx] ?? '';
          });
          rows.push(obj);
        }
        const { docs, missingAuthCount, sciNotationCount } = rowsToComprobantes(rows, issuer);
        totalMissingAuth += missingAuthCount;
        totalSciNotation += sciNotationCount;
        if (docs.length === 0) {
          errors.push(`${file.name}: no se pudieron mapear filas de ventas.`);
        } else {
          records.push(...docs);
        }
      } else {
        errors.push(`${file.name}: formato no soportado. Usa .xml, .csv, .txt, .xlsx o .xls.`);
      }
    } catch {
      errors.push(`${file.name}: error al leer el archivo.`);
    }
  }

  if (totalSciNotation > 0) {
    warnings.push(
      `${totalSciNotation} fila(s) tenían el número de autorización en notación científica (E+). Usa formato Texto en Excel (como en la plantilla .xlsx) para conservar los 49 dígitos.`
    );
  }
  if (totalMissingAuth > 0) {
    warnings.push(
      `${totalMissingAuth} fila(s) no tenían número de autorización SRI (10–49 dígitos); se generó una clave de acceso referencial. Para el ATS definitivo, incluye la autorización oficial del SRI.`
    );
  }

  const normalizedRecords = records.map((doc) => normalizeComprobanteRecord(doc));

  // Extract unique non-final clients for optional catalog import
  const clientMap = new Map<string, Client>();
  for (const doc of normalizedRecords) {
    const id = normalizeEcuadorId(doc.comprador.identificacion);
    if (!id || id === '9999999999999' || clientMap.has(id)) continue;
    clientMap.set(id, {
      id: `cli-mig-${id}`,
      tipoIdentificacion: doc.comprador.tipoIdentificacion,
      identificacion: id,
      razonSocial: doc.comprador.razonSocial,
      direccion: doc.comprador.direccion,
      telefono: doc.comprador.telefono,
      celular: doc.comprador.celular,
      email: doc.comprador.email,
      provincia: doc.comprador.provincia,
      ciudad: doc.comprador.ciudad,
      plaza: doc.comprador.plaza,
    });
  }

  return { records: normalizedRecords, clients: Array.from(clientMap.values()), errors, warnings };
}

const SALES_TEMPLATE_HEADERS = [
  'TIPO_COMPROBANTE',
  'SERIE_COMPROBANTE',
  'NUMERO_AUTORIZACION_SRI',
  'FECHA_EMISION',
  'FECHA_AUTORIZACION',
  'IDENTIFICACION_RECEPTOR',
  'RAZON_SOCIAL_RECEPTOR',
  'DIRECCION_CLIENTE',
  'EMAIL_CLIENTE',
  'SUBTOTAL_15',
  'SUBTOTAL_5',
  'SUBTOTAL_0',
  'NO_OBJETO',
  'EXENTO',
  'IVA',
  'IMPORTE_TOTAL',
  'FORMA_PAGO',
  'ESTADO',
  'NUMERO_DOCUMENTO_MODIFICADO',
  'MOTIVO',
];

const SALES_TEMPLATE_SAMPLE_ROWS: (string | number)[][] = [
  [
    'Factura',
    '001-001-000000120',
    '1012202601099234567800120010010000001201234567811',
    '10/12/2026',
    '10/12/2026 09:15:20',
    '0992345678001',
    'COMERCIALIZADORA DEL PACIFICO S.A.',
    'AV. 9 DE OCTUBRE 100',
    'facturacion@pacifico.ec',
    200.0,
    0.0,
    0.0,
    0.0,
    0.0,
    30.0,
    230.0,
    'Transferencia',
    'AUTORIZADO',
    '',
    '',
  ],
  [
    'Factura',
    '001-001-000000121',
    '1112202601099234567800120010010000001211234567814',
    '11/12/2026',
    '11/12/2026 14:22:05',
    '9999999999999',
    'CONSUMIDOR FINAL',
    '',
    '',
    0.0,
    0.0,
    45.0,
    0.0,
    0.0,
    0.0,
    45.0,
    'Efectivo',
    'AUTORIZADO',
    '',
    '',
  ],
  [
    'Nota de Crédito',
    '001-001-000000005',
    '1212202604099234567800120010010000000051234567818',
    '12/12/2026',
    '12/12/2026 11:08:40',
    '0992345678001',
    'COMERCIALIZADORA DEL PACIFICO S.A.',
    'AV. 9 DE OCTUBRE 100',
    'facturacion@pacifico.ec',
    20.0,
    0.0,
    0.0,
    0.0,
    0.0,
    3.0,
    23.0,
    'Transferencia',
    'AUTORIZADO',
    '001-001-000000120',
    'DEVOLUCION PARCIAL',
  ],
  [
    'Factura',
    '001-001-000000122',
    '1312202601099234567800120010010000001221234567819',
    '13/12/2026',
    '13/12/2026 16:40:12',
    '0912345678',
    'CLIENTE ANULADO EJEMPLO',
    '',
    '',
    50.0,
    0.0,
    0.0,
    0.0,
    0.0,
    7.5,
    57.5,
    'Efectivo',
    'ANULADO',
    '',
    '',
  ],
];

/** Downloads a ready-to-fill Excel (.xlsx) workbook with text-formatted ID/authorization columns */
export function downloadSalesImportExcelTemplate(): void {
  const wb = XLSX.utils.book_new();
  const wsData = [SALES_TEMPLATE_HEADERS, ...SALES_TEMPLATE_SAMPLE_ROWS];
  const ws = XLSX.utils.aoa_to_sheet(wsData);

  // Force text format (@) on code/date/authorization columns so Excel preserves leading zeros & 49 digits
  const textColIndexes = [0, 1, 2, 3, 4, 5, 16, 17, 18];
  const numColIndexes = [9, 10, 11, 12, 13, 14, 15];
  for (let r = 1; r <= SALES_TEMPLATE_SAMPLE_ROWS.length; r++) {
    for (const c of textColIndexes) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = ws[addr];
      if (cell) {
        cell.t = 's';
        cell.v = String(cell.v ?? '');
        cell.z = '@';
      }
    }
    for (const c of numColIndexes) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = ws[addr];
      if (cell && typeof cell.v === 'number') {
        cell.z = '0.00';
      }
    }
  }
  // Pre-format empty template rows (5..100) as text for ID & authorization columns
  ws['!ref'] = XLSX.utils.encode_range({
    s: { r: 0, c: 0 },
    e: { r: Math.max(SALES_TEMPLATE_SAMPLE_ROWS.length, 100), c: SALES_TEMPLATE_HEADERS.length - 1 },
  });
  for (let r = SALES_TEMPLATE_SAMPLE_ROWS.length + 1; r <= 100; r++) {
    for (const c of [1, 2, 3, 4, 5, 18]) {
      ws[XLSX.utils.encode_cell({ r, c })] = { t: 's', v: '', z: '@' };
    }
  }

  ws['!cols'] = [
    { wch: 18 }, // TIPO_COMPROBANTE
    { wch: 20 }, // SERIE_COMPROBANTE
    { wch: 52 }, // NUMERO_AUTORIZACION_SRI
    { wch: 15 }, // FECHA_EMISION
    { wch: 21 }, // FECHA_AUTORIZACION
    { wch: 24 }, // IDENTIFICACION_RECEPTOR
    { wch: 36 }, // RAZON_SOCIAL_RECEPTOR
    { wch: 26 }, // DIRECCION_CLIENTE
    { wch: 26 }, // EMAIL_CLIENTE
    { wch: 13 }, // SUBTOTAL_15
    { wch: 12 }, // SUBTOTAL_5
    { wch: 12 }, // SUBTOTAL_0
    { wch: 12 }, // NO_OBJETO
    { wch: 12 }, // EXENTO
    { wch: 11 }, // IVA
    { wch: 14 }, // IMPORTE_TOTAL
    { wch: 16 }, // FORMA_PAGO
    { wch: 13 }, // ESTADO
    { wch: 26 }, // NUMERO_DOCUMENTO_MODIFICADO
    { wch: 24 }, // MOTIVO
  ];

  XLSX.utils.book_append_sheet(wb, ws, 'Ventas');

  const instructions = [
    ['CAMPO', 'DESCRIPCIÓN / EJEMPLO'],
    ['TIPO_COMPROBANTE', 'Factura (o 01) · Nota de Crédito (o 04)'],
    ['SERIE_COMPROBANTE', 'Formato 001-001-000000120 (Establecimiento-PtoEmisión-Secuencial).'],
    ['NUMERO_AUTORIZACION_SRI', 'Número de autorización o clave de acceso del SRI (10 a 49 dígitos). Mantener columna en formato TEXTO.'],
    ['FECHA_EMISION', 'Formato DD/MM/AAAA (ej. 10/12/2026) o AAAA-MM-DD.'],
    ['FECHA_AUTORIZACION', 'Opcional. Fecha/hora de autorización del SRI.'],
    ['IDENTIFICACION_RECEPTOR', 'RUC (13 dígitos), Cédula (10 dígitos), Pasaporte o 9999999999999 (Consumidor Final).'],
    ['RAZON_SOCIAL_RECEPTOR', 'Nombre o razón social del comprador.'],
    ['SUBTOTAL_15 / SUBTOTAL_5 / SUBTOTAL_0', 'Bases imponibles separadas por tarifa de IVA. Alimenta directamente el Formulario 104 y el ATS.'],
    ['NO_OBJETO / EXENTO', 'Bases no objeto de IVA o exentas de IVA (si aplica).'],
    ['IVA / IMPORTE_TOTAL', 'Valores en USD con punto decimal (ej. 30.00).'],
    ['FORMA_PAGO', 'Efectivo, Transferencia, Tarjeta de crédito, Tarjeta de débito, etc.'],
    ['ESTADO', 'AUTORIZADO (activo para F104 y ATS Ventas) o ANULADO (va automáticamente a ATS Anulados).'],
    ['NUMERO_DOCUMENTO_MODIFICADO', 'Solo para Nota de Crédito: número de factura modificada (ej. 001-001-000000120).'],
    ['MOTIVO', 'Solo para Nota de Crédito: razón o motivo de emisión.'],
    ['NOTA', 'Reemplaza o elimina las filas de ejemplo antes de subir tu archivo.'],
  ];
  const wsHelp = XLSX.utils.aoa_to_sheet(instructions);
  wsHelp['!cols'] = [{ wch: 34 }, { wch: 82 }];
  XLSX.utils.book_append_sheet(wb, wsHelp, 'Instrucciones');

  XLSX.writeFile(wb, 'Plantilla_Ventas_SRI.xlsx');
}

export function downloadSalesImportTemplate(): void {
  const csv =
    '\uFEFF' +
    [
      SALES_TEMPLATE_HEADERS.join(','),
      ...SALES_TEMPLATE_SAMPLE_ROWS.map((r) =>
        r.map((v) => {
          const s = String(v ?? '');
          return s.includes(',') ? `"${s.replace(/"/g, '""')}"` : s;
        }).join(',')
      ),
    ].join('\r\n');
  downloadTextFile('Plantilla_Ventas_SRI.csv', csv, 'text/csv;charset=utf-8');
}
