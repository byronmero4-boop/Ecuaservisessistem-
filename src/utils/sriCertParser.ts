import type { EstablecimientoSRI, IssuerConfig } from '../types/sri';
import { cleanNombreComercial, padLeft } from './sri';

export interface PdfTextToken {
  x: number;
  y: number;
  str: string;
}

export interface ParsedSriRucCertificate {
  kind: 'RUC';
  ruc: string;
  razonSocial: string;
  estadoRuc: string;
  regimenTributario: string;
  contribuyenteRimpe: IssuerConfig['contribuyenteRimpe'];
  obligadoContabilidad: 'SI' | 'NO';
  tipoContribuyente: string;
  agenteRetencion: string;
  contribuyenteEspecial: string;
  provincia: string;
  ciudad: string;
  parroquia: string;
  direccion: string;
  email: string;
  telefono: string;
  actividadesEconomicas: string[];
  establecimientosAbiertos: number;
  establecimientosCerrados: number;
  obligacionesTributarias: string[];
  codigoVerificacion: string;
  fechaEmision?: string;
}

export interface ParsedSriEstablecimientoCertificate {
  kind: 'ESTABLECIMIENTO';
  ruc: string;
  razonSocial: string;
  codigo: string; // '001', '002', etc.
  estado: 'ABIERTO' | 'CERRADO';
  nombreComercial: string;
  tipoLugar: string;
  provincia: string;
  ciudad: string;
  parroquia: string;
  direccion: string;
  email: string;
  telefono: string;
  actividadesEconomicas: string[];
  codigoVerificacion: string;
  fechaEmision?: string;
}

export type ParsedSriCertificate =
  | ParsedSriRucCertificate
  | ParsedSriEstablecimientoCertificate;

interface PdfRow {
  y: number;
  tokens: PdfTextToken[];
  text: string;
}

function normalizeLabel(value: string): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function groupRows(tokens: PdfTextToken[]): PdfRow[] {
  const clean = tokens.filter((t) => t.str && t.str.trim().length > 0);
  const buckets = new Map<number, PdfTextToken[]>();
  for (const t of clean) {
    const yKey = Math.round(t.y / 4) * 4;
    let bucket = buckets.get(yKey);
    if (!bucket) {
      bucket = [];
      buckets.set(yKey, bucket);
    }
    bucket.push({ ...t, str: t.str.trim() });
  }
  return Array.from(buckets.entries())
    .sort((a, b) => b[0] - a[0])
    .map(([y, rowTokens]) => {
      const sorted = rowTokens.sort((a, b) => a.x - b.x);
      return {
        y,
        tokens: sorted,
        text: sorted.map((s) => s.str).join(' '),
      };
    });
}

function joinTokens(tokens: PdfTextToken[]): string {
  return tokens
    .sort((a, b) => a.x - b.x)
    .map((t) => t.str)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Finds a label token across rows and collects the text immediately below it within the same column */
function readColumnValueBelow(
  rows: PdfRow[],
  labelRegex: RegExp,
  columnEndOffset = 220,
  maxDeltaY = 34
): string {
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const matchToken = row.tokens.find((t) => labelRegex.test(normalizeLabel(t.str)));
    if (!matchToken) continue;

    // Determine column right bound by looking at the next label token on the same line
    const nextLabel = row.tokens.find((t) => t.x > matchToken.x + 15);
    const minX = matchToken.x - 18;
    const maxX = nextLabel ? nextLabel.x - 8 : matchToken.x + columnEndOffset;

    const candidateTokens: PdfTextToken[] = [];
    for (let j = i + 1; j < rows.length; j++) {
      const below = rows[j];
      const deltaY = row.y - below.y;
      if (deltaY < 4) continue;
      if (deltaY > maxDeltaY) break;
      const inCol = below.tokens.filter((t) => t.x >= minX && t.x <= maxX);
      if (inCol.length > 0) {
        candidateTokens.push(...inCol);
        break;
      }
    }
    if (candidateTokens.length > 0) {
      return joinTokens(candidateTokens);
    }
  }
  return '';
}

