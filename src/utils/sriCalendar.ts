export interface SriObligationConfirmation {
  presentedAt: string;
  markedByName?: string;
}

export interface SriCalendarCompanyInput {
  rucAccountId: number;
  ruc: string;
  razonSocial: string;
  nombreComercial: string;
  obligadoContabilidad?: 'SI' | 'NO';
  contribuyenteEspecial?: string;
  agenteRetencion?: string;
  contribuyenteRimpe?: string;
  obligacionesTributarias?: string[];
  obligacionesCumplidas?: Record<string, SriObligationConfirmation>;
}

export type SriObligationCode =
  | 'IVA_MENSUAL'
  | 'IVA_SEMESTRAL'
  | 'RETENCION_IR'
  | 'ATS'
  | 'ATS_SEMESTRAL'
  | 'ICE'
  | 'RDEP'
  | 'AGP'
  | 'APS'
  | 'ADI'
  | 'RENTA_ANUAL';

export type SriObligationCategory = 'IVA' | 'RETENCION' | 'ATS' | 'ANEXOS' | 'RENTA' | 'OTROS';

export type SriObligationTrafficStatus =
  | 'PRESENTADO'
  | 'VENCIDO'
  | 'HOY'
  | 'URGENTE' // 1-3 días (naranja)
  | 'PROXIMO_AMBAR' // 4-10 días (amarillo)
  | 'VERDE'; // > 10 días (verde)

export interface SriObligationItem {
  id: string;
  obligationKey: string; // stable key per company: e.g. IVA_MENSUAL-2027-01
  rucAccountId: number;
  ruc: string;
  companyName: string;
  ninthDigit: string;
  ruleLabel: string;
  isContribuyenteEspecial: boolean;
  code: SriObligationCode;
  category: SriObligationCategory;
  label: string;
  formCode: string;
  periodLabel: string;
  dueDateIso: string; // YYYY-MM-DD (Ecuador)
  dueDateFormatted: string; // e.g. 16 ene 2027
  adjustedFromWeekend: boolean;
  originalDay: number;
  daysRemaining: number; // < 0 overdue, 0 today, > 0 upcoming
  status: SriObligationTrafficStatus;
  presented: boolean;
  presentedAt?: string;
  presentedBy?: string;
  conditional?: boolean; // True if inferred (e.g. RDEP if has employees, AGP if deducts expenses)
  source: 'RUC_PDF' | 'PERFIL_SRI';
}

const NINTH_DIGIT_DUE_DAY: Record<string, number> = {
  '1': 10,
  '2': 12,
  '3': 14,
  '4': 16,
  '5': 18,
  '6': 20,
  '7': 22,
  '8': 24,
  '9': 26,
  '0': 28,
};

const MONTHS_FULL = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

const MONTHS_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function isFlagActive(val?: string): boolean {
  if (!val) return false;
  const norm = val
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
  if (!norm) return false;
  if (
    norm === 'NO' ||
    norm === 'N/A' ||
    norm === 'NA' ||
    norm === 'NO REGISTRA' ||
    norm === 'NO ESPECIAL' ||
    norm === 'NO APLICA' ||
    norm === 'NINGUNO' ||
    norm === 'NINGUNA' ||
    norm === '0' ||
    norm.startsWith('NO ')
  ) {
    return false;
  }
  return true;
}

export function isContribuyenteEspecialActive(val?: string): boolean {
  return isFlagActive(val);
}

export function isAgenteRetencionActive(val?: string): boolean {
  return isFlagActive(val);
}

export function getSriDueDayByNinthDigit(ninthDigit: string): number {
  return NINTH_DIGIT_DUE_DAY[ninthDigit] ?? 28;
}

