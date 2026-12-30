import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { db, pool } from './index.ts';
import { getSchemaCapabilities, resetSchemaCapabilitiesCache } from './schemaCompat.ts';
import {
  fallbackGetConfig,
  fallbackSetConfig,
  isUndefinedTableError,
} from './platformFallbackStore.ts';
import {
  RucMembershipRole,
  comprobantes,
  p12Vault,
  products,
  recibidos,
  rucAccounts,
  rucMemberships,
  sessions,
  sriJobs,
  users,
  clients,
} from './schema.ts';
import {
  encryptVaultSecret,
  generateSessionToken,
  getVaultKeyVersion,
  hashServerPassword,
  passwordFingerprint,
  signPortfolioToken,
  verifyServerPassword,
} from '../lib/authCrypto.ts';
import { verifyP12BufferOnServer } from '../lib/p12Server.ts';
import {
  cleanNombreComercial,
  parseSafeTimestamp,
} from '../lib/sriValidators.ts';
import {
  FullWorkspacePayload,
  SessionMeta,
  getWorkspaceById,
} from './repository.ts';
import { provisionTenantAccountingDefaults } from './accountingRepository.ts';
import type { IssuerConfig } from '../types/sri.ts';
import {
  type BillingCycle,
  PLAN_CATALOG,
  buildDefaultNewAccountPlanConfig,
  resolveUserPlan,
  type PlanId,
  type SubscriptionStatus,
  type UserPlanConfig,
} from '../types/plans.ts';

const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14;

export interface PortfolioCompanySummary {
  rucAccountId: number;
  ruc: string;
  razonSocial: string;
  nombreComercial: string;
  email: string;
  role: RucMembershipRole;
  isDemo: boolean;
  ambiente: '1' | '2';
  tipoActividad: 'BIENES' | 'SERVICIOS' | 'MIXTO';
  llevaInventario: boolean;
  obligadoContabilidad?: 'SI' | 'NO';
  contribuyenteEspecial?: string;
  agenteRetencion?: string;
  contribuyenteRimpe?: string;
  obligacionesTributarias?: string[];
  obligacionesCumplidas?: Record<string, { presentedAt: string; markedByName?: string }>;
  certStatus: 'VIGENTE' | 'POR_VENCER' | 'VENCIDO' | 'SIN_FIRMA';
  certValidTo: string | null;
  certDaysRemaining: number | null;
  hasStoredCredential: boolean;
  miembrosCount: number;
  facturasMes: number;
  ventasMes: number;
  comprasMes: number;
  ivaVentasMes: number;
  ivaComprasMes: number;
  pendientesSri: number;
  jobsErrorSri: number;
  totalClientes: number;
  totalProductos: number;
  totalComprobantes: number;
  updatedAt: string;
}

export interface PortfolioSummaryTotals {
  periodo: string; // YYYY-MM
  totalEmpresas: number;
  empresasProduccion: number;
  ventasMes: number;
  comprasMes: number;
  ivaVentasMes: number;
  ivaComprasMes: number;
  ivaNetoEstimado: number;
  pendientesSri: number;
  jobsErrorSri: number;
  firmasPorVencer: number;
  firmasVencidas: number;
  sinFirma: number;
  totalClientes: number;
  totalFacturasMes: number;
}

export interface PortfolioTeamEntry {
  userId: number;
  email: string;
  displayName: string;
  totalEmpresas: number;
  asignaciones: {
    rucAccountId: number;
    ruc: string;
    nombreComercial: string;
    role: RucMembershipRole;
    estado: 'ACTIVO' | 'SUSPENDIDO';
  }[];
}

export interface PortfolioAlertItem {
  id: string;
  rucAccountId: number;
  ruc: string;
  nombreComercial: string;
  tipo: 'FIRMA_VENCIDA' | 'FIRMA_POR_VENCER' | 'SIN_FIRMA' | 'SRI_ERROR' | 'SRI_PENDIENTE';
  severidad: 'ALTA' | 'MEDIA' | 'INFO';
  titulo: string;
  detalle: string;
}

export interface PortfolioPlanSummary {
  planId: PlanId;
  planName: string;
  estadoPago: SubscriptionStatus;
  cicloFacturacion?: BillingCycle;
  tarifaMensual: number;
  fechaActivacion?: string;
  fechaVencimiento?: string;
  fechaFinPrueba?: string;
  diasRestantesPrueba?: number;
  pruebaExpirada?: boolean;
  motivoSuspension?: string;
  linkedCompaniesCount: number;
  maxCompaniesIncluded: number;
  extraCompaniesCount: number;
  precioRucAdicional: number;
  estimatedMonthlyTotal: number;
}

export interface PortfolioOverview {
  user: {
    id: number;
    email: string;
    displayName: string;
    ruc: string | null;
  };
  periodo: string;
  totals: PortfolioSummaryTotals;
  companies: PortfolioCompanySummary[];
  planSummary?: PortfolioPlanSummary;
}

async function computePortfolioPlanSummary(
  userId: number,
  linkedCompaniesCount: number
): Promise<PortfolioPlanSummary> {
  let savedCfg: UserPlanConfig | null = null;
  try {
    const res = await pool.query<{ value: Record<string, UserPlanConfig> }>(
      `SELECT value FROM platform_config WHERE key = 'user_plans' LIMIT 1`
    );
    const map = res.rows[0]?.value;
    if (map && typeof map === 'object' && map[String(userId)]) {
      savedCfg = map[String(userId)];
    }
  } catch (err) {
    if (isUndefinedTableError(err)) {
      try {
        const fbMap = await fallbackGetConfig<Record<string, UserPlanConfig>>('user_plans');
        if (fbMap && typeof fbMap === 'object' && fbMap[String(userId)]) {
          savedCfg = fbMap[String(userId)];
        }
      } catch {
        // Table/row optional — fall back to default Contador plan view
      }
    }
    // Table/row optional — fall back to default Contador plan view
  }

  let createdAtIso: string | undefined;
  if (!savedCfg) {
    try {
      const uRes = await pool.query<{ created_at: Date | string | null }>(
        `SELECT created_at FROM users WHERE id = $1 LIMIT 1`,
        [userId]
      );
      const rawCreated = uRes.rows[0]?.created_at;
      if (rawCreated) {
        const d = rawCreated instanceof Date ? rawCreated : new Date(String(rawCreated));
        if (!Number.isNaN(d.getTime())) createdAtIso = d.toISOString();
      }
    } catch {
      // Optional lookup fallback
    }
  }

  const effective = resolveUserPlan(savedCfg, { isAccountant: true, createdAt: createdAtIso });
  const maxCompaniesIncluded =
    typeof effective.maxRucs === 'number' && effective.maxRucs >= 1
      ? Math.round(effective.maxRucs)
      : PLAN_CATALOG.CONTADOR.rucsIncluidos ?? 5;
  const precioRucAdicional = PLAN_CATALOG.CONTADOR.precioRucAdicional ?? 6;
  const extraCompaniesCount = Math.max(0, linkedCompaniesCount - maxCompaniesIncluded);
  const estimatedMonthlyTotal =
    Math.round((effective.tarifaMensual + extraCompaniesCount * precioRucAdicional) * 100) / 100;

  return {
    planId: effective.planId,
    planName: effective.planName,
    estadoPago: effective.estadoPago,
    cicloFacturacion: effective.cicloFacturacion,
    tarifaMensual: effective.tarifaMensual,
    fechaActivacion: effective.fechaActivacion,
    fechaVencimiento: effective.fechaVencimiento,
    fechaFinPrueba: effective.fechaFinPrueba,
    diasRestantesPrueba: effective.diasRestantesPrueba,
    pruebaExpirada: effective.pruebaExpirada,
    motivoSuspension: effective.motivoSuspension,
    linkedCompaniesCount,
    maxCompaniesIncluded,
    extraCompaniesCount,
    precioRucAdicional,
    estimatedMonthlyTotal,
  };
}

async function countNonDemoLinkedCompanies(userId: number): Promise<number> {
  const ids = new Set<number>();
  try {
    const memRes = await db
      .select({ id: rucAccounts.id })
      .from(rucMemberships)
      .innerJoin(rucAccounts, eq(rucAccounts.id, rucMemberships.rucAccountId))
      .where(
        and(
          eq(rucMemberships.userId, userId),
          eq(rucMemberships.estado, 'ACTIVO'),
          eq(rucAccounts.isDemo, false)
        )
      );
    for (const r of memRes) ids.add(r.id);
  } catch {
    // Ignore if memberships unavailable
  }
  const ownRes = await db
    .select({ id: rucAccounts.id })
    .from(rucAccounts)
    .where(and(eq(rucAccounts.userId, userId), eq(rucAccounts.isDemo, false)));
  for (const r of ownRes) ids.add(r.id);
  return ids.size;
}

/**
 * Verifies whether a user is genuinely authorized to access the multi-company
 * accountant portal (prevents regular individual taxpayers from entering via email+password).
 */
export async function isUserAuthorizedForPortfolio(userId: number): Promise<boolean> {
  if (!Number.isInteger(userId) || userId <= 0) return false;
  const [u] = await db
    .select({ uid: users.uid })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!u) return false;
  const uid = String(u.uid || '');
  if (uid.startsWith('acct:')) return true;
  if (uid.startsWith('demo:')) return false;

  // Check if user holds an active ACCOUNTANT role on any company
  try {
    const [acctMem] = await db
      .select({ id: rucMemberships.id })
      .from(rucMemberships)
      .where(
        and(
          eq(rucMemberships.userId, userId),
          eq(rucMemberships.role, 'ACCOUNTANT'),
          eq(rucMemberships.estado, 'ACTIVO')
        )
      )
      .limit(1);
    if (acctMem) return true;
  } catch {
    // Optional table fallback
  }

  // Check if admin explicitly assigned CONTADOR plan to this user
  try {
    const res = await pool.query<{ value: Record<string, UserPlanConfig> }>(
      `SELECT value FROM platform_config WHERE key = 'user_plans' LIMIT 1`
    );
    const saved = res.rows[0]?.value?.[String(userId)];
    if (saved?.planId === 'CONTADOR') return true;
  } catch (err) {
    if (isUndefinedTableError(err)) {
      try {
        const fbMap = await fallbackGetConfig<Record<string, UserPlanConfig>>('user_plans');
        if (fbMap?.[String(userId)]?.planId === 'CONTADOR') return true;
      } catch {
        // Optional table fallback
      }
    }
    // Optional table fallback
  }

  return false;
}

