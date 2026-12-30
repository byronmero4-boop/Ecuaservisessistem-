import type {
  Client,
  Comprobante,
  ComprobanteRecibido,
  DocumentoComercial,
  InventarioMovimiento,
  IssuerConfig,
  P12CertificateInfo,
  Product,
} from '../types/sri';
import type { IvaManualAdjustments } from './sriTax';

export type WorkspaceSliceName =
  | 'clients'
  | 'products'
  | 'comprobantes'
  | 'recibidos'
  | 'comercialDocs'
  | 'movimientos';

export type RucMembershipRole = 'OWNER' | 'ADMIN' | 'ACCOUNTANT' | 'OPERATOR';

export interface CloudWorkspaceSummary {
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

export interface CloudWorkspacePayload {
  summary: CloudWorkspaceSummary;
  issuer: IssuerConfig;
  ivaAdjustments: Record<string, IvaManualAdjustments>;
  clients: Client[];
  products: Product[];
  comprobantes: Comprobante[];
  recibidos: ComprobanteRecibido[];
  comercialDocs: DocumentoComercial[];
  movimientos: InventarioMovimiento[];
}

// Keep session token strictly in JS memory — never store raw auth tokens in localStorage/sessionStorage.
let memorySessionToken: string | null = null;

export function clearMemorySession(): void {
  memorySessionToken = null;
}

export function getMemorySessionToken(): string | null {
  return memorySessionToken;
}

async function sessionFetch(input: string, init: RequestInit = {}): Promise<Response> {
  if (!memorySessionToken) {
    throw new Error('Tu sesión ha finalizado. Inicia sesión con tu RUC.');
  }
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${memorySessionToken}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, headers });
}

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const data = await res.json();
    if (data && typeof data.error === 'string' && data.error.trim()) {
      return data.error;
    }
  } catch {
    // Ignore non-JSON body
  }
  return fallback;
}

export async function loginWithRuc(
  ruc: string,
  password: string,
  email?: string
): Promise<CloudWorkspacePayload> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ruc, password, ...(email?.trim() ? { email: email.trim() } : {}) }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'Credenciales inválidas.'));
  }
  const data = (await res.json()) as { token: string; workspace: CloudWorkspacePayload };
  memorySessionToken = data.token;
  return data.workspace;
}

export async function registerWithRuc(payload: {
  ruc: string;
  razonSocial: string;
  nombreComercial?: string;
  email?: string;
  password: string;
  certificate?: P12CertificateInfo | null;
  p12Base64?: string;
  p12Password?: string;
  p12FileName?: string;
  issuerConfig: IssuerConfig;
  ivaAdjustments?: Record<string, IvaManualAdjustments>;
  clients?: Client[];
  products?: Product[];
  comprobantes?: Comprobante[];
  recibidos?: ComprobanteRecibido[];
  comercialDocs?: DocumentoComercial[];
  movimientos?: InventarioMovimiento[];
}): Promise<CloudWorkspacePayload> {
  const res = await fetch('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo registrar la empresa.'));
  }
  const data = (await res.json()) as { token: string; workspace: CloudWorkspacePayload };
  memorySessionToken = data.token;
  return data.workspace;
}

export async function enterDemoWorkspace(seed: {
  issuerConfig: IssuerConfig;
  ivaAdjustments?: Record<string, IvaManualAdjustments>;
  clients?: Client[];
  products?: Product[];
  comprobantes?: Comprobante[];
  recibidos?: ComprobanteRecibido[];
  comercialDocs?: DocumentoComercial[];
  movimientos?: InventarioMovimiento[];
}): Promise<CloudWorkspacePayload> {
  const res = await fetch('/api/auth/demo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(seed),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo abrir la empresa de ejemplo.'));
  }
  const data = (await res.json()) as { token: string; workspace: CloudWorkspacePayload };
  memorySessionToken = data.token;
  return data.workspace;
}

export async function logoutSession(): Promise<void> {
  const token = memorySessionToken;
  memorySessionToken = null;
  if (!token) return;
  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    // Ignore network errors during sign-out
  }
}

