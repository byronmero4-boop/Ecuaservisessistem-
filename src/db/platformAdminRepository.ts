import crypto from 'node:crypto';
import { pool } from './index.ts';
import { hashServerPassword, verifyServerPassword } from '../lib/authCrypto.ts';
import {
  PLAN_CATALOG,
  TRIAL_DAYS_DEFAULT,
  computeFutureDateISO,
  computeSuggestedPrice,
  todayISODate,
  isValidBillingCycle,
  isValidPlanId,
  isValidSubscriptionStatus,
  resolveEffectivePlan,
  resolveUserPlan,
  type BillingCycle,
  type PlanId,
  type PlanModuleKey,
  type PlanModules,
  type RucPlanConfig,
  type SubscriptionStatus,
  type UserPlanConfig,
} from '../types/plans.ts';
import { PLAN_MODULE_KEYS } from '../types/plans.ts';
import type { IssuerConfig } from '../types/sri.ts';
import {
  fallbackCreateTicket,
  fallbackDeleteTicket,
  fallbackGetConfig,
  fallbackGetConfigs,
  fallbackGetTicketById,
  fallbackInsertConfigIfAbsent,
  fallbackListAllTickets,
  fallbackSetConfig,
  fallbackUpdateTicket,
  isUndefinedTableError,
} from './platformFallbackStore.ts';

const ADMIN_TOKEN_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours
const ADMIN_CONFIG_KEY = 'platform_admin_credentials';
const USER_PLANS_KEY = 'user_plans';
const ALLOWED_PROOF_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/pdf',
]);
const MAX_PROOF_BASE64_BYTES = 4_200_000; // ~3 MB binary

const globalForAdmin = globalThis as unknown as {
  contaEcAdminSecret?: Buffer;
  contaEcAdminSessions?: Map<string, { email: string; issuedAt: number; expiresAt: number }>;
};

function getAdminSessionsMap(): Map<string, { email: string; issuedAt: number; expiresAt: number }> {
  if (!globalForAdmin.contaEcAdminSessions) {
    globalForAdmin.contaEcAdminSessions = new Map();
  }
  return globalForAdmin.contaEcAdminSessions;
}

function getAdminHmacSecret(): Buffer {
  const fromEnv = (process.env.SESSION_SECRET || process.env.P12_ENCRYPTION_KEY || '').trim();
  if (fromEnv) {
    return crypto.createHash('sha256').update(`admin:${fromEnv}`).digest();
  }
  if (!globalForAdmin.contaEcAdminSecret) {
    globalForAdmin.contaEcAdminSecret = crypto.randomBytes(32);
  }
  return globalForAdmin.contaEcAdminSecret;
}

function hashTokenForMap(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function issuePlatformAdminToken(email: string): { token: string; expiresAt: string } {
  const now = Date.now();
  const expiresAt = now + ADMIN_TOKEN_TTL_MS;
  const nonce = crypto.randomBytes(24).toString('base64url');
  const payload = `${expiresAt}.${nonce}`;
  const sig = crypto.createHmac('sha256', getAdminHmacSecret()).update(payload).digest('base64url');
  const token = `padm_${payload}.${sig}`;
  const map = getAdminSessionsMap();
  // Clean expired sessions opportunistically
  for (const [k, v] of map.entries()) {
    if (v.expiresAt <= now) map.delete(k);
  }
  map.set(hashTokenForMap(token), { email, issuedAt: now, expiresAt });
  return { token, expiresAt: new Date(expiresAt).toISOString() };
}

export function verifyPlatformAdminToken(
  rawToken: string | null | undefined
): { email: string; expiresAt: number } | null {
  if (!rawToken || !rawToken.startsWith('padm_')) return null;
  const body = rawToken.slice('padm_'.length);
  const parts = body.split('.');
  if (parts.length !== 3) return null;
  const [expStr, nonce, sig] = parts;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp <= Date.now() || !nonce || !sig) return null;
  const expectedSig = crypto
    .createHmac('sha256', getAdminHmacSecret())
    .update(`${expStr}.${nonce}`)
    .digest('base64url');
  const actualBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (actualBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(actualBuf, expectedBuf)) return null;

  const entry = getAdminSessionsMap().get(hashTokenForMap(rawToken));
  if (!entry || entry.expiresAt <= Date.now()) return null;
  return { email: entry.email, expiresAt: entry.expiresAt };
}

export function revokePlatformAdminToken(rawToken: string | null | undefined): void {
  if (!rawToken) return;
  getAdminSessionsMap().delete(hashTokenForMap(rawToken));
}

export function clearAllPlatformAdminSessions(): void {
  getAdminSessionsMap().clear();
}

function getPgErrorCode(error: unknown): string {
  if (!error || typeof error !== 'object') return '';
  const err = error as { code?: string; cause?: { code?: string } };
  return String(err.cause?.code || err.code || '');
}

function isMissingTableError(error: unknown): boolean {
  return getPgErrorCode(error) === '42P01';
}

function isOptionalSchemaError(error: unknown): boolean {
  const code = getPgErrorCode(error);
  return code === '42P01' || code === '42703' || code === '42501';
}