function getCurrentPeriodBounds(): { periodo: string; startIso: string; endIso: string } {
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1;
  const mm = String(month).padStart(2, '0');
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const nmm = String(nextMonth).padStart(2, '0');
  return {
    periodo: `${year}-${mm}`,
    startIso: `${year}-${mm}-01`,
    endIso: `${nextYear}-${nmm}-01`,
  };
}

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function parseIssuerFlags(issuer: IssuerConfig | null | undefined) {
  const ambiente: '1' | '2' = issuer?.ambiente === '2' ? '2' : '1';
  const rawAct = issuer?.tipoActividad;
  const tipoActividad: 'BIENES' | 'SERVICIOS' | 'MIXTO' =
    rawAct === 'BIENES' || rawAct === 'SERVICIOS' || rawAct === 'MIXTO' ? rawAct : 'MIXTO';
  const llevaInventario =
    typeof issuer?.llevaInventario === 'boolean'
      ? issuer.llevaInventario
      : tipoActividad !== 'SERVICIOS';
  const obligadoContabilidad: 'SI' | 'NO' =
    issuer?.obligadoContabilidad === 'SI' ? 'SI' : 'NO';
  const contribuyenteEspecial = (issuer?.contribuyenteEspecial || '').trim();
  const agenteRetencion = (issuer?.agenteRetencion || '').trim();
  const contribuyenteRimpe = (issuer?.contribuyenteRimpe || '').trim();
  const obligacionesTributarias = Array.isArray(issuer?.obligacionesTributarias)
    ? issuer.obligacionesTributarias.map((o) => String(o || '').trim()).filter(Boolean)
    : [];
  const rawCumplidas = issuer?.obligacionesCumplidas;
  const obligacionesCumplidas: Record<string, { presentedAt: string; markedByName?: string }> = {};
  if (rawCumplidas && typeof rawCumplidas === 'object' && !Array.isArray(rawCumplidas)) {
    for (const [k, v] of Object.entries(rawCumplidas)) {
      if (v && typeof v === 'object' && typeof v.presentedAt === 'string' && v.presentedAt) {
        obligacionesCumplidas[k] = {
          presentedAt: v.presentedAt,
          ...(typeof v.markedByName === 'string' && v.markedByName
            ? { markedByName: v.markedByName }
            : {}),
        };
      }
    }
  }
  return {
    ambiente,
    tipoActividad,
    llevaInventario,
    obligadoContabilidad,
    contribuyenteEspecial,
    agenteRetencion,
    contribuyenteRimpe,
    obligacionesTributarias,
    obligacionesCumplidas,
  };
}

async function createScopedSession(
  rucAccountId: number,
  userId: number,
  meta?: SessionMeta
): Promise<{ token: string; tokenHash: string }> {
  const { token, tokenHash } = generateSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await db.insert(sessions).values({
    tokenHash,
    rucAccountId,
    userId,
    expiresAt,
    ipAddress: meta?.ipAddress ? meta.ipAddress.slice(0, 64) : null,
    userAgent: meta?.userAgent ? meta.userAgent.slice(0, 300) : null,
  });
  return { token, tokenHash };
}

/** Registers an independent accountant/holding user with their formal 13-digit RUC. */
export async function registerPortfolioAccount(input: {
  ruc: string;
  displayName: string;
  email: string;
  password: string;
  meta?: SessionMeta;
}): Promise<
  | {
      ok: true;
      token: string;
      userId: number;
      portfolio: PortfolioOverview;
      workspace?: FullWorkspacePayload | null;
      upgradedExisting?: boolean;
    }
  | { ok: false; status: number; error: string }
