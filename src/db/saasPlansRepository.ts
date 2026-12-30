import { and, asc, eq, gte, sql } from 'drizzle-orm';
import { db } from './index.ts';
import { planes, platformSupportTickets, suscripcionesRuc } from './schema.ts';
import { PLAN_CATALOG, type PlanId, type PlanModules, resolveEffectivePlan } from '../types/plans.ts';
import { rucAccounts } from './schema.ts';

export async function listPlanesCatalog() {
  const rows = await db.select().from(planes).where(eq(planes.activo, true)).orderBy(asc(planes.precioMensual));
  return rows.map((p) => ({
    ...p,
    precioMensual: Number(p.precioMensual),
    precioAnual: Number(p.precioAnual),
  }));
}

export async function ensureSuscripcionRuc(rucAccountId: number) {
  const [existing] = await db
    .select()
    .from(suscripcionesRuc)
    .where(eq(suscripcionesRuc.rucAccountId, rucAccountId))
    .limit(1);
  if (existing) return existing;

  const [account] = await db
    .select({ issuerConfig: rucAccounts.issuerConfig })
    .from(rucAccounts)
    .where(eq(rucAccounts.id, rucAccountId))
    .limit(1);
  const resolved = resolveEffectivePlan(account?.issuerConfig);
  const planDef = PLAN_CATALOG[resolved.planId] || PLAN_CATALOG.FACTURACION;

  const [planRow] = await db.select().from(planes).where(eq(planes.id, resolved.planId)).limit(1);
  const cuotaTicketsMes = planRow?.cuotaTicketsMes ?? 15;
  const maxRucs = resolved.maxRucs ?? planRow?.maxRucsBase ?? planDef.rucsIncluidos ?? 1;

  const [created] = await db
    .insert(suscripcionesRuc)
    .values({
      rucAccountId,
      planId: planRow?.id || 'FACTURACION',
      estado: resolved.estadoPago,
      ciclo: resolved.cicloFacturacion,
      maxRucs,
      cuotaTicketsMes,
      tarifaMensual: String(resolved.tarifaMensual ?? planDef.precioMensual),
      fechaInicio: resolved.fechaActivacion || null,
      fechaFinPrueba: resolved.fechaFinPrueba || null,
      fechaVencimiento: resolved.fechaVencimiento || null,
      updatedBy: 'sync',
    })
    .onConflictDoNothing()
    .returning();

  if (created) return created;
  const [refetched] = await db
    .select()
    .from(suscripcionesRuc)
    .where(eq(suscripcionesRuc.rucAccountId, rucAccountId))
    .limit(1);
  return refetched;
}

export async function syncSuscripcionRucPlan(params: {
  rucAccountId: number;
  planId: string;
  estado: string;
  ciclo: string;
  maxRucs?: number;
  cuotaTicketsMes?: number;
  tarifaMensual?: number;
  fechaInicio?: string | null;
  fechaFinPrueba?: string | null;
  fechaVencimiento?: string | null;
  updatedBy?: string;
}) {
  const [planRow] = await db.select().from(planes).where(eq(planes.id, params.planId)).limit(1);
  const safePlanId = planRow?.id || 'FACTURACION';
  const maxRucs = Math.max(1, params.maxRucs ?? planRow?.maxRucsBase ?? 1);
  const cuota = Math.max(0, params.cuotaTicketsMes ?? planRow?.cuotaTicketsMes ?? 10);

  const [saved] = await db
    .insert(suscripcionesRuc)
    .values({
      rucAccountId: params.rucAccountId,
      planId: safePlanId,
      estado: params.estado,
      ciclo: params.ciclo,
      maxRucs,
      cuotaTicketsMes: cuota,
      tarifaMensual: String(Number(params.tarifaMensual ?? planRow?.precioMensual ?? 0).toFixed(2)),
      fechaInicio: params.fechaInicio || null,
      fechaFinPrueba: params.fechaFinPrueba || null,
      fechaVencimiento: params.fechaVencimiento || null,
      updatedBy: params.updatedBy || 'admin',
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: suscripcionesRuc.rucAccountId,
      set: {
        planId: safePlanId,
        estado: params.estado,
        ciclo: params.ciclo,
        maxRucs,
        cuotaTicketsMes: cuota,
        tarifaMensual: String(Number(params.tarifaMensual ?? planRow?.precioMensual ?? 0).toFixed(2)),
        fechaInicio: params.fechaInicio || null,
        fechaFinPrueba: params.fechaFinPrueba || null,
        fechaVencimiento: params.fechaVencimiento || null,
        updatedBy: params.updatedBy || 'admin',
        updatedAt: new Date(),
      },
    })
    .returning();
  return saved;
}

