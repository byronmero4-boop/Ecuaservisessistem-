import { and, asc, eq, gt, inArray, isNull, ne, sql } from 'drizzle-orm';
import { db, pool } from './index.ts';
import { getSchemaCapabilities } from './schemaCompat.ts';
import { fallbackGetConfig, isUndefinedTableError } from './platformFallbackStore.ts';
import {
  IvaAdjustmentRecord,
  RucMembershipRole,
  bodegas,
  clients,
  comercialDocs,
  comprobanteRetenciones,
  comprobantes,
  guiasRemision,
  inventarioMovimientos,
  ivaPeriodAdjustments,
  p12Vault,
  products,
  recibidos,
  rucAccounts,
  rucMemberships,
  sessions,
  users,
} from './schema.ts';
import { provisionTenantAccountingDefaults } from './accountingRepository.ts';
import {
  decryptVaultSecret,
  encryptVaultSecret,
  generateSessionToken,
  getVaultKeyVersion,
  hashServerPassword,
  hashSessionToken,
  passwordFingerprint,
  verifyPortfolioToken,
  verifyServerPassword,
} from '../lib/authCrypto.ts';
import { verifyP12BufferOnServer } from '../lib/p12Server.ts';
import {
  cleanNombreComercial,
  normalizeClave49OrNull,
  normalizeEstadoPago,
  normalizeEstadoSri,
  normalizePeriodoFiscalFromDate,
  normalizeSerieParts,
  onlyDigits,
  parseSafeDateISO,
  parseSafeTimestamp,
  toNumericString,
} from '../lib/sriValidators.ts';
import {
  buildDefaultNewAccountPlanConfig,
  isModulePermittedByPlan,
} from '../types/plans.ts';
import type {
  Client,
  Comprobante,
  ComprobanteRecibido,
  DocumentoComercial,
  InventarioMovimiento,
  IssuerConfig,
  P12CertificateInfo,
  Product,
} from '../types/sri.ts';

export type WorkspaceSliceName =
  | 'clients'
  | 'products'
  | 'comprobantes'
  | 'recibidos'
  | 'comercialDocs'
  | 'movimientos';

export interface WorkspaceSummary {
  ruc: string;
  razonSocial: string;
  nombreComercial: string;
  email: string;
  isDemo: boolean;
  role?: RucMembershipRole;
  userEmail?: string;
  certificate: P12CertificateInfo | null;
  createdAt: string;
  updatedAt: string;
}

export interface FullWorkspacePayload {
  summary: WorkspaceSummary;
  issuer: IssuerConfig;
  ivaAdjustments: Record<string, IvaAdjustmentRecord>;
  clients: Client[];
  products: Product[];
  comprobantes: Comprobante[];
  recibidos: ComprobanteRecibido[];
  comercialDocs: DocumentoComercial[];
  movimientos: InventarioMovimiento[];
}

export interface VerifiedSession {
  tokenHash: string;
  tokenFamilyId: string;
  rucAccountId: number;
  userId: number;
  email: string;
  role: RucMembershipRole;
  ruc: string;
  isDemo: boolean;
  isPortfolioOnly?: boolean;
}

export interface SessionMeta {
  ipAddress?: string | null;
  userAgent?: string | null;
}

const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14; // 14 days strict expiry
export const DEMO_RUC = '1102919774001';

type TxExecutor = Parameters<Parameters<typeof db.transaction>[0]>[0] | typeof db;

function sanitizeCertificate(cert: unknown): P12CertificateInfo | null {
  if (!cert || typeof cert !== 'object') return null;
  const raw = cert as Record<string, unknown>;
  const subjectName = typeof raw.subjectName === 'string' ? raw.subjectName.slice(0, 300) : '';
  const validTo = typeof raw.validTo === 'string' ? raw.validTo.slice(0, 80) : '';
  if (!subjectName || !validTo) return null;
  return {
    subjectName,
    issuerName: typeof raw.issuerName === 'string' ? raw.issuerName.slice(0, 300) : '',
    serialNumber: typeof raw.serialNumber === 'string' ? raw.serialNumber.slice(0, 120) : '',
    validFrom: typeof raw.validFrom === 'string' ? raw.validFrom.slice(0, 80) : '',
    validTo,
    rucDetected:
      typeof raw.rucDetected === 'string' ? raw.rucDetected.replace(/\D/g, '').slice(0, 13) : undefined,
    fileName: typeof raw.fileName === 'string' ? raw.fileName.slice(0, 200) : '',
    uploadedAt:
      typeof raw.uploadedAt === 'string' ? raw.uploadedAt.slice(0, 80) : new Date().toISOString(),
    hasStoredCredential: Boolean(raw.hasStoredCredential),
  };
}

/** Reads only non-sensitive .p12 metadata from p12_vault (with fallback for pre-migration DBs). */
async function getCertificateInfoFromVault(
  executor: TxExecutor,
  rucAccountId: number
): Promise<P12CertificateInfo | null> {
  const caps = await getSchemaCapabilities();

  if (caps.hasP12MetadataCols) {
    const rows = await executor
      .select({
        fileName: p12Vault.fileName,
        subjectName: p12Vault.subjectName,
        issuerName: p12Vault.issuerName,
        rucDetected: p12Vault.rucDetected,
        certSerial: p12Vault.certSerial,
        validFrom: p12Vault.validFrom,
        certNotAfter: p12Vault.certNotAfter,
        uploadedAt: p12Vault.uploadedAt,
        hasCipher: sql<boolean>`(${p12Vault.p12Ciphertext} <> '' AND ${p12Vault.passwordCiphertext} <> '')`,
      })
      .from(p12Vault)
      .where(eq(p12Vault.rucAccountId, rucAccountId))
      .limit(1);
    const row = rows[0];
    if (!row || !row.certNotAfter) return null;
    return {
      subjectName: row.subjectName || row.fileName,
      issuerName: row.issuerName || '',
      serialNumber: row.certSerial || '',
      validFrom: row.validFrom ? row.validFrom.toISOString() : '',
      validTo: row.certNotAfter.toISOString(),
      rucDetected: row.rucDetected || undefined,
      fileName: row.fileName,
      uploadedAt: row.uploadedAt.toISOString(),
      hasStoredCredential: Boolean(row.hasCipher),
    };
  }

  // Fallback for pre-migration production databases without new p12_vault metadata columns
  const vaultRes = await pool.query<{
    file_name: string;
    cert_serial: string | null;
    cert_not_after: Date | null;
    updated_at: Date;
    has_cipher: boolean;
  }>(
    `SELECT file_name, cert_serial, cert_not_after, updated_at,
            (p12_ciphertext <> '' AND password_ciphertext <> '') AS has_cipher
     FROM p12_vault
     WHERE ruc_account_id = $1
     LIMIT 1`,
    [rucAccountId]
  );
  const v = vaultRes.rows[0];
  let legacyCert: P12CertificateInfo | null = null;
  if (caps.hasLegacyRucCertCol) {
    try {
      const certRes = await pool.query<{ certificate: unknown }>(
        `SELECT certificate FROM ruc_accounts WHERE id = $1 LIMIT 1`,
        [rucAccountId]
      );
      legacyCert = sanitizeCertificate(certRes.rows[0]?.certificate);
    } catch {
      legacyCert = null;
    }
  }
  if (!v && !legacyCert) return null;
  if (v && !v.cert_not_after && !legacyCert) return null;

  return {
    subjectName: legacyCert?.subjectName || v?.file_name || '',
    issuerName: legacyCert?.issuerName || '',
    serialNumber: v?.cert_serial || legacyCert?.serialNumber || '',
    validFrom: legacyCert?.validFrom || '',
    validTo: v?.cert_not_after ? new Date(v.cert_not_after).toISOString() : legacyCert?.validTo || '',
    rucDetected: legacyCert?.rucDetected,
    fileName: v?.file_name || legacyCert?.fileName || '',
    uploadedAt: legacyCert?.uploadedAt || (v?.updated_at ? new Date(v.updated_at).toISOString() : new Date().toISOString()),
    hasStoredCredential: Boolean(v?.has_cipher),
  };
}

/** Ensures a default active principal bodega exists for the tenant and returns its ID. */
async function ensureDefaultBodegaIdTx(
  executor: TxExecutor,
  rucAccountId: number
): Promise<number> {
  const existing = await executor
    .select({ id: bodegas.id })
    .from(bodegas)
    .where(and(eq(bodegas.rucAccountId, rucAccountId), eq(bodegas.esPrincipal, true)))
    .limit(1);
  if (existing[0]) return existing[0].id;

  await executor
    .insert(bodegas)
    .values({
      rucAccountId,
      codigo: '001',
      nombre: 'BODEGA PRINCIPAL',
      estab: '001',
      esPrincipal: true,
      activa: true,
    })
    .onConflictDoNothing();

  const [created] = await executor
    .select({ id: bodegas.id })
    .from(bodegas)
    .where(and(eq(bodegas.rucAccountId, rucAccountId), eq(bodegas.codigo, '001')))
    .limit(1);
  return created.id;
}

