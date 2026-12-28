import { and, desc, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { clients, comprobantes, recibidos } from '../db/schema.ts';
import {
  cleanNombreComercial,
  isValidCedulaEcuador,
  onlyDigits,
  validateRucEcuador,
} from './sriValidators.ts';

export type IdentificacionLookupSource = 'SRI' | 'LOCAL_DB' | 'VALIDATION_ONLY' | 'INVALID';

export interface IdentificacionLookupResult {
  found: boolean;
  source: IdentificacionLookupSource;
  validFormat: boolean;
  tipo: '04' | '05' | '06' | '07';
  identificacion: string;
  leadingZeroRestored: boolean;
  razonSocial: string;
  nombreComercial?: string;
  direccion?: string;
  provincia?: string;
  ciudad?: string;
  email?: string;
  telefono?: string;
  celular?: string;
  estadoContribuyente?: string;
  tipoContribuyente?: string;
  regimen?: string;
  obligadoContabilidad?: 'SI' | 'NO';
  agenteRetencion?: string;
  rucEncontrado?: string;
  mensaje: string;
}

interface SriRemoteProfile {
  numeroRuc: string;
  razonSocial: string;
  nombreComercial: string;
  direccion: string;
  provincia: string;
  ciudad: string;
  estadoContribuyente: string;
  tipoContribuyente: string;
  regimen: string;
  actividadEconomicaPrincipal: string;
  obligadoContabilidad?: 'SI' | 'NO';
  agenteRetencion?: string;
  contribuyenteFantasma?: boolean;
  transaccionesInexistente?: boolean;
}

const SRI_CACHE_TTL_MS = 10 * 60 * 1000;
const SRI_CACHE_MAX_ENTRIES = 500;
const sriCache = new Map<string, { expiresAt: number; data: SriRemoteProfile | null }>();

/** Restores a leading zero stripped by Excel/numeric inputs (9→10 digits CI, 12→13 digits RUC). */
export function normalizeLeadingZeroEcuadorId(raw: string): {
  identificacion: string;
  leadingZeroRestored: boolean;
} {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) {
    return { identificacion: trimmed, leadingZeroRestored: false };
  }
  const digits = onlyDigits(trimmed);
  if (digits.length === 9 || digits.length === 12) {
    return { identificacion: `0${digits}`, leadingZeroRestored: true };
  }
  return { identificacion: digits, leadingZeroRestored: false };
}

function parseSriDireccion(raw?: string | null): {
  direccion: string;
  provincia: string;
  ciudad: string;
} {
  const clean = String(raw ?? '').trim();
  if (!clean) return { direccion: '', provincia: '', ciudad: '' };
  const parts = clean.split('/').map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 4) {
    return {
      provincia: parts[0].toUpperCase(),
      ciudad: parts[1].toUpperCase(),
      direccion: parts.slice(2).join(', ').toUpperCase(),
    };
  }
  if (parts.length === 3) {
    return {
      provincia: parts[0].toUpperCase(),
      ciudad: parts[1].toUpperCase(),
      direccion: parts.slice(2).join(', ').toUpperCase(),
    };
  }
  return { direccion: clean.toUpperCase(), provincia: '', ciudad: '' };
}

type SriFetchResult<T> = { ok: true; data: T } | { ok: false };

async function fetchSriJson<T>(url: string, timeoutMs = 8000): Promise<SriFetchResult<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0 (compatible; Ecuaservises/1.0)',
      },
      signal: controller.signal,
    });
    if (!res.ok) return { ok: false };
    const text = await res.text();
    if (!text.trim()) return { ok: true, data: [] as unknown as T };
    return { ok: true, data: JSON.parse(text) as T };
  } catch {
    return { ok: false };
  } finally {
    clearTimeout(timer);
  }
}

export interface SriLookupOutcome {
  profile: SriRemoteProfile | null;
  reachable: boolean;
}