function readInlineSectionValue(fullText: string, regex: RegExp): string {
  const m = fullText.match(regex);
  return m?.[1]?.replace(/\s+/g, ' ').trim() || '';
}

function extractBulletsAfterHeading(rows: PdfRow[], headingRegex: RegExp, stopRegex: RegExp): string[] {
  const startIdx = rows.findIndex((r) => headingRegex.test(normalizeLabel(r.text)));
  if (startIdx < 0) return [];
  const items: string[] = [];
  let current = '';

  for (let i = startIdx + 1; i < rows.length; i++) {
    const txt = rows[i].text.trim();
    const norm = normalizeLabel(txt);
    if (stopRegex.test(norm)) break;
    if (/^[•·▪\-]\s*/.test(txt)) {
      if (current) items.push(current.replace(/\s+/g, ' ').trim());
      current = txt.replace(/^[•·▪\-]\s*/, '').trim();
    } else if (current) {
      // Skip the info-icon "i" footer line inside SRI PDFs
      if (norm === 'I') break;
      current += ' ' + txt;
    }
  }
  if (current) items.push(current.replace(/\s+/g, ' ').trim());
  return items.filter(Boolean);
}

function extractAddressBlock(rows: PdfRow[], startRegex: RegExp, stopRegex: RegExp): {
  provincia: string;
  ciudad: string;
  parroquia: string;
  direccion: string;
} {
  const startIdx = rows.findIndex((r) => startRegex.test(normalizeLabel(r.text)));
  if (startIdx < 0) {
    return { provincia: '', ciudad: '', parroquia: '', direccion: '' };
  }
  const blockLines: string[] = [];
  for (let i = startIdx + 1; i < rows.length; i++) {
    const norm = normalizeLabel(rows[i].text);
    if (stopRegex.test(norm)) break;
    blockLines.push(rows[i].text.trim());
  }
  const block = blockLines.join(' ').replace(/\s+/g, ' ').trim();
  const provincia = readInlineSectionValue(block, /Provincia:\s*(.+?)(?=\s+Cant[oó]n:|\s+Parroquia:|$)/i);
  const ciudad = readInlineSectionValue(block, /Cant[oó]n:\s*(.+?)(?=\s+Parroquia:|\s+Direcci[oó]n|$)/i);
  const parroquia = readInlineSectionValue(block, /Parroquia:\s*(.+?)(?=\s+Direcci[oó]n|\s+Calle:|$)/i);

  const dirMatch = block.match(/Direcci[oó]n\s+(.+)$/i);
  let direccion = '';
  if (dirMatch) {
    const rawDir = dirMatch[1].trim();
    const calle = readInlineSectionValue(rawDir, /Calle:\s*(.+?)(?=\s+N[uú]mero:|\s+Intersecci[oó]n:|\s+Referencia:|$)/i);
    const numero = readInlineSectionValue(rawDir, /N[uú]mero:\s*(.+?)(?=\s+Intersecci[oó]n:|\s+Referencia:|$)/i);
    const interseccion = readInlineSectionValue(rawDir, /Intersecci[oó]n:\s*(.+?)(?=\s+Referencia:|$)/i);
    if (calle) {
      const parts = [calle];
      if (numero && numero.toUpperCase() !== 'S/N') parts.push(numero);
      if (interseccion) parts.push(`Y ${interseccion}`);
      direccion = parts.join(' ').replace(/\s+/g, ' ').trim().toUpperCase();
    } else {
      direccion = rawDir.toUpperCase();
    }
  }

  return {
    provincia: provincia.toUpperCase(),
    ciudad: ciudad.toUpperCase(),
    parroquia: parroquia.toUpperCase(),
    direccion,
  };
}