function safeIso(value: unknown): string {
  if (!value) return new Date().toISOString();
  const d = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

export async function ensurePlatformTables(): Promise<void> {
  // Tables `platform_config` and `platform_support_tickets` are managed via Drizzle schema (src/db/schema.ts).
  // Runtime DB user (`ai_studio_app_user`) does not have CREATE TABLE privileges in schema public.
}

interface StoredAdminCreds {
  email: string;
  passwordHash: string;
  passwordSalt: string;
  claimedAt: string;
}

export interface PlatformAdminStatus {
  configured: boolean;
  source: 'env' | 'db' | 'none';
  emailHint: string | null;
}

function getEnvAdminCreds(): { email: string; passcode: string } | null {
  const passcode = (process.env.PLATFORM_ADMIN_PASSCODE || '').trim();
  if (!passcode) return null;
  const email = (process.env.PLATFORM_ADMIN_EMAIL || 'admin@ecuaservises.com').trim().toLowerCase();
  return { email, passcode };
}

export async function getPlatformAdminStatus(): Promise<PlatformAdminStatus> {
  const envCreds = getEnvAdminCreds();
  if (envCreds) {
    return {
      configured: true,
      source: 'env',
      emailHint: envCreds.email,
    };
  }
  await ensurePlatformTables();
  let stored: StoredAdminCreds | null = null;
  try {
    const res = await pool.query<{ value: StoredAdminCreds }>(
      `SELECT value FROM platform_config WHERE key = $1 LIMIT 1`,
      [ADMIN_CONFIG_KEY]
    );
    stored = res.rows[0]?.value ?? null;
  } catch (err) {
    if (!isUndefinedTableError(err)) throw err;
    stored = await fallbackGetConfig<StoredAdminCreds>(ADMIN_CONFIG_KEY);
  }
  if (stored?.passwordHash && stored?.passwordSalt) {
    return {
      configured: true,
      source: 'db',
      emailHint: stored.email || null,
    };
  }
  return { configured: false, source: 'none', emailHint: null };
}

/**
 * Atomic one-time first-run claim when PLATFORM_ADMIN_PASSCODE is not set.
 * Fails safely if already configured either via env var or DB.
 */
export async function setupPlatformAdmin(
  rawEmail: string,
  rawPassword: string
): Promise<{ ok: true; email: string } | { ok: false; status: number; error: string }> {
  if (getEnvAdminCreds()) {
    return {
      ok: false,
      status: 409,
      error: 'El acceso administrador ya está configurado mediante variable de entorno.',
    };
  }
  const email = rawEmail.trim().toLowerCase();
  const password = rawPassword.trim();
  if (!email || !email.includes('@') || email.length > 160) {
    return { ok: false, status: 400, error: 'Ingresa un correo de administrador válido.' };
  }
  if (password.length < 8) {
    return {
      ok: false,
      status: 400,
      error: 'La contraseña de administrador debe tener al menos 8 caracteres.',
    };
  }

  await ensurePlatformTables();
  const { hashHex, saltHex } = await hashServerPassword(password);
  const value: StoredAdminCreds = {
    email,
    passwordHash: hashHex,
    passwordSalt: saltHex,
    claimedAt: new Date().toISOString(),
  };
  let inserted = false;
  try {
    const insertRes = await pool.query(
      `INSERT INTO platform_config (key, value, updated_at)
       VALUES ($1, $2::jsonb, now())
       ON CONFLICT (key) DO NOTHING
       RETURNING key`,
      [ADMIN_CONFIG_KEY, JSON.stringify(value)]
    );
    inserted = (insertRes.rowCount ?? 0) > 0;
  } catch (err) {
    if (!isUndefinedTableError(err)) throw err;
    inserted = await fallbackInsertConfigIfAbsent(ADMIN_CONFIG_KEY, JSON.stringify(value));
  }
  if (!inserted) {
    return {
      ok: false,
      status: 409,
      error: 'El usuario administrador de planes ya fue configurado previamente.',
    };
  }
  return { ok: true, email };
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export async function verifyPlatformAdminLogin(
  rawEmail: string,
  rawPassword: string
): Promise<{ ok: true; email: string } | { ok: false; status: number; error: string }> {
  const email = rawEmail.trim().toLowerCase();
  const password = rawPassword;
  if (!password) {
    return { ok: false, status: 401, error: 'Credenciales de administrador inválidas.' };
  }

  // Env var always takes precedence over any claimed DB password
  const envCreds = getEnvAdminCreds();
  if (envCreds) {
    const passOk = timingSafeStringEqual(password, envCreds.passcode);
    const emailOk = !email || timingSafeStringEqual(email, envCreds.email);
    if (!passOk || !emailOk) {
      return { ok: false, status: 401, error: 'Credenciales de administrador inválidas.' };
    }
    return { ok: true, email: envCreds.email };
  }

  await ensurePlatformTables();
  let stored: StoredAdminCreds | null = null;
  try {
    const res = await pool.query<{ value: StoredAdminCreds }>(
      `SELECT value FROM platform_config WHERE key = $1 LIMIT 1`,
      [ADMIN_CONFIG_KEY]
    );
    stored = res.rows[0]?.value ?? null;
  } catch (err) {
    if (!isUndefinedTableError(err)) throw err;
    stored = await fallbackGetConfig<StoredAdminCreds>(ADMIN_CONFIG_KEY);
  }
  if (!stored?.passwordHash || !stored?.passwordSalt) {
    return {
      ok: false,
      status: 428,
      error: 'Configura primero la clave de administrador de planes.',
    };
  }

  const emailMatches = !email || timingSafeStringEqual(email, stored.email.toLowerCase());
  const passMatches = await verifyServerPassword(password, stored.passwordSalt, stored.passwordHash);
  if (!emailMatches || !passMatches) {
    return { ok: false, status: 401, error: 'Credenciales de administrador inválidas.' };
  }
  return { ok: true, email: stored.email };
}

export async function getPlatformSystemHealth() {
  await ensurePlatformTables();
  const started = Date.now();
  await pool.query('SELECT 1');
  const dbLatencyMs = Date.now() - started;

  let activeSessions = 0;
  try {
    const sessionsRes = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM sessions WHERE revoked_at IS NULL AND expires_at > now()`
    );
    activeSessions = Number(sessionsRes.rows[0]?.count || 0);
  } catch (err) {
    if (!isOptionalSchemaError(err)) throw err;
  }

  let deadLetterJobs = 0;
  let pendingSriJobs = 0;
  try {
    const jobsRes = await pool.query<{ dead_letter: string; pending: string }>(
      `SELECT
        COUNT(*) FILTER (WHERE estado = 'DEAD_LETTER')::text AS dead_letter,
        COUNT(*) FILTER (WHERE estado IN ('PENDING', 'RETRYING', 'PROCESSING'))::text AS pending
       FROM sri_jobs`
    );
    deadLetterJobs = Number(jobsRes.rows[0]?.dead_letter || 0);
    pendingSriJobs = Number(jobsRes.rows[0]?.pending || 0);
  } catch (err) {
    if (!isOptionalSchemaError(err)) throw err;
  }

  let openTickets = 0;
  let inProgressTickets = 0;
  try {
    const ticketsRes = await pool.query<{ open_count: string; in_progress: string }>(
      `SELECT
        COUNT(*) FILTER (WHERE estado = 'ABIERTO')::text AS open_count,
        COUNT(*) FILTER (WHERE estado = 'EN_PROCESO')::text AS in_progress
       FROM platform_support_tickets`
    );
    openTickets = Number(ticketsRes.rows[0]?.open_count || 0);
    inProgressTickets = Number(ticketsRes.rows[0]?.in_progress || 0);
  } catch (err) {
    if (isUndefinedTableError(err)) {
      try {
        const all = await fallbackListAllTickets();
        openTickets = all.filter((t) => t.estado === 'ABIERTO').length;
        inProgressTickets = all.filter((t) => t.estado === 'EN_PROCESO').length;
      } catch {
        // Ignore optional fallback failure
      }
    } else if (!isOptionalSchemaError(err)) {
      throw err;
    }
  }

  return {
    status: 'OK' as const,
    dbLatencyMs,
    activeSessions,
    deadLetterJobs,
    pendingSriJobs,
    openTickets,
    inProgressTickets,
    checkedAt: new Date().toISOString(),
  };
}

export interface PlatformCompanyRow {
  id: number;
  ruc: string;
  razonSocial: string;
  nombreComercial: string;
  email: string;
  ownerUserId: number;
  ownerEmail: string;
  isDemo: boolean;
  includedInAccountantPlan: boolean;
  managedByAccountant?: {
    userId: number;
    email: string;
    displayName: string | null;
  } | null;
  ambiente: string;
  membersCount: number;
  comprobantesCount: number;
  recibidosCount: number;
  clientsCount: number;
  productsCount: number;
  failedSriJobsCount: number;
  activeSessionsCount: number;
  certNotAfter: string | null;
  hasCertificate: boolean;
  contabilidadCompleta: boolean;
  llevaInventario: boolean;
  planConfig: RucPlanConfig | null;
  effectivePlan: ReturnType<typeof resolveEffectivePlan>;
  createdAt: string;
  updatedAt: string;
}

export interface PlatformUserLinkedCompany {
  id: number;
  ruc: string;
  razonSocial: string;
  nombreComercial: string;
}

export interface PlatformUserRow {
  id: number;
  uid: string;
  email: string;
  displayName: string | null;
  ruc: string | null;
  isAccountant: boolean;
  companiesCount: number;
  linkedCompanies: PlatformUserLinkedCompany[];
  maxRucs: number;
  extraCompaniesCount: number;
  extraMonthlyCost: number;
  roles: string[];
  planConfig: UserPlanConfig | null;
  effectivePlan: ReturnType<typeof resolveUserPlan>;
  createdAt: string;
}

export async function getUserPlansMap(): Promise<Record<string, UserPlanConfig>> {
  try {
    const res = await pool.query<{ value: Record<string, UserPlanConfig> }>(
      `SELECT value FROM platform_config WHERE key = $1 LIMIT 1`,
      [USER_PLANS_KEY]
    );
    const val = res.rows[0]?.value;
    return val && typeof val === 'object' ? val : {};
  } catch (err) {
    if (isUndefinedTableError(err)) {
      try {
        const val = await fallbackGetConfig<Record<string, UserPlanConfig>>(USER_PLANS_KEY);
        return val && typeof val === 'object' ? val : {};
      } catch {
        return {};
      }
    }
    if (isOptionalSchemaError(err)) return {};
    throw err;
  }
}

async function queryCountMapByRucAccount(sqlText: string): Promise<Map<number, number>> {
  const map = new Map<number, number>();
  try {
    const res = await pool.query<{ ruc_account_id: number; cnt: string }>(sqlText);
    for (const row of res.rows) {
      map.set(Number(row.ruc_account_id), Number(row.cnt || 0));
    }
  } catch (err) {
    if (!isOptionalSchemaError(err)) throw err;
  }
  return map;
}

export async function getPlatformOverview(callerAdminEmail?: string) {
  await ensurePlatformTables();

  const [health, userPlansMap] = await Promise.all([
    getPlatformSystemHealth().catch((err) => {
      console.error('getPlatformSystemHealth warning:', err);
      return {
        status: 'OK' as const,
        dbLatencyMs: 0,
        activeSessions: 0,
        deadLetterJobs: 0,
        pendingSriJobs: 0,
        openTickets: 0,
        inProgressTickets: 0,
        checkedAt: new Date().toISOString(),
      };
    }),
    getUserPlansMap(),
  ]);

  // 1. Inspect optional columns on users & ruc_accounts in a single query so older prod schemas never fail
  let hasUsersRucCol = false;
  let hasUsersDisplayNameCol = false;
  let hasRaIsDemo = false;
  let hasRaUpdatedAt = false;
  let hasRaEmail = false;
  let hasRaNombreComercial = false;
  let hasRaIssuerConfig = false;
  try {
    const colRes = await pool.query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name FROM information_schema.columns
       WHERE table_schema = 'public'
         AND (
           (table_name = 'users' AND column_name IN ('ruc', 'display_name'))
           OR (table_name = 'ruc_accounts' AND column_name IN ('is_demo', 'updated_at', 'email', 'nombre_comercial', 'issuer_config'))
         )`
    );
    const has = (t: string, c: string) =>
      colRes.rows.some((r) => r.table_name === t && r.column_name === c);
    hasUsersRucCol = has('users', 'ruc');
    hasUsersDisplayNameCol = has('users', 'display_name');
    hasRaIsDemo = has('ruc_accounts', 'is_demo');
    hasRaUpdatedAt = has('ruc_accounts', 'updated_at');
    hasRaEmail = has('ruc_accounts', 'email');
    hasRaNombreComercial = has('ruc_accounts', 'nombre_comercial');
    hasRaIssuerConfig = has('ruc_accounts', 'issuer_config');
  } catch (err) {
    if (!isOptionalSchemaError(err)) throw err;
  }

  const usersSelectCols = [
    'u.id',
    'u.uid',
    'u.email',
    hasUsersDisplayNameCol ? 'u.display_name' : 'NULL::text AS display_name',
    hasUsersRucCol ? 'u.ruc' : 'NULL::text AS ruc',
    'u.created_at',
  ].join(', ');

  let rawUsers: {
    id: number;
    uid: string;
    email: string;
    display_name: string | null;
    ruc: string | null;
    created_at: Date | string | null;
  }[] = [];
  try {
    const uRes = await pool.query(
      `SELECT ${usersSelectCols} FROM users u ORDER BY u.created_at DESC`
    );
    rawUsers = uRes.rows;
  } catch (err) {
    const code = getPgErrorCode(err);
    throw Object.assign(new Error('USERS_QUERY_FAILED'), { step: 'USERS', pgCode: code, cause: err });
  }

  const userEmailById = new Map<number, string>();
  for (const u of rawUsers) {
    userEmailById.set(Number(u.id), String(u.email || ''));
  }

  // 2. Fetch companies using verified columns, then enrich safely
  const raSelectCols = [
    'ra.id',
    'ra.ruc',
    'ra.razon_social',
    hasRaNombreComercial ? 'ra.nombre_comercial' : "''::text AS nombre_comercial",
    hasRaEmail ? 'ra.email' : "''::text AS email",
    'ra.user_id',
    hasRaIsDemo ? 'ra.is_demo' : 'false AS is_demo',
    hasRaIssuerConfig ? 'ra.issuer_config' : "'{}'::jsonb AS issuer_config",
    'ra.created_at',
    hasRaUpdatedAt ? 'ra.updated_at' : 'ra.created_at AS updated_at',
  ].join(', ');
  const raOrderBy = hasRaIsDemo
    ? 'ORDER BY ra.is_demo ASC, ra.created_at DESC'
    : 'ORDER BY ra.created_at DESC';

  let rawCompanies: {
    id: number;
    ruc: string;
    razon_social: string;
    nombre_comercial: string;
    email: string;
    user_id: number;
    is_demo: boolean;
    issuer_config: IssuerConfig | null;
    created_at: Date | string | null;
    updated_at: Date | string | null;
  }[] = [];
  try {
    const cRes = await pool.query(`SELECT ${raSelectCols} FROM ruc_accounts ra ${raOrderBy}`);
    rawCompanies = cRes.rows;
  } catch (err) {
    if (!isOptionalSchemaError(err)) {
      const code = getPgErrorCode(err);
      throw Object.assign(new Error('COMPANIES_QUERY_FAILED'), { step: 'COMPANIES', pgCode: code, cause: err });
    }
    rawCompanies = [];
  }

  // 3. Optional auxiliary counts & certificate metadata (never crash overview if a table/col differs)
  const [
    membersCountMap,
    comprobantesCountMap,
    recibidosCountMap,
    clientsCountMap,
    productsCountMap,
    failedJobsCountMap,
    activeSessionsCountMap,
  ] = await Promise.all([
    queryCountMapByRucAccount(
      `SELECT ruc_account_id, COUNT(*)::text AS cnt FROM ruc_memberships WHERE estado = 'ACTIVO' GROUP BY ruc_account_id`
    ),
    queryCountMapByRucAccount(
      `SELECT ruc_account_id, COUNT(*)::text AS cnt FROM comprobantes GROUP BY ruc_account_id`
    ),
    queryCountMapByRucAccount(
      `SELECT ruc_account_id, COUNT(*)::text AS cnt FROM recibidos GROUP BY ruc_account_id`
    ),
    queryCountMapByRucAccount(
      `SELECT ruc_account_id, COUNT(*)::text AS cnt FROM clients GROUP BY ruc_account_id`
    ),
    queryCountMapByRucAccount(
      `SELECT ruc_account_id, COUNT(*)::text AS cnt FROM products GROUP BY ruc_account_id`
    ),
    queryCountMapByRucAccount(
      `SELECT ruc_account_id, COUNT(*)::text AS cnt FROM sri_jobs WHERE estado = 'DEAD_LETTER' GROUP BY ruc_account_id`
    ),
    queryCountMapByRucAccount(
      `SELECT ruc_account_id, COUNT(*)::text AS cnt FROM sessions WHERE revoked_at IS NULL AND expires_at > now() GROUP BY ruc_account_id`
    ),
  ]);

  const certByAccount = new Map<number, { certNotAfter: string | null }>();
  try {
    const pvRes = await pool.query<{ ruc_account_id: number; cert_not_after: Date | null }>(
      `SELECT ruc_account_id, cert_not_after FROM p12_vault`
    );
    for (const row of pvRes.rows) {
      certByAccount.set(Number(row.ruc_account_id), {
        certNotAfter: row.cert_not_after ? safeIso(row.cert_not_after) : null,
      });
    }
  } catch (err) {
    if (!isOptionalSchemaError(err)) throw err;
  }

  // Read configured & active platform admin emails so the admin account is NEVER listed as a billable user/plan
  const adminEmailsLower = new Set<string>();
  const envAdminEmail = (process.env.PLATFORM_ADMIN_EMAIL || '').trim().toLowerCase();
  if (envAdminEmail) adminEmailsLower.add(envAdminEmail);
  if (callerAdminEmail && callerAdminEmail.trim()) {
    adminEmailsLower.add(callerAdminEmail.trim().toLowerCase());
  }
  try {
    const adminStatus = await getPlatformAdminStatus();
    if (adminStatus.emailHint) {
      adminEmailsLower.add(adminStatus.emailHint.trim().toLowerCase());
    }
  } catch {
    // Ignore status lookup failures here
  }

  const membershipByUser = new Map<number, { count: number; roles: string[] }>();
  const membershipPairs: { userId: number; rucAccountId: number; role: string }[] = [];
  try {
    const rmAllRes = await pool.query<{
      user_id: number;
      ruc_account_id: number;
      role: string;
    }>(`SELECT user_id, ruc_account_id, role FROM ruc_memberships`);
    const countSets = new Map<number, Set<number>>();
    const roleSets = new Map<number, Set<string>>();
    for (const row of rmAllRes.rows) {
      const uid = Number(row.user_id);
      const raid = Number(row.ruc_account_id);
      const role = String(row.role || '');
      membershipPairs.push({ userId: uid, rucAccountId: raid, role });
      if (!countSets.has(uid)) countSets.set(uid, new Set());
      countSets.get(uid)!.add(raid);
      if (role) {
        if (!roleSets.has(uid)) roleSets.set(uid, new Set());
        roleSets.get(uid)!.add(role);
      }
    }
    for (const [uid, set] of countSets.entries()) {
      membershipByUser.set(uid, {
        count: set.size,
        roles: Array.from(roleSets.get(uid) ?? []),
      });
    }
  } catch (err) {
    if (!isOptionalSchemaError(err)) throw err;
  }

  // Fallback company count by owner user_id when ruc_memberships isn't populated/present
  const ownedCompanyCountByUser = new Map<number, number>();
  const demoOwnedByUser = new Map<number, number>();
  const nonDemoOwnedByUser = new Map<number, number>();
  for (const r of rawCompanies) {
    const uid = Number(r.user_id);
    ownedCompanyCountByUser.set(uid, (ownedCompanyCountByUser.get(uid) || 0) + 1);
    if (Boolean(r.is_demo)) {
      demoOwnedByUser.set(uid, (demoOwnedByUser.get(uid) || 0) + 1);
    } else {
      nonDemoOwnedByUser.set(uid, (nonDemoOwnedByUser.get(uid) || 0) + 1);
    }
  }

  // Identify demo users & platform admin users (excluded from billable lists and KPIs)
  const demoUserIds = new Set<number>();
  const adminUserIds = new Set<number>();
  const accountantUsersById = new Map<
    number,
    { userId: number; email: string; displayName: string | null }
  >();

  for (const u of rawUsers) {
    const userId = Number(u.id);
    const uid = String(u.uid || '');
    const emailLower = String(u.email || '').trim().toLowerCase();
    const isAdmin = adminEmailsLower.has(emailLower);
    const onlyDemoCompany =
      (demoOwnedByUser.get(userId) || 0) > 0 && (nonDemoOwnedByUser.get(userId) || 0) === 0;
    const isDemoUser = uid.startsWith('demo:') || onlyDemoCompany;

    if (isAdmin) adminUserIds.add(userId);
    if (isDemoUser) demoUserIds.add(userId);

    const mem = membershipByUser.get(userId);
    const roles = mem?.roles ?? [];
    const savedCfg = userPlansMap[String(userId)] ?? null;
    const isAcct =
      !isAdmin &&
      !isDemoUser &&
      (uid.startsWith('acct:') ||
        roles.includes('ACCOUNTANT') ||
        savedCfg?.planId === 'CONTADOR');
    if (isAcct) {
      accountantUsersById.set(userId, {
        userId,
        email: String(u.email || ''),
        displayName: u.display_name ?? null,
      });
    }
  }

  // Map each non-demo company to its managing accountant (if any)
  const companyToAccountant = new Map<
    number,
    { userId: number; email: string; displayName: string | null }
  >();
  for (const r of rawCompanies) {
    if (Boolean(r.is_demo)) continue;
    const compId = Number(r.id);
    const ownerAcct = accountantUsersById.get(Number(r.user_id));
    if (ownerAcct) {
      companyToAccountant.set(compId, ownerAcct);
    }
  }
  for (const pair of membershipPairs) {
    if (companyToAccountant.has(pair.rucAccountId)) continue;
    const acct = accountantUsersById.get(pair.userId);
    if (acct) {
      companyToAccountant.set(pair.rucAccountId, acct);
    }
  }

  // Track which companies are linked under each accountant & which shadow owner users belong to them
  const linkedCompaniesByAccountant = new Map<number, PlatformUserLinkedCompany[]>();
  const shadowOwnerUserIds = new Set<number>();

  const companies: PlatformCompanyRow[] = rawCompanies
    .filter((r) => !Boolean(r.is_demo)) // Exclude demo companies from billable plans list
    .map((r) => {
      const compId = Number(r.id);
      const issuer = (r.issuer_config && typeof r.issuer_config === 'object'
        ? r.issuer_config
        : {}) as IssuerConfig;
      const effectivePlan = resolveEffectivePlan(issuer);
      const ownerUserId = Number(r.user_id);
      const ownerEmail = userEmailById.get(ownerUserId) || '';
      const certInfo = certByAccount.get(compId);
      const acct = companyToAccountant.get(compId) ?? null;

      if (acct) {
        if (!linkedCompaniesByAccountant.has(acct.userId)) {
          linkedCompaniesByAccountant.set(acct.userId, []);
        }
        linkedCompaniesByAccountant.get(acct.userId)!.push({
          id: compId,
          ruc: String(r.ruc || ''),
          razonSocial: String(r.razon_social || ''),
          nombreComercial: String(r.nombre_comercial || ''),
        });
        // Hide the shadow company owner user (`ruc:<ruc>`) so it isn't billed as a separate user/plan
        if (ownerUserId !== acct.userId && !accountantUsersById.has(ownerUserId)) {
          shadowOwnerUserIds.add(ownerUserId);
        }
      }

      return {
        id: compId,
        ruc: String(r.ruc || ''),
        razonSocial: String(r.razon_social || ''),
        nombreComercial: String(r.nombre_comercial || ''),
        email: String(r.email || ownerEmail),
        ownerUserId,
        ownerEmail,
        isDemo: false,
        includedInAccountantPlan: Boolean(acct),
        managedByAccountant: acct,
        ambiente: issuer.ambiente === '2' ? '2' : '1',
        membersCount: membersCountMap.get(compId) || 0,
        comprobantesCount: comprobantesCountMap.get(compId) || 0,
        recibidosCount: recibidosCountMap.get(compId) || 0,
        clientsCount: clientsCountMap.get(compId) || 0,
        productsCount: productsCountMap.get(compId) || 0,
        failedSriJobsCount: failedJobsCountMap.get(compId) || 0,
        activeSessionsCount: activeSessionsCountMap.get(compId) || 0,
        certNotAfter: certInfo?.certNotAfter ?? null,
        hasCertificate: Boolean(certInfo),
        contabilidadCompleta: issuer.contabilidadCompleta === true,
        llevaInventario: issuer.llevaInventario !== false,
        planConfig: issuer.planConfig ?? null,
        effectivePlan,
        createdAt: safeIso(r.created_at),
        updatedAt: safeIso(r.updated_at),
      };
    });

  const nonDemoOwnerIds = new Set(companies.map((c) => c.ownerUserId));
  const demoCompaniesCount = rawCompanies.filter((r) => Boolean(r.is_demo)).length;

  const users: PlatformUserRow[] = rawUsers
    .filter((u) => {
      const userId = Number(u.id);
      // Exclude demo user, platform admin user, and shadow company-owner accounts managed under a Contador plan
      if (demoUserIds.has(userId)) return false;
      if (adminUserIds.has(userId)) return false;
      if (shadowOwnerUserIds.has(userId)) return false;
      return true;
    })
    .map((u) => {
      const userId = Number(u.id);
      const mem = membershipByUser.get(userId);
      const roles = mem?.roles ?? [];
      const linkedCompanies = linkedCompaniesByAccountant.get(userId) ?? [];
      const companiesCount =
        linkedCompanies.length > 0
          ? linkedCompanies.length
          : mem?.count ?? ownedCompanyCountByUser.get(userId) ?? 0;
      const uid = String(u.uid || '');
      const isAccountant = accountantUsersById.has(userId);
      const savedCfg = userPlansMap[String(userId)] ?? null;
      const createdAtIso = safeIso(u.created_at);
      const effectivePlan = resolveUserPlan(savedCfg, {
        isAccountant,
        createdAt: createdAtIso,
      });
      const maxRucs =
        effectivePlan.maxRucs ??
        (isAccountant ? PLAN_CATALOG.CONTADOR.rucsIncluidos ?? 5 : 1);
      const extraCompaniesCount = isAccountant
        ? Math.max(0, linkedCompanies.length - maxRucs)
        : 0;
      const extraMonthlyCost =
        extraCompaniesCount * (PLAN_CATALOG.CONTADOR.precioRucAdicional ?? 6);
      return {
        id: userId,
        uid,
        email: String(u.email || ''),
        displayName: u.display_name ?? null,
        ruc: u.ruc ?? null,
        isAccountant,
        companiesCount,
        linkedCompanies,
        maxRucs,
        extraCompaniesCount,
        extraMonthlyCost,
        roles,
        planConfig: savedCfg,
        effectivePlan,
        createdAt: createdAtIso,
      };
    });

  const byPlan: Record<PlanId, number> = {
    FACTURACION: 0,
    NEGOCIO: 0,
    CORPORATIVO: 0,
    CONTADOR: 0,
  };
  let activeCount = 0;
  let trialCount = 0;
  let pendingCount = 0;
  let suspendedCount = 0;
  let estimatedMrr = 0;

  // Count independent companies NOT already covered by a Contador plan
  const standaloneBillableCompanies = companies.filter((c) => !c.includedInAccountantPlan);
  for (const c of standaloneBillableCompanies) {
    byPlan[c.effectivePlan.planId] += 1;
    const mrrContrib =
      c.effectivePlan.cicloFacturacion === 'ANUAL'
        ? c.effectivePlan.tarifaMensual / 12
        : c.effectivePlan.tarifaMensual;
    if (c.effectivePlan.estadoPago === 'SUSPENDIDO') {
      suspendedCount += 1;
    } else if (c.effectivePlan.estadoPago === 'PRUEBA') {
      trialCount += 1;
    } else if (c.effectivePlan.estadoPago === 'PENDIENTE_PAGO') {
      pendingCount += 1;
      estimatedMrr += mrrContrib;
    } else {
      activeCount += 1;
      estimatedMrr += mrrContrib;
    }
  }

  // Count accountants and standalone users (not already counted via an independent company)
  for (const u of users) {
    if (!u.isAccountant && nonDemoOwnerIds.has(u.id)) continue;
    if (!u.planConfig && !u.isAccountant) continue;
    byPlan[u.effectivePlan.planId] += 1;
    const baseMonthly =
      u.effectivePlan.cicloFacturacion === 'ANUAL'
        ? u.effectivePlan.tarifaMensual / 12
        : u.effectivePlan.tarifaMensual;
    const totalUserMonthly = baseMonthly + u.extraMonthlyCost;
    if (u.effectivePlan.estadoPago === 'SUSPENDIDO') {
      suspendedCount += 1;
    } else if (u.effectivePlan.estadoPago === 'PRUEBA') {
      trialCount += 1;
    } else if (u.effectivePlan.estadoPago === 'PENDIENTE_PAGO') {
      pendingCount += 1;
    } else {
      activeCount += 1;
      estimatedMrr += totalUserMonthly;
    }
  }

  return {
    metrics: {
      totalUsers: users.length,
      totalCompanies: standaloneBillableCompanies.length,
      demoCompanies: demoCompaniesCount,
      activeCount,
      trialCount,
      pendingCount,
      suspendedCount,
      byPlan,
      estimatedMrr: Math.round(estimatedMrr * 100) / 100,
    },
    health,
    companies,
    users,
  };
}

export interface UpdateCompanyPlanInput {
  planId?: PlanId;
  estadoPago?: SubscriptionStatus;
  cicloFacturacion?: BillingCycle;
  fechaVencimiento?: string | null;
  fechaFinPrueba?: string | null;
  trialDays?: number | null;
  tarifaMensual?: number | null;
  motivoSuspension?: string | null;
  addonInventarios?: boolean;
  addonContabilidad?: boolean;
  maxRucs?: number | null;
  modulosOverride?: Partial<PlanModules> | null;
  notasAdmin?: string | null;
  updatedBy: string;
}

export async function updateUserPlanAdmin(
  userId: number,
  input: UpdateCompanyPlanInput
): Promise<{ ok: true; planConfig: UserPlanConfig } | { ok: false; status: number; error: string }> {
  const userRes = await pool.query<{ id: number; uid: string }>(
    `SELECT id, uid FROM users WHERE id = $1 LIMIT 1`,
    [userId]
  );
  if (userRes.rows.length === 0) {
    return { ok: false, status: 404, error: 'Usuario no encontrado.' };
  }
  const map = await getUserPlansMap();
  const prev = map[String(userId)];
  const isAcct = String(userRes.rows[0].uid || '').startsWith('acct:');

  const nextPlanId: PlanId = isValidPlanId(input.planId)
    ? input.planId
    : prev && isValidPlanId(prev.planId)
      ? prev.planId
      : isAcct
        ? 'CONTADOR'
        : 'FACTURACION';

  const nextEstado: SubscriptionStatus = isValidSubscriptionStatus(input.estadoPago)
    ? input.estadoPago
    : prev && isValidSubscriptionStatus(prev.estadoPago)
      ? prev.estadoPago
      : 'PRUEBA';

  const nextAddonInv =
    typeof input.addonInventarios === 'boolean'
      ? input.addonInventarios
      : Boolean(prev?.addonInventarios);
  const nextAddonCont =
    typeof input.addonContabilidad === 'boolean'
      ? input.addonContabilidad
      : Boolean(prev?.addonContabilidad);

  const nextCiclo: BillingCycle = isValidBillingCycle(input.cicloFacturacion)
    ? input.cicloFacturacion
    : prev && isValidBillingCycle(prev.cicloFacturacion)
      ? prev.cicloFacturacion
      : 'MENSUAL';

  const rawPrice =
    input.tarifaMensual === null
      ? undefined
      : typeof input.tarifaMensual === 'number' && Number.isFinite(input.tarifaMensual) && input.tarifaMensual >= 0
        ? Math.round(input.tarifaMensual * 100) / 100
        : input.planId !== undefined ||
            input.cicloFacturacion !== undefined ||
            input.addonInventarios !== undefined ||
            input.addonContabilidad !== undefined
          ? computeSuggestedPrice({
              planId: nextPlanId,
              cicloFacturacion: nextCiclo,
              addonInventarios: nextAddonInv,
              addonContabilidad: nextAddonCont,
            })
          : prev?.tarifaMensual ??
            computeSuggestedPrice({
              planId: nextPlanId,
              cicloFacturacion: nextCiclo,
              addonInventarios: nextAddonInv,
              addonContabilidad: nextAddonCont,
            });

  const todayIso = todayISODate();
  const isActivatingPlan =
    nextEstado === 'ACTIVO' &&
    (prev?.estadoPago !== 'ACTIVO' ||
      (input.planId !== undefined && prev?.planId !== nextPlanId) ||
      (input.cicloFacturacion !== undefined && prev?.cicloFacturacion !== nextCiclo));

  const nextFechaFinPrueba =
    nextEstado === 'PRUEBA'
      ? typeof input.trialDays === 'number' && input.trialDays > 0
        ? computeFutureDateISO(input.trialDays, todayIso)
        : typeof input.fechaFinPrueba === 'string' && input.fechaFinPrueba.trim()
          ? input.fechaFinPrueba.trim().slice(0, 10)
          : prev?.fechaFinPrueba || computeFutureDateISO(TRIAL_DAYS_DEFAULT, todayIso)
      : undefined;

  const nextFechaActivacion =
    nextEstado === 'ACTIVO'
      ? isActivatingPlan
        ? todayIso
        : prev?.fechaActivacion || todayIso
      : nextEstado === 'PRUEBA'
        ? undefined
        : prev?.fechaActivacion;

  const nextFechaVenc =
    nextEstado === 'PRUEBA'
      ? undefined
      : nextEstado === 'ACTIVO'
        ? typeof input.fechaVencimiento === 'string' && input.fechaVencimiento.trim()
          ? input.fechaVencimiento.trim().slice(0, 10)
          : isActivatingPlan || !prev?.fechaVencimiento
            ? computeFutureDateISO(nextCiclo === 'ANUAL' ? 365 : 30, nextFechaActivacion || todayIso)
            : input.fechaVencimiento === null
              ? undefined
              : prev?.fechaVencimiento
        : input.fechaVencimiento === null
          ? undefined
          : typeof input.fechaVencimiento === 'string' && input.fechaVencimiento.trim()
            ? input.fechaVencimiento.trim().slice(0, 20)
            : prev?.fechaVencimiento;

  const nextMotivo =
    nextEstado !== 'SUSPENDIDO'
      ? undefined
      : input.motivoSuspension === null
        ? undefined
        : typeof input.motivoSuspension === 'string' && input.motivoSuspension.trim()
          ? input.motivoSuspension.trim().slice(0, 400)
          : prev?.motivoSuspension || 'Pago mensual pendiente.';

  const nextMaxRucs =
    nextPlanId === 'CONTADOR'
      ? input.maxRucs === null
        ? PLAN_CATALOG.CONTADOR.rucsIncluidos ?? 5
        : typeof input.maxRucs === 'number' && Number.isFinite(input.maxRucs) && input.maxRucs >= 1
          ? Math.min(500, Math.round(input.maxRucs))
          : typeof prev?.maxRucs === 'number' && prev.maxRucs >= 1
            ? Math.min(500, Math.round(prev.maxRucs))
            : PLAN_CATALOG.CONTADOR.rucsIncluidos ?? 5
      : undefined;

  const nextCfg: UserPlanConfig = {
    planId: nextPlanId,
    estadoPago: nextEstado,
    cicloFacturacion: nextCiclo,
    ...(nextFechaActivacion ? { fechaActivacion: nextFechaActivacion } : {}),
    ...(nextFechaVenc ? { fechaVencimiento: nextFechaVenc } : {}),
    ...(nextFechaFinPrueba ? { fechaFinPrueba: nextFechaFinPrueba } : {}),
    ...(rawPrice !== undefined ? { tarifaMensual: rawPrice } : {}),
    ...(nextMotivo ? { motivoSuspension: nextMotivo } : {}),
    addonInventarios: nextAddonInv,
    addonContabilidad: nextAddonCont,
    ...(nextMaxRucs !== undefined ? { maxRucs: nextMaxRucs } : {}),
    ...(input.modulosOverride && Object.keys(input.modulosOverride).length > 0
      ? { modulosOverride: input.modulosOverride }
      : {}),
    ...(typeof input.notasAdmin === 'string' && input.notasAdmin.trim()
      ? { notasAdmin: input.notasAdmin.trim().slice(0, 800) }
      : prev?.notasAdmin
        ? { notasAdmin: prev.notasAdmin }
        : {}),
    updatedAt: new Date().toISOString(),
    updatedBy: input.updatedBy,
  };

  map[String(userId)] = nextCfg;
  try {
    await upsertPlatformConfigKey(USER_PLANS_KEY, JSON.stringify(map));
  } catch (err) {
    throw Object.assign(new Error('SAVE_USER_PLAN_FAILED'), {
      step: 'SAVE_USER_PLAN',
      pgCode: getPgErrorCode(err),
      cause: err,
    });
  }

  if (nextEstado === 'SUSPENDIDO') {
    try {
      await pool.query(
        `UPDATE sessions SET revoked_at = now(), revoke_reason = 'PAYMENT_SUSPENDED'
         WHERE user_id = $1 AND revoked_at IS NULL`,
        [userId]
      );
    } catch (err) {
      if (!isOptionalSchemaError(err)) {
        const code = getPgErrorCode(err);
        throw Object.assign(new Error('REVOKE_SESSIONS_FAILED'), {
          step: 'REVOKE_SESSIONS',
          pgCode: code,
          cause: err,
        });
      }
    }
  }

  return { ok: true, planConfig: nextCfg };
}

export async function deleteUnusedUserAdmin(
  userId: number,
  callerAdminEmail?: string | null
): Promise<{ ok: true; deletedEmail: string } | { ok: false; status: number; error: string }> {
  const userRes = await pool.query<{ id: number; uid: string; email: string }>(
    `SELECT id, uid, email FROM users WHERE id = $1 LIMIT 1`,
    [userId]
  );
  const target = userRes.rows[0];
  if (!target) {
    return { ok: false, status: 404, error: 'Usuario no encontrado.' };
  }

  const emailLower = String(target.email || '').trim().toLowerCase();
  const uid = String(target.uid || '');

  const adminEmails = new Set<string>();
  const envAdmin = (process.env.PLATFORM_ADMIN_EMAIL || '').trim().toLowerCase();
  if (envAdmin) adminEmails.add(envAdmin);
  if (callerAdminEmail?.trim()) adminEmails.add(callerAdminEmail.trim().toLowerCase());
  try {
    const adminStatus = await getPlatformAdminStatus();
    if (adminStatus.emailHint) adminEmails.add(adminStatus.emailHint.trim().toLowerCase());
  } catch {
    // Ignore status lookup failure
  }

  if (adminEmails.has(emailLower)) {
    return { ok: false, status: 403, error: 'No se puede eliminar la cuenta del administrador.' };
  }
  if (uid.startsWith('demo:')) {
    return { ok: false, status: 403, error: 'No se puede eliminar la cuenta demo del sistema.' };
  }

  const ownedRes = await pool.query<{ cnt: string }>(
    `SELECT COUNT(*)::text AS cnt FROM ruc_accounts WHERE user_id = $1`,
    [userId]
  );
  const ownedCount = Number(ownedRes.rows[0]?.cnt || '0');
  if (ownedCount > 0) {
    return {
      ok: false,
      status: 409,
      error: `Este usuario es propietario de ${ownedCount} empresa(s). No se puede eliminar directamente.`,
    };
  }

  let linkedCount = 0;
  try {
    const memRes = await pool.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt
       FROM ruc_memberships rm
       INNER JOIN ruc_accounts ra ON ra.id = rm.ruc_account_id
       WHERE rm.user_id = $1 AND ra.is_demo = false`,
      [userId]
    );
    linkedCount = Number(memRes.rows[0]?.cnt || '0');
  } catch (err) {
    if (!isOptionalSchemaError(err)) throw err;
  }

  if (linkedCount > 0) {
    return {
      ok: false,
      status: 409,
      error: `Este usuario tiene ${linkedCount} empresa(s) vinculada(s) en su cartera. Desvincúlalas antes de eliminar la cuenta.`,
    };
  }

  let step = 'BEGIN_TX';
  const client = await pool.connect();
  const runOptionalInTx = async (label: string, sqlText: string, params: unknown[]) => {
    const sp = `sp_${label}`;
    await client.query(`SAVEPOINT ${sp}`);
    try {
      await client.query(sqlText, params);
      await client.query(`RELEASE SAVEPOINT ${sp}`);
    } catch (err) {
      await client.query(`ROLLBACK TO SAVEPOINT ${sp}`);
      await client.query(`RELEASE SAVEPOINT ${sp}`);
      if (!isOptionalSchemaError(err)) throw err;
    }
  };

  try {
    await client.query('BEGIN');
    step = 'DEL_SESSIONS';
    await runOptionalInTx('del_sessions', `DELETE FROM sessions WHERE user_id = $1`, [userId]);
    step = 'DEL_MEM';
    await runOptionalInTx('del_mem', `DELETE FROM ruc_memberships WHERE user_id = $1`, [userId]);
    step = 'NULL_INVITER';
    await runOptionalInTx(
      'null_inviter',
      `UPDATE ruc_memberships SET invited_by_user_id = NULL WHERE invited_by_user_id = $1`,
      [userId]
    );
    step = 'NULL_TICKETS';
    await runOptionalInTx(
      'null_tickets',
      `UPDATE platform_support_tickets SET created_by_user_id = NULL WHERE created_by_user_id = $1`,
      [userId]
    );
    step = 'NULL_IVA_ADJ';
    await runOptionalInTx(
      'null_iva_adj',
      `UPDATE iva_period_adjustments SET updated_by_user_id = NULL WHERE updated_by_user_id = $1`,
      [userId]
    );
    step = 'NULL_AUDIT';
    await runOptionalInTx(
      'null_audit',
      `UPDATE audit_log SET actor_user_id = NULL WHERE actor_user_id = $1`,
      [userId]
    );

    step = 'CLEAN_USER_PLANS';
    let cleanUserPlansViaFallback = false;
    await client.query('SAVEPOINT sp_clean_user_plans');
    try {
      const cfgRes = await client.query<{ value: unknown }>(
        `SELECT value FROM platform_config WHERE key = $1 FOR UPDATE`,
        [USER_PLANS_KEY]
      );
      if (cfgRes.rows[0]?.value && typeof cfgRes.rows[0].value === 'object') {
        const plansMap = { ...(cfgRes.rows[0].value as Record<string, UserPlanConfig>) };
        if (String(userId) in plansMap) {
          delete plansMap[String(userId)];
          await client.query(
            `UPDATE platform_config SET value = $2::jsonb, updated_at = now() WHERE key = $1`,
            [USER_PLANS_KEY, JSON.stringify(plansMap)]
          );
        }
      }
      await client.query('RELEASE SAVEPOINT sp_clean_user_plans');
    } catch (cfgErr) {
      await client.query('ROLLBACK TO SAVEPOINT sp_clean_user_plans');
      await client.query('RELEASE SAVEPOINT sp_clean_user_plans');
      if (isUndefinedTableError(cfgErr)) {
        cleanUserPlansViaFallback = true;
      } else if (!isOptionalSchemaError(cfgErr)) {
        throw cfgErr;
      }
    }

    step = 'DEL_USER';
    await client.query(`DELETE FROM users WHERE id = $1`, [userId]);
    step = 'COMMIT';
    await client.query('COMMIT');

    if (cleanUserPlansViaFallback) {
      try {
        const fbMap = await fallbackGetConfig<Record<string, UserPlanConfig>>(USER_PLANS_KEY);
        if (fbMap && typeof fbMap === 'object' && String(userId) in fbMap) {
          const nextMap = { ...fbMap };
          delete nextMap[String(userId)];
          await fallbackSetConfig(USER_PLANS_KEY, JSON.stringify(nextMap));
        }
      } catch {
        // Non-blocking fallback cleanup
      }
    }
    return { ok: true, deletedEmail: target.email };
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback error
    }
    const code = getPgErrorCode(error);
    if (code === '23503') {
      return {
        ok: false,
        status: 409,
        error: 'Este usuario todavía tiene registros vinculados en el sistema y no puede eliminarse directamente.',
      };
    }
    throw Object.assign(new Error('DELETE_USER_FAILED'), {
      step,
      pgCode: code,
      cause: error,
    });
  } finally {
    client.release();
  }
}

export async function updateCompanyPlanAndModules(
  rucAccountId: number,
  input: UpdateCompanyPlanInput
): Promise<{ ok: true; planConfig: RucPlanConfig; revokedSessions: number } | { ok: false; status: number; error: string }> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const existingRes = await client.query<{
      id: number;
      is_demo: boolean;
      issuer_config: IssuerConfig;
    }>(
      `SELECT id, is_demo, issuer_config FROM ruc_accounts WHERE id = $1 LIMIT 1 FOR UPDATE`,
      [rucAccountId]
    );
    const row = existingRes.rows[0];
    if (!row) {
      await client.query('ROLLBACK');
      return { ok: false, status: 404, error: 'Empresa no encontrada.' };
    }
    if (row.is_demo) {
      await client.query('ROLLBACK');
      return { ok: false, status: 400, error: 'La cuenta demo no puede suspenderse ni cambiar de plan.' };
    }

    const issuer = row.issuer_config || ({} as IssuerConfig);
    const prev = issuer.planConfig;

    const nextPlanId: PlanId = isValidPlanId(input.planId)
      ? input.planId
      : prev && isValidPlanId(prev.planId)
        ? prev.planId
        : issuer.contabilidadCompleta
          ? 'CORPORATIVO'
          : 'NEGOCIO';

    const nextEstado: SubscriptionStatus = isValidSubscriptionStatus(input.estadoPago)
      ? input.estadoPago
      : prev && isValidSubscriptionStatus(prev.estadoPago)
        ? prev.estadoPago
        : 'ACTIVO';

    const nextAddonInv =
      typeof input.addonInventarios === 'boolean'
        ? input.addonInventarios
        : Boolean(prev?.addonInventarios);
    const nextAddonCont =
      typeof input.addonContabilidad === 'boolean'
        ? input.addonContabilidad
        : Boolean(prev?.addonContabilidad);

    let sanitizedOverrides: Partial<PlanModules> | undefined;
    if (input.modulosOverride === null) {
      sanitizedOverrides = undefined;
    } else if (input.modulosOverride && typeof input.modulosOverride === 'object') {
      sanitizedOverrides = {};
      for (const key of PLAN_MODULE_KEYS) {
        const val = input.modulosOverride[key as PlanModuleKey];
        if (typeof val === 'boolean') {
          sanitizedOverrides[key] = val;
        }
      }
    } else if (prev?.modulosOverride) {
      sanitizedOverrides = prev.modulosOverride;
    }

    const nextCiclo: BillingCycle = isValidBillingCycle(input.cicloFacturacion)
      ? input.cicloFacturacion
      : prev && isValidBillingCycle(prev.cicloFacturacion)
        ? prev.cicloFacturacion
        : 'MENSUAL';

    const rawPrice =
      input.tarifaMensual === null
        ? undefined
        : typeof input.tarifaMensual === 'number' && Number.isFinite(input.tarifaMensual) && input.tarifaMensual >= 0
          ? Math.round(input.tarifaMensual * 100) / 100
          : input.planId !== undefined ||
              input.cicloFacturacion !== undefined ||
              input.addonInventarios !== undefined ||
              input.addonContabilidad !== undefined
            ? computeSuggestedPrice({
                planId: nextPlanId,
                cicloFacturacion: nextCiclo,
                addonInventarios: nextAddonInv,
                addonContabilidad: nextAddonCont,
              })
            : prev?.tarifaMensual;

    const todayIso = todayISODate();
    const isActivatingPlan =
      nextEstado === 'ACTIVO' &&
      (prev?.estadoPago !== 'ACTIVO' ||
        (input.planId !== undefined && prev?.planId !== nextPlanId) ||
        (input.cicloFacturacion !== undefined && prev?.cicloFacturacion !== nextCiclo));

    const nextFechaFinPrueba =
      nextEstado === 'PRUEBA'
        ? typeof input.trialDays === 'number' && input.trialDays > 0
          ? computeFutureDateISO(input.trialDays, todayIso)
          : typeof input.fechaFinPrueba === 'string' && input.fechaFinPrueba.trim()
            ? input.fechaFinPrueba.trim().slice(0, 10)
            : prev?.fechaFinPrueba || computeFutureDateISO(TRIAL_DAYS_DEFAULT, todayIso)
        : undefined;

    const nextFechaActivacion =
      nextEstado === 'ACTIVO'
        ? isActivatingPlan
          ? todayIso
          : prev?.fechaActivacion || todayIso
        : nextEstado === 'PRUEBA'
          ? undefined
          : prev?.fechaActivacion;

    const nextFechaVenc =
      nextEstado === 'PRUEBA'
        ? undefined
        : nextEstado === 'ACTIVO'
          ? typeof input.fechaVencimiento === 'string' && input.fechaVencimiento.trim()
            ? input.fechaVencimiento.trim().slice(0, 10)
            : isActivatingPlan || !prev?.fechaVencimiento
              ? computeFutureDateISO(nextCiclo === 'ANUAL' ? 365 : 30, nextFechaActivacion || todayIso)
              : input.fechaVencimiento === null
                ? undefined
                : prev?.fechaVencimiento
          : input.fechaVencimiento === null
            ? undefined
            : typeof input.fechaVencimiento === 'string' && input.fechaVencimiento.trim()
              ? input.fechaVencimiento.trim().slice(0, 20)
              : prev?.fechaVencimiento;

    const nextMotivo =
      nextEstado !== 'SUSPENDIDO'
        ? undefined
        : input.motivoSuspension === null
          ? undefined
          : typeof input.motivoSuspension === 'string' && input.motivoSuspension.trim()
            ? input.motivoSuspension.trim().slice(0, 400)
            : prev?.motivoSuspension || 'Pago mensual pendiente.';

    const nextNotas =
      input.notasAdmin === null
        ? undefined
        : typeof input.notasAdmin === 'string'
          ? input.notasAdmin.trim().slice(0, 800) || undefined
          : prev?.notasAdmin;

    const nextMaxRucs =
      nextPlanId === 'CONTADOR'
        ? input.maxRucs === null
          ? PLAN_CATALOG.CONTADOR.rucsIncluidos ?? 5
          : typeof input.maxRucs === 'number' && Number.isFinite(input.maxRucs) && input.maxRucs >= 1
            ? Math.min(500, Math.round(input.maxRucs))
            : typeof prev?.maxRucs === 'number' && prev.maxRucs >= 1
              ? Math.min(500, Math.round(prev.maxRucs))
              : PLAN_CATALOG.CONTADOR.rucsIncluidos ?? 5
        : undefined;

    const nextPlanConfig: RucPlanConfig = {
      planId: nextPlanId,
      estadoPago: nextEstado,
      cicloFacturacion: nextCiclo,
      ...(nextFechaActivacion ? { fechaActivacion: nextFechaActivacion } : {}),
      ...(nextFechaVenc ? { fechaVencimiento: nextFechaVenc } : {}),
      ...(nextFechaFinPrueba ? { fechaFinPrueba: nextFechaFinPrueba } : {}),
      ...(rawPrice !== undefined ? { tarifaMensual: rawPrice } : {}),
      ...(nextMotivo ? { motivoSuspension: nextMotivo } : {}),
      addonInventarios: nextAddonInv,
      addonContabilidad: nextAddonCont,
      ...(nextMaxRucs !== undefined ? { maxRucs: nextMaxRucs } : {}),
      ...(sanitizedOverrides && Object.keys(sanitizedOverrides).length > 0
        ? { modulosOverride: sanitizedOverrides }
        : {}),
      ...(nextNotas ? { notasAdmin: nextNotas } : {}),
      updatedAt: new Date().toISOString(),
      updatedBy: input.updatedBy,
    };

    const effective = resolveEffectivePlan({ ...issuer, planConfig: nextPlanConfig });
    // Keep issuer module flags aligned with admin plan/override decisions
    const nextIssuer: IssuerConfig = {
      ...issuer,
      planConfig: nextPlanConfig,
      llevaInventario: effective.modules.inventarios,
      contabilidadCompleta: effective.modules.contabilidad,
    };

    await client.query(
      `UPDATE ruc_accounts SET issuer_config = $1::jsonb, updated_at = now() WHERE id = $2`,
      [JSON.stringify(nextIssuer), rucAccountId]
    );

    let revokedSessions = 0;
    if (nextEstado === 'SUSPENDIDO') {
      await client.query('SAVEPOINT sp_revoke_co_sessions');
      try {
        const revRes = await client.query(
          `UPDATE sessions
           SET revoked_at = now(), revoke_reason = 'PAYMENT_SUSPENDED'
           WHERE ruc_account_id = $1 AND revoked_at IS NULL`,
          [rucAccountId]
        );
        revokedSessions = revRes.rowCount || 0;
        await client.query('RELEASE SAVEPOINT sp_revoke_co_sessions');
      } catch (revErr) {
        await client.query('ROLLBACK TO SAVEPOINT sp_revoke_co_sessions');
        await client.query('RELEASE SAVEPOINT sp_revoke_co_sessions');
        if (!isOptionalSchemaError(revErr)) throw revErr;
      }
    }

    await client.query('COMMIT');
    return { ok: true, planConfig: nextPlanConfig, revokedSessions };
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback error
    }
    const code = getPgErrorCode(error);
    throw Object.assign(new Error('UPDATE_COMPANY_PLAN_FAILED'), {
      step: 'SAVE_COMPANY_PLAN',
      pgCode: code,
      cause: error,
    });
  } finally {
    client.release();
  }
}

export async function getCompanyDiagnostics(rucAccountId: number) {
  const [accRes, countsRes, jobsRes] = await Promise.all([
    pool.query<{
      id: number;
      ruc: string;
      razon_social: string;
      email: string;
      owner_email: string;
      issuer_config: IssuerConfig;
      cert_not_after: Date | null;
      cert_file_name: string | null;
      updated_at: Date;
    }>(
      `SELECT ra.id, ra.ruc, ra.razon_social, ra.email, COALESCE(u.email, '') AS owner_email,
              ra.issuer_config, pv.cert_not_after, pv.file_name AS cert_file_name, ra.updated_at
       FROM ruc_accounts ra
       LEFT JOIN users u ON u.id = ra.user_id
       LEFT JOIN p12_vault pv ON pv.ruc_account_id = ra.id
       WHERE ra.id = $1 LIMIT 1`,
      [rucAccountId]
    ),
    pool.query<{
      comprobantes: string;
      recibidos: string;
      clients: string;
      products: string;
      active_sessions: string;
      dead_letter: string;
      pending_jobs: string;
    }>(
      `SELECT
        (SELECT COUNT(*)::text FROM comprobantes WHERE ruc_account_id = $1) AS comprobantes,
        (SELECT COUNT(*)::text FROM recibidos WHERE ruc_account_id = $1) AS recibidos,
        (SELECT COUNT(*)::text FROM clients WHERE ruc_account_id = $1) AS clients,
        (SELECT COUNT(*)::text FROM products WHERE ruc_account_id = $1) AS products,
        (SELECT COUNT(*)::text FROM sessions WHERE ruc_account_id = $1 AND revoked_at IS NULL AND expires_at > now()) AS active_sessions,
        (SELECT COUNT(*)::text FROM sri_jobs WHERE ruc_account_id = $1 AND estado = 'DEAD_LETTER') AS dead_letter,
        (SELECT COUNT(*)::text FROM sri_jobs WHERE ruc_account_id = $1 AND estado IN ('PENDING', 'RETRYING', 'PROCESSING')) AS pending_jobs`,
      [rucAccountId]
    ),
    pool.query<{
      id: number;
      entidad_tipo: string;
      estado: string;
      clave_acceso: string;
      ultimo_codigo_error: string | null;
      ultimo_mensaje_error: string | null;
      updated_at: Date;
    }>(
      `SELECT id, entidad_tipo, estado, clave_acceso, ultimo_codigo_error, ultimo_mensaje_error, updated_at
       FROM sri_jobs
       WHERE ruc_account_id = $1 AND estado IN ('DEAD_LETTER', 'RETRYING')
       ORDER BY updated_at DESC
       LIMIT 5`,
      [rucAccountId]
    ),
  ]);

  const acc = accRes.rows[0];
  if (!acc) return null;
  const c = countsRes.rows[0];
  const effectivePlan = resolveEffectivePlan(acc.issuer_config);

  return {
    id: acc.id,
    ruc: acc.ruc,
    razonSocial: acc.razon_social,
    email: acc.email || acc.owner_email,
    ownerEmail: acc.owner_email,
    planLabel: PLAN_CATALOG[effectivePlan.planId].nombre,
    estadoPago: effectivePlan.estadoPago,
    ambiente: acc.issuer_config?.ambiente === '2' ? 'Producción' : 'Pruebas',
    contabilidadCompleta: acc.issuer_config?.contabilidadCompleta === true,
    hasCertificate: Boolean(acc.cert_file_name),
    certFileName: acc.cert_file_name,
    certNotAfter: acc.cert_not_after ? new Date(acc.cert_not_after).toISOString() : null,
    updatedAt: new Date(acc.updated_at).toISOString(),
    counts: {
      comprobantes: Number(c?.comprobantes || 0),
      recibidos: Number(c?.recibidos || 0),
      clients: Number(c?.clients || 0),
      products: Number(c?.products || 0),
      activeSessions: Number(c?.active_sessions || 0),
      deadLetterJobs: Number(c?.dead_letter || 0),
      pendingJobs: Number(c?.pending_jobs || 0),
    },
    recentErrors: jobsRes.rows.map((j) => ({
      id: j.id,
      entidadTipo: j.entidad_tipo,
      estado: j.estado,
      claveAcceso: j.clave_acceso,
      codigo: j.ultimo_codigo_error,
      mensaje: j.ultimo_mensaje_error,
      updatedAt: new Date(j.updated_at).toISOString(),
    })),
  };
}

export async function revokeCompanySessionsAdmin(rucAccountId: number): Promise<number> {
  const res = await pool.query(
    `UPDATE sessions
     SET revoked_at = now(), revoke_reason = 'ADMIN_SUPPORT_RESET'
     WHERE ruc_account_id = $1 AND revoked_at IS NULL`,
    [rucAccountId]
  );
  return res.rowCount || 0;
}

export async function retryFailedSriJobsAdmin(rucAccountId: number): Promise<number> {
  const res = await pool.query(
    `UPDATE sri_jobs
     SET estado = 'PENDING',
         intentos = 0,
         next_retry_at = now(),
         locked_at = NULL,
         locked_by = NULL,
         updated_at = now()
     WHERE ruc_account_id = $1 AND estado = 'DEAD_LETTER'`,
    [rucAccountId]
  );
  return res.rowCount || 0;
}

export async function resetCompanyOwnerPasswordAdmin(
  rucAccountId: number,
  newPassword: string
): Promise<{ ok: true; email: string } | { ok: false; status: number; error: string }> {
  const clean = newPassword.trim();
  if (clean.length < 6) {
    return {
      ok: false,
      status: 400,
      error: 'La contraseña temporal debe tener al menos 6 caracteres.',
    };
  }
  const accRes = await pool.query<{ user_id: number; is_demo: boolean; email: string }>(
    `SELECT ra.user_id, ra.is_demo, COALESCE(u.email, '') AS email
     FROM ruc_accounts ra
     JOIN users u ON u.id = ra.user_id
     WHERE ra.id = $1 LIMIT 1`,
    [rucAccountId]
  );
  const row = accRes.rows[0];
  if (!row) return { ok: false, status: 404, error: 'Empresa no encontrada.' };
  if (row.is_demo) {
    return { ok: false, status: 400, error: 'No se puede cambiar la clave de la cuenta demo.' };
  }

  const { hashHex, saltHex } = await hashServerPassword(clean);
  await pool.query(
    `UPDATE users SET password_hash = $1, password_salt = $2 WHERE id = $3`,
    [hashHex, saltHex, row.user_id]
  );
  await revokeCompanySessionsAdmin(rucAccountId);
  return { ok: true, email: row.email };
}

export type SupportTicketCategory =
  | 'ACCESO'
  | 'FACTURACION_SRI'
  | 'PAGO_PLAN'
  | 'SOLICITUD_CUENTA'
  | 'FALLO_SISTEMA'
  | 'CONSULTA';
export type SupportTicketPriority = 'BAJA' | 'MEDIA' | 'ALTA';
export type SupportTicketStatus = 'ABIERTO' | 'EN_PROCESO' | 'RESUELTO' | 'CANCELADO';

const ALLOWED_TICKET_CATEGORIES = new Set<SupportTicketCategory>([
  'ACCESO',
  'FACTURACION_SRI',
  'PAGO_PLAN',
  'SOLICITUD_CUENTA',
  'FALLO_SISTEMA',
  'CONSULTA',
]);
const ALLOWED_TICKET_PRIORITIES = new Set<SupportTicketPriority>(['BAJA', 'MEDIA', 'ALTA']);
const ALLOWED_TICKET_STATUSES = new Set<SupportTicketStatus>([
  'ABIERTO',
  'EN_PROCESO',
  'RESUELTO',
  'CANCELADO',
]);

const BANK_ACCOUNTS_KEY = 'payment_bank_accounts';

export interface PaymentBankAccount {
  id: string;
  banco: string;
  tipoCuenta: 'Ahorros' | 'Corriente';
  numeroCuenta: string;
  titular: string;
  identificacion: string;
  correo?: string;
  activo: boolean;
}

export interface SupportTicketRow {
  id: number;
  rucAccountId: number | null;
  ruc: string;
  razonSocial: string;
  contactoEmail: string;
  categoria: SupportTicketCategory;
  prioridad: SupportTicketPriority;
  asunto: string;
  descripcion: string;
  estado: SupportTicketStatus;
  respuestaSoporte: string;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentActivationMeta {
  ticketId: number;
  planId: PlanId;
  cicloFacturacion?: BillingCycle;
  addonInventarios: boolean;
  addonContabilidad: boolean;
  referencia: string;
  montoReportado: number;
  hasProof: boolean;
  proofFileName?: string;
  proofMimeType?: string;
  targetUserId?: number | null;
  targetRucAccountId?: number | null;
}

export interface SupportTicketRowWithPayment extends SupportTicketRow {
  createdByUserId: number | null;
  paymentMeta?: PaymentActivationMeta | null;
}

function mapTicketRow(r: {
  id: number;
  ruc_account_id: number | null;
  ruc: string;
  razon_social: string;
  contacto_email: string;
  categoria: string;
  prioridad: string;
  asunto: string;
  descripcion: string;
  estado: string;
  respuesta_soporte: string;
  created_by_user_id?: number | null;
  created_at: Date | string;
  updated_at: Date | string;
}): SupportTicketRowWithPayment {
  return {
    id: r.id,
    rucAccountId: r.ruc_account_id,
    ruc: r.ruc,
    razonSocial: r.razon_social,
    contactoEmail: r.contacto_email,
    categoria: (ALLOWED_TICKET_CATEGORIES.has(r.categoria as SupportTicketCategory)
      ? r.categoria
      : 'CONSULTA') as SupportTicketCategory,
    prioridad: (ALLOWED_TICKET_PRIORITIES.has(r.prioridad as SupportTicketPriority)
      ? r.prioridad
      : 'MEDIA') as SupportTicketPriority,
    asunto: r.asunto,
    descripcion: r.descripcion,
    estado: (ALLOWED_TICKET_STATUSES.has(r.estado as SupportTicketStatus)
      ? r.estado
      : 'ABIERTO') as SupportTicketStatus,
    respuestaSoporte: r.respuesta_soporte || '',
    createdByUserId: r.created_by_user_id ?? null,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}

async function attachPaymentMeta(tickets: SupportTicketRowWithPayment[]): Promise<SupportTicketRowWithPayment[]> {
  if (tickets.length === 0) return tickets;
  const keys = tickets
    .filter((t) => t.categoria === 'PAGO_PLAN')
    .map((t) => `payment_req:${t.id}`);
  if (keys.length === 0) return tickets;

  try {
    const metaRes = await pool.query<{ key: string; value: PaymentActivationMeta }>(
      `SELECT key, value FROM platform_config WHERE key = ANY($1::text[])`,
      [keys]
    );
    const byTicketId = new Map<number, PaymentActivationMeta>();
    for (const row of metaRes.rows) {
      const id = Number(row.key.replace('payment_req:', ''));
      if (Number.isInteger(id)) byTicketId.set(id, row.value);
    }
    return tickets.map((t) => ({
      ...t,
      paymentMeta: byTicketId.get(t.id) ?? null,
    }));
  } catch (err) {
    if (isUndefinedTableError(err)) {
      try {
        const rows = await fallbackGetConfigs(keys);
        const byTicketId = new Map<number, PaymentActivationMeta>();
        for (const row of rows) {
          const id = Number(row.key.replace('payment_req:', ''));
          if (Number.isInteger(id) && row.value && typeof row.value === 'object') {
            byTicketId.set(id, row.value as PaymentActivationMeta);
          }
        }
        return tickets.map((t) => ({
          ...t,
          paymentMeta: byTicketId.get(t.id) ?? null,
        }));
      } catch {
        return tickets;
      }
    }
    if (isOptionalSchemaError(err)) return tickets;
    throw err;
  }
}

export async function createSupportTicket(input: {
  rucAccountId?: number | null;
  userId?: number | null;
  ruc: string;
  razonSocial: string;
  contactoEmail: string;
  categoria?: string;
  prioridad?: string;
  asunto: string;
  descripcion: string;
}): Promise<SupportTicketRowWithPayment> {
  await ensurePlatformTables();
  const categoria: SupportTicketCategory = ALLOWED_TICKET_CATEGORIES.has(
    input.categoria as SupportTicketCategory
  )
    ? (input.categoria as SupportTicketCategory)
    : 'CONSULTA';
  const prioridad: SupportTicketPriority = ALLOWED_TICKET_PRIORITIES.has(
    input.prioridad as SupportTicketPriority
  )
    ? (input.prioridad as SupportTicketPriority)
    : 'MEDIA';
  const cleanRuc = String(input.ruc || '').replace(/\D/g, '').slice(0, 13);
  const paramsWithUser = [
    input.rucAccountId && input.rucAccountId > 0 ? input.rucAccountId : null,
    cleanRuc,
    String(input.razonSocial || '').trim().slice(0, 200),
    String(input.contactoEmail || '').trim().toLowerCase().slice(0, 160),
    categoria,
    prioridad,
    String(input.asunto || '').trim().slice(0, 180),
    String(input.descripcion || '').trim().slice(0, 2000),
    input.userId && input.userId > 0 ? input.userId : null,
  ];
  try {
    const res = await pool.query(
      `INSERT INTO platform_support_tickets (
         ruc_account_id, ruc, razon_social, contacto_email, categoria, prioridad,
         asunto, descripcion, estado, respuesta_soporte, created_by_user_id, created_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'ABIERTO', '', $9, now(), now())
       RETURNING *`,
      paramsWithUser
    );
    return mapTicketRow(res.rows[0]);
  } catch (err) {
    const code = getPgErrorCode(err);
    if (code === '42P01') {
      try {
        const fbRow = await fallbackCreateTicket({
          ruc_account_id: paramsWithUser[0] as number | null,
          ruc: paramsWithUser[1] as string,
          razon_social: paramsWithUser[2] as string,
          contacto_email: paramsWithUser[3] as string,
          categoria: paramsWithUser[4] as string,
          prioridad: paramsWithUser[5] as string,
          asunto: paramsWithUser[6] as string,
          descripcion: paramsWithUser[7] as string,
          created_by_user_id: paramsWithUser[8] as number | null,
        });
        return mapTicketRow(fbRow);
      } catch (fbErr) {
        throw Object.assign(new Error('CREATE_TICKET_FALLBACK_FAILED'), {
          step: 'INSERT_TICKET',
          pgCode: getPgErrorCode(fbErr),
          cause: fbErr,
        });
      }
    }
    if (code === '42703') {
      // Fallback for older schema missing created_by_user_id
      try {
        const res = await pool.query(
          `INSERT INTO platform_support_tickets (
             ruc_account_id, ruc, razon_social, contacto_email, categoria, prioridad,
             asunto, descripcion, estado, respuesta_soporte, created_at, updated_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'ABIERTO', '', now(), now())
           RETURNING *`,
          paramsWithUser.slice(0, 8)
        );
        return mapTicketRow(res.rows[0]);
      } catch (fbErr) {
        throw Object.assign(new Error('CREATE_TICKET_FALLBACK_FAILED'), {
          step: 'INSERT_TICKET',
          pgCode: getPgErrorCode(fbErr),
          cause: fbErr,
        });
      }
    }
    throw Object.assign(new Error('CREATE_TICKET_FAILED'), {
      step: 'INSERT_TICKET',
      pgCode: code,
      cause: err,
    });
  }
}

async function upsertPlatformConfigKey(key: string, jsonValue: string): Promise<void> {
  try {
    await pool.query(
      `INSERT INTO platform_config (key, value, updated_at)
       VALUES ($1, $2::jsonb, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [key, jsonValue]
    );
  } catch (err) {
    const code = getPgErrorCode(err);
    if (code === '42P01') {
      await fallbackSetConfig(key, jsonValue);
      return;
    }
    if (code === '42P10') {
      const upd = await pool.query(
        `UPDATE platform_config SET value = $2::jsonb, updated_at = now() WHERE key = $1`,
        [key, jsonValue]
      );
      if ((upd.rowCount || 0) === 0) {
        await pool.query(
          `INSERT INTO platform_config (key, value, updated_at) VALUES ($1, $2::jsonb, now())`,
          [key, jsonValue]
        );
      }
      return;
    }
    throw err;
  }
}

function hasValidProofSignature(mime: string, base64Payload: string): boolean {
  try {
    const header = Buffer.from(base64Payload.slice(0, 32), 'base64');
    if (header.length < 4) return false;
    if (mime === 'image/jpeg' || mime === 'image/jpg') {
      return header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
    }
    if (mime === 'image/png') {
      return (
        header[0] === 0x89 &&
        header[1] === 0x50 &&
        header[2] === 0x4e &&
        header[3] === 0x47
      );
    }
    if (mime === 'image/webp') {
      return (
        header.length >= 12 &&
        header.subarray(0, 4).toString('ascii') === 'RIFF' &&
        header.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    }
    if (mime === 'application/pdf') {
      return header.subarray(0, 4).toString('ascii') === '%PDF';
    }
    return false;
  } catch {
    return false;
  }
}

export async function createPaymentActivationRequest(input: {
  rucAccountId?: number | null;
  userId: number;
  ruc: string;
  razonSocial: string;
  contactoEmail: string;
  planId: PlanId;
  cicloFacturacion?: BillingCycle;
  addonInventarios?: boolean;
  addonContabilidad?: boolean;
  referencia: string;
  montoReportado: number;
  nota?: string;
  proof?: { fileName: string; mimeType: string; dataUrl: string } | null;
}): Promise<{ ok: true; ticket: SupportTicketRowWithPayment } | { ok: false; status: number; error: string }> {
  const planId: PlanId = isValidPlanId(input.planId) ? input.planId : 'FACTURACION';
  const cicloFacturacion: BillingCycle = isValidBillingCycle(input.cicloFacturacion)
    ? input.cicloFacturacion
    : 'MENSUAL';
  const def = PLAN_CATALOG[planId];
  const addonInv = Boolean(input.addonInventarios);
  const addonCont = Boolean(input.addonContabilidad);
  const ref = String(input.referencia || '').trim().slice(0, 100);
  if (ref.length < 3) {
    return {
      ok: false,
      status: 400,
      error: 'Ingresa el número de comprobante o referencia de transferencia.',
    };
  }

  let validatedProof: { fileName: string; mimeType: string; dataUrl: string } | null = null;
  if (input.proof) {
    const rawMimeIn = String(input.proof.mimeType || '').toLowerCase().trim();
    const mime =
      rawMimeIn === 'image/jpg' || rawMimeIn === 'image/pjpeg'
        ? 'image/jpeg'
        : rawMimeIn === 'image/x-png'
          ? 'image/png'
          : rawMimeIn;
    const rawDataUrl = String(input.proof.dataUrl || '').trim();
    if (!ALLOWED_PROOF_MIME_TYPES.has(mime)) {
      return {
        ok: false,
        status: 400,
        error: 'Formato de comprobante no permitido. Sube una imagen JPG, PNG, WebP o un archivo PDF.',
      };
    }
    const commaIdx = rawDataUrl.indexOf(',');
    const headerPart = commaIdx > 0 ? rawDataUrl.slice(0, commaIdx) : '';
    const payloadPart = commaIdx > 0 ? rawDataUrl.slice(commaIdx + 1).replace(/\s+/g, '') : '';
    const headerMatch = headerPart.match(
      /^data:(image\/(?:jpeg|jpg|pjpeg|png|x-png|webp)|application\/(?:pdf|octet-stream));base64$/i
    );
    if (!headerMatch || !payloadPart || !/^[A-Za-z0-9+/=]+$/.test(payloadPart)) {
      return {
        ok: false,
        status: 400,
        error: 'No se pudo procesar el archivo del comprobante. Vuelve a seleccionarlo e intenta nuevamente.',
      };
    }
    if (payloadPart.length > MAX_PROOF_BASE64_BYTES + 800_000) {
      return {
        ok: false,
        status: 400,
        error: 'El comprobante excede el tamaño máximo permitido (3 MB).',
      };
    }
    if (!hasValidProofSignature(mime, payloadPart)) {
      return {
        ok: false,
        status: 400,
        error: 'El contenido del archivo no coincide con una imagen JPG/PNG/WebP o PDF válido.',
      };
    }
    const dataUrl = `data:${mime};base64,${payloadPart}`;
    validatedProof = {
      fileName: String(input.proof.fileName || 'comprobante').replace(/[^\w.\- ]+/g, '_').slice(0, 120),
      mimeType: mime,
      dataUrl,
    };
  } else {
    return {
      ok: false,
      status: 400,
      error: 'Debes adjuntar la imagen o PDF del comprobante de pago.',
    };
  }

  const monto = Number.isFinite(input.montoReportado) && input.montoReportado >= 0
    ? Math.round(input.montoReportado * 100) / 100
    : computeSuggestedPrice({ planId, cicloFacturacion, addonInventarios: addonInv, addonContabilidad: addonCont });

  const addonsDesc = [
    addonInv ? 'Add-on Inventarios' : '',
    addonCont ? 'Add-on Contabilidad NIIF' : '',
  ]
    .filter(Boolean)
    .join(', ');

  const cicloLabel = cicloFacturacion === 'ANUAL' ? 'ANUAL (12 meses)' : 'MENSUAL';
  const descripcion = [
    `Solicitud de habilitación: ${def.nombre} · Pago ${cicloLabel}${addonsDesc ? ` + ${addonsDesc}` : ''}.`,
    `Monto reportado: $${monto.toFixed(2)} USD · Ref: ${ref}.`,
    `Comprobante adjunto: ${validatedProof.fileName}.`,
    input.nota?.trim() ? `Nota: ${input.nota.trim().slice(0, 500)}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const ticket = await createSupportTicket({
    rucAccountId: input.rucAccountId ?? null,
    userId: input.userId,
    ruc: input.ruc,
    razonSocial: input.razonSocial,
    contactoEmail: input.contactoEmail,
    categoria: 'PAGO_PLAN',
    prioridad: 'ALTA',
    asunto: `Habilitación ${def.nombreCorto} ${cicloFacturacion === 'ANUAL' ? 'Anual' : 'Mensual'} (Ref: ${ref})`,
    descripcion,
  });

  const meta: PaymentActivationMeta = {
    ticketId: ticket.id,
    planId,
    cicloFacturacion,
    addonInventarios: addonInv,
    addonContabilidad: addonCont,
    referencia: ref,
    montoReportado: monto,
    hasProof: true,
    proofFileName: validatedProof.fileName,
    proofMimeType: validatedProof.mimeType,
    targetUserId: input.userId,
    targetRucAccountId: input.rucAccountId ?? null,
  };

  try {
    await Promise.all([
      upsertPlatformConfigKey(`payment_req:${ticket.id}`, JSON.stringify(meta)),
      upsertPlatformConfigKey(`payment_proof:${ticket.id}`, JSON.stringify(validatedProof)),
    ]);
  } catch (err) {
    // Best-effort cleanup of orphan ticket if proof storage failed
    try {
      await pool.query(`DELETE FROM platform_support_tickets WHERE id = $1`, [ticket.id]);
    } catch (delErr) {
      if (isUndefinedTableError(delErr)) {
        await fallbackDeleteTicket(ticket.id).catch(() => {});
      }
    }
    throw Object.assign(new Error('SAVE_PAYMENT_PROOF_FAILED'), {
      step: 'SAVE_PAYMENT_PROOF',
      pgCode: getPgErrorCode(err),
      cause: err,
    });
  }

  return { ok: true, ticket: { ...ticket, paymentMeta: meta } };
}

export async function getTicketPaymentProof(ticketId: number): Promise<{
  fileName: string;
  mimeType: string;
  dataUrl: string;
} | null> {
  try {
    const res = await pool.query<{ value: { fileName: string; mimeType: string; dataUrl: string } }>(
      `SELECT value FROM platform_config WHERE key = $1 LIMIT 1`,
      [`payment_proof:${ticketId}`]
    );
    return res.rows[0]?.value ?? null;
  } catch (err) {
    if (!isUndefinedTableError(err)) throw err;
    return fallbackGetConfig<{ fileName: string; mimeType: string; dataUrl: string }>(
      `payment_proof:${ticketId}`
    );
  }
}

export async function approveActivationTicket(
  ticketId: number,
  adminEmail: string
): Promise<{ ok: true; ticket: SupportTicketRowWithPayment; activatedPlan: PlanId } | { ok: false; status: number; error: string }> {
  let ticketRow: Parameters<typeof mapTicketRow>[0] | null = null;
  try {
    const ticketRes = await pool.query<Parameters<typeof mapTicketRow>[0]>(
      `SELECT * FROM platform_support_tickets WHERE id = $1 LIMIT 1`,
      [ticketId]
    );
    ticketRow = ticketRes.rows[0] ?? null;
  } catch (err) {
    if (!isUndefinedTableError(err)) throw err;
    ticketRow = await fallbackGetTicketById(ticketId);
  }
  if (!ticketRow) {
    return { ok: false, status: 404, error: 'Solicitud no encontrada.' };
  }
  const ticket = mapTicketRow(ticketRow);
  let meta: PaymentActivationMeta | null = null;
  try {
    const metaRes = await pool.query<{ value: PaymentActivationMeta }>(
      `SELECT value FROM platform_config WHERE key = $1 LIMIT 1`,
      [`payment_req:${ticketId}`]
    );
    meta = metaRes.rows[0]?.value ?? null;
  } catch (err) {
    if (!isUndefinedTableError(err)) throw err;
    meta = await fallbackGetConfig<PaymentActivationMeta>(`payment_req:${ticketId}`);
  }
  if (!meta) {
    return { ok: false, status: 400, error: 'Esta solicitud no tiene datos de plan para aprobar.' };
  }

  const ciclo: BillingCycle = isValidBillingCycle(meta.cicloFacturacion)
    ? meta.cicloFacturacion
    : 'MENSUAL';
  const activationDate = todayISODate();
  const fechaVencimiento = computeFutureDateISO(ciclo === 'ANUAL' ? 365 : 30, activationDate);
  // Only update a company's individual module tier when approving a company plan (not CONTADOR)
  if (meta.targetRucAccountId && meta.planId !== 'CONTADOR') {
    const r = await updateCompanyPlanAndModules(meta.targetRucAccountId, {
      planId: meta.planId,
      cicloFacturacion: ciclo,
      estadoPago: 'ACTIVO',
      fechaVencimiento,
      fechaFinPrueba: null,
      addonInventarios: meta.addonInventarios,
      addonContabilidad: meta.addonContabilidad,
      updatedBy: adminEmail,
    });
    if (!r.ok && r.status !== 404) {
      return { ok: false, status: r.status, error: r.error };
    }
  }
  if (meta.targetUserId && (meta.planId === 'CONTADOR' || !meta.targetRucAccountId)) {
    await updateUserPlanAdmin(meta.targetUserId, {
      planId: meta.planId,
      cicloFacturacion: ciclo,
      estadoPago: 'ACTIVO',
      fechaVencimiento,
      fechaFinPrueba: null,
      addonInventarios: meta.addonInventarios,
      addonContabilidad: meta.addonContabilidad,
      updatedBy: adminEmail,
    });
  }

  const updated = await updateSupportTicketStatus(ticketId, {
    estado: 'RESUELTO',
    respuestaSoporte: `Pago ${ciclo === 'ANUAL' ? 'anual' : 'mensual'} verificado (Ref: ${meta.referencia}). ${PLAN_CATALOG[meta.planId].nombre} activado desde el ${activationDate} hasta el ${fechaVencimiento} (periodo de prueba finalizado).`,
  });

  return {
    ok: true,
    ticket: { ...(updated || ticket), paymentMeta: meta },
    activatedPlan: meta.planId,
  };
}

export async function listSupportTicketsForAdmin(): Promise<SupportTicketRowWithPayment[]> {
  await ensurePlatformTables();
  try {
    const res = await pool.query(
      `SELECT * FROM platform_support_tickets ORDER BY
         CASE estado WHEN 'ABIERTO' THEN 0 WHEN 'EN_PROCESO' THEN 1 ELSE 2 END,
         created_at DESC
       LIMIT 200`
    );
    return attachPaymentMeta(res.rows.map(mapTicketRow));
  } catch (err) {
    if (isUndefinedTableError(err)) {
      const rank = (s: string) => (s === 'ABIERTO' ? 0 : s === 'EN_PROCESO' ? 1 : 2);
      const all = await fallbackListAllTickets();
      const sorted = all
        .sort((a, b) => {
          const rDiff = rank(a.estado) - rank(b.estado);
          if (rDiff !== 0) return rDiff;
          return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
        })
        .slice(0, 200);
      return attachPaymentMeta(sorted.map(mapTicketRow));
    }
    if (isOptionalSchemaError(err)) return [];
    throw err;
  }
}

export async function listSupportTicketsForAccount(
  rucAccountId: number,
  userId?: number
): Promise<SupportTicketRowWithPayment[]> {
  await ensurePlatformTables();
  const hasAccount = Number.isInteger(rucAccountId) && rucAccountId > 0;
  const hasUser = typeof userId === 'number' && Number.isInteger(userId) && userId > 0;
  if (!hasAccount && !hasUser) return [];
  try {
    const res =
      hasAccount && hasUser
        ? await pool.query(
            `SELECT * FROM platform_support_tickets
             WHERE ruc_account_id = $1 OR created_by_user_id = $2
             ORDER BY created_at DESC
             LIMIT 50`,
            [rucAccountId, userId]
          )
        : hasAccount
          ? await pool.query(
              `SELECT * FROM platform_support_tickets
               WHERE ruc_account_id = $1
               ORDER BY created_at DESC
               LIMIT 50`,
              [rucAccountId]
            )
          : await pool.query(
              `SELECT * FROM platform_support_tickets
               WHERE created_by_user_id = $1
               ORDER BY created_at DESC
               LIMIT 50`,
              [userId]
            );
    return attachPaymentMeta(res.rows.map(mapTicketRow));
  } catch (err) {
    if (isUndefinedTableError(err)) {
      const all = await fallbackListAllTickets();
      const filtered = all
        .filter(
          (t) =>
            (hasAccount && Number(t.ruc_account_id) === rucAccountId) ||
            (hasUser && Number(t.created_by_user_id) === userId)
        )
        .slice(0, 50);
      return attachPaymentMeta(filtered.map(mapTicketRow));
    }
    if (isOptionalSchemaError(err)) return [];
    throw err;
  }
}

function normalizeBankAccountsValue(val: unknown): PaymentBankAccount[] {
  const arr = Array.isArray(val)
    ? val
    : val && typeof val === 'object' && Array.isArray((val as { accounts?: unknown[] }).accounts)
      ? (val as { accounts: unknown[] }).accounts
      : [];
  return arr
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item, idx) => ({
      id: String(item.id || `acct_${idx + 1}`).slice(0, 64),
      banco: String(item.banco || '').trim().slice(0, 80),
      tipoCuenta: (item.tipoCuenta === 'Corriente' ? 'Corriente' : 'Ahorros') as 'Ahorros' | 'Corriente',
      numeroCuenta: String(item.numeroCuenta || '').trim().slice(0, 40),
      titular: String(item.titular || '').trim().slice(0, 120),
      identificacion: String(item.identificacion || '').trim().slice(0, 20),
      ...(typeof item.correo === 'string' && item.correo.trim()
        ? { correo: item.correo.trim().slice(0, 120) }
        : {}),
      activo: item.activo !== false,
    }))
    .filter((a) => a.banco && a.numeroCuenta && a.titular);
}

export async function listPaymentBankAccounts(): Promise<PaymentBankAccount[]> {
  try {
    const res = await pool.query<{ value: unknown }>(
      `SELECT value FROM platform_config WHERE key = $1 LIMIT 1`,
      [BANK_ACCOUNTS_KEY]
    );
    return normalizeBankAccountsValue(res.rows[0]?.value);
  } catch (err) {
    if (isUndefinedTableError(err)) {
      try {
        const val = await fallbackGetConfig<unknown>(BANK_ACCOUNTS_KEY);
        return normalizeBankAccountsValue(val);
      } catch {
        return [];
      }
    }
    if (isOptionalSchemaError(err)) return [];
    throw err;
  }
}

export async function savePaymentBankAccounts(
  rawAccounts: unknown[]
): Promise<{ ok: true; accounts: PaymentBankAccount[] } | { ok: false; status: number; error: string }> {
  const cleaned: PaymentBankAccount[] = [];
  for (let i = 0; i < Math.min(rawAccounts.length, 20); i += 1) {
    const item = rawAccounts[i] as Record<string, unknown> | null;
    if (!item || typeof item !== 'object') continue;
    const banco = String(item.banco || '').trim().slice(0, 80);
    const numeroCuenta = String(item.numeroCuenta || '').trim().slice(0, 40);
    const titular = String(item.titular || '').trim().slice(0, 120);
    const identificacion = String(item.identificacion || '').trim().slice(0, 20);
    const correo = String(item.correo || '').trim().slice(0, 120);
    if (!banco || !numeroCuenta || !titular) {
      return {
        ok: false,
        status: 400,
        error: 'Cada cuenta bancaria debe tener banco, número de cuenta y titular.',
      };
    }
    cleaned.push({
      id: String(item.id || `acct_${Date.now()}_${i}`).replace(/[^\w\-]+/g, '_').slice(0, 64),
      banco,
      tipoCuenta: item.tipoCuenta === 'Corriente' ? 'Corriente' : 'Ahorros',
      numeroCuenta,
      titular,
      identificacion,
      ...(correo ? { correo } : {}),
      activo: item.activo !== false,
    });
  }

  try {
    await upsertPlatformConfigKey(BANK_ACCOUNTS_KEY, JSON.stringify({ accounts: cleaned }));
    return { ok: true, accounts: cleaned };
  } catch (err) {
    throw Object.assign(new Error('SAVE_BANK_ACCOUNTS_FAILED'), {
      step: 'SAVE_BANK_ACCOUNTS',
      pgCode: getPgErrorCode(err),
      cause: err,
    });
  }
}

export async function cancelSupportTicketForAccount(
  ticketId: number,
  rucAccountId: number,
  userId?: number
): Promise<{ ok: true; ticket: SupportTicketRowWithPayment } | { ok: false; status: number; error: string }> {
  let row: {
    id: number;
    ruc_account_id: number | null;
    created_by_user_id: number | null;
    estado: string;
    respuesta_soporte: string;
  } | null = null;
  try {
    const res = await pool.query<{
      id: number;
      ruc_account_id: number | null;
      created_by_user_id: number | null;
      estado: string;
      respuesta_soporte: string;
    }>(
      `SELECT id, ruc_account_id, created_by_user_id, estado, respuesta_soporte
       FROM platform_support_tickets
       WHERE id = $1 LIMIT 1`,
      [ticketId]
    );
    row = res.rows[0] ?? null;
  } catch (err) {
    if (isUndefinedTableError(err)) {
      const fb = await fallbackGetTicketById(ticketId);
      row = fb
        ? {
            id: fb.id,
            ruc_account_id: fb.ruc_account_id,
            created_by_user_id: fb.created_by_user_id,
            estado: fb.estado,
            respuesta_soporte: fb.respuesta_soporte,
          }
        : null;
    } else {
      throw Object.assign(new Error('CANCEL_TICKET_READ_FAILED'), {
        step: 'READ_TICKET',
        pgCode: getPgErrorCode(err),
        cause: err,
      });
    }
  }

  if (!row) {
    return { ok: false, status: 404, error: 'Solicitud no encontrada.' };
  }
  const ownsByAccount = rucAccountId > 0 && Number(row.ruc_account_id) === rucAccountId;
  const ownsByUser = typeof userId === 'number' && userId > 0 && Number(row.created_by_user_id) === userId;
  if (!ownsByAccount && !ownsByUser) {
    return { ok: false, status: 403, error: 'No tienes permiso para cancelar esta solicitud.' };
  }
  if (row.estado === 'RESUELTO') {
    return { ok: false, status: 409, error: 'Esta solicitud ya fue resuelta y no puede cancelarse.' };
  }
  if (row.estado === 'CANCELADO') {
    return { ok: false, status: 409, error: 'Esta solicitud ya se encuentra cancelada.' };
  }

  const nextNote = row.respuesta_soporte?.trim()
    ? row.respuesta_soporte
    : 'Solicitud cancelada por el usuario.';

  const updated = await updateSupportTicketStatus(ticketId, {
    estado: 'CANCELADO',
    respuestaSoporte: nextNote,
  });
  if (!updated) {
    return { ok: false, status: 404, error: 'Solicitud no encontrada.' };
  }
  return { ok: true, ticket: updated };
}

export async function updateSupportTicketStatus(
  ticketId: number,
  patch: { estado?: string; respuestaSoporte?: string }
): Promise<SupportTicketRowWithPayment | null> {
  await ensurePlatformTables();
  let existingRow: { estado: string; respuesta_soporte: string } | undefined;
  let useFallback = false;
  try {
    const existing = await pool.query<{ estado: string; respuesta_soporte: string }>(
      `SELECT estado, respuesta_soporte FROM platform_support_tickets WHERE id = $1 LIMIT 1`,
      [ticketId]
    );
    existingRow = existing.rows[0];
  } catch (err) {
    if (isUndefinedTableError(err)) {
      useFallback = true;
      const fb = await fallbackGetTicketById(ticketId);
      existingRow = fb
        ? { estado: fb.estado, respuesta_soporte: fb.respuesta_soporte }
        : undefined;
    } else {
      throw Object.assign(new Error('READ_TICKET_FAILED'), {
        step: 'READ_TICKET',
        pgCode: getPgErrorCode(err),
        cause: err,
      });
    }
  }
  if (!existingRow) return null;

  const nextEstado = ALLOWED_TICKET_STATUSES.has(patch.estado as SupportTicketStatus)
    ? (patch.estado as SupportTicketStatus)
    : (existingRow.estado as SupportTicketStatus);
  const nextRespuesta =
    typeof patch.respuestaSoporte === 'string'
      ? patch.respuestaSoporte.trim().slice(0, 2000)
      : existingRow.respuesta_soporte || '';

  if (useFallback) {
    try {
      const updatedFb = await fallbackUpdateTicket(ticketId, {
        estado: nextEstado,
        respuesta_soporte: nextRespuesta,
      });
      if (!updatedFb) return null;
      const [withMeta] = await attachPaymentMeta([mapTicketRow(updatedFb)]);
      return withMeta;
    } catch (err) {
      throw Object.assign(new Error('UPDATE_TICKET_FAILED'), {
        step: 'UPDATE_TICKET',
        pgCode: getPgErrorCode(err),
        cause: err,
      });
    }
  }

  try {
    const res = await pool.query(
      `UPDATE platform_support_tickets
       SET estado = $1, respuesta_soporte = $2, updated_at = now()
       WHERE id = $3
       RETURNING *`,
      [nextEstado, nextRespuesta, ticketId]
    );
    const [withMeta] = await attachPaymentMeta([mapTicketRow(res.rows[0])]);
    return withMeta;
  } catch (err) {
    if (isUndefinedTableError(err)) {
      const updatedFb = await fallbackUpdateTicket(ticketId, {
        estado: nextEstado,
        respuesta_soporte: nextRespuesta,
      });
      if (!updatedFb) return null;
      const [withMeta] = await attachPaymentMeta([mapTicketRow(updatedFb)]);
      return withMeta;
    }
    throw Object.assign(new Error('UPDATE_TICKET_FAILED'), {
      step: 'UPDATE_TICKET',
      pgCode: getPgErrorCode(err),
      cause: err,
    });
  }
}

export async function checkAccountSuspensionById(
  rucAccountId: number
): Promise<{
  suspended: boolean;
  pruebaExpirada?: boolean;
  motivo?: string;
  ruc?: string;
  razonSocial?: string;
  email?: string;
}> {
  const res = await pool.query<{
    is_demo: boolean;
    ruc: string;
    razon_social: string;
    email: string;
    issuer_config: IssuerConfig;
  }>(
    `SELECT is_demo, ruc, razon_social, email, issuer_config
     FROM ruc_accounts WHERE id = $1 LIMIT 1`,
    [rucAccountId]
  );
  const row = res.rows[0];
  if (!row || row.is_demo) return { suspended: false };
  const effective = resolveEffectivePlan(row.issuer_config);
  if (effective.estadoPago === 'SUSPENDIDO') {
    return {
      suspended: true,
      pruebaExpirada: Boolean(effective.pruebaExpirada),
      motivo: effective.motivoSuspension || 'Cuenta suspendida por pago pendiente.',
      ruc: row.ruc,
      razonSocial: row.razon_social,
      email: row.email,
    };
  }
  return { suspended: false };
}
