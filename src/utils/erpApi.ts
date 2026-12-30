import { getMemorySessionToken } from './cloudApi';

async function erpFetch<T = unknown>(url: string, init: RequestInit = {}): Promise<T> {
  const token = getMemorySessionToken();
  if (!token) {
    throw new Error('Tu sesión ha finalizado. Inicia sesión con tu RUC.');
  }
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(url, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(typeof data?.error === 'string' ? data.error : `Error HTTP ${res.status}`);
  }
  return data as T;
}

// --- Contabilidad & Períodos ---
export const erpGetPlanCuentas = () => erpFetch<{ items: Array<Record<string, unknown>> }>('/api/erp/plan-cuentas');
export const erpGetPeriodos = () => erpFetch<{ items: Array<Record<string, unknown>> }>('/api/erp/periodos');
export const erpSetPeriodoEstado = (body: { periodoClave: string; estado: 'ABIERTO' | 'CERRADO' | 'CONCILIADO'; motivo?: string }) =>
  erpFetch<{ periodo: Record<string, unknown> }>('/api/erp/periodos/estado', { method: 'POST', body: JSON.stringify(body) });
export const erpGetAccountingReportes = (desde?: string, hasta?: string) => {
  const qs = new URLSearchParams();
  if (desde) qs.set('desde', desde);
  if (hasta) qs.set('hasta', hasta);
  return erpFetch<Record<string, unknown>>(`/api/erp/contabilidad/reportes?${qs.toString()}`);
};

// --- Reglas & Motor XML/ZIP ---
export const erpGetReglas = () => erpFetch<{ items: Array<Record<string, unknown>> }>('/api/erp/reglas-contables');
export const erpSaveRegla = (body: Record<string, unknown>) =>
  erpFetch<{ regla: Record<string, unknown> }>('/api/erp/reglas-contables', { method: 'POST', body: JSON.stringify(body) });
export const erpPreviewOrCommitXmlAsientos = (body: { periodoClave?: string; commit?: boolean; nombreArchivo?: string }) =>
  erpFetch<{
    batch: Record<string, unknown>;
    preview: Array<Record<string, unknown>>;
    summary: { total: number; cuadrados: number; descuadrados: number; procesados: number; duplicados: number; errores: number; erroresDetalle: string[] };
  }>('/api/erp/import-batches/xml-asientos', { method: 'POST', body: JSON.stringify(body) });

// --- Validación Fiscal ATS / F103 / F104 ---
export const erpValidateFiscal = (periodoClave: string) =>
  erpFetch<Record<string, unknown>>(`/api/erp/fiscal/validar?periodo=${encodeURIComponent(periodoClave)}`);

// --- Cartera (CxC / CxP) ---
export interface CarteraDocItem {
  id: number;
  tipoCartera: 'CXC' | 'CXP';
  origenTipo: string;
  numeroDocumento: string;
  terceroIdentificacion: string;
  terceroNombre: string;
  fechaEmision: string;
  fechaVencimiento: string;
  moneda: string;
  montoOriginal: number;
  saldoPendiente: number;
  estado: string;
  diasVencido?: number;
  tramo?: string;
  pagos: Array<{ id: number; fechaPago: string; tipoPago: string; referencia: string; montoAplicado: number; asientoId: number | null }>;
}

export const erpSyncCartera = () =>
  erpFetch<{ createdCxc: number; createdCxp: number }>('/api/erp/cartera/sync', { method: 'POST' });

export const erpGetCartera = (tipo: 'CXC' | 'CXP') =>
  erpFetch<{ items: CarteraDocItem[] }>(`/api/erp/cartera?tipo=${tipo}`);

export const erpGetCarteraAging = (tipo: 'CXC' | 'CXP', corte?: string) =>
  erpFetch<{
    tipoCartera: 'CXC' | 'CXP';
    corteFecha: string;
    buckets: { vigente: number; dias1a30: number; dias31a60: number; dias61a90: number; masDe90: number; totalPendiente: number };
    detalle: CarteraDocItem[];
  }>(`/api/erp/cartera/aging?tipo=${tipo}${corte ? `&corte=${encodeURIComponent(corte)}` : ''}`);

export const erpCreateCarteraDoc = (body: Record<string, unknown>) =>
  erpFetch<{ duplicated: boolean; documento: CarteraDocItem }>('/api/erp/cartera/documentos', { method: 'POST', body: JSON.stringify(body) });

