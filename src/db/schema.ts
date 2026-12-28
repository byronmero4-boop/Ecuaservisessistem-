import { sql } from 'drizzle-orm';
import {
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
export type AuditAccion = 'INSERT' | 'UPDATE' | 'DELETE' | 'LOGIN' | 'REVOKE' | 'SIGN' | 'ANULAR';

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
    // Fuente única de verdad para firma .p12 y metadatos: p12_vault / v_p12_metadata
    // Credenciales de login: exclusivamente en users (password_hash / password_salt)
    issuerConfig: jsonb('issuer_config').$type<IssuerConfig>().notNull(),
    // Kept synchronized during expand/dual-write phase for backward compatibility
    ivaAdjustments: jsonb('iva_adjustments')
      .$type<Record<string, IvaAdjustmentRecord>>()
      .default({})
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('ruc_accounts_user_ruc_idx').on(table.userId, table.ruc),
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
// 2. BÓVEDA .P12 (FUENTE ÚNICA DE VERDAD: SECRETOS + METADATOS NO SENSIBLES)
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
    payload: jsonb('payload').$type<Client>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('uq_clients_id_tenant').on(table.id, table.rucAccountId),
    uniqueIndex('clients_account_ext_idx').on(table.rucAccountId, table.externalId),
    index('clients_account_ident_idx').on(table.rucAccountId, table.identificacion),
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
    payload: jsonb('payload').$type<Product>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('uq_products_id_tenant').on(table.id, table.rucAccountId),
    uniqueIndex('products_account_ext_idx').on(table.rucAccountId, table.externalId),
    index('products_account_cod_idx').on(table.rucAccountId, table.codigoPrincipal),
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
    // Extracted fiscal columns (SRI / ATS / F104)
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
    // Extracted fiscal columns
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
// 5. RETENCIONES, GUÍAS DE REMISIÓN Y DOCUMENTOS COMERCIALES (FKs COMPUESTAS)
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
    codigoImpuesto: varchar('codigo_impuesto', { length: 2 }).notNull(), // '1' Renta, '2' IVA, '6' ISD
    codigoRetencion: varchar('codigo_retencion', { length: 10 }).notNull(),
    baseImponible: numeric('base_imponible', { precision: 14, scale: 2 }).notNull(),
    porcentajeRetener: numeric('porcentaje_retener', { precision: 6, scale: 2 }).notNull(),
    valorRetenido: numeric('valor_retenido', { precision: 14, scale: 2 }).notNull(),
    codDocSustento: char('cod_doc_sustento', { length: 2 }).default('01').notNull(),
    numDocSustento: varchar('num_doc_sustento', { length: 17 }),
    fechaEmisionSustento: date('fecha_emision_sustento'),
    periodoFiscal: char('periodo_fiscal', { length: 7 }), // MM/YYYY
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
    // Typed Kardex columns (multi-bodega ready)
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
      sql`${table.accion} IN ('INSERT', 'UPDATE', 'DELETE', 'LOGIN', 'REVOKE', 'SIGN', 'ANULAR')`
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
  (table) => [index('idx_platform_support_estado').on(table.estado, table.createdAt)]
);

