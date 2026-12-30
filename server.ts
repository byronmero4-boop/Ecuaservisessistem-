import 'dotenv/config';
import path from 'path';
import { fileURLToPath } from 'url';
import express, { type Request, type Response } from 'express';
import { AuthenticatedRequest, requireAuth, requireRole } from './src/middleware/auth.ts';
import {
  WorkspaceSliceName,
  backfillLegacyCredentialsIfPresent,
  clearP12VaultCredential,
  enterDemoAccount,
  getWorkspaceById,
  loginIndependentAccount,
  registerIndependentAccount,
  replaceFullWorkspaceById,
  replaceWorkspaceSliceById,
  revokeSession,
  rotateSessionToken,
  saveP12VaultCredential,
  updateWorkspaceMetaById,
  verifyStoredP12Credential,
} from './src/db/repository.ts';
import {
  allocateNextSequential,
  createGuiaRemision,
  createRetencionEmitida,
  getP12PublicMetadata,
  inviteOrCreateRucMember,
  listActiveSessionsCount,
  listAuditLogs,
  listDeadLetterSriJobs,
  listGlobalAuditLogs,
  listGuiasRemision,
  listRetencionesByAccount,
  listRucMemberships,
  listSriJobs,
  listSriSecuenciales,
  recordAuditEvent,
  removeRucMember,
  retrySriJobById,
  revokeAllAccountSessions,
  updateRucMember,
} from './src/db/erpRepository.ts';
import {
  createAsientoContable,
  ensurePlanCuentasSeeded,
  getAccountingReports,
  listAsientosContables,
  listPeriodosContables,
  listPlanCuentas,
  postBorradorAsiento,
  reverseAsientoContable,
  setPeriodoEstado,
  upsertCuentaContable,
} from './src/db/accountingRepository.ts';
import {
  deleteReglaContable,
  listImportBatches,
  listReglasContables,
  previewAndCommitXmlAccountingBatch,
  upsertReglaContable,
} from './src/db/xmlAccountingService.ts';
import { validateFiscalComplianceForPeriod } from './src/db/fiscalComplianceService.ts';
import {
  applyPagoToDocumento,
  createManualCuentaDocumento,
  getCarteraAgingReport,
  listCuentasDocumentos,
  syncCarteraFromComprobantes,
} from './src/db/carteraRepository.ts';
import {
  generateRolPago,
  getLaborParamsForYear,
  getRolPagoDetalle,
  listEmpleados,
  listParametrosLaborales,
  listRolesPago,
  listRubrosNomina,
  upsertEmpleado,
  upsertParametroLaboral,
} from './src/db/nominaRepository.ts';
import {
  closeConciliacionBancaria,
  createCuentaBancaria,
  importExtractoBancario,
  listConciliacionesBancarias,
  listCuentasBancarias,
  listMovimientosBancarios,
  parseOfxStatementText,
  registerBankAdjustmentAsiento,
  runAutoConciliacionBancaria,
} from './src/db/bankingRepository.ts';
import {
  getMonthlyTicketQuotaStatus,
  getTenantEffectivePlanFromDb,
  listPlanesCatalog,
} from './src/db/saasPlansRepository.ts';
import type { PlanModuleKey } from './src/types/plans.ts';
import {
  createCompanyUnderPortfolioUser,
  getPortfolioAlerts,
  getPortfolioOverview,
  getPortfolioTeamOverview,
  isUserAuthorizedForPortfolio,
  linkExistingCompanyForAccountant,
  listPortfolioCompanyRefs,
  loginPortfolioAccount,
  provisionCompanyOwnerCredentials,
  registerPortfolioAccount,
  setCompanyObligationPresented,
  switchPortfolioWorkspace,
  unlinkCompanyFromPortfolio,
  updateCompanySriProfileFlags,
} from './src/db/multiTenantRepository.ts';
import type { RucMembershipRole, RucMembershipStatus } from './src/db/schema.ts';
import {
  isValidCedulaEcuador,
  onlyDigits,
  validateClaveAcceso49,
  validateRucEcuador,
} from './src/lib/sriValidators.ts';
import {
  lookupContribuyenteSri,
  lookupIdentificacionEcuador,
  verifyAccountantRucWithSri,
} from './src/lib/sriLookup.ts';
import {
  changeAuthenticatedUserEmail,
  requestPasswordResetByEmail,
  resetPasswordWithP12,
  resetPasswordWithToken,
} from './src/lib/passwordReset.ts';
import {
  refreshComprobanteAuthorizationFromSri,
  transmitComprobanteToSri,
} from './src/db/sriTransmitService.ts';
import { fetchAutorizacionesBatchSri } from './src/lib/sriSoapClient.ts';
import { db } from './src/db/index.ts';
import { comprobantes as comprobantesTable } from './src/db/schema.ts';
import { and, eq } from 'drizzle-orm';
import {
  exportFullPlatformBackup,
  importFullPlatformBackup,
} from './src/db/platformBackupRepository.ts';
import {
  approveActivationTicket,
  cancelSupportTicketForAccount,
  createPaymentActivationRequest,
  createSupportTicket,
  deleteUnusedUserAdmin,
  ensurePlatformTables,
  getCompanyDiagnostics,
  getPlatformAdminStatus,
  getPlatformOverview,
  getTicketPaymentProof,
  issuePlatformAdminToken,
  listPaymentBankAccounts,
  listSupportTicketsForAccount,
  listSupportTicketsForAdmin,
  resetCompanyOwnerPasswordAdmin,
  retryFailedSriJobsAdmin,
  revokeCompanySessionsAdmin,
  revokePlatformAdminToken,
  savePaymentBankAccounts,
  setupPlatformAdmin,
  updateCompanyPlanAndModules,
  updateSupportTicketStatus,
  updateUserPlanAdmin,
  verifyPlatformAdminLogin,
  verifyPlatformAdminToken,
} from './src/db/platformAdminRepository.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_SLICES = new Set<WorkspaceSliceName>([
  'clients',
  'products',
  'comprobantes',
  'recibidos',
  'comercialDocs',
  'movimientos',
]);

const ALLOWED_MEMBER_ROLES = new Set<Exclude<RucMembershipRole, 'OWNER'>>([
  'ADMIN',
  'ACCOUNTANT',
  'OPERATOR',
]);

const ALLOWED_DOC_TYPES = new Set(['01', '03', '04', '05', '06', '07']);

function isValidRucFormat(value: string): boolean {
  return /^\d{13}$/.test(value);
}

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  return req.ip || 'unknown';
}

function getSessionMeta(req: Request) {
  return {
    ipAddress: getClientIp(req),
    userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
  };
}

function isPgUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { code?: string; cause?: { code?: string } };
  return err.code === '23505' || err.cause?.code === '23505';
}

// Per-(IP + RUC) in-memory rate limit (25 attempts per 15 minutes)
const AUTH_WINDOW_MS = 15 * 60 * 1000;
const AUTH_MAX_ATTEMPTS = 25;
const authAttempts = new Map<string, { count: number; resetAt: number }>();

function checkAuthRateLimit(req: Request, bucketSuffix = ''): boolean {
  const key = `${getClientIp(req)}|${bucketSuffix}`;
  const now = Date.now();
  const entry = authAttempts.get(key);
  if (!entry || now > entry.resetAt) {
    authAttempts.set(key, { count: 1, resetAt: now + AUTH_WINDOW_MS });
    return true;
  }
  if (entry.count >= AUTH_MAX_ATTEMPTS) return false;
  entry.count += 1;
  return true;
}

function verifyWorkspaceAccess(req: AuthenticatedRequest, res: Response): boolean {
  const ruc = onlyDigits(req.params.ruc || '');
  if (!isValidRucFormat(ruc) || req.authSession!.ruc !== ruc) {
    res.status(403).json({ error: 'No tienes permiso para acceder a esta empresa.' });
    return false;
  }
  return true;
}

interface PlatformAdminRequest extends Request {
  platformAdmin?: { email: string; expiresAt: number };
}

function extractBearerToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    const token = auth.slice('Bearer '.length).trim();
    return token || null;
  }
  return null;
}

function requirePlatformAdmin(req: PlatformAdminRequest, res: Response, next: () => void): void {
  const token = extractBearerToken(req);
  const verified = verifyPlatformAdminToken(token);
  if (!verified) {
    res.status(401).json({ error: 'Sesión de administrador requerida o expirada.' });
    return;
  }
  req.platformAdmin = verified;
  next();
}