/** Queries the official SRI Ecuador catastro REST service (strictly allowlisted host, 13-digit RUC only). */
export async function lookupContribuyenteSriDetailed(
  ruc13: string,
  forceRefresh = false
): Promise<SriLookupOutcome> {
  if (!/^\d{13}$/.test(ruc13)) return { profile: null, reachable: true };

  const now = Date.now();
  if (!forceRefresh) {
    const cached = sriCache.get(ruc13);
    if (cached && cached.expiresAt > now) {
      return { profile: cached.data, reachable: true };
    }
  }

  // Strictly fixed official SRI Ecuador host (no user-controlled URL components other than digits-only RUC)
  const baseUrl = 'https://srienlinea.sri.gob.ec/sri-catastro-sujeto-servicio-internet/rest';
  const consolidadoUrl = `${baseUrl}/ConsolidadoContribuyente/obtenerPorNumerosRuc?ruc=${ruc13}`;
  const estabsUrl = `${baseUrl}/Establecimiento/consultarPorNumeroRuc?numeroRuc=${ruc13}`;

  let [consolidadoRes, estabsRes] = await Promise.all([
    fetchSriJson<Array<Record<string, unknown>>>(consolidadoUrl),
    fetchSriJson<Array<Record<string, unknown>>>(estabsUrl),
  ]);

  // Retry once on transient network/timeout failure for the primary consolidado request
  if (!consolidadoRes.ok) {
    consolidadoRes = await fetchSriJson<Array<Record<string, unknown>>>(consolidadoUrl, 8000);
  }

  if (!consolidadoRes.ok) {
    // Do NOT negative-cache transient connection failures or timeouts
    return { profile: null, reachable: false };
  }

  const record = Array.isArray(consolidadoRes.data) ? consolidadoRes.data[0] : null;
  if (!record || !record.razonSocial) {
    // Cache confirmed negative hits briefly (2 minutes) to avoid hammering SRI for non-existent RUCs
    if (sriCache.size >= SRI_CACHE_MAX_ENTRIES) {
      const oldestKey = sriCache.keys().next().value;
      if (oldestKey) sriCache.delete(oldestKey);
    }
    sriCache.set(ruc13, { expiresAt: now + 2 * 60 * 1000, data: null });
    return { profile: null, reachable: true };
  }

  const estabs = estabsRes.ok && Array.isArray(estabsRes.data) ? estabsRes.data : [];
  const matrizOpen =
    estabs.find(
      (e) =>
        String(e.matriz || '').toUpperCase() === 'SI' &&
        String(e.estado || '').toUpperCase() === 'ABIERTO'
    ) ||
    estabs.find((e) => String(e.estado || '').toUpperCase() === 'ABIERTO') ||
    estabs[0];

  const dirParsed = parseSriDireccion(
    matrizOpen ? String(matrizOpen.direccionCompleta || '') : ''
  );

  const profile: SriRemoteProfile = {
    numeroRuc: String(record.numeroRuc || ruc13),
    razonSocial: String(record.razonSocial || '').trim().toUpperCase(),
    nombreComercial: cleanNombreComercial(String(matrizOpen?.nombreFantasiaComercial || '')),
    direccion: dirParsed.direccion,
    provincia: dirParsed.provincia,
    ciudad: dirParsed.ciudad,
    estadoContribuyente: String(record.estadoContribuyenteRuc || '').trim().toUpperCase(),
    tipoContribuyente: String(record.tipoContribuyente || '').trim().toUpperCase(),
    regimen: String(record.regimen || '').trim().toUpperCase(),
    actividadEconomicaPrincipal: String(record.actividadEconomicaPrincipal || '').trim().toUpperCase(),
    obligadoContabilidad:
      String(record.obligadoLlevarContabilidad || '').toUpperCase() === 'SI' ? 'SI' : 'NO',
    agenteRetencion:
      String(record.agenteRetencion || '').toUpperCase() === 'SI' ? 'SI' : '',
    contribuyenteFantasma:
      String(record.contribuyenteFantasma || '').toUpperCase() === 'SI',
    transaccionesInexistente:
      String(record.transaccionesInexistente || '').toUpperCase() === 'SI',
  };

  if (sriCache.size >= SRI_CACHE_MAX_ENTRIES) {
    const oldestKey = sriCache.keys().next().value;
    if (oldestKey) sriCache.delete(oldestKey);
  }
  sriCache.set(ruc13, { expiresAt: now + SRI_CACHE_TTL_MS, data: profile });
  return { profile, reachable: true };
}

/** Backwards-compatible helper returning only the SRI taxpayer profile. */
export async function lookupContribuyenteSri(
  ruc13: string,
  forceRefresh = false
): Promise<SriRemoteProfile | null> {
  const outcome = await lookupContribuyenteSriDetailed(ruc13, forceRefresh);
  return outcome.profile;
}