export const erpApplyPago = (docId: number, body: {
  fechaPago: string;
  tipoPago: string;
  montoAplicado: number;
  referencia?: string;
  permitirSobrepago?: boolean;
  sobrepagoMotivo?: string;
}) =>
  erpFetch<{ duplicated: boolean; pago: Record<string, unknown>; documento?: CarteraDocItem }>(
    `/api/erp/cartera/documentos/${docId}/pagos`,
    { method: 'POST', body: JSON.stringify(body) }
  );

// --- Nómina Ecuador ---
export interface EmpleadoItem {
  id: number;
  identificacion: string;
  nombres: string;
  apellidos: string;
  email: string | null;
  fechaIngreso: string;
  tipoContrato: string;
  cargo: string;
  sueldoBase: number;
  acumulaXiii: boolean;
  acumulaXiv: boolean;
  acumulaFondoReserva: boolean;
  aplicaFondoReserva: boolean;
  bancoNombre: string | null;
  numeroCuenta: string | null;
  activo: boolean;
}

export interface RolPagoItem {
  id: number;
  periodoClave: string;
  fechaPago: string;
  sbuVigente: number;
  totalIngresos: number;
  totalDescuentos: number;
  totalIessPersonal: number;
  totalIessPatronal: number;
  totalProvisiones: number;
  totalNetoPagar: number;
  estado: string;
  asientoId: number | null;
  detalles?: Array<{
    id: number;
    empleadoId: number;
    identificacion: string;
    nombres: string;
    apellidos: string;
    cargo: string;
    diasTrabajados: number;
    sueldoGanado: number;
    horasExtra: number;
    bonificaciones: number;
    otrosIngresos: number;
    aporteIessPersonal: number;
    otrosDescuentos: number;
    liquidoRecibir: number;
    aporteIessPatronal: number;
    provXiii: number;
    provXiv: number;
    provVacaciones: number;
    provFondoReserva: number;
  }>;
}

export const erpGetEmpleados = () => erpFetch<{ items: EmpleadoItem[] }>('/api/erp/nomina/empleados');
export const erpSaveEmpleado = (body: Record<string, unknown>) =>
  erpFetch<{ empleado: EmpleadoItem }>('/api/erp/nomina/empleados', { method: 'POST', body: JSON.stringify(body) });
export const erpGetRolesPago = () => erpFetch<{ items: RolPagoItem[] }>('/api/erp/nomina/roles');
export const erpGetRolDetalle = (id: number) => erpFetch<{ rol: RolPagoItem }>(`/api/erp/nomina/roles/${id}`);
export const erpGenerarRolPago = (body: { periodoClave: string; sbuVigente?: number; contabilizar?: boolean }) =>
  erpFetch<{ duplicated: boolean; rol: RolPagoItem }>('/api/erp/nomina/roles/generar', { method: 'POST', body: JSON.stringify(body) });

export interface LaborParamsItem {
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

export const erpGetLaborParams = (anio?: number) =>
  erpFetch<{ item?: LaborParamsItem; items?: LaborParamsItem[] }>(
    anio ? `/api/erp/nomina/parametros?anio=${anio}` : '/api/erp/nomina/parametros'
  );

// --- Bancos y Conciliación ---
export const erpGetCuentasBancarias = () => erpFetch<{ items: Array<Record<string, unknown>> }>('/api/erp/bancos/cuentas');
export const erpCreateCuentaBancaria = (body: Record<string, unknown>) =>
  erpFetch<{ cuenta: Record<string, unknown> }>('/api/erp/bancos/cuentas', { method: 'POST', body: JSON.stringify(body) });
export const erpImportExtracto = (ctaId: number, body: Record<string, unknown>) =>
  erpFetch<{ duplicatedExtracto: boolean; insertados: number; duplicados: number }>(
    `/api/erp/bancos/cuentas/${ctaId}/extractos`,
    { method: 'POST', body: JSON.stringify(body) }
  );
export const erpRunAutoConciliacion = (body: { cuentaBancariaId: number; periodoClave: string; saldoBancoReportado: number }) =>
  erpFetch<Record<string, unknown>>('/api/erp/bancos/conciliaciones/auto', { method: 'POST', body: JSON.stringify(body) });
export const erpCloseConciliacion = (concId: number) =>
  erpFetch<Record<string, unknown>>(`/api/erp/bancos/conciliaciones/${concId}/cerrar`, { method: 'POST' });

// --- Cuota Plan SaaS ---
export const erpGetPlanCuota = () =>
  erpFetch<{ planId: string; maxRucs: number; limiteMes: number; usadosMes: number; restantesMes: number; permitido: boolean }>(
    '/api/erp/plan/cuota'
  );