> {
  const cleanRuc = String(input.ruc || '').replace(/\D/g, '');
  const cleanEmail = input.email.trim().toLowerCase();
  const cleanName = input.displayName.trim();
  if (!/^\d{13}$/.test(cleanRuc)) {
    return {
      ok: false,
      status: 400,
      error: 'El RUC del contador o estudio contable debe tener exactamente 13 dígitos numéricos.',
    };
  }
  if (cleanName.length < 2) {
    return { ok: false, status: 400, error: 'Ingresa tu nombre o el nombre de tu estudio contable.' };
  }
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { ok: false, status: 400, error: 'Ingresa un correo electrónico válido.' };
  }
  if (input.password.length < 6) {
    return { ok: false, status: 400, error: 'La contraseña debe tener al menos 6 caracteres.' };
  }

  let step = 'CHECK_EMAIL';
  try {
    const existingRes = await pool.query<{
      id: number;
      uid: string;
      email: string;
      password_hash: string;
      password_salt: string;
    }>(
      `SELECT id, uid, email, password_hash, password_salt
       FROM users
       WHERE lower(email) = $1
       LIMIT 1`,
      [cleanEmail]
    );
    const existing = existingRes.rows[0];
    if (existing) {
      if (existing.uid.startsWith('acct:')) {
        return {
          ok: false,
          status: 409,
          error:
            'Ya existe una cuenta de contador con ese correo. Usa "Ingresar como contador" (o "¿Olvidaste clave o correo?" si necesitas recuperar el acceso).',
        };
      }

      // Existing single-RUC owner with same email: allow seamless upgrade if same RUC & matching password
      if (existing.uid === `ruc:${cleanRuc}` && existing.password_hash && existing.password_salt) {
        const pwdOk = await verifyServerPassword(
          input.password,
          existing.password_salt,
          existing.password_hash
        );
        if (!pwdOk) {
          return {
            ok: false,
            status: 409,
            error:
              'Este correo ya pertenece a tu cuenta de empresa. Para habilitarla también como contador sin cambiar tu clave actual, ingresa la misma contraseña de tu empresa o entra directo por "Ingresar como contador".',
          };
        }

        const capsCheck = await getSchemaCapabilities();
        if (capsCheck.hasUsersRucCol) {
          try {
            await pool.query(
              `UPDATE users SET ruc = COALESCE(ruc, $1) WHERE id = $2`,
              [cleanRuc, existing.id]
            );
          } catch (err) {
            const e = err as { code?: string; cause?: { code?: string } };
            if ((e?.cause?.code || e?.code) === '42703') resetSchemaCapabilitiesCache();
            else throw err;
          }
        }
        try {
          await pool.query(
            `INSERT INTO ruc_memberships (user_id, ruc_account_id, role, estado)
             SELECT ra.user_id, ra.id, 'OWNER', 'ACTIVO'
             FROM ruc_accounts ra
             WHERE ra.user_id = $1
             ON CONFLICT (user_id, ruc_account_id) DO NOTHING`,
            [existing.id]
          );
        } catch (err) {
          const e = err as { code?: string; cause?: { code?: string } };
          if ((e?.cause?.code || e?.code) !== '42P01') throw err;
        }

        const portfolio = await getPortfolioOverview(existing.id);
        const primary = portfolio.companies.find((c) => !c.isDemo) || portfolio.companies[0];
        if (!primary) {
          const token = signPortfolioToken({
            userId: existing.id,
            pwdTag: passwordFingerprint(existing.password_hash),
          });
          return {
            ok: true,
            token,
            userId: existing.id,
            portfolio,
            workspace: null,
            upgradedExisting: true,
          };
        }
        const { token } = await createScopedSession(primary.rucAccountId, existing.id, input.meta);
        const workspace = await getWorkspaceById(primary.rucAccountId, {
          role: primary.role,
          userEmail: existing.email,
        });
        return {
          ok: true,
          token,
          userId: existing.id,
          portfolio,
          workspace,
          upgradedExisting: true,
        };
      }

      return {
        ok: false,
        status: 409,
        error:
          'Ese correo ya está registrado en otra cuenta de empresa. Inicia sesión con ese correo o usa un correo diferente para tu cuenta de contador.',
      };
    }

    step = 'HASH_PASSWORD';
    const { hashHex, saltHex } = await hashServerPassword(input.password);
    const uid = `acct:${cleanEmail}`;

    step = 'SCHEMA_CHECK';
    const caps = await getSchemaCapabilities();

    step = 'INSERT_USER';
    let created: { id: number; password_hash: string } | undefined;
    let storedRuc: string | null = null;

    const insertWithRuc = async () => {
      const r = await pool.query<{ id: number; password_hash: string }>(
        `INSERT INTO users (uid, email, display_name, password_hash, password_salt, ruc)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, password_hash`,
        [uid, cleanEmail, cleanName, hashHex, saltHex, cleanRuc]
      );
      return r.rows[0];
    };

    const insertWithoutRuc = async () => {
      const r = await pool.query<{ id: number; password_hash: string }>(
        `INSERT INTO users (uid, email, display_name, password_hash, password_salt)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, password_hash`,
        [uid, cleanEmail, cleanName, hashHex, saltHex]
      );
      return r.rows[0];
    };

    if (caps.hasUsersRucCol) {
      try {
        created = await insertWithRuc();
        storedRuc = cleanRuc;
      } catch (err) {
        const e = err as { code?: string; message?: string; cause?: { code?: string; message?: string } };
        const pgCode = e?.cause?.code || e?.code;
        const msg = String(e?.cause?.message || e?.message || '');
        if (pgCode === '42703' || /column\s+"?ruc"?\s+/i.test(msg)) {
          resetSchemaCapabilitiesCache();
          created = await insertWithoutRuc();
          storedRuc = null;
        } else {
          throw err;
        }
      }
    } else {
      created = await insertWithoutRuc();
      storedRuc = null;
    }

    if (!created) {
      throw Object.assign(new Error('USER_INSERT_EMPTY'), { code: 'EMPTY', step });
    }

    // Best-effort: initialize 7-day free trial for newly registered accountant
    try {
      const trialCfg = buildDefaultNewAccountPlanConfig('CONTADOR', 7);
      try {
        const mapRes = await pool.query<{ value: Record<string, unknown> }>(
          `SELECT value FROM platform_config WHERE key = 'user_plans' LIMIT 1`
        );
        const currentMap =
          mapRes.rows[0]?.value && typeof mapRes.rows[0].value === 'object'
            ? { ...mapRes.rows[0].value }
            : {};
        currentMap[String(created.id)] = trialCfg;
        await pool.query(
          `INSERT INTO platform_config (key, value, updated_at)
           VALUES ('user_plans', $1::jsonb, now())
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
          [JSON.stringify(currentMap)]
        );
      } catch (cfgErr) {
        if (!isUndefinedTableError(cfgErr)) throw cfgErr;
        const fbMap = await fallbackGetConfig<Record<string, unknown>>('user_plans');
        const currentMap = fbMap && typeof fbMap === 'object' ? { ...fbMap } : {};
        currentMap[String(created.id)] = trialCfg;
        await fallbackSetConfig('user_plans', JSON.stringify(currentMap));
      }
    } catch (trialErr) {
      console.warn('Non-blocking: could not persist initial 7-day trial plan in platform_config:', trialErr);
    }

    step = 'SIGN_TOKEN';
    const token = signPortfolioToken({
      userId: created.id,
      pwdTag: passwordFingerprint(created.password_hash),
    });

    const { periodo } = getCurrentPeriodBounds();
    const planSummary = await computePortfolioPlanSummary(created.id, 0);
    const portfolio: PortfolioOverview = {
      user: {
        id: created.id,
        email: cleanEmail,
        displayName: cleanName,
        ruc: storedRuc,
      },
      periodo,
      totals: {
        periodo,
        totalEmpresas: 0,
        empresasProduccion: 0,
        ventasMes: 0,
        comprasMes: 0,
        ivaVentasMes: 0,
        ivaComprasMes: 0,
        ivaNetoEstimado: 0,
        pendientesSri: 0,
        jobsErrorSri: 0,
        firmasPorVencer: 0,
        firmasVencidas: 0,
        sinFirma: 0,
        totalClientes: 0,
        totalFacturasMes: 0,
      },
      companies: [],
      planSummary,
    };
    return { ok: true, token, userId: created.id, portfolio };
  } catch (err) {
    const e = err as {
      code?: string;
      constraint?: string;
      column?: string;
      message?: string;
      cause?: { code?: string; constraint?: string; column?: string; message?: string };
    };
    const pgCode = e?.cause?.code || e?.code || 'ERR';
    if (pgCode === '23505') {
      return {
        ok: false,
        status: 409,
        error: 'Ya existe una cuenta registrada con ese correo. Inicia sesión en su lugar.',
      };
    }
    throw Object.assign(err instanceof Error ? err : new Error(String(err)), {
      pgStep: step,
      pgCode,
      pgConstraint: e?.cause?.constraint || e?.constraint,
      pgColumn: e?.cause?.column || e?.column,
    });
  }
}

/** Authenticates an accountant/owner strictly by email + password across all linked RUCs. */
export async function loginPortfolioAccount(
  email: string,
  password: string,
  meta?: SessionMeta
): Promise<
  | {
      denied: true;
      reason: 'NOT_ACCOUNTANT';
    }
  | {
      denied?: false;
      token: string;
      userId: number;
      primaryRucAccountId: number;
      primaryRuc: string;
      primaryRole: RucMembershipRole;
      portfolio: PortfolioOverview;
      workspace: FullWorkspacePayload | null;
    }
  | null
> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !password) return null;

  const directUsers = await db
    .select({
      id: users.id,
      uid: users.uid,
      email: users.email,
      displayName: users.displayName,
      passwordHash: users.passwordHash,
      passwordSalt: users.passwordSalt,
    })
    .from(users)
    .where(sql`lower(${users.email}) = ${cleanEmail}`)
    .limit(10);

  if (directUsers.length === 0) return null;

  // Prioritize dedicated accountant rows (`acct:`) over individual taxpayer rows (`ruc:`)
  const userRows = [...directUsers].sort((a, b) => {
    const aAcct = String(a.uid || '').startsWith('acct:') ? 1 : 0;
    const bAcct = String(b.uid || '').startsWith('acct:') ? 1 : 0;
    return bAcct - aAcct;
  });

  // Match the user whose password verifies (checking accountant rows first)
  let matchedUser: (typeof userRows)[number] | null = null;
  let matchedAuthorized = false;
  for (const candidate of userRows) {
    if (!candidate.passwordHash || !candidate.passwordSalt) continue;
    const valid = await verifyServerPassword(password, candidate.passwordSalt, candidate.passwordHash);
    if (valid) {
      const allowed = await isUserAuthorizedForPortfolio(candidate.id);
      if (allowed) {
        matchedUser = candidate;
        matchedAuthorized = true;
        break;
      }
      if (!matchedUser) {
        matchedUser = candidate;
      }
    }
  }

  if (!matchedUser) return null;
  if (!matchedAuthorized) {
    return { denied: true, reason: 'NOT_ACCOUNTANT' };
  }

  // Ensure owner memberships exist for any ruc_accounts owned by this user
  try {
    await pool.query(
      `INSERT INTO ruc_memberships (user_id, ruc_account_id, role, estado)
       SELECT ra.user_id, ra.id, 'OWNER', 'ACTIVO'
       FROM ruc_accounts ra
       WHERE ra.user_id = $1
       ON CONFLICT (user_id, ruc_account_id) DO NOTHING`,
      [matchedUser.id]
    );
  } catch (err) {
    const e = err as { code?: string; cause?: { code?: string } };
    if ((e?.cause?.code || e?.code) !== '42P01') throw err;
  }

  const portfolio = await getPortfolioOverview(matchedUser.id);
  if (portfolio.companies.length === 0) {
    // Accountant registered cleanly without companies yet: issue portfolio-only token
    const token = signPortfolioToken({
      userId: matchedUser.id,
      pwdTag: passwordFingerprint(matchedUser.passwordHash),
    });
    return {
      token,
      userId: matchedUser.id,
      primaryRucAccountId: 0,
      primaryRuc: '',
      primaryRole: 'OWNER',
      portfolio,
      workspace: null,
    };
  }

  const primary =
    portfolio.companies.find((c) => !c.isDemo) || portfolio.companies[0];

  const { token } = await createScopedSession(primary.rucAccountId, matchedUser.id, meta);
  const workspace = await getWorkspaceById(primary.rucAccountId, {
    role: primary.role,
    userEmail: matchedUser.email,
  });
  if (!workspace) {
    throw new Error('PORTFOLIO_WORKSPACE_LOAD_FAILED');
  }

  return {
    token,
    userId: matchedUser.id,
    primaryRucAccountId: primary.rucAccountId,
    primaryRuc: primary.ruc,
    primaryRole: primary.role,
    portfolio,
    workspace,
  };
}

/** Returns all active companies accessible by userId with live monthly metrics & consolidated totals. */
export async function getPortfolioOverview(userId: number): Promise<PortfolioOverview> {
  const caps = await getSchemaCapabilities();
  const [userRow] = await db
    .select({
      id: users.id,
      email: users.email,
      displayName: users.displayName,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  let userRuc: string | null = null;
  if (caps.hasUsersRucCol) {
    try {
      const rucRes = await pool.query<{ ruc: string | null }>(
        `SELECT ruc FROM users WHERE id = $1 LIMIT 1`,
        [userId]
      );
      userRuc = rucRes.rows[0]?.ruc ?? null;
    } catch (err) {
      const e = err as { code?: string; cause?: { code?: string } };
      if ((e?.cause?.code || e?.code) === '42703') {
        resetSchemaCapabilitiesCache();
        userRuc = null;
      } else {
        throw err;
      }
    }
  }

  const { periodo, startIso, endIso } = getCurrentPeriodBounds();

  let memberRows: Array<{
    rucAccountId: number;
    ruc: string;
    razonSocial: string;
    nombreComercial: string;
    email: string;
    isDemo: boolean;
    issuerConfig: IssuerConfig;
    updatedAt: Date;
    role: RucMembershipRole;
    estado: 'ACTIVO' | 'SUSPENDIDO';
  }> = [];
  try {
    memberRows = await db
      .select({
        rucAccountId: rucAccounts.id,
        ruc: rucAccounts.ruc,
        razonSocial: rucAccounts.razonSocial,
        nombreComercial: rucAccounts.nombreComercial,
        email: rucAccounts.email,
        isDemo: rucAccounts.isDemo,
        issuerConfig: rucAccounts.issuerConfig,
        updatedAt: rucAccounts.updatedAt,
        role: rucMemberships.role,
        estado: rucMemberships.estado,
      })
      .from(rucMemberships)
      .innerJoin(rucAccounts, eq(rucMemberships.rucAccountId, rucAccounts.id))
      .where(and(eq(rucMemberships.userId, userId), eq(rucMemberships.estado, 'ACTIVO')))
      .orderBy(desc(rucAccounts.updatedAt));
  } catch (err) {
    const e = err as { code?: string; cause?: { code?: string } };
    if ((e?.cause?.code || e?.code) !== '42P01') throw err;
  }

  // Include directly owned accounts even if membership backfill wasn't run yet
  const ownedRows = await db
    .select({
      rucAccountId: rucAccounts.id,
      ruc: rucAccounts.ruc,
      razonSocial: rucAccounts.razonSocial,
      nombreComercial: rucAccounts.nombreComercial,
      email: rucAccounts.email,
      isDemo: rucAccounts.isDemo,
      issuerConfig: rucAccounts.issuerConfig,
      updatedAt: rucAccounts.updatedAt,
    })
    .from(rucAccounts)
    .where(eq(rucAccounts.userId, userId));

  const seenIds = new Set<number>(memberRows.map((m) => m.rucAccountId));
  const accountsList = [
    ...memberRows.map((m) => ({
      rucAccountId: m.rucAccountId,
      ruc: m.ruc,
      razonSocial: m.razonSocial,
      nombreComercial: m.nombreComercial,
      email: m.email,
      isDemo: m.isDemo,
      issuerConfig: m.issuerConfig,
      updatedAt: m.updatedAt,
      role: m.role as RucMembershipRole,
    })),
    ...ownedRows
      .filter((o) => !seenIds.has(o.rucAccountId))
      .map((o) => ({
        ...o,
        role: 'OWNER' as RucMembershipRole,
      })),
  ];

  const accountIds = accountsList.map((a) => a.rucAccountId);
  if (accountIds.length === 0) {
    const planSummary = await computePortfolioPlanSummary(userId, 0);
    return {
      user: {
        id: userId,
        email: userRow?.email || '',
        displayName: userRow?.displayName || userRow?.email || 'Contador',
        ruc: userRuc,
      },
      periodo,
      totals: {
        periodo,
        totalEmpresas: 0,
        empresasProduccion: 0,
        ventasMes: 0,
        comprasMes: 0,
        ivaVentasMes: 0,
        ivaComprasMes: 0,
        ivaNetoEstimado: 0,
        pendientesSri: 0,
        jobsErrorSri: 0,
        firmasPorVencer: 0,
        firmasVencidas: 0,
        sinFirma: 0,
        totalClientes: 0,
        totalFacturasMes: 0,
      },
      companies: [],
      planSummary,
    };
  }

  const [
    salesMonthRows,
    salesAllRows,
    purchasesMonthRows,
    clientCountRows,
    productCountRows,
    memberCountRows,
    jobStatsRows,
    vaultRows,
  ] = await Promise.all([
    pool.query<{
      ruc_account_id: number;
      facturas: number;
      ventas: string;
      iva_ventas: string;
      pendientes: number;
    }>(
      `SELECT
         ruc_account_id,
         COUNT(*) FILTER (WHERE tipo_documento = '01' AND estado <> 'ANULADO')::int AS facturas,
         COALESCE(SUM(CASE
           WHEN tipo_documento = '01' AND estado <> 'ANULADO' THEN total
           WHEN tipo_documento = '04' AND estado <> 'ANULADO' THEN -total
           ELSE 0 END), 0)::text AS ventas,
         COALESCE(SUM(CASE
           WHEN tipo_documento = '01' AND estado <> 'ANULADO' THEN monto_iva
           WHEN tipo_documento = '04' AND estado <> 'ANULADO' THEN -monto_iva
           ELSE 0 END), 0)::text AS iva_ventas,
         COUNT(*) FILTER (WHERE estado IN ('BORRADOR', 'PENDIENTE', 'FIRMADO', 'DEVUELTA', 'NO_AUTORIZADO'))::int AS pendientes
       FROM comprobantes
       WHERE ruc_account_id = ANY($1::int[])
         AND (
           (fecha_emision_dt >= $2::date AND fecha_emision_dt < $3::date)
           OR (fecha_emision_dt IS NULL AND substr(fecha_emision, 1, 7) = $4)
         )
       GROUP BY ruc_account_id`,
      [accountIds, startIso, endIso, periodo]
    ),
    pool.query<{ ruc_account_id: number; total_docs: number }>(
      `SELECT ruc_account_id, COUNT(*)::int AS total_docs
       FROM comprobantes
       WHERE ruc_account_id = ANY($1::int[])
       GROUP BY ruc_account_id`,
      [accountIds]
    ),
    pool.query<{ ruc_account_id: number; compras: string; iva_compras: string }>(
      `SELECT
         ruc_account_id,
         COALESCE(SUM(
           CASE
             WHEN tipo IN ('01','02','03','05') THEN total
             WHEN tipo = '04' THEN -total
             ELSE 0
           END
         ), 0)::text AS compras,
         COALESCE(SUM(
           CASE
             WHEN tipo IN ('01','02','03','05')
                  AND COALESCE(NULLIF(TRIM(sustento_tributario), ''), CASE WHEN tipo = '02' THEN '02' ELSE '01' END) IN ('01','03','06','08','09')
               THEN monto_iva
             WHEN tipo = '04'
                  AND COALESCE(NULLIF(TRIM(sustento_tributario), ''), '01') IN ('01','03','06','08','09')
               THEN -monto_iva
             ELSE 0
           END
         ), 0)::text AS iva_compras
       FROM recibidos
       WHERE ruc_account_id = ANY($1::int[])
         AND (
           (fecha_emision_dt >= $2::date AND fecha_emision_dt < $3::date)
           OR (fecha_emision_dt IS NULL AND substr(fecha_emision, 1, 7) = $4)
         )
       GROUP BY ruc_account_id`,
      [accountIds, startIso, endIso, periodo]
    ),
    db
      .select({
        rucAccountId: clients.rucAccountId,
        c: sql<number>`COUNT(*)::int`,
      })
      .from(clients)
      .where(inArray(clients.rucAccountId, accountIds))
      .groupBy(clients.rucAccountId),
    db
      .select({
        rucAccountId: products.rucAccountId,
        c: sql<number>`COUNT(*)::int`,
      })
      .from(products)
      .where(inArray(products.rucAccountId, accountIds))
      .groupBy(products.rucAccountId),
    db
      .select({
        rucAccountId: rucMemberships.rucAccountId,
        c: sql<number>`COUNT(*)::int`,
      })
      .from(rucMemberships)
      .where(and(inArray(rucMemberships.rucAccountId, accountIds), eq(rucMemberships.estado, 'ACTIVO')))
      .groupBy(rucMemberships.rucAccountId),
    db
      .select({
        rucAccountId: sriJobs.rucAccountId,
        errCount: sql<number>`COUNT(*) FILTER (WHERE ${sriJobs.estado} = 'DEAD_LETTER')::int`,
        pendCount: sql<number>`COUNT(*) FILTER (WHERE ${sriJobs.estado} IN ('PENDING', 'PROCESSING', 'RETRYING'))::int`,
      })
      .from(sriJobs)
      .where(inArray(sriJobs.rucAccountId, accountIds))
      .groupBy(sriJobs.rucAccountId),
    pool.query<{
      ruc_account_id: number;
      cert_not_after: Date | null;
      has_cipher: boolean;
    }>(
      `SELECT ruc_account_id, cert_not_after,
              (p12_ciphertext <> '' AND password_ciphertext <> '') AS has_cipher
       FROM p12_vault
       WHERE ruc_account_id = ANY($1::int[])`,
      [accountIds]
    ),
  ]);

  const salesMap = new Map(salesMonthRows.rows.map((r) => [r.ruc_account_id, r]));
  const totalDocsMap = new Map(salesAllRows.rows.map((r) => [r.ruc_account_id, r.total_docs]));
  const purchMap = new Map(purchasesMonthRows.rows.map((r) => [r.ruc_account_id, r]));
  const clientMap = new Map(clientCountRows.map((r) => [r.rucAccountId, r.c]));
  const prodMap = new Map(productCountRows.map((r) => [r.rucAccountId, r.c]));
  const memberMap = new Map(memberCountRows.map((r) => [r.rucAccountId, r.c]));
  const jobMap = new Map(jobStatsRows.map((r) => [r.rucAccountId, r]));
  const vaultMap = new Map(vaultRows.rows.map((r) => [r.ruc_account_id, r]));

  const totals: PortfolioSummaryTotals = {
    periodo,
    totalEmpresas: accountsList.length,
    empresasProduccion: 0,
    ventasMes: 0,
    comprasMes: 0,
    ivaVentasMes: 0,
    ivaComprasMes: 0,
    ivaNetoEstimado: 0,
    pendientesSri: 0,
    jobsErrorSri: 0,
    firmasPorVencer: 0,
    firmasVencidas: 0,
    sinFirma: 0,
    totalClientes: 0,
    totalFacturasMes: 0,
  };

  const companies: PortfolioCompanySummary[] = accountsList.map((a) => {
    const flags = parseIssuerFlags(a.issuerConfig);
    const s = salesMap.get(a.rucAccountId);
    const p = purchMap.get(a.rucAccountId);
    const j = jobMap.get(a.rucAccountId);
    const v = vaultMap.get(a.rucAccountId);

    const certValidTo = v?.cert_not_after ? new Date(v.cert_not_after).toISOString() : null;
    const certDaysRemaining = v?.cert_not_after
      ? Math.ceil((new Date(v.cert_not_after).getTime() - Date.now()) / (1000 * 60 * 60 * 24))
      : null;

    let certStatus: PortfolioCompanySummary['certStatus'] = 'SIN_FIRMA';
    if (certDaysRemaining !== null) {
      if (certDaysRemaining <= 0) certStatus = 'VENCIDO';
      else if (certDaysRemaining <= 30) certStatus = 'POR_VENCER';
      else certStatus = 'VIGENTE';
    }

    const ventasMes = round2(Number(s?.ventas || 0));
    const comprasMes = round2(Math.max(0, Number(p?.compras || 0)));
    const ivaVentasMes = round2(Number(s?.iva_ventas || 0));
    const ivaComprasMes = round2(Math.max(0, Number(p?.iva_compras || 0)));
    const facturasMes = Number(s?.facturas || 0);
    const pendientesSri = Number(s?.pendientes || 0) + Number(j?.pendCount || 0);
    const jobsErrorSri = Number(j?.errCount || 0);
    const totalClientes = Number(clientMap.get(a.rucAccountId) || 0);
    const totalProductos = Number(prodMap.get(a.rucAccountId) || 0);
    const totalComprobantes = Number(totalDocsMap.get(a.rucAccountId) || 0);

    if (flags.ambiente === '2') totals.empresasProduccion += 1;
    totals.ventasMes = round2(totals.ventasMes + ventasMes);
    totals.comprasMes = round2(totals.comprasMes + comprasMes);
    totals.ivaVentasMes = round2(totals.ivaVentasMes + ivaVentasMes);
    totals.ivaComprasMes = round2(totals.ivaComprasMes + ivaComprasMes);
    totals.pendientesSri += pendientesSri;
    totals.jobsErrorSri += jobsErrorSri;
    totals.totalClientes += totalClientes;
    totals.totalFacturasMes += facturasMes;
    if (certStatus === 'VENCIDO') totals.firmasVencidas += 1;
    else if (certStatus === 'POR_VENCER') totals.firmasPorVencer += 1;
    else if (certStatus === 'SIN_FIRMA') totals.sinFirma += 1;

    return {
      rucAccountId: a.rucAccountId,
      ruc: a.ruc,
      razonSocial: a.razonSocial,
      nombreComercial: cleanNombreComercial(a.nombreComercial) || a.razonSocial,
      email: a.email,
      role: a.role,
      isDemo: a.isDemo,
      ambiente: flags.ambiente,
      tipoActividad: flags.tipoActividad,
      llevaInventario: flags.llevaInventario,
      obligadoContabilidad: flags.obligadoContabilidad,
      contribuyenteEspecial: flags.contribuyenteEspecial,
      agenteRetencion: flags.agenteRetencion,
      contribuyenteRimpe: flags.contribuyenteRimpe,
      obligacionesTributarias: flags.obligacionesTributarias,
      obligacionesCumplidas: flags.obligacionesCumplidas,
      certStatus,
      certValidTo,
      certDaysRemaining,
      hasStoredCredential: Boolean(v?.has_cipher),
      miembrosCount: Number(memberMap.get(a.rucAccountId) || 1),
      facturasMes,
      ventasMes,
      comprasMes,
      ivaVentasMes,
      ivaComprasMes,
      pendientesSri,
      jobsErrorSri,
      totalClientes,
      totalProductos,
      totalComprobantes,
      updatedAt: a.updatedAt.toISOString(),
    };
  });

  totals.ivaNetoEstimado = round2(totals.ivaVentasMes - totals.ivaComprasMes);
  const nonDemoCount = companies.filter((c) => !c.isDemo).length;
  const planSummary = await computePortfolioPlanSummary(userId, nonDemoCount);

  return {
    user: {
      id: userId,
      email: userRow?.email || '',
      displayName: userRow?.displayName || userRow?.email || 'Contador',
      ruc: userRuc,
    },
    periodo,
    totals,
    companies,
    planSummary,
  };
}

/** Switches the authenticated user's active session cleanly to another authorized company. */
export async function switchPortfolioWorkspace(
  currentTokenHash: string,
  userId: number,
  target: { rucAccountId?: number; ruc?: string },
  meta?: SessionMeta,
  options?: { isPortfolioOnly?: boolean }
): Promise<{
  ok: true;
  token: string;
  rucAccountId: number;
  ruc: string;
  role: RucMembershipRole;
  workspace: FullWorkspacePayload;
} | { ok: false; status: number; error: string }> {
  let accountRow: { id: number; ruc: string; userId: number } | undefined;

  if (typeof target.rucAccountId === 'number' && Number.isInteger(target.rucAccountId)) {
    const [row] = await db
      .select({ id: rucAccounts.id, ruc: rucAccounts.ruc, userId: rucAccounts.userId })
      .from(rucAccounts)
      .where(eq(rucAccounts.id, target.rucAccountId))
      .limit(1);
    accountRow = row;
  } else if (typeof target.ruc === 'string' && /^\d{13}$/.test(target.ruc)) {
    const [memberMatch] = await db
      .select({ id: rucAccounts.id, ruc: rucAccounts.ruc, userId: rucAccounts.userId })
      .from(rucMemberships)
      .innerJoin(rucAccounts, eq(rucMemberships.rucAccountId, rucAccounts.id))
      .where(
        and(
          eq(rucMemberships.userId, userId),
          eq(rucMemberships.estado, 'ACTIVO'),
          eq(rucAccounts.ruc, target.ruc)
        )
      )
      .limit(1);
    accountRow = memberMatch;
  }

  if (!accountRow) {
    return { ok: false, status: 404, error: 'Empresa no encontrada.' };
  }

  const [membership] = await db
    .select({ role: rucMemberships.role, estado: rucMemberships.estado })
    .from(rucMemberships)
    .where(and(eq(rucMemberships.userId, userId), eq(rucMemberships.rucAccountId, accountRow.id)))
    .limit(1);

  const isOwnerDirect = accountRow.userId === userId;
  if (!isOwnerDirect && (!membership || membership.estado !== 'ACTIVO')) {
    return { ok: false, status: 403, error: 'No tienes acceso activo a esta empresa.' };
  }
  if (membership && membership.estado !== 'ACTIVO') {
    return { ok: false, status: 403, error: 'Tu acceso a esta empresa está suspendido.' };
  }

  const role: RucMembershipRole = membership?.role ?? 'OWNER';
  const [u] = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  const workspace = await getWorkspaceById(accountRow.id, {
    role,
    userEmail: u?.email || '',
  });
  if (!workspace) {
    return { ok: false, status: 404, error: 'No se pudo cargar la empresa.' };
  }

  const { token, tokenHash } = generateSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  await db.transaction(async (tx) => {
    if (!options?.isPortfolioOnly) {
      await tx
        .update(sessions)
        .set({
          revokedAt: new Date(),
          revokeReason: 'WORKSPACE_SWITCH',
          replacedByHash: tokenHash,
        })
        .where(and(eq(sessions.tokenHash, currentTokenHash), isNull(sessions.revokedAt)));
    }

    await tx.insert(sessions).values({
      tokenHash,
      rucAccountId: accountRow!.id,
      userId,
      expiresAt,
      ipAddress: meta?.ipAddress ? meta.ipAddress.slice(0, 64) : null,
      userAgent: meta?.userAgent ? meta.userAgent.slice(0, 300) : null,
    });
  });

  return {
    ok: true,
    token,
    rucAccountId: accountRow.id,
    ruc: accountRow.ruc,
    role,
    workspace,
  };
}

/**
 * Creates a brand-new company from the multi-company portal.
 * By default (`isOwnCompany !== true`), creates an independent taxpayer OWNER user (`ruc:<ruc>`)
 * with its own password so the taxpayer can sign in via Registro único (by RUC or email),
 * while the creating accountant receives the ACCOUNTANT role.
 */
export async function createCompanyUnderPortfolioUser(
  userId: number,
  input: {
    ruc: string;
    razonSocial: string;
    nombreComercial?: string;
    email?: string;
    ownerPassword?: string;
    isOwnCompany?: boolean;
    planId?: 'FACTURACION' | 'NEGOCIO' | 'CORPORATIVO';
    issuerConfig: IssuerConfig;
    p12Base64?: string;
    p12Password?: string;
    p12FileName?: string;
  }
): Promise<
  | { ok: true; rucAccountId: number; ruc: string; role: RucMembershipRole }
  | { ok: false; status: number; error: string }
> {
  const isOwnCompany = Boolean(input.isOwnCompany);
  const cleanEmail = (input.email || '').trim().toLowerCase();

  // Enforce accountant plan status and maximum included RUCs quota
  const currentLinkedCount = await countNonDemoLinkedCompanies(userId);
  const planSummary = await computePortfolioPlanSummary(userId, currentLinkedCount);
  if (planSummary.estadoPago === 'SUSPENDIDO' || planSummary.pruebaExpirada) {
    return {
      ok: false,
      status: 402,
      error:
        'Tu plan de contador está suspendido o tu periodo de prueba de 7 días finalizó. Sube tu comprobante de pago para habilitar el sistema.',
    };
  }
  if (currentLinkedCount >= planSummary.maxCompaniesIncluded) {
    return {
      ok: false,
      status: 403,
      error: `Has alcanzado el máximo de ${planSummary.maxCompaniesIncluded} RUCs incluidos en tu Plan Contador. Sube tu comprobante o solicita ampliación de RUCs adicionales desde "Plan / Comprobante".`,
    };
  }

  if (!isOwnCompany) {
    if (!input.ownerPassword || input.ownerPassword.length < 6) {
      return {
        ok: false,
        status: 400,
        error:
          'Ingresa una contraseña de al menos 6 caracteres para que el contribuyente pueda ingresar desde la página principal.',
      };
    }
    const existingOwner = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.uid, `ruc:${input.ruc}`))
      .limit(1);
    if (existingOwner.length > 0) {
      return {
        ok: false,
        status: 409,
        error:
          'Ya existe una cuenta registrada con ese RUC. Usa "Vincular empresa" con la contraseña del propietario.',
      };
    }
  }

  const existingMemberAcc = await db
    .select({ id: rucAccounts.id })
    .from(rucAccounts)
    .innerJoin(rucMemberships, eq(rucMemberships.rucAccountId, rucAccounts.id))
    .where(
      and(
        eq(rucMemberships.userId, userId),
        eq(rucAccounts.ruc, input.ruc),
        eq(rucMemberships.estado, 'ACTIVO')
      )
    )
    .limit(1);
  if (existingMemberAcc.length > 0) {
    return { ok: false, status: 409, error: 'Ya tienes registrada una empresa con ese RUC.' };
  }

  if (isOwnCompany) {
    const existingOwn = await db
      .select({ id: rucAccounts.id })
      .from(rucAccounts)
      .where(and(eq(rucAccounts.userId, userId), eq(rucAccounts.ruc, input.ruc)))
      .limit(1);
    if (existingOwn.length > 0) {
      return { ok: false, status: 409, error: 'Ya tienes registrada una empresa con ese RUC.' };
    }
  }

  let vaultPayload: {
    fileName: string;
    subjectName: string;
    issuerName: string | null;
    rucDetected: string | null;
    certSerial: string | null;
    validFrom: Date | null;
    certNotAfter: Date | null;
    uploadedAt: Date;
    p12Enc: ReturnType<typeof encryptVaultSecret>;
    passEnc: ReturnType<typeof encryptVaultSecret>;
  } | null = null;

  if (input.p12Base64 && input.p12Password) {
    const check = verifyP12BufferOnServer({
      p12Base64: input.p12Base64,
      password: input.p12Password,
      fileName: input.p12FileName || 'firma.p12',
    });
    if (!check.ok) {
      return { ok: false, status: 400, error: check.error };
    }
    vaultPayload = {
      fileName: check.info.fileName,
      subjectName: check.info.subjectName || check.info.fileName,
      issuerName: check.info.issuerName || null,
      rucDetected: check.info.rucDetected || null,
      certSerial: check.info.serialNumber || null,
      validFrom: parseSafeTimestamp(check.info.validFrom),
      certNotAfter: parseSafeTimestamp(check.info.validTo),
      uploadedAt: parseSafeTimestamp(check.info.uploadedAt) ?? new Date(),
      p12Enc: encryptVaultSecret(input.p12Base64),
      passEnc: encryptVaultSecret(input.p12Password),
    };
  }

  const caps = await getSchemaCapabilities();
  const cleanRazon = input.razonSocial.trim().toUpperCase();
  const cleanNombre = cleanNombreComercial(input.nombreComercial) || cleanRazon;

  // Determine safe unique email for the taxpayer user row (fallback to <ruc>@contaec.local if taken by accountant portfolio)
  let safeOwnerUserEmail = cleanEmail || `${input.ruc}@contaec.local`;
  if (!isOwnCompany && cleanEmail) {
    const emailTaken = await db
      .select({ id: users.id })
      .from(users)
      .where(sql`lower(${users.email}) = ${cleanEmail}`)
      .limit(1);
    if (emailTaken.length > 0) {
      safeOwnerUserEmail = `${input.ruc}@contaec.local`;
    }
  }

  const ownerCreds =
    !isOwnCompany && input.ownerPassword ? await hashServerPassword(input.ownerPassword) : null;

  const created = await db.transaction(async (tx) => {
    let ownerUserId = userId;
    if (!isOwnCompany && ownerCreds) {
      const [ownerUser] = await tx
        .insert(users)
        .values({
          uid: `ruc:${input.ruc}`,
          email: safeOwnerUserEmail,
          displayName: cleanNombre,
          passwordHash: ownerCreds.hashHex,
          passwordSalt: ownerCreds.saltHex,
        })
        .returning({ id: users.id });
      ownerUserId = ownerUser.id;
    }

    const [acctUserRow] = await tx
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    const safePlanTier: 'FACTURACION' | 'NEGOCIO' | 'CORPORATIVO' =
      input.planId === 'FACTURACION' || input.planId === 'CORPORATIVO' ? input.planId : 'NEGOCIO';
    const tierDefaults = PLAN_CATALOG[safePlanTier].defaultModules;
    const finalLlevaInv =
      tierDefaults.inventarios && input.issuerConfig?.llevaInventario !== false;
    const finalContabilidad = Boolean(tierDefaults.contabilidad);

    const [acc] = await tx
      .insert(rucAccounts)
      .values({
        userId: ownerUserId,
        ruc: input.ruc,
        razonSocial: cleanRazon,
        nombreComercial: cleanNombre,
        email: cleanEmail,
        isDemo: false,
        issuerConfig: {
          ...input.issuerConfig,
          ruc: input.ruc,
          razonSocial: cleanRazon,
          nombreComercial: cleanNombreComercial(input.issuerConfig?.nombreComercial || cleanNombre),
          llevaInventario: finalLlevaInv,
          contabilidadCompleta: finalContabilidad,
          planConfig: {
            planId: safePlanTier,
            estadoPago: 'ACTIVO',
            tarifaMensual: 0,
            addonInventarios: false,
            addonContabilidad: false,
            managedByAccountant: true,
            managedByAccountantEmail: acctUserRow?.email || '',
            updatedAt: new Date().toISOString(),
            updatedBy: acctUserRow?.email || 'contador',
          },
        },
        ivaAdjustments: {},
      })
      .returning();

    if (isOwnCompany) {
      await tx
        .insert(rucMemberships)
        .values({
          userId,
          rucAccountId: acc.id,
          role: 'OWNER',
          estado: 'ACTIVO',
          invitedByUserId: userId,
        })
        .onConflictDoNothing();
    } else {
      await tx
        .insert(rucMemberships)
        .values([
          {
            userId: ownerUserId,
            rucAccountId: acc.id,
            role: 'OWNER',
            estado: 'ACTIVO',
            invitedByUserId: userId,
          },
          {
            userId,
            rucAccountId: acc.id,
            role: 'ACCOUNTANT',
            estado: 'ACTIVO',
            invitedByUserId: ownerUserId,
          },
        ])
        .onConflictDoNothing();
    }

    if (caps.hasBodegasTable) {
      await tx.execute(
        sql`INSERT INTO bodegas (ruc_account_id, codigo, nombre, estab, es_principal, activa)
            VALUES (${acc.id}, '001', 'BODEGA PRINCIPAL', '001', true, true)
            ON CONFLICT (ruc_account_id, codigo) DO NOTHING`
      );
    }

    if (vaultPayload) {
      if (caps.hasP12MetadataCols) {
        await tx.insert(p12Vault).values({
          rucAccountId: acc.id,
          fileName: vaultPayload.fileName,
          subjectName: vaultPayload.subjectName,
          issuerName: vaultPayload.issuerName,
          rucDetected: vaultPayload.rucDetected,
          certSerial: vaultPayload.certSerial,
          validFrom: vaultPayload.validFrom,
          certNotAfter: vaultPayload.certNotAfter,
          uploadedAt: vaultPayload.uploadedAt,
          p12Ciphertext: vaultPayload.p12Enc.ciphertext,
          p12Iv: vaultPayload.p12Enc.iv,
          p12Tag: vaultPayload.p12Enc.tag,
          passwordCiphertext: vaultPayload.passEnc.ciphertext,
          passwordIv: vaultPayload.passEnc.iv,
          passwordTag: vaultPayload.passEnc.tag,
          kmsKeyVersion: getVaultKeyVersion(),
          rotatedAt: new Date(),
        });
      } else {
        await tx.execute(
          sql`INSERT INTO p12_vault (
                ruc_account_id, file_name, cert_serial, cert_not_after,
                p12_ciphertext, p12_iv, p12_tag,
                password_ciphertext, password_iv, password_tag,
                kms_key_version, rotated_at
              ) VALUES (
                ${acc.id}, ${vaultPayload.fileName}, ${vaultPayload.certSerial}, ${vaultPayload.certNotAfter},
                ${vaultPayload.p12Enc.ciphertext}, ${vaultPayload.p12Enc.iv}, ${vaultPayload.p12Enc.tag},
                ${vaultPayload.passEnc.ciphertext}, ${vaultPayload.passEnc.iv}, ${vaultPayload.passEnc.tag},
                ${getVaultKeyVersion()}, now()
              )`
        );
      }
    }

    return acc;
  });

  await provisionTenantAccountingDefaults(created.id).catch((seedErr) => {
    console.warn('No se pudo sembrar contabilidad base al crear empresa en portafolio:', seedErr);
  });

  return {
    ok: true,
    rucAccountId: created.id,
    ruc: created.ruc,
    role: isOwnCompany ? 'OWNER' : 'ACCOUNTANT',
  };
}

/**
 * Provisions or updates the independent taxpayer (OWNER) credentials for a company
 * created from the multi-company portal. Transfers ownership to `ruc:<ruc>` and demotes
 * the creating accountant membership from OWNER -> ACCOUNTANT.
 */
export async function provisionCompanyOwnerCredentials(
  accountantUserId: number,
  rucAccountId: number,
  input: { email: string; password: string }
): Promise<
  | { ok: true; ruc: string; email: string; transferred: boolean; role: RucMembershipRole }
  | { ok: false; status: number; error: string }
> {
  const cleanEmail = (input.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { ok: false, status: 400, error: 'Ingresa un correo electrónico válido.' };
  }
  if (!input.password || input.password.length < 6) {
    return {
      ok: false,
      status: 400,
      error: 'La contraseña debe tener al menos 6 caracteres.',
    };
  }

  const [mem] = await db
    .select({
      role: rucMemberships.role,
      estado: rucMemberships.estado,
      ruc: rucAccounts.ruc,
      nombreComercial: rucAccounts.nombreComercial,
      ownerUserId: rucAccounts.userId,
    })
    .from(rucMemberships)
    .innerJoin(rucAccounts, eq(rucMemberships.rucAccountId, rucAccounts.id))
    .where(
      and(
        eq(rucMemberships.userId, accountantUserId),
        eq(rucMemberships.rucAccountId, rucAccountId),
        eq(rucMemberships.estado, 'ACTIVO')
      )
    )
    .limit(1);

  if (!mem) {
    return { ok: false, status: 404, error: 'Empresa no encontrada en tu cartera.' };
  }
  if (mem.role !== 'OWNER' && mem.role !== 'ADMIN') {
    return {
      ok: false,
      status: 403,
      error: 'Solo un administrador o propietario puede asignar las credenciales iniciales.',
    };
  }

  const targetUid = `ruc:${mem.ruc}`;
  const [existingRucUser] = await db
    .select({ id: users.id, uid: users.uid, email: users.email })
    .from(users)
    .where(eq(users.uid, targetUid))
    .limit(1);

  if (existingRucUser) {
    const dupAccount = await db
      .select({ id: rucAccounts.id })
      .from(rucAccounts)
      .where(
        and(
          eq(rucAccounts.userId, existingRucUser.id),
          eq(rucAccounts.ruc, mem.ruc),
          sql`${rucAccounts.id} <> ${rucAccountId}`
        )
      )
      .limit(1);
    if (dupAccount.length > 0) {
      return {
        ok: false,
        status: 409,
        error:
          'Ya existe otra cuenta registrada con ese RUC. Verifica el registro o usa "Vincular empresa".',
      };
    }
  }

  const { hashHex, saltHex } = await hashServerPassword(input.password);

  // Pick a guaranteed-unique email for users.email (real email is always stored in ruc_accounts.email)
  const isEmailAvailable = async (candidate: string) => {
    const owner = await db
      .select({ id: users.id })
      .from(users)
      .where(sql`lower(${users.email}) = ${candidate.toLowerCase()}`)
      .limit(1);
    return owner.length === 0 || Boolean(existingRucUser && owner[0].id === existingRucUser.id);
  };

  let safeUserEmail = cleanEmail;
  if (!(await isEmailAvailable(safeUserEmail))) {
    safeUserEmail = `${mem.ruc}@contaec.local`;
    if (!(await isEmailAvailable(safeUserEmail))) {
      safeUserEmail = `${mem.ruc}.${rucAccountId}@contaec.local`;
    }
  }

  let transferred = false;
  let step = 'TX_CONNECT';
  const client = await pool.connect();

  try {
    step = 'TX_BEGIN';
    await client.query('BEGIN');

    let ownerId: number;
    if (existingRucUser) {
      ownerId = existingRucUser.id;
      step = 'UPDATE_OWNER_USER';
      await client.query(
        `UPDATE users
            SET email = $1, password_hash = $2, password_salt = $3
          WHERE id = $4`,
        [safeUserEmail, hashHex, saltHex, ownerId]
      );
    } else {
      step = 'INSERT_OWNER_USER';
      const insRes = await client.query<{ id: number }>(
        `INSERT INTO users (uid, email, display_name, password_hash, password_salt)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        [targetUid, safeUserEmail, mem.nombreComercial || mem.ruc, hashHex, saltHex]
      );
      ownerId = insRes.rows[0].id;
    }

    step = 'UPDATE_RUC_ACCOUNT';
    await client.query(
      `UPDATE ruc_accounts
          SET user_id = $1, email = $2, updated_at = now()
        WHERE id = $3`,
      [ownerId, cleanEmail, rucAccountId]
    );

    // Ensure taxpayer has OWNER membership (works even if invited_by_user_id is absent on pre-migration DB)
    step = 'UPSERT_OWNER_MEMBERSHIP';
    await client.query(
      `INSERT INTO ruc_memberships (user_id, ruc_account_id, role, estado)
       VALUES ($1, $2, 'OWNER', 'ACTIVO')
       ON CONFLICT (user_id, ruc_account_id)
       DO UPDATE SET role = 'OWNER', estado = 'ACTIVO'`,
      [ownerId, rucAccountId]
    );

    // If accountant previously held OWNER on this company, change them to ACCOUNTANT
    if (ownerId !== accountantUserId && mem.role === 'OWNER') {
      step = 'DEMOTE_ACCOUNTANT_MEMBERSHIP';
      await client.query(
        `UPDATE ruc_memberships
            SET role = 'ACCOUNTANT'
          WHERE user_id = $1 AND ruc_account_id = $2`,
        [accountantUserId, rucAccountId]
      );
      transferred = true;
    }

    step = 'TX_COMMIT';
    await client.query('COMMIT');
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    const wrapped = err instanceof Error ? err : new Error(String(err));
    (wrapped as Error & { step?: string }).step = step;
    throw wrapped;
  } finally {
    client.release();
  }

  return {
    ok: true,
    ruc: mem.ruc,
    email: cleanEmail,
    transferred,
    role: transferred ? 'ACCOUNTANT' : mem.role,
  };
}