function extractContactBlock(rows: PdfRow[]): { email: string; telefono: string } {
  const idx = rows.findIndex((r) => /MEDIOS DE CONTACTO/.test(normalizeLabel(r.text)));
  if (idx < 0) return { email: '', telefono: '' };
  const lines: string[] = [];
  for (let i = idx + 1; i < Math.min(idx + 4, rows.length); i++) {
    if (/ACTIVIDADES ECONOMICAS/.test(normalizeLabel(rows[i].text))) break;
    lines.push(rows[i].text);
  }
  const block = lines.join(' ').replace(/\s+/g, ' ');
  const emailMatch = block.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/);
  const telMatch = block.match(/Tel[eé]fono(?:\s+\w+)?:\s*([\d\s\-()+]{6,20})/i) ||
    block.match(/Celular:\s*([\d\s\-()+]{6,20})/i);
  return {
    email: emailMatch ? emailMatch[1].toLowerCase() : '',
    telefono: telMatch ? telMatch[1].trim() : '',
  };
}

function extractVerification(allRows: PdfRow[]): { codigo: string; fecha: string } {
  const full = allRows.map((r) => r.text).join('\n');
  const codMatch = full.match(/C[oó]digo de verificaci[oó]n:\s*([A-Z0-9]+)/i);
  const fechaMatch = full.match(/Fecha y hora de emisi[oó]n:\s*([^\n]+)/i);
  return {
    codigo: codMatch ? codMatch[1].trim().toUpperCase() : '',
    fecha: fechaMatch ? fechaMatch[1].trim() : '',
  };
}

function mapRimpe(regimenRaw: string): IssuerConfig['contribuyenteRimpe'] {
  const norm = normalizeLabel(regimenRaw);
  if (norm.includes('NEGOCIO POPULAR')) {
    return 'CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE';
  }
  if (norm.includes('RIMPE')) {
    return 'CONTRIBUYENTE RÉGIMEN RIMPE';
  }
  return '';
}