function toSummary(
  row: typeof rucAccounts.$inferSelect,
  extras?: {
    role?: RucMembershipRole;
    userEmail?: string;
    certificate?: P12CertificateInfo | null;
  }
): WorkspaceSummary {
  return {
    ruc: row.ruc,
    razonSocial: row.razonSocial,
    nombreComercial: cleanNombreComercial(row.nombreComercial) || row.razonSocial,
    email: row.email,
    isDemo: row.isDemo,
    role: extras?.role,
    userEmail: extras?.userEmail,
    certificate: extras?.certificate ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function dedupeByKey<T>(items: T[], getKey: (item: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    const k = getKey(item);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(item);
  }
  return out;
}

// --- Dual-write row builders (JSONB + typed fiscal/Kardex columns) ---

function normalizeClientLeadingZero(c: Client): { client: Client; changed: boolean } {
  const raw = String(c?.identificacion ?? '').trim();
  if (!raw || !/^\d+$/.test(raw) || (raw.length !== 9 && raw.length !== 12)) {
    return { client: c, changed: false };
  }
  const fixedId = `0${raw}`;
  const fixedTipo = fixedId.length === 13 ? '04' : '05';
  return {
    client: {
      ...c,
      identificacion: fixedId,
      tipoIdentificacion: fixedTipo,
    },
    changed: true,
  };
}

function normalizeComprobanteLeadingZero(c: Comprobante): {
  comprobante: Comprobante;
  changed: boolean;
} {
  if (!c?.comprador) return { comprobante: c, changed: false };
  const rawOriginal = String(c.comprador.identificacion ?? '').trim();
  const clean = rawOriginal.replace(/^'+/, '').replace(/\.0+$/, '').trim();
  if (!clean || !/^\d+$/.test(clean) || (clean.length !== 9 && clean.length !== 12)) {
    return { comprobante: c, changed: false };
  }
  const fixedId = `0${clean}`;
  const fixedTipo: Comprobante['comprador']['tipoIdentificacion'] =
    fixedId.length === 13 ? '04' : '05';
  if (
    c.comprador.identificacion === fixedId &&
    c.comprador.tipoIdentificacion === fixedTipo
  ) {
    return { comprobante: c, changed: false };
  }
  return {
    comprobante: {
      ...c,
      comprador: {
        ...c.comprador,
        identificacion: fixedId,
        tipoIdentificacion: fixedTipo,
      },
    },
    changed: true,
  };
}

function buildComprobanteDbRow(rucAccountId: number, rawDoc: Comprobante) {
  const c = normalizeComprobanteLeadingZero(rawDoc).comprobante;
  const ambiente: '1' | '2' = c.ambiente === '2' ? '2' : '1';
  const serie = normalizeSerieParts(c.estab, c.ptoEmi, c.secuencial, c.numeroCompleto);
  const claveAcceso = normalizeClave49OrNull(c.claveAcceso);
  const numAut = normalizeClave49OrNull(c.numeroAutorizacion);
  const estadoSri = normalizeEstadoSri(c.estado, 'RECIBIDA');
  const estadoPago = normalizeEstadoPago(estadoSri);
  const subNoIva =
    Number(c.totales?.subtotalIva0 || 0) +
    Number(c.totales?.subtotalNoObjeto || 0) +
    Number(c.totales?.subtotalExento || 0);
  const subIva =
    Number(c.totales?.subtotalIva15 || 0) +
    Number(c.totales?.subtotalIva12 || 0) +
    Number(c.totales?.subtotalIva5 || 0);

  return {
    rucAccountId,
    externalId: c.id,
    tipoDocumento: (c.tipoDocumento || '01').slice(0, 4),
    numeroCompleto: c.numeroCompleto || '',
    fechaEmision: (c.fechaEmision || '').slice(0, 20),
    estado: (c.estado || 'BORRADOR').slice(0, 24),
    ambiente,
    estab: serie.estab,
    ptoEmi: serie.ptoEmi,
    secuencial: serie.secuencial,
    claveAcceso,
    numeroAutorizacion: numAut,
    fechaEmisionDt: parseSafeDateISO(c.fechaEmision),
    fechaAutorizacion: parseSafeTimestamp(c.fechaAutorizacionISO),
    estadoSri,
    subtotalNoIva: toNumericString(subNoIva, 2),
    subtotalIva: toNumericString(subIva, 2),
    montoIva: toNumericString(c.totales?.totalIva, 2),
    total: toNumericString(c.totales?.importeTotal, 2),
    estadoPago,
    docModificadoNum: c.docModificado?.numDocModificado
      ? c.docModificado.numDocModificado.slice(0, 17)
      : null,
    payload: c,
    updatedAt: new Date(),
  };
}

function dedupeComprobantesForUniqueIndexes(items: Comprobante[]): Comprobante[] {
  const byId = dedupeByKey(items, (c) => c?.id);
  const seenClave = new Set<string>();
  const seenSerie = new Set<string>();
  const out: Comprobante[] = [];
  for (const c of byId) {
    const amb = c.ambiente === '2' ? '2' : '1';
    const clave = normalizeClave49OrNull(c.claveAcceso);
    const serie = normalizeSerieParts(c.estab, c.ptoEmi, c.secuencial, c.numeroCompleto);
    const tipo = (c.tipoDocumento || '01').slice(0, 4);
    const serieKey =
      serie.estab && serie.ptoEmi && serie.secuencial
        ? `${amb}|${tipo}|${serie.estab}|${serie.ptoEmi}|${serie.secuencial}`
        : '';
    const claveKey = clave ? `${amb}|${clave}` : '';
    if (claveKey && seenClave.has(claveKey)) continue;
    if (serieKey && seenSerie.has(serieKey)) continue;
    if (claveKey) seenClave.add(claveKey);
    if (serieKey) seenSerie.add(serieKey);
    out.push(c);
  }
  return out;
}

function buildRecibidoDbRow(rucAccountId: number, r: ComprobanteRecibido) {
  const claveAcceso = normalizeClave49OrNull(r.claveAcceso);
  const rawAuthDigits = onlyDigits(r.numeroAutorizacion || r.claveAcceso || '');
  const numeroAutorizacion = claveAcceso || (rawAuthDigits.length >= 10 ? rawAuthDigits.slice(0, 49) : null);
  const ivaVal = Number(r.iva || 0);
  const baseVal = Number(r.valorSinImpuestos || 0);
  const hasSplitBases = r.baseIva0 !== undefined || r.baseIvaGravada !== undefined;
  const subtotalNoIvaNum = hasSplitBases ? Number(r.baseIva0 || 0) : ivaVal > 0 ? 0 : baseVal;
  const subtotalIvaNum = hasSplitBases ? Number(r.baseIvaGravada || 0) : ivaVal > 0 ? baseVal : 0;
  return {
    rucAccountId,
    externalId: r.id,
    tipo: (r.tipo || '01').slice(0, 8),
    numeroComprobante: r.numeroComprobante || '',
    fechaEmision: (r.fechaEmision || '').slice(0, 20),
    ambiente: '2' as const,
    rucEmisor: (() => {
      const d = onlyDigits(r.rucEmisor);
      const padded = d.length === 9 || d.length === 12 ? `0${d}` : d;
      return padded.slice(0, 13) || null;
    })(),
    claveAcceso,
    numeroAutorizacion,
    fechaEmisionDt: parseSafeDateISO(r.fechaEmision),
    fechaAutorizacion: parseSafeTimestamp(r.fechaAutorizacion),
    estadoSri: 'AUTORIZADA' as const,
    subtotalNoIva: toNumericString(subtotalNoIvaNum, 2),
    subtotalIva: toNumericString(subtotalIvaNum, 2),
    montoIva: toNumericString(ivaVal, 2),
    total: toNumericString(r.importeTotal, 2),
    sustentoTributario: r.sustentoTributario ? r.sustentoTributario.slice(0, 2) : null,
    estadoPago: 'PENDIENTE' as const,
    numDocModificado: r.numDocModificado ? r.numDocModificado.slice(0, 17) : null,
    payload: r,
    updatedAt: new Date(),
  };
}

function dedupeRecibidosForUniqueIndexes(items: ComprobanteRecibido[]): ComprobanteRecibido[] {
  const byId = dedupeByKey(items, (r) => r?.id);
  const seenClave = new Set<string>();
  const out: ComprobanteRecibido[] = [];
  for (const r of byId) {
    const clave = normalizeClave49OrNull(r.claveAcceso);
    if (clave && seenClave.has(clave)) continue;
    if (clave) seenClave.add(clave);
    out.push(r);
  }
  return out;
}

function resolveIvaTarifaFromCodigo(codigo: string): string {
  switch (codigo) {
    case '4':
      return '15.00';
    case '5':
      return '5.00';
    case '2':
      return '12.00';
    default:
      return '0.00';
  }
}

function buildClientDbRow(rucAccountId: number, c: Client): typeof clients.$inferInsert {
  const fixed = normalizeClientLeadingZero(c).client;
  return {
    rucAccountId,
    externalId: fixed.id,
    identificacion: fixed.identificacion || '',
    tipoIdentificacion: fixed.tipoIdentificacion ? fixed.tipoIdentificacion.slice(0, 2) : null,
    razonSocial: fixed.razonSocial ? fixed.razonSocial.trim() : null,
    email: fixed.email ? fixed.email.trim() : null,
    esCliente: true,
    esProveedor: false,
    diasCredito: 0,
    payload: fixed,
    updatedAt: new Date(),
  };
}

function buildProductDbRow(rucAccountId: number, p: Product): typeof products.$inferInsert {
  const rawIva = String(p.ivaCodigo || '4');
  const ivaCodigo = ['0', '2', '4', '5', '6', '7'].includes(rawIva) ? rawIva : '4';
  const managesInv = p.manejaInventario !== false;
  const tipoItem = managesInv ? 'BIEN' : 'SERVICIO';
  return {
    rucAccountId,
    externalId: p.id,
    codigoPrincipal: p.codigoPrincipal || '',
    descripcion: p.descripcion ? p.descripcion.trim() : null,
    tipoItem,
    ivaCodigo,
    ivaTarifa: resolveIvaTarifaFromCodigo(ivaCodigo),
    precioUnitario: toNumericString(Math.max(Number(p.precioUnitario || 0), 0), 4),
    costoPromedio: toNumericString(Math.max(Number(p.costoPromedio || 0), 0), 6),
    manejaInventario: managesInv,
    payload: p,
    updatedAt: new Date(),
  };
}

async function insertClientsCompat(
  tx: TxExecutor,
  rucAccountId: number,
  rows: Client[]
): Promise<void> {
  if (rows.length === 0) return;
  const caps = await getSchemaCapabilities();
  if (caps.hasClientErpCols) {
    await tx.insert(clients).values(rows.map((c) => buildClientDbRow(rucAccountId, c)));
    return;
  }
  // Pre-migration fallback: insert only base columns that exist before ERP migration
  for (const c of rows) {
    const fixed = normalizeClientLeadingZero(c).client;
    await tx.execute(sql`
      INSERT INTO clients (ruc_account_id, external_id, identificacion, payload)
      VALUES (${rucAccountId}, ${fixed.id}, ${fixed.identificacion || ''}, ${JSON.stringify(fixed)}::jsonb)
    `);
  }
}

async function insertProductsCompat(
  tx: TxExecutor,
  rucAccountId: number,
  rows: Product[]
): Promise<void> {
  if (rows.length === 0) return;
  const caps = await getSchemaCapabilities();
  if (caps.hasProductErpCols) {
    await tx.insert(products).values(rows.map((p) => buildProductDbRow(rucAccountId, p)));
    return;
  }
  // Pre-migration fallback: insert only base columns that exist before ERP migration
  for (const p of rows) {
    await tx.execute(sql`
      INSERT INTO products (ruc_account_id, external_id, codigo_principal, payload)
      VALUES (${rucAccountId}, ${p.id}, ${p.codigoPrincipal || ''}, ${JSON.stringify(p)}::jsonb)
    `);
  }
}

async function syncRecibidoRetencionesTx(
  tx: TxExecutor,
  rucAccountId: number,
  insertedRows: { id: number; payload: ComprobanteRecibido }[]
): Promise<void> {
  const retRows: (typeof comprobanteRetenciones.$inferInsert)[] = [];
  const seenKeys = new Set<string>();
  for (const row of insertedRows) {
    const r = row.payload;
    if (r.tipo !== '07' || !Array.isArray(r.detallesRetencion) || r.detallesRetencion.length === 0) {
      continue;
    }
    const clave = normalizeClave49OrNull(r.claveAcceso);
    const fechaIso = parseSafeDateISO(r.fechaEmision);
    const periodoFiscal = normalizePeriodoFiscalFromDate(fechaIso);
    for (const d of r.detallesRetencion) {
      const codImp = d.codigo === '1' || d.codigo === '2' || d.codigo === '6' ? d.codigo : '1';
      const codRet = String(d.codigoRetencion || '312').slice(0, 10);
      const baseStr = toNumericString(d.baseImponible, 2);
      const valStr = toNumericString(d.valorRetenido, 2);
      const numSust = d.numDocSustento ? d.numDocSustento.slice(0, 17) : null;
      const dedupeKey = [
        rucAccountId,
        'RECIBIDA',
        clave || `REC:${row.id}`,
        codImp,
        codRet,
        numSust || '',
        baseStr,
        valStr,
      ].join('|');
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
      retRows.push({
        rucAccountId,
        direccion: 'RECIBIDA',
        comprobanteId: null,
        recibidoId: row.id,
        claveAcceso: clave,
        codigoImpuesto: codImp,
        codigoRetencion: codRet,
        baseImponible: baseStr,
        porcentajeRetener: toNumericString(Math.min(Math.max(Number(d.porcentaje || 0), 0), 100), 2),
        valorRetenido: valStr,
        codDocSustento: '01',
        numDocSustento: numSust,
        fechaEmisionSustento: parseSafeDateISO(d.fechaEmisionDocSustento),
        periodoFiscal,
      });
    }
  }
  if (retRows.length > 0) {
    await tx.insert(comprobanteRetenciones).values(retRows).onConflictDoNothing();
  }
}

async function syncSecuencialesFromComprobantesTx(
  tx: TxExecutor,
  rucAccountId: number,
  items: Comprobante[]
): Promise<void> {
  const maxBySeries = new Map<
    string,
    { estab: string; ptoEmi: string; tipo: string; ambiente: string; maxSec: number }
  >();
  for (const c of items) {
    const tipo = onlyDigits(c.tipoDocumento || '01').padStart(2, '0').slice(-2);
    if (!['01', '03', '04', '05', '06', '07'].includes(tipo)) continue;
    const ambiente = c.ambiente === '2' ? '2' : '1';
    const serie = normalizeSerieParts(c.estab, c.ptoEmi, c.secuencial, c.numeroCompleto);
    if (!serie.estab || !serie.ptoEmi || !serie.secuencial) continue;
    const secNum = Number(serie.secuencial);
    if (!Number.isFinite(secNum) || secNum <= 0) continue;
    const key = `${serie.estab}|${serie.ptoEmi}|${tipo}|${ambiente}`;
    const prev = maxBySeries.get(key);
    if (!prev || secNum > prev.maxSec) {
      maxBySeries.set(key, { estab: serie.estab, ptoEmi: serie.ptoEmi, tipo, ambiente, maxSec: secNum });
    }
  }
  for (const entry of maxBySeries.values()) {
    await tx.execute(sql`
      INSERT INTO sri_secuenciales (ruc_account_id, estab, pto_emi, tipo_documento, ambiente, ultimo_secuencial, updated_at)
      VALUES (${rucAccountId}, ${entry.estab}, ${entry.ptoEmi}, ${entry.tipo}, ${entry.ambiente}, ${entry.maxSec}, NOW())
      ON CONFLICT (ruc_account_id, estab, pto_emi, tipo_documento, ambiente)
      DO UPDATE SET
        ultimo_secuencial = GREATEST(sri_secuenciales.ultimo_secuencial, EXCLUDED.ultimo_secuencial),
        updated_at = NOW();
    `);
  }
}

async function syncIvaPeriodAdjustmentsTx(
  tx: TxExecutor,
  rucAccountId: number,
  adjustments: Record<string, IvaAdjustmentRecord>,
  actorUserId?: number | null
): Promise<void> {
  const entries = Object.entries(adjustments || {});
  if (entries.length === 0) return;
  for (const [periodoClave, rec] of entries) {
    if (!periodoClave || !rec || typeof rec !== 'object') continue;
    const safeKey = periodoClave.slice(0, 16);
    const tipo = safeKey.includes('-S') ? 'SEMESTRAL' : 'MENSUAL';
    await tx
      .insert(ivaPeriodAdjustments)
      .values({
        rucAccountId,
        periodoClave: safeKey,
        periodoTipo: tipo,
        c605CreditoMesAntAdq: toNumericString(rec.c605CreditoMesAntAdq, 2),
        c606CreditoMesAntRet: toNumericString(rec.c606CreditoMesAntRet, 2),
        c903InteresMora: toNumericString(rec.c903InteresMora, 2),
        c904Multa: toNumericString(rec.c904Multa, 2),
        updatedByUserId: actorUserId ?? null,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [ivaPeriodAdjustments.rucAccountId, ivaPeriodAdjustments.periodoClave],
        set: {
          periodoTipo: tipo,
          c605CreditoMesAntAdq: toNumericString(rec.c605CreditoMesAntAdq, 2),
          c606CreditoMesAntRet: toNumericString(rec.c606CreditoMesAntRet, 2),
          c903InteresMora: toNumericString(rec.c903InteresMora, 2),
          c904Multa: toNumericString(rec.c904Multa, 2),
          updatedByUserId: actorUserId ?? null,
          updatedAt: new Date(),
        },
      });
  }
}

async function resolveComprobanteIdMap(tx: TxExecutor, rucAccountId: number): Promise<Map<string, number>> {
  const rows = await tx
    .select({ id: comprobantes.id, externalId: comprobantes.externalId })
    .from(comprobantes)
    .where(eq(comprobantes.rucAccountId, rucAccountId));
  return new Map(rows.map((r) => [r.externalId, r.id]));
}

async function resolveProductIdMap(tx: TxExecutor, rucAccountId: number): Promise<Map<string, number>> {
  const rows = await tx
    .select({ id: products.id, externalId: products.externalId })
    .from(products)
    .where(eq(products.rucAccountId, rucAccountId));
  return new Map(rows.map((r) => [r.externalId, r.id]));
}

function buildComercialRow(
  rucAccountId: number,
  d: DocumentoComercial,
  compMap: Map<string, number>
) {
  return {
    rucAccountId,
    externalId: d.id,
    tipo: (d.tipo || 'COT').slice(0, 8),
    numero: d.numero || '',
    estado: (d.estado || 'PENDIENTE').slice(0, 24),
    comprobanteId: d.facturaId ? compMap.get(d.facturaId) ?? null : null,
    origenCotizacionExtId: d.origenCotizacionId || null,
    fechaEmisionDt: parseSafeDateISO(d.fechaEmision),
    payload: d,
    updatedAt: new Date(),
  };
}

function buildMovimientoRow(
  rucAccountId: number,
  m: InventarioMovimiento,
  prodMap: Map<string, number>,
  defaultBodegaId: number | null
) {
  const tipoRaw = String(m.tipo || 'AJUSTE').toUpperCase();
  const tipoMov = (
    ['ENTRADA', 'SALIDA', 'AJUSTE', 'REVERSION', 'TRASLADO_IN', 'TRASLADO_OUT'].includes(tipoRaw)
      ? tipoRaw
      : 'AJUSTE'
  ) as 'ENTRADA' | 'SALIDA' | 'AJUSTE' | 'REVERSION' | 'TRASLADO_IN' | 'TRASLADO_OUT';
  const fechaMov = parseSafeTimestamp(m.createdAt) ?? parseSafeTimestamp(m.fecha) ?? new Date();
  const rawQty = Number(m.cantidad || 0);
  const safeQty =
    tipoMov === 'AJUSTE' || tipoMov === 'REVERSION'
      ? rawQty === 0
        ? 0.0001
        : rawQty
      : Math.max(Math.abs(rawQty), 0.0001);
  const costoUnit = Math.max(Number(m.costoUnitario || 0), 0);
  const costoTotal = Math.max(Math.abs(safeQty) * costoUnit, 0);

  return {
    rucAccountId,
    externalId: m.id,
    codigoPrincipal: m.codigoPrincipal || '',
    fecha: (m.fecha || '').slice(0, 20),
    productId: m.productId ? prodMap.get(m.productId) ?? null : null,
    bodegaId: defaultBodegaId,
    bodegaDestinoId: null,
    fechaMov,
    tipoMov,
    cantidad: toNumericString(safeQty, 4, tipoMov !== 'AJUSTE' && tipoMov !== 'REVERSION'),
    costoUnitario: toNumericString(costoUnit, 6, true),
    costoTotal: toNumericString(costoTotal, 2, true),
    saldoCantidad: toNumericString(m.stockResultante, 4, false),
    saldoCostoPromedio: toNumericString(costoUnit, 6, true),
    unidadMedida: 'UN',
    factorConversion: '1.0000',
    referenciaDoc:
      tipoMov === 'REVERSION' ? m.referencia || m.id || 'REVERSION' : m.referencia || null,
    payload: m,
  };
}

// --- Sessions (opaque token, SHA-256 hashed, rotation & reuse detection) ---

async function createSessionForAccount(
  rucAccountId: number,
  userId: number,
  meta?: SessionMeta,
  existingFamilyId?: string
): Promise<{ token: string; tokenHash: string }> {
  const { token, tokenHash } = generateSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await db.insert(sessions).values({
    tokenHash,
    rucAccountId,
    userId,
    ...(existingFamilyId ? { tokenFamilyId: existingFamilyId } : {}),
    expiresAt,
    ipAddress: meta?.ipAddress ? meta.ipAddress.slice(0, 64) : null,
    userAgent: meta?.userAgent ? meta.userAgent.slice(0, 300) : null,
  });
  return { token, tokenHash };
}

export async function verifySessionToken(rawToken: string): Promise<VerifiedSession | null> {
  try {
    const portfolioCheck = verifyPortfolioToken(rawToken);
    if (portfolioCheck) {
      const [u] = await db
        .select({
          id: users.id,
          email: users.email,
          passwordHash: users.passwordHash,
        })
        .from(users)
        .where(eq(users.id, portfolioCheck.userId))
        .limit(1);
      if (!u || !u.passwordHash) return null;
      if (passwordFingerprint(u.passwordHash) !== portfolioCheck.pwdTag) return null;
      return {
        tokenHash: portfolioCheck.tokenHash,
        tokenFamilyId: `portfolio:${u.id}`,
        rucAccountId: 0,
        userId: u.id,
        email: u.email,
        role: 'OWNER',
        ruc: '',
        isDemo: false,
        isPortfolioOnly: true,
      };
    }

    const tokenHash = hashSessionToken(rawToken);
    const rows = await db
      .select({
        sessionId: sessions.id,
        tokenHash: sessions.tokenHash,
        tokenFamilyId: sessions.tokenFamilyId,
        replacedByHash: sessions.replacedByHash,
        revokedAt: sessions.revokedAt,
        expiresAt: sessions.expiresAt,
        rucAccountId: rucAccounts.id,
        ownerUserId: rucAccounts.userId,
        sessionUserId: sessions.userId,
        ruc: rucAccounts.ruc,
        isDemo: rucAccounts.isDemo,
      })
      .from(sessions)
      .innerJoin(rucAccounts, eq(sessions.rucAccountId, rucAccounts.id))
      .where(eq(sessions.tokenHash, tokenHash))
      .limit(1);

    const row = rows[0];
    if (!row) return null;

    // Reuse detection: if an already-rotated token is presented, revoke the entire session family.
    if (row.replacedByHash) {
      await db
        .update(sessions)
        .set({ revokedAt: new Date(), revokeReason: 'TOKEN_REUSE_DETECTED' })
        .where(and(eq(sessions.tokenFamilyId, row.tokenFamilyId), isNull(sessions.revokedAt)));
      return null;
    }
    if (row.revokedAt || row.expiresAt.getTime() <= Date.now()) {
      return null;
    }

    const effectiveUserId = row.sessionUserId ?? row.ownerUserId;
    const [member] = await db
      .select({ role: rucMemberships.role, estado: rucMemberships.estado })
      .from(rucMemberships)
      .where(
        and(
          eq(rucMemberships.rucAccountId, row.rucAccountId),
          eq(rucMemberships.userId, effectiveUserId)
        )
      )
      .limit(1);

    if (member && member.estado !== 'ACTIVO') return null;
    const role: RucMembershipRole =
      member?.role ?? (effectiveUserId === row.ownerUserId ? 'OWNER' : 'OPERATOR');

    const [u] = await db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, effectiveUserId))
      .limit(1);

    // Best-effort heartbeat
    void db
      .update(sessions)
      .set({ lastSeenAt: new Date() })
      .where(eq(sessions.id, row.sessionId))
      .catch(() => undefined);

    return {
      tokenHash: row.tokenHash,
      tokenFamilyId: row.tokenFamilyId,
      rucAccountId: row.rucAccountId,
      userId: effectiveUserId,
      email: u?.email || '',
      role,
      ruc: row.ruc,
      isDemo: row.isDemo,
    };
  } catch (error) {
    console.error('Error in verifySessionToken:', error);
    throw new Error('No se pudo validar la sesión.', { cause: error });
  }
}

export async function rotateSessionToken(
  session: VerifiedSession,
  meta?: SessionMeta
): Promise<{ token: string }> {
  const { token, tokenHash: nextHash } = generateSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await db.transaction(async (tx) => {
    await tx
      .update(sessions)
      .set({
        revokedAt: new Date(),
        revokeReason: 'ROTATED',
        replacedByHash: nextHash,
      })
      .where(and(eq(sessions.tokenHash, session.tokenHash), isNull(sessions.revokedAt)));
    await tx.insert(sessions).values({
      tokenHash: nextHash,
      rucAccountId: session.rucAccountId,
      userId: session.userId,
      tokenFamilyId: session.tokenFamilyId,
      expiresAt,
      ipAddress: meta?.ipAddress ? meta.ipAddress.slice(0, 64) : null,
      userAgent: meta?.userAgent ? meta.userAgent.slice(0, 300) : null,
    });
  });
  return { token };
}

export async function revokeSession(tokenHash: string, reason = 'LOGOUT'): Promise<void> {
  try {
    await db
      .update(sessions)
      .set({ revokedAt: new Date(), revokeReason: reason })
      .where(and(eq(sessions.tokenHash, tokenHash), isNull(sessions.revokedAt)));
  } catch (error) {
    console.error('Error in revokeSession:', error);
  }
}

export async function backfillLegacyCredentialsIfPresent(): Promise<{
  migratedPasswords: number;
  migratedCerts: number;
  ensuredOwners: number;
  ensuredBodegas: number;
}> {
  const result = {
    migratedPasswords: 0,
    migratedCerts: 0,
    ensuredOwners: 0,
    ensuredBodegas: 0,
  };

  const caps = await getSchemaCapabilities(true);

  if (caps.hasLegacyRucPasswordCols) {
    try {
      const pwdRes = await pool.query(`
        UPDATE users u
        SET
          password_hash = ra.password_hash,
          password_salt = ra.password_salt
        FROM ruc_accounts ra
        WHERE ra.user_id = u.id
          AND (u.password_hash = '' OR u.password_salt = '')
          AND ra.password_hash <> ''
          AND ra.password_salt <> ''
      `);
      result.migratedPasswords = pwdRes.rowCount ?? 0;
    } catch (error) {
      console.warn('Legacy password backfill skipped:', error instanceof Error ? error.message : error);
    }
  }

  if (caps.hasLegacyRucCertCol && caps.hasP12MetadataCols) {
    try {
      const certRes = await pool.query(`
        UPDATE p12_vault v
        SET
          subject_name = COALESCE(v.subject_name, ra.certificate->>'subjectName'),
          issuer_name  = COALESCE(v.issuer_name,  ra.certificate->>'issuerName'),
          ruc_detected = COALESCE(
            v.ruc_detected,
            CASE
              WHEN regexp_replace(COALESCE(ra.certificate->>'rucDetected', ''), '\\D', '', 'g') ~ '^[0-9]{13}$'
              THEN regexp_replace(ra.certificate->>'rucDetected', '\\D', '', 'g')
              ELSE NULL
            END
          ),
          valid_from   = COALESCE(v.valid_from, NULLIF(ra.certificate->>'validFrom', '')::timestamptz),
          uploaded_at  = COALESCE(NULLIF(ra.certificate->>'uploadedAt', '')::timestamptz, v.uploaded_at)
        FROM ruc_accounts ra
        WHERE ra.id = v.ruc_account_id
          AND ra.certificate IS NOT NULL
      `);
      result.migratedCerts = certRes.rowCount ?? 0;
    } catch (error) {
      console.warn('Legacy cert backfill skipped:', error instanceof Error ? error.message : error);
    }
  }

  try {
    const ownerRes = await pool.query(`
      INSERT INTO ruc_memberships (user_id, ruc_account_id, role, estado)
      SELECT ra.user_id, ra.id, 'OWNER', 'ACTIVO'
      FROM ruc_accounts ra
      ON CONFLICT (user_id, ruc_account_id) DO NOTHING
    `);
    result.ensuredOwners = ownerRes.rowCount ?? 0;
  } catch (error) {
    console.warn('Owner membership backfill skipped:', error instanceof Error ? error.message : error);
  }

  if (caps.hasBodegasTable) {
    try {
      const bodRes = await pool.query(`
        INSERT INTO bodegas (ruc_account_id, codigo, nombre, estab, es_principal, activa)
        SELECT ra.id, '001', 'BODEGA PRINCIPAL', '001', true, true
        FROM ruc_accounts ra
        ON CONFLICT (ruc_account_id, codigo) DO NOTHING
      `);
      result.ensuredBodegas = bodRes.rowCount ?? 0;
    } catch (error) {
      console.warn('Default bodega backfill skipped:', error instanceof Error ? error.message : error);
    }
  }

  return result;
}

async function readLegacyAccountCredentials(
  rucAccountId: number
): Promise<{ passwordHash: string; passwordSalt: string } | null> {
  const caps = await getSchemaCapabilities();
  if (!caps.hasLegacyRucPasswordCols) return null;
  try {
    const res = await pool.query<{ password_hash: string; password_salt: string }>(
      `SELECT password_hash, password_salt FROM ruc_accounts WHERE id = $1 LIMIT 1`,
      [rucAccountId]
    );
    const row = res.rows[0];
    if (!row || !row.password_hash || !row.password_salt) return null;
    return { passwordHash: row.password_hash, passwordSalt: row.password_salt };
  } catch {
    return null;
  }
}

async function ensureLocalOwnerUser(ownerUid: string, email: string, displayName: string) {
  const existing = await db
    .select({
      id: users.id,
      uid: users.uid,
      email: users.email,
      displayName: users.displayName,
    })
    .from(users)
    .where(eq(users.uid, ownerUid))
    .limit(1);
  if (existing.length > 0) return existing[0];
  const [inserted] = await db
    .insert(users)
    .values({
      uid: ownerUid,
      email: email || `${ownerUid}@contaec.local`,
      displayName,
    })
    .returning({
      id: users.id,
      uid: users.uid,
      email: users.email,
      displayName: users.displayName,
    });
  return inserted;
}

async function loadFullPayloadByAccount(
  account: typeof rucAccounts.$inferSelect,
  extras?: { role?: RucMembershipRole; userEmail?: string }
): Promise<FullWorkspacePayload> {
  const [
    clientRows,
    productRows,
    comprobanteRows,
    recibidoRows,
    comercialRows,
    movimientoRows,
    adjRows,
    certInfo,
  ] = await Promise.all([
    db
      .select({
        id: clients.id,
        rucAccountId: clients.rucAccountId,
        identificacion: clients.identificacion,
        payload: clients.payload,
      })
      .from(clients)
      .where(eq(clients.rucAccountId, account.id))
      .orderBy(asc(clients.id)),
    db
      .select({
        payload: products.payload,
      })
      .from(products)
      .where(eq(products.rucAccountId, account.id))
      .orderBy(asc(products.id)),
    db
      .select()
      .from(comprobantes)
      .where(and(eq(comprobantes.rucAccountId, account.id), inArray(comprobantes.tipoDocumento, ['01', '04'])))
      .orderBy(asc(comprobantes.id)),
    db
      .select()
      .from(recibidos)
      .where(eq(recibidos.rucAccountId, account.id))
      .orderBy(asc(recibidos.id)),
    db
      .select()
      .from(comercialDocs)
      .where(eq(comercialDocs.rucAccountId, account.id))
      .orderBy(asc(comercialDocs.id)),
    db
      .select({ payload: inventarioMovimientos.payload })
      .from(inventarioMovimientos)
      .where(eq(inventarioMovimientos.rucAccountId, account.id))
      .orderBy(asc(inventarioMovimientos.id)),
    db
      .select()
      .from(ivaPeriodAdjustments)
      .where(eq(ivaPeriodAdjustments.rucAccountId, account.id)),
    getCertificateInfoFromVault(db, account.id),
  ]);

  const ivaAdjustments: Record<string, IvaAdjustmentRecord> = { ...(account.ivaAdjustments || {}) };
  for (const row of adjRows) {
    ivaAdjustments[row.periodoClave] = {
      c605CreditoMesAntAdq: Number(row.c605CreditoMesAntAdq),
      c606CreditoMesAntRet: Number(row.c606CreditoMesAntRet),
      c903InteresMora: Number(row.c903InteresMora),
      c904Multa: Number(row.c904Multa),
    };
  }

  // Automatically repair and persist any clients missing a leading zero (9→10 CI, 12→13 RUC)
  const normalizedClients: Client[] = [];
  const repairUpdates: Promise<unknown>[] = [];
  for (const r of clientRows) {
    const { client: fixed, changed } = normalizeClientLeadingZero(r.payload);
    normalizedClients.push(fixed);
    if (changed || (r.identificacion && r.identificacion !== fixed.identificacion)) {
      repairUpdates.push(
        db
          .update(clients)
          .set({ identificacion: fixed.identificacion, payload: fixed })
          .where(and(eq(clients.id, r.id), eq(clients.rucAccountId, account.id)))
      );
    }
  }
  // Automatically repair and persist any comprobantes missing a leading zero on buyer ID (9→10 CI, 12→13 RUC)
  const normalizedComprobantes: Comprobante[] = [];
  for (const r of comprobanteRows) {
    const { comprobante: fixed, changed } = normalizeComprobanteLeadingZero(r.payload);
    normalizedComprobantes.push(fixed);
    if (changed) {
      repairUpdates.push(
        db
          .update(comprobantes)
          .set({ payload: fixed })
          .where(and(eq(comprobantes.id, r.id), eq(comprobantes.rucAccountId, account.id)))
      );
    }
  }
  // Automatically repair and persist any placeholder nombreComercial (e.g. "NO REGISTRA")
  let normalizedIssuer = account.issuerConfig;
  let issuerChanged = false;
  const cleanedIssuerComercial = cleanNombreComercial(account.issuerConfig?.nombreComercial);
  if ((account.issuerConfig?.nombreComercial ?? '') !== cleanedIssuerComercial) {
    normalizedIssuer = { ...normalizedIssuer, nombreComercial: cleanedIssuerComercial };
    issuerChanged = true;
  }
  if (Array.isArray(normalizedIssuer?.establecimientos)) {
    let estabsChanged = false;
    const cleanedEstabs = normalizedIssuer.establecimientos.map((est) => {
      const cleanedEstComercial = cleanNombreComercial(est.nombreComercial);
      if ((est.nombreComercial ?? '') !== cleanedEstComercial) {
        estabsChanged = true;
        return { ...est, nombreComercial: cleanedEstComercial };
      }
      return est;
    });
    if (estabsChanged) {
      normalizedIssuer = { ...normalizedIssuer, establecimientos: cleanedEstabs };
      issuerChanged = true;
    }
  }
  const cleanedAccountComercial =
    cleanNombreComercial(account.nombreComercial) || account.razonSocial;
  const accountComercialChanged = account.nombreComercial !== cleanedAccountComercial;
  if (issuerChanged || accountComercialChanged) {
    repairUpdates.push(
      db
        .update(rucAccounts)
        .set({
          ...(issuerChanged ? { issuerConfig: normalizedIssuer } : {}),
          ...(accountComercialChanged ? { nombreComercial: cleanedAccountComercial } : {}),
        })
        .where(eq(rucAccounts.id, account.id))
    );
  }

  if (repairUpdates.length > 0) {
    await Promise.all(repairUpdates).catch(() => {
      // Non-fatal: normalized records are still returned to the caller
    });
  }

  const normalizedAccount = accountComercialChanged
    ? { ...account, nombreComercial: cleanedAccountComercial }
    : account;

  let finalIssuer = normalizedIssuer;
  if (!normalizedAccount.isDemo) {
    try {
      const acctRes = await pool.query<{
        user_id: number;
        email: string;
        uid: string;
      }>(
        `SELECT u.id AS user_id, u.email, u.uid
         FROM ruc_memberships rm
         JOIN users u ON u.id = rm.user_id
         WHERE rm.ruc_account_id = $1 AND rm.estado = 'ACTIVO' AND rm.role = 'ACCOUNTANT'
         LIMIT 1`,
        [normalizedAccount.id]
      );
      let acctRow = acctRes.rows[0];
      if (!acctRow) {
        const ownRes = await pool.query<{ user_id: number; email: string; uid: string }>(
          `SELECT id AS user_id, email, uid FROM users WHERE id = $1 LIMIT 1`,
          [normalizedAccount.userId]
        );
        if (ownRes.rows[0] && String(ownRes.rows[0].uid || '').startsWith('acct:')) {
          acctRow = ownRes.rows[0];
        }
      }
      if (acctRow) {
        let acctSuspended = false;
        try {
          let acctPlan: { estadoPago?: string; fechaFinPrueba?: string } | undefined;
          try {
            const planMapRes = await pool.query<{
              value: Record<string, { estadoPago?: string; fechaFinPrueba?: string }>;
            }>(`SELECT value FROM platform_config WHERE key = 'user_plans' LIMIT 1`);
            acctPlan = planMapRes.rows[0]?.value?.[String(acctRow.user_id)];
          } catch (planErr) {
            if (!isUndefinedTableError(planErr)) throw planErr;
            const fbMap = await fallbackGetConfig<
              Record<string, { estadoPago?: string; fechaFinPrueba?: string }>
            >('user_plans');
            acctPlan = fbMap?.[String(acctRow.user_id)];
          }
          if (acctPlan?.estadoPago === 'SUSPENDIDO') {
            acctSuspended = true;
          } else if (acctPlan?.estadoPago === 'PRUEBA' && acctPlan?.fechaFinPrueba) {
            const end = new Date(`${String(acctPlan.fechaFinPrueba).slice(0, 10)}T23:59:59.999Z`);
            if (!Number.isNaN(end.getTime()) && end.getTime() < Date.now()) {
              acctSuspended = true;
            }
          }
        } catch {
          // Non-fatal: keep company active under Plan Contador
        }
        const prevCfg = normalizedIssuer.planConfig;
        const inferredPlanId =
          prevCfg?.planId ||
          (normalizedIssuer.contabilidadCompleta
            ? 'CORPORATIVO'
            : normalizedIssuer.llevaInventario === false
              ? 'FACTURACION'
              : 'NEGOCIO');
        finalIssuer = {
          ...normalizedIssuer,
          planConfig: {
            ...(prevCfg || { planId: inferredPlanId, estadoPago: 'ACTIVO' as const }),
            planId: inferredPlanId,
            estadoPago: acctSuspended ? 'SUSPENDIDO' : 'ACTIVO',
            ...(acctSuspended
              ? {
                  motivoSuspension:
                    'El Plan Contador que administra esta empresa está suspendido o su periodo de prueba finalizó. Contacta a tu contador.',
                }
              : { motivoSuspension: undefined }),
            tarifaMensual: 0,
            managedByAccountant: true,
            managedByAccountantEmail: acctRow.email || '',
          },
        };
      }
    } catch {
      // Non-fatal if memberships table unavailable
    }
  }

  return {
    summary: toSummary(normalizedAccount, { ...extras, certificate: certInfo }),
    issuer: finalIssuer,
    ivaAdjustments,
    clients: normalizedClients,
    products: productRows.map((r) => r.payload),
    comprobantes: normalizedComprobantes,
    recibidos: recibidoRows.map((r) => r.payload),
    comercialDocs: comercialRows.map((r) => r.payload),
    movimientos: movimientoRows.map((r) => r.payload),
  };
}

export async function registerIndependentAccount(input: {
  ruc: string;
  razonSocial: string;
  nombreComercial?: string;
  email?: string;
  password: string;
  certificate?: unknown;
  p12Base64?: string;
  p12Password?: string;
  p12FileName?: string;
  issuerConfig: IssuerConfig;
  ivaAdjustments?: Record<string, IvaAdjustmentRecord>;
  clients?: Client[];
  products?: Product[];
  comprobantes?: Comprobante[];
  recibidos?: ComprobanteRecibido[];
  comercialDocs?: DocumentoComercial[];
  movimientos?: InventarioMovimiento[];
  sessionMeta?: SessionMeta;
}): Promise<{ token: string; workspace: FullWorkspacePayload; userId: number; rucAccountId: number }> {
  try {
    const ownerUid = `ruc:${input.ruc}`;
    const existingOwner = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.uid, ownerUid))
      .limit(1);
    if (existingOwner.length > 0) {
      const existingAcc = await db
        .select()
        .from(rucAccounts)
        .where(and(eq(rucAccounts.userId, existingOwner[0].id), eq(rucAccounts.ruc, input.ruc)))
        .limit(1);
      if (existingAcc.length > 0) {
        throw new Error('DUPLICATE_RUC');
      }
    }

    const { hashHex, saltHex } = await hashServerPassword(input.password);
    let safeCert = sanitizeCertificate(input.certificate);
    let vaultRecord: {
      fileName: string;
      p12Enc: ReturnType<typeof encryptVaultSecret>;
      passEnc: ReturnType<typeof encryptVaultSecret>;
      certSerial: string | null;
      certNotAfter: Date | null;
    } | null = null;

    if (input.p12Base64 && input.p12Password) {
      const check = verifyP12BufferOnServer({
        p12Base64: input.p12Base64,
        password: input.p12Password,
        fileName: input.p12FileName || safeCert?.fileName || 'firma.p12',
      });
      if (!check.ok) {
        throw new Error(`INVALID_P12:${check.error}`);
      }
      safeCert = check.info;
      vaultRecord = {
        fileName: check.info.fileName,
        p12Enc: encryptVaultSecret(input.p12Base64),
        passEnc: encryptVaultSecret(input.p12Password),
        certSerial: check.info.serialNumber || null,
        certNotAfter: parseSafeTimestamp(check.info.validTo),
      };
    }

    const cleanEmail = (input.email || '').trim().toLowerCase();
    const cleanRazon = input.razonSocial.trim().toUpperCase();
    const cleanNombre = cleanNombreComercial(input.nombreComercial) || cleanRazon;

    const { account, owner } = await db.transaction(async (tx) => {
      const existingU = await tx
        .select({
          id: users.id,
          email: users.email,
          passwordHash: users.passwordHash,
          passwordSalt: users.passwordSalt,
        })
        .from(users)
        .where(eq(users.uid, ownerUid))
        .limit(1);
      let ownerRow = existingU[0];
      if (!ownerRow) {
        let userEmail = cleanEmail || `${input.ruc}@contaec.local`;
        if (cleanEmail) {
          const emailTaken = await tx
            .select({ id: users.id })
            .from(users)
            .where(sql`lower(${users.email}) = ${cleanEmail}`)
            .limit(1);
          if (emailTaken.length > 0) {
            userEmail = `${input.ruc}@contaec.local`;
          }
        }
        [ownerRow] = await tx
          .insert(users)
          .values({
            uid: ownerUid,
            email: userEmail,
            displayName: cleanNombre,
            passwordHash: hashHex,
            passwordSalt: saltHex,
          })
          .returning({
            id: users.id,
            email: users.email,
            passwordHash: users.passwordHash,
            passwordSalt: users.passwordSalt,
          });
      } else if (!ownerRow.passwordHash || !ownerRow.passwordSalt) {
        [ownerRow] = await tx
          .update(users)
          .set({ passwordHash: hashHex, passwordSalt: saltHex })
          .where(eq(users.id, ownerRow.id))
          .returning({
            id: users.id,
            email: users.email,
            passwordHash: users.passwordHash,
            passwordSalt: users.passwordSalt,
          });
      }

      const defaultPlan = buildDefaultNewAccountPlanConfig();
      const [created] = await tx
        .insert(rucAccounts)
        .values({
          userId: ownerRow.id,
          ruc: input.ruc,
          razonSocial: cleanRazon,
          nombreComercial: cleanNombre,
          email: cleanEmail,
          isDemo: false,
          issuerConfig: {
            ...input.issuerConfig,
            nombreComercial: cleanNombreComercial(input.issuerConfig?.nombreComercial),
            llevaInventario: false,
            contabilidadCompleta: false,
            planConfig: defaultPlan,
          },
          ivaAdjustments: input.ivaAdjustments || {},
        })
        .returning();

      await tx
        .insert(rucMemberships)
        .values({
          userId: ownerRow.id,
          rucAccountId: created.id,
          role: 'OWNER',
          estado: 'ACTIVO',
        })
        .onConflictDoNothing();

      if (vaultRecord) {
        await tx.insert(p12Vault).values({
          rucAccountId: created.id,
          fileName: vaultRecord.fileName,
          subjectName: safeCert?.subjectName || vaultRecord.fileName,
          issuerName: safeCert?.issuerName || null,
          rucDetected: safeCert?.rucDetected || null,
          certSerial: vaultRecord.certSerial,
          validFrom: parseSafeTimestamp(safeCert?.validFrom),
          certNotAfter: vaultRecord.certNotAfter,
          uploadedAt: parseSafeTimestamp(safeCert?.uploadedAt) ?? new Date(),
          p12Ciphertext: vaultRecord.p12Enc.ciphertext,
          p12Iv: vaultRecord.p12Enc.iv,
          p12Tag: vaultRecord.p12Enc.tag,
          passwordCiphertext: vaultRecord.passEnc.ciphertext,
          passwordIv: vaultRecord.passEnc.iv,
          passwordTag: vaultRecord.passEnc.tag,
          kmsKeyVersion: getVaultKeyVersion(),
          rotatedAt: new Date(),
        });
      }

      if (input.ivaAdjustments) {
        await syncIvaPeriodAdjustmentsTx(tx, created.id, input.ivaAdjustments, ownerRow.id);
      }

      const clientRows = dedupeByKey(input.clients || [], (c) => c.id);
      if (clientRows.length > 0) {
        await insertClientsCompat(tx, created.id, clientRows);
      }

      const productRows = dedupeByKey(input.products || [], (p) => p.id);
      if (productRows.length > 0) {
        await insertProductsCompat(tx, created.id, productRows);
      }

      const compRows = dedupeComprobantesForUniqueIndexes(input.comprobantes || []);
      if (compRows.length > 0) {
        await tx
          .insert(comprobantes)
          .values(compRows.map((c) => buildComprobanteDbRow(created.id, c)));
        await syncSecuencialesFromComprobantesTx(tx, created.id, compRows);
      }

      const recRows = dedupeRecibidosForUniqueIndexes(input.recibidos || []);
      if (recRows.length > 0) {
        const insertedRec = await tx
          .insert(recibidos)
          .values(recRows.map((r) => buildRecibidoDbRow(created.id, r)))
          .returning({ id: recibidos.id, payload: recibidos.payload });
        await syncRecibidoRetencionesTx(tx, created.id, insertedRec);
      }

      const comRows = dedupeByKey(input.comercialDocs || [], (d) => d.id);
      if (comRows.length > 0) {
        const compMap = await resolveComprobanteIdMap(tx, created.id);
        await tx
          .insert(comercialDocs)
          .values(comRows.map((d) => buildComercialRow(created.id, d, compMap)));
      }

      const movRows = dedupeByKey(input.movimientos || [], (m) => m.id);
      if (movRows.length > 0) {
        const [prodMap, defaultBodegaId] = await Promise.all([
          resolveProductIdMap(tx, created.id),
          ensureDefaultBodegaIdTx(tx, created.id),
        ]);
        await tx
          .insert(inventarioMovimientos)
          .values(movRows.map((m) => buildMovimientoRow(created.id, m, prodMap, defaultBodegaId)));
      }

      return { account: created, owner: ownerRow };
    });

    await provisionTenantAccountingDefaults(account.id).catch((seedErr) => {
      console.warn('No se pudo sembrar contabilidad base al registrar empresa:', seedErr);
    });

    const { token } = await createSessionForAccount(account.id, owner.id, input.sessionMeta);
    const workspace = await loadFullPayloadByAccount(account, {
      role: 'OWNER',
      userEmail: owner.email,
    });
    return { token, workspace, userId: owner.id, rucAccountId: account.id };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message === 'DUPLICATE_RUC' || error.message.startsWith('INVALID_P12:'))
    ) {
      throw error;
    }
    console.error('Error in registerIndependentAccount:', error);
    throw new Error('No se pudo registrar el RUC en el servidor.', { cause: error });
  }
}