async function startServer() {
  const app = express();
  const defaultJsonParser = express.json({ limit: '12mb' });
  app.use((req, res, next) => {
    if (req.path === '/api/platform-admin/backup/import') {
      next();
      return;
    }
    defaultJsonParser(req, res, next);
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // Rate-limited authenticated lookup against local catalog/history + live SRI catastro REST
  const LOOKUP_WINDOW_MS = 60 * 1000;
  const LOOKUP_MAX_PER_MIN = 30;
  const lookupAttempts = new Map<string, { count: number; resetAt: number }>();

  app.get(
    '/api/lookup/identificacion',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const ip = getClientIp(req);
      const now = Date.now();
      const rateKey = `${ip}|${req.authSession!.userId}`;
      const entry = lookupAttempts.get(rateKey);
      if (!entry || now > entry.resetAt) {
        lookupAttempts.set(rateKey, { count: 1, resetAt: now + LOOKUP_WINDOW_MS });
      } else if (entry.count >= LOOKUP_MAX_PER_MIN) {
        res.status(429).json({ error: 'Demasiadas consultas seguidas. Espera unos segundos.' });
        return;
      } else {
        entry.count += 1;
      }

      const rawId = String(req.query.id || '').trim();
      const forceSri = req.query.refresh === '1';
      if (!rawId || rawId.length > 20) {
        res.status(400).json({ error: 'Número de identificación inválido.' });
        return;
      }

      try {
        const result = await lookupIdentificacionEcuador({
          rucAccountId: req.authSession!.rucAccountId,
          rawId,
          forceSri,
        });
        res.json(result);
      } catch {
        res.status(500).json({ error: 'No se pudo consultar la identificación.' });
      }
    }
  );

  // Server-side SRI identifier validation utility
  app.post('/api/validate/sri', (req: Request, res: Response) => {
    const body = req.body || {};
    const tipo = String(body.tipo || 'RUC').toUpperCase();
    const valor = String(body.valor || '').trim();
    if (tipo === 'CEDULA') {
      const valid = isValidCedulaEcuador(valor);
      res.json({ valid, reason: valid ? undefined : 'Cédula ecuatoriana inválida (módulo 10).' });
      return;
    }
    if (tipo === 'CLAVE_ACCESO') {
      res.json(validateClaveAcceso49(valor));
      return;
    }
    res.json(validateRucEcuador(valor));
  });

  // Register a new independent RUC account (creates OWNER membership & audit log)
  app.post('/api/auth/register', async (req: Request, res: Response) => {
    const body = req.body || {};
    const cleanRuc = onlyDigits(body.ruc || '');
    if (!checkAuthRateLimit(req, `reg:${cleanRuc}`)) {
      res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });
      return;
    }
    try {
      const razonSocial = String(body.razonSocial || '').trim();
      const password = String(body.password || '');

      const rucCheck = validateRucEcuador(cleanRuc);
      if (!rucCheck.formatValid) {
        res.status(400).json({ error: 'El RUC debe tener exactamente 13 dígitos numéricos.' });
        return;
      }
      if (razonSocial.length < 3) {
        res.status(400).json({ error: 'Ingresa la razón social del contribuyente.' });
        return;
      }
      if (password.length < 6) {
        res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres.' });
        return;
      }
      if (!body.issuerConfig || typeof body.issuerConfig !== 'object') {
        res.status(400).json({ error: 'Falta la configuración inicial del emisor.' });
        return;
      }

      const rawActividad = body.issuerConfig?.tipoActividad;
      const safeActividad: 'BIENES' | 'SERVICIOS' | 'MIXTO' =
        rawActividad === 'BIENES' || rawActividad === 'SERVICIOS' || rawActividad === 'MIXTO'
          ? rawActividad
          : 'MIXTO';
      const safeLlevaInventario =
        typeof body.issuerConfig?.llevaInventario === 'boolean'
          ? body.issuerConfig.llevaInventario
          : safeActividad !== 'SERVICIOS';

      const meta = getSessionMeta(req);
      const result = await registerIndependentAccount({
        ruc: cleanRuc,
        razonSocial,
        nombreComercial: typeof body.nombreComercial === 'string' ? body.nombreComercial : undefined,
        email: typeof body.email === 'string' ? body.email : undefined,
        password,
        certificate: body.certificate,
        p12Base64: typeof body.p12Base64 === 'string' ? body.p12Base64 : undefined,
        p12Password: typeof body.p12Password === 'string' ? body.p12Password : undefined,
        p12FileName: typeof body.p12FileName === 'string' ? body.p12FileName : undefined,
        issuerConfig: {
          ...body.issuerConfig,
          tipoActividad: safeActividad,
          llevaInventario: safeLlevaInventario,
        },
        ivaAdjustments:
          body.ivaAdjustments && typeof body.ivaAdjustments === 'object'
            ? body.ivaAdjustments
            : undefined,
        clients: Array.isArray(body.clients) ? body.clients : undefined,
        products: Array.isArray(body.products) ? body.products : undefined,
        comprobantes: Array.isArray(body.comprobantes) ? body.comprobantes : undefined,
        recibidos: Array.isArray(body.recibidos) ? body.recibidos : undefined,
        comercialDocs: Array.isArray(body.comercialDocs) ? body.comercialDocs : undefined,
        movimientos: Array.isArray(body.movimientos) ? body.movimientos : undefined,
        sessionMeta: meta,
      });

      await recordAuditEvent({
        actorUserId: result.userId,
        rucAccountId: result.rucAccountId,
        tabla: 'ruc_accounts',
        registroId: result.rucAccountId,
        accion: 'INSERT',
        despues: { ruc: cleanRuc, razonSocial, rucModValid: rucCheck.valid },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      res.status(201).json({ token: result.token, workspace: result.workspace });
    } catch (error) {
      if (error instanceof Error && error.message === 'DUPLICATE_RUC') {
        // Generic anti-enumeration conflict message
        res.status(409).json({ error: 'No se pudo completar el registro con los datos enviados.' });
        return;
      }
      if (error instanceof Error && error.message.startsWith('INVALID_P12:')) {
        res.status(400).json({ error: error.message.slice('INVALID_P12:'.length) });
        return;
      }
      res.status(500).json({ error: 'No se pudo registrar la empresa.' });
    }
  });

  // Login with RUC + password (or RUC + email + password for accountants/collaborators)
  app.post('/api/auth/login', async (req: Request, res: Response) => {
    const body = req.body || {};
    const cleanRuc = onlyDigits(body.ruc || '');
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!checkAuthRateLimit(req, `login:${cleanRuc}`)) {
      res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });
      return;
    }
    try {
      const password = String(body.password || '');
      if (!isValidRucFormat(cleanRuc) || !password) {
        res.status(401).json({ error: 'Credenciales inválidas.' });
        return;
      }

      const meta = getSessionMeta(req);
      const result = await loginIndependentAccount(cleanRuc, password, email || undefined, meta);
      if (!result) {
        res.status(401).json({ error: 'Credenciales inválidas.' });
        return;
      }

      await recordAuditEvent({
        actorUserId: result.userId,
        rucAccountId: result.rucAccountId,
        tabla: 'sessions',
        registroId: result.userId,
        accion: 'LOGIN',
        despues: { role: result.role, viaEmail: Boolean(email) },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      res.json({ token: result.token, workspace: result.workspace });
    } catch (error) {
      const errObj = error as { code?: string; message?: string; cause?: { code?: string; message?: string } };
      console.error('POST /api/auth/login error:', {
        code: errObj?.cause?.code || errObj?.code,
        message: errObj?.cause?.message || errObj?.message,
      });
      res.status(500).json({ error: 'No se pudo iniciar sesión.' });
    }
  });

  // Multi-company / multi-accountant login by Email + Password (no RUC required)
  app.post('/api/auth/portfolio-login', async (req: Request, res: Response) => {
    const body = req.body || {};
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = String(body.password || '');
    if (!checkAuthRateLimit(req, `portfolio:${email}`)) {
      res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });
      return;
    }
    if (!email || !email.includes('@') || !password) {
      res.status(401).json({ error: 'Correo o contraseña inválidos.' });
      return;
    }
    try {
      const meta = getSessionMeta(req);
      const result = await loginPortfolioAccount(email, password, meta);
      if (!result) {
        res.status(401).json({ error: 'Correo o contraseña inválidos.' });
        return;
      }
      if (result.denied) {
        res.status(403).json({
          error:
            'Esta cuenta pertenece a un contribuyente individual. El Portal Multiempresa es exclusivo para cuentas de Contador; ingresa con tu RUC y contraseña en el acceso principal.',
        });
        return;
      }
      if (result.primaryRucAccountId > 0) {
        await recordAuditEvent({
          actorUserId: result.userId,
          rucAccountId: result.primaryRucAccountId,
          tabla: 'sessions',
          registroId: result.userId,
          accion: 'LOGIN',
          despues: { mode: 'PORTFOLIO_MULTI_COMPANY', companiesCount: result.portfolio.companies.length },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        });
      }
      res.json({
        token: result.token,
        portfolio: result.portfolio,
        workspace: result.workspace,
      });
    } catch (error) {
      const errObj = error as { code?: string; message?: string; cause?: { code?: string; message?: string } };
      console.error('POST /api/auth/portfolio-login error:', {
        code: errObj?.cause?.code || errObj?.code,
        message: errObj?.cause?.message || errObj?.message,
      });
      res.status(500).json({ error: 'No se pudo abrir el portal multiempresa.' });
    }
  });

  // Verify accountant/firm RUC live against SRI (must be ACTIVO with accounting/audit/tax activity)
  const portVerifyAttempts = new Map<string, { count: number; resetAt: number }>();
  app.post('/api/auth/portfolio-verify-ruc', async (req: Request, res: Response) => {
    const ip = getClientIp(req);
    const now = Date.now();
    const entry = portVerifyAttempts.get(ip);
    if (!entry || entry.resetAt <= now) {
      portVerifyAttempts.set(ip, { count: 1, resetAt: now + 10 * 60 * 1000 });
    } else if (entry.count >= 20) {
      res.status(429).json({
        ok: false,
        found: false,
        reachable: true,
        validFormat: true,
        ruc: '',
        razonSocial: '',
        estadoContribuyente: '',
        tipoContribuyente: '',
        regimen: '',
        actividadEconomicaPrincipal: '',
        esActividadContable: false,
        mensaje: 'Demasiadas consultas al SRI. Espera unos minutos e intenta de nuevo.',
      });
      return;
    } else {
      entry.count += 1;
    }

    const ruc = typeof req.body?.ruc === 'string' ? req.body.ruc.replace(/\D/g, '') : '';
    const force = Boolean(req.body?.force);
    try {
      const result = await verifyAccountantRucWithSri(ruc, force);
      res.json(result);
    } catch {
      res.status(503).json({
        ok: false,
        found: false,
        reachable: false,
        validFormat: /^\d{13}$/.test(ruc),
        ruc,
        razonSocial: '',
        estadoContribuyente: '',
        tipoContribuyente: '',
        regimen: '',
        actividadEconomicaPrincipal: '',
        esActividadContable: false,
        mensaje: 'No se pudo consultar el catastro del SRI en este momento.',
      });
    }
  });

  // Register an independent accountant / holding account with their formal 13-digit RUC verified in SRI
  app.post('/api/auth/portfolio-register', async (req: Request, res: Response) => {
    const body = req.body || {};
    const ruc = typeof body.ruc === 'string' ? body.ruc.replace(/\D/g, '') : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const rawDisplayName = typeof body.displayName === 'string' ? body.displayName.trim() : '';
    const password = String(body.password || '');

    if (!checkAuthRateLimit(req, `portfolio-reg:${email}`)) {
      res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });
      return;
    }

    try {
      const sriCheck = await verifyAccountantRucWithSri(ruc);
      if (!sriCheck.reachable) {
        res.status(503).json({ error: sriCheck.mensaje });
        return;
      }
      if (!sriCheck.ok) {
        res.status(422).json({ error: sriCheck.mensaje });
        return;
      }

      const displayName = rawDisplayName.length >= 2 ? rawDisplayName : sriCheck.razonSocial;
      const created = await registerPortfolioAccount({
        ruc,
        displayName,
        email,
        password,
        meta: getSessionMeta(req),
      });
      if (!created.ok) {
        res.status(created.status).json({ error: created.error });
        return;
      }
      res.status(created.upgradedExisting ? 200 : 201).json({
        token: created.token,
        portfolio: created.portfolio,
        workspace: created.workspace ?? null,
        upgradedExisting: Boolean(created.upgradedExisting),
      });
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        res.status(409).json({
          error: 'Ya existe una cuenta registrada con ese correo. Inicia sesión en su lugar.',
        });
        return;
      }
      const errObj = error as {
        code?: string;
        pgCode?: string;
        pgStep?: string;
        pgConstraint?: string;
        pgColumn?: string;
        constraint?: string;
        message?: string;
        cause?: { code?: string; constraint?: string; message?: string };
      };
      const pgCode = errObj?.pgCode || errObj?.cause?.code || errObj?.code || 'ERR';
      const pgStep = errObj?.pgStep || 'REGISTER';
      const pgConstraint = errObj?.pgConstraint || errObj?.cause?.constraint || errObj?.constraint;
      console.error('POST /api/auth/portfolio-register error:', {
        step: pgStep,
        code: pgCode,
        constraint: pgConstraint,
        column: errObj?.pgColumn,
        message: errObj?.cause?.message || errObj?.message,
      });
      if (pgCode === '23514' || pgCode === '22P02') {
        res.status(400).json({
          error: 'Verifica que el RUC tenga exactamente 13 dígitos numéricos y que tus datos estén completos.',
        });
        return;
      }
      const safeRef = `${String(pgStep).replace(/[^A-Z_]/g, '')}-${String(pgCode).replace(/[^A-Z0-9_]/g, '')}`;
      res.status(500).json({
        error: `No se pudo registrar la cuenta de contador (${safeRef}).`,
      });
    }
  });

  // --- Password Recovery (Email link via Resend + Instant .p12 signature verification) ---

  app.post('/api/auth/forgot-password', async (req: Request, res: Response) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!checkAuthRateLimit(req, `forgot:${email}`)) {
      res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });
      return;
    }
    try {
      const result = await requestPasswordResetByEmail({ email });
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    } catch {
      res.status(500).json({ error: 'No se pudo procesar la solicitud de recuperación.' });
    }
  });

  app.post('/api/auth/reset-password/token', async (req: Request, res: Response) => {
    if (!checkAuthRateLimit(req, 'reset-token')) {
      res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });
      return;
    }
    try {
      const result = await resetPasswordWithToken({
        token: typeof req.body?.token === 'string' ? req.body.token : '',
        newPassword: String(req.body?.newPassword || ''),
        meta: getSessionMeta(req),
      });
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    } catch {
      res.status(500).json({ error: 'No se pudo actualizar la contraseña.' });
    }
  });

  app.post('/api/auth/reset-password/p12', async (req: Request, res: Response) => {
    const body = req.body || {};
    const ruc = typeof body.ruc === 'string' ? body.ruc.replace(/\D/g, '') : '';
    if (!checkAuthRateLimit(req, `reset-p12:${ruc}`)) {
      res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });
      return;
    }
    try {
      const rawScope = body.targetScope;
      const targetScope: 'all' | 'single' | 'portfolio' =
        rawScope === 'single' || rawScope === 'portfolio' ? rawScope : 'all';
      const result = await resetPasswordWithP12({
        ruc,
        p12Base64: typeof body.p12Base64 === 'string' ? body.p12Base64 : '',
        p12Password: String(body.p12Password || ''),
        fileName: typeof body.fileName === 'string' ? body.fileName : 'firma.p12',
        newPassword: typeof body.newPassword === 'string' ? body.newPassword : '',
        newEmail: typeof body.newEmail === 'string' ? body.newEmail : undefined,
        targetScope,
        meta: getSessionMeta(req),
      });
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    } catch {
      res.status(500).json({ error: 'No se pudo actualizar los datos con la firma electrónica.' });
    }
  });

  // Authenticated account login email update (requires current password)
  app.put('/api/auth/email', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const s = req.authSession!;
    if (!checkAuthRateLimit(req, `email-chg:${s.userId}`)) {
      res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });
      return;
    }
    try {
      const body = req.body || {};
      const result = await changeAuthenticatedUserEmail({
        userId: s.userId,
        currentPassword: String(body.currentPassword || ''),
        newEmail: typeof body.newEmail === 'string' ? body.newEmail : '',
        meta: getSessionMeta(req),
      });
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    } catch {
      res.status(500).json({ error: 'No se pudo actualizar el correo electrónico.' });
    }
  });

  // --- Multi-Company / Multi-Accountant Portfolio API ---
  const requirePlanModule =
    (moduleKey: PlanModuleKey, labelEs: string, requiredPlans: string[]) =>
    async (req: AuthenticatedRequest, res: Response, next: () => void) => {
      try {
        const rucAccountId = req.authSession?.rucAccountId;
        if (!rucAccountId) {
          res.status(401).json({ error: 'Sesión no válida.' });
          return;
        }
        const plan = await getTenantEffectivePlanFromDb(rucAccountId);
        if (!plan) {
          res.status(404).json({ error: 'Empresa no encontrada.' });
          return;
        }
        if (!plan.isDemo && plan.estadoPago === 'SUSPENDIDO') {
          res.status(403).json({
            error: 'La suscripción de esta empresa está suspendida.',
            code: 'PLAN_SUSPENDED',
            module: moduleKey,
            currentPlanId: plan.planId,
          });
          return;
        }
        if (!plan.modules[moduleKey]) {
          res.status(403).json({
            error: `El módulo ${labelEs} no está incluido en tu plan actual (${plan.planId}). Actualiza a ${requiredPlans.join(' o ')}.`,
            code: 'PLAN_MODULE_REQUIRED',
            module: moduleKey,
            currentPlanId: plan.planId,
            requiredPlans,
          });
          return;
        }
        next();
      } catch (err) {
        console.error(`requirePlanModule(${moduleKey}) error:`, err);
        res.status(500).json({ error: 'No se pudo verificar los permisos del plan.' });
      }
    };

  const requirePortfolioAccess = async (
    req: AuthenticatedRequest,
    res: Response,
    next: () => void
  ) => {
    try {
      const uid = req.authSession?.userId;
      if (!uid) {
        res.status(401).json({ error: 'Sesión no válida.' });
        return;
      }
      const authorized = await isUserAuthorizedForPortfolio(uid);
      const rucAccountId = req.authSession?.rucAccountId;
      const tenantPlan = rucAccountId ? await getTenantEffectivePlanFromDb(rucAccountId) : null;
      const tenantHasPortal = Boolean(tenantPlan?.modules.portalMultiempresa);
      if (!authorized && !tenantHasPortal) {
        res.status(403).json({
          error:
            'Acceso restringido. El Portal de Cuentas / Multiempresa requiere el Plan Contador.',
          code: 'PLAN_MODULE_REQUIRED',
          module: 'portalMultiempresa',
          currentPlanId: tenantPlan?.planId || 'FACTURACION',
          requiredPlans: ['CONTADOR'],
        });
        return;
      }
      next();
    } catch {
      res.status(500).json({ error: 'No se pudo verificar el permiso de acceso al portal.' });
    }
  };

  app.get('/api/portfolio/companies', requireAuth, requirePortfolioAccess, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const overview = await getPortfolioOverview(req.authSession!.userId);
      res.json(overview);
    } catch (error) {
      console.error('GET /api/portfolio/companies error:', error instanceof Error ? error.message : error);
      res.status(500).json({ error: 'No se pudo cargar la cartera de empresas.' });
    }
  });

  app.get('/api/portfolio/alerts', requireAuth, requirePortfolioAccess, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const alerts = await getPortfolioAlerts(req.authSession!.userId);
      res.json({ alerts });
    } catch {
      res.status(500).json({ error: 'No se pudieron cargar las alertas consolidado SRI.' });
    }
  });

  app.get('/api/portfolio/team', requireAuth, requirePortfolioAccess, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const team = await getPortfolioTeamOverview(req.authSession!.userId);
      res.json({ team });
    } catch {
      res.status(500).json({ error: 'No se pudo cargar el equipo multicontador.' });
    }
  });

  app.post('/api/portfolio/switch', requireAuth, requirePortfolioAccess, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const s = req.authSession!;
      const body = req.body || {};
      const rucAccountId =
        typeof body.rucAccountId === 'number' ? body.rucAccountId : undefined;
      const ruc = typeof body.ruc === 'string' ? onlyDigits(body.ruc) : undefined;
      if (rucAccountId === undefined && !isValidRucFormat(ruc || '')) {
        res.status(400).json({ error: 'Indica la empresa a la que deseas cambiar.' });
        return;
      }

      const meta = getSessionMeta(req);
      const result = await switchPortfolioWorkspace(
        s.tokenHash,
        s.userId,
        { rucAccountId, ruc },
        meta,
        { isPortfolioOnly: Boolean(s.isPortfolioOnly) }
      );
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }

      await recordAuditEvent({
        actorUserId: s.userId,
        rucAccountId: result.rucAccountId,
        tabla: 'sessions',
        registroId: s.userId,
        accion: 'LOGIN',
        despues: { switchedFromRuc: s.ruc, switchedToRuc: result.ruc, role: result.role },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      res.json({ token: result.token, workspace: result.workspace });
    } catch {
      res.status(500).json({ error: 'No se pudo cambiar de empresa.' });
    }
  });

  app.post('/api/portfolio/companies', requireAuth, requirePortfolioAccess, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const s = req.authSession!;
      const body = req.body || {};
      const cleanRuc = onlyDigits(body.ruc || '');
      const razonSocial = String(body.razonSocial || '').trim();

      if (!isValidRucFormat(cleanRuc)) {
        res.status(400).json({ error: 'El RUC debe tener exactamente 13 dígitos numéricos.' });
        return;
      }
      if (razonSocial.length < 3) {
        res.status(400).json({ error: 'Ingresa la razón social de la empresa.' });
        return;
      }

      const rawAct = body.issuerConfig?.tipoActividad;
      const safeActividad: 'BIENES' | 'SERVICIOS' | 'MIXTO' =
        rawAct === 'BIENES' || rawAct === 'SERVICIOS' || rawAct === 'MIXTO' ? rawAct : 'MIXTO';
      const safeLlevaInventario =
        typeof body.issuerConfig?.llevaInventario === 'boolean'
          ? body.issuerConfig.llevaInventario
          : safeActividad !== 'SERVICIOS';
      const safeAmbiente: '1' | '2' = body.issuerConfig?.ambiente === '2' ? '2' : '1';
      const cleanEstab = onlyDigits(body.issuerConfig?.establecimiento || '001').padStart(3, '0').slice(0, 3);
      const cleanPto = onlyDigits(body.issuerConfig?.puntoEmision || '001').padStart(3, '0').slice(0, 3);

      // Auto-enrich tax-profile flags from SRI catastro when omitted by client
      let resolvedObligado: 'SI' | 'NO' =
        body.issuerConfig?.obligadoContabilidad === 'SI' ? 'SI' : 'NO';
      let resolvedAgente = String(body.issuerConfig?.agenteRetencion || '').trim();
      let resolvedRimpe:
        | ''
        | 'CONTRIBUYENTE RÉGIMEN RIMPE'
        | 'CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE' =
        body.issuerConfig?.contribuyenteRimpe === 'CONTRIBUYENTE RÉGIMEN RIMPE' ||
        body.issuerConfig?.contribuyenteRimpe === 'CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE'
          ? body.issuerConfig.contribuyenteRimpe
          : '';
      const hasExplicitTaxFlags =
        body.issuerConfig?.obligadoContabilidad === 'SI' ||
        body.issuerConfig?.obligadoContabilidad === 'NO' ||
        Boolean(resolvedAgente) ||
        Boolean(resolvedRimpe);
      if (!hasExplicitTaxFlags) {
        try {
          const sriProfile = await lookupContribuyenteSri(cleanRuc);
          if (sriProfile) {
            resolvedObligado = sriProfile.obligadoContabilidad === 'SI' ? 'SI' : 'NO';
            if (sriProfile.agenteRetencion === 'SI') resolvedAgente = 'SI';
            const reg = (sriProfile.regimen || '').toUpperCase();
            if (reg.includes('NEGOCIO POPULAR')) {
              resolvedRimpe = 'CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE';
            } else if (reg.includes('RIMPE')) {
              resolvedRimpe = 'CONTRIBUYENTE RÉGIMEN RIMPE';
            }
          }
        } catch {
          // Non-blocking fallback when SRI is temporarily unreachable
        }
      }

      const safePlanTier: 'FACTURACION' | 'NEGOCIO' | 'CORPORATIVO' =
        body.planId === 'FACTURACION' || body.planId === 'CORPORATIVO' ? body.planId : 'NEGOCIO';

      const created = await createCompanyUnderPortfolioUser(s.userId, {
        ruc: cleanRuc,
        razonSocial,
        nombreComercial:
          typeof body.nombreComercial === 'string' ? body.nombreComercial : undefined,
        email: typeof body.email === 'string' ? body.email : s.email,
        ownerPassword: typeof body.ownerPassword === 'string' ? body.ownerPassword : undefined,
        isOwnCompany: Boolean(body.isOwnCompany),
        planId: safePlanTier,
        issuerConfig: {
          ...(body.issuerConfig && typeof body.issuerConfig === 'object' ? body.issuerConfig : {}),
          ruc: cleanRuc,
          razonSocial: razonSocial.toUpperCase(),
          nombreComercial:
            typeof body.nombreComercial === 'string' ? body.nombreComercial : '',
          dirMatriz: String(
            body.issuerConfig?.dirMatriz || body.issuerConfig?.direccionMatriz || 'ECUADOR'
          ).trim(),
          dirEstablecimiento: String(
            body.issuerConfig?.dirEstablecimiento ||
              body.issuerConfig?.direccionEstablecimiento ||
              body.issuerConfig?.dirMatriz ||
              body.issuerConfig?.direccionMatriz ||
              'ECUADOR'
          ).trim(),
          establecimiento: cleanEstab,
          puntoEmision: cleanPto,
          secuencialFactura: 1,
          secuencialNotaCredito: 1,
          ambiente: safeAmbiente,
          obligadoContabilidad: resolvedObligado,
          contribuyenteEspecial: String(body.issuerConfig?.contribuyenteEspecial || '').trim(),
          agenteRetencion: resolvedAgente,
          contribuyenteRimpe: resolvedRimpe,
          email: typeof body.email === 'string' ? body.email : s.email,
          telefono: String(body.issuerConfig?.telefono || '').trim(),
          sitioWeb: String(body.issuerConfig?.sitioWeb || '').trim(),
          provincia: String(body.issuerConfig?.provincia || '').trim(),
          ciudad: String(body.issuerConfig?.ciudad || '').trim(),
          plaza: String(body.issuerConfig?.plaza || '').trim(),
          logoDataUrl: '',
          camposAdicionalesBase: [],
          tipoActividad: safeActividad,
          llevaInventario: safeLlevaInventario,
        },
        p12Base64: typeof body.p12Base64 === 'string' ? body.p12Base64 : undefined,
        p12Password: typeof body.p12Password === 'string' ? body.p12Password : undefined,
        p12FileName: typeof body.p12FileName === 'string' ? body.p12FileName : undefined,
      });

      if (!created.ok) {
        res.status(created.status).json({ error: created.error });
        return;
      }

      await recordAuditEvent({
        actorUserId: s.userId,
        rucAccountId: created.rucAccountId,
        tabla: 'ruc_accounts',
        registroId: created.rucAccountId,
        accion: 'INSERT',
        despues: { ruc: created.ruc, razonSocial, via: 'PORTFOLIO_MULTI_COMPANY' },
        ...getSessionMeta(req),
      });

      const overview = await getPortfolioOverview(s.userId);
      res.status(201).json({ created, portfolio: overview });
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        res.status(409).json({ error: 'Ya existe una empresa registrada con ese RUC.' });
        return;
      }
      res.status(500).json({ error: 'No se pudo crear la empresa en tu cartera.' });
    }
  });

  app.post(
    '/api/portfolio/companies/sync-sri',
    requireAuth,
    requirePortfolioAccess,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const s = req.authSession!;
        const refs = await listPortfolioCompanyRefs(s.userId);
        let updated = 0;

        for (const ref of refs.slice(0, 25)) {
          const cleanRuc = onlyDigits(ref.ruc || '');
          if (cleanRuc.length !== 13) continue;
          try {
            const profile = await lookupContribuyenteSri(cleanRuc, true);
            if (!profile) continue;
            const reg = (profile.regimen || '').toUpperCase();
            let rimpe:
              | ''
              | 'CONTRIBUYENTE RÉGIMEN RIMPE'
              | 'CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE' = '';
            if (reg.includes('NEGOCIO POPULAR')) {
              rimpe = 'CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE';
            } else if (reg.includes('RIMPE')) {
              rimpe = 'CONTRIBUYENTE RÉGIMEN RIMPE';
            }
            await updateCompanySriProfileFlags(ref.rucAccountId, {
              obligadoContabilidad: profile.obligadoContabilidad === 'SI' ? 'SI' : 'NO',
              agenteRetencion: profile.agenteRetencion === 'SI' ? 'SI' : '',
              contribuyenteRimpe: rimpe,
            });
            updated += 1;
          } catch {
            // Skip individual transient SRI errors so other companies still sync
          }
        }

        const portfolio = await getPortfolioOverview(s.userId);
        res.json({ updated, total: refs.length, portfolio });
      } catch (error) {
        console.error(
          'POST /api/portfolio/companies/sync-sri error:',
          error instanceof Error ? error.message : error
        );
        res.status(500).json({
          error: 'No se pudo sincronizar el perfil tributario con el SRI.',
        });
      }
    }
  );

  app.post(
    '/api/portfolio/companies/:rucAccountId/owner-credentials',
    requireAuth,
    requirePortfolioAccess,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const s = req.authSession!;
        const rucAccountId = Number(req.params.rucAccountId);
        if (!Number.isInteger(rucAccountId) || rucAccountId <= 0) {
          res.status(400).json({ error: 'Identificador de empresa inválido.' });
          return;
        }
        const email = String(req.body?.email || '').trim();
        const password = String(req.body?.password || '');

        const result = await provisionCompanyOwnerCredentials(s.userId, rucAccountId, {
          email,
          password,
        });
        if (!result.ok) {
          res.status(result.status).json({ error: result.error });
          return;
        }

        await recordAuditEvent({
          actorUserId: s.userId,
          rucAccountId,
          tabla: 'ruc_accounts',
          registroId: rucAccountId,
          accion: 'UPDATE',
          despues: {
            ruc: result.ruc,
            ownerEmail: result.email,
            transferredToTaxpayer: result.transferred,
            via: 'OWNER_CREDENTIALS_PROVISION',
          },
          ...getSessionMeta(req),
        });

        const portfolio = await getPortfolioOverview(s.userId);
        res.json({ result, portfolio });
      } catch (error) {
        const e = error as {
          code?: string;
          step?: string;
          message?: string;
          cause?: { code?: string; message?: string };
        };
        const pgCode = e?.cause?.code || e?.code || '';
        const step = e?.step || 'HANDLER';
        const detail = e?.cause?.message || e?.message || String(error);
        console.error(
          'POST /api/portfolio/companies/:id/owner-credentials error:',
          step,
          pgCode,
          detail
        );
        if (pgCode === '23505') {
          res.status(409).json({
            error:
              'Ya existe una cuenta de usuario asociada a ese correo o RUC. Verifica e intenta nuevamente.',
          });
          return;
        }
        const refTag = [step, pgCode].filter(Boolean).join(' · ');
        res.status(500).json({
          error: `No se pudieron asignar las credenciales del contribuyente.${refTag ? ` (ref: ${refTag})` : ''}`,
        });
      }
    }
  );

  app.post(
    '/api/portfolio/companies/:rucAccountId/obligations/confirm',
    requireAuth,
    requirePortfolioAccess,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const s = req.authSession!;
        const rucAccountId = Number(req.params.rucAccountId);
        if (!Number.isInteger(rucAccountId) || rucAccountId <= 0) {
          res.status(400).json({ error: 'Identificador de empresa inválido.' });
          return;
        }
        const obligationKey = String(req.body?.obligationKey || '').trim();
        const presented = Boolean(req.body?.presented);

        const result = await setCompanyObligationPresented(s.userId, rucAccountId, {
          obligationKey,
          presented,
        });
        if (!result.ok) {
          res.status(result.status).json({ error: result.error });
          return;
        }

        await recordAuditEvent({
          actorUserId: s.userId,
          rucAccountId,
          tabla: 'ruc_accounts',
          registroId: rucAccountId,
          accion: 'UPDATE',
          despues: {
            obligationKey: result.obligationKey,
            presented: result.presented,
            via: 'SRI_OBLIGATION_CONFIRM',
          },
          ...getSessionMeta(req),
        });

        const portfolio = await getPortfolioOverview(s.userId);
        res.json({ result, portfolio });
      } catch (error) {
        console.error(
          'POST /api/portfolio/companies/:id/obligations/confirm error:',
          error instanceof Error ? error.message : error
        );
        res.status(500).json({
          error: 'No se pudo actualizar el estado de la obligación.',
        });
      }
    }
  );

  app.post('/api/portfolio/link', requireAuth, requirePortfolioAccess, async (req: AuthenticatedRequest, res: Response) => {
    const s = req.authSession!;
    const body = req.body || {};
    const cleanRuc = onlyDigits(body.ruc || '');
    const ownerPassword = String(body.ownerPassword || '');

    if (!checkAuthRateLimit(req, `link:${s.userId}:${cleanRuc}`)) {
      res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });
      return;
    }
    if (!isValidRucFormat(cleanRuc) || !ownerPassword) {
      res.status(400).json({ error: 'Ingresa el RUC (13 dígitos) y la contraseña del propietario.' });
      return;
    }

    try {
      const linked = await linkExistingCompanyForAccountant(s.userId, cleanRuc, ownerPassword);
      if (!linked.ok) {
        res.status(linked.status).json({ error: linked.error });
        return;
      }

      await recordAuditEvent({
        actorUserId: s.userId,
        rucAccountId: linked.rucAccountId,
        tabla: 'ruc_memberships',
        registroId: s.userId,
        accion: 'INSERT',
        despues: { ruc: linked.ruc, role: linked.role, via: 'PORTFOLIO_LINK' },
        ...getSessionMeta(req),
      });

      const overview = await getPortfolioOverview(s.userId);
      res.json({ linked, portfolio: overview });
    } catch {
      res.status(500).json({ error: 'No se pudo vincular la empresa.' });
    }
  });

  app.delete(
    '/api/portfolio/companies/:rucAccountId',
    requireAuth,
    requirePortfolioAccess,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const s = req.authSession!;
        const targetId = Number(req.params.rucAccountId);
        if (!Number.isInteger(targetId) || targetId <= 0) {
          res.status(400).json({ error: 'ID de empresa inválido.' });
          return;
        }
        const result = await unlinkCompanyFromPortfolio(s.userId, targetId);
        if (!result.ok) {
          res.status(result.status).json({ error: result.error });
          return;
        }
        await recordAuditEvent({
          actorUserId: s.userId,
          rucAccountId: targetId,
          tabla: 'ruc_memberships',
          registroId: s.userId,
          accion: 'DELETE',
          despues: { unlinkedSelf: true },
          ...getSessionMeta(req),
        });
        const overview = await getPortfolioOverview(s.userId);
        res.json({ ok: true, portfolio: overview });
      } catch {
        res.status(500).json({ error: 'No se pudo desvincular la empresa.' });
      }
    }
  );

  // Enter isolated demo workspace
  app.post('/api/auth/demo', async (req: Request, res: Response) => {
    try {
      const body = req.body || {};
      if (!body.issuerConfig || typeof body.issuerConfig !== 'object') {
        res.status(400).json({ error: 'Faltan los datos iniciales del ejemplo.' });
        return;
      }
      const result = await enterDemoAccount(
        {
          issuerConfig: body.issuerConfig,
          clients: Array.isArray(body.clients) ? body.clients : undefined,
          products: Array.isArray(body.products) ? body.products : undefined,
          comprobantes: Array.isArray(body.comprobantes) ? body.comprobantes : undefined,
          recibidos: Array.isArray(body.recibidos) ? body.recibidos : undefined,
          comercialDocs: Array.isArray(body.comercialDocs) ? body.comercialDocs : undefined,
          movimientos: Array.isArray(body.movimientos) ? body.movimientos : undefined,
          ivaAdjustments:
            body.ivaAdjustments && typeof body.ivaAdjustments === 'object'
              ? body.ivaAdjustments
              : undefined,
        },
        getSessionMeta(req)
      );
      res.json(result);
    } catch {
      res.status(500).json({ error: 'No se pudo abrir la empresa de ejemplo.' });
    }
  });

  // Rotate opaque session token (invalidates previous token inside same family)
  app.post('/api/auth/rotate', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const rotated = await rotateSessionToken(req.authSession!, getSessionMeta(req));
      res.json(rotated);
    } catch {
      res.status(500).json({ error: 'No se pudo rotar la sesión.' });
    }
  });

  // Soft-revoke active session
  app.post('/api/auth/logout', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const s = req.authSession!;
    if (!s.isPortfolioOnly && s.rucAccountId > 0) {
      await revokeSession(s.tokenHash, 'LOGOUT');
      await recordAuditEvent({
        actorUserId: s.userId,
        rucAccountId: s.rucAccountId,
        tabla: 'sessions',
        registroId: s.tokenFamilyId,
        accion: 'REVOKE',
        despues: { reason: 'LOGOUT' },
        ...getSessionMeta(req),
      });
    }
    res.json({ ok: true });
  });

  // Revoke all sessions of the active RUC account (OWNER / ADMIN)
  app.post(
    '/api/auth/revoke-all',
    requireAuth,
    requireRole('OWNER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      const s = req.authSession!;
      await revokeAllAccountSessions(s.rucAccountId, 'ADMIN_REVOKE_ALL');
      await recordAuditEvent({
        actorUserId: s.userId,
        rucAccountId: s.rucAccountId,
        tabla: 'sessions',
        registroId: s.rucAccountId,
        accion: 'REVOKE',
        despues: { reason: 'ADMIN_REVOKE_ALL' },
        ...getSessionMeta(req),
      });
      res.json({ ok: true });
    }
  );

  app.get('/api/auth/me', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const s = req.authSession!;
      const data = await getWorkspaceById(s.rucAccountId, { role: s.role, userEmail: s.email });
      if (!data) {
        res.status(404).json({ error: 'Empresa no encontrada.' });
        return;
      }
      res.json({ workspace: data });
    } catch {
      res.status(500).json({ error: 'No se pudo obtener la sesión actual.' });
    }
  });

  app.get('/api/workspaces/:ruc', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    if (!verifyWorkspaceAccess(req, res)) return;
    try {
      const s = req.authSession!;
      const data = await getWorkspaceById(s.rucAccountId, { role: s.role, userEmail: s.email });
      if (!data) {
        res.status(404).json({ error: 'No se encontró la empresa solicitada.' });
        return;
      }
      res.json(data);
    } catch {
      res.status(500).json({ error: 'No se pudo cargar la información del RUC.' });
    }
  });

  // Update metadata (issuerConfig, public .p12 metadata, IVA adjustments synced to iva_period_adjustments)
  app.put(
    '/api/workspaces/:ruc/meta',
    requireAuth,
    requireRole('OWNER', 'ADMIN', 'ACCOUNTANT'),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!verifyWorkspaceAccess(req, res)) return;
      try {
        const s = req.authSession!;
        const body = req.body || {};
        const updated = await updateWorkspaceMetaById(s.rucAccountId, {
          issuerConfig:
            body.issuerConfig && typeof body.issuerConfig === 'object'
              ? body.issuerConfig
              : undefined,
          certificate: body.certificate,
          clearCertificate: Boolean(body.clearCertificate),
          ivaAdjustments:
            body.ivaAdjustments && typeof body.ivaAdjustments === 'object'
              ? body.ivaAdjustments
              : undefined,
          razonSocial: typeof body.razonSocial === 'string' ? body.razonSocial : undefined,
          nombreComercial:
            typeof body.nombreComercial === 'string' ? body.nombreComercial : undefined,
          email: typeof body.email === 'string' ? body.email : undefined,
          actorUserId: s.userId,
        });
        if (!updated) {
          res.status(404).json({ error: 'Empresa no encontrada.' });
          return;
        }
        if (body.ivaAdjustments || body.issuerConfig) {
          await recordAuditEvent({
            actorUserId: s.userId,
            rucAccountId: s.rucAccountId,
            tabla: body.ivaAdjustments ? 'iva_period_adjustments' : 'ruc_accounts',
            registroId: s.rucAccountId,
            accion: 'UPDATE',
            despues: {
              updatedIssuer: Boolean(body.issuerConfig),
              updatedIvaAdjustments: Boolean(body.ivaAdjustments),
            },
            ...getSessionMeta(req),
          });
        }
        res.json({ summary: updated });
      } catch {
        res.status(500).json({ error: 'No se pudo actualizar la empresa.' });
      }
    }
  );

  // Public .p12 metadata only (never exposes ciphertext, IV, or auth tags)
  app.get(
    '/api/workspaces/:ruc/p12-vault/meta',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      if (!verifyWorkspaceAccess(req, res)) return;
      try {
        const meta = await getP12PublicMetadata(req.authSession!.rucAccountId);
        const activeSessions = await listActiveSessionsCount(req.authSession!.rucAccountId);
        res.json({ metadata: meta, activeSessions });
      } catch {
        res.status(500).json({ error: 'No se pudieron obtener los metadatos de la firma.' });
      }
    }
  );

  // Upload encrypted .p12 (OWNER / ADMIN only)
  app.put(
    '/api/workspaces/:ruc/p12-vault',
    requireAuth,
    requireRole('OWNER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!verifyWorkspaceAccess(req, res)) return;
      const body = req.body || {};
      const p12Base64 = typeof body.p12Base64 === 'string' ? body.p12Base64 : '';
      const p12Password = typeof body.p12Password === 'string' ? body.p12Password : '';
      const fileName = typeof body.fileName === 'string' ? body.fileName : 'firma.p12';
      if (!p12Base64 || !p12Password) {
        res.status(400).json({ error: 'Debes enviar el archivo .p12 y su contraseña.' });
        return;
      }
      try {
        const s = req.authSession!;
        const result = await saveP12VaultCredential(s.rucAccountId, {
          p12Base64,
          p12Password,
          fileName,
        });
        if (!result.ok) {
          res.status(400).json({ error: result.error });
          return;
        }
        await recordAuditEvent({
          actorUserId: s.userId,
          rucAccountId: s.rucAccountId,
          tabla: 'p12_vault',
          registroId: s.rucAccountId,
          accion: 'SIGN',
          despues: { fileName, action: 'UPLOAD_OR_ROTATE_P12' },
          ...getSessionMeta(req),
        });
        res.json({ summary: result.summary });
      } catch {
        res.status(500).json({ error: 'No se pudo guardar la firma cifrada.' });
      }
    }
  );

  app.post(
    '/api/workspaces/:ruc/p12-vault/verify',
    requireAuth,
    requireRole('OWNER', 'ADMIN', 'ACCOUNTANT'),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!verifyWorkspaceAccess(req, res)) return;
      try {
        const result = await verifyStoredP12Credential(req.authSession!.rucAccountId);
        if (!result.ok) {
          res.status(400).json({ error: result.error });
          return;
        }
        res.json(result);
      } catch {
        res.status(500).json({ error: 'No se pudo autenticar la firma guardada.' });
      }
    }
  );

  app.delete(
    '/api/workspaces/:ruc/p12-vault',
    requireAuth,
    requireRole('OWNER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!verifyWorkspaceAccess(req, res)) return;
      try {
        const s = req.authSession!;
        const summary = await clearP12VaultCredential(s.rucAccountId);
        if (!summary) {
          res.status(404).json({ error: 'Empresa no encontrada.' });
          return;
        }
        await recordAuditEvent({
          actorUserId: s.userId,
          rucAccountId: s.rucAccountId,
          tabla: 'p12_vault',
          registroId: s.rucAccountId,
          accion: 'DELETE',
          despues: { action: 'DELETE_P12' },
          ...getSessionMeta(req),
        });
        res.json({ summary });
      } catch {
        res.status(500).json({ error: 'No se pudo eliminar la firma electrónica.' });
      }
    }
  );

  // --- Atomic SRI sequentials ---
  app.get(
    '/api/workspaces/:ruc/secuenciales',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      if (!verifyWorkspaceAccess(req, res)) return;
      try {
        const items = await listSriSecuenciales(req.authSession!.rucAccountId);
        res.json({ items });
      } catch {
        res.status(500).json({ error: 'No se pudieron consultar los secuenciales SRI.' });
      }
    }
  );

  app.post(
    '/api/workspaces/:ruc/secuenciales/next',
    requireAuth,
    requireRole('OWNER', 'ADMIN', 'OPERATOR', 'ACCOUNTANT'),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!verifyWorkspaceAccess(req, res)) return;
      try {
        const body = req.body || {};
        const tipo = String(body.tipoDocumento || '01').padStart(2, '0');
        if (!ALLOWED_DOC_TYPES.has(tipo)) {
          res.status(400).json({ error: 'Tipo de comprobante SRI no válido.' });
          return;
        }
        const s = req.authSession!;
        const next = await allocateNextSequential(s.rucAccountId, {
          estab: String(body.estab || '001'),
          ptoEmi: String(body.ptoEmi || '001'),
          tipoDocumento: tipo as '01' | '03' | '04' | '05' | '06' | '07',
          ambiente: body.ambiente === '2' ? '2' : '1',
          minStart: body.minStart ? Number(body.minStart) : undefined,
        });
        res.json(next);
      } catch {
        res.status(500).json({ error: 'No se pudo reservar el siguiente secuencial.' });
      }
    }
  );

  // --- Multi-user / Accountant Memberships (OWNER / ADMIN) ---
  app.get(
    '/api/workspaces/:ruc/members',
    requireAuth,
    requireRole('OWNER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!verifyWorkspaceAccess(req, res)) return;
      try {
        const items = await listRucMemberships(req.authSession!.rucAccountId);
        res.json({ items });
      } catch {
        res.status(500).json({ error: 'No se pudo cargar el equipo.' });
      }
    }
  );

  app.post(
    '/api/workspaces/:ruc/members',
    requireAuth,
    requireRole('OWNER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!verifyWorkspaceAccess(req, res)) return;
      const body = req.body || {};
      const email = String(body.email || '').trim().toLowerCase();
      const displayName = String(body.displayName || '').trim();
      const password = String(body.password || '');
      const role = String(body.role || '').toUpperCase() as Exclude<RucMembershipRole, 'OWNER'>;
      if (!email.includes('@')) {
        res.status(400).json({ error: 'Ingresa un correo electrónico válido.' });
        return;
      }
      if (!ALLOWED_MEMBER_ROLES.has(role)) {
        res.status(400).json({ error: 'Rol no válido. Usa ADMIN, ACCOUNTANT u OPERATOR.' });
        return;
      }
      if (password.length < 8) {
        res.status(400).json({ error: 'La contraseña inicial debe tener al menos 8 caracteres.' });
        return;
      }
      try {
        const s = req.authSession!;
        const created = await inviteOrCreateRucMember({
          rucAccountId: s.rucAccountId,
          invitedByUserId: s.userId,
          email,
          displayName,
          role,
          password,
        });
        await recordAuditEvent({
          actorUserId: s.userId,
          rucAccountId: s.rucAccountId,
          tabla: 'ruc_memberships',
          registroId: created.id,
          accion: 'INSERT',
          despues: { email: created.email, role: created.role },
          ...getSessionMeta(req),
        });
        res.status(201).json({ member: created });
      } catch (error) {
        if (error instanceof Error && error.message === 'MEMBER_EXISTS') {
          res.status(409).json({ error: 'Ese usuario ya tiene acceso a este RUC.' });
          return;
        }
        res.status(500).json({ error: 'No se pudo agregar al colaborador.' });
      }
    }
  );

  app.patch(
    '/api/workspaces/:ruc/members/:memberId',
    requireAuth,
    requireRole('OWNER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!verifyWorkspaceAccess(req, res)) return;
      const memberId = Number(req.params.memberId);
      if (!Number.isFinite(memberId)) {
        res.status(400).json({ error: 'Identificador inválido.' });
        return;
      }
      const body = req.body || {};
      const role = body.role ? (String(body.role).toUpperCase() as Exclude<RucMembershipRole, 'OWNER'>) : undefined;
      const estado = body.estado ? (String(body.estado).toUpperCase() as RucMembershipStatus) : undefined;
      if (role && !ALLOWED_MEMBER_ROLES.has(role)) {
        res.status(400).json({ error: 'Rol no válido.' });
        return;
      }
      if (estado && estado !== 'ACTIVO' && estado !== 'SUSPENDIDO') {
        res.status(400).json({ error: 'Estado no válido.' });
        return;
      }
      try {
        const s = req.authSession!;
        const updated = await updateRucMember({
          rucAccountId: s.rucAccountId,
          memberId,
          role,
          estado,
        });
        if (!updated) {
          res.status(404).json({ error: 'Colaborador no encontrado.' });
          return;
        }
        await recordAuditEvent({
          actorUserId: s.userId,
          rucAccountId: s.rucAccountId,
          tabla: 'ruc_memberships',
          registroId: memberId,
          accion: 'UPDATE',
          despues: { role: updated.role, estado: updated.estado },
          ...getSessionMeta(req),
        });
        res.json({ member: updated });
      } catch (error) {
        if (error instanceof Error && error.message === 'CANNOT_MODIFY_OWNER') {
          res.status(403).json({ error: 'No puedes modificar al propietario (OWNER).' });
          return;
        }
        res.status(500).json({ error: 'No se pudo actualizar el colaborador.' });
      }
    }
  );

  app.delete(
    '/api/workspaces/:ruc/members/:memberId',
    requireAuth,
    requireRole('OWNER', 'ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!verifyWorkspaceAccess(req, res)) return;
      const memberId = Number(req.params.memberId);
      if (!Number.isFinite(memberId)) {
        res.status(400).json({ error: 'Identificador inválido.' });
        return;
      }
      try {
        const s = req.authSession!;
        const removed = await removeRucMember(s.rucAccountId, memberId);
        if (!removed) {
          res.status(404).json({ error: 'Colaborador no encontrado.' });
          return;
        }
        await recordAuditEvent({
          actorUserId: s.userId,
          rucAccountId: s.rucAccountId,
          tabla: 'ruc_memberships',
          registroId: memberId,
          accion: 'DELETE',
          antes: { role: removed.role, userId: removed.userId },
          ...getSessionMeta(req),
        });
        res.json({ ok: true });
      } catch (error) {
        if (error instanceof Error && error.message === 'CANNOT_REMOVE_OWNER') {
          res.status(403).json({ error: 'No puedes eliminar al propietario (OWNER).' });
          return;
        }
        res.status(500).json({ error: 'No se pudo eliminar el colaborador.' });
      }
    }
  );

  // --- Audit log ---
  app.get(
    '/api/workspaces/:ruc/audit',
    requireAuth,
    requireRole('OWNER', 'ADMIN', 'ACCOUNTANT'),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!verifyWorkspaceAccess(req, res)) return;
      try {
        const items = await listAuditLogs(
          req.authSession!.rucAccountId,
          Number(req.query.limit || 80)
        );
        res.json({ items });
      } catch {
        res.status(500).json({ error: 'No se pudo consultar la auditoría.' });
      }
    }
  );

  // --- SRI retry queue (sri_jobs) ---
  app.get(
    '/api/workspaces/:ruc/sri-jobs',
    requireAuth,
    requireRole('OWNER', 'ADMIN', 'ACCOUNTANT'),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!verifyWorkspaceAccess(req, res)) return;
      try {
        const items = await listSriJobs(req.authSession!.rucAccountId);
        res.json({ items });
      } catch {
        res.status(500).json({ error: 'No se pudo consultar la cola de envío SRI.' });
      }
    }
  );

  // --- Live SRI XAdES-BES signing, transmission & authorization ---
  app.post(
    '/api/workspaces/:ruc/comprobantes/:docId/transmit-sri',
    requireAuth,
    requireRole('OWNER', 'ADMIN', 'ACCOUNTANT', 'OPERATOR'),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!verifyWorkspaceAccess(req, res)) return;
      const docId = String(req.params.docId || '').trim();
      if (!docId || docId.length > 120) {
        res.status(400).json({ error: 'Identificador de comprobante inválido.' });
        return;
      }
      try {
        const s = req.authSession!;
        const result = await transmitComprobanteToSri({
          rucAccountId: s.rucAccountId,
          externalId: docId,
        });
        if (!result.ok) {
          res.status(result.status).json({ error: result.error });
          return;
        }
        await recordAuditEvent({
          actorUserId: s.userId,
          rucAccountId: s.rucAccountId,
          tabla: 'comprobantes',
          registroId: docId,
          accion: 'SIGN',
          despues: {
            estadoSri: result.estadoSri,
            numeroCompleto: result.comprobante.numeroCompleto,
            ambiente: result.comprobante.ambiente,
            claveAcceso: result.comprobante.claveAcceso,
            mensajesCount: result.mensajes.length,
          },
          ...getSessionMeta(req),
        });
        res.json({
          comprobante: result.comprobante,
          estadoSri: result.estadoSri,
          mensajes: result.mensajes,
          signerSubject: result.signerSubject,
        });
      } catch {
        res.status(500).json({ error: 'No se pudo firmar o transmitir el comprobante al SRI.' });
      }
    }
  );

  app.post(
    '/api/workspaces/:ruc/comprobantes/:docId/check-sri',
    requireAuth,
    requireRole('OWNER', 'ADMIN', 'ACCOUNTANT', 'OPERATOR'),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!verifyWorkspaceAccess(req, res)) return;
      const docId = String(req.params.docId || '').trim();
      if (!docId || docId.length > 120) {
        res.status(400).json({ error: 'Identificador de comprobante inválido.' });
        return;
      }
      try {
        const s = req.authSession!;
        const result = await refreshComprobanteAuthorizationFromSri({
          rucAccountId: s.rucAccountId,
          externalId: docId,
        });
        if (!result.ok) {
          res.status(result.status).json({ error: result.error });
          return;
        }
        res.json({
          comprobante: result.comprobante,
          estadoSri: result.estadoSri,
          mensajes: result.mensajes,
        });
      } catch {
        res.status(500).json({ error: 'No se pudo consultar la autorización en el SRI.' });
      }
    }
  );

  // --- Batch XML download from official SRI AutorizacionComprobantesOffline by 49-digit claves ---
  app.post(
    '/api/workspaces/:ruc/sri-fetch-xml-batch',
    requireAuth,
    requireRole('OWNER', 'ADMIN', 'ACCOUNTANT', 'OPERATOR'),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!verifyWorkspaceAccess(req, res)) return;
      const rawClaves = Array.isArray(req.body?.claves) ? req.body.claves : null;
      if (!rawClaves || rawClaves.length === 0) {
        res.status(400).json({ error: 'Debes enviar al menos una clave de acceso.' });
        return;
      }
      if (rawClaves.length > 25) {
        res.status(400).json({ error: 'Máximo 25 claves por lote.' });
        return;
      }
      const uniqueClaves: string[] = [];
      const seen = new Set<string>();
      for (const entry of rawClaves) {
        const clean = onlyDigits(String(entry ?? ''));
        if (!/^\d{49}$/.test(clean)) {
          res.status(400).json({ error: 'Todas las claves de acceso deben tener 49 dígitos numéricos.' });
          return;
        }
        if (!seen.has(clean)) {
          seen.add(clean);
          uniqueClaves.push(clean);
        }
      }
      try {
        const results = await fetchAutorizacionesBatchSri(uniqueClaves, 4);
        res.json({ results });
      } catch {
        res.status(500).json({ error: 'No se pudo consultar el lote de comprobantes en el SRI.' });
      }
    }
  );

  app.post(
    '/api/workspaces/:ruc/sri-jobs/:jobId/retry',
    requireAuth,
    requireRole('OWNER', 'ADMIN', 'ACCOUNTANT'),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!verifyWorkspaceAccess(req, res)) return;
      const jobId = Number(req.params.jobId);
      if (!Number.isFinite(jobId)) {
        res.status(400).json({ error: 'Job inválido.' });
        return;
      }
      try {
        const s = req.authSession!;
        const updated = await retrySriJobById(s.rucAccountId, jobId, s.userId);
        if (!updated) {
          res.status(404).json({ error: 'No se encontró el trabajo reintentable.' });
          return;
        }
        // If this job belongs to an emitted invoice/credit note, immediately transmit to SRI
        if (updated.entidadTipo === 'COMPROBANTE') {
          const [compRow] = await db
            .select({ externalId: comprobantesTable.externalId })
            .from(comprobantesTable)
            .where(
              and(
                eq(comprobantesTable.rucAccountId, s.rucAccountId),
                eq(comprobantesTable.id, updated.entidadId)
              )
            )
            .limit(1);
          if (compRow?.externalId) {
            const txRes = await transmitComprobanteToSri({
              rucAccountId: s.rucAccountId,
              externalId: compRow.externalId,
            });
            res.json({
              job: updated,
              transmitResult: txRes.ok
                ? { estadoSri: txRes.estadoSri, mensajes: txRes.mensajes }
                : { error: txRes.error },
            });
            return;
          }
        }
        res.json({ job: updated });
      } catch {
        res.status(500).json({ error: 'No se pudo reencolar el trabajo SRI.' });
      }
    }
  );

  // --- Retenciones estructuradas (07) ---
  app.get(
    '/api/workspaces/:ruc/retenciones',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      if (!verifyWorkspaceAccess(req, res)) return;
      try {
        const dirRaw = String(req.query.direccion || '').toUpperCase();
        const dir = dirRaw === 'EMITIDA' || dirRaw === 'RECIBIDA' ? dirRaw : undefined;
        const items = await listRetencionesByAccount(req.authSession!.rucAccountId, dir);
        res.json({ items });
      } catch {
        res.status(500).json({ error: 'No se pudieron consultar las retenciones.' });
      }
    }
  );

  app.post(
    '/api/workspaces/:ruc/retenciones',
    requireAuth,
    requireRole('OWNER', 'ADMIN', 'ACCOUNTANT'),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!verifyWorkspaceAccess(req, res)) return;
      const body = req.body || {};
      const detalles = Array.isArray(body.detalles) ? body.detalles : [];
      if (!body.identificacionSujeto || !body.razonSocialSujeto || detalles.length === 0) {
        res.status(400).json({ error: 'Completa sujeto retenido y al menos una línea de retención.' });
        return;
      }
      try {
        const s = req.authSession!;
        const created = await createRetencionEmitida(s.rucAccountId, {
          estab: String(body.estab || '001'),
          ptoEmi: String(body.ptoEmi || '001'),
          ambiente: body.ambiente === '2' ? '2' : '1',
          fechaEmision: String(body.fechaEmision || ''),
          identificacionSujeto: String(body.identificacionSujeto).trim(),
          razonSocialSujeto: String(body.razonSocialSujeto).trim().toUpperCase(),
          codDocSustento: String(body.codDocSustento || '01'),
          numDocSustento: String(body.numDocSustento || ''),
          fechaEmisionSustento: String(body.fechaEmisionSustento || body.fechaEmision || ''),
          detalles: detalles.map((d: Record<string, unknown>) => ({
            codigoImpuesto: (d.codigoImpuesto === '2' || d.codigoImpuesto === '6'
              ? d.codigoImpuesto
              : '1') as '1' | '2' | '6',
            codigoRetencion: String(d.codigoRetencion || '312'),
            baseImponible: Math.max(Number(d.baseImponible || 0), 0),
            porcentajeRetener: Math.min(Math.max(Number(d.porcentajeRetener || 0), 0), 100),
          })),
        });
        await recordAuditEvent({
          actorUserId: s.userId,
          rucAccountId: s.rucAccountId,
          tabla: 'comprobante_retenciones',
          registroId: created.comprobanteId,
          accion: 'INSERT',
          despues: { numeroCompleto: created.numeroCompleto, totalRetenido: created.totalRetenido },
          ...getSessionMeta(req),
        });
        res.status(201).json({ retencion: created });
      } catch (error) {
        if (isPgUniqueViolation(error)) {
          res.status(409).json({ error: 'Ya existe una retención con esa serie o clave de acceso.' });
          return;
        }
        res.status(500).json({ error: 'No se pudo emitir el comprobante de retención.' });
      }
    }
  );

  // --- Guías de Remisión (06) ---
  app.get(
    '/api/workspaces/:ruc/guias-remision',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      if (!verifyWorkspaceAccess(req, res)) return;
      try {
        const items = await listGuiasRemision(req.authSession!.rucAccountId);
        res.json({ items });
      } catch {
        res.status(500).json({ error: 'No se pudieron consultar las guías de remisión.' });
      }
    }
  );

  app.post(
    '/api/workspaces/:ruc/guias-remision',
    requireAuth,
    requireRole('OWNER', 'ADMIN', 'OPERATOR'),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!verifyWorkspaceAccess(req, res)) return;
      const body = req.body || {};
      const detalles = Array.isArray(body.detalles) ? body.detalles : [];
      if (
        !body.dirPartida ||
        !body.razonSocialTransp ||
        !body.idTransportista ||
        !body.placa ||
        !body.identificacionDest ||
        !body.razonSocialDest ||
        !body.dirDestinatario ||
        !body.motivoTraslado ||
        detalles.length === 0
      ) {
        res.status(400).json({ error: 'Completa transportista, destinatario, placa y al menos un producto.' });
        return;
      }
      try {
        const s = req.authSession!;
        const created = await createGuiaRemision(s.rucAccountId, {
          estab: String(body.estab || '001'),
          ptoEmi: String(body.ptoEmi || '001'),
          ambiente: body.ambiente === '2' ? '2' : '1',
          dirPartida: String(body.dirPartida),
          razonSocialTransp: String(body.razonSocialTransp),
          tipoIdTransp: String(body.tipoIdTransp || '04'),
          idTransportista: String(body.idTransportista),
          placa: String(body.placa),
          fechaIniTransporte: String(body.fechaIniTransporte || ''),
          fechaFinTransporte: String(body.fechaFinTransporte || body.fechaIniTransporte || ''),
          identificacionDest: String(body.identificacionDest),
          razonSocialDest: String(body.razonSocialDest),
          dirDestinatario: String(body.dirDestinatario),
          motivoTraslado: String(body.motivoTraslado),
          codDocSustento: body.codDocSustento ? String(body.codDocSustento) : undefined,
          numDocSustento: body.numDocSustento ? String(body.numDocSustento) : undefined,
          fechaEmisionSustento: body.fechaEmisionSustento ? String(body.fechaEmisionSustento) : undefined,
          ruta: body.ruta ? String(body.ruta) : undefined,
          detalles: detalles.map((d: Record<string, unknown>) => ({
            codigoInterno: String(d.codigoInterno || 'ITEM'),
            codigoAdicional: d.codigoAdicional ? String(d.codigoAdicional) : undefined,
            descripcion: String(d.descripcion || 'MERCADERIA'),
            cantidad: Math.max(Number(d.cantidad || 1), 0.0001),
          })),
        });
        await recordAuditEvent({
          actorUserId: s.userId,
          rucAccountId: s.rucAccountId,
          tabla: 'guias_remision',
          registroId: created.id,
          accion: 'INSERT',
          despues: { numeroCompleto: created.numeroCompleto, placa: created.placa },
          ...getSessionMeta(req),
        });
        res.status(201).json({ guia: created });
      } catch (error) {
        if (error instanceof Error && error.message === 'INVALID_DATES') {
          res.status(400).json({ error: 'La fecha final de transporte no puede ser anterior a la inicial.' });
          return;
        }
        if (isPgUniqueViolation(error)) {
          res.status(409).json({ error: 'Ya existe una guía de remisión con esa serie.' });
          return;
        }
        res.status(500).json({ error: 'No se pudo emitir la guía de remisión.' });
      }
    }
  );

  // Sync a single slice (dual-write to typed fiscal & Kardex columns)
  app.put(
    '/api/workspaces/:ruc/slice/:slice',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      if (!verifyWorkspaceAccess(req, res)) return;
      const slice = String(req.params.slice || '') as WorkspaceSliceName;
      if (!ALLOWED_SLICES.has(slice)) {
        res.status(400).json({ error: 'Módulo de datos no válido.' });
        return;
      }
      const s = req.authSession!;
      if (slice === 'recibidos' && s.role === 'OPERATOR') {
        res.status(403).json({ error: 'Tu rol no tiene permiso para modificar comprobantes recibidos.' });
        return;
      }
      const items = req.body?.items;
      if (!Array.isArray(items)) {
        res.status(400).json({ error: 'Los registros enviados no son válidos.' });
        return;
      }
      try {
        await replaceWorkspaceSliceById(s.rucAccountId, slice, items);
        res.json({ ok: true });
      } catch (error) {
        if (isPgUniqueViolation(error)) {
          res.status(409).json({ error: 'Se detectó una serie o clave de acceso duplicada.' });
          return;
        }
        res.status(500).json({ error: 'No se pudieron sincronizar los registros.' });
      }
    }
  );

  // Replace full workspace (OWNER / ADMIN / ACCOUNTANT)
  app.put(
    '/api/workspaces/:ruc/full',
    requireAuth,
    requireRole('OWNER', 'ADMIN', 'ACCOUNTANT'),
    async (req: AuthenticatedRequest, res: Response) => {
      if (!verifyWorkspaceAccess(req, res)) return;
      try {
        const s = req.authSession!;
        const body = req.body || {};
        await replaceFullWorkspaceById(s.rucAccountId, {
          issuer: body.issuer && typeof body.issuer === 'object' ? body.issuer : undefined,
          ivaAdjustments:
            body.ivaAdjustments && typeof body.ivaAdjustments === 'object'
              ? body.ivaAdjustments
              : undefined,
          clients: Array.isArray(body.clients) ? body.clients : undefined,
          products: Array.isArray(body.products) ? body.products : undefined,
          comprobantes: Array.isArray(body.comprobantes) ? body.comprobantes : undefined,
          recibidos: Array.isArray(body.recibidos) ? body.recibidos : undefined,
          comercialDocs: Array.isArray(body.comercialDocs) ? body.comercialDocs : undefined,
          movimientos: Array.isArray(body.movimientos) ? body.movimientos : undefined,
          actorUserId: s.userId,
        });
        await recordAuditEvent({
          actorUserId: s.userId,
          rucAccountId: s.rucAccountId,
          tabla: 'workspace',
          registroId: s.rucAccountId,
          accion: 'UPDATE',
          despues: { action: 'FULL_SYNC_OR_BACKUP_IMPORT' },
          ...getSessionMeta(req),
        });
        res.json({ ok: true });
      } catch (error) {
        if (isPgUniqueViolation(error)) {
          res.status(409).json({ error: 'El respaldo contiene series o claves de acceso duplicadas.' });
          return;
        }
        res.status(500).json({ error: 'No se pudo actualizar el respaldo completo.' });
      }
    }
  );

  // ==========================================================================
  // SUPPORT TICKETS (Taxpayers & public locked-out access reports)
  // ==========================================================================
  app.get('/api/support/tickets/mine', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const tickets = await listSupportTicketsForAccount(
        req.authSession!.rucAccountId,
        req.authSession!.userId
      );
      res.json({ tickets });
    } catch (error) {
      const errObj = error as { step?: string; pgCode?: string; code?: string; cause?: { code?: string } };
      const step = String(errObj?.step || 'LIST_TICKETS').replace(/[^A-Z_]/g, '');
      const code = String(errObj?.pgCode || errObj?.cause?.code || errObj?.code || 'ERR').replace(/[^A-Z0-9_]/g, '');
      console.error('GET /api/support/tickets/mine error:', { step, code, error });
      res.status(500).json({ error: `No se pudieron cargar tus tickets de soporte (${step}-${code}).` });
    }
  });

  app.post('/api/support/tickets', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    if (!checkAuthRateLimit(req, `ticket:${req.authSession!.userId}`)) {
      res.status(429).json({ error: 'Has enviado varias solicitudes seguidas. Espera unos minutos.' });
      return;
    }
    try {
      const body = req.body || {};
      const asunto = typeof body.asunto === 'string' ? body.asunto.trim() : '';
      const descripcion = typeof body.descripcion === 'string' ? body.descripcion.trim() : '';
      const contactoEmail =
        typeof body.contactoEmail === 'string' && body.contactoEmail.includes('@')
          ? body.contactoEmail.trim().toLowerCase()
          : req.authSession!.email || '';

      if (asunto.length < 4 || descripcion.length < 8) {
        res.status(400).json({
          error: 'Describe brevemente el asunto (mín. 4 caracteres) y el problema (mín. 8 caracteres).',
        });
        return;
      }

      const rucAccId = req.authSession!.rucAccountId > 0 ? req.authSession!.rucAccountId : null;
      const categoriaStr = typeof body.categoria === 'string' ? body.categoria : 'SOPORTE';
      let ticketQuota: Awaited<ReturnType<typeof getMonthlyTicketQuotaStatus>> | null = null;
      if (rucAccId) {
        ticketQuota = await getMonthlyTicketQuotaStatus(rucAccId).catch(() => null);
      }

      const ticket = await createSupportTicket({
        rucAccountId: rucAccId,
        userId: req.authSession!.userId,
        ruc: req.authSession!.ruc || onlyDigits(body.ruc || ''),
        razonSocial: typeof body.razonSocial === 'string' ? body.razonSocial : '',
        contactoEmail,
        categoria: categoriaStr,
        prioridad: typeof body.prioridad === 'string' ? body.prioridad : 'MEDIA',
        asunto,
        descripcion,
      });
      res.status(201).json({ ticket, ticketQuota });
    } catch (error) {
      const errObj = error as { step?: string; pgCode?: string; code?: string; cause?: { code?: string } };
      const step = String(errObj?.step || 'TICKET').replace(/[^A-Z_]/g, '');
      const code = String(errObj?.pgCode || errObj?.cause?.code || errObj?.code || 'ERR').replace(/[^A-Z0-9_]/g, '');
      console.error('POST /api/support/tickets error:', { step, code, error });
      res.status(500).json({ error: `No se pudo enviar la solicitud de soporte (${step}-${code}).` });
    }
  });

  app.post('/api/support/activation-request', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    if (!checkAuthRateLimit(req, `activation:${req.authSession!.userId}`)) {
      res.status(429).json({ error: 'Has enviado varias solicitudes seguidas. Espera unos minutos.' });
      return;
    }
    try {
      const s = req.authSession!;
      const body = req.body || {};
      const contactoEmail =
        typeof body.contactoEmail === 'string' && body.contactoEmail.includes('@')
          ? body.contactoEmail.trim().toLowerCase()
          : s.email || '';

      const result = await createPaymentActivationRequest({
        rucAccountId: s.rucAccountId > 0 ? s.rucAccountId : null,
        userId: s.userId,
        ruc: s.ruc || onlyDigits(body.ruc || ''),
        razonSocial: typeof body.razonSocial === 'string' ? body.razonSocial : '',
        contactoEmail,
        planId: body.planId,
        cicloFacturacion: body.cicloFacturacion,
        addonInventarios: Boolean(body.addonInventarios),
        addonContabilidad: Boolean(body.addonContabilidad),
        referencia: typeof body.referencia === 'string' ? body.referencia : '',
        montoReportado: Number(body.montoReportado),
        nota: typeof body.nota === 'string' ? body.nota : undefined,
        proof:
          body.proof && typeof body.proof === 'object'
            ? {
                fileName: String(body.proof.fileName || 'comprobante'),
                mimeType: String(body.proof.mimeType || ''),
                dataUrl: String(body.proof.dataUrl || ''),
              }
            : null,
      });
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.status(201).json({ ticket: result.ticket });
    } catch (error) {
      const errObj = error as { step?: string; pgCode?: string; code?: string; cause?: { code?: string } };
      const step = String(errObj?.step || 'ACTIVATION').replace(/[^A-Z_]/g, '');
      const code = String(errObj?.pgCode || errObj?.cause?.code || errObj?.code || 'ERR').replace(/[^A-Z0-9_]/g, '');
      console.error('POST /api/support/activation-request error:', { step, code, error });
      res.status(500).json({ error: `No se pudo enviar la solicitud de habilitación (${step}-${code}).` });
    }
  });

  app.post('/api/support/tickets/:id/cancel', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'ID de solicitud inválido.' });
      return;
    }
    try {
      const result = await cancelSupportTicketForAccount(
        id,
        req.authSession!.rucAccountId,
        req.authSession!.userId
      );
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json({ ticket: result.ticket });
    } catch (error) {
      const errObj = error as { step?: string; pgCode?: string; code?: string; cause?: { code?: string } };
      const step = String(errObj?.step || 'CANCEL_TICKET').replace(/[^A-Z_]/g, '');
      const code = String(errObj?.pgCode || errObj?.cause?.code || errObj?.code || 'ERR').replace(/[^A-Z0-9_]/g, '');
      console.error('POST /api/support/tickets/:id/cancel error:', { step, code, error });
      res.status(500).json({ error: `No se pudo cancelar la solicitud (${step}-${code}).` });
    }
  });

  // ==========================================================================
  // PLATFORM ADMIN (Planes, suspensión por pago, usuarios y servicio técnico)
  // ==========================================================================
  app.get('/api/platform-admin/status', async (_req: Request, res: Response) => {
    try {
      const status = await getPlatformAdminStatus();
      res.json(status);
    } catch (error) {
      console.error('GET /api/platform-admin/status error:', error);
      res.status(500).json({ error: 'No se pudo verificar el estado del panel administrador.' });
    }
  });

  app.post('/api/platform-admin/setup', async (req: Request, res: Response) => {
    if (!checkAuthRateLimit(req, 'platform-admin-setup')) {
      res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });
      return;
    }
    try {
      const body = req.body || {};
      const result = await setupPlatformAdmin(String(body.email || ''), String(body.password || ''));
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      const session = issuePlatformAdminToken(result.email);
      res.status(201).json({
        token: session.token,
        expiresAt: session.expiresAt,
        email: result.email,
      });
    } catch (error) {
      console.error('POST /api/platform-admin/setup error:', error);
      res.status(500).json({ error: 'No se pudo configurar el acceso administrador.' });
    }
  });

  app.post('/api/platform-admin/login', async (req: Request, res: Response) => {
    if (!checkAuthRateLimit(req, 'platform-admin-login')) {
      res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });
      return;
    }
    try {
      const body = req.body || {};
      const result = await verifyPlatformAdminLogin(
        String(body.email || ''),
        String(body.password || '')
      );
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      const session = issuePlatformAdminToken(result.email);
      res.json({
        token: session.token,
        expiresAt: session.expiresAt,
        email: result.email,
      });
    } catch (error) {
      console.error('POST /api/platform-admin/login error:', error);
      res.status(500).json({ error: 'No se pudo iniciar sesión como administrador.' });
    }
  });

  app.post('/api/platform-admin/logout', (req: Request, res: Response) => {
    revokePlatformAdminToken(extractBearerToken(req));
    res.json({ ok: true });
  });

  app.get('/api/platform-admin/overview', requirePlatformAdmin, async (req: PlatformAdminRequest, res: Response) => {
    try {
      const overview = await getPlatformOverview(req.platformAdmin?.email);
      res.json(overview);
    } catch (error) {
      const errObj = error as { step?: string; pgCode?: string; code?: string; cause?: { code?: string } };
      const step = String(errObj?.step || 'OVERVIEW').replace(/[^A-Z_]/g, '');
      const code = String(errObj?.pgCode || errObj?.cause?.code || errObj?.code || 'ERR').replace(/[^A-Z0-9_]/g, '');
      console.error('GET /api/platform-admin/overview error:', { step, code, error });
      res.status(500).json({ error: `No se pudo cargar el panel de planes (${step}-${code}).` });
    }
  });

  app.patch(
    '/api/platform-admin/companies/:id/plan',
    requirePlatformAdmin,
    async (req: PlatformAdminRequest, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'ID de empresa inválido.' });
        return;
      }
      try {
        const body = req.body || {};
        const result = await updateCompanyPlanAndModules(id, {
          planId: body.planId,
          cicloFacturacion: body.cicloFacturacion,
          estadoPago: body.estadoPago,
          fechaVencimiento: body.fechaVencimiento,
          fechaFinPrueba: body.fechaFinPrueba,
          trialDays: body.trialDays,
          tarifaMensual: body.tarifaMensual,
          motivoSuspension: body.motivoSuspension,
          addonInventarios: body.addonInventarios,
          addonContabilidad: body.addonContabilidad,
          maxRucs: body.maxRucs,
          modulosOverride: body.modulosOverride,
          notasAdmin: body.notasAdmin,
          updatedBy: req.platformAdmin!.email,
        });
        if (!result.ok) {
          res.status(result.status).json({ error: result.error });
          return;
        }
        res.json({
          ok: true,
          planConfig: result.planConfig,
          revokedSessions: result.revokedSessions,
        });
      } catch (error) {
        const errObj = error as { step?: string; pgCode?: string; code?: string; cause?: { code?: string } };
        const step = String(errObj?.step || 'CO_PLAN').replace(/[^A-Z_]/g, '');
        const code = String(errObj?.pgCode || errObj?.cause?.code || errObj?.code || 'ERR').replace(/[^A-Z0-9_]/g, '');
        console.error('PATCH /api/platform-admin/companies/:id/plan error:', { step, code, error });
        res.status(500).json({ error: `No se pudo actualizar el plan de la empresa (${step}-${code}).` });
      }
    }
  );

  app.patch(
    '/api/platform-admin/users/:id/plan',
    requirePlatformAdmin,
    async (req: PlatformAdminRequest, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'ID de usuario inválido.' });
        return;
      }
      try {
        const body = req.body || {};
        const result = await updateUserPlanAdmin(id, {
          planId: body.planId,
          cicloFacturacion: body.cicloFacturacion,
          estadoPago: body.estadoPago,
          fechaVencimiento: body.fechaVencimiento,
          fechaFinPrueba: body.fechaFinPrueba,
          trialDays: body.trialDays,
          tarifaMensual: body.tarifaMensual,
          motivoSuspension: body.motivoSuspension,
          addonInventarios: body.addonInventarios,
          addonContabilidad: body.addonContabilidad,
          maxRucs: body.maxRucs,
          modulosOverride: body.modulosOverride,
          notasAdmin: body.notasAdmin,
          updatedBy: req.platformAdmin!.email,
        });
        if (!result.ok) {
          res.status(result.status).json({ error: result.error });
          return;
        }
        res.json({ ok: true, planConfig: result.planConfig });
      } catch (error) {
        const errObj = error as { step?: string; pgCode?: string; code?: string; cause?: { code?: string } };
        const step = String(errObj?.step || 'USER_PLAN').replace(/[^A-Z_]/g, '');
        const code = String(errObj?.pgCode || errObj?.cause?.code || errObj?.code || 'ERR').replace(/[^A-Z0-9_]/g, '');
        console.error('PATCH /api/platform-admin/users/:id/plan error:', { step, code, error });
        res.status(500).json({ error: `No se pudo actualizar el plan del usuario (${step}-${code}).` });
      }
    }
  );

  app.delete(
    '/api/platform-admin/users/:id',
    requirePlatformAdmin,
    async (req: PlatformAdminRequest, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'ID de usuario inválido.' });
        return;
      }
      try {
        const result = await deleteUnusedUserAdmin(id, req.platformAdmin?.email ?? null);
        if (!result.ok) {
          res.status(result.status).json({ error: result.error });
          return;
        }
        res.json({ ok: true, deletedEmail: result.deletedEmail });
      } catch (error) {
        const errObj = error as { step?: string; pgCode?: string; code?: string; cause?: { code?: string } };
        const step = String(errObj?.step || 'DEL_USER').replace(/[^A-Z_]/g, '');
        const code = String(errObj?.pgCode || errObj?.cause?.code || errObj?.code || 'ERR').replace(/[^A-Z0-9_]/g, '');
        console.error('DELETE /api/platform-admin/users/:id error:', { step, code, error });
        res.status(500).json({ error: `No se pudo eliminar la cuenta de usuario (${step}-${code}).` });
      }
    }
  );

  app.get(
    '/api/platform-admin/companies/:id/diagnostics',
    requirePlatformAdmin,
    async (req: PlatformAdminRequest, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'ID de empresa inválido.' });
        return;
      }
      try {
        const diag = await getCompanyDiagnostics(id);
        if (!diag) {
          res.status(404).json({ error: 'Empresa no encontrada.' });
          return;
        }
        res.json({ diagnostics: diag });
      } catch (error) {
        console.error('GET /api/platform-admin/companies/:id/diagnostics error:', error);
        res.status(500).json({ error: 'No se pudo ejecutar el diagnóstico de la empresa.' });
      }
    }
  );

  app.post(
    '/api/platform-admin/companies/:id/revoke-sessions',
    requirePlatformAdmin,
    async (req: PlatformAdminRequest, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'ID de empresa inválido.' });
        return;
      }
      try {
        const revoked = await revokeCompanySessionsAdmin(id);
        res.json({ ok: true, revokedSessions: revoked });
      } catch (error) {
        console.error('POST /api/platform-admin/companies/:id/revoke-sessions error:', error);
        res.status(500).json({ error: 'No se pudieron restablecer las sesiones.' });
      }
    }
  );

  app.post(
    '/api/platform-admin/companies/:id/retry-sri-jobs',
    requirePlatformAdmin,
    async (req: PlatformAdminRequest, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'ID de empresa inválido.' });
        return;
      }
      try {
        const retried = await retryFailedSriJobsAdmin(id);
        res.json({ ok: true, retriedJobs: retried });
      } catch (error) {
        console.error('POST /api/platform-admin/companies/:id/retry-sri-jobs error:', error);
        res.status(500).json({ error: 'No se pudieron reintentar los envíos SRI fallidos.' });
      }
    }
  );

  app.post(
    '/api/platform-admin/companies/:id/reset-password',
    requirePlatformAdmin,
    async (req: PlatformAdminRequest, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'ID de empresa inválido.' });
        return;
      }
      try {
        const result = await resetCompanyOwnerPasswordAdmin(id, String(req.body?.newPassword || ''));
        if (!result.ok) {
          res.status(result.status).json({ error: result.error });
          return;
        }
        res.json({ ok: true, email: result.email });
      } catch (error) {
        console.error('POST /api/platform-admin/companies/:id/reset-password error:', error);
        res.status(500).json({ error: 'No se pudo asignar la contraseña temporal.' });
      }
    }
  );

  app.get(
    '/api/platform-admin/support/tickets',
    requirePlatformAdmin,
    async (_req: PlatformAdminRequest, res: Response) => {
      try {
        const tickets = await listSupportTicketsForAdmin();
        res.json({ tickets });
      } catch (error) {
        console.error('GET /api/platform-admin/support/tickets error:', error);
        res.status(500).json({ error: 'No se pudieron cargar los tickets de soporte.' });
      }
    }
  );

  app.patch(
    '/api/platform-admin/support/tickets/:id',
    requirePlatformAdmin,
    async (req: PlatformAdminRequest, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'ID de ticket inválido.' });
        return;
      }
      try {
        const updated = await updateSupportTicketStatus(id, {
          estado: typeof req.body?.estado === 'string' ? req.body.estado : undefined,
          respuestaSoporte:
            typeof req.body?.respuestaSoporte === 'string' ? req.body.respuestaSoporte : undefined,
        });
        if (!updated) {
          res.status(404).json({ error: 'Ticket no encontrado.' });
          return;
        }
        res.json({ ticket: updated });
      } catch (error) {
        const errObj = error as { step?: string; pgCode?: string; code?: string; cause?: { code?: string } };
        const step = String(errObj?.step || 'UPDATE_TICKET').replace(/[^A-Z_]/g, '');
        const code = String(errObj?.pgCode || errObj?.cause?.code || errObj?.code || 'ERR').replace(/[^A-Z0-9_]/g, '');
        console.error('PATCH /api/platform-admin/support/tickets/:id error:', { step, code, error });
        res.status(500).json({ error: `No se pudo actualizar el ticket (${step}-${code}).` });
      }
    }
  );

  app.get(
    '/api/platform-admin/bank-accounts',
    requirePlatformAdmin,
    async (_req: PlatformAdminRequest, res: Response) => {
      try {
        const accounts = await listPaymentBankAccounts();
        res.json({ accounts });
      } catch (error) {
        const errObj = error as { step?: string; pgCode?: string; code?: string; cause?: { code?: string } };
        const step = String(errObj?.step || 'LIST_BANKS').replace(/[^A-Z_]/g, '');
        const code = String(errObj?.pgCode || errObj?.cause?.code || errObj?.code || 'ERR').replace(/[^A-Z0-9_]/g, '');
        console.error('GET /api/platform-admin/bank-accounts error:', { step, code, error });
        res.status(500).json({ error: `No se pudieron cargar las cuentas bancarias (${step}-${code}).` });
      }
    }
  );

  app.put(
    '/api/platform-admin/bank-accounts',
    requirePlatformAdmin,
    async (req: PlatformAdminRequest, res: Response) => {
      const raw = req.body?.accounts;
      if (!Array.isArray(raw)) {
        res.status(400).json({ error: 'Formato inválido de cuentas bancarias.' });
        return;
      }
      try {
        const result = await savePaymentBankAccounts(raw);
        if (!result.ok) {
          res.status(result.status).json({ error: result.error });
          return;
        }
        res.json({ accounts: result.accounts });
      } catch (error) {
        const errObj = error as { step?: string; pgCode?: string; code?: string; cause?: { code?: string } };
        const step = String(errObj?.step || 'SAVE_BANKS').replace(/[^A-Z_]/g, '');
        const code = String(errObj?.pgCode || errObj?.cause?.code || errObj?.code || 'ERR').replace(/[^A-Z0-9_]/g, '');
        console.error('PUT /api/platform-admin/bank-accounts error:', { step, code, error });
        res.status(500).json({ error: `No se pudieron guardar las cuentas bancarias (${step}-${code}).` });
      }
    }
  );

  app.get(
    '/api/platform-admin/support/tickets/:id/proof',
    requirePlatformAdmin,
    async (req: PlatformAdminRequest, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'ID de ticket inválido.' });
        return;
      }
      try {
        const proof = await getTicketPaymentProof(id);
        if (!proof) {
          res.status(404).json({ error: 'No hay comprobante adjunto para esta solicitud.' });
          return;
        }
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.json({ proof });
      } catch (error) {
        console.error('GET /api/platform-admin/support/tickets/:id/proof error:', error);
        res.status(500).json({ error: 'No se pudo cargar el comprobante de pago.' });
      }
    }
  );

  app.post(
    '/api/platform-admin/support/tickets/:id/approve-activation',
    requirePlatformAdmin,
    async (req: PlatformAdminRequest, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'ID de ticket inválido.' });
        return;
      }
      try {
        const result = await approveActivationTicket(id, req.platformAdmin!.email);
        if (!result.ok) {
          res.status(result.status).json({ error: result.error });
          return;
        }
        res.json({
          ok: true,
          ticket: result.ticket,
          activatedPlan: result.activatedPlan,
        });
      } catch (error) {
        console.error('POST /api/platform-admin/support/tickets/:id/approve-activation error:', error);
        res.status(500).json({ error: 'No se pudo aprobar y habilitar el plan.' });
      }
    }
  );

  app.get(
    '/api/platform-admin/backup/export',
    requirePlatformAdmin,
    async (req: PlatformAdminRequest, res: Response) => {
      try {
        const backup = await exportFullPlatformBackup(req.platformAdmin!.email);
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.json(backup);
      } catch (error) {
        console.error('GET /api/platform-admin/backup/export error:', error);
        res.status(500).json({ error: 'No se pudo exportar el respaldo completo de la plataforma.' });
      }
    }
  );

  app.post(
    '/api/platform-admin/backup/import',
    requirePlatformAdmin,
    express.json({ limit: '50mb' }),
    async (req: PlatformAdminRequest, res: Response) => {
      try {
        const body = req.body as { confirmText?: unknown; payload?: unknown } | undefined;
        const confirmText = typeof body?.confirmText === 'string' ? body.confirmText.trim().toUpperCase() : '';
        if (confirmText !== 'IMPORTAR') {
          res.status(400).json({ error: 'Debes escribir IMPORTAR para confirmar la migración.' });
          return;
        }
        const result = await importFullPlatformBackup(body?.payload, req.platformAdmin!.email);
        res.json(result);
      } catch (error) {
        const msg = error instanceof Error ? error.message : '';
        if (msg.startsWith('BAD_BACKUP:')) {
          res.status(400).json({ error: msg.slice('BAD_BACKUP:'.length) });
          return;
        }
        console.error('POST /api/platform-admin/backup/import error:', error);
        res.status(500).json({
          error: 'No se pudo importar el respaldo completo. No se modificó ningún dato.',
        });
      }
    }
  );

  // --- Platform Admin: dead-letter SRI jobs & planes catalog ---
  app.get(
    '/api/platform-admin/sri-jobs/dead-letter',
    requirePlatformAdmin,
    async (req: PlatformAdminRequest, res: Response) => {
      try {
        const limit = Number(req.query.limit || 100);
        const items = await listDeadLetterSriJobs(undefined, Number.isFinite(limit) ? limit : 100);
        res.json({ items });
      } catch (error) {
        console.error('GET /api/platform-admin/sri-jobs/dead-letter error:', error);
        res.status(500).json({ error: 'No se pudieron consultar los trabajos SRI en dead-letter.' });
      }
    }
  );

  app.get(
    '/api/platform-admin/planes',
    requirePlatformAdmin,
    async (_req: PlatformAdminRequest, res: Response) => {
      try {
        const items = await listPlanesCatalog();
        res.json({ items });
      } catch (error) {
        console.error('GET /api/platform-admin/planes error:', error);
        res.status(500).json({ error: 'No se pudo cargar el catálogo de planes.' });
      }
    }
  );

  app.get(
    '/api/platform-admin/parametros-laborales',
    requirePlatformAdmin,
    async (_req: PlatformAdminRequest, res: Response) => {
      try {
        const items = await listParametrosLaborales();
        res.json({ items });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'No se pudieron listar los parámetros laborales.';
        res.status(500).json({ error: msg });
      }
    }
  );

  app.put(
    '/api/platform-admin/parametros-laborales',
    requirePlatformAdmin,
    async (req: PlatformAdminRequest, res: Response) => {
      try {
        const saved = await upsertParametroLaboral(req.body || {}, {
          adminEmail: req.platformAdmin?.email || 'platform-admin',
          ipAddress: req.ip || null,
          userAgent: req.get('user-agent') || null,
        });
        res.json({ item: saved });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'No se pudieron actualizar los parámetros laborales.';
        res.status(msg.includes('INVALID') ? 400 : 500).json({ error: msg });
      }
    }
  );

  app.get(
    '/api/platform-admin/audit-logs',
    requirePlatformAdmin,
    async (req: PlatformAdminRequest, res: Response) => {
      try {
        const rawFilter = String(req.query.filter || 'ALL').toUpperCase();
        const filter =
          rawFilter === 'OPERATIVOS' || rawFilter === 'HUERFANOS' ? rawFilter : 'ALL';
        const limit = Number(req.query.limit || 120);
        const data = await listGlobalAuditLogs({
          filter,
          limit: Number.isFinite(limit) ? limit : 120,
        });
        res.json(data);
      } catch (err) {
        console.error('GET /api/platform-admin/audit-logs error:', err);
        res.status(500).json({ error: 'No se pudo cargar la auditoría global.' });
      }
    }
  );

  // =========================================================================
  // --- ERP Multi-tenant Routes (/api/erp/*) ---
  // Strictly isolated by req.authSession!.rucAccountId (NEVER client input!)
  // =========================================================================

  const erpErrorStatus = (msg: string): number => {
    if (
      msg.includes('PERIODO_CERRADO') ||
      msg.includes('CONCILIACION_CERRADA') ||
      msg.includes('MOVIMIENTO_CONCILIADO_EN_USO') ||
      msg.includes('ASIENTO_DESCUADRADO') ||
      msg.includes('ASIENTO_DESBALANCEADO') ||
      msg.includes('PARTIDA_DOBLE_DESBALANCEADA') ||
      msg.includes('PARTIDA_DOBLE_CABECERA_DIVERGENTE') ||
      msg.includes('ASIENTO_NO_ES_BORRADOR') ||
      msg.includes('SOBREPAGO_RECHAZADO') ||
      msg.includes('AUDIT_LOG_INMUTABLE')
    ) {
      return 409;
    }
    if (msg.includes('NO_ENCONTRAD')) return 404;
    if (msg.includes('INVALID') || msg.includes('REQUERID') || msg.includes('SIN_EMPLEADOS')) return 400;
    return 500;
  };

  const sendErpError = (res: Response, err: unknown, msg: string): void => {
    const errObj = err as { code?: string; cause?: { code?: string; message?: string } };
    const pgCode = String(errObj?.cause?.code || errObj?.code || '');
    const causeMsg = String(errObj?.cause?.message || '');
    const isMissingSchema =
      pgCode === '42P01' ||
      pgCode === '42703' ||
      /relation\s+"?[^"]+"?\s+does not exist|column\s+"?[^"]+"?\s+does not exist/i.test(
        `${msg} ${causeMsg}`
      );
    if (isMissingSchema) {
      console.error('ERP missing schema object:', { pgCode, causeMsg: causeMsg || msg });
      res.status(503).json({
        error:
          'Este módulo aún requiere ejecutar las migraciones ERP en la base de datos de producción (ver drizzle/migrations/PRODUCTION_RELEASE_CHECKLIST.md).',
        code: 'ERP_MIGRATION_REQUIRED',
      });
      return;
    }
    const looksLikeRawSql =
      /Failed query:|select\s+"|insert into\s+"|update\s+"|delete from\s+"/i.test(msg);
    if (looksLikeRawSql) {
      console.error('ERP SQL error:', { pgCode, msg: causeMsg || msg });
      res.status(500).json({
        error: 'No se pudo completar la operación en base de datos. Intenta nuevamente más tarde.',
      });
      return;
    }
    res.status(erpErrorStatus(msg)).json({ error: msg });
  };

  // --- Contabilidad & Períodos ---
  app.get('/api/erp/plan-cuentas', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const rucAccountId = req.authSession!.rucAccountId;
      await ensurePlanCuentasSeeded(rucAccountId);
      const items = await listPlanCuentas(rucAccountId);
      res.json({ items });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error al cargar el plan de cuentas.';
      sendErpError(res, err, msg);
    }
  });

  app.post(
    '/api/erp/plan-cuentas',
    requireAuth,
    requireRole('OWNER', 'ADMIN', 'ACCOUNTANT'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const cuenta = await upsertCuentaContable(req.authSession!.rucAccountId, req.body || {});
        res.json({ cuenta });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'No se pudo guardar la cuenta contable.';
        sendErpError(res, err, msg);
      }
    }
  );

  app.get('/api/erp/periodos', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const items = await listPeriodosContables(req.authSession!.rucAccountId);
      res.json({ items });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudieron consultar los períodos.';
      sendErpError(res, err, msg);
    }
  });

  app.post(
    '/api/erp/periodos/estado',
    requireAuth,
    requireRole('OWNER', 'ADMIN', 'ACCOUNTANT'),
    async (req: AuthenticatedRequest, res: Response) => {
      const body = req.body || {};
      const estadoRaw = String(body.estado || '').toUpperCase();
      if (!['ABIERTO', 'CERRADO', 'CONCILIADO'].includes(estadoRaw)) {
        res.status(400).json({ error: 'Estado de período inválido (ABIERTO, CERRADO o CONCILIADO).' });
        return;
      }
      try {
        const periodo = await setPeriodoEstado({
          rucAccountId: req.authSession!.rucAccountId,
          periodoClave: String(body.periodoClave || '').trim(),
          estado: estadoRaw as 'ABIERTO' | 'CERRADO' | 'CONCILIADO',
          actorUserId: req.authSession!.userId,
          motivo: typeof body.motivo === 'string' ? body.motivo.trim() : undefined,
        });
        res.json({ periodo });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'No se pudo actualizar el estado del período.';
        sendErpError(res, err, msg);
      }
    }
  );

  app.get('/api/erp/asientos', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const items = await listAsientosContables(req.authSession!.rucAccountId, {
        desde: typeof req.query.desde === 'string' ? req.query.desde : undefined,
        hasta: typeof req.query.hasta === 'string' ? req.query.hasta : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      res.json({ items });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudieron listar los asientos.';
      sendErpError(res, err, msg);
    }
  });

  app.post(
    '/api/erp/asientos',
    requireAuth,
    requireRole('OWNER', 'ADMIN', 'ACCOUNTANT'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const result = await createAsientoContable(req.authSession!.rucAccountId, {
          ...(req.body || {}),
          createdByUserId: req.authSession!.userId,
        });
        res.status(result.duplicated ? 200 : 201).json(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'No se pudo contabilizar el asiento.';
        sendErpError(res, err, msg);
      }
    }
  );

  app.post(
    '/api/erp/asientos/:id/reversar',
    requireAuth,
    requireRole('OWNER', 'ADMIN', 'ACCOUNTANT'),
    async (req: AuthenticatedRequest, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'ID de asiento inválido.' });
        return;
      }
      try {
        const result = await reverseAsientoContable({
          rucAccountId: req.authSession!.rucAccountId,
          asientoId: id,
          actorUserId: req.authSession!.userId,
          motivo: String(req.body?.motivo || 'Reversión contable'),
        });
        res.json(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'No se pudo reversar el asiento.';
        sendErpError(res, err, msg);
      }
    }
  );

  app.post(
    '/api/erp/asientos/:id/contabilizar',
    requireAuth,
    requireRole('OWNER', 'ADMIN', 'ACCOUNTANT'),
    async (req: AuthenticatedRequest, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'ID de asiento inválido.' });
        return;
      }
      try {
        const asiento = await postBorradorAsiento(
          req.authSession!.rucAccountId,
          id,
          req.authSession!.userId
        );
        res.json({ asiento });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'No se pudo contabilizar el borrador.';
        sendErpError(res, err, msg);
      }
    }
  );

  app.get('/api/erp/contabilidad/reportes', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const reportes = await getAccountingReports(req.authSession!.rucAccountId, {
        desde: typeof req.query.desde === 'string' ? req.query.desde : undefined,
        hasta: typeof req.query.hasta === 'string' ? req.query.hasta : undefined,
      });
      res.json(reportes);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudieron calcular los reportes contables.';
      sendErpError(res, err, msg);
    }
  });

  // --- Reglas & Motor XML/ZIP -> Asientos ---
  app.get('/api/erp/reglas-contables', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const items = await listReglasContables(req.authSession!.rucAccountId);
      res.json({ items });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error al cargar reglas contables.';
      sendErpError(res, err, msg);
    }
  });

  app.post(
    '/api/erp/reglas-contables',
    requireAuth,
    requireRole('OWNER', 'ADMIN', 'ACCOUNTANT'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const regla = await upsertReglaContable(req.authSession!.rucAccountId, req.body || {});
        res.json({ regla });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'No se pudo guardar la regla contable.';
        sendErpError(res, err, msg);
      }
    }
  );

  app.delete(
    '/api/erp/reglas-contables/:id',
    requireAuth,
    requireRole('OWNER', 'ADMIN', 'ACCOUNTANT'),
    async (req: AuthenticatedRequest, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'ID inválido.' });
        return;
      }
      try {
        const ok = await deleteReglaContable(req.authSession!.rucAccountId, id);
        if (!ok) {
          res.status(404).json({ error: 'Regla no encontrada.' });
          return;
        }
        res.json({ ok: true });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'No se pudo eliminar la regla.';
        sendErpError(res, err, msg);
      }
    }
  );

  app.get('/api/erp/import-batches', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const items = await listImportBatches(req.authSession!.rucAccountId);
      res.json({ items });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error al listar lotes de importación.';
      sendErpError(res, err, msg);
    }
  });

  app.post(
    '/api/erp/import-batches/xml-asientos',
    requireAuth,
    requireRole('OWNER', 'ADMIN', 'ACCOUNTANT'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const body = req.body || {};
        const result = await previewAndCommitXmlAccountingBatch({
          rucAccountId: req.authSession!.rucAccountId,
          tipo: 'ZIP_SRI',
          nombreArchivo: String(body.nombreArchivo || 'LOTE_XML_SRI'),
          periodoClave: typeof body.periodoClave === 'string' ? body.periodoClave.trim() : undefined,
          commit: Boolean(body.commit),
          actorUserId: req.authSession!.userId,
        });
        res.json(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'No se pudo procesar el lote XML -> asientos.';
        sendErpError(res, err, msg);
      }
    }
  );

  // --- Validación Fiscal ATS / F103 / F104 ---
  app.get('/api/erp/fiscal/validar', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const periodo =
        typeof req.query.periodo === 'string' && req.query.periodo.trim()
          ? req.query.periodo.trim()
          : new Date().toISOString().slice(0, 7);
      const report = await validateFiscalComplianceForPeriod(req.authSession!.rucAccountId, periodo);
      res.json(report);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo validar cumplimiento ATS/F103/F104.';
      sendErpError(res, err, msg);
    }
  });

  // --- Cartera (CxC / CxP) ---
  app.post(
    '/api/erp/cartera/sync',
    requireAuth,
    requireRole('OWNER', 'ADMIN', 'ACCOUNTANT', 'OPERATOR'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const summary = await syncCarteraFromComprobantes(req.authSession!.rucAccountId);
        res.json(summary);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'No se pudo sincronizar cartera.';
        sendErpError(res, err, msg);
      }
    }
  );

  app.get('/api/erp/cartera', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const tipoRaw = String(req.query.tipo || '').toUpperCase();
      const tipo = tipoRaw === 'CXC' || tipoRaw === 'CXP' ? tipoRaw : undefined;
      const items = await listCuentasDocumentos(req.authSession!.rucAccountId, tipo);
      res.json({ items });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo consultar cartera.';
      sendErpError(res, err, msg);
    }
  });

  app.get('/api/erp/cartera/aging', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const tipo = String(req.query.tipo || 'CXC').toUpperCase() === 'CXP' ? 'CXP' : 'CXC';
      const corte = typeof req.query.corte === 'string' ? req.query.corte : undefined;
      const report = await getCarteraAgingReport(req.authSession!.rucAccountId, tipo, corte);
      res.json(report);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo generar antigüedad de saldos.';
      sendErpError(res, err, msg);
    }
  });

  app.post(
    '/api/erp/cartera/documentos',
    requireAuth,
    requireRole('OWNER', 'ADMIN', 'ACCOUNTANT', 'OPERATOR'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const result = await createManualCuentaDocumento(req.authSession!.rucAccountId, req.body || {});
        res.status(result.duplicated ? 200 : 201).json(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'No se pudo crear el documento de cartera.';
        sendErpError(res, err, msg);
      }
    }
  );

  app.post(
    '/api/erp/cartera/documentos/:id/pagos',
    requireAuth,
    requireRole('OWNER', 'ADMIN', 'ACCOUNTANT', 'OPERATOR'),
    async (req: AuthenticatedRequest, res: Response) => {
      const docId = Number(req.params.id);
      if (!Number.isInteger(docId) || docId <= 0) {
        res.status(400).json({ error: 'ID de documento inválido.' });
        return;
      }
      try {
        const body = req.body || {};
        const result = await applyPagoToDocumento({
          rucAccountId: req.authSession!.rucAccountId,
          cuentaDocId: docId,
          fechaPago: String(body.fechaPago || ''),
          tipoPago: body.tipoPago || 'TRANSFERENCIA',
          montoAplicado: Number(body.montoAplicado || 0),
          referencia: typeof body.referencia === 'string' ? body.referencia : undefined,
          permitirSobrepago: Boolean(body.permitirSobrepago),
          sobrepagoMotivo: typeof body.sobrepagoMotivo === 'string' ? body.sobrepagoMotivo : undefined,
          idempotencyKey: typeof body.idempotencyKey === 'string' ? body.idempotencyKey : undefined,
          generarAsiento: body.generarAsiento !== false,
          cuentaContrapartidaCodigo:
            typeof body.cuentaContrapartidaCodigo === 'string' ? body.cuentaContrapartidaCodigo : undefined,
          actorUserId: req.authSession!.userId,
        });
        res.status(result.duplicated ? 200 : 201).json(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'No se pudo aplicar el pago.';
        sendErpError(res, err, msg);
      }
    }
  );

  // --- Nómina Ecuador (bloqueado por plan en backend) ---
  const requireNominaPlan = requirePlanModule('nomina', 'Nómina IESS', ['CORPORATIVO', 'CONTADOR']);

  app.get('/api/erp/nomina/empleados', requireAuth, requireNominaPlan, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const items = await listEmpleados(req.authSession!.rucAccountId);
      res.json({ items });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudieron cargar los empleados.';
      sendErpError(res, err, msg);
    }
  });

  app.post(
    '/api/erp/nomina/empleados',
    requireAuth,
    requireNominaPlan,
    requireRole('OWNER', 'ADMIN', 'ACCOUNTANT'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const empleado = await upsertEmpleado(req.authSession!.rucAccountId, req.body || {});
        res.json({ empleado });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'No se pudo guardar el empleado.';
        sendErpError(res, err, msg);
      }
    }
  );

  app.get('/api/erp/nomina/rubros', requireAuth, requireNominaPlan, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const items = await listRubrosNomina(req.authSession!.rucAccountId);
      res.json({ items });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudieron cargar los rubros de nómina.';
      sendErpError(res, err, msg);
    }
  });

  app.get('/api/erp/nomina/roles', requireAuth, requireNominaPlan, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const items = await listRolesPago(req.authSession!.rucAccountId);
      res.json({ items });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudieron listar los roles de pago.';
      sendErpError(res, err, msg);
    }
  });

  app.get('/api/erp/nomina/roles/:id', requireAuth, requireNominaPlan, async (req: AuthenticatedRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'ID de rol inválido.' });
      return;
    }
    try {
      const rol = await getRolPagoDetalle(req.authSession!.rucAccountId, id);
      if (!rol) {
        res.status(404).json({ error: 'Rol de pagos no encontrado.' });
        return;
      }
      res.json({ rol });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error al cargar el detalle del rol.';
      sendErpError(res, err, msg);
    }
  });

  app.post(
    '/api/erp/nomina/roles/generar',
    requireAuth,
    requireNominaPlan,
    requireRole('OWNER', 'ADMIN', 'ACCOUNTANT'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const body = req.body || {};
        const result = await generateRolPago({
          rucAccountId: req.authSession!.rucAccountId,
          periodoClave: String(body.periodoClave || '').trim(),
          fechaPago: typeof body.fechaPago === 'string' ? body.fechaPago : undefined,
          sbuVigente: body.sbuVigente ? Number(body.sbuVigente) : undefined,
          novedades: body.novedades,
          contabilizar: body.contabilizar !== false,
          actorUserId: req.authSession!.userId,
        });
        res.status(result.duplicated ? 200 : 201).json(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'No se pudo generar el rol de pagos.';
        sendErpError(res, err, msg);
      }
    }
  );

  app.get('/api/erp/nomina/parametros', requireAuth, requireNominaPlan, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const anioParam = req.query.anio ? Number(req.query.anio) : undefined;
      if (anioParam && Number.isInteger(anioParam)) {
        const item = await getLaborParamsForYear(anioParam);
        res.json({ item });
        return;
      }
      const items = await listParametrosLaborales();
      res.json({ items });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudieron consultar los parámetros laborales.';
      sendErpError(res, err, msg);
    }
  });

  // --- Bancos y Conciliación Bancaria ---
  app.get('/api/erp/bancos/cuentas', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const items = await listCuentasBancarias(req.authSession!.rucAccountId);
      res.json({ items });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudieron cargar las cuentas bancarias.';
      sendErpError(res, err, msg);
    }
  });

  app.post(
    '/api/erp/bancos/cuentas',
    requireAuth,
    requireRole('OWNER', 'ADMIN', 'ACCOUNTANT'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const cuenta = await createCuentaBancaria(req.authSession!.rucAccountId, req.body || {});
        res.json({ cuenta });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'No se pudo registrar la cuenta bancaria.';
        sendErpError(res, err, msg);
      }
    }
  );

  app.get('/api/erp/bancos/cuentas/:ctaId/movimientos', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const ctaId = Number(req.params.ctaId);
    if (!Number.isInteger(ctaId) || ctaId <= 0) {
      res.status(400).json({ error: 'ID de cuenta inválido.' });
      return;
    }
    try {
      const items = await listMovimientosBancarios(
        req.authSession!.rucAccountId,
        ctaId,
        typeof req.query.periodo === 'string' ? req.query.periodo : undefined
      );
      res.json({ items });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error al consultar movimientos bancarios.';
      sendErpError(res, err, msg);
    }
  });

  app.post(
    '/api/erp/bancos/cuentas/:ctaId/extractos',
    requireAuth,
    requireRole('OWNER', 'ADMIN', 'ACCOUNTANT'),
    async (req: AuthenticatedRequest, res: Response) => {
      const ctaId = Number(req.params.ctaId);
      if (!Number.isInteger(ctaId) || ctaId <= 0) {
        res.status(400).json({ error: 'ID de cuenta bancaria inválido.' });
        return;
      }
      try {
        const body = req.body || {};
        const formato = String(body.formato || 'CSV').toUpperCase() as 'CSV' | 'XLSX' | 'OFX' | 'MANUAL';
        const movs =
          formato === 'OFX' && typeof body.ofxText === 'string'
            ? parseOfxStatementText(body.ofxText)
            : Array.isArray(body.movimientos)
              ? body.movimientos
              : [];
        const result = await importExtractoBancario({
          rucAccountId: req.authSession!.rucAccountId,
          cuentaBancariaId: ctaId,
          periodoClave: String(body.periodoClave || '').trim(),
          formato: ['CSV', 'XLSX', 'OFX', 'MANUAL'].includes(formato) ? formato : 'CSV',
          nombreArchivo: String(body.nombreArchivo || 'extracto.csv'),
          saldoInicial: body.saldoInicial !== undefined ? Number(body.saldoInicial) : undefined,
          saldoFinal: body.saldoFinal !== undefined ? Number(body.saldoFinal) : undefined,
          rawContentForHash: typeof body.ofxText === 'string' ? body.ofxText : body.rawContentForHash,
          movimientos: movs,
          actorUserId: req.authSession!.userId,
        });
        res.json(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'No se pudo importar el extracto bancario.';
        sendErpError(res, err, msg);
      }
    }
  );

  app.get('/api/erp/bancos/conciliaciones', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const ctaId = req.query.cuentaBancariaId ? Number(req.query.cuentaBancariaId) : undefined;
      const items = await listConciliacionesBancarias(req.authSession!.rucAccountId, ctaId);
      res.json({ items });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error al consultar conciliaciones.';
      sendErpError(res, err, msg);
    }
  });

  app.post(
    '/api/erp/bancos/conciliaciones/auto',
    requireAuth,
    requireRole('OWNER', 'ADMIN', 'ACCOUNTANT'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const body = req.body || {};
        const result = await runAutoConciliacionBancaria({
          rucAccountId: req.authSession!.rucAccountId,
          cuentaBancariaId: Number(body.cuentaBancariaId),
          periodoClave: String(body.periodoClave || '').trim(),
          saldoBancoReportado: Number(body.saldoBancoReportado || 0),
          actorUserId: req.authSession!.userId,
        });
        res.json(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Error al ejecutar conciliación automática.';
        sendErpError(res, err, msg);
      }
    }
  );

  app.post(
    '/api/erp/bancos/conciliaciones/:id/ajuste',
    requireAuth,
    requireRole('OWNER', 'ADMIN', 'ACCOUNTANT'),
    async (req: AuthenticatedRequest, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'ID de conciliación inválido.' });
        return;
      }
      try {
        const result = await registerBankAdjustmentAsiento({
          rucAccountId: req.authSession!.rucAccountId,
          conciliacionId: id,
          movimientoBancarioId: Number(req.body?.movimientoBancarioId),
          cuentaContrapartidaCodigo: String(req.body?.cuentaContrapartidaCodigo || '6.02.01.01'),
          actorUserId: req.authSession!.userId,
        });
        res.json(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'No se pudo registrar el ajuste bancario.';
        sendErpError(res, err, msg);
      }
    }
  );

  app.post(
    '/api/erp/bancos/conciliaciones/:id/cerrar',
    requireAuth,
    requireRole('OWNER', 'ADMIN', 'ACCOUNTANT'),
    async (req: AuthenticatedRequest, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'ID de conciliación inválido.' });
        return;
      }
      try {
        const result = await closeConciliacionBancaria({
          rucAccountId: req.authSession!.rucAccountId,
          conciliacionId: id,
          actorUserId: req.authSession!.userId,
        });
        res.json({ conciliacion: result });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'No se pudo cerrar la conciliación.';
        sendErpError(res, err, msg);
      }
    }
  );

  // --- Cuota Plan SaaS ---
  app.get('/api/erp/plan/cuota', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const cuota = await getMonthlyTicketQuotaStatus(req.authSession!.rucAccountId);
      res.json(cuota);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo consultar la cuota del plan.';
      sendErpError(res, err, msg);
    }
  });

  await ensurePlatformTables().catch((err) => {
    console.warn('Warning ensuring platform tables on boot:', err);
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (req: Request, res: Response) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'Ruta no encontrada.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const backfill = await backfillLegacyCredentialsIfPresent();
  if (
    backfill.migratedPasswords > 0 ||
    backfill.migratedCerts > 0 ||
    backfill.ensuredOwners > 0 ||
    backfill.ensuredBodegas > 0
  ) {
    console.log('Legacy credential backfill summary:', backfill);
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Sistema Contable y Facturación Ecuaservises server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((error) => {
  console.error('Failed to start Ecuaservises server:', error);
  process.exit(1);
});