export interface AccountantSriCheckResult {
  ok: boolean;
  found: boolean;
  reachable: boolean;
  validFormat: boolean;
  ruc: string;
  razonSocial: string;
  nombreComercial?: string;
  estadoContribuyente: string;
  tipoContribuyente: string;
  regimen: string;
  actividadEconomicaPrincipal: string;
  esActividadContable: boolean;
  mensaje: string;
}

function normalizeTextForActivity(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Checks whether an SRI economic activity description corresponds to
 * accounting, bookkeeping, auditing, or tax advisory services (CIIU M6920*).
 */
export function isAccountingSriActivity(rawActivity: string): boolean {
  const norm = normalizeTextForActivity(rawActivity);
  if (!norm) return false;
  const patterns: RegExp[] = [
    /\bM6920\d*\b/,
    /\bCONTABILIDAD\b/,
    /\bCONTABLES?\b/,
    /\bTENEDURIA\s+DE\s+LIBROS\b/,
    /\bAUDITORIAS?\b/,
    /\bAUDITOR(ES|A|AS)?\b/,
    /\bDECLARACION(ES)?\s+TRIBUTARIAS?\b/,
    /\b(ASESORAMIENTO|ASESORIA|CONSULTORIA)\b.*\bTRIBUTARI[AO]S?\b/,
    /\bTRIBUTARI[AO]S?\b.*\b(ASESORAMIENTO|ASESORIA|CONSULTORIA|REPRESENTACION)\b/,
    /\b(ASESORAMIENTO|ASESORIA|CONSULTORIA|REPRESENTACION)\b.*\bFISCAL(ES)?\b/,
    /\b(PREPARACION|ASESORAMIENTO|ASESORIA|CONSULTORIA|LIQUIDACION|PLANIFICACION)\b.*\bIMPUESTOS\b/,
    /\bESTADOS\s+FINANCIEROS\b/,
    /\bREGISTRO\s+CONTABLE\b/,
    /\bREVISORIA\s+FISCAL\b/,
    /\bPERITAJE\s+CONTABLE\b/,
    /\bCONTADOR(A|ES|AS)?\b/,
  ];
  return patterns.some((re) => re.test(norm));
}

/** Verifies an accountant/firm RUC live against the official SRI catastro REST API. */
export async function verifyAccountantRucWithSri(
  rawRuc: string,
  forceRefresh = false
): Promise<AccountantSriCheckResult> {
  const cleanRuc = onlyDigits(rawRuc || '');
  if (!/^\d{13}$/.test(cleanRuc)) {
    return {
      ok: false,
      found: false,
      reachable: true,
      validFormat: false,
      ruc: cleanRuc,
      razonSocial: '',
      estadoContribuyente: '',
      tipoContribuyente: '',
      regimen: '',
      actividadEconomicaPrincipal: '',
      esActividadContable: false,
      mensaje: 'El RUC debe tener exactamente 13 dígitos numéricos.',
    };
  }

  const rucVal = validateRucEcuador(cleanRuc);
  const structuralOk =
    Boolean(rucVal.formatValid) &&
    (Number(cleanRuc[2]) === 6
      ? cleanRuc.slice(9, 13) !== '0000'
      : cleanRuc.slice(10, 13) !== '000');
  if (!structuralOk) {
    return {
      ok: false,
      found: false,
      reachable: true,
      validFormat: false,
      ruc: cleanRuc,
      razonSocial: '',
      estadoContribuyente: '',
      tipoContribuyente: '',
      regimen: '',
      actividadEconomicaPrincipal: '',
      esActividadContable: false,
      mensaje: rucVal.reason || 'El formato del RUC no es válido para Ecuador.',
    };
  }

  const outcome = await lookupContribuyenteSriDetailed(cleanRuc, forceRefresh);
  if (!outcome.reachable) {
    return {
      ok: false,
      found: false,
      reachable: false,
      validFormat: true,
      ruc: cleanRuc,
      razonSocial: '',
      estadoContribuyente: '',
      tipoContribuyente: '',
      regimen: '',
      actividadEconomicaPrincipal: '',
      esActividadContable: false,
      mensaje:
        'No se pudo conectar con el catastro del SRI en este momento. Intenta nuevamente en unos segundos.',
    };
  }

  const profile = outcome.profile;
  if (!profile) {
    return {
      ok: false,
      found: false,
      reachable: true,
      validFormat: true,
      ruc: cleanRuc,
      razonSocial: '',
      estadoContribuyente: '',
      tipoContribuyente: '',
      regimen: '',
      actividadEconomicaPrincipal: '',
      esActividadContable: false,
      mensaje: 'No se encontró este RUC en el catastro público del SRI.',
    };
  }

  const actividad = profile.actividadEconomicaPrincipal || '';
  const esContable = isAccountingSriActivity(actividad);

  if (profile.contribuyenteFantasma || profile.transaccionesInexistente) {
    return {
      ok: false,
      found: true,
      reachable: true,
      validFormat: true,
      ruc: profile.numeroRuc,
      razonSocial: profile.razonSocial,
      nombreComercial: profile.nombreComercial || undefined,
      estadoContribuyente: profile.estadoContribuyente,
      tipoContribuyente: profile.tipoContribuyente,
      regimen: profile.regimen,
      actividadEconomicaPrincipal: actividad,
      esActividadContable: esContable,
      mensaje: 'Este RUC registra observaciones fiscales en el SRI y no puede registrarse como contador.',
    };
  }

  if (profile.estadoContribuyente !== 'ACTIVO') {
    return {
      ok: false,
      found: true,
      reachable: true,
      validFormat: true,
      ruc: profile.numeroRuc,
      razonSocial: profile.razonSocial,
      nombreComercial: profile.nombreComercial || undefined,
      estadoContribuyente: profile.estadoContribuyente,
      tipoContribuyente: profile.tipoContribuyente,
      regimen: profile.regimen,
      actividadEconomicaPrincipal: actividad,
      esActividadContable: esContable,
      mensaje: `El RUC figura como ${profile.estadoContribuyente || 'NO ACTIVO'} en el SRI. Debe estar ACTIVO para registrarse como contador.`,
    };
  }

  if (!esContable) {
    return {
      ok: false,
      found: true,
      reachable: true,
      validFormat: true,
      ruc: profile.numeroRuc,
      razonSocial: profile.razonSocial,
      nombreComercial: profile.nombreComercial || undefined,
      estadoContribuyente: profile.estadoContribuyente,
      tipoContribuyente: profile.tipoContribuyente,
      regimen: profile.regimen,
      actividadEconomicaPrincipal: actividad,
      esActividadContable: false,
      mensaje: actividad
        ? `La actividad económica principal registrada en el SRI no corresponde a contabilidad, auditoría ni asesoría tributaria: "${actividad}".`
        : 'El SRI no reporta una actividad económica de contabilidad, auditoría ni asesoría tributaria para este RUC.',
    };
  }

  return {
    ok: true,
    found: true,
    reachable: true,
    validFormat: true,
    ruc: profile.numeroRuc,
    razonSocial: profile.razonSocial,
    nombreComercial: profile.nombreComercial || undefined,
    estadoContribuyente: profile.estadoContribuyente,
    tipoContribuyente: profile.tipoContribuyente,
    regimen: profile.regimen,
    actividadEconomicaPrincipal: actividad,
    esActividadContable: true,
    mensaje: 'RUC ACTIVO verificado en el SRI con actividad contable o relacionada.',
  };
}

interface LocalHit {
  razonSocial: string;
  direccion?: string;
  provincia?: string;
  ciudad?: string;
  email?: string;
  telefono?: string;
  celular?: string;
}

async function searchLocalAccountByIdent(
  rucAccountId: number,
  ident10or13: string
): Promise<LocalHit | null> {
  const candidates = [ident10or13];
  if (ident10or13.startsWith('0')) {
    candidates.push(ident10or13.slice(1));
  }
  if (ident10or13.length === 10) {
    candidates.push(`${ident10or13}001`);
  }

  // 1) Check clients catalog first (payload JSONB)
  const clientRows = await db
    .select({ payload: clients.payload })
    .from(clients)
    .where(eq(clients.rucAccountId, rucAccountId))
    .limit(500);

  for (const row of clientRows) {
    const p = row.payload;
    if (!p) continue;
    const normId = normalizeLeadingZeroEcuadorId(String(p.identificacion || '')).identificacion;
    if (normId === ident10or13 || (ident10or13.length === 10 && normId === `${ident10or13}001`)) {
      return {
        razonSocial: String(p.razonSocial || '').trim().toUpperCase(),
        direccion: p.direccion || undefined,
        provincia: p.provincia || undefined,
        ciudad: p.ciudad || undefined,
        email: p.email || undefined,
        telefono: p.telefono || undefined,
        celular: p.celular || undefined,
      };
    }
  }

  // 2) Check received purchases / retentions by supplier RUC (indexed column)
  const recRows = await db
    .select({ payload: recibidos.payload })
    .from(recibidos)
    .where(
      and(
        eq(recibidos.rucAccountId, rucAccountId),
        inArray(recibidos.rucEmisor, candidates)
      )
    )
    .orderBy(desc(recibidos.createdAt))
    .limit(5);

  for (const row of recRows) {
    const p = row.payload;
    if (p?.razonSocialEmisor) {
      return {
        razonSocial: String(p.razonSocialEmisor).trim().toUpperCase(),
      };
    }
  }

  // 3) Check recent issued invoices / notes for buyer info
  const compRows = await db
    .select({ payload: comprobantes.payload })
    .from(comprobantes)
    .where(eq(comprobantes.rucAccountId, rucAccountId))
    .orderBy(desc(comprobantes.createdAt))
    .limit(200);

  for (const row of compRows) {
    const buyer = row.payload?.comprador;
    if (!buyer?.identificacion) continue;
    const normId = normalizeLeadingZeroEcuadorId(String(buyer.identificacion)).identificacion;
    if (normId === ident10or13) {
      return {
        razonSocial: String(buyer.razonSocial || '').trim().toUpperCase(),
        direccion: buyer.direccion || undefined,
        provincia: buyer.provincia || undefined,
        ciudad: buyer.ciudad || undefined,
        email: buyer.email || undefined,
        telefono: buyer.telefono || undefined,
        celular: buyer.celular || undefined,
      };
    }
  }

  return null;
}

export async function lookupIdentificacionEcuador(params: {
  rucAccountId: number;
  rawId: string;
  forceSri?: boolean;
}): Promise<IdentificacionLookupResult> {
  const { identificacion, leadingZeroRestored } = normalizeLeadingZeroEcuadorId(params.rawId);

  if (identificacion === '9999999999999') {
    return {
      found: true,
      source: 'VALIDATION_ONLY',
      validFormat: true,
      tipo: '07',
      identificacion,
      leadingZeroRestored: false,
      razonSocial: 'CONSUMIDOR FINAL',
      direccion: 'ECUADOR',
      mensaje: 'Consumidor Final (solo válido en facturas hasta $50.00 según normativa SRI).',
    };
  }

  if (!/^\d{10}$/.test(identificacion) && !/^\d{13}$/.test(identificacion)) {
    return {
      found: false,
      source: 'INVALID',
      validFormat: false,
      tipo: '06',
      identificacion,
      leadingZeroRestored,
      razonSocial: '',
      mensaje: 'Ingresa una cédula (10 dígitos) o RUC (13 dígitos) válido.',
    };
  }

  const isRuc = identificacion.length === 13;
  const tipo: '04' | '05' = isRuc ? '04' : '05';
  const rucVal = isRuc ? validateRucEcuador(identificacion) : null;
  const modValid = isRuc ? Boolean(rucVal?.valid) : isValidCedulaEcuador(identificacion);
  // Newer SRI-issued RUCs (e.g. 099338..., 17931...) do not always match legacy modulo 11.
  // Treat any structurally valid 13-digit RUC (valid province + non-zero establishment)
  // or 10-digit cédula as eligible for live official SRI catastro lookup.
  const rucStructuralValid =
    isRuc &&
    Boolean(rucVal?.formatValid) &&
    (Number(identificacion[2]) === 6
      ? identificacion.slice(9, 13) !== '0000'
      : identificacion.slice(10, 13) !== '000');
  const canQuerySri = isRuc ? rucStructuralValid : /^\d{10}$/.test(identificacion);

  const localHit =
    params.rucAccountId > 0
      ? await searchLocalAccountByIdent(params.rucAccountId, identificacion)
      : null;

  // Query live official SRI catastro (never gated on legacy modulo 10/11 check digits)
  const rucToQuery = isRuc ? identificacion : `${identificacion}001`;
  const shouldQuerySri =
    canQuerySri &&
    (Boolean(params.forceSri) || !localHit || !localHit.razonSocial || !localHit.direccion);
  const sriOutcome: SriLookupOutcome = shouldQuerySri
    ? await lookupContribuyenteSriDetailed(rucToQuery, Boolean(params.forceSri))
    : { profile: null, reachable: true };
  const sriHit = sriOutcome.profile;

  const zeroNote = leadingZeroRestored ? ' Se restauró el 0 inicial.' : '';

  if (sriHit) {
    return {
      found: true,
      source: 'SRI',
      validFormat: true,
      tipo,
      identificacion,
      leadingZeroRestored,
      razonSocial: sriHit.razonSocial,
      nombreComercial: sriHit.nombreComercial || undefined,
      direccion: localHit?.direccion || sriHit.direccion || undefined,
      provincia: localHit?.provincia || sriHit.provincia || undefined,
      ciudad: localHit?.ciudad || sriHit.ciudad || undefined,
      email: localHit?.email || undefined,
      telefono: localHit?.telefono || undefined,
      celular: localHit?.celular || undefined,
      estadoContribuyente: sriHit.estadoContribuyente,
      tipoContribuyente: sriHit.tipoContribuyente,
      regimen: sriHit.regimen,
      obligadoContabilidad: sriHit.obligadoContabilidad,
      agenteRetencion: sriHit.agenteRetencion,
      rucEncontrado: sriHit.numeroRuc,
      mensaje: isRuc
        ? `Validado en el SRI (${sriHit.estadoContribuyente || 'REGISTRADO'}).${zeroNote}`
        : `Datos obtenidos del SRI vía RUC ${sriHit.numeroRuc} (${sriHit.estadoContribuyente || 'REGISTRADO'}).${zeroNote}`,
    };
  }

  if (localHit && localHit.razonSocial) {
    const validLocal = isRuc ? rucStructuralValid : modValid;
    return {
      found: true,
      source: 'LOCAL_DB',
      validFormat: validLocal,
      tipo,
      identificacion,
      leadingZeroRestored,
      razonSocial: localHit.razonSocial,
      direccion: localHit.direccion,
      provincia: localHit.provincia,
      ciudad: localHit.ciudad,
      email: localHit.email,
      telefono: localHit.telefono,
      celular: localHit.celular,
      mensaje: validLocal
        ? `Cargado desde tus registros guardados.${zeroNote}`
        : `Cargado desde tus registros, pero revisa el dígito verificador.${zeroNote}`,
    };
  }

  if (shouldQuerySri && !sriOutcome.reachable) {
    return {
      found: false,
      source: 'VALIDATION_ONLY',
      validFormat: isRuc ? rucStructuralValid : modValid,
      tipo,
      identificacion,
      leadingZeroRestored,
      razonSocial: '',
      mensaje: `No se pudo conectar con el catastro del SRI en este momento. Intenta nuevamente con el botón SRI o ingresa los datos manualmente.${zeroNote}`,
    };
  }

  if (!modValid) {
    return {
      found: false,
      source: 'INVALID',
      validFormat: false,
      tipo,
      identificacion,
      leadingZeroRestored,
      razonSocial: '',
      mensaje: `${
        isRuc
          ? `No se encontró este RUC en el SRI y ${
              (rucVal?.reason || 'su dígito verificador no coincide').replace(/\.$/, '')
            }. Verifica el número.`
          : 'El dígito verificador de la cédula no coincide (módulo 10) y no tiene RUC registrado en el SRI.'
      }${zeroNote}`,
    };
  }

  return {
    found: false,
    source: 'VALIDATION_ONLY',
    validFormat: true,
    tipo,
    identificacion,
    leadingZeroRestored,
    razonSocial: '',
    mensaje: isRuc
      ? `Formato de RUC válido, pero no se encontró en el catastro público del SRI en este momento.${zeroNote}`
      : `Cédula válida (módulo 10), sin RUC en el SRI. El Registro Civil no ofrece consulta pública abierta; ingresa el nombre una vez y quedará guardado en tu catálogo.${zeroNote}`,
  };
}