export async function loginIndependentAccount(
  ruc: string,
  password: string,
  email?: string,
  sessionMeta?: SessionMeta
): Promise<{
  token: string;
  workspace: FullWorkspacePayload;
  userId: number;
  rucAccountId: number;
  role: RucMembershipRole;
} | null> {
  try {
    const cleanEmail = (email || '').trim().toLowerCase();

    // Member login (ACCOUNTANT / ADMIN / OPERATOR / OWNER via email) by RUC + Email + Password
    if (cleanEmail) {
      type MemberCandidate = {
        account: typeof rucAccounts.$inferSelect;
        user: {
          id: number;
          uid: string;
          email: string;
          passwordHash: string;
          passwordSalt: string;
        };
        role: RucMembershipRole;
        estado: string;
      };

      const candidates: MemberCandidate[] = [];
      const seenKeys = new Set<string>();
      const pushCandidate = (c: MemberCandidate) => {
        const key = `${c.account.id}:${c.user.id}`;
        if (seenKeys.has(key)) return;
        seenKeys.add(key);
        candidates.push(c);
      };

      // 1) Active membership matching lower(users.email)
      try {
        const rows = await db
          .select({
            account: rucAccounts,
            user: {
              id: users.id,
              uid: users.uid,
              email: users.email,
              passwordHash: users.passwordHash,
              passwordSalt: users.passwordSalt,
            },
            role: rucMemberships.role,
            estado: rucMemberships.estado,
          })
          .from(rucAccounts)
          .innerJoin(rucMemberships, eq(rucMemberships.rucAccountId, rucAccounts.id))
          .innerJoin(users, eq(users.id, rucMemberships.userId))
          .where(and(eq(rucAccounts.ruc, ruc), sql`lower(${users.email}) = ${cleanEmail}`))
          .limit(10);

        for (const r of rows) {
          if (r.estado === 'ACTIVO') pushCandidate(r);
        }
      } catch (err) {
        const e = err as { code?: string; cause?: { code?: string } };
        if ((e?.cause?.code || e?.code) !== '42P01') throw err;
      }

      // 2) Owner fallback where real email is stored in ruc_accounts.email (e.g. users.email fell back to <ruc>@contaec.local)
      const ownerRows = await db
        .select({
          account: rucAccounts,
          user: {
            id: users.id,
            uid: users.uid,
            email: users.email,
            passwordHash: users.passwordHash,
            passwordSalt: users.passwordSalt,
          },
        })
        .from(rucAccounts)
        .innerJoin(users, eq(rucAccounts.userId, users.id))
        .where(
          and(
            eq(rucAccounts.ruc, ruc),
            eq(rucAccounts.isDemo, false),
            sql`(lower(${users.email}) = ${cleanEmail} OR lower(${rucAccounts.email}) = ${cleanEmail})`
          )
        )
        .limit(10);

      for (const o of ownerRows) {
        pushCandidate({ account: o.account, user: o.user, role: 'OWNER', estado: 'ACTIVO' });
      }

      if (candidates.length === 0) {
        console.warn(`Login denied (member): ruc=${ruc} reason=NOT_FOUND`);
        return null;
      }

      let matched: MemberCandidate | null = null;
      let matchedLegacyCreds: { passwordHash: string; passwordSalt: string } | null = null;

      for (const candidate of candidates) {
        let hashToCheck = candidate.user.passwordHash;
        let saltToCheck = candidate.user.passwordSalt;
        let migratedFromLegacy = false;

        if ((!hashToCheck || !saltToCheck) && candidate.role === 'OWNER') {
          const legacy = await readLegacyAccountCredentials(candidate.account.id);
          if (legacy) {
            hashToCheck = legacy.passwordHash;
            saltToCheck = legacy.passwordSalt;
            migratedFromLegacy = true;
          }
        }
        if (!hashToCheck || !saltToCheck) continue;

        const valid = await verifyServerPassword(password, saltToCheck, hashToCheck);
        if (valid) {
          matched = candidate;
          if (migratedFromLegacy) {
            matchedLegacyCreds = { passwordHash: hashToCheck, passwordSalt: saltToCheck };
          }
          break;
        }
      }

      if (!matched) {
        console.warn(`Login denied (member): ruc=${ruc} reason=INVALID_PASSWORD`);
        return null;
      }

      if (matchedLegacyCreds) {
        await db
          .update(users)
          .set(matchedLegacyCreds)
          .where(eq(users.id, matched.user.id));
      }

      const { token } = await createSessionForAccount(matched.account.id, matched.user.id, sessionMeta);
      const workspace = await loadFullPayloadByAccount(matched.account, {
        role: matched.role,
        userEmail: matched.user.email,
      });
      return {
        token,
        workspace,
        userId: matched.user.id,
        rucAccountId: matched.account.id,
        role: matched.role,
      };
    }

    // Owner login by RUC + Password (matches ruc:${ruc} first, then any other non-demo owner of that RUC)
    const ownerUid = `ruc:${ruc}`;
    const candidateRows = await db
      .select({
        account: rucAccounts,
        owner: {
          id: users.id,
          uid: users.uid,
          email: users.email,
          passwordHash: users.passwordHash,
          passwordSalt: users.passwordSalt,
        },
      })
      .from(rucAccounts)
      .innerJoin(users, eq(rucAccounts.userId, users.id))
      .where(and(eq(rucAccounts.ruc, ruc), eq(rucAccounts.isDemo, false)))
      .limit(10);

    if (candidateRows.length === 0) {
      console.warn(`Login denied (owner): ruc=${ruc} reason=ACCOUNT_NOT_FOUND`);
      return null;
    }

    const orderedCandidates = [...candidateRows].sort((a, b) => {
      const aPrimary = a.owner.uid === ownerUid ? 1 : 0;
      const bPrimary = b.owner.uid === ownerUid ? 1 : 0;
      return bPrimary - aPrimary;
    });

    let matched: (typeof orderedCandidates)[number] | null = null;
    let matchedLegacyCreds: { passwordHash: string; passwordSalt: string } | null = null;

    for (const candidate of orderedCandidates) {
      let hashToCheck = candidate.owner.passwordHash;
      let saltToCheck = candidate.owner.passwordSalt;
      let migratedFromLegacy = false;

      if (!hashToCheck || !saltToCheck) {
        const legacy = await readLegacyAccountCredentials(candidate.account.id);
        if (legacy) {
          hashToCheck = legacy.passwordHash;
          saltToCheck = legacy.passwordSalt;
          migratedFromLegacy = true;
        }
      }
      if (!hashToCheck || !saltToCheck) continue;

      const valid = await verifyServerPassword(password, saltToCheck, hashToCheck);
      if (valid) {
        matched = candidate;
        if (migratedFromLegacy) {
          matchedLegacyCreds = { passwordHash: hashToCheck, passwordSalt: saltToCheck };
        }
        break;
      }
    }

    if (!matched) {
      console.warn(`Login denied (owner): ruc=${ruc} reason=INVALID_PASSWORD`);
      return null;
    }

    const { account, owner } = matched;

    if (matchedLegacyCreds) {
      await db
        .update(users)
        .set(matchedLegacyCreds)
        .where(eq(users.id, owner.id));
    }

    // Ensure OWNER membership exists (idempotent backfill on login)
    try {
      await db
        .insert(rucMemberships)
        .values({
          userId: owner.id,
          rucAccountId: account.id,
          role: 'OWNER',
          estado: 'ACTIVO',
        })
        .onConflictDoNothing();
    } catch (err) {
      const e = err as { code?: string; cause?: { code?: string } };
      if ((e?.cause?.code || e?.code) !== '42P01') throw err;
    }

    const { token } = await createSessionForAccount(account.id, owner.id, sessionMeta);
    const workspace = await loadFullPayloadByAccount(account, {
      role: 'OWNER',
      userEmail: owner.email,
    });
    return { token, workspace, userId: owner.id, rucAccountId: account.id, role: 'OWNER' };
  } catch (error) {
    console.error('Error in loginIndependentAccount:', error);
    throw new Error('No se pudo iniciar sesión en este momento.', { cause: error });
  }
}