/**
 * Links an already-registered RUC account to the authenticated accountant's portfolio
 * after verifying the target company owner's password securely on the server.
 */
export async function linkExistingCompanyForAccountant(
  userId: number,
  ruc: string,
  ownerPassword: string
): Promise<
  | { ok: true; rucAccountId: number; ruc: string; nombreComercial: string; role: RucMembershipRole }
  | { ok: false; status: number; error: string }
> {
  const candidates = await db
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

  if (candidates.length === 0) {
    return { ok: false, status: 401, error: 'RUC o contraseña de propietario inválidos.' };
  }

  const ordered = [...candidates].sort((a, b) => {
    const aPrimary = a.owner.uid === `ruc:${ruc}` ? 1 : 0;
    const bPrimary = b.owner.uid === `ruc:${ruc}` ? 1 : 0;
    return bPrimary - aPrimary;
  });

  const caps = await getSchemaCapabilities();
  let selected: (typeof ordered)[number] | null = null;
  for (const candidate of ordered) {
    let hashToCheck = candidate.owner.passwordHash;
    let saltToCheck = candidate.owner.passwordSalt;
    if ((!hashToCheck || !saltToCheck) && caps.hasLegacyRucPasswordCols) {
      const legacy = await pool.query<{ password_hash: string; password_salt: string }>(
        `SELECT password_hash, password_salt FROM ruc_accounts WHERE id = $1 LIMIT 1`,
        [candidate.account.id]
      );
      if (legacy.rows[0]?.password_hash && legacy.rows[0]?.password_salt) {
        hashToCheck = legacy.rows[0].password_hash;
        saltToCheck = legacy.rows[0].password_salt;
      }
    }
    if (!hashToCheck || !saltToCheck) continue;
    const valid = await verifyServerPassword(ownerPassword, saltToCheck, hashToCheck);
    if (valid) {
      selected = candidate;
      break;
    }
  }

  if (!selected) {
    return { ok: false, status: 401, error: 'RUC o contraseña de propietario inválidos.' };
  }

  const [existing] = await db
    .select({ role: rucMemberships.role, estado: rucMemberships.estado })
    .from(rucMemberships)
    .where(and(eq(rucMemberships.userId, userId), eq(rucMemberships.rucAccountId, selected.account.id)))
    .limit(1);

  if (existing) {
    if (existing.estado !== 'ACTIVO') {
      return { ok: false, status: 403, error: 'Tu acceso a esta empresa fue suspendido por el propietario.' };
    }
    return {
      ok: true,
      rucAccountId: selected.account.id,
      ruc: selected.account.ruc,
      nombreComercial: cleanNombreComercial(selected.account.nombreComercial) || selected.account.razonSocial,
      role: existing.role,
    };
  }

  // Enforce accountant plan status and max RUCs limit before linking a NEW company
  const currentLinkedCount = await countNonDemoLinkedCompanies(userId);
  const planSummary = await computePortfolioPlanSummary(userId, currentLinkedCount);
  if (planSummary.estadoPago === 'SUSPENDIDO' || planSummary.pruebaExpirada) {
    return {
      ok: false,
      status: 402,
      error:
        'Tu plan de contador está suspendido o tu periodo de prueba de 7 días finalizó. Sube tu comprobante de pago para habilitar el sistema.',
    };
  }
  if (currentLinkedCount >= planSummary.maxCompaniesIncluded) {
    return {
      ok: false,
      status: 403,
      error: `Has alcanzado el máximo de ${planSummary.maxCompaniesIncluded} RUCs incluidos en tu Plan Contador. Sube tu comprobante o solicita ampliación de RUCs adicionales desde "Plan / Comprobante".`,
    };
  }

  await db.insert(rucMemberships).values({
    userId,
    rucAccountId: selected.account.id,
    role: 'ACCOUNTANT',
    estado: 'ACTIVO',
    invitedByUserId: selected.owner.id,
  });

  return {
    ok: true,
    rucAccountId: selected.account.id,
    ruc: selected.account.ruc,
    nombreComercial: cleanNombreComercial(selected.account.nombreComercial) || selected.account.razonSocial,
    role: 'ACCOUNTANT',
  };
}

