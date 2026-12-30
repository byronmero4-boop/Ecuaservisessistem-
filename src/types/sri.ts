import type { ContabilidadData } from './accounting';
import type { RucPlanConfig } from './plans';

export type TipoDocumentoSRI = '01' | '04'; // 01: Factura, 04: Nota de Crédito

export type TipoIdentificacionSRI = '04' | '05' | '06' | '07' | '08';

export type AmbienteSRI = '1' | '2'; // 1: Pruebas, 2: Producción

export type CodigoPorcentajeIVA = '0' | '2' | '4' | '5' | '6' | '7';

export type FormaPagoCodigoSRI =
  | '01'
  | '15'
  | '16'
  | '17'
  | '18'
  | '19'
  | '20'
  | '21';

export type EstadoComprobante =
  | 'REGISTRADO'
  | 'AUTORIZADO'
  | 'ANULADO';

export type TipoComprobanteRecibido =
  | '01' // Factura de compra
  | '02' // Nota de venta (RIMPE / preimpresa)
  | '03' // Liquidación de compra
  | '04' // Nota de crédito recibida
  | '05' // Nota de débito recibida
  | '07'; // Comprobante de retención recibido

export const TIPOS_RECIBIDOS_LABELS: Record<TipoComprobanteRecibido, string> = {
  '01': 'Factura de compra',
  '02': 'Nota de venta (RIMPE)',
  '03': 'Liquidación de compra',
  '04': 'Nota de crédito',
  '05': 'Nota de débito',
  '07': 'Retención',
};

export interface RetencionDetalle {
  codigo: '1' | '2' | '6'; // 1: Renta, 2: IVA, 6: ISD
  codigoRetencion: string;
  baseImponible: number;
  porcentaje: number;
  valorRetenido: number;
  numDocSustento: string; // e.g. 001-020-000079058
  fechaEmisionDocSustento?: string;
}

export interface ComprobanteRecibido {
  id: string;
  tipo: TipoComprobanteRecibido;
  rucEmisor: string;
  razonSocialEmisor: string;
  numeroComprobante: string; // 001-002-000012345
  claveAcceso: string;
  numeroAutorizacion?: string; // 10-digit SRI imprenta authorization for physical/preprinted docs
  esFisico?: boolean;
  fechaEmision: string; // YYYY-MM-DD
  fechaAutorizacion?: string;
  identificacionReceptor: string;
  valorSinImpuestos: number;
  baseIva0?: number;
  baseIvaGravada?: number;
  iva: number;
  importeTotal: number;
  sustentoTributario?: string; // ATS sustento code (01, 02, 06, 07, 00)
  formaPago?: string; // ATS payment code (01, 16, 19, 20)
  numDocModificado?: string; // Para NC / ND o factura sustento de retención
  valorRetencionRenta: number;
  valorRetencionIva: number;
  detallesRetencion?: RetencionDetalle[];
  observacion?: string;
  origenArchivo?: string;
  importedAt: string;
}

export const TIPOS_IDENTIFICACION: { codigo: TipoIdentificacionSRI; label: string }[] = [
  { codigo: '04', label: 'RUC' },
  { codigo: '05', label: 'Cédula' },
  { codigo: '06', label: 'Pasaporte' },
  { codigo: '07', label: 'Consumidor Final' },
  { codigo: '08', label: 'Identificación del Exterior' },
];

export const FORMAS_PAGO_SRI: { codigo: FormaPagoCodigoSRI; label: string; shortLabel: string }[] = [
  { codigo: '01', label: 'SIN UTILIZACIÓN DEL SISTEMA FINANCIERO', shortLabel: 'Efectivo' },
  { codigo: '16', label: 'TARJETA DE DÉBITO', shortLabel: 'Tarjeta de débito' },
  { codigo: '19', label: 'TARJETA DE CRÉDITO', shortLabel: 'Tarjeta de crédito' },
  { codigo: '20', label: 'OTROS CON UTILIZACIÓN DEL SISTEMA FINANCIERO', shortLabel: 'Transferencia / Sist. Fin.' },
  { codigo: '15', label: 'COMPENSACIÓN DE DEUDAS', shortLabel: 'Compensación' },
  { codigo: '17', label: 'DINERO ELECTRÓNICO', shortLabel: 'Dinero electrónico' },
  { codigo: '18', label: 'TARJETA PREPAGO', shortLabel: 'Tarjeta prepago' },
  { codigo: '21', label: 'ENDOSO DE TÍTULOS', shortLabel: 'Endoso de títulos' },
];