export async function enterDemoAccount(
  seed: {
    issuerConfig: IssuerConfig;
    clients?: Client[];
    products?: Product[];
    comprobantes?: Comprobante[];
    recibidos?: ComprobanteRecibido[];
    comercialDocs?: DocumentoComercial[];
    movimientos?: InventarioMovimiento[];
    ivaAdjustments?: Record<string, IvaAdjustmentRecord>;
  },
  sessionMeta?: SessionMeta
): Promise<{ token: string; workspace: FullWorkspacePayload }> {
  try {
    const ownerUid = `demo:${DEMO_RUC}`;
    const owner = await ensureLocalOwnerUser(
      ownerUid,
      seed.issuerConfig.email || 'ejemplo@contaec.local',
      seed.issuerConfig.nombreComercial || seed.issuerConfig.razonSocial
    );

    const existing = await db
      .select()
      .from(rucAccounts)
      .where(and(eq(rucAccounts.userId, owner.id), eq(rucAccounts.ruc, DEMO_RUC)))
      .limit(1);

    let account = existing[0];
    if (!account) {
      account = await db.transaction(async (tx) => {
        const [created] = await tx
          .insert(rucAccounts)
          .values({
            userId: owner.id,
            ruc: DEMO_RUC,
            razonSocial: seed.issuerConfig.razonSocial.trim().toUpperCase(),
            nombreComercial: (seed.issuerConfig.nombreComercial || seed.issuerConfig.razonSocial)
              .trim()
              .toUpperCase(),
            email: (seed.issuerConfig.email || '').trim().toLowerCase(),
            isDemo: true,
            issuerConfig: seed.issuerConfig,
            ivaAdjustments: seed.ivaAdjustments || {},
          })
          .returning();

        await tx
          .insert(rucMemberships)
          .values({
            userId: owner.id,
            rucAccountId: created.id,
            role: 'OWNER',
            estado: 'ACTIVO',
          })
          .onConflictDoNothing();

        if (seed.ivaAdjustments) {
          await syncIvaPeriodAdjustmentsTx(tx, created.id, seed.ivaAdjustments, owner.id);
        }

        const clientRows = dedupeByKey(seed.clients || [], (c) => c.id);
        if (clientRows.length > 0) {
          await insertClientsCompat(tx, created.id, clientRows);
        }

        const productRows = dedupeByKey(seed.products || [], (p) => p.id);
        if (productRows.length > 0) {
          await insertProductsCompat(tx, created.id, productRows);
        }

        const compRows = dedupeComprobantesForUniqueIndexes(seed.comprobantes || []);
        if (compRows.length > 0) {
          await tx
            .insert(comprobantes)
            .values(compRows.map((c) => buildComprobanteDbRow(created.id, c)));
          await syncSecuencialesFromComprobantesTx(tx, created.id, compRows);
        }

        const recRows = dedupeRecibidosForUniqueIndexes(seed.recibidos || []);
        if (recRows.length > 0) {
          const insertedRec = await tx
            .insert(recibidos)
            .values(recRows.map((r) => buildRecibidoDbRow(created.id, r)))
            .returning({ id: recibidos.id, payload: recibidos.payload });
          await syncRecibidoRetencionesTx(tx, created.id, insertedRec);
        }

        const comRows = dedupeByKey(seed.comercialDocs || [], (d) => d.id);
        if (comRows.length > 0) {
          const compMap = await resolveComprobanteIdMap(tx, created.id);
          await tx
            .insert(comercialDocs)
            .values(comRows.map((d) => buildComercialRow(created.id, d, compMap)));
        }

        return created;
      });
      await provisionTenantAccountingDefaults(account.id).catch((seedErr) => {
        console.warn('No se pudo sembrar contabilidad base en empresa demo:', seedErr);
      });
    } else {
      await db
        .insert(rucMemberships)
        .values({
          userId: owner.id,
          rucAccountId: account.id,
          role: 'OWNER',
          estado: 'ACTIVO',
        })
        .onConflictDoNothing();
    }

    const { token } = await createSessionForAccount(account.id, owner.id, sessionMeta);
    const workspace = await loadFullPayloadByAccount(account, {
      role: 'OWNER',
      userEmail: owner.email,
    });
    return { token, workspace };
  } catch (error) {
    console.error('Error in enterDemoAccount:', error);
    throw new Error('No se pudo abrir la empresa de ejemplo.', { cause: error });
  }
}