/** Removes a linked company from a non-owner accountant's portfolio without deleting company data. */
export async function unlinkCompanyFromPortfolio(
  userId: number,
  rucAccountId: number
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const [account] = await db
    .select({ id: rucAccounts.id, userId: rucAccounts.userId })
    .from(rucAccounts)
    .where(eq(rucAccounts.id, rucAccountId))
    .limit(1);

  if (!account) {
    return { ok: false, status: 404, error: 'Empresa no encontrada.' };
  }
  if (account.userId === userId) {
    return {
      ok: false,
      status: 400,
      error: 'Eres el propietario de esta empresa; no puedes desvincularla desde aquí.',
    };
  }

  const deleted = await db
    .delete(rucMemberships)
    .where(
      and(
        eq(rucMemberships.userId, userId),
        eq(rucMemberships.rucAccountId, rucAccountId),
        sql`${rucMemberships.role} <> 'OWNER'`
      )
    )
    .returning({ id: rucMemberships.id });

  if (deleted.length === 0) {
    return { ok: false, status: 404, error: 'No se encontró una vinculación removible.' };
  }
  return { ok: true };
}

/** Lists accountants & collaborators across companies where the user holds OWNER/ADMIN role. */
export async function getPortfolioTeamOverview(userId: number): Promise<PortfolioTeamEntry[]> {
  const adminAccounts = await db
    .select({
      rucAccountId: rucAccounts.id,
      ruc: rucAccounts.ruc,
      nombreComercial: rucAccounts.nombreComercial,
      razonSocial: rucAccounts.razonSocial,
    })
    .from(rucMemberships)
    .innerJoin(rucAccounts, eq(rucMemberships.rucAccountId, rucAccounts.id))
    .where(
      and(
        eq(rucMemberships.userId, userId),
        eq(rucMemberships.estado, 'ACTIVO'),
        inArray(rucMemberships.role, ['OWNER', 'ADMIN'])
      )
    );

  if (adminAccounts.length === 0) return [];
  const accountIds = adminAccounts.map((a) => a.rucAccountId);
  const accMap = new Map(adminAccounts.map((a) => [a.rucAccountId, a]));

  const rows = await db
    .select({
      userId: users.id,
      email: users.email,
      displayName: users.displayName,
      rucAccountId: rucMemberships.rucAccountId,
      role: rucMemberships.role,
      estado: rucMemberships.estado,
    })
    .from(rucMemberships)
    .innerJoin(users, eq(rucMemberships.userId, users.id))
    .where(inArray(rucMemberships.rucAccountId, accountIds));

  const grouped = new Map<number, PortfolioTeamEntry>();
  for (const r of rows) {
    const acc = accMap.get(r.rucAccountId);
    if (!acc) continue;
    let entry = grouped.get(r.userId);
    if (!entry) {
      entry = {
        userId: r.userId,
        email: r.email,
        displayName: r.displayName || r.email,
        totalEmpresas: 0,
        asignaciones: [],
      };
      grouped.set(r.userId, entry);
    }
    entry.asignaciones.push({
      rucAccountId: acc.rucAccountId,
      ruc: acc.ruc,
      nombreComercial: cleanNombreComercial(acc.nombreComercial) || acc.razonSocial,
      role: r.role as RucMembershipRole,
      estado: r.estado as 'ACTIVO' | 'SUSPENDIDO',
    });
    entry.totalEmpresas = entry.asignaciones.filter((x) => x.estado === 'ACTIVO').length;
  }

  return Array.from(grouped.values()).sort((a, b) => b.totalEmpresas - a.totalEmpresas);
}