export const TARIFAS_IVA_SRI: {
  codigo: CodigoPorcentajeIVA;
  porcentaje: number;
  label: string;
  shortLabel: string;
}[] = [
  { codigo: '4', porcentaje: 15, label: 'IVA 15%', shortLabel: '15' },
  { codigo: '5', porcentaje: 5, label: 'IVA 5%', shortLabel: '5' },
  { codigo: '2', porcentaje: 12, label: 'IVA 12%', shortLabel: '12' },
  { codigo: '0', porcentaje: 0, label: 'IVA 0%', shortLabel: '0' },
  { codigo: '6', porcentaje: 0, label: 'No Objeto de IVA', shortLabel: 'NO' },
  { codigo: '7', porcentaje: 0, label: 'Exento de IVA', shortLabel: 'EX' },
];

export interface AdditionalField {
  nombre: string;
  valor: string;
}

export interface EstablecimientoSRI {
  id: string;
  codigo: string; // '001', '002', etc.
  puntoEmision: string; // '001', '002', etc.
  nombreComercial: string;
  direccion: string;
  tipoLugar?: string;
  provincia?: string;
  ciudad?: string;
  parroquia?: string;
  estado: 'ABIERTO' | 'CERRADO';
  secuencialFactura: number;
  secuencialNotaCredito: number;
  telefono?: string;
  email?: string;
  codigoVerificacion?: string;
}

export interface IssuerConfig {
  razonSocial: string;
  nombreComercial: string;
  ruc: string;
  dirMatriz: string;
  dirEstablecimiento: string;
  establecimiento: string;
  puntoEmision: string;
  secuencialFactura: number;
  secuencialNotaCredito: number;
  ambiente: AmbienteSRI;
  obligadoContabilidad: 'SI' | 'NO';
  contribuyenteEspecial: string;
  agenteRetencion: string;
  contribuyenteRimpe: '' | 'CONTRIBUYENTE RÉGIMEN RIMPE' | 'CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE';
  telefono: string;
  email: string;
  sitioWeb: string;
  provincia: string;
  ciudad: string;
  plaza: string;
  logoDataUrl: string;
  camposAdicionalesBase: AdditionalField[];
  establecimientos?: EstablecimientoSRI[];
  obligacionesTributarias?: string[];
  obligacionesCumplidas?: Record<string, ObligacionCumplidaRecord>;
  actividadesEconomicas?: string[];
  estadoRuc?: string;
  tipoContribuyente?: string;
  regimenTributario?: string;
  rucCertVerificacion?: string;
  rucCertActualizadoAt?: string;
  formatoNumerico?: NumberFormatMode;
  tipoActividad?: TipoActividadRuc;
  llevaInventario?: boolean;
  /** Activación opcional (principalmente personas jurídicas) del módulo de Contabilidad Completa NIIF. */
  contabilidadCompleta?: boolean;
  contabilidad?: ContabilidadData;
  /** Configuración de plan, estado de pago y módulos administrada por la plataforma. */
  planConfig?: RucPlanConfig;
}

export interface ObligacionCumplidaRecord {
  presentedAt: string; // ISO timestamp
  markedByName?: string;
}

export type TipoActividadRuc = 'BIENES' | 'SERVICIOS' | 'MIXTO';

export type NumberFormatMode = 'dot' | 'comma'; // 'dot': 1,234.56 | 'comma': 1.234,56

export interface Client {
  id: string;
  tipoIdentificacion: TipoIdentificacionSRI;
  identificacion: string;
  razonSocial: string;
  direccion: string;
  telefono: string;
  celular: string;
  email: string;
  provincia: string;
  ciudad: string;
  plaza: string;
}

export interface Product {
  id: string;
  codigoPrincipal: string;
  codigoAuxiliar: string;
  descripcion: string;
  unidad: string;
  precioUnitario: number;
  ivaCodigo: CodigoPorcentajeIVA;
  iceValor: number;
  stock?: number;
  stockMinimo?: number;
  manejaInventario?: boolean;
  costoPromedio?: number;
  categoria?: string;
  bodega?: string;
}

export interface DocumentItem {
  id: string;
  codigoPrincipal: string;
  codigoAuxiliar: string;
  descripcion: string;
  unidad: string;
  cantidad: number;
  precioUnitario: number;
  descuentoPorcentaje: number;
  descuentoValor: number;
  ivaCodigo: CodigoPorcentajeIVA;
  iceValor: number;
}

export interface PaymentEntry {
  formaPago: FormaPagoCodigoSRI;
  total: number;
  plazo: number;
  unidadTiempo: 'Dias' | 'Meses' | 'Años';
}

export interface TotalsSummary {
  subtotalIva15: number;
  subtotalIva12: number;
  subtotalIva5: number;
  subtotalIva0: number;
  subtotalNoObjeto: number;
  subtotalExento: number;
  totalSinImpuestos: number;
  totalDescuento: number;
  totalIce: number;
  iva15: number;
  iva12: number;
  iva5: number;
  totalIva: number;
  propina: number;
  importeTotal: number;
  impuestosAgrupados: {
    codigo: '2';
    codigoPorcentaje: CodigoPorcentajeIVA;
    tarifa: number;
    baseImponible: number;
    valor: number;
  }[];
}