export async function getWorkspaceById(
  rucAccountId: number,
  extras?: { role?: RucMembershipRole; userEmail?: string }
): Promise<FullWorkspacePayload | null> {
  try {
    const rows = await db
      .select()
      .from(rucAccounts)
      .where(eq(rucAccounts.id, rucAccountId))
      .limit(1);
    if (rows.length === 0) return null;
    return await loadFullPayloadByAccount(rows[0], extras);
  } catch (error) {
    console.error('Error in getWorkspaceById:', error);
    throw new Error('No se pudo cargar la información contable.', { cause: error });
  }
}

export async function replaceWorkspaceSliceById(
  rucAccountId: number,
  slice: WorkspaceSliceName,
  items: unknown[]
): Promise<boolean> {
  try {
    await db.transaction(async (tx) => {
      switch (slice) {
        case 'clients': {
          const valid = dedupeByKey(items as Client[], (c) => c?.id).map(
            (c) => normalizeClientLeadingZero(c).client
          );
          await tx.delete(clients).where(eq(clients.rucAccountId, rucAccountId));
          if (valid.length > 0) {
            await insertClientsCompat(tx, rucAccountId, valid);
          }
          break;
        }
        case 'products': {
          const valid = dedupeByKey(items as Product[], (p) => p?.id);
          // Detach composite FK links before slice replace, then relink by external productId
          await tx
            .update(inventarioMovimientos)
            .set({ productId: null })
            .where(eq(inventarioMovimientos.rucAccountId, rucAccountId));
          await tx.delete(products).where(eq(products.rucAccountId, rucAccountId));
          if (valid.length > 0) {
            await insertProductsCompat(tx, rucAccountId, valid);
            const prodMap = await resolveProductIdMap(tx, rucAccountId);
            const movRows = await tx
              .select({ id: inventarioMovimientos.id, payload: inventarioMovimientos.payload })
              .from(inventarioMovimientos)
              .where(eq(inventarioMovimientos.rucAccountId, rucAccountId));
            for (const m of movRows) {
              const newProdId = m.payload?.productId ? prodMap.get(m.payload.productId) ?? null : null;
              if (newProdId !== null) {
                await tx
                  .update(inventarioMovimientos)
                  .set({ productId: newProdId })
                  .where(
                    and(
                      eq(inventarioMovimientos.id, m.id),
                      eq(inventarioMovimientos.rucAccountId, rucAccountId)
                    )
                  );
              }
            }
          }
          break;
        }
        case 'comprobantes': {
          const valid = dedupeComprobantesForUniqueIndexes(items as Comprobante[]);
          // Detach composite FK links from comercial_docs / guias_remision before replacing comprobantes
          await tx
            .update(comercialDocs)
            .set({ comprobanteId: null })
            .where(eq(comercialDocs.rucAccountId, rucAccountId));
          await tx
            .update(guiasRemision)
            .set({ comprobanteId: null })
            .where(eq(guiasRemision.rucAccountId, rucAccountId));
          // Preserve server-issued Retenciones (07) so frontend slice sync never wipes them.
          await tx
            .delete(comprobantes)
            .where(
              and(eq(comprobantes.rucAccountId, rucAccountId), ne(comprobantes.tipoDocumento, '07'))
            );
          if (valid.length > 0) {
            await tx
              .insert(comprobantes)
              .values(valid.map((c) => buildComprobanteDbRow(rucAccountId, c)));
            await syncSecuencialesFromComprobantesTx(tx, rucAccountId, valid);
            const compMap = await resolveComprobanteIdMap(tx, rucAccountId);
            const cDocs = await tx
              .select({ id: comercialDocs.id, payload: comercialDocs.payload })
              .from(comercialDocs)
              .where(eq(comercialDocs.rucAccountId, rucAccountId));
            for (const d of cDocs) {
              const extId = d.payload?.facturaId;
              const newCompId = extId ? compMap.get(extId) ?? null : null;
              if (newCompId !== null) {
                await tx
                  .update(comercialDocs)
                  .set({ comprobanteId: newCompId })
                  .where(and(eq(comercialDocs.id, d.id), eq(comercialDocs.rucAccountId, rucAccountId)));
              }
            }
          }
          break;
        }
        case 'recibidos': {
          const valid = dedupeRecibidosForUniqueIndexes(items as ComprobanteRecibido[]);
          await tx
            .delete(comprobanteRetenciones)
            .where(
              and(
                eq(comprobanteRetenciones.rucAccountId, rucAccountId),
                eq(comprobanteRetenciones.direccion, 'RECIBIDA')
              )
            );
          await tx.delete(recibidos).where(eq(recibidos.rucAccountId, rucAccountId));
          if (valid.length > 0) {
            const inserted = await tx
              .insert(recibidos)
              .values(valid.map((r) => buildRecibidoDbRow(rucAccountId, r)))
              .returning({ id: recibidos.id, payload: recibidos.payload });
            await syncRecibidoRetencionesTx(tx, rucAccountId, inserted);
          }
          break;
        }
        case 'comercialDocs': {
          const valid = dedupeByKey(items as DocumentoComercial[], (d) => d?.id);
          await tx.delete(comercialDocs).where(eq(comercialDocs.rucAccountId, rucAccountId));
          if (valid.length > 0) {
            const compMap = await resolveComprobanteIdMap(tx, rucAccountId);
            await tx
              .insert(comercialDocs)
              .values(valid.map((d) => buildComercialRow(rucAccountId, d, compMap)));
          }
          break;
        }
        case 'movimientos': {
          const valid = dedupeByKey(items as InventarioMovimiento[], (m) => m?.id);
          await tx
            .delete(inventarioMovimientos)
            .where(eq(inventarioMovimientos.rucAccountId, rucAccountId));
          if (valid.length > 0) {
            const [prodMap, defaultBodegaId] = await Promise.all([
              resolveProductIdMap(tx, rucAccountId),
              ensureDefaultBodegaIdTx(tx, rucAccountId),
            ]);
            await tx
              .insert(inventarioMovimientos)
              .values(valid.map((m) => buildMovimientoRow(rucAccountId, m, prodMap, defaultBodegaId)));
          }
          break;
        }
      }

      await tx
        .update(rucAccounts)
        .set({ updatedAt: new Date() })
        .where(eq(rucAccounts.id, rucAccountId));
    });

    return true;
  } catch (error) {
    console.error(`Error in replaceWorkspaceSliceById(${slice}):`, error);
    throw new Error('No se pudieron guardar los cambios en la nube.', { cause: error });
  }
}

