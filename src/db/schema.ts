import { sql } from 'drizzle-orm';
import {
  AnyPgColumn,
  bigint,
  bigserial,
  boolean,
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import type {
  Client,
  Comprobante,
  ComprobanteRecibido,
  DocumentoComercial,
  InventarioMovimiento,
  IssuerConfig,
  Product,
} from '../types/sri.ts';

export interface IvaAdjustmentRecord {
  c605CreditoMesAntAdq: number;
  c606CreditoMesAntRet: number;
  c903InteresMora: number;
  c904Multa: number;
}

export type RucMembershipRole = 'OWNER' | 'ADMIN' | 'ACCOUNTANT' | 'OPERATOR';
export type RucMembershipStatus = 'ACTIVO' | 'SUSPENDIDO';
export type SriEstado = 'RECIBIDA' | 'DEVUELTA' | 'AUTORIZADA' | 'NO_AUTORIZADA' | 'ANULADA';
export type PagoEstado = 'PENDIENTE' | 'PARCIAL' | 'PAGADO' | 'ANULADO';
export type SriJobEstado = 'PENDING' | 'PROCESSING' | 'RETRYING' | 'COMPLETED' | 'DEAD_LETTER';
export type SriJobAccion = 'RECEPCION' | 'AUTORIZACION' | 'ANULACION';
export type SriJobEntidad = 'COMPROBANTE' | 'GUIA_REMISION' | 'RETENCION';
export type InvTipoMov =
  | 'ENTRADA'
  | 'SALIDA'
  | 'AJUSTE'
  | 'REVERSION'
  | 'TRASLADO_IN'
  | 'TRASLADO_OUT';
export type AuditAccion =
  | 'INSERT'
  | 'UPDATE'
  | 'DELETE'
  | 'LOGIN'
  | 'REVOKE'
  | 'SIGN'
  | 'ANULAR'
  | 'CIERRE'
  | 'REABRIR'
  | 'CONCILIAR'
  | 'ROTATE';

export type CuentaGrupo = 'ACTIVO' | 'PASIVO' | 'PATRIMONIO' | 'INGRESO' | 'COSTO' | 'GASTO';
export type CuentaNaturaleza = 'DEUDORA' | 'ACREEDORA';
export type PeriodoContableEstado = 'ABIERTO' | 'CERRADO' | 'CONCILIADO';
export type AsientoEstado = 'BORRADOR' | 'CONTABILIZADO' | 'ANULADO' | 'REVERSO';
export type ImportBatchTipo =
  | 'XML_COMPRAS'
  | 'XML_VENTAS'
  | 'ZIP_SRI'
  | 'EXCEL_ATS'
  | 'EXTRACTO_BANCARIO';
export type ImportBatchEstado = 'PENDIENTE' | 'PREVIEW' | 'CONTABILIZADO' | 'ERROR';
export type ReglaAmbito = 'COMPRA' | 'VENTA' | 'RETENCION' | 'NC' | 'ND' | 'BANCO';
export type CarteraTipo = 'CXC' | 'CXP';
export type PagoAplicadoTipo =
  | 'EFECTIVO'
  | 'TRANSFERENCIA'
  | 'CHEQUE'
  | 'TARJETA'
  | 'RETENCION_CRUCE'
  | 'NC_CRUCE'
  | 'COMPENSACION';
export type RubroNominaTipo =
  | 'INGRESO'
  | 'DESCUENTO'
  | 'APORTE_PERSONAL'
  | 'APORTE_PATRONAL'
  | 'PROVISION';
export type RolPagoEstado = 'BORRADOR' | 'APROBADO' | 'CONTABILIZADO' | 'ANULADO';
export type MovimientoBancarioTipo = 'DEBITO' | 'CREDITO';
export type MovimientoConciliacionEstado = 'PENDIENTE' | 'CONCILIADO' | 'AJUSTADO';
export type ConciliacionEstado = 'BORRADOR' | 'CERRADA' | 'CONCILIADA';

// ----------------------------------------------------------------------------
// 1. IDENTIDAD, TENANTS, MEMBRESÍAS Y SESIONES
// ----------------------------------------------------------------------------

export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    uid: text('uid').notNull().unique(),
    email: text('email').notNull(),
    displayName: text('display_name'),
    ruc: varchar('ruc', { length: 13 }),
    passwordHash: text('password_hash').default('').notNull(),
    passwordSalt: text('password_salt').default('').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('users_email_lower_uq').on(sql`lower(${table.email})`),
    check('chk_users_ruc', sql`${table.ruc} IS NULL OR ${table.ruc} ~ '^[0-9]{13}$'`),
  ]
);

export const rucAccounts = pgTable(
  'ruc_accounts',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    ruc: varchar('ruc', { length: 13 }).notNull(),
    razonSocial: text('razon_social').notNull(),
    nombreComercial: text('nombre_comercial').notNull(),
    email: text('email').default('').notNull(),
    isDemo: boolean('is_demo').default(false).notNull(),
    issuerConfig: jsonb('issuer_config').$type<IssuerConfig>().notNull(),
    ivaAdjustments: jsonb('iva_adjustments')
      .$type<Record<string, IvaAdjustmentRecord>>()
      .default({})
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('ruc_accounts_user_ruc_idx').on(table.userId, table.ruc),
    index('idx_ruc_accounts_ruc').on(table.ruc),
    check('chk_ruc_accounts_ruc', sql`${table.ruc} ~ '^[0-9]{13}$'`),
  ]
);