export async function updateCloudWorkspaceMeta(
  ruc: string,
  patch: {
    issuerConfig?: IssuerConfig;
    certificate?: P12CertificateInfo | null;
    clearCertificate?: boolean;
    ivaAdjustments?: Record<string, IvaManualAdjustments>;
    razonSocial?: string;
    nombreComercial?: string;
    email?: string;
  }
): Promise<CloudWorkspaceSummary> {
  const res = await sessionFetch(`/api/workspaces/${encodeURIComponent(ruc)}/meta`, {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo guardar la configuración.'));
  }
  const data = await res.json();
  return data.summary as CloudWorkspaceSummary;
}

export async function saveCloudSlice(
  ruc: string,
  slice: WorkspaceSliceName,
  items: unknown[]
): Promise<void> {
  const res = await sessionFetch(`/api/workspaces/${encodeURIComponent(ruc)}/slice/${slice}`, {
    method: 'PUT',
    body: JSON.stringify({ items }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudieron sincronizar los registros.'));
  }
}

export async function saveCloudFullWorkspace(
  ruc: string,
  payload: {
    issuer?: IssuerConfig;
    ivaAdjustments?: Record<string, IvaManualAdjustments>;
    clients?: Client[];
    products?: Product[];
    comprobantes?: Comprobante[];
    recibidos?: ComprobanteRecibido[];
    comercialDocs?: DocumentoComercial[];
    movimientos?: InventarioMovimiento[];
  }
): Promise<void> {
  const res = await sessionFetch(`/api/workspaces/${encodeURIComponent(ruc)}/full`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo guardar el respaldo completo.'));
  }
}

export async function fileToBase64(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export async function saveP12Vault(
  ruc: string,
  file: File,
  p12Password: string
): Promise<CloudWorkspaceSummary> {
  const p12Base64 = await fileToBase64(file);
  const res = await sessionFetch(`/api/workspaces/${encodeURIComponent(ruc)}/p12-vault`, {
    method: 'PUT',
    body: JSON.stringify({
      fileName: file.name,
      p12Base64,
      p12Password,
    }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo guardar la firma electrónica.'));
  }
  const data = await res.json();
  return data.summary as CloudWorkspaceSummary;
}

export async function verifyP12Vault(ruc: string): Promise<{
  ok: true;
  subjectName: string;
  issuerName: string;
  validTo: string;
  daysRemaining: number;
  expired: boolean;
}> {
  const res = await sessionFetch(`/api/workspaces/${encodeURIComponent(ruc)}/p12-vault/verify`, {
    method: 'POST',
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo autenticar la firma guardada.'));
  }
  return await res.json();
}

export async function deleteP12Vault(ruc: string): Promise<CloudWorkspaceSummary> {
  const res = await sessionFetch(`/api/workspaces/${encodeURIComponent(ruc)}/p12-vault`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo eliminar la firma electrónica.'));
  }
  const data = await res.json();
  return data.summary as CloudWorkspaceSummary;
}

export interface RucMemberItem {
  id: number;
  userId: number;
  email: string;
  displayName: string | null;
  role: RucMembershipRole;
  estado: 'ACTIVO' | 'SUSPENDIDO';
  createdAt: string;
  updatedAt: string;
}

export interface SriSecuencialItem {
  id: number;
  estab: string;
  ptoEmi: string;
  tipoDocumento: string;
  ambiente: string;
  ultimoSecuencial: number;
  updatedAt: string;
}

export interface SriJobItem {
  id: number;
  entidadTipo: string;
  entidadId: number;
  ambiente: string;
  claveAcceso: string;
  accion: string;
  estado: string;
  intentos: number;
  maxIntentos: number;
  nextRetryAt: string;
  ultimoCodigoError: string | null;
  ultimoMensajeError: string | null;
  createdAt: string;
}

export interface AuditLogItem {
  id: number;
  tabla: string;
  registroId: string;
  accion: string;
  ipAddress: string | null;
  createdAt: string;
  actorEmail: string | null;
  actorName: string | null;
  despuesJson: unknown;
}

export interface P12PublicMetaResponse {
  metadata: {
    fileName: string;
    certSerial: string | null;
    certNotAfter: string | null;
    kmsKeyVersion: string;
    rotatedAt: string | null;
    updatedAt: string;
    daysRemaining: number | null;
    expiringSoon: boolean;
  } | null;
  activeSessions: number;
}

export async function fetchP12PublicMeta(ruc: string): Promise<P12PublicMetaResponse> {
  const res = await sessionFetch(`/api/workspaces/${encodeURIComponent(ruc)}/p12-vault/meta`);
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'No se pudieron cargar los metadatos.'));
  return res.json();
}

export async function revokeAllSessionsApi(): Promise<void> {
  const res = await sessionFetch('/api/auth/revoke-all', { method: 'POST' });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'No se pudieron revocar las sesiones.'));
}

export async function rotateSessionApi(): Promise<void> {
  const res = await sessionFetch('/api/auth/rotate', { method: 'POST' });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'No se pudo rotar la sesión.'));
  const data = (await res.json()) as { token: string };
  if (data.token) memorySessionToken = data.token;
}

export async function listMembers(ruc: string): Promise<RucMemberItem[]> {
  const res = await sessionFetch(`/api/workspaces/${encodeURIComponent(ruc)}/members`);
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'No se pudo cargar el equipo.'));
  const data = await res.json();
  return data.items || [];
}

export async function addMember(
  ruc: string,
  payload: {
    email: string;
    displayName: string;
    role: Exclude<RucMembershipRole, 'OWNER'>;
    password: string;
  }
): Promise<RucMemberItem> {
  const res = await sessionFetch(`/api/workspaces/${encodeURIComponent(ruc)}/members`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'No se pudo agregar al colaborador.'));
  const data = await res.json();
  return data.member;
}

export async function updateMemberStatus(
  ruc: string,
  memberId: number,
  patch: { role?: Exclude<RucMembershipRole, 'OWNER'>; estado?: 'ACTIVO' | 'SUSPENDIDO' }
): Promise<void> {
  const res = await sessionFetch(
    `/api/workspaces/${encodeURIComponent(ruc)}/members/${memberId}`,
    { method: 'PATCH', body: JSON.stringify(patch) }
  );
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'No se pudo actualizar el rol.'));
}

export async function deleteMemberApi(ruc: string, memberId: number): Promise<void> {
  const res = await sessionFetch(
    `/api/workspaces/${encodeURIComponent(ruc)}/members/${memberId}`,
    { method: 'DELETE' }
  );
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'No se pudo eliminar el acceso.'));
}

export async function listSecuencialesApi(ruc: string): Promise<SriSecuencialItem[]> {
  const res = await sessionFetch(`/api/workspaces/${encodeURIComponent(ruc)}/secuenciales`);
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'No se pudieron cargar los secuenciales.'));
  const data = await res.json();
  return data.items || [];
}

