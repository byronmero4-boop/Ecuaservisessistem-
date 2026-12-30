import * as XLSX from 'xlsx';
import {
  ComprobanteRecibido,
  TIPOS_RECIBIDOS_LABELS,
  TipoComprobanteRecibido,
} from '../types/sri';
import { isoToSriDate, round2 } from './sri';
import {
  CREDITO_TRIBUTARIO_SUSTENTOS,
  hasDerechoCreditoTributario,
  resolveSustentoTributario,
} from './sriTax';

export interface AtsCatalogEntry {
  code: string;
  label: string;
  tipo: 'CREDITO IVA' | 'COSTO / GASTO';
  detail: string;
}

export const ATS_SUSTENTO_CATALOG: AtsCatalogEntry[] = [
  {
    code: '01',
    label: 'Crédito tributario para declaración de IVA',
    tipo: 'CREDITO IVA',
    detail: 'Compras/servicios con derecho a crédito tributario IVA (F104 cas. 500/520)',
  },
  {
    code: '02',
    label: 'Costo o gasto para declaración de IR (sin crédito IVA)',
    tipo: 'COSTO / GASTO',
    detail: 'Costo o gasto sin derecho a crédito IVA — incluye Notas de Venta RIMPE (F104 cas. 501/521)',
  },
  {
    code: '03',
    label: 'Activo fijo — Crédito tributario para IVA',
    tipo: 'CREDITO IVA',
    detail: 'Compra de activos fijos con derecho a crédito tributario IVA',
  },
  {
    code: '04',
    label: 'Activo fijo — Costo o gasto para IR (sin crédito IVA)',
    tipo: 'COSTO / GASTO',
    detail: 'Compra de activos fijos sin derecho a crédito tributario IVA',
  },
  {
    code: '05',
    label: 'Liquidación gastos de viaje, hospedaje y alimentación',
    tipo: 'COSTO / GASTO',
    detail: 'Gastos a nombre de empleados/directivos deducibles de IR',
  },
  {
    code: '06',
    label: 'Inventario — Crédito tributario para IVA',
    tipo: 'CREDITO IVA',
    detail: 'Mercadería o materia prima para inventario con crédito tributario IVA',
  },
  {
    code: '07',
    label: 'Inventario — Costo o gasto para IR (sin crédito IVA)',
    tipo: 'COSTO / GASTO',
    detail: 'Mercadería o materia prima para inventario sin crédito tributario IVA',
  },
  {
    code: '08',
    label: 'Valor pagado para solicitar reembolso de gasto',
    tipo: 'CREDITO IVA',
    detail: 'Operaciones de reembolso de gasto (intermediario)',
  },
  {
    code: '09',
    label: 'Reembolso por siniestros',
    tipo: 'CREDITO IVA',
    detail: 'Adquisiciones por reembolso de siniestros',
  },
  {
    code: '00',
    label: 'Casos especiales / No sustenta crédito tributario',
    tipo: 'COSTO / GASTO',
    detail: 'No aplica a crédito tributario ni gasto regular',
  },
];

export const ATS_FORMA_PAGO_CATALOG: { code: string; label: string; short: string }[] = [
  { code: '01', label: 'Sin utilización del sistema financiero (Efectivo / caja)', short: 'Efectivo' },
  { code: '20', label: 'Otros con utilización del sistema financiero (Transferencia / cheque)', short: 'Transferencia / Sist. Fin.' },
  { code: '16', label: 'Tarjeta de débito', short: 'Tarjeta de débito' },
  { code: '19', label: 'Tarjeta de crédito', short: 'Tarjeta de crédito' },
  { code: '15', label: 'Compensación de deudas', short: 'Compensación' },
  { code: '17', label: 'Dinero electrónico', short: 'Dinero electrónico' },
  { code: '18', label: 'Tarjeta prepago', short: 'Tarjeta prepago' },
  { code: '21', label: 'Endoso de títulos', short: 'Endoso de títulos' },
];

const VALID_SUSTENTO_CODES = new Set(ATS_SUSTENTO_CATALOG.map((s) => s.code));
const VALID_FORMA_PAGO_CODES = new Set(ATS_FORMA_PAGO_CATALOG.map((f) => f.code));
const PURCHASE_TYPES = new Set<TipoComprobanteRecibido>(['01', '02', '03', '04', '05']);