export async function updateWorkspaceMetaById(
  rucAccountId: number,
  patch: {
    issuerConfig?: IssuerConfig;
    certificate?: unknown;
    clearCertificate?: boolean;
    ivaAdjustments?: Record<string, IvaAdjustmentRecord>;
    razonSocial?: string;
    nombreComercial?: string;
    email?: string;
    actorUserId?: number | null;
  }
): Promise<WorkspaceSummary | null> {
  try {
    return await db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(rucAccounts)
        .where(eq(rucAccounts.id, rucAccountId))
        .limit(1);
      if (existing.length === 0) return null;
      const account = existing[0];

      const updates: Partial<typeof rucAccounts.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (patch.issuerConfig) {
        const prevCumplidas = account.issuerConfig?.obligacionesCumplidas;
        const prevContabilidad = account.issuerConfig?.contabilidad;
        const prevPlanConfig = account.issuerConfig?.planConfig;
        const invPermitted = account.isDemo || isModulePermittedByPlan('inventarios', account.issuerConfig);
        const niifPermitted = account.isDemo || isModulePermittedByPlan('contabilidad', account.issuerConfig);
        const sanitizedIssuer: IssuerConfig = {
          ...patch.issuerConfig,
          nombreComercial: cleanNombreComercial(patch.issuerConfig.nombreComercial),
          // Security: prevent taxpayers from self-enabling modules outside their assigned plan
          llevaInventario: invPermitted
            ? patch.issuerConfig.llevaInventario !== false
            : false,
          contabilidadCompleta: niifPermitted
            ? patch.issuerConfig.contabilidadCompleta === true
            : false,
          ...(patch.issuerConfig.obligacionesCumplidas !== undefined
            ? { obligacionesCumplidas: patch.issuerConfig.obligacionesCumplidas }
            : prevCumplidas
              ? { obligacionesCumplidas: prevCumplidas }
              : {}),
          ...(patch.issuerConfig.contabilidad !== undefined
            ? { contabilidad: patch.issuerConfig.contabilidad }
            : prevContabilidad
              ? { contabilidad: prevContabilidad }
              : {}),
          // Security: never allow tenant self-service settings PUT to alter planConfig
          ...(prevPlanConfig ? { planConfig: prevPlanConfig } : {}),
        };
        updates.issuerConfig = sanitizedIssuer;
        updates.razonSocial = (sanitizedIssuer.razonSocial || account.razonSocial)
          .trim()
          .toUpperCase();
        updates.nombreComercial =
          cleanNombreComercial(sanitizedIssuer.nombreComercial) ||
          sanitizedIssuer.razonSocial?.trim().toUpperCase() ||
          cleanNombreComercial(account.nombreComercial) ||
          account.razonSocial;
        if (typeof sanitizedIssuer.email === 'string') {
          updates.email = sanitizedIssuer.email.trim().toLowerCase();
        }
      }
      if (patch.razonSocial) updates.razonSocial = patch.razonSocial.trim().toUpperCase();
      if (patch.nombreComercial !== undefined) {
        updates.nombreComercial =
          cleanNombreComercial(patch.nombreComercial) ||
          updates.razonSocial ||
          account.razonSocial;
      }
      if (typeof patch.email === 'string') updates.email = patch.email.trim().toLowerCase();
      if (patch.clearCertificate) {
        await tx.delete(p12Vault).where(eq(p12Vault.rucAccountId, rucAccountId));
      }
      if (patch.ivaAdjustments && typeof patch.ivaAdjustments === 'object') {
        updates.ivaAdjustments = patch.ivaAdjustments;
        await syncIvaPeriodAdjustmentsTx(
          tx,
          rucAccountId,
          patch.ivaAdjustments,
          patch.actorUserId
        );
      }

      const [updated] = await tx
        .update(rucAccounts)
        .set(updates)
        .where(eq(rucAccounts.id, rucAccountId))
        .returning();
      const certInfo = await getCertificateInfoFromVault(tx, rucAccountId);
      return toSummary(updated, { certificate: certInfo });
    });
  } catch (error) {
    console.error('Error in updateWorkspaceMetaById:', error);
    throw new Error('No se pudo actualizar la configuración de la empresa.', { cause: error });
  }
}