export async function listSriJobsApi(ruc: string): Promise<SriJobItem[]> {
  const res = await sessionFetch(`/api/workspaces/${encodeURIComponent(ruc)}/sri-jobs`);
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'No se pudo cargar la cola SRI.'));
  const data = await res.json();
  return data.items || [];
}

export async function retrySriJobApi(
  ruc: string,
  jobId: number
): Promise<{
  job?: SriJobItem;
  transmitResult?: {
    estadoSri?: string;
    mensajes?: { identificador: string; mensaje: string; informacionAdicional?: string; tipo: string }[];
    error?: string;
  };
}> {
  const res = await sessionFetch(
    `/api/workspaces/${encodeURIComponent(ruc)}/sri-jobs/${jobId}/retry`,
    { method: 'POST' }
  );
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'No se pudo reencolar el envío.'));
  return res.json();
}

export async function listAuditLogsApi(ruc: string): Promise<AuditLogItem[]> {
  const res = await sessionFetch(`/api/workspaces/${encodeURIComponent(ruc)}/audit?limit=50`);
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'No se pudo cargar la auditoría.'));
  const data = await res.json();
  return data.items || [];
}

export async function listRetencionesApi(ruc: string): Promise<
  {
    id: number;
    direccion: string;
    codigoImpuesto: string;
    codigoRetencion: string;
    baseImponible: number;
    porcentajeRetener: number;
    valorRetenido: number;
    numDocSustento: string | null;
    periodoFiscal: string | null;
    claveAcceso: string | null;
  }[]
> {
  const res = await sessionFetch(`/api/workspaces/${encodeURIComponent(ruc)}/retenciones`);
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'No se pudieron cargar retenciones.'));
  const data = await res.json();
  return data.items || [];
}

export async function createRetencionApi(
  ruc: string,
  payload: {
    estab: string;
    ptoEmi: string;
    ambiente: '1' | '2';
    fechaEmision: string;
    identificacionSujeto: string;
    razonSocialSujeto: string;
    codDocSustento: string;
    numDocSustento: string;
    fechaEmisionSustento: string;
    detalles: {
      codigoImpuesto: '1' | '2' | '6';
      codigoRetencion: string;
      baseImponible: number;
      porcentajeRetener: number;
    }[];
  }
) {
  const res = await sessionFetch(`/api/workspaces/${encodeURIComponent(ruc)}/retenciones`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'No se pudo emitir la retención.'));
  return res.json();
}

export async function listGuiasApi(ruc: string): Promise<
  {
    id: number;
    estab?: string;
    ptoEmi?: string;
    secuencial?: string;
    numeroCompleto: string;
    estadoSri: string;
    placa: string;
    tipoIdTransp?: string;
    idTransportista?: string;
    razonSocialTransp: string;
    identificacionDest?: string;
    razonSocialDest: string;
    dirPartida?: string;
    dirDestinatario?: string;
    ruta?: string | null;
    codDocSustento?: string | null;
    numDocSustento?: string | null;
    fechaEmisionSustento?: string | null;
    fechaIniTransporte: string;
    fechaFinTransporte: string;
    motivoTraslado: string;
    claveAcceso: string | null;
    detalles: { codigoInterno: string; descripcion: string; cantidad: number }[];
  }[]
> {
  const res = await sessionFetch(`/api/workspaces/${encodeURIComponent(ruc)}/guias-remision`);
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'No se pudieron cargar guías.'));
  const data = await res.json();
  return data.items || [];
}

export async function createGuiaApi(
  ruc: string,
  payload: {
    estab: string;
    ptoEmi: string;
    ambiente: '1' | '2';
    dirPartida: string;
    razonSocialTransp: string;
    tipoIdTransp: string;
    idTransportista: string;
    placa: string;
    fechaIniTransporte: string;
    fechaFinTransporte: string;
    identificacionDest: string;
    razonSocialDest: string;
    dirDestinatario: string;
    motivoTraslado: string;
    codDocSustento?: string;
    numDocSustento?: string;
    fechaEmisionSustento?: string;
    ruta?: string;
    detalles: { codigoInterno: string; descripcion: string; cantidad: number }[];
  }
) {
  const res = await sessionFetch(`/api/workspaces/${encodeURIComponent(ruc)}/guias-remision`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, 'No se pudo emitir la guía.'));
  return res.json();
}

export interface IdentificacionLookupResult {
  found: boolean;
  source: 'SRI' | 'LOCAL_DB' | 'VALIDATION_ONLY' | 'INVALID';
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

export async function lookupIdentificacionApi(
  rawId: string,
  options?: { forceSri?: boolean }
): Promise<IdentificacionLookupResult> {
  const qs = new URLSearchParams({ id: rawId.trim() });
  if (options?.forceSri) qs.set('refresh', '1');
  const res = await sessionFetch(`/api/lookup/identificacion?${qs.toString()}`);
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo consultar la identificación.'));
  }
  return res.json();
}

export interface SriTransmitApiResponse {
  comprobante: import('../types/sri').Comprobante;
  estadoSri: 'AUTORIZADA' | 'NO_AUTORIZADA' | 'DEVUELTA' | 'RECIBIDA';
  mensajes: {
    identificador: string;
    mensaje: string;
    informacionAdicional?: string;
    tipo: string;
  }[];
  signerSubject?: string;
}

export async function transmitComprobanteSriApi(
  ruc: string,
  docId: string
): Promise<SriTransmitApiResponse> {
  const res = await sessionFetch(
    `/api/workspaces/${encodeURIComponent(ruc)}/comprobantes/${encodeURIComponent(docId)}/transmit-sri`,
    { method: 'POST' }
  );
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo firmar o enviar el comprobante al SRI.'));
  }
  return res.json();
}