export function getSustentoInfo(code?: string): AtsCatalogEntry | undefined {
  const clean = String(code || '').trim().padStart(2, '0').slice(-2);
  return ATS_SUSTENTO_CATALOG.find((s) => s.code === clean);
}

export function getFormaPagoShort(code?: string): string {
  const clean = String(code || '').trim().padStart(2, '0').slice(-2);
  return ATS_FORMA_PAGO_CATALOG.find((f) => f.code === clean)?.short || (code ? `Pago ${code}` : 'Sin definir');
}

function getSplitBases(r: ComprobanteRecibido): { base0: number; baseGrav: number } {
  const hasSplit = r.baseIva0 !== undefined || r.baseIvaGravada !== undefined;
  return {
    base0: round2(hasSplit ? r.baseIva0 || 0 : r.iva > 0 ? 0 : r.valorSinImpuestos),
    baseGrav: round2(hasSplit ? r.baseIvaGravada || 0 : r.iva > 0 ? r.valorSinImpuestos : 0),
  };
}

function setStringCell(ws: XLSX.WorkSheet, row: number, col: number, value: string): void {
  const addr = XLSX.utils.encode_cell({ r: row, c: col });
  ws[addr] = { t: 's', v: value, z: '@' };
}

export function exportPurchasesAtsExcel(
  records: ComprobanteRecibido[],
  filename: string
): number {
  const purchases = records
    .filter((r) => PURCHASE_TYPES.has(r.tipo))
    .sort((a, b) => (a.fechaEmision < b.fechaEmision ? 1 : -1));

  const headers = [
    'ID',
    'FECHA_EMISION',
    'TIPO_DOC',
    'TIPO_NOMBRE',
    'NUM_COMPROBANTE',
    'RUC_PROVEEDOR',
    'RAZON_SOCIAL_PROVEEDOR',
    'CLAVE_ACCESO_AUT',
    'BASE_0',
    'BASE_GRAVADA',
    'IVA',
    'TOTAL',
    'CLASIFICACION',
    'COD_SUSTENTO',
    'COD_FORMA_PAGO',
    'FORMA_PAGO_DESC',
    'DOC_MODIFICADO',
    'OBSERVACION',
  ];

  const rows: (string | number)[][] = [headers];
  for (const r of purchases) {
    const { base0, baseGrav } = getSplitBases(r);
    const sustento = resolveSustentoTributario(r);
    const isCT = hasDerechoCreditoTributario(r);
    const formaPago = (r.formaPago || '20').trim().padStart(2, '0').slice(-2);
    rows.push([
      r.id,
      isoToSriDate(r.fechaEmision),
      r.tipo,
      TIPOS_RECIBIDOS_LABELS[r.tipo] || r.tipo,
      r.numeroComprobante,
      r.rucEmisor,
      r.razonSocialEmisor,
      r.numeroAutorizacion || r.claveAcceso || '',
      base0,
      baseGrav,
      round2(r.iva),
      round2(r.importeTotal),
      isCT ? 'CREDITO IVA' : 'COSTO / GASTO',
      sustento,
      formaPago,
      getFormaPagoShort(formaPago),
      r.numDocModificado || '',
      r.observacion || '',
    ]);
  }

  const ws = XLSX.utils.aoa_to_sheet(rows);

  // Preserve leading zeros and 49-digit authorization keys as literal text cells
  const textCols = [0, 1, 2, 4, 5, 7, 13, 14, 16];
  for (let rIdx = 1; rIdx <= purchases.length; rIdx++) {
    for (const cIdx of textCols) {
      const val = String(rows[rIdx][cIdx] ?? '');
      setStringCell(ws, rIdx, cIdx, val);
    }
  }

  ws['!cols'] = [
    { wch: 18 }, // ID
    { wch: 13 }, // FECHA
    { wch: 9 },  // TIPO_DOC
    { wch: 20 }, // TIPO_NOMBRE
    { wch: 19 }, // NUM_COMPROBANTE
    { wch: 15 }, // RUC_PROVEEDOR
    { wch: 34 }, // RAZON_SOCIAL
    { wch: 24 }, // CLAVE_ACCESO_AUT
    { wch: 11 }, // BASE_0
    { wch: 13 }, // BASE_GRAVADA
    { wch: 10 }, // IVA
    { wch: 11 }, // TOTAL
    { wch: 16 }, // CLASIFICACION
    { wch: 14 }, // COD_SUSTENTO
    { wch: 16 }, // COD_FORMA_PAGO
    { wch: 24 }, // FORMA_PAGO_DESC
    { wch: 19 }, // DOC_MODIFICADO
    { wch: 30 }, // OBSERVACION
  ];

  // Auto-filter on header row
  ws['!autofilter'] = { ref: `A1:R${Math.max(1, purchases.length + 1)}` };

  // Second sheet: SRI Reference Catalog & Instructions
  const guideRows: (string | number)[][] = [
    ['GUÍA RÁPIDA — CLASIFICACIÓN DE COMPRAS PARA ATS Y F104 (ECUADOR)'],
    ['1. Edita únicamente las columnas: CLASIFICACION, COD_SUSTENTO, COD_FORMA_PAGO, DOC_MODIFICADO y OBSERVACION.'],
    ['2. No borres ni modifiques las columnas ID, NUM_COMPROBANTE ni RUC_PROVEEDOR para que el sistema reconozca cada compra.'],
    ['3. Guarda el archivo en formato .xlsx y súbelo en Compras o Cruce SRI → botón "Excel ATS".'],
    [''],
    ['CÓDIGOS DE SUSTENTO TRIBUTARIO ATS (columna COD_SUSTENTO)'],
    ['COD_SUSTENTO', 'CLASIFICACION', 'DESCRIPCION', 'DETALLE'],
    ...ATS_SUSTENTO_CATALOG.map((s) => [s.code, s.tipo, s.label, s.detail]),
    [''],
    ['CÓDIGOS DE FORMA DE PAGO ATS (columna COD_FORMA_PAGO)'],
    ['COD_FORMA_PAGO', 'NOMBRE CORTO', 'DESCRIPCION OFICIAL SRI', ''],
    ...ATS_FORMA_PAGO_CATALOG.map((f) => [f.code, f.short, f.label, '']),
  ];
  const wsGuide = XLSX.utils.aoa_to_sheet(guideRows);
  for (let i = 7; i < 7 + ATS_SUSTENTO_CATALOG.length; i++) {
    setStringCell(wsGuide, i, 0, String(guideRows[i][0]));
  }
  const fpStart = 7 + ATS_SUSTENTO_CATALOG.length + 3;
  for (let i = fpStart; i < fpStart + ATS_FORMA_PAGO_CATALOG.length; i++) {
    setStringCell(wsGuide, i, 0, String(guideRows[i][0]));
  }
  wsGuide['!cols'] = [{ wch: 16 }, { wch: 24 }, { wch: 48 }, { wch: 52 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Compras_ATS');
  XLSX.utils.book_append_sheet(wb, wsGuide, 'Catalogos_SRI');
  XLSX.writeFile(wb, filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`);

  return purchases.length;
}

function normHeader(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function getField(row: Record<string, string>, aliases: string[]): string {
  for (const key of aliases) {
    if (key in row && row[key] !== undefined && row[key] !== null) {
      return String(row[key]).trim();
    }
  }
  return '';
}

function normalizeSerie(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const m = trimmed.match(/^(\d{1,3})-(\d{1,3})-(\d{1,9})$/);
  if (m) {
    return `${m[1].padStart(3, '0')}-${m[2].padStart(3, '0')}-${m[3].padStart(9, '0')}`;
  }
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 15) {
    return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6, 15)}`;
  }
  return trimmed;
}

function parseClasificacionIntent(raw: string): 'CREDITO' | 'GASTO' | null {
  const clean = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();
  if (!clean) return null;
  if (
    clean.includes('SIN CREDITO') ||
    clean.includes('GASTO') ||
    clean.includes('COSTO') ||
    clean === 'IR' ||
    clean === 'NO'
  ) {
    return 'GASTO';
  }
  if (clean.includes('CREDITO') || clean === 'CT' || clean === 'IVA' || clean === 'SI') {
    return 'CREDITO';
  }
  return null;
}

function parseSustentoCode(raw: string): string | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  const m = trimmed.match(/^(\d{1,2})\b/);
  if (!m) return null;
  const code = m[1].padStart(2, '0');
  return VALID_SUSTENTO_CODES.has(code) ? code : null;
}

function parseFormaPagoCode(rawCode: string, rawDesc: string): string | null {
  const codeTrim = String(rawCode || '').trim();
  if (codeTrim) {
    const m = codeTrim.match(/^(\d{1,2})\b/);
    if (m) {
      const code = m[1].padStart(2, '0');
      if (VALID_FORMA_PAGO_CODES.has(code)) return code;
    }
  }
  const combined = `${rawCode} ${rawDesc}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  if (!combined) return null;
  if (combined.includes('efectivo') || combined.includes('caja') || combined.includes('sin utilizacion')) {
    return '01';
  }
  if (combined.includes('debito')) return '16';
  if (combined.includes('credito') || combined.includes('tc')) return '19';
  if (
    combined.includes('transfer') ||
    combined.includes('banco') ||
    combined.includes('cheque') ||
    combined.includes('deposito') ||
    combined.includes('sist')
  ) {
    return '20';
  }
  if (combined.includes('compensacion')) return '15';
  if (combined.includes('dinero electronico')) return '17';
  if (combined.includes('prepago')) return '18';
  if (combined.includes('endoso')) return '21';
  return null;
}

export interface AtsExcelUpdateItem {
  original: ComprobanteRecibido;
  updated: ComprobanteRecibido;
  prevSustento: string;
  nextSustento: string;
  prevFormaPago: string;
  nextFormaPago: string;
  sustentoChanged: boolean;
  formaPagoChanged: boolean;
  otherChanged: boolean;
  warning?: string;
}

export interface AtsExcelParseResult {
  updates: AtsExcelUpdateItem[];
  unchangedCount: number;
  unmatchedRows: { rowNum: number; label: string; reason: string }[];
  invalidRows: { rowNum: number; label: string; reason: string }[];
  summary: {
    totalRows: number;
    toUpdateCount: number;
    creditoCount: number;
    gastoCount: number;
    formaPagoChangedCount: number;
  };
}

export async function parsePurchasesAtsExcel(
  file: File,
  existingRecibidos: ComprobanteRecibido[]
): Promise<AtsExcelParseResult> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array', raw: false });
  const sheetName =
    wb.SheetNames.find((n) => normHeader(n).includes('compras')) || wb.SheetNames[0];
  if (!sheetName) {
    throw new Error('El archivo Excel no contiene hojas válidas.');
  }
  const ws = wb.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json<string[]>(ws, { header: 1, defval: '', raw: false });
  if (matrix.length < 2) {
    throw new Error('El archivo no contiene filas de compras para actualizar.');
  }

  // Locate header row (handles optional title rows)
  let headerIdx = 0;
  for (let i = 0; i < Math.min(10, matrix.length); i++) {
    const joined = matrix[i].map((c) => normHeader(String(c))).join('|');
    if (
      joined.includes('num_comprobante') ||
      joined.includes('cod_sustento') ||
      joined.includes('numero') ||
      joined.includes('ruc_proveedor')
    ) {
      headerIdx = i;
      break;
    }
  }

  const headers = matrix[headerIdx].map((h) => normHeader(String(h)));
  const purchases = existingRecibidos.filter((r) => PURCHASE_TYPES.has(r.tipo));

  const byId = new Map<string, ComprobanteRecibido>();
  const byAuth = new Map<string, ComprobanteRecibido>();
  const byTipoRucNum = new Map<string, ComprobanteRecibido>();
  const byRucNum = new Map<string, ComprobanteRecibido>();
  const byNumList = new Map<string, ComprobanteRecibido[]>();

  for (const r of purchases) {
    byId.set(r.id.trim(), r);
    const auth = (r.numeroAutorizacion || r.claveAcceso || '').replace(/\D/g, '');
    if (auth.length >= 10) byAuth.set(auth, r);
    const ruc = r.rucEmisor.replace(/\D/g, '');
    const num = normalizeSerie(r.numeroComprobante);
    byTipoRucNum.set(`${r.tipo}|${ruc}|${num}`, r);
    byRucNum.set(`${ruc}|${num}`, r);
    const arr = byNumList.get(num) || [];
    arr.push(r);
    byNumList.set(num, arr);
  }

  const updates: AtsExcelUpdateItem[] = [];
  const seenTargetIds = new Set<string>();
  let unchangedCount = 0;
  const unmatchedRows: { rowNum: number; label: string; reason: string }[] = [];
  const invalidRows: { rowNum: number; label: string; reason: string }[] = [];

  for (let i = headerIdx + 1; i < matrix.length; i++) {
    const rawRow = matrix[i];
    if (!rawRow || rawRow.every((cell) => !String(cell ?? '').trim())) continue;
    const obj: Record<string, string> = {};
    headers.forEach((h, cIdx) => {
      if (h) obj[h] = String(rawRow[cIdx] ?? '').trim();
    });

    const rowNum = i + 1;
    const idVal = getField(obj, ['id', 'id_interno']);
    const tipoVal = getField(obj, ['tipo_doc', 'tipo', 'cod_doc']).replace(/\D/g, '').padStart(2, '0');
    const numVal = normalizeSerie(
      getField(obj, ['num_comprobante', 'numero_comprobante', 'numero', 'serie_comprobante', 'comprobante'])
    );
    const rucVal = getField(obj, ['ruc_proveedor', 'ruc_emisor', 'ruc']).replace(/\D/g, '');
    const authVal = getField(obj, ['clave_acceso_aut', 'clave_acceso', 'autorizacion', 'numero_autorizacion']).replace(/\D/g, '');
    const rowLabel = numVal || rucVal || idVal || `Fila ${rowNum}`;

    // Match existing record
    let target: ComprobanteRecibido | undefined;
    if (idVal) target = byId.get(idVal);
    if (!target && authVal.length >= 10) target = byAuth.get(authVal);
    if (!target && tipoVal && rucVal && numVal) target = byTipoRucNum.get(`${tipoVal}|${rucVal}|${numVal}`);
    if (!target && rucVal && numVal) target = byRucNum.get(`${rucVal}|${numVal}`);
    if (!target && numVal) {
      const candidates = byNumList.get(numVal) || [];
      if (candidates.length === 1) target = candidates[0];
    }

    if (!target) {
      unmatchedRows.push({
        rowNum,
        label: rowLabel,
        reason: 'No coincide con ninguna compra registrada en el sistema.',
      });
      continue;
    }
    if (seenTargetIds.has(target.id)) {
      continue;
    }
    seenTargetIds.add(target.id);

    const prevSustento = resolveSustentoTributario(target);
    const prevFormaPago = (target.formaPago || '20').trim().padStart(2, '0').slice(-2);

    const rawSustento = getField(obj, [
      'cod_sustento',
      'sustento_tributario',
      'sustento',
      'codigo_sustento',
    ]);
    const rawClasif = getField(obj, [
      'clasificacion',
      'tratamiento_iva',
      'credito_o_gasto',
      'tipo_compra',
      'destino',
    ]);
    const rawFpCode = getField(obj, [
      'cod_forma_pago',
      'forma_pago',
      'codigo_forma_pago',
      'forma_de_pago',
    ]);
    const rawFpDesc = getField(obj, ['forma_pago_desc', 'descripcion_forma_pago']);
    const rawDocMod = getField(obj, ['doc_modificado', 'num_doc_modificado']);
    const rawObs = getField(obj, ['observacion', 'notas', 'detalle']);

    // Validate sustento code if provided
    let parsedSustento: string | null = null;
    if (rawSustento) {
      parsedSustento = parseSustentoCode(rawSustento);
      if (!parsedSustento) {
        invalidRows.push({
          rowNum,
          label: target.numeroComprobante,
          reason: `Código de sustento inválido ("${rawSustento}"). Usa 01, 02, 03, 04, 05, 06, 07, 08, 09 o 00.`,
        });
        continue;
      }
    }

    const intent = parseClasificacionIntent(rawClasif);
    let nextSustento = prevSustento;
    const explicitSustentoChanged = Boolean(parsedSustento && parsedSustento !== prevSustento);

    if (explicitSustentoChanged && parsedSustento) {
      nextSustento = parsedSustento;
    } else if (intent === 'GASTO') {
      const candidate = parsedSustento || prevSustento;
      if (CREDITO_TRIBUTARIO_SUSTENTOS.has(candidate)) {
        nextSustento = candidate === '06' ? '07' : candidate === '03' ? '04' : '02';
      } else {
        nextSustento = candidate;
      }
    } else if (intent === 'CREDITO') {
      const candidate = parsedSustento || prevSustento;
      if (!CREDITO_TRIBUTARIO_SUSTENTOS.has(candidate)) {
        nextSustento = candidate === '07' ? '06' : candidate === '04' ? '03' : '01';
      } else {
        nextSustento = candidate;
      }
    } else if (parsedSustento) {
      nextSustento = parsedSustento;
    }

    let warning: string | undefined;
    if (target.tipo === '02' && CREDITO_TRIBUTARIO_SUSTENTOS.has(nextSustento)) {
      nextSustento = nextSustento === '06' ? '07' : nextSustento === '03' ? '04' : '02';
      warning = 'Nota de venta RIMPE ajustada a costo/gasto (no sustenta crédito tributario IVA).';
    }

    // Validate forma de pago if provided
    let nextFormaPago = prevFormaPago;
    if (rawFpCode || rawFpDesc) {
      const parsedFp = parseFormaPagoCode(rawFpCode, rawFpDesc);
      if (!parsedFp && rawFpCode) {
        invalidRows.push({
          rowNum,
          label: target.numeroComprobante,
          reason: `Código de forma de pago inválido ("${rawFpCode}"). Usa 01, 20, 16, 19, 15, 17, 18 o 21.`,
        });
        continue;
      }
      if (parsedFp) {
        nextFormaPago = parsedFp;
      }
    }

    const nextDocMod = rawDocMod ? normalizeSerie(rawDocMod) : target.numDocModificado || '';
    const prevDocMod = target.numDocModificado || '';
    const hasObsCol = headers.some((h) => h === 'observacion' || h === 'notas' || h === 'detalle');
    const nextObs = hasObsCol ? rawObs : target.observacion || '';
    const prevObs = target.observacion || '';

    const sustentoChanged = nextSustento !== prevSustento;
    const formaPagoChanged = nextFormaPago !== prevFormaPago;
    const docModChanged = Boolean(rawDocMod) && nextDocMod !== prevDocMod;
    const obsChanged = hasObsCol && nextObs !== prevObs;
    const otherChanged = docModChanged || obsChanged;

    if (!sustentoChanged && !formaPagoChanged && !otherChanged) {
      unchangedCount += 1;
      continue;
    }

    const updated: ComprobanteRecibido = {
      ...target,
      sustentoTributario: nextSustento,
      formaPago: nextFormaPago,
      ...(docModChanged ? { numDocModificado: nextDocMod } : {}),
      ...(hasObsCol ? { observacion: nextObs || undefined } : {}),
    };

    updates.push({
      original: target,
      updated,
      prevSustento,
      nextSustento,
      prevFormaPago,
      nextFormaPago,
      sustentoChanged,
      formaPagoChanged,
      otherChanged,
      warning,
    });
  }

  let creditoCount = 0;
  let gastoCount = 0;
  let formaPagoChangedCount = 0;
  for (const u of updates) {
    if (CREDITO_TRIBUTARIO_SUSTENTOS.has(u.nextSustento)) creditoCount += 1;
    else gastoCount += 1;
    if (u.formaPagoChanged) formaPagoChangedCount += 1;
  }

  return {
    updates,
    unchangedCount,
    unmatchedRows,
    invalidRows,
    summary: {
      totalRows: matrix.length - (headerIdx + 1),
      toUpdateCount: updates.length,
      creditoCount,
      gastoCount,
      formaPagoChangedCount,
    },
  };
}