/** Pure parser operating on extracted PDF page tokens (testable in Node and browser). */
export function parseSriCertificateFromPages(pageTokens: PdfTextToken[][]): ParsedSriCertificate | null {
  if (!pageTokens.length) return null;
  const pagesRows = pageTokens.map((tokens) => groupRows(tokens));
  const page1 = pagesRows[0];
  const allRows = pagesRows.flat();
  const fullNorm = normalizeLabel(allRows.map((r) => r.text).join(' '));

  const isEstablecimiento =
    fullNorm.includes('ESTABLECIMIENTO REGISTRADO') ||
    fullNorm.includes('NUMERO DE ESTABLECIMIENTO');
  const isRuc =
    fullNorm.includes('REGISTRO UNICO DE CONTRIBUYENTES') ||
    fullNorm.includes('OBLIGACIONES TRIBUTARIAS');

  if (!isEstablecimiento && !isRuc) return null;

  const rucRaw = readColumnValueBelow(page1, /NUMERO RUC/) ||
    (fullNorm.match(/\b(\d{13})\b/)?.[1] || '');
  const ruc = rucRaw.replace(/\D/g, '').slice(0, 13);
  const razonSocial = readColumnValueBelow(page1, /(APELLIDOS Y NOMBRES|RAZON SOCIAL)/).toUpperCase();
  const contact = extractContactBlock(page1);
  const { codigo: codigoVerificacion, fecha: fechaEmision } = extractVerification(allRows);
  const actividadesEconomicas = extractBulletsAfterHeading(
    page1,
    /^ACTIVIDADES ECONOMICAS/,
    /^(ESTABLECIMIENTOS|OBLIGACIONES TRIBUTARIAS|CODIGO DE VERIFICACION|VALIDEZ DEL CERTIFICADO)/
  );

  if (isEstablecimiento && !fullNorm.includes('OBLIGACIONES TRIBUTARIAS')) {
    const numEstabRaw = readColumnValueBelow(page1, /NUMERO DE ESTABLECIMIENTO/);
    const numDigits = numEstabRaw.replace(/\D/g, '');
    const codigo = padLeft(numDigits || '1', 3);
    const estadoRaw = normalizeLabel(readColumnValueBelow(page1, /^ESTADO$/));
    const estado: 'ABIERTO' | 'CERRADO' = estadoRaw.includes('CERRAD') ? 'CERRADO' : 'ABIERTO';
    const nombreComercial = cleanNombreComercial(readColumnValueBelow(page1, /NOMBRE COMERCIAL/));
    const tipoLugar = readColumnValueBelow(page1, /TIPO LUGAR/).toUpperCase();
    const loc = extractAddressBlock(page1, /^UBICACION GEOGRAFICA/, /^MEDIOS DE CONTACTO/);

    return {
      kind: 'ESTABLECIMIENTO',
      ruc,
      razonSocial,
      codigo,
      estado,
      nombreComercial,
      tipoLugar,
      provincia: loc.provincia,
      ciudad: loc.ciudad,
      parroquia: loc.parroquia,
      direccion: loc.direccion,
      email: contact.email,
      telefono: contact.telefono,
      actividadesEconomicas,
      codigoVerificacion,
      fechaEmision,
    };
  }

  // RUC Certificate
  const estadoRuc = readColumnValueBelow(page1, /^ESTADO$/).toUpperCase() || 'ACTIVO';
  const regimenTributario = readColumnValueBelow(page1, /^REGIMEN$/).toUpperCase();
  const obligadoRaw = normalizeLabel(readColumnValueBelow(page1, /OBLIGADO A LLEVAR CONTABILIDAD/));
  const obligadoContabilidad: 'SI' | 'NO' = obligadoRaw.startsWith('SI') ? 'SI' : 'NO';
  const tipoContribuyente = readColumnValueBelow(page1, /^TIPO$/).toUpperCase();
  const agenteRaw = readColumnValueBelow(page1, /AGENTE DE RETENCION/).trim();
  const agenteRetencion =
    normalizeLabel(agenteRaw) === 'NO' || normalizeLabel(agenteRaw) === 'NO REGISTRA'
      ? ''
      : agenteRaw;
  const contribEspRaw = readColumnValueBelow(page1, /CONTRIBUYENTE ESPECIAL/).trim();
  const contribuyenteEspecial =
    normalizeLabel(contribEspRaw) === 'NO' || normalizeLabel(contribEspRaw) === 'NO REGISTRA'
      ? ''
      : contribEspRaw;

  const loc = extractAddressBlock(
    page1,
    /^UBICACION GEOGRAFICA/,
    /^MEDIOS DE CONTACTO/
  );

  const abiertosRaw = readColumnValueBelow(page1, /^ABIERTOS$/);
  const cerradosRaw = readColumnValueBelow(page1, /^CERRADOS$/);
  const establecimientosAbiertos = parseInt(abiertosRaw.replace(/\D/g, ''), 10) || 0;
  const establecimientosCerrados = parseInt(cerradosRaw.replace(/\D/g, ''), 10) || 0;

  const obligacionesTributarias = extractBulletsAfterHeading(
    page1,
    /^OBLIGACIONES TRIBUTARIAS/,
    /(NUMEROS DEL RUC ANTERIORES|LAS OBLIGACIONES TRIBUTARIAS REFLEJADAS|CODIGO DE VERIFICACION|1\/)/
  );

  return {
    kind: 'RUC',
    ruc,
    razonSocial,
    estadoRuc,
    regimenTributario,
    contribuyenteRimpe: mapRimpe(regimenTributario),
    obligadoContabilidad,
    tipoContribuyente,
    agenteRetencion,
    contribuyenteEspecial,
    provincia: loc.provincia,
    ciudad: loc.ciudad,
    parroquia: loc.parroquia,
    direccion: loc.direccion,
    email: contact.email,
    telefono: contact.telefono,
    actividadesEconomicas,
    establecimientosAbiertos,
    establecimientosCerrados,
    obligacionesTributarias,
    codigoVerificacion,
    fechaEmision,
  };
}