/** Builds cross-company actionable compliance alerts (certificates & SRI queue). */
export async function getPortfolioAlerts(userId: number): Promise<PortfolioAlertItem[]> {
  const overview = await getPortfolioOverview(userId);
  const alerts: PortfolioAlertItem[] = [];

  for (const c of overview.companies) {
    if (c.certStatus === 'VENCIDO') {
      alerts.push({
        id: `cert-exp-${c.rucAccountId}`,
        rucAccountId: c.rucAccountId,
        ruc: c.ruc,
        nombreComercial: c.nombreComercial,
        tipo: 'FIRMA_VENCIDA',
        severidad: 'ALTA',
        titulo: 'Firma electrónica vencida',
        detalle: `El certificado .p12 de ${c.nombreComercial} está vencido. No podrá autorizar comprobantes SRI.`,
      });
    } else if (c.certStatus === 'POR_VENCER') {
      alerts.push({
        id: `cert-soon-${c.rucAccountId}`,
        rucAccountId: c.rucAccountId,
        ruc: c.ruc,
        nombreComercial: c.nombreComercial,
        tipo: 'FIRMA_POR_VENCER',
        severidad: 'MEDIA',
        titulo: `Firma por vencer (${c.certDaysRemaining} días)`,
        detalle: `Renueva la firma electrónica .p12 antes del vencimiento.`,
      });
    } else if (c.certStatus === 'SIN_FIRMA' && !c.isDemo) {
      alerts.push({
        id: `cert-none-${c.rucAccountId}`,
        rucAccountId: c.rucAccountId,
        ruc: c.ruc,
        nombreComercial: c.nombreComercial,
        tipo: 'SIN_FIRMA',
        severidad: 'INFO',
        titulo: 'Sin firma electrónica cargada',
        detalle: `Carga el archivo .p12 y contraseña para transmitir comprobantes al SRI.`,
      });
    }

    if (c.jobsErrorSri > 0) {
      alerts.push({
        id: `sri-err-${c.rucAccountId}`,
        rucAccountId: c.rucAccountId,
        ruc: c.ruc,
        nombreComercial: c.nombreComercial,
        tipo: 'SRI_ERROR',
        severidad: 'ALTA',
        titulo: `${c.jobsErrorSri} envío(s) SRI con error`,
        detalle: `Revisa la cola de transmisión en esta empresa para reintentar el envío.`,
      });
    }

    if (c.pendientesSri > 0) {
      alerts.push({
        id: `sri-pend-${c.rucAccountId}`,
        rucAccountId: c.rucAccountId,
        ruc: c.ruc,
        nombreComercial: c.nombreComercial,
        tipo: 'SRI_PENDIENTE',
        severidad: 'MEDIA',
        titulo: `${c.pendientesSri} comprobante(s) pendiente(s) SRI`,
        detalle: `Hay comprobantes por firmar, reenviar o confirmar autorización.`,
      });
    }
  }

  const order: Record<PortfolioAlertItem['severidad'], number> = { ALTA: 0, MEDIA: 1, INFO: 2 };
  return alerts.sort((a, b) => order[a.severidad] - order[b.severidad]);
}