export async function replaceFullWorkspaceById(
  rucAccountId: number,
  payload: {
    issuer?: IssuerConfig;
    ivaAdjustments?: Record<string, IvaAdjustmentRecord>;
    clients?: Client[];
    products?: Product[];
    comprobantes?: Comprobante[];
    recibidos?: ComprobanteRecibido[];
    comercialDocs?: DocumentoComercial[];
    movimientos?: InventarioMovimiento[];
    actorUserId?: number | null;
  }
): Promise<boolean> {
  try {
    await db.transaction(async (tx) => {
      const metaPatch: Partial<typeof rucAccounts.$inferInsert> = { updatedAt: new Date() };
      if (payload.issuer) {
        const existingRows = await tx
          .select({ isDemo: rucAccounts.isDemo, issuerConfig: rucAccounts.issuerConfig })
          .from(rucAccounts)
          .where(eq(rucAccounts.id, rucAccountId))
          .limit(1);
        const existingRow = existingRows[0];
        const existingIssuer = existingRow?.issuerConfig;
        const invPermitted = Boolean(existingRow?.isDemo) || isModulePermittedByPlan('inventarios', existingIssuer);
        const niifPermitted = Boolean(existingRow?.isDemo) || isModulePermittedByPlan('contabilidad', existingIssuer);
        metaPatch.issuerConfig = {
          ...payload.issuer,
          llevaInventario: invPermitted ? payload.issuer.llevaInventario !== false : false,
          contabilidadCompleta: niifPermitted ? payload.issuer.contabilidadCompleta === true : false,
          ...(existingIssuer?.planConfig ? { planConfig: existingIssuer.planConfig } : {}),
          ...(payload.issuer.contabilidad === undefined && existingIssuer?.contabilidad
            ? { contabilidad: existingIssuer.contabilidad }
            : {}),
          ...(payload.issuer.obligacionesCumplidas === undefined &&
          existingIssuer?.obligacionesCumplidas
            ? { obligacionesCumplidas: existingIssuer.obligacionesCumplidas }
            : {}),
        };
      }
      if (payload.ivaAdjustments && typeof payload.ivaAdjustments === 'object') {
        metaPatch.ivaAdjustments = payload.ivaAdjustments;
        await syncIvaPeriodAdjustmentsTx(
          tx,
          rucAccountId,
          payload.ivaAdjustments,
          payload.actorUserId
        );
      }
      await tx.update(rucAccounts).set(metaPatch).where(eq(rucAccounts.id, rucAccountId));

      if (Array.isArray(payload.clients)) {
        const valid = dedupeByKey(payload.clients, (c) => c?.id).map(
          (c) => normalizeClientLeadingZero(c).client
        );
        await tx.delete(clients).where(eq(clients.rucAccountId, rucAccountId));
        if (valid.length > 0) {
          await insertClientsCompat(tx, rucAccountId, valid);
        }
      }
      if (Array.isArray(payload.products)) {
        const valid = dedupeByKey(payload.products, (p) => p?.id);
        await tx
          .update(inventarioMovimientos)
          .set({ productId: null })
          .where(eq(inventarioMovimientos.rucAccountId, rucAccountId));
        await tx.delete(products).where(eq(products.rucAccountId, rucAccountId));
        if (valid.length > 0) {
          await insertProductsCompat(tx, rucAccountId, valid);
        }
      }
      if (Array.isArray(payload.comprobantes)) {
        const valid = dedupeComprobantesForUniqueIndexes(payload.comprobantes);
        await tx
          .update(comercialDocs)
          .set({ comprobanteId: null })
          .where(eq(comercialDocs.rucAccountId, rucAccountId));
        await tx
          .update(guiasRemision)
          .set({ comprobanteId: null })
          .where(eq(guiasRemision.rucAccountId, rucAccountId));
        await tx
          .delete(comprobantes)
          .where(
            and(eq(comprobantes.rucAccountId, rucAccountId), ne(comprobantes.tipoDocumento, '07'))
          );
        if (valid.length > 0) {
          await tx
            .insert(comprobantes)
            .values(valid.map((c) => buildComprobanteDbRow(rucAccountId, c)));
          await syncSecuencialesFromComprobantesTx(tx, rucAccountId, valid);
        }
      }
      if (Array.isArray(payload.recibidos)) {
        const valid = dedupeRecibidosForUniqueIndexes(payload.recibidos);
        await tx
          .delete(comprobanteRetenciones)
          .where(
            and(
              eq(comprobanteRetenciones.rucAccountId, rucAccountId),
              eq(comprobanteRetenciones.direccion, 'RECIBIDA')
            )
          );
        await tx.delete(recibidos).where(eq(recibidos.rucAccountId, rucAccountId));
        if (valid.length > 0) {
          const inserted = await tx
            .insert(recibidos)
            .values(valid.map((r) => buildRecibidoDbRow(rucAccountId, r)))
            .returning({ id: recibidos.id, payload: recibidos.payload });
          await syncRecibidoRetencionesTx(tx, rucAccountId, inserted);
        }
      }
      if (Array.isArray(payload.comercialDocs)) {
        const valid = dedupeByKey(payload.comercialDocs, (d) => d?.id);
        await tx.delete(comercialDocs).where(eq(comercialDocs.rucAccountId, rucAccountId));
        if (valid.length > 0) {
          const compMap = await resolveComprobanteIdMap(tx, rucAccountId);
          await tx
            .insert(comercialDocs)
            .values(valid.map((d) => buildComercialRow(rucAccountId, d, compMap)));
        }
      }
      if (Array.isArray(payload.movimientos)) {
        const valid = dedupeByKey(payload.movimientos, (m) => m?.id);
        await tx
          .delete(inventarioMovimientos)
          .where(eq(inventarioMovimientos.rucAccountId, rucAccountId));
        if (valid.length > 0) {
          const [prodMap, defaultBodegaId] = await Promise.all([
            resolveProductIdMap(tx, rucAccountId),
            ensureDefaultBodegaIdTx(tx, rucAccountId),
          ]);
          await tx
            .insert(inventarioMovimientos)
            .values(valid.map((m) => buildMovimientoRow(rucAccountId, m, prodMap, defaultBodegaId)));
        }
      }
    });

    return true;
  } catch (error) {
    console.error('Error in replaceFullWorkspaceById:', error);
    throw new Error('No se pudo sincronizar el respaldo completo en la nube.', { cause: error });
  }
}