export async function getMonthlyTicketQuotaStatus(rucAccountId: number) {
  const sub = await ensureSuscripcionRuc(rucAccountId);
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);

  const res = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(platformSupportTickets)
    .where(
      and(
        eq(platformSupportTickets.rucAccountId, rucAccountId),
        gte(platformSupportTickets.createdAt, monthStart)
      )
    );

  const usadosMes = res[0]?.count ?? 0;
  const limiteMes = sub?.cuotaTicketsMes ?? 5;
  return {
    planId: sub?.planId || 'FACTURACION',
    maxRucs: sub?.maxRucs ?? 1,
    limiteMes,
    usadosMes,
    restantesMes: Math.max(0, limiteMes - usadosMes),
    permitido: usadosMes < limiteMes,
  };
}

/**
 * Resolves authoritative plan permissions directly from PostgreSQL combining
 * `planes.modulos_default_json` + `suscripciones_ruc` + explicit `modulosOverride`
 * / add-ons stored in `ruc_accounts.issuer_config.planConfig`.
 */
export async function getTenantEffectivePlanFromDb(rucAccountId: number): Promise<{
  planId: PlanId;
  estadoPago: string;
  isDemo: boolean;
  modules: PlanModules;
} | null> {
  const [account] = await db
    .select({
      issuerConfig: rucAccounts.issuerConfig,
      isDemo: rucAccounts.isDemo,
    })
    .from(rucAccounts)
    .where(eq(rucAccounts.id, rucAccountId))
    .limit(1);
  if (!account) return null;

  const resolved = resolveEffectivePlan(account.issuerConfig);
  let effectivePlanId: PlanId = resolved.planId;
  let effectiveEstado = resolved.estadoPago;
  let dbModules: Partial<PlanModules> = {};

  try {
    const [sub] = await db
      .select({ planId: suscripcionesRuc.planId, estado: suscripcionesRuc.estado })
      .from(suscripcionesRuc)
      .where(eq(suscripcionesRuc.rucAccountId, rucAccountId))
      .limit(1);
    if (sub && sub.planId in PLAN_CATALOG) {
      effectivePlanId = sub.planId as PlanId;
      if (sub.estado) effectiveEstado = sub.estado as typeof effectiveEstado;
    }
    const [planRow] = await db
      .select({ modulosDefaultJson: planes.modulosDefaultJson })
      .from(planes)
      .where(eq(planes.id, effectivePlanId))
      .limit(1);
    if (planRow?.modulosDefaultJson && typeof planRow.modulosDefaultJson === 'object') {
      dbModules = planRow.modulosDefaultJson as Partial<PlanModules>;
    }
  } catch {
    // Fallback cleanly to catalog defaults if optional table missing
  }

  const baseModules = PLAN_CATALOG[effectivePlanId]?.defaultModules ?? PLAN_CATALOG.FACTURACION.defaultModules;
  const override = account.issuerConfig?.planConfig?.modulosOverride ?? {};
  const modules: PlanModules = {
    ...baseModules,
    ...dbModules,
    ...(resolved.addonInventarios ? { inventarios: true } : {}),
    ...(resolved.addonContabilidad ? { contabilidad: true } : {}),
    ...override,
  };

  return {
    planId: effectivePlanId,
    estadoPago: effectiveEstado,
    isDemo: Boolean(account.isDemo),
    modules,
  };
}