export interface Comprobante {
  id: string;
  tipoDocumento: TipoDocumentoSRI;
  estado: EstadoComprobante;
  esEjemploAutorizado?: boolean;
  emisor: {
    razonSocial: string;
    nombreComercial: string;
    ruc: string;
    dirMatriz: string;
    dirEstablecimiento: string;
    obligadoContabilidad: 'SI' | 'NO';
    contribuyenteEspecial: string;
    agenteRetencion: string;
    contribuyenteRimpe: string;
    sitioWeb: string;
    logoDataUrl: string;
  };
  ambiente: AmbienteSRI;
  tipoEmision: '1';
  estab: string;
  ptoEmi: string;
  secuencial: string;
  numeroCompleto: string;
  claveAcceso: string;
  numeroAutorizacion: string;
  fechaEmision: string;
  fechaVencimiento: string;
  fechaAutorizacionISO: string;
  comprador: {
    tipoIdentificacion: TipoIdentificacionSRI;
    identificacion: string;
    razonSocial: string;
    direccion: string;
    telefono: string;
    celular: string;
    email: string;
    provincia: string;
    ciudad: string;
    plaza: string;
    lugar: string;
  };
  formaPagoEtiqueta: string;
  pagos: PaymentEntry[];
  items: DocumentItem[];
  propina: number;
  totales: TotalsSummary;
  camposAdicionales: AdditionalField[];
  docModificado?: {
    facturaId?: string;
    codDocModificado: '01';
    numDocModificado: string;
    fechaEmisionDocSustento: string;
    motivo: string;
  };
  sriEstado?: 'PENDIENTE' | 'RECIBIDA' | 'DEVUELTA' | 'AUTORIZADA' | 'NO_AUTORIZADA';
  sriMensajes?: {
    identificador: string;
    mensaje: string;
    informacionAdicional?: string;
    tipo: string;
  }[];
  sriUltimoIntentoISO?: string;
  sriXmlFirmado?: string;
  sriXmlAutorizado?: string;
  createdAt: string;
}

export interface P12CertificateInfo {
  fileName: string;
  subjectName: string;
  issuerName: string;
  serialNumber: string;
  rucDetected?: string;
  validFrom: string; // ISO
  validTo: string; // ISO
  uploadedAt: string; // ISO
  hasStoredCredential?: boolean;
}

export interface UserAccount {
  ruc: string; // 13-digit RUC (unique key)
  razonSocial: string;
  nombreComercial: string;
  email: string;
  passwordHash: string; // PBKDF2-SHA256 hex (empty only for quick-entry demo profile)
  passwordSalt: string; // 16-byte hex
  isDemo?: boolean;
  certificate?: P12CertificateInfo;
  createdAt: string;
}

export type TipoComercialDoc = 'COT' | 'NE'; // COT: Cotización, NE: Nota de entrega

export type EstadoComercialDoc =
  | 'PENDIENTE'
  | 'APROBADA'
  | 'ENTREGADA'
  | 'FACTURADA'
  | 'ANULADA';

export interface DocumentoComercial {
  id: string;
  tipo: TipoComercialDoc;
  secuencial: number;
  numero: string; // e.g. COT-000001 or NE-000001
  estado: EstadoComercialDoc;
  fechaEmision: string; // YYYY-MM-DD
  fechaValidez?: string; // YYYY-MM-DD (Cotización)
  cliente: {
    id?: string;
    tipoIdentificacion: TipoIdentificacionSRI;
    identificacion: string;
    razonSocial: string;
    direccion: string;
    telefono: string;
    email: string;
  };
  items: DocumentItem[];
  totales: TotalsSummary;
  observaciones: string;
  responsable: string;
  descuentaInventario: boolean;
  origenCotizacionId?: string;
  origenCotizacionNumero?: string;
  facturaId?: string;
  facturaNumero?: string;
  createdAt: string;
}

export interface InventarioMovimiento {
  id: string;
  productId: string;
  codigoPrincipal: string;
  descripcion: string;
  tipo: 'ENTRADA' | 'SALIDA' | 'AJUSTE' | 'REVERSION';
  cantidad: number;
  stockResultante: number;
  referencia: string;
  fecha: string; // YYYY-MM-DD
  costoUnitario?: number;
  stockAnterior?: number;
  nota?: string;
  createdAt: string;
}

export type AppSection =
  | 'resumen'
  | 'facturas'
  | 'notas-credito'
  | 'retenciones'
  | 'guias-remision'
  | 'comercial'
  | 'inventarios'
  | 'compras'
  | 'cruce-sri'
  | 'declaracion-iva'
  | 'ats'
  | 'contabilidad'
  | 'cartera'
  | 'nomina'
  | 'portal-multiempresa'
  | 'reportes'
  | 'catalogos'
  | 'configuracion';