export async function checkComprobanteSriApi(
  ruc: string,
  docId: string
): Promise<SriTransmitApiResponse> {
  const res = await sessionFetch(
    `/api/workspaces/${encodeURIComponent(ruc)}/comprobantes/${encodeURIComponent(docId)}/check-sri`,
    { method: 'POST' }
  );
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo consultar la autorización en el SRI.'));
  }
  return res.json();
}

export interface SriBatchFetchItem {
  clave: string;
  ambiente: '1' | '2';
  status: 'AUTORIZADO' | 'NO_AUTORIZADO' | 'EN_PROCESO' | 'ERROR';
  numeroAutorizacion?: string;
  fechaAutorizacion?: string;
  comprobanteXml?: string;
  autorizacionXml?: string;
  mensaje?: string;
}

export async function fetchSriXmlBatchApi(
  ruc: string,
  claves: string[]
): Promise<{ results: SriBatchFetchItem[] }> {
  const res = await sessionFetch(
    `/api/workspaces/${encodeURIComponent(ruc)}/sri-fetch-xml-batch`,
    {
      method: 'POST',
      body: JSON.stringify({ claves }),
    }
  );
  if (!res.ok) {
    throw new Error(
      await parseErrorMessage(res, 'No se pudo consultar el lote de claves en el SRI.')
    );
  }
  return res.json();
}

// --- Multi-Company / Multi-Accountant Portfolio API ---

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
  periodo: string;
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

export interface PortfolioPlanSummary {
  planId: import('../types/plans').PlanId;
  planName: string;
  estadoPago: import('../types/plans').SubscriptionStatus;
  cicloFacturacion?: import('../types/plans').BillingCycle;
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
    ruc?: string | null;
  };
  periodo: string;
  totals: PortfolioSummaryTotals;
  companies: PortfolioCompanySummary[];
  planSummary?: PortfolioPlanSummary;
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

export async function loginPortfolio(
  email: string,
  password: string
): Promise<{ portfolio: PortfolioOverview; workspace: CloudWorkspacePayload | null }> {
  const res = await fetch('/api/auth/portfolio-login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'Correo o contraseña inválidos.'));
  }
  const data = (await res.json()) as {
    token: string;
    portfolio: PortfolioOverview;
    workspace: CloudWorkspacePayload | null;
  };
  memorySessionToken = data.token;
  return { portfolio: data.portfolio, workspace: data.workspace };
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

export async function verifyPortfolioAccountantRuc(
  ruc: string,
  force = false
): Promise<AccountantSriCheckResult> {
  const res = await fetch('/api/auth/portfolio-verify-ruc', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ruc, force }),
  });
  try {
    const data = (await res.json()) as AccountantSriCheckResult;
    if (data && typeof data.mensaje === 'string') return data;
  } catch {
    // Non-JSON response fallback
  }
  return {
    ok: false,
    found: false,
    reachable: false,
    validFormat: /^\d{13}$/.test(ruc.replace(/\D/g, '')),
    ruc,
    razonSocial: '',
    estadoContribuyente: '',
    tipoContribuyente: '',
    regimen: '',
    actividadEconomicaPrincipal: '',
    esActividadContable: false,
    mensaje: 'No se pudo consultar el catastro del SRI en este momento.',
  };
}

export async function registerPortfolio(payload: {
  ruc: string;
  displayName: string;
  email: string;
  password: string;
}): Promise<{
  portfolio: PortfolioOverview;
  workspace: CloudWorkspacePayload | null;
  upgradedExisting?: boolean;
}> {
  const res = await fetch('/api/auth/portfolio-register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(
      await parseErrorMessage(
        res,
        `No se pudo registrar la cuenta de contador (HTTP ${res.status}).`
      )
    );
  }
  const data = (await res.json()) as {
    token: string;
    portfolio: PortfolioOverview;
    workspace?: CloudWorkspacePayload | null;
    upgradedExisting?: boolean;
  };
  memorySessionToken = data.token;
  return {
    portfolio: data.portfolio,
    workspace: data.workspace ?? null,
    upgradedExisting: Boolean(data.upgradedExisting),
  };
}

export async function requestPasswordResetByEmailApi(
  email: string
): Promise<{ ok: true; emailConfigured: boolean; message: string }> {
  const res = await fetch('/api/auth/forgot-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo enviar la solicitud de recuperación.'));
  }
  return res.json();
}

export async function resetPasswordWithTokenApi(payload: {
  token: string;
  newPassword: string;
}): Promise<{ ok: true; message: string }> {
  const res = await fetch('/api/auth/reset-password/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo actualizar la contraseña.'));
  }
  return res.json();
}

export async function resetPasswordWithP12Api(payload: {
  ruc: string;
  p12Base64: string;
  p12Password: string;
  fileName: string;
  newPassword?: string;
  newEmail?: string;
  targetScope?: 'all' | 'single' | 'portfolio';
}): Promise<{
  ok: true;
  message: string;
  updatedSingle?: boolean;
  updatedPortfolio?: boolean;
  updatedEmail?: string;
}> {
  const res = await fetch('/api/auth/reset-password/p12', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(
      await parseErrorMessage(res, 'No se pudo actualizar los datos con la firma electrónica.')
    );
  }
  return res.json();
}

