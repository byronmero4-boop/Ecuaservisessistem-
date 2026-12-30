import type { AppSection, IssuerConfig } from './sri';

export type PlanId = 'FACTURACION' | 'NEGOCIO' | 'CORPORATIVO' | 'CONTADOR';

export type SubscriptionStatus = 'ACTIVO' | 'PRUEBA' | 'PENDIENTE_PAGO' | 'SUSPENDIDO';

export type BillingCycle = 'MENSUAL' | 'ANUAL';

export const TRIAL_DAYS_DEFAULT = 7;

export interface PlanModules {
  facturas: boolean;
  notasCredito: boolean;
  guiasRemision: boolean;
  comercial: boolean;
  inventarios: boolean;
  compras: boolean;
  cruceSri: boolean;
  retenciones: boolean;
  declaracionIva: boolean;
  ats: boolean;
  contabilidad: boolean;
  cartera: boolean;
  nomina: boolean;
  reportes: boolean;
  portalMultiempresa: boolean;
}

export type PlanModuleKey = keyof PlanModules;

export interface RucPlanConfig {
  planId: PlanId;
  estadoPago: SubscriptionStatus;
  fechaActivacion?: string;
  fechaVencimiento?: string;
  fechaFinPrueba?: string;
  tarifaMensual?: number;
  cicloFacturacion?: BillingCycle;
  motivoSuspension?: string;
  addonInventarios?: boolean;
  addonContabilidad?: boolean;
  maxRucs?: number;
  managedByAccountant?: boolean;
  managedByAccountantEmail?: string;
  modulosOverride?: Partial<PlanModules>;
  notasAdmin?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export type UserPlanConfig = RucPlanConfig;

export interface PlanDefinition {
  id: PlanId;
  nombre: string;
  nombreCorto: string;
  resumen: string;
  precioMensual: number;
  precioAnual: number;
  rangoReferencia: string;
  idealPara: string;
  incluye: string[];
  defaultModules: PlanModules;
  rucsIncluidos?: number;
  precioRucAdicional?: number;
}

export const PLAN_ADDON_PRICES = {
  inventarios: 5,
  contabilidad: 15,
} as const;

export const PLAN_MODULE_LABELS: Record<PlanModuleKey, { label: string; group: string }> = {
  facturas: { label: 'Facturas electrónicas', group: 'Facturación' },
  notasCredito: { label: 'Notas de crédito', group: 'Facturación' },
  guiasRemision: { label: 'Guías de remisión (06)', group: 'Facturación' },
  comercial: { label: 'Cotizaciones / Notas de entrega', group: 'Facturación' },
  reportes: { label: 'Reportes diarios', group: 'Facturación' },
  inventarios: { label: 'Inventarios y Kardex', group: 'Operación' },
  compras: { label: 'Compras (Crédito IVA vs Gasto IR)', group: 'Tributario' },
  cruceSri: { label: 'Cruce SRI', group: 'Tributario' },
  retenciones: { label: 'Retenciones (07)', group: 'Tributario' },
  declaracionIva: { label: 'Declaración de IVA (F104)', group: 'Tributario' },
  ats: { label: 'ATS (XML)', group: 'Tributario' },
  contabilidad: { label: 'Contabilidad Completa NIIF', group: 'Corporativo' },
  cartera: { label: 'Cartera CxC / CxP', group: 'Empresas' },
  nomina: { label: 'Nómina y Talento Humano (IESS)', group: 'Empresas' },
  portalMultiempresa: { label: 'Portal de Cuentas / Multiempresa', group: 'Empresas' },
};

export const PLAN_MODULE_KEYS: PlanModuleKey[] = [
  'facturas',
  'notasCredito',
  'guiasRemision',
  'comercial',
  'reportes',
  'inventarios',
  'compras',
  'cruceSri',
  'retenciones',
  'declaracionIva',
  'ats',
  'contabilidad',
  'cartera',
  'nomina',
  'portalMultiempresa',
];

export const PLAN_CATALOG: Record<PlanId, PlanDefinition> = {
  FACTURACION: {
    id: 'FACTURACION',
    nombre: 'Plan Facturación',
    nombreCorto: 'Facturación',
    resumen: 'Emisión electrónica ágil para servicios y profesionales independientes.',
    precioMensual: 9,
    precioAnual: 89,
    rangoReferencia: '$7 – $10 / mes',
    idealPara: 'Profesionales, RIMPE Negocio Popular y pequeños servicios.',
    incluye: [
      'Facturas electrónicas y Notas de crédito',
      'Guías de remisión (06)',
      'Cotizaciones y Notas de entrega',
      'Catálogos de clientes y productos',
      'Reportes diarios de ventas y sincronización básica SRI',
    ],
    defaultModules: {
      facturas: true,
      notasCredito: true,
      guiasRemision: true,
      comercial: true,
      inventarios: false,
      compras: false,
      cruceSri: false,
      retenciones: false,
      declaracionIva: false,
      ats: false,
      contabilidad: false,
      cartera: false,
      nomina: false,
      reportes: true,
      portalMultiempresa: false,
    },
  },
  NEGOCIO: {
    id: 'NEGOCIO',
    nombre: 'Plan Tributario / Negocio',
    nombreCorto: 'Negocio',
    resumen: 'Control operativo e impuestos SRI completos para pymes y comercios.',
    precioMensual: 18,
    precioAnual: 179,
    rangoReferencia: '$15 – $22 / mes',
    idealPara: 'Comercios, ferreterías, farmacias y personas obligadas a llevar registros.',
    incluye: [
      'Todo lo del Plan Facturación',
      'Inventarios y Kardex valorizado',
      'Compras físicas y digitales (Crédito IVA vs Gasto IR)',
      'Retenciones (07) y Cruce SRI',
      'Declaración de IVA (F104) y generación de ATS (XML)',
    ],
    defaultModules: {
      facturas: true,
      notasCredito: true,
      guiasRemision: true,
      comercial: true,
      inventarios: true,
      compras: true,
      cruceSri: true,
      retenciones: true,
      declaracionIva: true,
      ats: true,
      contabilidad: false,
      cartera: true,
      nomina: false,
      reportes: true,
      portalMultiempresa: false,
    },
  },
  CORPORATIVO: {
    id: 'CORPORATIVO',
    nombre: 'Plan Corporativo NIIF',
    nombreCorto: 'Corporativo NIIF',
    resumen: 'ERP contable integral con estados financieros bajo NIIF para sociedades.',
    precioMensual: 35,
    precioAnual: 349,
    rangoReferencia: '$29 – $45 / mes',
    idealPara: 'Compañías S.A., Ltda., SAS y personas jurídicas obligadas a contabilidad.',
    incluye: [
      'Todo lo del Plan Tributario / Negocio',
      'Contabilidad Completa NIIF (Partida doble)',
      'Libro Diario, Mayor y Balance de Comprobación',
      'Conciliación Bancaria con importación CSV',
      'Balance General, Estado de Resultados, Flujo de Efectivo e Indicadores',
      'Nómina y Talento Humano (IESS, roles y provisiones)',
    ],
    defaultModules: {
      facturas: true,
      notasCredito: true,
      guiasRemision: true,
      comercial: true,
      inventarios: true,
      compras: true,
      cruceSri: true,
      retenciones: true,
      declaracionIva: true,
      ats: true,
      contabilidad: true,
      cartera: true,
      nomina: true,
      reportes: true,
      portalMultiempresa: false,
    },
  },
  CONTADOR: {
    id: 'CONTADOR',
    nombre: 'Plan Contador / Multiempresa',
    nombreCorto: 'Contador',
    resumen: 'Gestión centralizada de múltiples RUCs con semaforización y alertas SRI.',
    precioMensual: 29,
    precioAnual: 290,
    rangoReferencia: '$25 – $35 / mes base',
    rucsIncluidos: 5,
    precioRucAdicional: 6,
    idealPara: 'Estudios contables, contadores independientes y grupos empresariales.',
    incluye: [
      'Portal Multiempresa (incluye hasta 5 RUCs base)',
      'Semaforización y alertas de vencimientos SRI por empresa',
      'Gestión de accesos y roles por empresa',
      'Módulos tributarios según el plan asignado a cada RUC',
      'Add-on opcional: +$6/mes por RUC adicional',
    ],
    defaultModules: {
      facturas: true,
      notasCredito: true,
      guiasRemision: true,
      comercial: true,
      inventarios: true,
      compras: true,
      cruceSri: true,
      retenciones: true,
      declaracionIva: true,
      ats: true,
      contabilidad: true,
      cartera: true,
      nomina: true,
      reportes: true,
      portalMultiempresa: true,
    },
  },
};

export const PLAN_ORDER: PlanId[] = ['FACTURACION', 'NEGOCIO', 'CORPORATIVO', 'CONTADOR'];

export const SUBSCRIPTION_STATUS_META: Record<
  SubscriptionStatus,
  { label: string; badgeClass: string; textClass: string }
> = {
  ACTIVO: {
    label: 'Activo',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    textClass: 'text-emerald-700',
  },
  PRUEBA: {
    label: 'Prueba (7 días)',
    badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
    textClass: 'text-blue-700',
  },
  PENDIENTE_PAGO: {
    label: 'Pendiente de pago',
    badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',
    textClass: 'text-amber-700',
  },
  SUSPENDIDO: {
    label: 'Suspendido por pago',
    badgeClass: 'bg-red-50 text-red-700 border-red-200',
    textClass: 'text-red-700',
  },
};

export interface ResolvedPlan {
  hasExplicitPlan: boolean;
  planId: PlanId;
  planName: string;
  planShortName: string;
  estadoPago: SubscriptionStatus;
  cicloFacturacion: BillingCycle;
  tarifaMensual: number;
  fechaActivacion?: string;
  fechaVencimiento?: string;
  fechaFinPrueba?: string;
  diasRestantesPrueba?: number;
  pruebaExpirada?: boolean;
  motivoSuspension?: string;
  addonInventarios: boolean;
  addonContabilidad: boolean;
  maxRucs?: number;
  managedByAccountant?: boolean;
  managedByAccountantEmail?: string;
  assignedTierName?: string;
  modules: PlanModules;
}

export function isValidPlanId(value: unknown): value is PlanId {
  return value === 'FACTURACION' || value === 'NEGOCIO' || value === 'CORPORATIVO' || value === 'CONTADOR';
}

export function isValidSubscriptionStatus(value: unknown): value is SubscriptionStatus {
  return (
    value === 'ACTIVO' ||
    value === 'PRUEBA' ||
    value === 'PENDIENTE_PAGO' ||
    value === 'SUSPENDIDO'
  );
}

export function isValidBillingCycle(value: unknown): value is BillingCycle {
  return value === 'MENSUAL' || value === 'ANUAL';
}

export function todayISODate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function computeFutureDateISO(daysFromNow: number, baseIso?: string): string {
  const cleanBase = typeof baseIso === 'string' && /^\d{4}-\d{2}-\d{2}/.test(baseIso.trim())
    ? `${baseIso.trim().slice(0, 10)}T00:00:00.000Z`
    : undefined;
  const parsed = cleanBase ? new Date(cleanBase) : new Date();
  const d = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  d.setUTCDate(d.getUTCDate() + Math.max(0, Math.round(daysFromNow)));
  return d.toISOString().slice(0, 10);
}

export function computeTrialDaysRemaining(fechaFinPrueba?: string): number | undefined {
  if (!fechaFinPrueba) return undefined;
  const clean = fechaFinPrueba.slice(0, 10);
  const end = new Date(`${clean}T23:59:59.999Z`);
  if (Number.isNaN(end.getTime())) return undefined;
  const diffMs = end.getTime() - Date.now();
  return Math.ceil(diffMs / (1000 * 60 * 60 * 24));
}

export function computeSuggestedMonthlyPrice(config: {
  planId: PlanId;
  addonInventarios?: boolean;
  addonContabilidad?: boolean;
}): number {
  const def = PLAN_CATALOG[config.planId] ?? PLAN_CATALOG.NEGOCIO;
  let total = def.precioMensual;
  if (config.addonInventarios && !def.defaultModules.inventarios) {
    total += PLAN_ADDON_PRICES.inventarios;
  }
  if (config.addonContabilidad && !def.defaultModules.contabilidad) {
    total += PLAN_ADDON_PRICES.contabilidad;
  }
  return total;
}

export function computeSuggestedPrice(config: {
  planId: PlanId;
  cicloFacturacion?: BillingCycle;
  addonInventarios?: boolean;
  addonContabilidad?: boolean;
}): number {
  const def = PLAN_CATALOG[config.planId] ?? PLAN_CATALOG.NEGOCIO;
  if (config.cicloFacturacion === 'ANUAL') {
    let total = def.precioAnual;
    if (config.addonInventarios && !def.defaultModules.inventarios) {
      total += PLAN_ADDON_PRICES.inventarios * 10;
    }
    if (config.addonContabilidad && !def.defaultModules.contabilidad) {
      total += PLAN_ADDON_PRICES.contabilidad * 10;
    }
    return total;
  }
  return computeSuggestedMonthlyPrice(config);
}

/**
 * Resolves effective plan permissions for an issuer.
 * Backward compatible: existing RUCs without an explicit `planConfig` remain
 * active and retain their current modules (`llevaInventario` / `contabilidadCompleta`)
 * so no existing client loses access after deployment.
 */
export function resolveEffectivePlan(issuer: Partial<IssuerConfig> | null | undefined): ResolvedPlan {
  const cfg = issuer?.planConfig;
  if (!cfg || !isValidPlanId(cfg.planId)) {
    const inferredPlanId: PlanId = issuer?.contabilidadCompleta ? 'CORPORATIVO' : 'NEGOCIO';
    const def = PLAN_CATALOG[inferredPlanId];
    return {
      hasExplicitPlan: false,
      planId: inferredPlanId,
      planName: def.nombre,
      planShortName: def.nombreCorto,
      estadoPago: 'ACTIVO',
      cicloFacturacion: 'MENSUAL',
      tarifaMensual: def.precioMensual,
      addonInventarios: false,
      addonContabilidad: false,
      modules: {
        facturas: true,
        notasCredito: true,
        guiasRemision: true,
        comercial: true,
        inventarios: issuer?.llevaInventario !== false,
        compras: true,
        cruceSri: true,
        retenciones: true,
        declaracionIva: true,
        ats: true,
        contabilidad: issuer?.contabilidadCompleta === true,
        cartera: true,
        nomina: issuer?.contabilidadCompleta === true,
        reportes: true,
        portalMultiempresa: false,
      },
    };
  }

  const def = PLAN_CATALOG[cfg.planId];
  const addonInventarios = Boolean(cfg.addonInventarios);
  const addonContabilidad = Boolean(cfg.addonContabilidad);

  const modules: PlanModules = {
    ...def.defaultModules,
    ...(addonInventarios ? { inventarios: true } : {}),
    ...(addonContabilidad ? { contabilidad: true } : {}),
    ...(cfg.modulosOverride ?? {}),
  };

  // Respect taxpayer's explicit opt-out for inventory/accounting when the plan allows them
  if (
    cfg.modulosOverride?.inventarios === undefined &&
    issuer?.llevaInventario === false &&
    !addonInventarios
  ) {
    modules.inventarios = false;
  }
  if (
    cfg.modulosOverride?.contabilidad === undefined &&
    issuer?.contabilidadCompleta === false &&
    !addonContabilidad
  ) {
    modules.contabilidad = false;
  }

  const cicloFacturacion: BillingCycle = isValidBillingCycle(cfg.cicloFacturacion)
    ? cfg.cicloFacturacion
    : 'MENSUAL';

  const tarifaMensual =
    typeof cfg.tarifaMensual === 'number' && Number.isFinite(cfg.tarifaMensual) && cfg.tarifaMensual >= 0
      ? cfg.tarifaMensual
      : computeSuggestedPrice({
          planId: cfg.planId,
          cicloFacturacion,
          addonInventarios,
          addonContabilidad,
        });

  const rawStatus: SubscriptionStatus = isValidSubscriptionStatus(cfg.estadoPago)
    ? cfg.estadoPago
    : 'ACTIVO';
  const isTrial = rawStatus === 'PRUEBA';
  const diasRestantesPrueba = isTrial ? computeTrialDaysRemaining(cfg.fechaFinPrueba) : undefined;
  const pruebaExpirada =
    isTrial && diasRestantesPrueba !== undefined && diasRestantesPrueba <= 0;
  const effectiveStatus: SubscriptionStatus = pruebaExpirada ? 'SUSPENDIDO' : rawStatus;
  const effectiveMotivo = pruebaExpirada
    ? `Tu periodo de prueba de ${TRIAL_DAYS_DEFAULT} días ha finalizado. Sube tu comprobante de pago para habilitar el sistema.`
    : cfg.motivoSuspension;

  const managedByAccountant = Boolean(cfg.managedByAccountant);

  return {
    hasExplicitPlan: true,
    planId: cfg.planId,
    planName: managedByAccountant ? 'Plan Contador' : def.nombre,
    planShortName: managedByAccountant ? 'Plan Contador' : def.nombreCorto,
    assignedTierName: def.nombreCorto,
    managedByAccountant,
    ...(cfg.managedByAccountantEmail
      ? { managedByAccountantEmail: cfg.managedByAccountantEmail }
      : {}),
    estadoPago: effectiveStatus,
    cicloFacturacion,
    tarifaMensual: managedByAccountant ? 0 : tarifaMensual,
    ...(!isTrial && cfg.fechaActivacion ? { fechaActivacion: cfg.fechaActivacion } : {}),
    fechaVencimiento: cfg.fechaVencimiento,
    fechaFinPrueba: isTrial ? cfg.fechaFinPrueba : undefined,
    diasRestantesPrueba,
    pruebaExpirada,
    motivoSuspension: effectiveMotivo,
    addonInventarios,
    addonContabilidad,
    ...(typeof cfg.maxRucs === 'number' && cfg.maxRucs > 0
      ? { maxRucs: Math.round(cfg.maxRucs) }
      : cfg.planId === 'CONTADOR'
        ? { maxRucs: def.rucsIncluidos ?? 5 }
        : {}),
    modules,
  };
}

/** Default explicit plan assigned to every newly registered RUC or accountant (7-day free trial). */
export function buildDefaultNewAccountPlanConfig(
  planId: PlanId = 'FACTURACION',
  trialDays: number = TRIAL_DAYS_DEFAULT
): RucPlanConfig {
  const def = PLAN_CATALOG[planId] ?? PLAN_CATALOG.FACTURACION;
  return {
    planId: def.id,
    estadoPago: 'PRUEBA',
    fechaFinPrueba: computeFutureDateISO(trialDays),
    tarifaMensual: def.precioMensual,
    addonInventarios: false,
    addonContabilidad: false,
    updatedAt: new Date().toISOString(),
    updatedBy: 'registro',
  };
}

/** Resolves plan info for a standalone registered user (e.g. Contador without linked companies yet). */
export function resolveUserPlan(
  cfg: UserPlanConfig | null | undefined,
  options?: { isAccountant?: boolean; createdAt?: string }
): ResolvedPlan {
  const fallbackPlanId: PlanId = options?.isAccountant ? 'CONTADOR' : 'FACTURACION';
  if (!cfg || !isValidPlanId(cfg.planId)) {
    const def = PLAN_CATALOG[fallbackPlanId];
    let estadoPago: SubscriptionStatus = 'PENDIENTE_PAGO';
    let fechaFinPrueba: string | undefined;
    let diasRestantesPrueba: number | undefined;
    let pruebaExpirada: boolean | undefined;
    let motivoSuspension: string | undefined;

    if (options?.createdAt) {
      const createdMs = new Date(options.createdAt).getTime();
      if (Number.isFinite(createdMs)) {
        const trialEndIso = new Date(createdMs + TRIAL_DAYS_DEFAULT * 24 * 60 * 60 * 1000)
          .toISOString()
          .slice(0, 10);
        const rawDays = computeTrialDaysRemaining(trialEndIso);
        fechaFinPrueba = trialEndIso;
        if (rawDays !== undefined && rawDays > 0) {
          estadoPago = 'PRUEBA';
          diasRestantesPrueba = Math.min(TRIAL_DAYS_DEFAULT, rawDays);
          pruebaExpirada = false;
        } else {
          estadoPago = 'PENDIENTE_PAGO';
          diasRestantesPrueba = 0;
          pruebaExpirada = true;
          motivoSuspension = `Tu periodo de prueba de ${TRIAL_DAYS_DEFAULT} días ha finalizado. Sube tu comprobante de pago para habilitar el sistema.`;
        }
      }
    }

    return {
      hasExplicitPlan: false,
      planId: fallbackPlanId,
      planName: def.nombre,
      planShortName: def.nombreCorto,
      estadoPago,
      cicloFacturacion: 'MENSUAL',
      tarifaMensual: def.precioMensual,
      ...(fechaFinPrueba ? { fechaFinPrueba } : {}),
      ...(diasRestantesPrueba !== undefined ? { diasRestantesPrueba } : {}),
      ...(pruebaExpirada !== undefined ? { pruebaExpirada } : {}),
      ...(motivoSuspension ? { motivoSuspension } : {}),
      addonInventarios: false,
      addonContabilidad: false,
      ...(fallbackPlanId === 'CONTADOR' ? { maxRucs: def.rucsIncluidos ?? 5 } : {}),
      modules: { ...def.defaultModules },
    };
  }
  return resolveEffectivePlan({ planConfig: cfg });
}

/**
 * Checks whether a taxpayer is allowed to have a given optional module enabled
 * based strictly on their assigned plan / add-on / admin override.
 * Taxpayers can never self-upgrade to modules outside their plan.
 */
export function isModulePermittedByPlan(
  moduleKey: PlanModuleKey,
  issuer: Partial<IssuerConfig> | null | undefined
): boolean {
  const cfg = issuer?.planConfig;
  if (!cfg || !isValidPlanId(cfg.planId)) {
    // Legacy accounts without an explicit plan: do not allow self-enabling NIIF
    // if it wasn't already enabled, and keep inventory only if already enabled.
    if (moduleKey === 'contabilidad') return issuer?.contabilidadCompleta === true;
    if (moduleKey === 'inventarios') return issuer?.llevaInventario !== false;
    return true;
  }
  const def = PLAN_CATALOG[cfg.planId];
  const overrideVal = cfg.modulosOverride?.[moduleKey];
  if (typeof overrideVal === 'boolean') return overrideVal;
  if (moduleKey === 'inventarios' && cfg.addonInventarios) return true;
  if (moduleKey === 'contabilidad' && cfg.addonContabilidad) return true;
  return Boolean(def.defaultModules[moduleKey]);
}

export function isSectionAllowedByPlan(
  section: AppSection,
  issuer: Partial<IssuerConfig> | null | undefined
): boolean {
  const { modules } = resolveEffectivePlan(issuer);
  switch (section) {
    case 'resumen':
    case 'catalogos':
    case 'configuracion':
      return true;
    case 'facturas':
      return modules.facturas;
    case 'notas-credito':
      return modules.notasCredito;
    case 'guias-remision':
      return modules.guiasRemision;
    case 'comercial':
      return modules.comercial;
    case 'inventarios':
      return modules.inventarios;
    case 'compras':
      return modules.compras;
    case 'cruce-sri':
      return modules.cruceSri;
    case 'retenciones':
      return modules.retenciones;
    case 'declaracion-iva':
      return modules.declaracionIva;
    case 'ats':
      return modules.ats;
    case 'contabilidad':
      return modules.contabilidad;
    case 'cartera':
      return modules.cartera;
    case 'nomina':
      return modules.nomina;
    case 'portal-multiempresa':
      return modules.portalMultiempresa;
    case 'reportes':
      return modules.reportes;
    default:
      return true;
  }
}