/** Browser wrapper that parses an uploaded SRI certificate PDF using pdfjs-dist. */
export async function parseSriCertificatePdf(file: File): Promise<ParsedSriCertificate | null> {
  const pdfjs = await import('pdfjs-dist');
  const workerModule = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = workerModule.default;

  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(arrayBuffer), verbosity: 0 });
  const doc = await loadingTask.promise;

  const pageTokens: PdfTextToken[][] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const tokens: PdfTextToken[] = [];
    for (const item of tc.items) {
      if ('str' in item && item.str.trim()) {
        tokens.push({
          x: item.transform[4],
          y: item.transform[5],
          str: item.str,
        });
      }
    }
    pageTokens.push(tokens);
  }

  return parseSriCertificateFromPages(pageTokens);
}

/** Builds a normalized list of establishments starting from legacy single-branch fields if needed */
export function getIssuerEstablecimientos(issuer: IssuerConfig): EstablecimientoSRI[] {
  if (issuer.establecimientos && issuer.establecimientos.length > 0) {
    return issuer.establecimientos;
  }
  return [
    {
      id: `est-${padLeft(issuer.establecimiento || '001', 3)}-${padLeft(issuer.puntoEmision || '001', 3)}`,
      codigo: padLeft(issuer.establecimiento || '001', 3),
      puntoEmision: padLeft(issuer.puntoEmision || '001', 3),
      nombreComercial: cleanNombreComercial(issuer.nombreComercial) || issuer.razonSocial,
      direccion: issuer.dirEstablecimiento || issuer.dirMatriz,
      provincia: issuer.provincia,
      ciudad: issuer.ciudad,
      estado: 'ABIERTO',
      secuencialFactura: issuer.secuencialFactura || 1,
      secuencialNotaCredito: issuer.secuencialNotaCredito || 1,
      telefono: issuer.telefono,
      email: issuer.email,
    },
  ];
}

/** Merges a parsed Establishment PDF into an existing list of establishments */
export function upsertEstablecimientoFromCert(
  current: EstablecimientoSRI[],
  cert: ParsedSriEstablecimientoCertificate
): EstablecimientoSRI[] {
  const codigo = padLeft(cert.codigo, 3);
  const existingIdx = current.findIndex((e) => padLeft(e.codigo, 3) === codigo);
  if (existingIdx >= 0) {
    return current.map((e, idx) =>
      idx === existingIdx
        ? {
            ...e,
            codigo,
            nombreComercial:
              cleanNombreComercial(cert.nombreComercial) || cleanNombreComercial(e.nombreComercial),
            direccion: cert.direccion || e.direccion,
            tipoLugar: cert.tipoLugar || e.tipoLugar,
            provincia: cert.provincia || e.provincia,
            ciudad: cert.ciudad || e.ciudad,
            parroquia: cert.parroquia || e.parroquia,
            estado: cert.estado,
            telefono: cert.telefono || e.telefono,
            email: cert.email || e.email,
            codigoVerificacion: cert.codigoVerificacion || e.codigoVerificacion,
          }
        : e
    );
  }
  return [
    ...current,
    {
      id: `est-${codigo}-001-${Date.now()}`,
      codigo,
      puntoEmision: '001',
      nombreComercial: cleanNombreComercial(cert.nombreComercial) || cert.razonSocial,
      direccion: cert.direccion,
      tipoLugar: cert.tipoLugar,
      provincia: cert.provincia,
      ciudad: cert.ciudad,
      parroquia: cert.parroquia,
      estado: cert.estado,
      secuencialFactura: 1,
      secuencialNotaCredito: 1,
      telefono: cert.telefono,
      email: cert.email,
      codigoVerificacion: cert.codigoVerificacion,
    },
  ].sort((a, b) => a.codigo.localeCompare(b.codigo) || a.puntoEmision.localeCompare(b.puntoEmision));
}