export const rucMemberships = pgTable(
  'ruc_memberships',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    rucAccountId: integer('ruc_account_id')
      .references(() => rucAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    role: varchar('role', { length: 16 }).$type<RucMembershipRole>().notNull(),
    estado: varchar('estado', { length: 16 })
      .$type<RucMembershipStatus>()
      .default('ACTIVO')
      .notNull(),
    invitedByUserId: integer('invited_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('ruc_memberships_user_account_idx').on(table.userId, table.rucAccountId),
    index('ruc_memberships_account_idx').on(table.rucAccountId, table.role),
    uniqueIndex('uq_ruc_membership_single_owner')
      .on(table.rucAccountId)
      .where(sql`${table.role} = 'OWNER' AND ${table.estado} = 'ACTIVO'`),
    check('chk_membership_role', sql`${table.role} IN ('OWNER', 'ADMIN', 'ACCOUNTANT', 'OPERATOR')`),
    check('chk_membership_estado', sql`${table.estado} IN ('ACTIVO', 'SUSPENDIDO')`),
  ]
);

export const sessions = pgTable(
  'sessions',
  {
    id: serial('id').primaryKey(),
    tokenHash: text('token_hash').notNull().unique(),
    rucAccountId: integer('ruc_account_id')
      .references(() => rucAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    tokenFamilyId: uuid('token_family_id').defaultRandom().notNull(),
    replacedByHash: text('replaced_by_hash'),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokeReason: text('revoke_reason'),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).defaultNow().notNull(),
    ipAddress: varchar('ip_address', { length: 64 }),
    userAgent: text('user_agent'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('sessions_account_active_idx').on(table.rucAccountId, table.revokedAt, table.expiresAt),
    index('sessions_family_idx').on(table.tokenFamilyId),
    check('chk_sessions_exp', sql`${table.expiresAt} > ${table.createdAt}`),
  ]
);

// ----------------------------------------------------------------------------
// 2. BÓVEDA .P12
// ----------------------------------------------------------------------------

export const p12Vault = pgTable(
  'p12_vault',
  {
    id: serial('id').primaryKey(),
    rucAccountId: integer('ruc_account_id')
      .notNull()
      .unique()
      .references(() => rucAccounts.id, { onDelete: 'cascade' }),
    fileName: text('file_name').notNull(),
    subjectName: text('subject_name'),
    issuerName: text('issuer_name'),
    rucDetected: varchar('ruc_detected', { length: 13 }),
    certSerial: text('cert_serial'),
    validFrom: timestamp('valid_from', { withTimezone: true }),
    certNotAfter: timestamp('cert_not_after', { withTimezone: true }),
    uploadedAt: timestamp('uploaded_at', { withTimezone: true }).defaultNow().notNull(),
    kmsKeyVersion: text('kms_key_version').default('v1').notNull(),
    rotatedAt: timestamp('rotated_at', { withTimezone: true }),
    p12Ciphertext: text('p12_ciphertext').notNull(),
    p12Iv: text('p12_iv').notNull(),
    p12Tag: text('p12_tag').notNull(),
    passwordCiphertext: text('password_ciphertext').notNull(),
    passwordIv: text('password_iv').notNull(),
    passwordTag: text('password_tag').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      'chk_p12_ruc_detected',
      sql`${table.rucDetected} IS NULL OR ${table.rucDetected} ~ '^[0-9]{13}$'`
    ),
  ]
);

// ----------------------------------------------------------------------------
// 3. CATÁLOGOS BASE MULTI-TENANT (CLIENTES, PRODUCTOS, BODEGAS)
// ----------------------------------------------------------------------------

export const clients = pgTable(
  'clients',
  {
    id: serial('id').primaryKey(),
    rucAccountId: integer('ruc_account_id')
      .references(() => rucAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    externalId: text('external_id').notNull(),
    identificacion: text('identificacion').notNull(),
    tipoIdentificacion: varchar('tipo_identificacion', { length: 2 }),
    razonSocial: text('razon_social'),
    email: text('email'),
    esCliente: boolean('es_cliente').default(true).notNull(),
    esProveedor: boolean('es_proveedor').default(false).notNull(),
    diasCredito: integer('dias_credito').default(0).notNull(),
    cuentaCxcCodigo: varchar('cuenta_cxc_codigo', { length: 32 }),
    cuentaCxpCodigo: varchar('cuenta_cxp_codigo', { length: 32 }),
    payload: jsonb('payload').$type<Client>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('uq_clients_id_tenant').on(table.id, table.rucAccountId),
    uniqueIndex('clients_account_ext_idx').on(table.rucAccountId, table.externalId),
    index('clients_account_ident_idx').on(table.rucAccountId, table.identificacion),
    check('chk_clients_dias_credito', sql`${table.diasCredito} >= 0 AND ${table.diasCredito} <= 730`),
  ]
);

export const products = pgTable(
  'products',
  {
    id: serial('id').primaryKey(),
    rucAccountId: integer('ruc_account_id')
      .references(() => rucAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    externalId: text('external_id').notNull(),
    codigoPrincipal: text('codigo_principal').notNull(),
    descripcion: text('descripcion'),
    tipoItem: varchar('tipo_item', { length: 12 }).default('BIEN').notNull(),
    ivaCodigo: varchar('iva_codigo', { length: 2 }).default('4').notNull(),
    ivaTarifa: numeric('iva_tarifa', { precision: 5, scale: 2 }).default('15.00').notNull(),
    precioUnitario: numeric('precio_unitario', { precision: 14, scale: 4 }).default('0.0000').notNull(),
    costoPromedio: numeric('costo_promedio', { precision: 14, scale: 6 }).default('0.000000').notNull(),
    manejaInventario: boolean('maneja_inventario').default(true).notNull(),
    cuentaIngresoCodigo: varchar('cuenta_ingreso_codigo', { length: 32 }),
    cuentaCostoCodigo: varchar('cuenta_costo_codigo', { length: 32 }),
    cuentaInventarioCodigo: varchar('cuenta_inventario_codigo', { length: 32 }),
    cuentaGastoCodigo: varchar('cuenta_gasto_codigo', { length: 32 }),
    payload: jsonb('payload').$type<Product>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('uq_products_id_tenant').on(table.id, table.rucAccountId),
    uniqueIndex('products_account_ext_idx').on(table.rucAccountId, table.externalId),
    index('products_account_cod_idx').on(table.rucAccountId, table.codigoPrincipal),
    check('chk_products_tipo_item', sql`${table.tipoItem} IN ('BIEN', 'SERVICIO')`),
    check('chk_products_iva_codigo', sql`${table.ivaCodigo} IN ('0', '2', '4', '5', '6', '7')`),
    check('chk_products_montos_no_neg', sql`${table.ivaTarifa} >= 0 AND ${table.precioUnitario} >= 0 AND ${table.costoPromedio} >= 0`),
  ]
);

export const bodegas = pgTable(
  'bodegas',
  {
    id: serial('id').primaryKey(),
    rucAccountId: integer('ruc_account_id')
      .references(() => rucAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    codigo: varchar('codigo', { length: 20 }).notNull(),
    nombre: text('nombre').notNull(),
    estab: char('estab', { length: 3 }),
    direccion: text('direccion'),
    esPrincipal: boolean('es_principal').default(false).notNull(),
    activa: boolean('activa').default(true).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('uq_bodegas_id_tenant').on(table.id, table.rucAccountId),
    uniqueIndex('uq_bodegas_account_codigo').on(table.rucAccountId, table.codigo),
    uniqueIndex('uq_bodegas_principal')
      .on(table.rucAccountId)
      .where(sql`${table.esPrincipal} = true AND ${table.activa} = true`),
    check('chk_bodegas_estab', sql`${table.estab} IS NULL OR ${table.estab} ~ '^[0-9]{3}$'`),
  ]
);

// ----------------------------------------------------------------------------
// 4. COMPROBANTES EMITIDOS Y RECIBIDOS
// ----------------------------------------------------------------------------

export const comprobantes = pgTable(
  'comprobantes',
  {
    id: serial('id').primaryKey(),
    rucAccountId: integer('ruc_account_id')
      .references(() => rucAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    externalId: text('external_id').notNull(),
    tipoDocumento: varchar('tipo_documento', { length: 4 }).notNull(),
    numeroCompleto: text('numero_completo').notNull(),
    fechaEmision: varchar('fecha_emision', { length: 20 }).notNull(),
    estado: varchar('estado', { length: 24 }).notNull(),
    ambiente: char('ambiente', { length: 1 }).default('1').notNull(),
    estab: char('estab', { length: 3 }),
    ptoEmi: char('pto_emi', { length: 3 }),
    secuencial: char('secuencial', { length: 9 }),
    claveAcceso: varchar('clave_acceso', { length: 49 }),
    numeroAutorizacion: varchar('numero_autorizacion', { length: 49 }),
    fechaEmisionDt: date('fecha_emision_dt'),
    fechaAutorizacion: timestamp('fecha_autorizacion', { withTimezone: true }),
    estadoSri: varchar('estado_sri', { length: 20 })
      .$type<SriEstado>()
      .default('RECIBIDA')
      .notNull(),
    subtotalNoIva: numeric('subtotal_no_iva', { precision: 14, scale: 2 })
      .default('0.00')
      .notNull(),
    subtotalIva: numeric('subtotal_iva', { precision: 14, scale: 2 }).default('0.00').notNull(),
    montoIva: numeric('monto_iva', { precision: 14, scale: 2 }).default('0.00').notNull(),
    total: numeric('total', { precision: 14, scale: 2 }).default('0.00').notNull(),
    sustentoTributario: char('sustento_tributario', { length: 2 }),
    estadoPago: varchar('estado_pago', { length: 20 })
      .$type<PagoEstado>()
      .default('PENDIENTE')
      .notNull(),
    docModificadoNum: varchar('doc_modificado_num', { length: 17 }),
    payload: jsonb('payload').$type<Comprobante>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('uq_comprobantes_id_tenant').on(table.id, table.rucAccountId),
    uniqueIndex('comprobantes_account_ext_idx').on(table.rucAccountId, table.externalId),
    uniqueIndex('uq_comp_amb_clave')
      .on(table.rucAccountId, table.ambiente, table.claveAcceso)
      .where(sql`${table.claveAcceso} IS NOT NULL AND ${table.claveAcceso} <> ''`),
    uniqueIndex('uq_comp_serie_amb')
      .on(
        table.rucAccountId,
        table.ambiente,
        table.tipoDocumento,
        table.estab,
        table.ptoEmi,
        table.secuencial
      )
      .where(
        sql`${table.estab} IS NOT NULL AND ${table.ptoEmi} IS NOT NULL AND ${table.secuencial} IS NOT NULL`
      ),
    index('idx_comp_periodo_f104').on(
      table.rucAccountId,
      table.ambiente,
      table.fechaEmisionDt,
      table.tipoDocumento,
      table.estadoSri
    ),
    check('chk_comp_tipo_doc', sql`${table.tipoDocumento} IN ('01', '03', '04', '05', '06', '07')`),
    check('chk_comp_ambiente', sql`${table.ambiente} IN ('1', '2')`),
    check('chk_comp_estab', sql`${table.estab} IS NULL OR ${table.estab} ~ '^[0-9]{3}$'`),
    check('chk_comp_pto_emi', sql`${table.ptoEmi} IS NULL OR ${table.ptoEmi} ~ '^[0-9]{3}$'`),
    check('chk_comp_secuencial', sql`${table.secuencial} IS NULL OR ${table.secuencial} ~ '^[0-9]{9}$'`),
    check(
      'chk_comp_estado_sri',
      sql`${table.estadoSri} IN ('RECIBIDA', 'DEVUELTA', 'AUTORIZADA', 'NO_AUTORIZADA', 'ANULADA')`
    ),
    check(
      'chk_comp_estado_pago',
      sql`${table.estadoPago} IN ('PENDIENTE', 'PARCIAL', 'PAGADO', 'ANULADO')`
    ),
    check(
      'chk_comp_clave_acceso',
      sql`${table.claveAcceso} IS NULL OR ${table.claveAcceso} ~ '^[0-9]{49}$'`
    ),
    check(
      'chk_comp_num_aut',
      sql`${table.numeroAutorizacion} IS NULL OR ${table.numeroAutorizacion} ~ '^[0-9]{49}$'`
    ),
    check(
      'chk_comp_sustento',
      sql`${table.sustentoTributario} IS NULL OR ${table.sustentoTributario} ~ '^[0-9]{2}$'`
    ),
    check(
      'chk_comp_doc_mod',
      sql`${table.docModificadoNum} IS NULL OR ${table.docModificadoNum} ~ '^[0-9]{3}-[0-9]{3}-[0-9]{9}$'`
    ),
    check(
      'chk_comp_montos_no_neg',
      sql`${table.subtotalNoIva} >= 0 AND ${table.subtotalIva} >= 0 AND ${table.montoIva} >= 0 AND ${table.total} >= 0`
    ),
  ]
);

export const recibidos = pgTable(
  'recibidos',
  {
    id: serial('id').primaryKey(),
    rucAccountId: integer('ruc_account_id')
      .references(() => rucAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    externalId: text('external_id').notNull(),
    tipo: varchar('tipo', { length: 8 }).notNull(),
    numeroComprobante: text('numero_comprobante').notNull(),
    fechaEmision: varchar('fecha_emision', { length: 20 }).notNull(),
    ambiente: char('ambiente', { length: 1 }).default('2').notNull(),
    rucEmisor: varchar('ruc_emisor', { length: 13 }),
    claveAcceso: varchar('clave_acceso', { length: 49 }),
    numeroAutorizacion: varchar('numero_autorizacion', { length: 49 }),
    fechaEmisionDt: date('fecha_emision_dt'),
    fechaAutorizacion: timestamp('fecha_autorizacion', { withTimezone: true }),
    estadoSri: varchar('estado_sri', { length: 20 })
      .$type<SriEstado>()
      .default('AUTORIZADA')
      .notNull(),
    subtotalNoIva: numeric('subtotal_no_iva', { precision: 14, scale: 2 })
      .default('0.00')
      .notNull(),
    subtotalIva: numeric('subtotal_iva', { precision: 14, scale: 2 }).default('0.00').notNull(),
    montoIva: numeric('monto_iva', { precision: 14, scale: 2 }).default('0.00').notNull(),
    total: numeric('total', { precision: 14, scale: 2 }).default('0.00').notNull(),
    sustentoTributario: char('sustento_tributario', { length: 2 }),
    estadoPago: varchar('estado_pago', { length: 20 })
      .$type<PagoEstado>()
      .default('PENDIENTE')
      .notNull(),
    numDocModificado: varchar('num_doc_modificado', { length: 17 }),
    payload: jsonb('payload').$type<ComprobanteRecibido>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('uq_recibidos_id_tenant').on(table.id, table.rucAccountId),
    uniqueIndex('recibidos_account_ext_idx').on(table.rucAccountId, table.externalId),
    uniqueIndex('uq_rec_clave')
      .on(table.rucAccountId, table.claveAcceso)
      .where(sql`${table.claveAcceso} IS NOT NULL AND ${table.claveAcceso} <> ''`),
    index('idx_rec_periodo_ats').on(
      table.rucAccountId,
      table.fechaEmisionDt,
      table.tipo,
      table.rucEmisor
    ),
    check('chk_rec_ambiente', sql`${table.ambiente} IN ('1', '2')`),
    check(
      'chk_rec_ruc_emisor',
      sql`${table.rucEmisor} IS NULL OR ${table.rucEmisor} ~ '^[0-9]{13}$'`
    ),
    check(
      'chk_rec_estado_sri',
      sql`${table.estadoSri} IN ('RECIBIDA', 'DEVUELTA', 'AUTORIZADA', 'NO_AUTORIZADA', 'ANULADA')`
    ),
    check(
      'chk_rec_estado_pago',
      sql`${table.estadoPago} IN ('PENDIENTE', 'PARCIAL', 'PAGADO', 'ANULADO')`
    ),
    check(
      'chk_rec_clave_acceso',
      sql`${table.claveAcceso} IS NULL OR ${table.claveAcceso} ~ '^[0-9]{49}$'`
    ),
    check(
      'chk_rec_num_aut',
      sql`${table.numeroAutorizacion} IS NULL OR ${table.numeroAutorizacion} ~ '^[0-9]{49}$'`
    ),
    check(
      'chk_rec_sustento',
      sql`${table.sustentoTributario} IS NULL OR ${table.sustentoTributario} ~ '^[0-9]{2}$'`
    ),
    check(
      'chk_rec_doc_mod',
      sql`${table.numDocModificado} IS NULL OR ${table.numDocModificado} ~ '^[0-9]{3}-[0-9]{3}-[0-9]{9}$'`
    ),
    check(
      'chk_rec_montos_no_neg',
      sql`${table.subtotalNoIva} >= 0 AND ${table.subtotalIva} >= 0 AND ${table.montoIva} >= 0 AND ${table.total} >= 0`
    ),
  ]
);

// ----------------------------------------------------------------------------
// 5. RETENCIONES, GUÍAS DE REMISIÓN Y DOCUMENTOS COMERCIALES
// ----------------------------------------------------------------------------

export const comprobanteRetenciones = pgTable(
  'comprobante_retenciones',
  {
    id: serial('id').primaryKey(),
    rucAccountId: integer('ruc_account_id')
      .references(() => rucAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    direccion: varchar('direccion', { length: 10 }).$type<'EMITIDA' | 'RECIBIDA'>().notNull(),
    comprobanteId: integer('comprobante_id'),
    recibidoId: integer('recibido_id'),
    claveAcceso: varchar('clave_acceso', { length: 49 }),
    codigoImpuesto: varchar('codigo_impuesto', { length: 2 }).notNull(),
    codigoRetencion: varchar('codigo_retencion', { length: 10 }).notNull(),
    baseImponible: numeric('base_imponible', { precision: 14, scale: 2 }).notNull(),
    porcentajeRetener: numeric('porcentaje_retener', { precision: 6, scale: 2 }).notNull(),
    valorRetenido: numeric('valor_retenido', { precision: 14, scale: 2 }).notNull(),
    codDocSustento: char('cod_doc_sustento', { length: 2 }).default('01').notNull(),
    numDocSustento: varchar('num_doc_sustento', { length: 17 }),
    fechaEmisionSustento: date('fecha_emision_sustento'),
    periodoFiscal: char('periodo_fiscal', { length: 7 }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      name: 'fk_ret_comprobante_tenant',
      columns: [table.comprobanteId, table.rucAccountId],
      foreignColumns: [comprobantes.id, comprobantes.rucAccountId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_ret_recibido_tenant',
      columns: [table.recibidoId, table.rucAccountId],
      foreignColumns: [recibidos.id, recibidos.rucAccountId],
    }).onDelete('cascade'),
    index('idx_ret_periodo').on(
      table.rucAccountId,
      table.direccion,
      table.periodoFiscal,
      table.codigoImpuesto
    ),
    uniqueIndex('uq_ret_idempotency').on(
      table.rucAccountId,
      table.direccion,
      sql`COALESCE(${table.comprobanteId}, 0)`,
      sql`COALESCE(${table.recibidoId}, 0)`,
      table.codigoImpuesto,
      table.codigoRetencion,
      sql`COALESCE(${table.numDocSustento}, '')`,
      table.baseImponible,
      table.porcentajeRetener
    ),
    check('chk_ret_direccion', sql`${table.direccion} IN ('EMITIDA', 'RECIBIDA')`),
    check('chk_ret_impuesto', sql`${table.codigoImpuesto} IN ('1', '2', '6')`),
    check(
      'chk_ret_clave',
      sql`${table.claveAcceso} IS NULL OR ${table.claveAcceso} ~ '^[0-9]{49}$'`
    ),
    check('chk_ret_cod_sustento', sql`${table.codDocSustento} ~ '^[0-9]{2}$'`),
    check(
      'chk_ret_num_sustento',
      sql`${table.numDocSustento} IS NULL OR ${table.numDocSustento} ~ '^[0-9]{3}-[0-9]{3}-[0-9]{9}$'`
    ),
    check(
      'chk_ret_periodo_fiscal',
      sql`${table.periodoFiscal} IS NULL OR ${table.periodoFiscal} ~ '^(0[1-9]|1[0-2])/[0-9]{4}$'`
    ),
    check(
      'chk_ret_montos',
      sql`${table.baseImponible} >= 0 AND ${table.porcentajeRetener} >= 0 AND ${table.porcentajeRetener} <= 100 AND ${table.valorRetenido} >= 0`
    ),
    check(
      'chk_ret_parent',
      sql`(${table.direccion} = 'EMITIDA' AND ${table.comprobanteId} IS NOT NULL AND ${table.recibidoId} IS NULL) OR (${table.direccion} = 'RECIBIDA' AND ${table.recibidoId} IS NOT NULL AND ${table.comprobanteId} IS NULL)`
    ),
  ]
);

export const guiasRemision = pgTable(
  'guias_remision',
  {
    id: serial('id').primaryKey(),
    rucAccountId: integer('ruc_account_id')
      .references(() => rucAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    comprobanteId: integer('comprobante_id'),
    ambiente: char('ambiente', { length: 1 }).default('1').notNull(),
    estab: char('estab', { length: 3 }).notNull(),
    ptoEmi: char('pto_emi', { length: 3 }).notNull(),
    secuencial: char('secuencial', { length: 9 }).notNull(),
    claveAcceso: varchar('clave_acceso', { length: 49 }),
    numeroAutorizacion: varchar('numero_autorizacion', { length: 49 }),
    fechaAutorizacion: timestamp('fecha_autorizacion', { withTimezone: true }),
    estadoSri: varchar('estado_sri', { length: 20 })
      .$type<SriEstado>()
      .default('RECIBIDA')
      .notNull(),
    dirPartida: text('dir_partida').notNull(),
    razonSocialTransp: text('razon_social_transp').notNull(),
    tipoIdTransp: char('tipo_id_transp', { length: 2 }).notNull(),
    idTransportista: varchar('id_transportista', { length: 20 }).notNull(),
    placa: varchar('placa', { length: 20 }).notNull(),
    fechaIniTransporte: date('fecha_ini_transporte').notNull(),
    fechaFinTransporte: date('fecha_fin_transporte').notNull(),
    identificacionDest: varchar('identificacion_dest', { length: 20 }).notNull(),
    razonSocialDest: text('razon_social_dest').notNull(),
    dirDestinatario: text('dir_destinatario').notNull(),
    motivoTraslado: text('motivo_traslado').notNull(),
    docAduaneroUnico: varchar('doc_aduanero_unico', { length: 40 }),
    codDocSustento: char('cod_doc_sustento', { length: 2 }),
    numDocSustento: varchar('num_doc_sustento', { length: 17 }),
    fechaEmisionSustento: date('fecha_emision_sustento'),
    ruta: text('ruta'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('uq_guias_id_tenant').on(table.id, table.rucAccountId),
    foreignKey({
      name: 'fk_guias_comprobante_tenant',
      columns: [table.comprobanteId, table.rucAccountId],
      foreignColumns: [comprobantes.id, comprobantes.rucAccountId],
    }).onDelete('restrict'),
    uniqueIndex('uq_guias_serie_amb').on(
      table.rucAccountId,
      table.ambiente,
      table.estab,
      table.ptoEmi,
      table.secuencial
    ),
    check('chk_guia_ambiente', sql`${table.ambiente} IN ('1', '2')`),
    check('chk_guia_estab', sql`${table.estab} ~ '^[0-9]{3}$'`),
    check('chk_guia_pto_emi', sql`${table.ptoEmi} ~ '^[0-9]{3}$'`),
    check('chk_guia_secuencial', sql`${table.secuencial} ~ '^[0-9]{9}$'`),
    check(
      'chk_guia_clave',
      sql`${table.claveAcceso} IS NULL OR ${table.claveAcceso} ~ '^[0-9]{49}$'`
    ),
    check(
      'chk_guia_estado_sri',
      sql`${table.estadoSri} IN ('RECIBIDA', 'DEVUELTA', 'AUTORIZADA', 'NO_AUTORIZADA', 'ANULADA')`
    ),
    check(
      'chk_guia_num_sustento',
      sql`${table.numDocSustento} IS NULL OR ${table.numDocSustento} ~ '^[0-9]{3}-[0-9]{3}-[0-9]{9}$'`
    ),
    check('chk_guia_fechas', sql`${table.fechaFinTransporte} >= ${table.fechaIniTransporte}`),
  ]
);

export const guiaRemisionDetalles = pgTable(
  'guia_remision_detalles',
  {
    id: serial('id').primaryKey(),
    rucAccountId: integer('ruc_account_id')
      .references(() => rucAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    guiaId: integer('guia_id').notNull(),
    codigoInterno: text('codigo_interno').notNull(),
    codigoAdicional: text('codigo_adicional'),
    descripcion: text('descripcion').notNull(),
    cantidad: numeric('cantidad', { precision: 14, scale: 4 }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'fk_guia_det_guia_tenant',
      columns: [table.guiaId, table.rucAccountId],
      foreignColumns: [guiasRemision.id, guiasRemision.rucAccountId],
    }).onDelete('cascade'),
    index('idx_guia_det_guia').on(table.rucAccountId, table.guiaId),
    check('chk_guia_det_cant', sql`${table.cantidad} > 0`),
  ]
);

export const comercialDocs = pgTable(
  'comercial_docs',
  {
    id: serial('id').primaryKey(),
    rucAccountId: integer('ruc_account_id')
      .references(() => rucAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    externalId: text('external_id').notNull(),
    tipo: varchar('tipo', { length: 8 }).notNull(),
    numero: text('numero').notNull(),
    estado: varchar('estado', { length: 24 }).notNull(),
    comprobanteId: integer('comprobante_id'),
    origenCotizacionExtId: text('origen_cotizacion_ext_id'),
    fechaEmisionDt: date('fecha_emision_dt'),
    payload: jsonb('payload').$type<DocumentoComercial>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      name: 'fk_comercial_comprobante_tenant',
      columns: [table.comprobanteId, table.rucAccountId],
      foreignColumns: [comprobantes.id, comprobantes.rucAccountId],
    }).onDelete('restrict'),
    uniqueIndex('comercial_docs_account_ext_idx').on(table.rucAccountId, table.externalId),
    index('idx_comercial_comprobante_idx').on(table.rucAccountId, table.comprobanteId),
  ]
);

// ----------------------------------------------------------------------------
// 6. AJUSTES F104, SECUENCIALES Y COLA SRI RESILIENTE
// ----------------------------------------------------------------------------

export const ivaPeriodAdjustments = pgTable(
  'iva_period_adjustments',
  {
    id: serial('id').primaryKey(),
    rucAccountId: integer('ruc_account_id')
      .references(() => rucAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    periodoClave: varchar('periodo_clave', { length: 16 }).notNull(),
    periodoTipo: varchar('periodo_tipo', { length: 10 }).default('MENSUAL').notNull(),
    c605CreditoMesAntAdq: numeric('c605_credito_mes_ant_adq', { precision: 14, scale: 2 })
      .default('0.00')
      .notNull(),
    c606CreditoMesAntRet: numeric('c606_credito_mes_ant_ret', { precision: 14, scale: 2 })
      .default('0.00')
      .notNull(),
    c903InteresMora: numeric('c903_interes_mora', { precision: 14, scale: 2 })
      .default('0.00')
      .notNull(),
    c904Multa: numeric('c904_multa', { precision: 14, scale: 2 }).default('0.00').notNull(),
    motivoAjuste: text('motivo_ajuste'),
    updatedByUserId: integer('updated_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('iva_period_adj_account_period_idx').on(table.rucAccountId, table.periodoClave),
    check('chk_iva_adj_tipo', sql`${table.periodoTipo} IN ('MENSUAL', 'SEMESTRAL')`),
    check(
      'chk_iva_adj_periodo_clave',
      sql`(${table.periodoTipo} = 'MENSUAL' AND ${table.periodoClave} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$') OR (${table.periodoTipo} = 'SEMESTRAL' AND ${table.periodoClave} ~ '^[0-9]{4}-S[12]$')`
    ),
    check(
      'chk_iva_adj_non_neg',
      sql`${table.c605CreditoMesAntAdq} >= 0 AND ${table.c606CreditoMesAntRet} >= 0 AND ${table.c903InteresMora} >= 0 AND ${table.c904Multa} >= 0`
    ),
  ]
);

export const sriSecuenciales = pgTable(
  'sri_secuenciales',
  {
    id: serial('id').primaryKey(),
    rucAccountId: integer('ruc_account_id')
      .references(() => rucAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    estab: char('estab', { length: 3 }).notNull(),
    ptoEmi: char('pto_emi', { length: 3 }).notNull(),
    tipoDocumento: char('tipo_documento', { length: 2 }).notNull(),
    ambiente: char('ambiente', { length: 1 }).notNull(),
    ultimoSecuencial: bigint('ultimo_secuencial', { mode: 'number' }).default(0).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_sri_secuenciales_series').on(
      table.rucAccountId,
      table.estab,
      table.ptoEmi,
      table.tipoDocumento,
      table.ambiente
    ),
    check('chk_sec_estab', sql`${table.estab} ~ '^[0-9]{3}$'`),
    check('chk_sec_pto', sql`${table.ptoEmi} ~ '^[0-9]{3}$'`),
    check('chk_sec_tipo', sql`${table.tipoDocumento} IN ('01', '03', '04', '05', '06', '07')`),
    check('chk_sec_ambiente', sql`${table.ambiente} IN ('1', '2')`),
    check('chk_sec_rango', sql`${table.ultimoSecuencial} >= 0 AND ${table.ultimoSecuencial} <= 999999999`),
  ]
);

export const sriJobs = pgTable(
  'sri_jobs',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    rucAccountId: integer('ruc_account_id')
      .references(() => rucAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    entidadTipo: varchar('entidad_tipo', { length: 20 }).$type<SriJobEntidad>().notNull(),
    entidadId: bigint('entidad_id', { mode: 'number' }).notNull(),
    ambiente: char('ambiente', { length: 1 }).notNull(),
    claveAcceso: varchar('clave_acceso', { length: 49 }).notNull(),
    accion: varchar('accion', { length: 20 }).$type<SriJobAccion>().notNull(),
    estado: varchar('estado', { length: 16 })
      .$type<SriJobEstado>()
      .default('PENDING')
      .notNull(),
    intentos: integer('intentos').default(0).notNull(),
    maxIntentos: integer('max_intentos').default(8).notNull(),
    nextRetryAt: timestamp('next_retry_at', { withTimezone: true }).defaultNow().notNull(),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    lockedBy: text('locked_by'),
    ultimoCodigoError: text('ultimo_codigo_error'),
    ultimoMensajeError: text('ultimo_mensaje_error'),
    deadLetterAt: timestamp('dead_letter_at', { withTimezone: true }),
    deadLetterReason: text('dead_letter_reason'),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolvedByUserId: integer('resolved_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    idempotencyKey: text('idempotency_key').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_sri_jobs_idem').on(table.rucAccountId, table.idempotencyKey),
    uniqueIndex('uq_sri_jobs_active')
      .on(table.rucAccountId, table.entidadTipo, table.entidadId, table.accion)
      .where(sql`${table.estado} IN ('PENDING', 'PROCESSING', 'RETRYING')`),
    index('idx_sri_jobs_poll')
      .on(table.estado, table.nextRetryAt)
      .where(sql`${table.estado} IN ('PENDING', 'RETRYING')`),
    index('idx_sri_jobs_dead_letter')
      .on(table.rucAccountId, table.deadLetterAt)
      .where(sql`${table.estado} = 'DEAD_LETTER'`),
    check('chk_job_entidad', sql`${table.entidadTipo} IN ('COMPROBANTE', 'GUIA_REMISION', 'RETENCION')`),
    check('chk_job_ambiente', sql`${table.ambiente} IN ('1', '2')`),
    check('chk_job_accion', sql`${table.accion} IN ('RECEPCION', 'AUTORIZACION', 'ANULACION')`),
    check(
      'chk_job_estado',
      sql`${table.estado} IN ('PENDING', 'PROCESSING', 'RETRYING', 'COMPLETED', 'DEAD_LETTER')`
    ),
    check('chk_job_clave', sql`${table.claveAcceso} ~ '^[0-9]{49}$'`),
    check(
      'chk_job_intentos',
      sql`${table.maxIntentos} >= 1 AND ${table.intentos} >= 0 AND ${table.intentos} <= ${table.maxIntentos}`
    ),
    check(
      'chk_job_lock_sync',
      sql`(${table.estado} = 'PROCESSING' AND ${table.lockedAt} IS NOT NULL AND ${table.lockedBy} IS NOT NULL) OR (${table.estado} <> 'PROCESSING' AND ${table.lockedAt} IS NULL AND ${table.lockedBy} IS NULL)`
    ),
  ]
);

// ----------------------------------------------------------------------------
// 7. KARDEX Y COSTEO MULTI-BODEGA
// ----------------------------------------------------------------------------

export const inventarioMovimientos = pgTable(
  'inventario_movimientos',
  {
    id: serial('id').primaryKey(),
    rucAccountId: integer('ruc_account_id')
      .references(() => rucAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    externalId: text('external_id').notNull(),
    codigoPrincipal: text('codigo_principal').notNull(),
    fecha: varchar('fecha', { length: 20 }).notNull(),
    productId: integer('product_id'),
    bodegaId: integer('bodega_id'),
    bodegaDestinoId: integer('bodega_destino_id'),
    fechaMov: timestamp('fecha_mov', { withTimezone: true }),
    tipoMov: varchar('tipo_mov', { length: 16 }).$type<InvTipoMov>().notNull(),
    cantidad: numeric('cantidad', { precision: 14, scale: 4 }).default('0.0000').notNull(),
    costoUnitario: numeric('costo_unitario', { precision: 14, scale: 6 })
      .default('0.000000')
      .notNull(),
    costoTotal: numeric('costo_total', { precision: 14, scale: 2 }).default('0.00').notNull(),
    saldoCantidad: numeric('saldo_cantidad', { precision: 14, scale: 4 })
      .default('0.0000')
      .notNull(),
    saldoCostoPromedio: numeric('saldo_costo_promedio', { precision: 14, scale: 6 })
      .default('0.000000')
      .notNull(),
    unidadMedida: varchar('unidad_medida', { length: 20 }).default('UN').notNull(),
    factorConversion: numeric('factor_conversion', { precision: 12, scale: 4 })
      .default('1.0000')
      .notNull(),
    origenTipo: varchar('origen_tipo', { length: 24 }),
    origenId: bigint('origen_id', { mode: 'number' }),
    referenciaDoc: text('referencia_doc'),
    payload: jsonb('payload').$type<InventarioMovimiento>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      name: 'fk_inv_product_tenant',
      columns: [table.productId, table.rucAccountId],
      foreignColumns: [products.id, products.rucAccountId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'fk_inv_bodega_tenant',
      columns: [table.bodegaId, table.rucAccountId],
      foreignColumns: [bodegas.id, bodegas.rucAccountId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'fk_inv_bodega_dest_tenant',
      columns: [table.bodegaDestinoId, table.rucAccountId],
      foreignColumns: [bodegas.id, bodegas.rucAccountId],
    }).onDelete('restrict'),
    uniqueIndex('inv_mov_account_ext_idx').on(table.rucAccountId, table.externalId),
    index('idx_inv_kardex_lookup').on(
      table.rucAccountId,
      table.productId,
      table.bodegaId,
      table.fechaMov
    ),
    check(
      'chk_inv_tipo_mov',
      sql`${table.tipoMov} IN ('ENTRADA', 'SALIDA', 'AJUSTE', 'REVERSION', 'TRASLADO_IN', 'TRASLADO_OUT')`
    ),
    check(
      'chk_inv_costos_no_neg',
      sql`${table.costoUnitario} >= 0 AND ${table.costoTotal} >= 0 AND ${table.saldoCostoPromedio} >= 0 AND ${table.factorConversion} > 0`
    ),
    check(
      'chk_inv_cantidad_por_tipo',
      sql`(${table.tipoMov} IN ('ENTRADA', 'SALIDA', 'TRASLADO_IN', 'TRASLADO_OUT') AND ${table.cantidad} > 0) OR (${table.tipoMov} IN ('AJUSTE', 'REVERSION') AND ${table.cantidad} <> 0)`
    ),
    check(
      'chk_inv_traslado_bodegas',
      sql`${table.tipoMov} NOT IN ('TRASLADO_IN', 'TRASLADO_OUT') OR (${table.bodegaId} IS NOT NULL AND ${table.bodegaDestinoId} IS NOT NULL AND ${table.bodegaId} <> ${table.bodegaDestinoId})`
    ),
    check(
      'chk_inv_reversion_ref',
      sql`${table.tipoMov} <> 'REVERSION' OR ${table.origenId} IS NOT NULL OR ${table.referenciaDoc} IS NOT NULL`
    ),
  ]
);

// ----------------------------------------------------------------------------
// 8. AUDITORÍA INMUTABLE (APPEND-ONLY)
// ----------------------------------------------------------------------------

export const auditLog = pgTable(
  'audit_log',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    actorUserId: integer('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    rucAccountId: integer('ruc_account_id').references(() => rucAccounts.id, {
      onDelete: 'set null',
    }),
    tabla: text('tabla').notNull(),
    registroId: text('registro_id').notNull(),
    accion: varchar('accion', { length: 16 }).$type<AuditAccion>().notNull(),
    antesJson: jsonb('antes_json'),
    despuesJson: jsonb('despues_json'),
    ipAddress: varchar('ip_address', { length: 64 }),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_audit_tenant_time').on(table.rucAccountId, table.createdAt),
    check(
      'chk_audit_accion',
      sql`${table.accion} IN ('INSERT', 'UPDATE', 'DELETE', 'LOGIN', 'REVOKE', 'SIGN', 'ANULAR', 'CIERRE', 'REABRIR', 'CONCILIAR', 'ROTATE')`
    ),
  ]
);

// ----------------------------------------------------------------------------
// 9. ADMINISTRACIÓN DE PLANES Y SOPORTE TÉCNICO
// ----------------------------------------------------------------------------

export const platformConfig = pgTable('platform_config', {
  key: text('key').primaryKey(),
  value: jsonb('value').$type<Record<string, unknown>>().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const platformSupportTickets = pgTable(
  'platform_support_tickets',
  {
    id: serial('id').primaryKey(),
    rucAccountId: integer('ruc_account_id').references(() => rucAccounts.id, {
      onDelete: 'set null',
    }),
    ruc: varchar('ruc', { length: 13 }).default('').notNull(),
    razonSocial: text('razon_social').default('').notNull(),
    contactoEmail: text('contacto_email').default('').notNull(),
    categoria: varchar('categoria', { length: 32 }).default('CONSULTA').notNull(),
    prioridad: varchar('prioridad', { length: 16 }).default('MEDIA').notNull(),
    asunto: text('asunto').notNull(),
    descripcion: text('descripcion').notNull(),
    estado: varchar('estado', { length: 20 }).default('ABIERTO').notNull(),
    respuestaSoporte: text('respuesta_soporte').default('').notNull(),
    createdByUserId: integer('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_platform_support_estado').on(table.estado, table.createdAt),
    index('idx_platform_support_tenant_mes').on(table.rucAccountId, table.createdAt),
  ]
);

// ============================================================================
// FASE 2 — MÓDULOS ERP MULTI-TENANT (CONTABILIDAD, XML, CARTERA, NÓMINA, BANCOS, SAAS)
// ============================================================================

// ----------------------------------------------------------------------------
// 10. PLAN DE CUENTAS, PERÍODOS CONTABLES Y ASIENTOS (PARTIDA DOBLE)
// ----------------------------------------------------------------------------

export const planCuentas = pgTable(
  'plan_cuentas',
  {
    id: serial('id').primaryKey(),
    rucAccountId: integer('ruc_account_id')
      .references(() => rucAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    parentId: integer('parent_id'),
    codigo: varchar('codigo', { length: 32 }).notNull(),
    nombre: text('nombre').notNull(),
    nivel: integer('nivel').default(4).notNull(),
    grupo: varchar('grupo', { length: 16 }).$type<CuentaGrupo>().notNull(),
    naturaleza: varchar('naturaleza', { length: 12 }).$type<CuentaNaturaleza>().notNull(),
    subgrupo: varchar('subgrupo', { length: 32 }).notNull(),
    flujoEfectivo: varchar('flujo_efectivo', { length: 20 }).default('OPERACION').notNull(),
    esMovimiento: boolean('es_movimiento').default(true).notNull(),
    saldoInicialDebe: numeric('saldo_inicial_debe', { precision: 14, scale: 2 })
      .default('0.00')
      .notNull(),
    saldoInicialHaber: numeric('saldo_inicial_haber', { precision: 14, scale: 2 })
      .default('0.00')
      .notNull(),
    activa: boolean('activa').default(true).notNull(),
    esSistema: boolean('es_sistema').default(false).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('uq_plan_cuentas_id_tenant').on(table.id, table.rucAccountId),
    uniqueIndex('uq_plan_cuentas_codigo_tenant').on(table.rucAccountId, table.codigo),
    foreignKey({
      name: 'fk_plan_cuentas_parent_tenant',
      columns: [table.parentId, table.rucAccountId],
      foreignColumns: [table.id, table.rucAccountId],
    }).onDelete('restrict'),
    index('idx_plan_cuentas_grupo').on(table.rucAccountId, table.grupo, table.activa),
    check('chk_plan_grupo', sql`${table.grupo} IN ('ACTIVO', 'PASIVO', 'PATRIMONIO', 'INGRESO', 'COSTO', 'GASTO')`),
    check('chk_plan_naturaleza', sql`${table.naturaleza} IN ('DEUDORA', 'ACREEDORA')`),
    check('chk_plan_nivel', sql`${table.nivel} >= 1 AND ${table.nivel} <= 8`),
    check('chk_plan_saldos_no_neg', sql`${table.saldoInicialDebe} >= 0 AND ${table.saldoInicialHaber} >= 0`),
  ]
);

export const periodosContables = pgTable(
  'periodos_contables',
  {
    id: serial('id').primaryKey(),
    rucAccountId: integer('ruc_account_id')
      .references(() => rucAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    periodoClave: varchar('periodo_clave', { length: 16 }).notNull(),
    tipo: varchar('tipo', { length: 12 }).default('MENSUAL').notNull(),
    fechaInicio: date('fecha_inicio').notNull(),
    fechaFin: date('fecha_fin').notNull(),
    estado: varchar('estado', { length: 16 })
      .$type<PeriodoContableEstado>()
      .default('ABIERTO')
      .notNull(),
    cerradoAt: timestamp('cerrado_at', { withTimezone: true }),
    cerradoByUserId: integer('cerrado_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    motivoCierre: text('motivo_cierre'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('uq_periodos_id_tenant').on(table.id, table.rucAccountId),
    uniqueIndex('uq_periodos_clave_tenant').on(table.rucAccountId, table.periodoClave),
    check('chk_periodo_tipo', sql`${table.tipo} IN ('MENSUAL', 'SEMESTRAL')`),
    check('chk_periodo_estado', sql`${table.estado} IN ('ABIERTO', 'CERRADO', 'CONCILIADO')`),
    check('chk_periodo_fechas', sql`${table.fechaFin} >= ${table.fechaInicio}`),
  ]
);

export const asientosContables = pgTable(
  'asientos_contables',
  {
    id: serial('id').primaryKey(),
    rucAccountId: integer('ruc_account_id')
      .references(() => rucAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    periodoId: integer('periodo_id'),
    numero: varchar('numero', { length: 32 }).notNull(),
    fecha: date('fecha').notNull(),
    tipoAsiento: varchar('tipo_asiento', { length: 24 }).default('DIARIO').notNull(),
    glosa: text('glosa').notNull(),
    origenModulo: varchar('origen_modulo', { length: 24 }).default('MANUAL').notNull(),
    origenId: text('origen_id'),
    idempotencyKey: text('idempotency_key'),
    estado: varchar('estado', { length: 16 })
      .$type<AsientoEstado>()
      .default('BORRADOR')
      .notNull(),
    reversoDeId: integer('reverso_de_id').references((): AnyPgColumn => asientosContables.id, {
      onDelete: 'set null',
    }),
    totalDebe: numeric('total_debe', { precision: 14, scale: 2 }).default('0.00').notNull(),
    totalHaber: numeric('total_haber', { precision: 14, scale: 2 }).default('0.00').notNull(),
    autorizadoAjuste: boolean('autorizado_ajuste').default(false).notNull(),
    motivoAjuste: text('motivo_ajuste'),
    createdByUserId: integer('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('uq_asientos_id_tenant').on(table.id, table.rucAccountId),
    uniqueIndex('uq_asientos_numero_tenant').on(table.rucAccountId, table.numero),
    uniqueIndex('uq_asientos_idem_tenant')
      .on(table.rucAccountId, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} IS NOT NULL`),
    foreignKey({
      name: 'fk_asientos_periodo_tenant',
      columns: [table.periodoId, table.rucAccountId],
      foreignColumns: [periodosContables.id, periodosContables.rucAccountId],
    }).onDelete('restrict'),
    index('idx_asientos_fecha_estado').on(table.rucAccountId, table.fecha, table.estado),
    check('chk_asiento_estado', sql`${table.estado} IN ('BORRADOR', 'CONTABILIZADO', 'ANULADO', 'REVERSO')`),
    check('chk_asiento_montos_no_neg', sql`${table.totalDebe} >= 0 AND ${table.totalHaber} >= 0`),
    check(
      'chk_asiento_balanceado',
      sql`${table.estado} IN ('BORRADOR', 'ANULADO') OR (${table.totalDebe} > 0 AND ${table.totalDebe} = ${table.totalHaber})`
    ),
  ]
);

export const asientosDetalle = pgTable(
  'asientos_detalle',
  {
    id: serial('id').primaryKey(),
    rucAccountId: integer('ruc_account_id')
      .references(() => rucAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    asientoId: integer('asiento_id').notNull(),
    cuentaId: integer('cuenta_id').notNull(),
    linea: integer('linea').default(1).notNull(),
    descripcion: text('descripcion').default('').notNull(),
    debe: numeric('debe', { precision: 14, scale: 2 }).default('0.00').notNull(),
    haber: numeric('haber', { precision: 14, scale: 2 }).default('0.00').notNull(),
    centroCosto: varchar('centro_costo', { length: 32 }),
    terceroIdentificacion: varchar('tercero_identificacion', { length: 20 }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('uq_asientos_det_id_tenant').on(table.id, table.rucAccountId),
    foreignKey({
      name: 'fk_asiento_det_asiento_tenant',
      columns: [table.asientoId, table.rucAccountId],
      foreignColumns: [asientosContables.id, asientosContables.rucAccountId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_asiento_det_cuenta_tenant',
      columns: [table.cuentaId, table.rucAccountId],
      foreignColumns: [planCuentas.id, planCuentas.rucAccountId],
    }).onDelete('restrict'),
    index('idx_asiento_det_asiento').on(table.rucAccountId, table.asientoId),
    index('idx_asiento_det_cuenta').on(table.rucAccountId, table.cuentaId),
    check('chk_asiento_det_no_neg', sql`${table.debe} >= 0 AND ${table.haber} >= 0`),
    check(
      'chk_asiento_det_un_lado',
      sql`(${table.debe} > 0 AND ${table.haber} = 0) OR (${table.haber} > 0 AND ${table.debe} = 0)`
    ),
  ]
);

// ----------------------------------------------------------------------------
// 11. MOTOR XML/ZIP -> ASIENTOS AUTOMÁTICOS
// ----------------------------------------------------------------------------

export const importBatches = pgTable(
  'import_batches',
  {
    id: serial('id').primaryKey(),
    rucAccountId: integer('ruc_account_id')
      .references(() => rucAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    tipo: varchar('tipo', { length: 24 }).$type<ImportBatchTipo>().notNull(),
    nombreArchivo: text('nombre_archivo').notNull(),
    fileHashSha256: char('file_hash_sha256', { length: 64 }).notNull(),
    totalRegistros: integer('total_registros').default(0).notNull(),
    procesados: integer('procesados').default(0).notNull(),
    duplicados: integer('duplicados').default(0).notNull(),
    errores: integer('errores').default(0).notNull(),
    estado: varchar('estado', { length: 16 })
      .$type<ImportBatchEstado>()
      .default('PREVIEW')
      .notNull(),
    resumenJson: jsonb('resumen_json').$type<Record<string, unknown>>().default({}).notNull(),
    createdByUserId: integer('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_import_batches_hash_tenant').on(
      table.rucAccountId,
      table.tipo,
      table.fileHashSha256
    ),
    index('idx_import_batches_tenant_time').on(table.rucAccountId, table.createdAt),
    check(
      'chk_import_batch_tipo',
      sql`${table.tipo} IN ('XML_COMPRAS', 'XML_VENTAS', 'ZIP_SRI', 'EXCEL_ATS', 'EXTRACTO_BANCARIO')`
    ),
    check(
      'chk_import_batch_estado',
      sql`${table.estado} IN ('PENDIENTE', 'PREVIEW', 'CONTABILIZADO', 'ERROR')`
    ),
  ]
);

export const reglasContables = pgTable(
  'reglas_contables',
  {
    id: serial('id').primaryKey(),
    rucAccountId: integer('ruc_account_id')
      .references(() => rucAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    nombre: text('nombre').notNull(),
    prioridad: integer('prioridad').default(100).notNull(),
    ambito: varchar('ambito', { length: 16 }).$type<ReglaAmbito>().notNull(),
    rucContraparte: varchar('ruc_contraparte', { length: 13 }),
    codigoProducto: text('codigo_producto'),
    sustentoTributario: char('sustento_tributario', { length: 2 }),
    ivaCodigo: varchar('iva_codigo', { length: 2 }),
    codigoRetencion: varchar('codigo_retencion', { length: 10 }),
    cuentaDebeCodigo: varchar('cuenta_debe_codigo', { length: 32 }).notNull(),
    cuentaHaberCodigo: varchar('cuenta_haber_codigo', { length: 32 }).notNull(),
    activa: boolean('activa').default(true).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_reglas_contables_lookup').on(
      table.rucAccountId,
      table.ambito,
      table.activa,
      table.prioridad
    ),
    check('chk_regla_ambito', sql`${table.ambito} IN ('COMPRA', 'VENTA', 'RETENCION', 'NC', 'ND', 'BANCO')`),
    check(
      'chk_regla_ruc',
      sql`${table.rucContraparte} IS NULL OR ${table.rucContraparte} ~ '^[0-9]{13}$'`
    ),
  ]
);

// ----------------------------------------------------------------------------
// 12. CARTERA (CXC Y CXP)
// ----------------------------------------------------------------------------

export const cuentasDocumentos = pgTable(
  'cuentas_documentos',
  {
    id: serial('id').primaryKey(),
    rucAccountId: integer('ruc_account_id')
      .references(() => rucAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    tipoCartera: varchar('tipo_cartera', { length: 4 }).$type<CarteraTipo>().notNull(),
    origenTipo: varchar('origen_tipo', { length: 16 }).default('MANUAL').notNull(),
    comprobanteId: integer('comprobante_id'),
    recibidoId: integer('recibido_id'),
    numeroDocumento: varchar('numero_documento', { length: 40 }).notNull(),
    terceroIdentificacion: varchar('tercero_identificacion', { length: 20 }).notNull(),
    terceroNombre: text('tercero_nombre').notNull(),
    fechaEmision: date('fecha_emision').notNull(),
    fechaVencimiento: date('fecha_vencimiento').notNull(),
    moneda: char('moneda', { length: 3 }).default('USD').notNull(),
    montoOriginal: numeric('monto_original', { precision: 14, scale: 2 }).notNull(),
    saldoPendiente: numeric('saldo_pendiente', { precision: 14, scale: 2 }).notNull(),
    estado: varchar('estado', { length: 16 }).$type<PagoEstado>().default('PENDIENTE').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    notas: text('notas'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('uq_cuentas_doc_id_tenant').on(table.id, table.rucAccountId),
    uniqueIndex('uq_cuentas_doc_idem_tenant').on(table.rucAccountId, table.idempotencyKey),
    foreignKey({
      name: 'fk_cdoc_comprobante_tenant',
      columns: [table.comprobanteId, table.rucAccountId],
      foreignColumns: [comprobantes.id, comprobantes.rucAccountId],
    }).onDelete('set null'),
    foreignKey({
      name: 'fk_cdoc_recibido_tenant',
      columns: [table.recibidoId, table.rucAccountId],
      foreignColumns: [recibidos.id, recibidos.rucAccountId],
    }).onDelete('set null'),
    index('idx_cuentas_doc_aging').on(
      table.rucAccountId,
      table.tipoCartera,
      table.estado,
      table.fechaVencimiento
    ),
    check('chk_cdoc_tipo_cartera', sql`${table.tipoCartera} IN ('CXC', 'CXP')`),
    check('chk_cdoc_estado', sql`${table.estado} IN ('PENDIENTE', 'PARCIAL', 'PAGADO', 'ANULADO')`),
    check('chk_cdoc_origen', sql`${table.origenTipo} IN ('COMPROBANTE', 'RECIBIDO', 'MANUAL', 'SALDO_INICIAL')`),
    check('chk_cdoc_montos', sql`${table.montoOriginal} > 0 AND ${table.saldoPendiente} >= 0`),
    check('chk_cdoc_fechas', sql`${table.fechaVencimiento} >= ${table.fechaEmision}`),
  ]
);

export const pagosAplicados = pgTable(
  'pagos_aplicados',
  {
    id: serial('id').primaryKey(),
    rucAccountId: integer('ruc_account_id')
      .references(() => rucAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    cuentaDocId: integer('cuenta_doc_id').notNull(),
    fechaPago: date('fecha_pago').notNull(),
    tipoPago: varchar('tipo_pago', { length: 20 }).$type<PagoAplicadoTipo>().notNull(),
    referencia: text('referencia').default('').notNull(),
    montoAplicado: numeric('monto_aplicado', { precision: 14, scale: 2 }).notNull(),
    esSobrepago: boolean('es_sobrepago').default(false).notNull(),
    sobrepagoMotivo: text('sobrepago_motivo'),
    asientoId: integer('asiento_id'),
    idempotencyKey: text('idempotency_key').notNull(),
    anulado: boolean('anulado').default(false).notNull(),
    createdByUserId: integer('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_pagos_idem_tenant').on(table.rucAccountId, table.idempotencyKey),
    foreignKey({
      name: 'fk_pago_cdoc_tenant',
      columns: [table.cuentaDocId, table.rucAccountId],
      foreignColumns: [cuentasDocumentos.id, cuentasDocumentos.rucAccountId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'fk_pago_asiento_tenant',
      columns: [table.asientoId, table.rucAccountId],
      foreignColumns: [asientosContables.id, asientosContables.rucAccountId],
    }).onDelete('set null'),
    index('idx_pagos_cdoc').on(table.rucAccountId, table.cuentaDocId, table.anulado),
    check(
      'chk_pago_tipo',
      sql`${table.tipoPago} IN ('EFECTIVO', 'TRANSFERENCIA', 'CHEQUE', 'TARJETA', 'RETENCION_CRUCE', 'NC_CRUCE', 'COMPENSACION')`
    ),
    check('chk_pago_monto_pos', sql`${table.montoAplicado} > 0`),
  ]
);

// ----------------------------------------------------------------------------
// 13. NÓMINA Y TALENTO HUMANO (ECUADOR: IESS + BENEFICIOS SOCIALES)
// ----------------------------------------------------------------------------

export const empleados = pgTable(
  'empleados',
  {
    id: serial('id').primaryKey(),
    rucAccountId: integer('ruc_account_id')
      .references(() => rucAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    identificacion: varchar('identificacion', { length: 20 }).notNull(),
    tipoIdentificacion: varchar('tipo_identificacion', { length: 2 }).default('05').notNull(),
    nombres: text('nombres').notNull(),
    apellidos: text('apellidos').notNull(),
    email: text('email'),
    fechaIngreso: date('fecha_ingreso').notNull(),
    fechaSalida: date('fecha_salida'),
    tipoContrato: varchar('tipo_contrato', { length: 24 }).default('INDEFINIDO').notNull(),
    cargo: text('cargo').default('COLABORADOR').notNull(),
    sueldoBase: numeric('sueldo_base', { precision: 14, scale: 2 }).notNull(),
    acumulaXiii: boolean('acumula_xiii').default(true).notNull(),
    acumulaXiv: boolean('acumula_xiv').default(true).notNull(),
    acumulaFondoReserva: boolean('acumula_fondo_reserva').default(true).notNull(),
    aplicaFondoReserva: boolean('aplica_fondo_reserva').default(false).notNull(),
    bancoNombre: text('banco_nombre'),
    tipoCuenta: varchar('tipo_cuenta', { length: 16 }),
    numeroCuenta: varchar('numero_cuenta', { length: 40 }),
    activo: boolean('activo').default(true).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('uq_empleados_id_tenant').on(table.id, table.rucAccountId),
    uniqueIndex('uq_empleados_ident_tenant').on(table.rucAccountId, table.identificacion),
    index('idx_empleados_activo').on(table.rucAccountId, table.activo),
    check('chk_emp_sueldo', sql`${table.sueldoBase} > 0`),
    check('chk_emp_fechas', sql`${table.fechaSalida} IS NULL OR ${table.fechaSalida} >= ${table.fechaIngreso}`),
  ]
);

export const rubrosNomina = pgTable(
  'rubros_nomina',
  {
    id: serial('id').primaryKey(),
    rucAccountId: integer('ruc_account_id')
      .references(() => rucAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    codigo: varchar('codigo', { length: 24 }).notNull(),
    nombre: text('nombre').notNull(),
    tipo: varchar('tipo', { length: 20 }).$type<RubroNominaTipo>().notNull(),
    porcentaje: numeric('porcentaje', { precision: 6, scale: 3 }).default('0.000').notNull(),
    montoFijo: numeric('monto_fijo', { precision: 14, scale: 2 }).default('0.00').notNull(),
    esIess: boolean('es_iess').default(false).notNull(),
    gravableIess: boolean('gravable_iess').default(true).notNull(),
    cuentaDebeCodigo: varchar('cuenta_debe_codigo', { length: 32 }),
    cuentaHaberCodigo: varchar('cuenta_haber_codigo', { length: 32 }),
    esSistema: boolean('es_sistema').default(false).notNull(),
    activo: boolean('activo').default(true).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_rubros_codigo_tenant').on(table.rucAccountId, table.codigo),
    check(
      'chk_rubro_tipo',
      sql`${table.tipo} IN ('INGRESO', 'DESCUENTO', 'APORTE_PERSONAL', 'APORTE_PATRONAL', 'PROVISION')`
    ),
    check('chk_rubro_pct', sql`${table.porcentaje} >= 0 AND ${table.porcentaje} <= 100`),
  ]
);

export const rolesPago = pgTable(
  'roles_pago',
  {
    id: serial('id').primaryKey(),
    rucAccountId: integer('ruc_account_id')
      .references(() => rucAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    periodoClave: varchar('periodo_clave', { length: 7 }).notNull(),
    fechaPago: date('fecha_pago').notNull(),
    sbuVigente: numeric('sbu_vigente', { precision: 10, scale: 2 }).default('470.00').notNull(),
    totalIngresos: numeric('total_ingresos', { precision: 14, scale: 2 }).default('0.00').notNull(),
    totalDescuentos: numeric('total_descuentos', { precision: 14, scale: 2 }).default('0.00').notNull(),
    totalIessPersonal: numeric('total_iess_personal', { precision: 14, scale: 2 })
      .default('0.00')
      .notNull(),
    totalIessPatronal: numeric('total_iess_patronal', { precision: 14, scale: 2 })
      .default('0.00')
      .notNull(),
    totalProvisiones: numeric('total_provisiones', { precision: 14, scale: 2 })
      .default('0.00')
      .notNull(),
    totalNetoPagar: numeric('total_neto_pagar', { precision: 14, scale: 2 })
      .default('0.00')
      .notNull(),
    estado: varchar('estado', { length: 16 })
      .$type<RolPagoEstado>()
      .default('BORRADOR')
      .notNull(),
    asientoId: integer('asiento_id'),
    idempotencyKey: text('idempotency_key').notNull(),
    createdByUserId: integer('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('uq_roles_pago_id_tenant').on(table.id, table.rucAccountId),
    uniqueIndex('uq_roles_pago_idem_tenant').on(table.rucAccountId, table.idempotencyKey),
    uniqueIndex('uq_roles_pago_periodo_activo')
      .on(table.rucAccountId, table.periodoClave)
      .where(sql`${table.estado} <> 'ANULADO'`),
    foreignKey({
      name: 'fk_rol_asiento_tenant',
      columns: [table.asientoId, table.rucAccountId],
      foreignColumns: [asientosContables.id, asientosContables.rucAccountId],
    }).onDelete('set null'),
    check('chk_rol_periodo', sql`${table.periodoClave} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
    check('chk_rol_estado', sql`${table.estado} IN ('BORRADOR', 'APROBADO', 'CONTABILIZADO', 'ANULADO')`),
    check('chk_rol_sbu', sql`${table.sbuVigente} > 0`),
  ]
);

export const rolesPagoDetalle = pgTable(
  'roles_pago_detalle',
  {
    id: serial('id').primaryKey(),
    rucAccountId: integer('ruc_account_id')
      .references(() => rucAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    rolId: integer('rol_id').notNull(),
    empleadoId: integer('empleado_id').notNull(),
    diasTrabajados: integer('dias_trabajados').default(30).notNull(),
    sueldoGanado: numeric('sueldo_ganado', { precision: 14, scale: 2 }).default('0.00').notNull(),
    horasExtra: numeric('horas_extra', { precision: 14, scale: 2 }).default('0.00').notNull(),
    bonificaciones: numeric('bonificaciones', { precision: 14, scale: 2 }).default('0.00').notNull(),
    otrosIngresos: numeric('otros_ingresos', { precision: 14, scale: 2 }).default('0.00').notNull(),
    aporteIessPersonal: numeric('aporte_iess_personal', { precision: 14, scale: 2 })
      .default('0.00')
      .notNull(),
    otrosDescuentos: numeric('otros_descuentos', { precision: 14, scale: 2 })
      .default('0.00')
      .notNull(),
    liquidoRecibir: numeric('liquido_recibir', { precision: 14, scale: 2 }).default('0.00').notNull(),
    aporteIessPatronal: numeric('aporte_iess_patronal', { precision: 14, scale: 2 })
      .default('0.00')
      .notNull(),
    provXiii: numeric('prov_xiii', { precision: 14, scale: 2 }).default('0.00').notNull(),
    provXiv: numeric('prov_xiv', { precision: 14, scale: 2 }).default('0.00').notNull(),
    provVacaciones: numeric('prov_vacaciones', { precision: 14, scale: 2 }).default('0.00').notNull(),
    provFondoReserva: numeric('prov_fondo_reserva', { precision: 14, scale: 2 })
      .default('0.00')
      .notNull(),
    desgloseJson: jsonb('desglose_json').$type<Record<string, unknown>>().default({}).notNull(),
  },
  (table) => [
    uniqueIndex('uq_rol_det_emp').on(table.rucAccountId, table.rolId, table.empleadoId),
    foreignKey({
      name: 'fk_rol_det_rol_tenant',
      columns: [table.rolId, table.rucAccountId],
      foreignColumns: [rolesPago.id, rolesPago.rucAccountId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_rol_det_emp_tenant',
      columns: [table.empleadoId, table.rucAccountId],
      foreignColumns: [empleados.id, empleados.rucAccountId],
    }).onDelete('restrict'),
    check('chk_rol_det_dias', sql`${table.diasTrabajados} >= 1 AND ${table.diasTrabajados} <= 31`),
  ]
);

// ----------------------------------------------------------------------------
// 14. BANCOS Y CONCILIACIÓN BANCARIA
// ----------------------------------------------------------------------------

export const cuentasBancarias = pgTable(
  'cuentas_bancarias',
  {
    id: serial('id').primaryKey(),
    rucAccountId: integer('ruc_account_id')
      .references(() => rucAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    banco: text('banco').notNull(),
    numeroCuenta: varchar('numero_cuenta', { length: 40 }).notNull(),
    tipoCuenta: varchar('tipo_cuenta', { length: 16 }).default('CORRIENTE').notNull(),
    moneda: char('moneda', { length: 3 }).default('USD').notNull(),
    cuentaContableId: integer('cuenta_contable_id').notNull(),
    saldoInicial: numeric('saldo_inicial', { precision: 14, scale: 2 }).default('0.00').notNull(),
    activa: boolean('activa').default(true).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('uq_ctas_bancarias_id_tenant').on(table.id, table.rucAccountId),
    uniqueIndex('uq_ctas_bancarias_num_tenant').on(
      table.rucAccountId,
      table.banco,
      table.numeroCuenta
    ),
    foreignKey({
      name: 'fk_cta_bancaria_plan_tenant',
      columns: [table.cuentaContableId, table.rucAccountId],
      foreignColumns: [planCuentas.id, planCuentas.rucAccountId],
    }).onDelete('restrict'),
    check('chk_cta_bancaria_tipo', sql`${table.tipoCuenta} IN ('CORRIENTE', 'AHORROS', 'TARJETA')`),
  ]
);

export const extractosBancarios = pgTable(
  'extractos_bancarios',
  {
    id: serial('id').primaryKey(),
    rucAccountId: integer('ruc_account_id')
      .references(() => rucAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    cuentaBancariaId: integer('cuenta_bancaria_id').notNull(),
    periodoClave: varchar('periodo_clave', { length: 7 }).notNull(),
    formato: varchar('formato', { length: 12 }).default('CSV').notNull(),
    nombreArchivo: text('nombre_archivo').notNull(),
    fileHashSha256: char('file_hash_sha256', { length: 64 }).notNull(),
    saldoInicial: numeric('saldo_inicial', { precision: 14, scale: 2 }).default('0.00').notNull(),
    saldoFinal: numeric('saldo_final', { precision: 14, scale: 2 }).default('0.00').notNull(),
    totalMovimientos: integer('total_movimientos').default(0).notNull(),
    createdByUserId: integer('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('uq_extractos_id_tenant').on(table.id, table.rucAccountId),
    uniqueIndex('uq_extractos_hash_cuenta').on(
      table.rucAccountId,
      table.cuentaBancariaId,
      table.fileHashSha256
    ),
    foreignKey({
      name: 'fk_extracto_cta_tenant',
      columns: [table.cuentaBancariaId, table.rucAccountId],
      foreignColumns: [cuentasBancarias.id, cuentasBancarias.rucAccountId],
    }).onDelete('cascade'),
    check('chk_extracto_formato', sql`${table.formato} IN ('CSV', 'XLSX', 'OFX', 'MANUAL')`),
    check('chk_extracto_periodo', sql`${table.periodoClave} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
  ]
);

export const movimientosBancarios = pgTable(
  'movimientos_bancarios',
  {
    id: serial('id').primaryKey(),
    rucAccountId: integer('ruc_account_id')
      .references(() => rucAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    cuentaBancariaId: integer('cuenta_bancaria_id').notNull(),
    extractoId: integer('extracto_id'),
    fecha: date('fecha').notNull(),
    referencia: text('referencia').default('').notNull(),
    descripcion: text('descripcion').notNull(),
    tipo: varchar('tipo', { length: 10 }).$type<MovimientoBancarioTipo>().notNull(),
    monto: numeric('monto', { precision: 14, scale: 2 }).notNull(),
    fingerprintHash: char('fingerprint_hash', { length: 64 }).notNull(),
    estadoConciliacion: varchar('estado_conciliacion', { length: 16 })
      .$type<MovimientoConciliacionEstado>()
      .default('PENDIENTE')
      .notNull(),
    asientoId: integer('asiento_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('uq_mov_bancarios_id_tenant').on(table.id, table.rucAccountId),
    uniqueIndex('uq_mov_bancarios_fp_cuenta').on(
      table.rucAccountId,
      table.cuentaBancariaId,
      table.fingerprintHash
    ),
    foreignKey({
      name: 'fk_mov_cta_tenant',
      columns: [table.cuentaBancariaId, table.rucAccountId],
      foreignColumns: [cuentasBancarias.id, cuentasBancarias.rucAccountId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_mov_extracto_tenant',
      columns: [table.extractoId, table.rucAccountId],
      foreignColumns: [extractosBancarios.id, extractosBancarios.rucAccountId],
    }).onDelete('set null'),
    foreignKey({
      name: 'fk_mov_asiento_tenant',
      columns: [table.asientoId, table.rucAccountId],
      foreignColumns: [asientosContables.id, asientosContables.rucAccountId],
    }).onDelete('set null'),
    index('idx_mov_bancarios_fecha').on(table.rucAccountId, table.cuentaBancariaId, table.fecha),
    check('chk_mov_tipo', sql`${table.tipo} IN ('DEBITO', 'CREDITO')`),
    check('chk_mov_monto_pos', sql`${table.monto} > 0`),
    check('chk_mov_estado_conc', sql`${table.estadoConciliacion} IN ('PENDIENTE', 'CONCILIADO', 'AJUSTADO')`),
  ]
);

export const conciliacionesBancarias = pgTable(
  'conciliaciones_bancarias',
  {
    id: serial('id').primaryKey(),
    rucAccountId: integer('ruc_account_id')
      .references(() => rucAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    cuentaBancariaId: integer('cuenta_bancaria_id').notNull(),
    periodoClave: varchar('periodo_clave', { length: 7 }).notNull(),
    fechaCorte: date('fecha_corte').notNull(),
    saldoBanco: numeric('saldo_banco', { precision: 14, scale: 2 }).default('0.00').notNull(),
    saldoLibros: numeric('saldo_libros', { precision: 14, scale: 2 }).default('0.00').notNull(),
    depositosTransito: numeric('depositos_transito', { precision: 14, scale: 2 })
      .default('0.00')
      .notNull(),
    chequesGiradosNoCobrados: numeric('cheques_girados_no_cobrados', { precision: 14, scale: 2 })
      .default('0.00')
      .notNull(),
    ndNoRegistradas: numeric('nd_no_registradas', { precision: 14, scale: 2 })
      .default('0.00')
      .notNull(),
    ncNoRegistradas: numeric('nc_no_registradas', { precision: 14, scale: 2 })
      .default('0.00')
      .notNull(),
    diferencia: numeric('diferencia', { precision: 14, scale: 2 }).default('0.00').notNull(),
    estado: varchar('estado', { length: 16 })
      .$type<ConciliacionEstado>()
      .default('BORRADOR')
      .notNull(),
    cerradaAt: timestamp('cerrada_at', { withTimezone: true }),
    cerradaByUserId: integer('cerrada_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('uq_conciliaciones_id_tenant').on(table.id, table.rucAccountId),
    uniqueIndex('uq_conciliaciones_cta_periodo').on(
      table.rucAccountId,
      table.cuentaBancariaId,
      table.periodoClave
    ),
    foreignKey({
      name: 'fk_conc_cta_tenant',
      columns: [table.cuentaBancariaId, table.rucAccountId],
      foreignColumns: [cuentasBancarias.id, cuentasBancarias.rucAccountId],
    }).onDelete('cascade'),
    check('chk_conc_periodo', sql`${table.periodoClave} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
    check('chk_conc_estado', sql`${table.estado} IN ('BORRADOR', 'CERRADA', 'CONCILIADA')`),
  ]
);

export const conciliacionItems = pgTable(
  'conciliacion_items',
  {
    id: serial('id').primaryKey(),
    rucAccountId: integer('ruc_account_id')
      .references(() => rucAccounts.id, { onDelete: 'cascade' })
      .notNull(),
    conciliacionId: integer('conciliacion_id').notNull(),
    movimientoBancarioId: integer('movimiento_bancario_id'),
    asientoDetalleId: integer('asiento_detalle_id'),
    tipoMatch: varchar('tipo_match', { length: 16 }).default('AUTO').notNull(),
    monto: numeric('monto', { precision: 14, scale: 2 }).notNull(),
    confirmado: boolean('confirmado').default(true).notNull(),
    nota: text('nota'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      name: 'fk_conc_item_conc_tenant',
      columns: [table.conciliacionId, table.rucAccountId],
      foreignColumns: [conciliacionesBancarias.id, conciliacionesBancarias.rucAccountId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_conc_item_mov_tenant',
      columns: [table.movimientoBancarioId, table.rucAccountId],
      foreignColumns: [movimientosBancarios.id, movimientosBancarios.rucAccountId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'fk_conc_item_adet_tenant',
      columns: [table.asientoDetalleId, table.rucAccountId],
      foreignColumns: [asientosDetalle.id, asientosDetalle.rucAccountId],
    }).onDelete('restrict'),
    uniqueIndex('uq_conc_item_mov_unique')
      .on(table.rucAccountId, table.conciliacionId, table.movimientoBancarioId)
      .where(sql`${table.movimientoBancarioId} IS NOT NULL`),
    check('chk_conc_item_tipo', sql`${table.tipoMatch} IN ('AUTO', 'MANUAL', 'AJUSTE_ND', 'AJUSTE_NC')`),
  ]
);

// ----------------------------------------------------------------------------
// 15. PLANES Y CUOTAS SAAS
// ----------------------------------------------------------------------------

export const planes = pgTable(
  'planes',
  {
    id: varchar('id', { length: 24 }).primaryKey(),
    nombre: text('nombre').notNull(),
    precioMensual: numeric('precio_mensual', { precision: 10, scale: 2 }).notNull(),
    precioAnual: numeric('precio_anual', { precision: 10, scale: 2 }).notNull(),
    maxRucsBase: integer('max_rucs_base').default(1).notNull(),
    cuotaTicketsMes: integer('cuota_tickets_mes').default(5).notNull(),
    modulosDefaultJson: jsonb('modulos_default_json').$type<Record<string, boolean>>().default({}).notNull(),
    activo: boolean('activo').default(true).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check('chk_planes_precios', sql`${table.precioMensual} >= 0 AND ${table.precioAnual} >= 0`),
    check('chk_planes_limites', sql`${table.maxRucsBase} >= 1 AND ${table.cuotaTicketsMes} >= 0`),
  ]
);

export const suscripcionesRuc = pgTable(
  'suscripciones_ruc',
  {
    id: serial('id').primaryKey(),
    rucAccountId: integer('ruc_account_id')
      .notNull()
      .unique()
      .references(() => rucAccounts.id, { onDelete: 'cascade' }),
    planId: varchar('plan_id', { length: 24 })
      .notNull()
      .references(() => planes.id, { onDelete: 'restrict' }),
    estado: varchar('estado', { length: 20 }).default('PRUEBA').notNull(),
    ciclo: varchar('ciclo', { length: 12 }).default('MENSUAL').notNull(),
    maxRucs: integer('max_rucs').default(1).notNull(),
    cuotaTicketsMes: integer('cuota_tickets_mes').default(5).notNull(),
    tarifaMensual: numeric('tarifa_mensual', { precision: 10, scale: 2 }).default('0.00').notNull(),
    fechaInicio: date('fecha_inicio'),
    fechaFinPrueba: date('fecha_fin_prueba'),
    fechaVencimiento: date('fecha_vencimiento'),
    updatedBy: text('updated_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check('chk_susc_estado', sql`${table.estado} IN ('ACTIVO', 'PRUEBA', 'PENDIENTE_PAGO', 'SUSPENDIDO')`),
    check('chk_susc_ciclo', sql`${table.ciclo} IN ('MENSUAL', 'ANUAL')`),
    check('chk_susc_limites', sql`${table.maxRucs} >= 1 AND ${table.cuotaTicketsMes} >= 0`),
  ]
);

// ----------------------------------------------------------------------------
// 16. PARÁMETROS LABORALES ECUADOR POR AÑO (SBU / IESS / PROVISIONES)
// ----------------------------------------------------------------------------

export const parametrosLaboralesEcuador = pgTable(
  'parametros_laborales_ecuador',
  {
    anio: integer('anio').primaryKey(),
    sbu: numeric('sbu', { precision: 10, scale: 2 }).notNull(),
    pctIessPersonal: numeric('pct_iess_personal', { precision: 6, scale: 3 }).notNull(),
    pctIessPatronal: numeric('pct_iess_patronal', { precision: 6, scale: 3 }).notNull(),
    pctFondoReserva: numeric('pct_fondo_reserva', { precision: 6, scale: 3 }).notNull(),
    pctProvXiii: numeric('pct_prov_xiii', { precision: 6, scale: 3 }).notNull(),
    pctProvVacaciones: numeric('pct_prov_vacaciones', { precision: 6, scale: 3 }).notNull(),
    vigenteDesde: date('vigente_desde').notNull(),
    fuenteOficial: text('fuente_oficial').default('Ministerio del Trabajo / IESS Ecuador').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check('chk_param_lab_anio', sql`${table.anio} >= 2020 AND ${table.anio} <= 2100`),
    check('chk_param_lab_sbu', sql`${table.sbu} > 0`),
    check('chk_param_lab_iess_pers', sql`${table.pctIessPersonal} >= 0 AND ${table.pctIessPersonal} <= 100`),
    check('chk_param_lab_iess_pat', sql`${table.pctIessPatronal} >= 0 AND ${table.pctIessPatronal} <= 100`),
    check('chk_param_lab_fr', sql`${table.pctFondoReserva} >= 0 AND ${table.pctFondoReserva} <= 100`),
    check('chk_param_lab_xiii', sql`${table.pctProvXiii} >= 0 AND ${table.pctProvXiii} <= 100`),
    check('chk_param_lab_vac', sql`${table.pctProvVacaciones} >= 0 AND ${table.pctProvVacaciones} <= 100`),
  ]
);

