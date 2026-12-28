import type {
  Client,
  Comprobante,
  ComprobanteRecibido,
  IssuerConfig,
} from '../types/sri';
import type { SriBatchFetchItem } from './cloudApi';
import {
  normalizeComprobanteRecord,
  normalizeEcuadorId,
} from './sri';
import { classifyReceptorId, parseSriXmlDocument } from './sriImportParser';
import { parseSalesXmlDocument } from './sriSalesImportParser';

export interface ExtractedClaveInfo {
  clave: string;
  codDoc: string;
  tipoLabel: string;
  rucEmisor: string;
  ambiente: '1' | '2';
  serie: string;
  fechaEmisionISO: string;
}

export interface OtherDownloadedXml {
  clave: string;
  codDoc: string;
  tipoLabel: string;
  rucEmisor: string;
  serie: string;
  fechaEmisionISO: string;
  xml: string;
}

const COD_DOC_LABELS: Record<string, string> = {
  '01': 'Factura',
  '03': 'Liquidación de compra',
  '04': 'Nota de crédito',
  '05': 'Nota de débito',
  '06': 'Guía de remisión',
  '07': 'Retención',
};

export function getCodDocLabel(codDoc: string): string {
  return COD_DOC_LABELS[codDoc] || `Doc. ${codDoc}`;
}

export function parseClaveInfo(clave: string): ExtractedClaveInfo {
  const dd = clave.slice(0, 2);
  const mm = clave.slice(2, 4);
  const yyyy = clave.slice(4, 8);
  const codDoc = clave.slice(8, 10);
  const rucEmisor = clave.slice(10, 23);
  const ambiente: '1' | '2' = clave.charAt(23) === '1' ? '1' : '2';
  const estab = clave.slice(24, 27);
  const ptoEmi = clave.slice(27, 30);
  const sec = clave.slice(30, 39);
  const validDate =
    /^\d{4}$/.test(yyyy) &&
    Number(mm) >= 1 &&
    Number(mm) <= 12 &&
    Number(dd) >= 1 &&
    Number(dd) <= 31;
  return {
    clave,
    codDoc,
    tipoLabel: getCodDocLabel(codDoc),
    rucEmisor,
    ambiente,
    serie: `${estab}-${ptoEmi}-${sec}`,
    fechaEmisionISO: validDate ? `${yyyy}-${mm}-${dd}` : '',
  };
}

/** Extracts all unique valid 49-digit Claves de Acceso from SRI .txt / .csv / pasted text. */
export function extractClavesFromText(rawText: string): ExtractedClaveInfo[] {
  const seen = new Set<string>();
  const out: ExtractedClaveInfo[] = [];

  const matches = rawText.match(/(?<!\d)\d{49}(?!\d)/g) || [];
  for (const m of matches) {
    if (seen.has(m)) continue;
    seen.add(m);
    out.push(parseClaveInfo(m));
  }
  return out;
}

/** Reads one or more uploaded .txt / .csv / .tsv files (UTF-8 or ISO-8859-1) and extracts unique 49-digit claves. */
export async function extractClavesFromFiles(
  files: FileList | File[]
): Promise<{ claves: ExtractedClaveInfo[]; errors: string[] }> {
  const seen = new Set<string>();
  const claves: ExtractedClaveInfo[] = [];
  const errors: string[] = [];

  for (const file of Array.from(files)) {
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    if (!['txt', 'csv', 'tsv'].includes(ext)) {
      errors.push(`${file.name}: formato no compatible. Sube archivos .txt, .csv o .tsv del SRI.`);
      continue;
    }
    try {
      const buf = await file.arrayBuffer();
      let text = new TextDecoder('utf-8').decode(buf);
      if (text.includes('\uFFFD')) {
        text = new TextDecoder('iso-8859-1').decode(buf);
      }
      const found = extractClavesFromText(text);
      if (found.length === 0) {
        errors.push(`${file.name}: no se encontraron claves de acceso de 49 dígitos.`);
        continue;
      }
      for (const info of found) {
        if (!seen.has(info.clave)) {
          seen.add(info.clave);
          claves.push(info);
        }
      }
    } catch {
      errors.push(`${file.name}: no se pudo leer el archivo.`);
    }
  }

  return { claves, errors };
}

