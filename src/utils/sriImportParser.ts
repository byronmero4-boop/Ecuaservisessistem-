import * as XLSX from 'xlsx';
import {
  ComprobanteRecibido,
  RetencionDetalle,
  TipoComprobanteRecibido,
} from '../types/sri';
import { downloadTextFile, normalizeEcuadorId, round2 } from './sri';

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
  // Handle European/Ecuadorian comma decimal formats (e.g. "1.234,56" or "12,34")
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

/** Converts DD/MM/YYYY, YYYY-MM-DD, or Excel date serial to YYYY-MM-DD */
function parseFechaISO(raw: unknown): string {
  if (!raw) return new Date().toISOString().slice(0, 10);
  if (typeof raw === 'number' && raw > 25000 && raw < 80000) {
    const date = XLSX.SSF.parse_date_code(raw);
    if (date) {
      return `${date.y}-${String(date.m).padStart(2, '0')}-${String(date.d).padStart(2, '0')}`;
    }
  }
  const str = String(raw).trim();
  // DD/MM/YYYY or DD-MM-YYYY (with optional time)
  const dmy = str.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  // YYYY-MM-DD
  const ymd = str.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
  if (ymd) {
    return `${ymd[1]}-${ymd[2].padStart(2, '0')}-${ymd[3].padStart(2, '0')}`;
  }
  return new Date().toISOString().slice(0, 10);
}

function detectTipoFromText(raw: string): TipoComprobanteRecibido {
  const norm = normalizeHeader(raw);
  if (raw.trim() === '07' || norm.includes('RETENCION')) return '07';
  if (raw.trim() === '04' || norm.includes('NOTA_DE_CREDITO') || norm.includes('NOTA_CREDITO') || norm === 'NC') {
    return '04';
  }
  if (raw.trim() === '05' || norm.includes('NOTA_DE_DEBITO') || norm.includes('NOTA_DEBITO') || norm === 'ND') {
    return '05';
  }
  if (raw.trim() === '03' || norm.includes('LIQUIDACION')) return '03';
  return '01';
}

export function isValidSriSerie(raw: string): boolean {
  const clean = String(raw ?? '').trim();
  if (/^\d{3}-\d{3}-\d{9}$/.test(clean)) return true;
  const digits = clean.replace(/\D/g, '');
  return digits.length === 15;
}

export function classifyReceptorId(raw: string): 'RUC' | 'CEDULA' | 'OTRO' {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.length === 13) return 'RUC';
  if (digits.length === 10) return 'CEDULA';
  return 'OTRO';
}