export async function listPortfolioCompanyRefs(
  userId: number
): Promise<Array<{ rucAccountId: number; ruc: string; issuerConfig: IssuerConfig | null }>> {
  const rows = await db
    .select({
      rucAccountId: rucAccounts.id,
      ruc: rucAccounts.ruc,
      issuerConfig: rucAccounts.issuerConfig,
    })
    .from(rucMemberships)
    .innerJoin(rucAccounts, eq(rucMemberships.rucAccountId, rucAccounts.id))
    .where(and(eq(rucMemberships.userId, userId), eq(rucMemberships.estado, 'ACTIVO')));

  return rows.map((r) => ({
    rucAccountId: r.rucAccountId,
    ruc: r.ruc,
    issuerConfig: (r.issuerConfig || null) as IssuerConfig | null,
  }));
}

export async function updateCompanySriProfileFlags(
  rucAccountId: number,
  patch: {
    obligadoContabilidad: 'SI' | 'NO';
    agenteRetencion: string;
    contribuyenteRimpe?: '' | 'CONTRIBUYENTE RÉGIMEN RIMPE' | 'CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE';
  }
): Promise<void> {
  const [row] = await db
    .select({ issuerConfig: rucAccounts.issuerConfig })
    .from(rucAccounts)
    .where(eq(rucAccounts.id, rucAccountId))
    .limit(1);
  if (!row) return;

  const current = (row.issuerConfig || {}) as IssuerConfig;
  const nextAgente =
    patch.agenteRetencion === 'SI'
      ? current.agenteRetencion && !['NO', '0', ''].includes(current.agenteRetencion.trim().toUpperCase())
        ? current.agenteRetencion
        : 'SI'
      : current.agenteRetencion || '';

  const updated: IssuerConfig = {
    ...current,
    obligadoContabilidad: patch.obligadoContabilidad,
    agenteRetencion: nextAgente,
    contribuyenteRimpe:
      patch.contribuyenteRimpe !== undefined
        ? patch.contribuyenteRimpe
        : current.contribuyenteRimpe || '',
  };

  await db
    .update(rucAccounts)
    .set({ issuerConfig: updated, updatedAt: new Date() })
    .where(eq(rucAccounts.id, rucAccountId));
}