function getEcuadorTodayParts(referenceDate: Date = new Date()): { year: number; month: number; day: number } {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Guayaquil',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = formatter.formatToParts(referenceDate);
  const year = Number(parts.find((p) => p.type === 'year')?.value || referenceDate.getUTCFullYear());
  const month = Number(parts.find((p) => p.type === 'month')?.value || referenceDate.getUTCMonth() + 1);
  const day = Number(parts.find((p) => p.type === 'day')?.value || referenceDate.getUTCDate());
  return { year, month, day };
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function shiftYearMonth(year: number, month: number, deltaMonths: number): { year: number; month: number } {
  const total = year * 12 + (month - 1) + deltaMonths;
  return {
    year: Math.floor(total / 12),
    month: (total % 12) + 1,
  };
}

/**
 * Official SRI weekend rule:
 * Saturday/Sunday shifts to the next Monday; if that Monday crosses into the next month,
 * it moves back to the last business day (Friday) of the current month.
 */
function adjustWeekendToBusinessDay(year: number, month: number, day: number): {
  year: number;
  month: number;
  day: number;
  utcMs: number;
  adjusted: boolean;
} {
  let utcMs = Date.UTC(year, month - 1, day);
  const dow = new Date(utcMs).getUTCDay(); // 0 = Sun, 6 = Sat
  let adjusted = false;
  if (dow === 6) {
    const candidate = new Date(utcMs + 2 * MS_PER_DAY);
    if (candidate.getUTCMonth() + 1 !== month) {
      utcMs -= 1 * MS_PER_DAY; // Friday
    } else {
      utcMs += 2 * MS_PER_DAY; // Monday
    }
    adjusted = true;
  } else if (dow === 0) {
    const candidate = new Date(utcMs + 1 * MS_PER_DAY);
    if (candidate.getUTCMonth() + 1 !== month) {
      utcMs -= 2 * MS_PER_DAY; // Friday
    } else {
      utcMs += 1 * MS_PER_DAY; // Monday
    }
    adjusted = true;
  }
  const d = new Date(utcMs);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    utcMs,
    adjusted,
  };
}

function buildItem(
  company: SriCalendarCompanyInput,
  todayUtcMs: number,
  params: {
    ninthDigit: string;
    isEspecial: boolean;
    ruleLabel: string;
    originalDay: number;
    dueYear: number;
    dueMonth: number;
    code: SriObligationCode;
    category: SriObligationCategory;
    label: string;
    formCode: string;
    periodLabel: string;
    conditional?: boolean;
    source: 'RUC_PDF' | 'PERFIL_SRI';
  }
): SriObligationItem {
  const companyName = (company.nombreComercial || company.razonSocial || company.ruc).trim();
  const adj = adjustWeekendToBusinessDay(params.dueYear, params.dueMonth, params.originalDay);
  const dueDateIso = `${adj.year}-${pad2(adj.month)}-${pad2(adj.day)}`;
  const dueDateFormatted = `${adj.day} ${MONTHS_SHORT[adj.month - 1]} ${adj.year}`;
  const daysRemaining = Math.round((adj.utcMs - todayUtcMs) / MS_PER_DAY);

  const obligationKey = `${params.code}-${params.dueYear}-${pad2(params.dueMonth)}`;
  const confirmation = company.obligacionesCumplidas?.[obligationKey];
  const presented = Boolean(confirmation?.presentedAt);

  let status: SriObligationTrafficStatus = 'VERDE';
  if (presented) status = 'PRESENTADO';
  else if (daysRemaining < 0) status = 'VENCIDO';
  else if (daysRemaining === 0) status = 'HOY';
  else if (daysRemaining <= 3) status = 'URGENTE';
  else if (daysRemaining <= 10) status = 'PROXIMO_AMBAR';

  return {
    id: `${company.rucAccountId}-${obligationKey}`,
    obligationKey,
    rucAccountId: company.rucAccountId,
    ruc: company.ruc,
    companyName,
    ninthDigit: params.ninthDigit,
    ruleLabel: params.ruleLabel,
    isContribuyenteEspecial: params.isEspecial,
    code: params.code,
    category: params.category,
    label: params.label,
    formCode: params.formCode,
    periodLabel: params.periodLabel,
    dueDateIso,
    dueDateFormatted,
    adjustedFromWeekend: adj.adjusted,
    originalDay: params.originalDay,
    daysRemaining,
    status,
    presented,
    presentedAt: confirmation?.presentedAt,
    presentedBy: confirmation?.markedByName,
    conditional: params.conditional,
    source: params.source,
  };
}

function normalizeOblig(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
}

