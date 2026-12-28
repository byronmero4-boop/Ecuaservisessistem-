export type AccountGroup =
  | 'ACTIVO'
  | 'PASIVO'
  | 'PATRIMONIO'
  | 'INGRESO'
  | 'COSTO'
  | 'GASTO';

export type AccountNature = 'DEUDORA' | 'ACREEDORA';

export type AccountSubgroup =
  | 'ACTIVO_CORRIENTE'
  | 'ACTIVO_NO_CORRIENTE'
  | 'PASIVO_CORRIENTE'
  | 'PASIVO_NO_CORRIENTE'
  | 'PATRIMONIO'
  | 'INGRESOS_OPERACIONALES'
  | 'DEVOLUCIONES_VENTAS'
  | 'OTROS_INGRESOS'
  | 'COSTO_VENTAS'
  | 'GASTOS_OPERACIONALES'
  | 'GASTOS_FINANCIEROS'
  | 'OTROS_GASTOS';

export type CashFlowCategory =
  | 'EFECTIVO'
  | 'OPERACION'
  | 'INVERSION'
  | 'FINANCIAMIENTO'
  | 'NINGUNO';

export interface CuentaContable {
  codigo: string;
  nombre: string;
  grupo: AccountGroup;
  naturaleza: AccountNature;
  subgrupo: AccountSubgroup;
  flujoEfectivo: CashFlowCategory;
  esMovimiento: boolean;
  saldoInicialDebe: number;
  saldoInicialHaber: number;
  activa: boolean;
  esSistema?: boolean;
}

export type AsientoTipo =
  | 'APERTURA'
  | 'DIARIO'
  | 'INGRESO'
  | 'EGRESO'
  | 'AJUSTE'
  | 'CIERRE'
  | 'AUTO_VENTA'
  | 'AUTO_COMPRA'
  | 'AUTO_RETENCION'
  | 'AUTO_BANCO';

export type AsientoEstado = 'BORRADOR' | 'CONTABILIZADO' | 'ANULADO';

export interface AsientoLinea {
  id: string;
  cuentaCodigo: string;
  descripcion?: string;
  debe: number;
  haber: number;
}

export interface AsientoContable {
  id: string;
  numero: string; // e.g. AS-2026-0001
  fecha: string; // YYYY-MM-DD
  tipo: AsientoTipo;
  glosa: string;
  referencia?: string;
  origenModulo?: 'VENTA' | 'NC_VENTA' | 'COMPRA' | 'NC_COMPRA' | 'RETENCION' | 'BANCO' | 'MANUAL';
  origenId?: string;
  estado: AsientoEstado;
  lineas: AsientoLinea[];
  createdAt: string;
}

export interface CuentaBancaria {
  id: string;
  banco: string;
  tipoCuenta: 'CORRIENTE' | 'AHORROS';
  numeroCuenta: string;
  cuentaContableCodigo: string;
  saldoInicialLibro: number;
  saldoInicialFecha: string; // YYYY-MM-DD
  activa: boolean;
}

export type MovimientoBancarioTipo =
  | 'DEPOSITO'
  | 'TRANSFERENCIA_RECIBIDA'
  | 'NOTA_CREDITO'
  | 'RETIRO'
  | 'CHEQUE'
  | 'TRANSFERENCIA_ENVIADA'
  | 'DEBITO_BANCARIO'
  | 'COMISION';

export interface MovimientoBancario {
  id: string;
  cuentaBancariaId: string;
  fecha: string; // YYYY-MM-DD
  tipo: MovimientoBancarioTipo;
  referencia: string;
  beneficiario: string;
  descripcion: string;
  monto: number; // Always positive; direction inferred from tipo
  conciliado: boolean;
  enLibros: boolean; // false = bank-only item pending journal entry (e.g. bank fee/interest)
  conciliacionId?: string;
  asientoId?: string;
}

export interface ConciliacionBancaria {
  id: string;
  cuentaBancariaId: string;
  periodo: string; // YYYY-MM
  fechaCorte: string; // YYYY-MM-DD
  saldoEstadoCuentaBanco: number;
  saldoLibrosAntes: number;
  depositosTransito: number;
  chequesTransito: number;
  notasCreditoNoReg: number;
  notasDebitoNoReg: number;
  saldoConciliadoBanco: number;
  saldoConciliadoLibros: number;
  diferencia: number;
  cerrada: boolean;
  cerradaAt?: string;
  notas?: string;
}

export interface ContabilidadData {
  planCuentas: CuentaContable[];
  asientos: AsientoContable[];
  cuentasBancarias: CuentaBancaria[];
  movimientosBancarios: MovimientoBancario[];
  conciliaciones: ConciliacionBancaria[];
  tarifaIrSociedades?: number; // Default 25% (Ecuador LRTI Art. 37)
  calcularParticipacionTrabajadores?: boolean; // 15% Código del Trabajo
  lastAutoSyncAt?: string;
}

export const ASIENTO_TIPO_LABELS: Record<AsientoTipo, string> = {
  APERTURA: 'Apertura',
  DIARIO: 'Diario',
  INGRESO: 'Ingreso',
  EGRESO: 'Egreso',
  AJUSTE: 'Ajuste',
  CIERRE: 'Cierre',
  AUTO_VENTA: 'Auto · Venta SRI',
  AUTO_COMPRA: 'Auto · Compra SRI',
  AUTO_RETENCION: 'Auto · Retención',
  AUTO_BANCO: 'Auto · Ajuste bancario',
};

export const MOVIMIENTO_BANCARIO_LABELS: Record<MovimientoBancarioTipo, string> = {
  DEPOSITO: 'Depósito',
  TRANSFERENCIA_RECIBIDA: 'Transferencia recibida',
  NOTA_CREDITO: 'Nota de crédito bancaria / Interés',
  RETIRO: 'Retiro',
  CHEQUE: 'Cheque emitido',
  TRANSFERENCIA_ENVIADA: 'Transferencia enviada',
  DEBITO_BANCARIO: 'Nota de débito bancaria',
  COMISION: 'Comisión / Cargo bancario',
};

export function isBankInflow(tipo: MovimientoBancarioTipo): boolean {
  return tipo === 'DEPOSITO' || tipo === 'TRANSFERENCIA_RECIBIDA' || tipo === 'NOTA_CREDITO';
}

export const ACCOUNT_GROUP_LABELS: Record<AccountGroup, string> = {
  ACTIVO: 'Activo',
  PASIVO: 'Pasivo',
  PATRIMONIO: 'Patrimonio',
  INGRESO: 'Ingresos',
  COSTO: 'Costos',
  GASTO: 'Gastos',
};