export async function changeMyEmailApi(payload: {
  currentPassword: string;
  newEmail: string;
}): Promise<{ ok: true; email: string; message: string }> {
  const res = await sessionFetch('/api/auth/email', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(
      await parseErrorMessage(res, 'No se pudo actualizar el correo electrónico.')
    );
  }
  return res.json();
}

export async function fetchPortfolioOverview(): Promise<PortfolioOverview> {
  const res = await sessionFetch('/api/portfolio/companies');
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo cargar la cartera de empresas.'));
  }
  return res.json();
}

export async function fetchPortfolioAlerts(): Promise<PortfolioAlertItem[]> {
  const res = await sessionFetch('/api/portfolio/alerts');
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudieron cargar las alertas SRI.'));
  }
  const data = (await res.json()) as { alerts: PortfolioAlertItem[] };
  return data.alerts || [];
}

export async function fetchPortfolioTeam(): Promise<PortfolioTeamEntry[]> {
  const res = await sessionFetch('/api/portfolio/team');
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo cargar el equipo multicontador.'));
  }
  const data = (await res.json()) as { team: PortfolioTeamEntry[] };
  return data.team || [];
}

export async function switchPortfolioCompany(target: {
  rucAccountId?: number;
  ruc?: string;
}): Promise<CloudWorkspacePayload> {
  const res = await sessionFetch('/api/portfolio/switch', {
    method: 'POST',
    body: JSON.stringify(target),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo cambiar de empresa.'));
  }
  const data = (await res.json()) as { token: string; workspace: CloudWorkspacePayload };
  memorySessionToken = data.token;
  return data.workspace;
}

export async function createPortfolioCompany(payload: {
  ruc: string;
  razonSocial: string;
  nombreComercial?: string;
  email?: string;
  ownerPassword?: string;
  isOwnCompany?: boolean;
  planId?: 'FACTURACION' | 'NEGOCIO' | 'CORPORATIVO';
  issuerConfig: Partial<IssuerConfig>;
  p12Base64?: string;
  p12Password?: string;
  p12FileName?: string;
}): Promise<{
  created: { rucAccountId: number; ruc: string; role?: RucMembershipRole };
  portfolio: PortfolioOverview;
}> {
  const res = await sessionFetch('/api/portfolio/companies', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo crear la empresa.'));
  }
  return res.json();
}

export async function linkPortfolioCompany(
  ruc: string,
  ownerPassword: string
): Promise<{
  linked: { rucAccountId: number; ruc: string; nombreComercial: string; role: RucMembershipRole };
  portfolio: PortfolioOverview;
}> {
  const res = await sessionFetch('/api/portfolio/link', {
    method: 'POST',
    body: JSON.stringify({ ruc, ownerPassword }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo vincular la empresa.'));
  }
  return res.json();
}

export async function unlinkPortfolioCompany(
  rucAccountId: number
): Promise<PortfolioOverview> {
  const res = await sessionFetch(`/api/portfolio/companies/${rucAccountId}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo desvincular la empresa.'));
  }
  const data = (await res.json()) as { portfolio: PortfolioOverview };
  return data.portfolio;
}

export async function syncPortfolioSriProfilesApi(): Promise<{
  updated: number;
  total: number;
  portfolio: PortfolioOverview;
}> {
  const res = await sessionFetch('/api/portfolio/companies/sync-sri', {
    method: 'POST',
  });
  if (!res.ok) {
    throw new Error(
      await parseErrorMessage(res, 'No se pudo sincronizar el perfil tributario con el SRI.')
    );
  }
  return res.json();
}

export async function provisionCompanyOwnerCredentialsApi(
  rucAccountId: number,
  payload: { email: string; password: string }
): Promise<{
  result: { ruc: string; email: string; transferred: boolean; role: RucMembershipRole };
  portfolio: PortfolioOverview;
}> {
  const res = await sessionFetch(
    `/api/portfolio/companies/${rucAccountId}/owner-credentials`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    throw new Error(
      await parseErrorMessage(
        res,
        'No se pudieron asignar las credenciales del contribuyente.'
      )
    );
  }
  return res.json();
}

export async function confirmPortfolioObligationApi(
  rucAccountId: number,
  payload: { obligationKey: string; presented: boolean }
): Promise<{
  result: { obligationKey: string; presented: boolean };
  portfolio: PortfolioOverview;
}> {
  const res = await sessionFetch(
    `/api/portfolio/companies/${rucAccountId}/obligations/confirm`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    throw new Error(
      await parseErrorMessage(res, 'No se pudo actualizar el estado de la obligación.')
    );
  }
  return res.json();
}

// ============================================================================
// PLATFORM ADMIN & SUPPORT TICKETS (token held strictly in JS memory)
// ============================================================================

let memoryAdminToken: string | null = null;

export function clearMemoryAdminSession(): void {
  memoryAdminToken = null;
}

export function hasMemoryAdminSession(): boolean {
  return Boolean(memoryAdminToken);
}

async function adminFetch(input: string, init: RequestInit = {}): Promise<Response> {
  if (!memoryAdminToken) {
    throw new Error('Tu sesión de administrador ha expirado.');
  }
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${memoryAdminToken}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, headers });
}

export interface PlatformAdminStatusResponse {
  configured: boolean;
  source: 'env' | 'db' | 'none';
  emailHint: string | null;
}

export interface PlatformCompanyItem {
  id: number;
  ruc: string;
  razonSocial: string;
  nombreComercial: string;
  email: string;
  ownerUserId: number;
  ownerEmail: string;
  isDemo: boolean;
  includedInAccountantPlan?: boolean;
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
  planConfig: import('../types/plans').RucPlanConfig | null;
  effectivePlan: import('../types/plans').ResolvedPlan;
  createdAt: string;
  updatedAt: string;
}

export interface PlatformUserLinkedCompany {
  id: number;
  ruc: string;
  razonSocial: string;
  nombreComercial: string;
}

export interface PlatformUserItem {
  id: number;
  uid: string;
  email: string;
  displayName: string | null;
  ruc: string | null;
  isAccountant: boolean;
  companiesCount: number;
  linkedCompanies?: PlatformUserLinkedCompany[];
  maxRucs?: number;
  extraCompaniesCount?: number;
  extraMonthlyCost?: number;
  roles: string[];
  planConfig: import('../types/plans').UserPlanConfig | null;
  effectivePlan: import('../types/plans').ResolvedPlan;
  createdAt: string;
}

export interface PlatformOverviewResponse {
  metrics: {
    totalUsers: number;
    totalCompanies: number;
    demoCompanies: number;
    activeCount: number;
    trialCount: number;
    pendingCount: number;
    suspendedCount: number;
    byPlan: Record<import('../types/plans').PlanId, number>;
    estimatedMrr: number;
  };
  health: {
    status: 'OK';
    dbLatencyMs: number;
    activeSessions: number;
    deadLetterJobs: number;
    pendingSriJobs: number;
    openTickets: number;
    inProgressTickets: number;
    checkedAt: string;
  };
  companies: PlatformCompanyItem[];
  users: PlatformUserItem[];
}

export interface PlatformCompanyDiagnostics {
  id: number;
  ruc: string;
  razonSocial: string;
  email: string;
  ownerEmail: string;
  planLabel: string;
  estadoPago: import('../types/plans').SubscriptionStatus;
  ambiente: string;
  contabilidadCompleta: boolean;
  hasCertificate: boolean;
  certFileName: string | null;
  certNotAfter: string | null;
  updatedAt: string;
  counts: {
    comprobantes: number;
    recibidos: number;
    clients: number;
    products: number;
    activeSessions: number;
    deadLetterJobs: number;
    pendingJobs: number;
  };
  recentErrors: {
    id: number;
    entidadTipo: string;
    estado: string;
    claveAcceso: string;
    codigo: string | null;
    mensaje: string | null;
    updatedAt: string;
  }[];
}

export interface PaymentActivationMeta {
  ticketId: number;
  planId: import('../types/plans').PlanId;
  cicloFacturacion?: import('../types/plans').BillingCycle;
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

export interface SupportTicketItem {
  id: number;
  rucAccountId: number | null;
  ruc: string;
  razonSocial: string;
  contactoEmail: string;
  categoria:
    | 'ACCESO'
    | 'FACTURACION_SRI'
    | 'PAGO_PLAN'
    | 'SOLICITUD_CUENTA'
    | 'FALLO_SISTEMA'
    | 'CONSULTA';
  prioridad: 'BAJA' | 'MEDIA' | 'ALTA';
  asunto: string;
  descripcion: string;
  estado: 'ABIERTO' | 'EN_PROCESO' | 'RESUELTO' | 'CANCELADO';
  respuestaSoporte: string;
  paymentMeta?: PaymentActivationMeta | null;
  createdAt: string;
  updatedAt: string;
}

export async function getPlatformAdminStatusApi(): Promise<PlatformAdminStatusResponse> {
  const res = await fetch('/api/platform-admin/status');
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo consultar el acceso administrador.'));
  }
  return res.json();
}

export async function setupPlatformAdminApi(
  email: string,
  password: string
): Promise<{ email: string; expiresAt: string }> {
  const res = await fetch('/api/platform-admin/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo configurar el acceso administrador.'));
  }
  const data = (await res.json()) as { token: string; email: string; expiresAt: string };
  memoryAdminToken = data.token;
  return { email: data.email, expiresAt: data.expiresAt };
}

export async function loginPlatformAdminApi(
  email: string,
  password: string
): Promise<{ email: string; expiresAt: string }> {
  const res = await fetch('/api/platform-admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'Credenciales de administrador inválidas.'));
  }
  const data = (await res.json()) as { token: string; email: string; expiresAt: string };
  memoryAdminToken = data.token;
  return { email: data.email, expiresAt: data.expiresAt };
}

export async function logoutPlatformAdminApi(): Promise<void> {
  const token = memoryAdminToken;
  memoryAdminToken = null;
  if (!token) return;
  await fetch('/api/platform-admin/logout', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  }).catch(() => undefined);
}

export async function getPlatformOverviewApi(): Promise<PlatformOverviewResponse> {
  const res = await adminFetch('/api/platform-admin/overview');
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo cargar el panel de planes.'));
  }
  return res.json();
}

export async function updateCompanyPlanApi(
  companyId: number,
  payload: {
    planId?: import('../types/plans').PlanId;
    cicloFacturacion?: import('../types/plans').BillingCycle;
    estadoPago?: import('../types/plans').SubscriptionStatus;
    fechaVencimiento?: string | null;
    fechaFinPrueba?: string | null;
    trialDays?: number | null;
    tarifaMensual?: number | null;
    motivoSuspension?: string | null;
    addonInventarios?: boolean;
    addonContabilidad?: boolean;
    maxRucs?: number | null;
    modulosOverride?: Partial<import('../types/plans').PlanModules> | null;
    notasAdmin?: string | null;
  }
): Promise<{ ok: true; planConfig: import('../types/plans').RucPlanConfig; revokedSessions: number }> {
  const res = await adminFetch(`/api/platform-admin/companies/${companyId}/plan`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo guardar la configuración del plan.'));
  }
  return res.json();
}

export async function updateUserPlanApi(
  userId: number,
  payload: {
    planId?: import('../types/plans').PlanId;
    cicloFacturacion?: import('../types/plans').BillingCycle;
    estadoPago?: import('../types/plans').SubscriptionStatus;
    fechaVencimiento?: string | null;
    fechaFinPrueba?: string | null;
    trialDays?: number | null;
    tarifaMensual?: number | null;
    motivoSuspension?: string | null;
    addonInventarios?: boolean;
    addonContabilidad?: boolean;
    maxRucs?: number | null;
    modulosOverride?: Partial<import('../types/plans').PlanModules> | null;
    notasAdmin?: string | null;
  }
): Promise<{ ok: true; planConfig: import('../types/plans').UserPlanConfig }> {
  const res = await adminFetch(`/api/platform-admin/users/${userId}/plan`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo actualizar el plan del usuario.'));
  }
  return res.json();
}

export async function deleteUnusedUserAdminApi(
  userId: number
): Promise<{ ok: true; deletedEmail: string }> {
  const res = await adminFetch(`/api/platform-admin/users/${userId}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    if (res.status === 404) {
      throw new Error(
        await parseErrorMessage(
          res,
          'Ruta de eliminación no encontrada. Verifica que la aplicación esté publicada con la última versión.'
        )
      );
    }
    throw new Error(await parseErrorMessage(res, 'No se pudo eliminar la cuenta de usuario.'));
  }
  return res.json();
}

export async function getCompanyDiagnosticsApi(
  companyId: number
): Promise<PlatformCompanyDiagnostics> {
  const res = await adminFetch(`/api/platform-admin/companies/${companyId}/diagnostics`);
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo obtener el diagnóstico.'));
  }
  const data = (await res.json()) as { diagnostics: PlatformCompanyDiagnostics };
  return data.diagnostics;
}

export async function revokeCompanySessionsAdminApi(companyId: number): Promise<{ revokedSessions: number }> {
  const res = await adminFetch(`/api/platform-admin/companies/${companyId}/revoke-sessions`, {
    method: 'POST',
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudieron cerrar las sesiones.'));
  }
  return res.json();
}

export async function retryFailedSriJobsAdminApi(companyId: number): Promise<{ retriedJobs: number }> {
  const res = await adminFetch(`/api/platform-admin/companies/${companyId}/retry-sri-jobs`, {
    method: 'POST',
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudieron reintentar los envíos SRI.'));
  }
  return res.json();
}

export async function resetCompanyOwnerPasswordAdminApi(
  companyId: number,
  newPassword: string
): Promise<{ ok: true; email: string }> {
  const res = await adminFetch(`/api/platform-admin/companies/${companyId}/reset-password`, {
    method: 'POST',
    body: JSON.stringify({ newPassword }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo asignar la clave temporal.'));
  }
  return res.json();
}

export async function listAdminSupportTicketsApi(): Promise<SupportTicketItem[]> {
  const res = await adminFetch('/api/platform-admin/support/tickets');
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudieron cargar los tickets.'));
  }
  const data = (await res.json()) as { tickets: SupportTicketItem[] };
  return data.tickets;
}

export async function updateAdminSupportTicketApi(
  ticketId: number,
  patch: { estado?: SupportTicketItem['estado']; respuestaSoporte?: string }
): Promise<SupportTicketItem> {
  const res = await adminFetch(`/api/platform-admin/support/tickets/${ticketId}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo actualizar el ticket.'));
  }
  const data = (await res.json()) as { ticket: SupportTicketItem };
  return data.ticket;
}

export async function listMySupportTicketsApi(): Promise<SupportTicketItem[]> {
  const res = await sessionFetch('/api/support/tickets/mine');
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudieron cargar tus solicitudes.'));
  }
  const data = (await res.json()) as { tickets: SupportTicketItem[] };
  return data.tickets;
}

export async function cancelMySupportTicketApi(ticketId: number): Promise<SupportTicketItem> {
  const res = await sessionFetch(`/api/support/tickets/${ticketId}/cancel`, {
    method: 'POST',
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo cancelar la solicitud.'));
  }
  const data = (await res.json()) as { ticket: SupportTicketItem };
  return data.ticket;
}

export async function listAdminBankAccountsApi(): Promise<PaymentBankAccount[]> {
  const res = await adminFetch('/api/platform-admin/bank-accounts');
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudieron cargar las cuentas bancarias.'));
  }
  const data = (await res.json()) as { accounts: PaymentBankAccount[] };
  return data.accounts;
}

export async function saveAdminBankAccountsApi(
  accounts: PaymentBankAccount[]
): Promise<PaymentBankAccount[]> {
  const res = await adminFetch('/api/platform-admin/bank-accounts', {
    method: 'PUT',
    body: JSON.stringify({ accounts }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudieron guardar las cuentas bancarias.'));
  }
  const data = (await res.json()) as { accounts: PaymentBankAccount[] };
  return data.accounts;
}

export async function createSupportTicketApi(payload: {
  ruc?: string;
  razonSocial?: string;
  contactoEmail?: string;
  categoria: SupportTicketItem['categoria'];
  prioridad: SupportTicketItem['prioridad'];
  asunto: string;
  descripcion: string;
}): Promise<SupportTicketItem> {
  const res = await sessionFetch('/api/support/tickets', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo enviar la solicitud de soporte.'));
  }
  const data = (await res.json()) as { ticket: SupportTicketItem };
  return data.ticket;
}

export async function createPaymentActivationRequestApi(payload: {
  ruc?: string;
  razonSocial?: string;
  contactoEmail?: string;
  planId: import('../types/plans').PlanId;
  cicloFacturacion?: import('../types/plans').BillingCycle;
  addonInventarios: boolean;
  addonContabilidad: boolean;
  referencia: string;
  montoReportado: number;
  nota?: string;
  proof: {
    fileName: string;
    mimeType: string;
    dataUrl: string;
  };
}): Promise<SupportTicketItem> {
  const res = await sessionFetch('/api/support/activation-request', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    if (res.status === 413) {
      throw new Error('El comprobante es demasiado grande para enviarse. Intenta con una foto más liviana o PDF menor a 2 MB.');
    }
    throw new Error(await parseErrorMessage(res, 'No se pudo enviar la solicitud de habilitación.'));
  }
  const data = (await res.json()) as { ticket: SupportTicketItem };
  return data.ticket;
}

export async function getAdminTicketProofApi(ticketId: number): Promise<{
  fileName: string;
  mimeType: string;
  dataUrl: string;
}> {
  const res = await adminFetch(`/api/platform-admin/support/tickets/${ticketId}/proof`);
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo cargar el comprobante de pago.'));
  }
  const data = (await res.json()) as {
    proof: { fileName: string; mimeType: string; dataUrl: string };
  };
  return data.proof;
}

export async function approveAdminActivationTicketApi(ticketId: number): Promise<{
  ok: true;
  ticket: SupportTicketItem;
  activatedPlan: import('../types/plans').PlanId;
}> {
  const res = await adminFetch(
    `/api/platform-admin/support/tickets/${ticketId}/approve-activation`,
    { method: 'POST' }
  );
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo aprobar y habilitar el plan.'));
  }
  return res.json();
}

export interface AdminLaborParamItem {
  anio: number;
  sbu: number;
  pctIessPersonal: number;
  pctIessPatronal: number;
  pctFondoReserva: number;
  pctProvXiii: number;
  pctProvVacaciones: number;
  vigenteDesde: string;
  fuenteOficial: string;
  source: 'parametros_laborales_ecuador' | 'platform_config' | 'fallback_default';
}

export interface GlobalAuditLogItem {
  id: number;
  rucAccountId: number | null;
  ruc: string | null;
  razonSocial: string | null;
  tabla: string;
  registroId: string | null;
  accion: string;
  antesJson: Record<string, unknown> | null;
  despuesJson: Record<string, unknown> | null;
  ipAddress: string | null;
  createdAt: string;
  actorEmail: string | null;
  actorName: string | null;
  esHuerfanoSistema: boolean;
}

export interface GlobalAuditLogsResponse {
  filter: 'ALL' | 'OPERATIVOS' | 'HUERFANOS';
  counts: {
    total: number;
    operativos: number;
    huerfanos: number;
  };
  items: GlobalAuditLogItem[];
}

export async function listAdminLaborParamsApi(): Promise<AdminLaborParamItem[]> {
  const res = await adminFetch('/api/platform-admin/parametros-laborales');
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudieron cargar los parámetros laborales.'));
  }
  const data = (await res.json()) as { items: AdminLaborParamItem[] };
  return data.items || [];
}

export async function saveAdminLaborParamApi(payload: {
  anio: number;
  sbu: number;
  pctIessPersonal: number;
  pctIessPatronal: number;
  pctFondoReserva: number;
  pctProvXiii?: number;
  pctProvVacaciones?: number;
  vigenteDesde?: string;
  fuenteOficial?: string;
}): Promise<AdminLaborParamItem> {
  const res = await adminFetch('/api/platform-admin/parametros-laborales', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudieron guardar los parámetros laborales.'));
  }
  const data = (await res.json()) as { item: AdminLaborParamItem };
  return data.item;
}

export async function getAdminGlobalAuditLogsApi(
  filter: 'ALL' | 'OPERATIVOS' | 'HUERFANOS' = 'ALL',
  limit = 120
): Promise<GlobalAuditLogsResponse> {
  const qs = new URLSearchParams({ filter, limit: String(limit) });
  const res = await adminFetch(`/api/platform-admin/audit-logs?${qs.toString()}`);
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo cargar la auditoría global.'));
  }
  return res.json();
}

export interface PlatformBackupPayload {
  format: 'ecuaservises-platform-backup';
  version: 1;
  exportedAt: string;
  exportedBy: string;
  counts: Record<string, number>;
  skippedTables: string[];
  excludedNotes: string[];
  tables: Record<string, Array<Record<string, unknown>>>;
}

export interface PlatformBackupImportResult {
  ok: true;
  importedAt: string;
  counts: Record<string, number>;
  skippedTables: string[];
  warnings: string[];
}

export async function exportPlatformBackupApi(): Promise<PlatformBackupPayload> {
  const res = await adminFetch('/api/platform-admin/backup/export');
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo exportar el respaldo completo.'));
  }
  return res.json();
}

export async function importPlatformBackupApi(
  payload: PlatformBackupPayload,
  confirmText: string
): Promise<PlatformBackupImportResult> {
  const res = await adminFetch('/api/platform-admin/backup/import', {
    method: 'POST',
    body: JSON.stringify({ confirmText, payload }),
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'No se pudo importar el respaldo completo.'));
  }
  return res.json();
}