export function computeCompanySriObligations(
  company: SriCalendarCompanyInput,
  referenceDate: Date = new Date()
): SriObligationItem[] {
  const cleanRuc = (company.ruc || '').replace(/\D/g, '');
  if (cleanRuc.length < 10) return [];

  const ninthDigit = cleanRuc[8];
  const thirdDigit = cleanRuc[2];
  const isSociedad = thirdDigit === '9' || thirdDigit === '6';
  const isEspecial = isContribuyenteEspecialActive(company.contribuyenteEspecial);
  const isAgenteRetencion = isAgenteRetencionActive(company.agenteRetencion);
  const rimpeUpper = (company.contribuyenteRimpe || '').toUpperCase();
  const isNegocioPopular = rimpeUpper.includes('NEGOCIO POPULAR');
  const isRimpeEmprendedor = rimpeUpper.includes('RIMPE') && !isNegocioPopular;
  const isObligadoContabilidad =
    company.obligadoContabilidad === 'SI' || isSociedad || isEspecial;

  const obligList = Array.isArray(company.obligacionesTributarias)
    ? company.obligacionesTributarias.map(normalizeOblig).filter(Boolean)
    : [];
  const hasExplicit = (re: RegExp) => obligList.some((o) => re.test(o));

  const explicitIvaSemestral = hasExplicit(/IVA.*SEMESTRAL|SEMESTRAL.*IVA/);
  const explicitIvaMensual = hasExplicit(/DECLARACION.*IVA|\b2011\b/) && !explicitIvaSemestral;
  const explicitRetencion = hasExplicit(/RETENCION.*FUENTE|\b1031\b|\bF103\b|AGENTE\s+DE\s+RETENCI/);
  const explicitAts = hasExplicit(/\bATS\b|ANEXO\s+TRANSACCIONAL/);
  const explicitAtsSemestral = hasExplicit(/ATS.*SEMESTRAL|TRANSACCIONAL.*SEMESTRAL/);
  const explicitIce = hasExplicit(/\bICE\b|CONSUMOS\s+ESPECIALES|\b3081\b/);
  const explicitRdep = hasExplicit(/\bRDEP\b|RELACION\s+DE\s+DEPENDENCIA/);
  const explicitAgp = hasExplicit(/\bAGP\b|GASTOS\s+PERSONALES/);
  const explicitAps = hasExplicit(/\bAPS\b|ACCIONISTAS|PARTICIPES/);
  const explicitAdi = hasExplicit(/\bADI\b|DIVIDENDOS/);

  const originalDay = isEspecial ? 9 : getSriDueDayByNinthDigit(ninthDigit);
  const ruleLabel = isEspecial ? 'Especial (día 9)' : `9.º dígito: ${ninthDigit}`;

  const today = getEcuadorTodayParts(referenceDate);
  const todayUtcMs = Date.UTC(today.year, today.month - 1, today.day);

  const candidates: SriObligationItem[] = [];
  const push = (
    dueYear: number,
    dueMonth: number,
    code: SriObligationCode,
    category: SriObligationCategory,
    label: string,
    formCode: string,
    periodLabel: string,
    opts?: { conditional?: boolean; source?: 'RUC_PDF' | 'PERFIL_SRI' }
  ) => {
    candidates.push(
      buildItem(company, todayUtcMs, {
        ninthDigit,
        isEspecial,
        ruleLabel,
        originalDay,
        dueYear,
        dueMonth,
        code,
        category,
        label,
        formCode,
        periodLabel,
        conditional: opts?.conditional,
        source: opts?.source ?? 'PERFIL_SRI',
      })
    );
  };

  // --- 1. IVA ---
  if (isNegocioPopular || explicitIvaSemestral) {
    const src = explicitIvaSemestral ? 'RUC_PDF' : 'PERFIL_SRI';
    for (const yr of [today.year - 1, today.year, today.year + 1]) {
      push(yr, 7, 'IVA_SEMESTRAL', 'IVA', 'IVA Semestral', 'F104', `Ene–Jun ${yr}`, { source: src });
      push(yr + 1, 1, 'IVA_SEMESTRAL', 'IVA', 'IVA Semestral', 'F104', `Jul–Dic ${yr}`, { source: src });
    }
  } else {
    const src = explicitIvaMensual ? 'RUC_PDF' : 'PERFIL_SRI';
    for (const offset of [-2, -1, 0, 1]) {
      const period = shiftYearMonth(today.year, today.month, offset);
      const due = shiftYearMonth(period.year, period.month, 1);
      const pLabel = `${MONTHS_FULL[period.month - 1]} ${period.year}`;
      push(due.year, due.month, 'IVA_MENSUAL', 'IVA', 'IVA Mensual', 'F104', pLabel, { source: src });
    }
  }

  // --- 2. Retenciones en la Fuente IR (F103) ---
  // En Ecuador, ser obligado a llevar contabilidad o sociedad NO implica ser agente de retención.
  // Solo aplica si consta en obligaciones del RUC (1031/F103), es Agente de Retención o Contribuyente Especial.
  const appliesRetencion = explicitRetencion || isAgenteRetencion || isEspecial;
  if (appliesRetencion && !isNegocioPopular) {
    const src = explicitRetencion ? 'RUC_PDF' : 'PERFIL_SRI';
    for (const offset of [-2, -1, 0, 1]) {
      const period = shiftYearMonth(today.year, today.month, offset);
      const due = shiftYearMonth(period.year, period.month, 1);
      const pLabel = `${MONTHS_FULL[period.month - 1]} ${period.year}`;
      push(due.year, due.month, 'RETENCION_IR', 'RETENCION', 'Retenciones IR', 'F103', pLabel, {
        source: src,
      });
    }
  }

  // --- 3. ATS (Anexo Transaccional Simplificado) ---
  // Mensual (mes subsiguiente) para Régimen General; Semestral (ago / feb) para RIMPE Emprendedor.
  const hasPdfObligations = obligList.length > 0;
  const appliesAts =
    explicitAts ||
    explicitAtsSemestral ||
    (!hasPdfObligations &&
      (isSociedad || isEspecial || isObligadoContabilidad || isAgenteRetencion));
  if (appliesAts && !isNegocioPopular) {
    const atsSrc = explicitAts || explicitAtsSemestral ? 'RUC_PDF' : 'PERFIL_SRI';
    if (isRimpeEmprendedor || explicitAtsSemestral) {
      for (const yr of [today.year - 1, today.year, today.year + 1]) {
        push(
          yr,
          8,
          'ATS_SEMESTRAL',
          'ATS',
          'Anexo Transaccional Semestral',
          'ATS',
          `Ene–Jun ${yr}`,
          { source: atsSrc }
        );
        push(
          yr + 1,
          2,
          'ATS_SEMESTRAL',
          'ATS',
          'Anexo Transaccional Semestral',
          'ATS',
          `Jul–Dic ${yr}`,
          { source: atsSrc }
        );
      }
    } else {
      for (const offset of [-3, -2, -1, 0]) {
        const period = shiftYearMonth(today.year, today.month, offset);
        const due = shiftYearMonth(period.year, period.month, 2);
        const pLabel = `${MONTHS_FULL[period.month - 1]} ${period.year}`;
        push(due.year, due.month, 'ATS', 'ATS', 'Anexo Transaccional (ATS)', 'ATS', pLabel, {
          source: atsSrc,
        });
      }
    }
  }

  // --- 4. ICE (F105) cuando consta en obligaciones del RUC ---
  if (explicitIce) {
    for (const offset of [-2, -1, 0, 1]) {
      const period = shiftYearMonth(today.year, today.month, offset);
      const due = shiftYearMonth(period.year, period.month, 1);
      const pLabel = `${MONTHS_FULL[period.month - 1]} ${period.year}`;
      push(due.year, due.month, 'ICE', 'OTROS', 'Impuesto Consumos Especiales', 'F105', pLabel, {
        source: 'RUC_PDF',
      });
    }
  }

  // --- 5. Anexos anuales (RDEP, AGP, APS, ADI) & Impuesto a la Renta ---
  for (const dueYear of [today.year, today.year + 1]) {
    const taxYear = dueYear - 1;

    // RDEP (Relación de Dependencia) — Enero (empleadores)
    if (explicitRdep || isSociedad || isEspecial || isObligadoContabilidad) {
      push(dueYear, 1, 'RDEP', 'ANEXOS', 'Anexo Relación de Dependencia', 'RDEP', `Año fiscal ${taxYear}`, {
        conditional: !explicitRdep,
        source: explicitRdep ? 'RUC_PDF' : 'PERFIL_SRI',
      });
    }

    // APS (Accionistas, Partícipes, Socios) — Febrero (sociedades)
    if (explicitAps || isSociedad) {
      push(dueYear, 2, 'APS', 'ANEXOS', 'Anexo de Accionistas y Socios', 'APS', `Año fiscal ${taxYear}`, {
        conditional: !explicitAps && thirdDigit === '6',
        source: explicitAps ? 'RUC_PDF' : 'PERFIL_SRI',
      });
    }

    // AGP (Gastos Personales) — Febrero (Personas Naturales)
    if (explicitAgp || (!isSociedad && !isNegocioPopular)) {
      push(dueYear, 2, 'AGP', 'ANEXOS', 'Anexo de Gastos Personales', 'AGP', `Año fiscal ${taxYear}`, {
        conditional: !explicitAgp,
        source: explicitAgp ? 'RUC_PDF' : 'PERFIL_SRI',
      });
    }

    // ADI (Dividendos) — Mayo (si consta en obligaciones del RUC)
    if (explicitAdi) {
      push(dueYear, 5, 'ADI', 'ANEXOS', 'Anexo de Dividendos', 'ADI', `Año fiscal ${taxYear}`, {
        source: 'RUC_PDF',
      });
    }

    // Impuesto a la Renta Anual
    if (isSociedad) {
      push(
        dueYear,
        4,
        'RENTA_ANUAL',
        'RENTA',
        'Impuesto a la Renta Sociedades',
        'F101',
        `Año fiscal ${taxYear}`,
        { source: 'PERFIL_SRI' }
      );
    } else if (isNegocioPopular || isRimpeEmprendedor) {
      push(
        dueYear,
        5,
        'RENTA_ANUAL',
        'RENTA',
        'Impuesto a la Renta RIMPE',
        'F102',
        `Año fiscal ${taxYear}`,
        { source: 'PERFIL_SRI' }
      );
    } else {
      push(
        dueYear,
        3,
        'RENTA_ANUAL',
        'RENTA',
        'Impuesto a la Renta PN',
        'F102',
        `Año fiscal ${taxYear}`,
        { source: 'PERFIL_SRI' }
      );
    }
  }

  // Keep overdue UNCONFIRMED alerts visible (up to 90 days past due) so they never disappear until confirmed.
  // Confirmed obligations stay visible up to 15 days past due for quick audit/undo.
  const seen = new Set<string>();
  return candidates
    .filter((item) => {
      if (item.daysRemaining > 150) return false;
      if (item.presented && item.daysRemaining < -15) return false;
      if (!item.presented && item.daysRemaining < -90) return false;
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    })
    .sort((a, b) => {
      // Unconfirmed overdue items always stay at the very top
      const aOverdue = !a.presented && a.daysRemaining < 0 ? 0 : a.presented ? 2 : 1;
      const bOverdue = !b.presented && b.daysRemaining < 0 ? 0 : b.presented ? 2 : 1;
      if (aOverdue !== bOverdue) return aOverdue - bOverdue;
      if (a.daysRemaining !== b.daysRemaining) return a.daysRemaining - b.daysRemaining;
      const cmp = a.companyName.localeCompare(b.companyName, 'es');
      if (cmp !== 0) return cmp;
      return a.code.localeCompare(b.code);
    });
}

export function computePortfolioSriObligations(
  companies: SriCalendarCompanyInput[],
  referenceDate: Date = new Date()
): SriObligationItem[] {
  const all: SriObligationItem[] = [];
  for (const c of companies) {
    all.push(...computeCompanySriObligations(c, referenceDate));
  }
  return all.sort((a, b) => {
    if (a.daysRemaining !== b.daysRemaining) return a.daysRemaining - b.daysRemaining;
    const cmp = a.companyName.localeCompare(b.companyName, 'es');
    if (cmp !== 0) return cmp;
    return a.code.localeCompare(b.code);
  });
}