export async function saveP12VaultCredential(
  rucAccountId: number,
  params: { p12Base64: string; p12Password: string; fileName: string }
): Promise<{ ok: true; summary: WorkspaceSummary } | { ok: false; error: string }> {
  const check = verifyP12BufferOnServer({
    p12Base64: params.p12Base64,
    password: params.p12Password,
    fileName: params.fileName,
  });
  if (!check.ok) {
    return check;
  }

  try {
    const p12Enc = encryptVaultSecret(params.p12Base64);
    const passEnc = encryptVaultSecret(params.p12Password);
    const certSerial = check.info.serialNumber || null;
    const certNotAfter = parseSafeTimestamp(check.info.validTo);
    const kmsKeyVersion = getVaultKeyVersion();

    const updated = await db.transaction(async (tx) => {
      const existingVault = await tx
        .select({ id: p12Vault.id })
        .from(p12Vault)
        .where(eq(p12Vault.rucAccountId, rucAccountId))
        .limit(1);

      if (existingVault.length > 0) {
        await tx
          .update(p12Vault)
          .set({
            fileName: check.info.fileName,
            subjectName: check.info.subjectName,
            issuerName: check.info.issuerName || null,
            rucDetected: check.info.rucDetected || null,
            certSerial,
            validFrom: parseSafeTimestamp(check.info.validFrom),
            certNotAfter,
            uploadedAt: parseSafeTimestamp(check.info.uploadedAt) ?? new Date(),
            p12Ciphertext: p12Enc.ciphertext,
            p12Iv: p12Enc.iv,
            p12Tag: p12Enc.tag,
            passwordCiphertext: passEnc.ciphertext,
            passwordIv: passEnc.iv,
            passwordTag: passEnc.tag,
            kmsKeyVersion,
            rotatedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(p12Vault.rucAccountId, rucAccountId));
      } else {
        await tx.insert(p12Vault).values({
          rucAccountId,
          fileName: check.info.fileName,
          subjectName: check.info.subjectName,
          issuerName: check.info.issuerName || null,
          rucDetected: check.info.rucDetected || null,
          certSerial,
          validFrom: parseSafeTimestamp(check.info.validFrom),
          certNotAfter,
          uploadedAt: parseSafeTimestamp(check.info.uploadedAt) ?? new Date(),
          p12Ciphertext: p12Enc.ciphertext,
          p12Iv: p12Enc.iv,
          p12Tag: p12Enc.tag,
          passwordCiphertext: passEnc.ciphertext,
          passwordIv: passEnc.iv,
          passwordTag: passEnc.tag,
          kmsKeyVersion,
          rotatedAt: new Date(),
        });
      }

      const [account] = await tx
        .update(rucAccounts)
        .set({ updatedAt: new Date() })
        .where(eq(rucAccounts.id, rucAccountId))
        .returning();

      return account;
    });

    if (!updated) {
      return { ok: false, error: 'Empresa no encontrada.' };
    }
    return { ok: true, summary: toSummary(updated, { certificate: check.info }) };
  } catch (error) {
    console.error('Error in saveP12VaultCredential:', error);
    throw new Error('No se pudo guardar la firma electrónica cifrada.', { cause: error });
  }
}

export async function verifyStoredP12Credential(rucAccountId: number): Promise<
  | {
      ok: true;
      subjectName: string;
      issuerName: string;
      validTo: string;
      daysRemaining: number;
      expired: boolean;
    }
  | { ok: false; error: string }
> {
  try {
    const rows = await db
      .select({
        fileName: p12Vault.fileName,
        p12Ciphertext: p12Vault.p12Ciphertext,
        p12Iv: p12Vault.p12Iv,
        p12Tag: p12Vault.p12Tag,
        passwordCiphertext: p12Vault.passwordCiphertext,
        passwordIv: p12Vault.passwordIv,
        passwordTag: p12Vault.passwordTag,
      })
      .from(p12Vault)
      .where(eq(p12Vault.rucAccountId, rucAccountId))
      .limit(1);

    if (rows.length === 0) {
      return { ok: false, error: 'Aún no hay una firma .p12 guardada con su clave.' };
    }
    const row = rows[0];
    let p12Base64 = '';
    let password = '';
    try {
      p12Base64 = decryptVaultSecret({
        ciphertext: row.p12Ciphertext,
        iv: row.p12Iv,
        tag: row.p12Tag,
      });
      password = decryptVaultSecret({
        ciphertext: row.passwordCiphertext,
        iv: row.passwordIv,
        tag: row.passwordTag,
      });
    } catch {
      return {
        ok: false,
        error:
          'No se pudo descifrar la firma guardada. Si el servidor se reinició sin clave fija, vuelve a subir tu .p12.',
      };
    }

    const check = verifyP12BufferOnServer({
      p12Base64,
      password,
      fileName: row.fileName,
    });
    if (!check.ok) {
      return check;
    }

    const expiresMs = new Date(check.info.validTo).getTime();
    const daysRemaining = Math.ceil((expiresMs - Date.now()) / (1000 * 60 * 60 * 24));
    return {
      ok: true,
      subjectName: check.info.subjectName,
      issuerName: check.info.issuerName,
      validTo: check.info.validTo,
      daysRemaining,
      expired: daysRemaining < 0,
    };
  } catch (error) {
    console.error('Error in verifyStoredP12Credential:', error);
    throw new Error('No se pudo verificar la autenticación de la firma.', { cause: error });
  }
}

export async function clearP12VaultCredential(rucAccountId: number): Promise<WorkspaceSummary | null> {
  try {
    const updated = await db.transaction(async (tx) => {
      await tx.delete(p12Vault).where(eq(p12Vault.rucAccountId, rucAccountId));
      const [account] = await tx
        .update(rucAccounts)
        .set({ updatedAt: new Date() })
        .where(eq(rucAccounts.id, rucAccountId))
        .returning();
      return account ?? null;
    });
    return updated ? toSummary(updated, { certificate: null }) : null;
  } catch (error) {
    console.error('Error in clearP12VaultCredential:', error);
    throw new Error('No se pudo eliminar la firma electrónica.', { cause: error });
  }
}