function formatSerie(raw: string): string {
  const clean = String(raw ?? '').trim();
  if (!clean) return '';
  if (/^\d{3}-\d{3}-\d{9}$/.test(clean)) return clean;
  const digits = clean.replace(/\D/g, '');
  if (digits.length === 15) {
    return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  return clean;
}

function pickField(row: Record<string, unknown>, aliases: string[]): unknown {
  for (const alias of aliases) {
    if (alias in row && row[alias] !== undefined && row[alias] !== null && String(row[alias]).trim() !== '') {
      return row[alias];
    }
  }
  const keys = Object.keys(row);
  for (const alias of aliases) {
    const matchKey = keys.find((k) => k.includes(alias));
    if (matchKey && row[matchKey] !== undefined && String(row[matchKey]).trim() !== '') {
      return row[matchKey];
    }
  }
  return '';
}

function rowsToComprobantes(
  rows: Record<string, unknown>[],
  fileName: string
): ComprobanteRecibido[] {
  const results: ComprobanteRecibido[] = [];

  for (let i = 0; i < rows.length; i++) {
    const normRow: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rows[i])) {
      normRow[normalizeHeader(k)] = v;
    }

    const rawTipo = String(
      pickField(normRow, ['TIPO_COMPROBANTE', 'COMPROBANTE', 'TIPO_DOC', 'COD_DOC', 'TIPO']) || ''
    );
    const rawRucEmisor = String(
      pickField(normRow, ['RUC_EMISOR', 'RUC_PROVEEDOR', 'IDENTIFICACION_EMISOR', 'RUC']) || ''
    ).replace(/\D/g, '');
    const rucEmisor =
      rawRucEmisor.length === 9 || rawRucEmisor.length === 12
        ? `0${rawRucEmisor}`
        : rawRucEmisor;
    const razonSocialEmisor = String(
      pickField(normRow, [
        'RAZON_SOCIAL_EMISOR',
        'EMISOR',
        'PROVEEDOR',
        'RAZON_SOCIAL',
        'NOMBRE_EMISOR',
      ]) || ''
    ).trim();
    const serieRaw = String(
      pickField(normRow, [
        'SERIE_COMPROBANTE',
        'NUMERO_COMPROBANTE',
        'COMPROBANTE_NUMERO',
        'NUMERO',
        'SECUENCIAL',
      ]) || ''
    ).trim();
    const claveAcceso = String(
      pickField(normRow, ['CLAVE_ACCESO', 'NUMERO_AUTORIZACION', 'AUTORIZACION']) || ''
    ).replace(/\D/g, '');

    if (!rucEmisor && !razonSocialEmisor && !serieRaw && !claveAcceso) continue;

    // Skip footer/summary rows that lack valid document indicators
    if (!serieRaw && !claveAcceso && !rucEmisor) continue;

    let tipo = detectTipoFromText(rawTipo);
    if (!rawTipo && claveAcceso.length === 49) {
      const cod = claveAcceso.slice(8, 10);
      if (cod === '01' || cod === '03' || cod === '04' || cod === '05' || cod === '07') {
        tipo = cod;
      }
    }

    const numeroComprobante =
      formatSerie(serieRaw) ||
      (claveAcceso.length === 49
        ? `${claveAcceso.slice(24, 27)}-${claveAcceso.slice(27, 30)}-${claveAcceso.slice(30, 39)}`
        : `S/N-${i + 1}`);

    const fechaEmision = parseFechaISO(
      pickField(normRow, ['FECHA_EMISION', 'FECHA_DE_EMISION', 'FECHA'])
    );
    const fechaAutorizacionRaw = pickField(normRow, ['FECHA_AUTORIZACION', 'FECHA_DE_AUTORIZACION']);
    const rawReceptor = String(
      pickField(normRow, ['IDENTIFICACION_RECEPTOR', 'RUC_RECEPTOR', 'RECEPTOR']) || ''
    ).trim();
    const identificacionReceptor =
      /^\d+$/.test(rawReceptor) && (rawReceptor.length === 9 || rawReceptor.length === 12)
        ? `0${rawReceptor}`
        : rawReceptor;

    const valorSinImpuestos = round2(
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
    let importeTotal = round2(
      parseNumber(pickField(normRow, ['IMPORTE_TOTAL', 'TOTAL', 'VALOR_TOTAL', 'MONTO_TOTAL']))
    );
    if (importeTotal === 0 && (valorSinImpuestos > 0 || iva > 0)) {
      importeTotal = round2(valorSinImpuestos + iva);
    }

    const rawNumDocModificado = String(
      pickField(normRow, [
        'NUMERO_DOCUMENTO_MODIFICADO',
        'NUM_DOC_MODIFICADO',
        'DOC_MODIFICADO',
        'DOCUMENTO_MODIFICADO',
        'DOC_SUSTENTO',
        'FACTURA_MODIFICADA',
        'FACTURA_RELACIONADA',
      ]) || ''
    ).trim();
    const numDocModificado =
      tipo === '07'
        ? isValidSriSerie(rawNumDocModificado)
          ? formatSerie(rawNumDocModificado)
          : ''
        : formatSerie(rawNumDocModificado);

    const valorRetencionRenta = round2(
      parseNumber(pickField(normRow, ['RETENCION_RENTA', 'RET_RENTA', 'RENTA_RETENIDA', 'VALOR_RENTA']))
    );
    const valorRetencionIva = round2(
      parseNumber(pickField(normRow, ['RETENCION_IVA', 'RET_IVA', 'IVA_RETENIDO', 'VALOR_RET_IVA']))
    );

    // If it's a retention row coming from SRI TXT (which doesn't include split Renta/IVA columns), keep importeTotal visible
    const retRentaFinal =
      tipo === '07' && valorRetencionRenta === 0 && valorRetencionIva === 0 ? 0 : valorRetencionRenta;

    results.push({
      id: `rec-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
      tipo,
      rucEmisor: rucEmisor || 'S/R',
      razonSocialEmisor: (razonSocialEmisor || 'PROVEEDOR / EMISOR').toUpperCase(),
      numeroComprobante,
      claveAcceso: claveAcceso || `${tipo}-${rucEmisor}-${numeroComprobante}`,
      fechaEmision,
      fechaAutorizacion: fechaAutorizacionRaw ? String(fechaAutorizacionRaw).trim() : undefined,
      identificacionReceptor,
      valorSinImpuestos,
      iva,
      importeTotal,
      numDocModificado: numDocModificado || undefined,
      valorRetencionRenta: retRentaFinal,
      valorRetencionIva,
      origenArchivo: fileName,
      importedAt: new Date().toISOString(),
    });
  }

  return results;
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

function parseDelimitedText(text: string, fileName: string): ComprobanteRecibido[] {
  const cleaned = text.replace(/^\uFEFF/, '');
  const lines = cleaned.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  // Detect delimiter from first line (SRI TXT uses tab \t)
  const first = lines[0];
  const tabCount = (first.match(/\t/g) || []).length;
  const semiCount = (first.match(/;/g) || []).length;
  const commaCount = (first.match(/,/g) || []).length;
  const delimiter = tabCount >= semiCount && tabCount >= commaCount ? '\t' : semiCount > commaCount ? ';' : ',';

  const headers = splitDelimitedLine(first, delimiter);
  const rows: Record<string, unknown>[] = [];
  for (let i = 1; i < lines.length; i++) {
    const values = splitDelimitedLine(lines[i], delimiter);
    if (values.every((v) => !v)) continue;
    const obj: Record<string, unknown> = {};
    headers.forEach((h, idx) => {
      obj[h] = values[idx] ?? '';
    });
    rows.push(obj);
  }
  return rowsToComprobantes(rows, fileName);
}

function tagText(parent: Element, tagName: string): string {
  const el = parent.getElementsByTagName(tagName)[0];
  return el?.textContent?.trim() || '';
}

export function parseSriXmlDocument(xmlText: string, fileName: string): ComprobanteRecibido | null {
  const parser = new DOMParser();
  const outer = parser.parseFromString(xmlText, 'text/xml');
  if (outer.querySelector('parsererror')) return null;

  let fechaAutorizacion = '';
  let innerDoc: Document = outer;

  // Unwrap <autorizacion><comprobante><![CDATA[...]]></comprobante></autorizacion>
  const authNode = outer.getElementsByTagName('autorizacion')[0];
  if (authNode) {
    fechaAutorizacion = tagText(authNode, 'fechaAutorizacion');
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

  const codDoc = tagText(infoTrib, 'codDoc') as TipoComprobanteRecibido;
  const rucEmisor = normalizeEcuadorId(tagText(infoTrib, 'ruc'));
  const razonSocialEmisor = tagText(infoTrib, 'razonSocial');
  const estab = tagText(infoTrib, 'estab').padStart(3, '0');
  const ptoEmi = tagText(infoTrib, 'ptoEmi').padStart(3, '0');
  const secuencial = tagText(infoTrib, 'secuencial').padStart(9, '0');
  const claveAcceso = tagText(infoTrib, 'claveAcceso');
  const numeroComprobante = `${estab}-${ptoEmi}-${secuencial}`;

  const rootTag = root.tagName;
  let tipo: TipoComprobanteRecibido = '01';
  if (codDoc === '03' || rootTag === 'liquidacionCompra') tipo = '03';
  else if (codDoc === '04' || rootTag === 'notaCredito') tipo = '04';
  else if (codDoc === '05' || rootTag === 'notaDebito') tipo = '05';
  else if (codDoc === '07' || rootTag === 'comprobanteRetencion') tipo = '07';

  let fechaEmision = new Date().toISOString().slice(0, 10);
  let identificacionReceptor = '';
  let valorSinImpuestos = 0;
  let iva = 0;
  let importeTotal = 0;
  let numDocModificado: string | undefined;
  let valorRetencionRenta = 0;
  let valorRetencionIva = 0;
  const detallesRetencion: RetencionDetalle[] = [];

  if (tipo === '01' || tipo === '03') {
    const info =
      innerDoc.getElementsByTagName('infoFactura')[0] ||
      innerDoc.getElementsByTagName('infoLiquidacionCompra')[0];
    if (info) {
      fechaEmision = parseFechaISO(tagText(info, 'fechaEmision'));
      identificacionReceptor = tagText(info, 'identificacionComprador') || tagText(info, 'identificacionProveedor');
      valorSinImpuestos = round2(parseNumber(tagText(info, 'totalSinImpuestos')));
      importeTotal = round2(parseNumber(tagText(info, 'importeTotal')));
      const impuestos = Array.from(info.getElementsByTagName('totalImpuesto'));
      for (const imp of impuestos) {
        if (tagText(imp, 'codigo') === '2') {
          iva = round2(iva + parseNumber(tagText(imp, 'valor')));
        }
      }
    }
  } else if (tipo === '04') {
    const info = innerDoc.getElementsByTagName('infoNotaCredito')[0];
    if (info) {
      fechaEmision = parseFechaISO(tagText(info, 'fechaEmision'));
      identificacionReceptor = tagText(info, 'identificacionComprador');
      numDocModificado = formatSerie(tagText(info, 'numDocModificado')) || undefined;
      valorSinImpuestos = round2(parseNumber(tagText(info, 'totalSinImpuestos')));
      importeTotal = round2(parseNumber(tagText(info, 'valorModificacion')));
      const impuestos = Array.from(info.getElementsByTagName('totalImpuesto'));
      for (const imp of impuestos) {
        if (tagText(imp, 'codigo') === '2') {
          iva = round2(iva + parseNumber(tagText(imp, 'valor')));
        }
      }
    }
  } else if (tipo === '05') {
    const info = innerDoc.getElementsByTagName('infoNotaDebito')[0];
    if (info) {
      fechaEmision = parseFechaISO(tagText(info, 'fechaEmision'));
      identificacionReceptor = tagText(info, 'identificacionComprador');
      numDocModificado = formatSerie(tagText(info, 'numDocModificado')) || undefined;
      valorSinImpuestos = round2(parseNumber(tagText(info, 'totalSinImpuestos')));
      importeTotal = round2(parseNumber(tagText(info, 'valorTotal')));
      const impuestos = Array.from(info.getElementsByTagName('impuesto'));
      for (const imp of impuestos) {
        if (tagText(imp, 'codigo') === '2') {
          iva = round2(iva + parseNumber(tagText(imp, 'valor')));
        }
      }
    }
  } else if (tipo === '07') {
    const info = innerDoc.getElementsByTagName('infoCompRetencion')[0];
    if (info) {
      fechaEmision = parseFechaISO(tagText(info, 'fechaEmision'));
      identificacionReceptor = tagText(info, 'identificacionSujetoRetenido');
    }

    // Version 1.0.0 (<impuestos><impuesto>)
    const impNodes = Array.from(innerDoc.getElementsByTagName('impuesto'));
    for (const imp of impNodes) {
      const cod = tagText(imp, 'codigo');
      if (cod !== '1' && cod !== '2' && cod !== '6') continue;
      const valRet = round2(parseNumber(tagText(imp, 'valorRetenido')));
      const docSustento = formatSerie(tagText(imp, 'numDocSustento'));
      detallesRetencion.push({
        codigo: cod,
        codigoRetencion: tagText(imp, 'codigoRetencion'),
        baseImponible: round2(parseNumber(tagText(imp, 'baseImponible'))),
        porcentaje: round2(parseNumber(tagText(imp, 'porcentajeRetener'))),
        valorRetenido: valRet,
        numDocSustento: docSustento,
        fechaEmisionDocSustento: tagText(imp, 'fechaEmisionDocSustento')
          ? parseFechaISO(tagText(imp, 'fechaEmisionDocSustento'))
          : undefined,
      });
      if (cod === '1') valorRetencionRenta = round2(valorRetencionRenta + valRet);
      if (cod === '2') valorRetencionIva = round2(valorRetencionIva + valRet);
      if (!numDocModificado && docSustento) numDocModificado = docSustento;
    }

    // Version 2.0.0 (<docsSustento><docSustento><retenciones><retencion>)
    const docSustentoNodes = Array.from(innerDoc.getElementsByTagName('docSustento'));
    for (const ds of docSustentoNodes) {
      const dsNum = formatSerie(tagText(ds, 'numDocSustento'));
      const dsFecha = tagText(ds, 'fechaEmisionDocSustento');
      const rets = Array.from(ds.getElementsByTagName('retencion'));
      for (const r of rets) {
        const cod = tagText(r, 'codigo');
        if (cod !== '1' && cod !== '2' && cod !== '6') continue;
        const valRet = round2(parseNumber(tagText(r, 'valorRetenido')));
        detallesRetencion.push({
          codigo: cod,
          codigoRetencion: tagText(r, 'codigoRetencion'),
          baseImponible: round2(parseNumber(tagText(r, 'baseImponible'))),
          porcentaje: round2(parseNumber(tagText(r, 'porcentajeRetener'))),
          valorRetenido: valRet,
          numDocSustento: dsNum,
          fechaEmisionDocSustento: dsFecha ? parseFechaISO(dsFecha) : undefined,
        });
        if (cod === '1') valorRetencionRenta = round2(valorRetencionRenta + valRet);
        if (cod === '2') valorRetencionIva = round2(valorRetencionIva + valRet);
        if (!numDocModificado && dsNum) numDocModificado = dsNum;
      }
    }

    importeTotal = round2(valorRetencionRenta + valorRetencionIva);
  }

  return {
    id: `rec-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    tipo,
    rucEmisor,
    razonSocialEmisor: razonSocialEmisor.toUpperCase(),
    numeroComprobante,
    claveAcceso: claveAcceso || `${tipo}-${rucEmisor}-${numeroComprobante}`,
    fechaEmision,
    fechaAutorizacion: fechaAutorizacion || undefined,
    identificacionReceptor: normalizeEcuadorId(identificacionReceptor),
    valorSinImpuestos,
    iva,
    importeTotal,
    numDocModificado,
    valorRetencionRenta,
    valorRetencionIva,
    detallesRetencion: detallesRetencion.length > 0 ? detallesRetencion : undefined,
    origenArchivo: fileName,
    importedAt: new Date().toISOString(),
  };
}

/** Parses uploaded SRI files: .txt (SRI en línea), .csv, .tsv, .xlsx, .xls, or .xml.
 * Only documents issued to a 13-digit RUC receptor are returned in `records`;
 * documents issued to a 10-digit cédula (or other non-RUC ID) are separated into `excludedCedula`.
 */
export async function parseSriUploadFiles(
  files: FileList | File[]
): Promise<{
  records: ComprobanteRecibido[];
  excludedCedula: ComprobanteRecibido[];
  errors: string[];
}> {
  const list = Array.from(files);
  const allParsed: ComprobanteRecibido[] = [];
  const errors: string[] = [];

  for (const file of list) {
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    try {
      if (ext === 'xml') {
        const text = await file.text();
        const doc = parseSriXmlDocument(text, file.name);
        if (doc) allParsed.push(doc);
        else errors.push(`${file.name}: no es un comprobante XML SRI válido.`);
      } else if (ext === 'xlsx' || ext === 'xls') {
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf, { type: 'array' });
        const firstSheet = wb.SheetNames[0];
        if (!firstSheet) {
          errors.push(`${file.name}: hoja vacía.`);
          continue;
        }
        const sheet = wb.Sheets[firstSheet];
        const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
        const parsed = rowsToComprobantes(rows, file.name);
        if (parsed.length === 0) {
          errors.push(`${file.name}: no se encontraron columnas compatibles del SRI.`);
        } else {
          allParsed.push(...parsed);
        }
      } else if (ext === 'txt' || ext === 'csv' || ext === 'tsv') {
        // Decode UTF-8, fallback to Latin-1 if replacement chars appear
        const buf = await file.arrayBuffer();
        let text = new TextDecoder('utf-8').decode(buf);
        if (text.includes('\uFFFD')) {
          text = new TextDecoder('iso-8859-1').decode(buf);
        }
        const parsed = parseDelimitedText(text, file.name);
        if (parsed.length === 0) {
          errors.push(`${file.name}: no se encontraron registros válidos en el archivo.`);
        } else {
          allParsed.push(...parsed);
        }
      } else {
        errors.push(`${file.name}: formato no soportado. Usa .txt, .csv, .xlsx, .xls o .xml.`);
      }
    } catch {
      errors.push(`${file.name}: error al leer el archivo.`);
    }
  }

  const records: ComprobanteRecibido[] = [];
  const excludedCedula: ComprobanteRecibido[] = [];
  for (const item of allParsed) {
    if (classifyReceptorId(item.identificacionReceptor) === 'RUC') {
      records.push(item);
    } else {
      excludedCedula.push(item);
    }
  }

  return { records, excludedCedula, errors };
}

/** Downloads a ready-to-fill CSV template matching SRI recibidos + optional retention columns */
export function downloadSriImportTemplate(): void {
  const headers = [
    'RUC_EMISOR',
    'RAZON_SOCIAL_EMISOR',
    'TIPO_COMPROBANTE',
    'SERIE_COMPROBANTE',
    'CLAVE_ACCESO',
    'FECHA_EMISION',
    'IDENTIFICACION_RECEPTOR',
    'VALOR_SIN_IMPUESTOS',
    'IVA',
    'IMPORTE_TOTAL',
    'NUMERO_DOCUMENTO_MODIFICADO',
    'RETENCION_RENTA',
    'RETENCION_IVA',
  ];
  const sampleRows = [
    [
      '1790012345001',
      'DISTRIBUIDORA INDUSTRIAL DEL ECUADOR S.A.',
      'Factura',
      '001-002-000045210',
      '1311202601179001234500120010020000452101234567811',
      '13/11/2026',
      '1102919774001',
      '120.00',
      '18.00',
      '138.00',
      '',
      '0.00',
      '0.00',
    ],
    [
      '1790012345001',
      'DISTRIBUIDORA INDUSTRIAL DEL ECUADOR S.A.',
      'Notas de Crédito',
      '001-002-000001120',
      '1411202604179001234500120010020000011201234567812',
      '14/11/2026',
      '1102919774001',
      '20.00',
      '3.00',
      '23.00',
      '001-002-000045210',
      '0.00',
      '0.00',
    ],
    [
      '1792145689001',
      'CONSTRUCTORA ANDINA DEL LITORAL S.A.',
      'Comprobante de Retención',
      '001-001-000008941',
      '1511202607179214568900120010010000089411234567813',
      '15/11/2026',
      '1102919774001',
      '0.00',
      '0.00',
      '4.50',
      '001-020-000079058',
      '1.71',
      '2.79',
    ],
  ];

  const csv =
    '\uFEFF' + [headers.join(','), ...sampleRows.map((r) => r.join(','))].join('\r\n');
  downloadTextFile('Plantilla_SRI_Recibidos.csv', csv, 'text/csv;charset=utf-8');
}

export function exportReceivedCsv(records: ComprobanteRecibido[], filename: string): void {
  const headers = [
    'Fecha Emisión',
    'Tipo',
    'RUC Emisor',
    'Razón Social Emisor',
    'Serie / Número',
    'Clave de Acceso',
    'Identificación Receptor',
    'Subtotal sin Imp.',
    'IVA',
    'Importe Total',
    'Doc. Modificado / Sustento',
    'Ret. Renta',
    'Ret. IVA',
  ];
  const rows = records.map((r) => [
    r.fechaEmision,
    r.tipo,
    `'${r.rucEmisor}`,
    `"${r.razonSocialEmisor.replace(/"/g, '""')}"`,
    r.numeroComprobante,
    `'${r.claveAcceso}`,
    `'${r.identificacionReceptor}`,
    r.valorSinImpuestos.toFixed(2),
    r.iva.toFixed(2),
    r.importeTotal.toFixed(2),
    r.numDocModificado || '',
    r.valorRetencionRenta.toFixed(2),
    r.valorRetencionIva.toFixed(2),
  ]);
  const csv =
    '\uFEFF' + [headers.join(','), ...rows.map((row) => row.join(','))].join('\r\n');
  downloadTextFile(filename, csv, 'text/csv;charset=utf-8');
}