export async function setCompanyObligationPresented(
  userId: number,
  rucAccountId: number,
  input: { obligationKey: string; presented: boolean }
): Promise<{ ok: true; obligationKey: string; presented: boolean } | { ok: false; status: number; error: string }> {
  const cleanKey = (input.obligationKey || '').trim().toUpperCase();
  if (!/^[A-Z_]+-\d{4}-\d{2}$/.test(cleanKey)) {
    return { ok: false, status: 400, error: 'Identificador de obligación inválido.' };
  }

  const [mem] = await db
    .select({
      role: rucMemberships.role,
      issuerConfig: rucAccounts.issuerConfig,
    })
    .from(rucMemberships)
    .innerJoin(rucAccounts, eq(rucMemberships.rucAccountId, rucAccounts.id))
    .where(
      and(
        eq(rucMemberships.userId, userId),
        eq(rucMemberships.rucAccountId, rucAccountId),
        eq(rucMemberships.estado, 'ACTIVO')
      )
    )
    .limit(1);

  if (!mem) {
    return { ok: false, status: 404, error: 'Empresa no encontrada en tu cartera.' };
  }

  const current = (mem.issuerConfig || {}) as IssuerConfig;
  const nextMap: Record<string, { presentedAt: string; markedByName?: string }> = {
    ...(current.obligacionesCumplidas || {}),
  };

  if (input.presented) {
    const [u] = await db
      .select({ displayName: users.displayName, email: users.email })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    nextMap[cleanKey] = {
      presentedAt: new Date().toISOString(),
      markedByName: (u?.displayName || u?.email || '').trim() || undefined,
    };
  } else {
    delete nextMap[cleanKey];
  }

  const updated: IssuerConfig = {
    ...current,
    obligacionesCumplidas: nextMap,
  };

  await db
    .update(rucAccounts)
    .set({ issuerConfig: updated, updatedAt: new Date() })
    .where(eq(rucAccounts.id, rucAccountId));

  return { ok: true, obligationKey: cleanKey, presented: input.presented };
}