export interface ClassifiedXmlResult {
  bucket: 'venta' | 'recibido' | 'cedula' | 'otro' | 'invalido';
  venta?: Comprobante;
  cliente?: Client;
  recibido?: ComprobanteRecibido;
  otro?: OtherDownloadedXml;
}

/** Classifies a downloaded SRI XML document into issued sales, received purchases/retentions, or other XML types. */
export function classifyAndParseDownloadedXml(
  item: SriBatchFetchItem,
  issuer: IssuerConfig
): ClassifiedXmlResult {
  const xmlText = item.autorizacionXml || item.comprobanteXml || '';
  if (!xmlText) return { bucket: 'invalido' };

  const info = parseClaveInfo(item.clave);
  const workspaceRuc = normalizeEcuadorId(issuer.ruc || '');
  const isEmittedByMe = Boolean(workspaceRuc) && info.rucEmisor === workspaceRuc;

  // 1. Issued Factura (01) or Nota de Crédito (04)
  if (isEmittedByMe && (info.codDoc === '01' || info.codDoc === '04')) {
    const parsedSale = parseSalesXmlDocument(xmlText, issuer);
    if (!parsedSale) return { bucket: 'invalido' };
    const normalizedSale = normalizeComprobanteRecord({
      ...parsedSale,
      claveAcceso: item.clave,
      numeroAutorizacion: item.numeroAutorizacion || item.clave,
      fechaAutorizacionISO: item.fechaAutorizacion || parsedSale.fechaAutorizacionISO,
      sriEstado: 'AUTORIZADA' as const,
      sriXmlFirmado: item.comprobanteXml || parsedSale.sriXmlFirmado,
      sriXmlAutorizado: item.autorizacionXml || parsedSale.sriXmlAutorizado,
    });
    const buyerId = normalizeEcuadorId(normalizedSale.comprador.identificacion);
    const cliente: Client | undefined =
      buyerId && buyerId !== '9999999999999'
        ? {
            id: `cli-sri-${buyerId}`,
            tipoIdentificacion: normalizedSale.comprador.tipoIdentificacion,
            identificacion: buyerId,
            razonSocial: normalizedSale.comprador.razonSocial,
            direccion: normalizedSale.comprador.direccion,
            telefono: normalizedSale.comprador.telefono,
            celular: normalizedSale.comprador.celular,
            email: normalizedSale.comprador.email,
            provincia: normalizedSale.comprador.provincia,
            ciudad: normalizedSale.comprador.ciudad,
            plaza: normalizedSale.comprador.plaza,
          }
        : undefined;
    return { bucket: 'venta', venta: normalizedSale, cliente };
  }

  // 2. Received purchases (01, 03), NC (04), ND (05), and Retenciones (07)
  if (!isEmittedByMe && ['01', '03', '04', '05', '07'].includes(info.codDoc)) {
    const rec = parseSriXmlDocument(xmlText, `SRI_WS_${info.serie}.xml`);
    if (!rec) return { bucket: 'invalido' };
    const enriched: ComprobanteRecibido = {
      ...rec,
      claveAcceso: item.clave,
      rucEmisor: normalizeEcuadorId(rec.rucEmisor || info.rucEmisor),
      identificacionReceptor: normalizeEcuadorId(rec.identificacionReceptor),
      fechaAutorizacion: item.fechaAutorizacion || rec.fechaAutorizacion,
    };
    if (classifyReceptorId(enriched.identificacionReceptor) === 'RUC') {
      return { bucket: 'recibido', recibido: enriched };
    }
    return { bucket: 'cedula', recibido: enriched };
  }

  // 3. Guías de Remisión (06), Retenciones emitidas (07), or other valid XMLs
  return {
    bucket: 'otro',
    otro: {
      clave: item.clave,
      codDoc: info.codDoc,
      tipoLabel: info.tipoLabel,
      rucEmisor: info.rucEmisor,
      serie: info.serie,
      fechaEmisionISO: info.fechaEmisionISO,
      xml: xmlText,
    },
  };
}
