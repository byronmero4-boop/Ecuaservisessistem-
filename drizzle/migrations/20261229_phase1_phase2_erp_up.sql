-- ============================================================================
-- MIGRACIÓN REVERSIBLE UP — FASE 1 (HARDENING) + FASE 2 (ERP COMPLETO MULTI-TENANT)
-- Ecuador SRI + IESS + NIIF + Kardex + Cartera + Nómina + Conciliación + SaaS
-- Transaccional e idempotente. Ejecutar sobre schema activo (search_path).
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- FASE 1 — CORRECCIONES Y ENDURECIMIENTO SOBRE ESQUEMA ACTUAL
-- ----------------------------------------------------------------------------

-- 1.1 ruc_accounts: índice de búsqueda por RUC
CREATE INDEX IF NOT EXISTS idx_ruc_accounts_ruc ON ruc_accounts (ruc);

-- 1.2 ruc_memberships: garantizar máximo un OWNER activo por empresa
CREATE UNIQUE INDEX IF NOT EXISTS uq_ruc_membership_single_owner
  ON ruc_memberships (ruc_account_id)
  WHERE role = 'OWNER' AND estado = 'ACTIVO';

-- 1.3 clients: extraer campos críticos desde payload jsonb (compatibilidad hacia atrás)
ALTER TABLE clients
  ADD COLUMN IF NOT EXISTS tipo_identificacion varchar(2),
  ADD COLUMN IF NOT EXISTS razon_social text,
  ADD COLUMN IF NOT EXISTS email text,
  ADD COLUMN IF NOT EXISTS es_cliente boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS es_proveedor boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS dias_credito integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cuenta_cxc_codigo varchar(32),
  ADD COLUMN IF NOT EXISTS cuenta_cxp_codigo varchar(32),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT NOW();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_clients_dias_credito') THEN
    ALTER TABLE clients
      ADD CONSTRAINT chk_clients_dias_credito CHECK (dias_credito >= 0 AND dias_credito <= 730);
  END IF;
END $$;

-- Backfill clients
UPDATE clients
SET
  tipo_identificacion = COALESCE(tipo_identificacion, NULLIF(payload->>'tipoIdentificacion', '')),
  razon_social = COALESCE(razon_social, NULLIF(payload->>'razonSocial', '')),
  email = COALESCE(email, NULLIF(payload->>'email', '')),
  updated_at = NOW()
WHERE tipo_identificacion IS NULL OR razon_social IS NULL OR email IS NULL;

-- 1.4 products: extraer campos críticos desde payload jsonb (compatibilidad hacia atrás)
ALTER TABLE products
  ADD COLUMN IF NOT EXISTS descripcion text,
  ADD COLUMN IF NOT EXISTS tipo_item varchar(12) NOT NULL DEFAULT 'BIEN',
  ADD COLUMN IF NOT EXISTS iva_codigo varchar(2) NOT NULL DEFAULT '4',
  ADD COLUMN IF NOT EXISTS iva_tarifa numeric(5,2) NOT NULL DEFAULT 15.00,
  ADD COLUMN IF NOT EXISTS precio_unitario numeric(14,4) NOT NULL DEFAULT 0.0000,
  ADD COLUMN IF NOT EXISTS costo_promedio numeric(14,6) NOT NULL DEFAULT 0.000000,
  ADD COLUMN IF NOT EXISTS maneja_inventario boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS cuenta_ingreso_codigo varchar(32),
  ADD COLUMN IF NOT EXISTS cuenta_costo_codigo varchar(32),
  ADD COLUMN IF NOT EXISTS cuenta_inventario_codigo varchar(32),
  ADD COLUMN IF NOT EXISTS cuenta_gasto_codigo varchar(32),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT NOW();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_products_tipo_item') THEN
    ALTER TABLE products
      ADD CONSTRAINT chk_products_tipo_item CHECK (tipo_item IN ('BIEN', 'SERVICIO'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_products_iva_codigo') THEN
    ALTER TABLE products
      ADD CONSTRAINT chk_products_iva_codigo CHECK (iva_codigo IN ('0', '2', '4', '5', '6', '7'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_products_montos_no_neg') THEN
    ALTER TABLE products
      ADD CONSTRAINT chk_products_montos_no_neg CHECK (iva_tarifa >= 0 AND precio_unitario >= 0 AND costo_promedio >= 0);
  END IF;
END $$;

-- Backfill products (compatible con ivaCodigo y codigoPorcentajeIva legado)
UPDATE products
SET
  descripcion = COALESCE(descripcion, NULLIF(payload->>'descripcion', '')),
  tipo_item = CASE
    WHEN COALESCE(payload->>'tipo', '') = 'SERVICIO' THEN 'SERVICIO'
    WHEN COALESCE((payload->>'manejaInventario')::boolean, true) = false THEN 'SERVICIO'
    ELSE tipo_item
  END,
  maneja_inventario = COALESCE((payload->>'manejaInventario')::boolean, maneja_inventario),
  iva_codigo = CASE
    WHEN COALESCE(NULLIF(payload->>'ivaCodigo', ''), NULLIF(payload->>'codigoPorcentajeIva', '')) IN ('0','2','4','5','6','7')
      THEN COALESCE(NULLIF(payload->>'ivaCodigo', ''), NULLIF(payload->>'codigoPorcentajeIva', ''))
    ELSE iva_codigo
  END,
  iva_tarifa = CASE COALESCE(NULLIF(payload->>'ivaCodigo', ''), NULLIF(payload->>'codigoPorcentajeIva', ''))
    WHEN '4' THEN 15.00
    WHEN '5' THEN 5.00
    WHEN '2' THEN 12.00
    WHEN '0' THEN 0.00
    WHEN '6' THEN 0.00
    WHEN '7' THEN 0.00
    ELSE iva_tarifa
  END,
  precio_unitario = GREATEST(0, COALESCE(NULLIF(payload->>'precioUnitario', '')::numeric, 0)),
  costo_promedio = GREATEST(0, COALESCE(NULLIF(payload->>'costoPromedio', '')::numeric, 0)),
  updated_at = NOW();

-- 1.5 comprobante_retenciones: deduplicar si hubiera duplicados históricos y crear índice único de idempotencia
DELETE FROM comprobante_retenciones a
USING comprobante_retenciones b
WHERE a.id > b.id
  AND a.ruc_account_id = b.ruc_account_id
  AND a.direccion = b.direccion
  AND COALESCE(a.comprobante_id, 0) = COALESCE(b.comprobante_id, 0)
  AND COALESCE(a.recibido_id, 0) = COALESCE(b.recibido_id, 0)
  AND a.codigo_impuesto = b.codigo_impuesto
  AND a.codigo_retencion = b.codigo_retencion
  AND COALESCE(a.num_doc_sustento, '') = COALESCE(b.num_doc_sustento, '')
  AND a.base_imponible = b.base_imponible
  AND a.porcentaje_retener = b.porcentaje_retener;

CREATE UNIQUE INDEX IF NOT EXISTS uq_ret_idempotency
  ON comprobante_retenciones (
    ruc_account_id,
    direccion,
    COALESCE(comprobante_id, 0),
    COALESCE(recibido_id, 0),
    codigo_impuesto,
    codigo_retencion,
    COALESCE(num_doc_sustento, ''),
    base_imponible,
    porcentaje_retener
  );

-- 1.6 sri_jobs: columnas de observabilidad dead-letter
ALTER TABLE sri_jobs
  ADD COLUMN IF NOT EXISTS dead_letter_at timestamptz,
  ADD COLUMN IF NOT EXISTS dead_letter_reason text,
  ADD COLUMN IF NOT EXISTS resolved_at timestamptz,
  ADD COLUMN IF NOT EXISTS resolved_by_user_id integer REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_sri_jobs_dead_letter
  ON sri_jobs (ruc_account_id, dead_letter_at)
  WHERE estado = 'DEAD_LETTER';

-- 1.7 audit_log: ampliar acciones permitidas para cierre de período, conciliación y rotación .p12
ALTER TABLE audit_log DROP CONSTRAINT IF EXISTS chk_audit_accion;
ALTER TABLE audit_log
  ADD CONSTRAINT chk_audit_accion CHECK (
    accion IN ('INSERT', 'UPDATE', 'DELETE', 'LOGIN', 'REVOKE', 'SIGN', 'ANULAR', 'CIERRE', 'REABRIR', 'CONCILIAR', 'ROTATE')
  );

-- 1.8 platform_config y platform_support_tickets: asegurar existencia (fix producción) e índice por cuota mensual
CREATE TABLE IF NOT EXISTS platform_config (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS platform_support_tickets (
  id serial PRIMARY KEY,
  ruc_account_id integer REFERENCES ruc_accounts(id) ON DELETE SET NULL,
  ruc varchar(13) NOT NULL DEFAULT '',
  razon_social text NOT NULL DEFAULT '',
  contacto_email text NOT NULL DEFAULT '',
  categoria varchar(32) NOT NULL DEFAULT 'CONSULTA',
  prioridad varchar(16) NOT NULL DEFAULT 'MEDIA',
  asunto text NOT NULL,
  descripcion text NOT NULL,
  estado varchar(20) NOT NULL DEFAULT 'ABIERTO',
  respuesta_soporte text NOT NULL DEFAULT '',
  created_by_user_id integer REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_platform_support_estado
  ON platform_support_tickets (estado, created_at);
CREATE INDEX IF NOT EXISTS idx_platform_support_tenant_mes
  ON platform_support_tickets (ruc_account_id, created_at);

-- ----------------------------------------------------------------------------
-- FASE 2 — TABLAS ERP MULTI-TENANT
-- ----------------------------------------------------------------------------

-- 2.0 Asegurar constraints únicos compuestos requeridos por FKs multi-tenant (compatibilidad prod)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_comprobantes_id_tenant') THEN
    ALTER TABLE comprobantes ADD CONSTRAINT uq_comprobantes_id_tenant UNIQUE (id, ruc_account_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_recibidos_id_tenant') THEN
    ALTER TABLE recibidos ADD CONSTRAINT uq_recibidos_id_tenant UNIQUE (id, ruc_account_id);
  END IF;
END $$;

-- 2.1 Plan de Cuentas jerárquico
CREATE TABLE IF NOT EXISTS plan_cuentas (
  id serial PRIMARY KEY,
  ruc_account_id integer NOT NULL REFERENCES ruc_accounts(id) ON DELETE CASCADE,
  parent_id integer,
  codigo varchar(32) NOT NULL,
  nombre text NOT NULL,
  nivel integer NOT NULL DEFAULT 4 CHECK (nivel >= 1 AND nivel <= 8),
  grupo varchar(16) NOT NULL CHECK (grupo IN ('ACTIVO', 'PASIVO', 'PATRIMONIO', 'INGRESO', 'COSTO', 'GASTO')),
  naturaleza varchar(12) NOT NULL CHECK (naturaleza IN ('DEUDORA', 'ACREEDORA')),
  subgrupo varchar(32) NOT NULL,
  flujo_efectivo varchar(20) NOT NULL DEFAULT 'OPERACION',
  es_movimiento boolean NOT NULL DEFAULT true,
  saldo_inicial_debe numeric(14,2) NOT NULL DEFAULT 0.00 CHECK (saldo_inicial_debe >= 0),
  saldo_inicial_haber numeric(14,2) NOT NULL DEFAULT 0.00 CHECK (saldo_inicial_haber >= 0),
  activa boolean NOT NULL DEFAULT true,
  es_sistema boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_plan_cuentas_id_tenant UNIQUE (id, ruc_account_id),
  CONSTRAINT fk_plan_cuentas_parent_tenant FOREIGN KEY (parent_id, ruc_account_id)
    REFERENCES plan_cuentas(id, ruc_account_id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_plan_cuentas_codigo_tenant ON plan_cuentas (ruc_account_id, codigo);
CREATE INDEX IF NOT EXISTS idx_plan_cuentas_grupo ON plan_cuentas (ruc_account_id, grupo, activa);

-- 2.2 Períodos Contables
CREATE TABLE IF NOT EXISTS periodos_contables (
  id serial PRIMARY KEY,
  ruc_account_id integer NOT NULL REFERENCES ruc_accounts(id) ON DELETE CASCADE,
  periodo_clave varchar(16) NOT NULL,
  tipo varchar(12) NOT NULL DEFAULT 'MENSUAL' CHECK (tipo IN ('MENSUAL', 'SEMESTRAL')),
  fecha_inicio date NOT NULL,
  fecha_fin date NOT NULL,
  estado varchar(16) NOT NULL DEFAULT 'ABIERTO' CHECK (estado IN ('ABIERTO', 'CERRADO', 'CONCILIADO')),
  cerrado_at timestamptz,
  cerrado_by_user_id integer REFERENCES users(id) ON DELETE SET NULL,
  motivo_cierre text,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_periodos_id_tenant UNIQUE (id, ruc_account_id),
  CONSTRAINT chk_periodo_fechas CHECK (fecha_fin >= fecha_inicio)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_periodos_clave_tenant ON periodos_contables (ruc_account_id, periodo_clave);

-- 2.3 Asientos Contables
CREATE TABLE IF NOT EXISTS asientos_contables (
  id serial PRIMARY KEY,
  ruc_account_id integer NOT NULL REFERENCES ruc_accounts(id) ON DELETE CASCADE,
  periodo_id integer,
  numero varchar(32) NOT NULL,
  fecha date NOT NULL,
  tipo_asiento varchar(24) NOT NULL DEFAULT 'DIARIO',
  glosa text NOT NULL,
  origen_modulo varchar(24) NOT NULL DEFAULT 'MANUAL',
  origen_id text,
  idempotency_key text,
  estado varchar(16) NOT NULL DEFAULT 'BORRADOR' CHECK (estado IN ('BORRADOR', 'CONTABILIZADO', 'ANULADO', 'REVERSO')),
  reverso_de_id integer REFERENCES asientos_contables(id) ON DELETE SET NULL,
  total_debe numeric(14,2) NOT NULL DEFAULT 0.00 CHECK (total_debe >= 0),
  total_haber numeric(14,2) NOT NULL DEFAULT 0.00 CHECK (total_haber >= 0),
  autorizado_ajuste boolean NOT NULL DEFAULT false,
  motivo_ajuste text,
  created_by_user_id integer REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_asientos_id_tenant UNIQUE (id, ruc_account_id),
  CONSTRAINT fk_asientos_periodo_tenant FOREIGN KEY (periodo_id, ruc_account_id)
    REFERENCES periodos_contables(id, ruc_account_id) ON DELETE RESTRICT,
  CONSTRAINT chk_asiento_balanceado CHECK (estado <> 'CONTABILIZADO' OR (total_debe > 0 AND total_debe = total_haber))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_asientos_numero_tenant ON asientos_contables (ruc_account_id, numero);
CREATE UNIQUE INDEX IF NOT EXISTS uq_asientos_idem_tenant ON asientos_contables (ruc_account_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_asientos_fecha_estado ON asientos_contables (ruc_account_id, fecha, estado);

-- 2.4 Asientos Detalle
CREATE TABLE IF NOT EXISTS asientos_detalle (
  id serial PRIMARY KEY,
  ruc_account_id integer NOT NULL REFERENCES ruc_accounts(id) ON DELETE CASCADE,
  asiento_id integer NOT NULL,
  cuenta_id integer NOT NULL,
  linea integer NOT NULL DEFAULT 1,
  descripcion text NOT NULL DEFAULT '',
  debe numeric(14,2) NOT NULL DEFAULT 0.00 CHECK (debe >= 0),
  haber numeric(14,2) NOT NULL DEFAULT 0.00 CHECK (haber >= 0),
  centro_costo varchar(32),
  tercero_identificacion varchar(20),
  created_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_asientos_det_id_tenant UNIQUE (id, ruc_account_id),
  CONSTRAINT fk_asiento_det_asiento_tenant FOREIGN KEY (asiento_id, ruc_account_id)
    REFERENCES asientos_contables(id, ruc_account_id) ON DELETE CASCADE,
  CONSTRAINT fk_asiento_det_cuenta_tenant FOREIGN KEY (cuenta_id, ruc_account_id)
    REFERENCES plan_cuentas(id, ruc_account_id) ON DELETE RESTRICT,
  CONSTRAINT chk_asiento_det_un_lado CHECK ((debe > 0 AND haber = 0) OR (haber > 0 AND debe = 0))
);
CREATE INDEX IF NOT EXISTS idx_asiento_det_asiento ON asientos_detalle (ruc_account_id, asiento_id);
CREATE INDEX IF NOT EXISTS idx_asiento_det_cuenta ON asientos_detalle (ruc_account_id, cuenta_id);

-- 2.5 Motor XML/ZIP: import_batches & reglas_contables
CREATE TABLE IF NOT EXISTS import_batches (
  id serial PRIMARY KEY,
  ruc_account_id integer NOT NULL REFERENCES ruc_accounts(id) ON DELETE CASCADE,
  tipo varchar(24) NOT NULL CHECK (tipo IN ('XML_COMPRAS', 'XML_VENTAS', 'ZIP_SRI', 'EXCEL_ATS', 'EXTRACTO_BANCARIO')),
  nombre_archivo text NOT NULL,
  file_hash_sha256 char(64) NOT NULL,
  total_registros integer NOT NULL DEFAULT 0,
  procesados integer NOT NULL DEFAULT 0,
  duplicados integer NOT NULL DEFAULT 0,
  errores integer NOT NULL DEFAULT 0,
  estado varchar(16) NOT NULL DEFAULT 'PREVIEW' CHECK (estado IN ('PENDIENTE', 'PREVIEW', 'CONTABILIZADO', 'ERROR')),
  resumen_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by_user_id integer REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_import_batches_hash_tenant ON import_batches (ruc_account_id, tipo, file_hash_sha256);
CREATE INDEX IF NOT EXISTS idx_import_batches_tenant_time ON import_batches (ruc_account_id, created_at);

CREATE TABLE IF NOT EXISTS reglas_contables (
  id serial PRIMARY KEY,
  ruc_account_id integer NOT NULL REFERENCES ruc_accounts(id) ON DELETE CASCADE,
  nombre text NOT NULL,
  prioridad integer NOT NULL DEFAULT 100,
  ambito varchar(16) NOT NULL CHECK (ambito IN ('COMPRA', 'VENTA', 'RETENCION', 'NC', 'ND', 'BANCO')),
  ruc_contraparte varchar(13) CHECK (ruc_contraparte IS NULL OR ruc_contraparte ~ '^[0-9]{13}$'),
  codigo_producto text,
  sustento_tributario char(2),
  iva_codigo varchar(2),
  codigo_retencion varchar(10),
  cuenta_debe_codigo varchar(32) NOT NULL,
  cuenta_haber_codigo varchar(32) NOT NULL,
  activa boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_reglas_contables_lookup ON reglas_contables (ruc_account_id, ambito, activa, prioridad);

-- 2.6 Cartera (CxC / CxP)
CREATE TABLE IF NOT EXISTS cuentas_documentos (
  id serial PRIMARY KEY,
  ruc_account_id integer NOT NULL REFERENCES ruc_accounts(id) ON DELETE CASCADE,
  tipo_cartera varchar(4) NOT NULL CHECK (tipo_cartera IN ('CXC', 'CXP')),
  origen_tipo varchar(16) NOT NULL DEFAULT 'MANUAL' CHECK (origen_tipo IN ('COMPROBANTE', 'RECIBIDO', 'MANUAL', 'SALDO_INICIAL')),
  comprobante_id integer,
  recibido_id integer,
  numero_documento varchar(40) NOT NULL,
  tercero_identificacion varchar(20) NOT NULL,
  tercero_nombre text NOT NULL,
  fecha_emision date NOT NULL,
  fecha_vencimiento date NOT NULL,
  moneda char(3) NOT NULL DEFAULT 'USD',
  monto_original numeric(14,2) NOT NULL CHECK (monto_original > 0),
  saldo_pendiente numeric(14,2) NOT NULL CHECK (saldo_pendiente >= 0),
  estado varchar(16) NOT NULL DEFAULT 'PENDIENTE' CHECK (estado IN ('PENDIENTE', 'PARCIAL', 'PAGADO', 'ANULADO')),
  idempotency_key text NOT NULL,
  notas text,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_cuentas_doc_id_tenant UNIQUE (id, ruc_account_id),
  CONSTRAINT fk_cdoc_comprobante_tenant FOREIGN KEY (comprobante_id, ruc_account_id)
    REFERENCES comprobantes(id, ruc_account_id) ON DELETE SET NULL,
  CONSTRAINT fk_cdoc_recibido_tenant FOREIGN KEY (recibido_id, ruc_account_id)
    REFERENCES recibidos(id, ruc_account_id) ON DELETE SET NULL,
  CONSTRAINT chk_cdoc_fechas CHECK (fecha_vencimiento >= fecha_emision)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_cuentas_doc_idem_tenant ON cuentas_documentos (ruc_account_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_cuentas_doc_aging ON cuentas_documentos (ruc_account_id, tipo_cartera, estado, fecha_vencimiento);

CREATE TABLE IF NOT EXISTS pagos_aplicados (
  id serial PRIMARY KEY,
  ruc_account_id integer NOT NULL REFERENCES ruc_accounts(id) ON DELETE CASCADE,
  cuenta_doc_id integer NOT NULL,
  fecha_pago date NOT NULL,
  tipo_pago varchar(20) NOT NULL CHECK (tipo_pago IN ('EFECTIVO', 'TRANSFERENCIA', 'CHEQUE', 'TARJETA', 'RETENCION_CRUCE', 'NC_CRUCE', 'COMPENSACION')),
  referencia text NOT NULL DEFAULT '',
  monto_aplicado numeric(14,2) NOT NULL CHECK (monto_aplicado > 0),
  es_sobrepago boolean NOT NULL DEFAULT false,
  sobrepago_motivo text,
  asiento_id integer,
  idempotency_key text NOT NULL,
  anulado boolean NOT NULL DEFAULT false,
  created_by_user_id integer REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_pago_cdoc_tenant FOREIGN KEY (cuenta_doc_id, ruc_account_id)
    REFERENCES cuentas_documentos(id, ruc_account_id) ON DELETE RESTRICT,
  CONSTRAINT fk_pago_asiento_tenant FOREIGN KEY (asiento_id, ruc_account_id)
    REFERENCES asientos_contables(id, ruc_account_id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_pagos_idem_tenant ON pagos_aplicados (ruc_account_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_pagos_cdoc ON pagos_aplicados (ruc_account_id, cuenta_doc_id, anulado);

-- 2.7 Nómina y Talento Humano (Ecuador)
CREATE TABLE IF NOT EXISTS empleados (
  id serial PRIMARY KEY,
  ruc_account_id integer NOT NULL REFERENCES ruc_accounts(id) ON DELETE CASCADE,
  identificacion varchar(20) NOT NULL,
  tipo_identificacion varchar(2) NOT NULL DEFAULT '05',
  nombres text NOT NULL,
  apellidos text NOT NULL,
  email text,
  fecha_ingreso date NOT NULL,
  fecha_salida date,
  tipo_contrato varchar(24) NOT NULL DEFAULT 'INDEFINIDO',
  cargo text NOT NULL DEFAULT 'COLABORADOR',
  sueldo_base numeric(14,2) NOT NULL CHECK (sueldo_base > 0),
  acumula_xiii boolean NOT NULL DEFAULT true,
  acumula_xiv boolean NOT NULL DEFAULT true,
  acumula_fondo_reserva boolean NOT NULL DEFAULT true,
  aplica_fondo_reserva boolean NOT NULL DEFAULT false,
  banco_nombre text,
  tipo_cuenta varchar(16),
  numero_cuenta varchar(40),
  activo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_empleados_id_tenant UNIQUE (id, ruc_account_id),
  CONSTRAINT chk_emp_fechas CHECK (fecha_salida IS NULL OR fecha_salida >= fecha_ingreso)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_empleados_ident_tenant ON empleados (ruc_account_id, identificacion);
CREATE INDEX IF NOT EXISTS idx_empleados_activo ON empleados (ruc_account_id, activo);

CREATE TABLE IF NOT EXISTS rubros_nomina (
  id serial PRIMARY KEY,
  ruc_account_id integer NOT NULL REFERENCES ruc_accounts(id) ON DELETE CASCADE,
  codigo varchar(24) NOT NULL,
  nombre text NOT NULL,
  tipo varchar(20) NOT NULL CHECK (tipo IN ('INGRESO', 'DESCUENTO', 'APORTE_PERSONAL', 'APORTE_PATRONAL', 'PROVISION')),
  porcentaje numeric(6,3) NOT NULL DEFAULT 0.000 CHECK (porcentaje >= 0 AND porcentaje <= 100),
  monto_fijo numeric(14,2) NOT NULL DEFAULT 0.00,
  es_iess boolean NOT NULL DEFAULT false,
  gravable_iess boolean NOT NULL DEFAULT true,
  cuenta_debe_codigo varchar(32),
  cuenta_haber_codigo varchar(32),
  es_sistema boolean NOT NULL DEFAULT false,
  activo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_rubros_codigo_tenant ON rubros_nomina (ruc_account_id, codigo);

CREATE TABLE IF NOT EXISTS roles_pago (
  id serial PRIMARY KEY,
  ruc_account_id integer NOT NULL REFERENCES ruc_accounts(id) ON DELETE CASCADE,
  periodo_clave varchar(7) NOT NULL CHECK (periodo_clave ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  fecha_pago date NOT NULL,
  sbu_vigente numeric(10,2) NOT NULL DEFAULT 470.00 CHECK (sbu_vigente > 0),
  total_ingresos numeric(14,2) NOT NULL DEFAULT 0.00,
  total_descuentos numeric(14,2) NOT NULL DEFAULT 0.00,
  total_iess_personal numeric(14,2) NOT NULL DEFAULT 0.00,
  total_iess_patronal numeric(14,2) NOT NULL DEFAULT 0.00,
  total_provisiones numeric(14,2) NOT NULL DEFAULT 0.00,
  total_neto_pagar numeric(14,2) NOT NULL DEFAULT 0.00,
  estado varchar(16) NOT NULL DEFAULT 'BORRADOR' CHECK (estado IN ('BORRADOR', 'APROBADO', 'CONTABILIZADO', 'ANULADO')),
  asiento_id integer,
  idempotency_key text NOT NULL,
  created_by_user_id integer REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_roles_pago_id_tenant UNIQUE (id, ruc_account_id),
  CONSTRAINT fk_rol_asiento_tenant FOREIGN KEY (asiento_id, ruc_account_id)
    REFERENCES asientos_contables(id, ruc_account_id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_roles_pago_idem_tenant ON roles_pago (ruc_account_id, idempotency_key);
CREATE UNIQUE INDEX IF NOT EXISTS uq_roles_pago_periodo_activo ON roles_pago (ruc_account_id, periodo_clave) WHERE estado <> 'ANULADO';

CREATE TABLE IF NOT EXISTS roles_pago_detalle (
  id serial PRIMARY KEY,
  ruc_account_id integer NOT NULL REFERENCES ruc_accounts(id) ON DELETE CASCADE,
  rol_id integer NOT NULL,
  empleado_id integer NOT NULL,
  dias_trabajados integer NOT NULL DEFAULT 30 CHECK (dias_trabajados >= 1 AND dias_trabajados <= 31),
  sueldo_ganado numeric(14,2) NOT NULL DEFAULT 0.00,
  horas_extra numeric(14,2) NOT NULL DEFAULT 0.00,
  bonificaciones numeric(14,2) NOT NULL DEFAULT 0.00,
  otros_ingresos numeric(14,2) NOT NULL DEFAULT 0.00,
  aporte_iess_personal numeric(14,2) NOT NULL DEFAULT 0.00,
  otros_descuentos numeric(14,2) NOT NULL DEFAULT 0.00,
  liquido_recibir numeric(14,2) NOT NULL DEFAULT 0.00,
  aporte_iess_patronal numeric(14,2) NOT NULL DEFAULT 0.00,
  prov_xiii numeric(14,2) NOT NULL DEFAULT 0.00,
  prov_xiv numeric(14,2) NOT NULL DEFAULT 0.00,
  prov_vacaciones numeric(14,2) NOT NULL DEFAULT 0.00,
  prov_fondo_reserva numeric(14,2) NOT NULL DEFAULT 0.00,
  desglose_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT fk_rol_det_rol_tenant FOREIGN KEY (rol_id, ruc_account_id)
    REFERENCES roles_pago(id, ruc_account_id) ON DELETE CASCADE,
  CONSTRAINT fk_rol_det_emp_tenant FOREIGN KEY (empleado_id, ruc_account_id)
    REFERENCES empleados(id, ruc_account_id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_rol_det_emp ON roles_pago_detalle (ruc_account_id, rol_id, empleado_id);

-- 2.8 Bancos y Conciliación Bancaria
CREATE TABLE IF NOT EXISTS cuentas_bancarias (
  id serial PRIMARY KEY,
  ruc_account_id integer NOT NULL REFERENCES ruc_accounts(id) ON DELETE CASCADE,
  banco text NOT NULL,
  numero_cuenta varchar(40) NOT NULL,
  tipo_cuenta varchar(16) NOT NULL DEFAULT 'CORRIENTE' CHECK (tipo_cuenta IN ('CORRIENTE', 'AHORROS', 'TARJETA')),
  moneda char(3) NOT NULL DEFAULT 'USD',
  cuenta_contable_id integer NOT NULL,
  saldo_inicial numeric(14,2) NOT NULL DEFAULT 0.00,
  activa boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_ctas_bancarias_id_tenant UNIQUE (id, ruc_account_id),
  CONSTRAINT fk_cta_bancaria_plan_tenant FOREIGN KEY (cuenta_contable_id, ruc_account_id)
    REFERENCES plan_cuentas(id, ruc_account_id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ctas_bancarias_num_tenant ON cuentas_bancarias (ruc_account_id, banco, numero_cuenta);

CREATE TABLE IF NOT EXISTS extractos_bancarios (
  id serial PRIMARY KEY,
  ruc_account_id integer NOT NULL REFERENCES ruc_accounts(id) ON DELETE CASCADE,
  cuenta_bancaria_id integer NOT NULL,
  periodo_clave varchar(7) NOT NULL CHECK (periodo_clave ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  formato varchar(12) NOT NULL DEFAULT 'CSV' CHECK (formato IN ('CSV', 'XLSX', 'OFX', 'MANUAL')),
  nombre_archivo text NOT NULL,
  file_hash_sha256 char(64) NOT NULL,
  saldo_inicial numeric(14,2) NOT NULL DEFAULT 0.00,
  saldo_final numeric(14,2) NOT NULL DEFAULT 0.00,
  total_movimientos integer NOT NULL DEFAULT 0,
  created_by_user_id integer REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_extractos_id_tenant UNIQUE (id, ruc_account_id),
  CONSTRAINT fk_extracto_cta_tenant FOREIGN KEY (cuenta_bancaria_id, ruc_account_id)
    REFERENCES cuentas_bancarias(id, ruc_account_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_extractos_hash_cuenta ON extractos_bancarios (ruc_account_id, cuenta_bancaria_id, file_hash_sha256);

CREATE TABLE IF NOT EXISTS movimientos_bancarios (
  id serial PRIMARY KEY,
  ruc_account_id integer NOT NULL REFERENCES ruc_accounts(id) ON DELETE CASCADE,
  cuenta_bancaria_id integer NOT NULL,
  extracto_id integer,
  fecha date NOT NULL,
  referencia text NOT NULL DEFAULT '',
  descripcion text NOT NULL,
  tipo varchar(10) NOT NULL CHECK (tipo IN ('DEBITO', 'CREDITO')),
  monto numeric(14,2) NOT NULL CHECK (monto > 0),
  fingerprint_hash char(64) NOT NULL,
  estado_conciliacion varchar(16) NOT NULL DEFAULT 'PENDIENTE' CHECK (estado_conciliacion IN ('PENDIENTE', 'CONCILIADO', 'AJUSTADO')),
  asiento_id integer,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_mov_bancarios_id_tenant UNIQUE (id, ruc_account_id),
  CONSTRAINT fk_mov_cta_tenant FOREIGN KEY (cuenta_bancaria_id, ruc_account_id)
    REFERENCES cuentas_bancarias(id, ruc_account_id) ON DELETE CASCADE,
  CONSTRAINT fk_mov_extracto_tenant FOREIGN KEY (extracto_id, ruc_account_id)
    REFERENCES extractos_bancarios(id, ruc_account_id) ON DELETE SET NULL,
  CONSTRAINT fk_mov_asiento_tenant FOREIGN KEY (asiento_id, ruc_account_id)
    REFERENCES asientos_contables(id, ruc_account_id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_mov_bancarios_fp_cuenta ON movimientos_bancarios (ruc_account_id, cuenta_bancaria_id, fingerprint_hash);
CREATE INDEX IF NOT EXISTS idx_mov_bancarios_fecha ON movimientos_bancarios (ruc_account_id, cuenta_bancaria_id, fecha);

CREATE TABLE IF NOT EXISTS conciliaciones_bancarias (
  id serial PRIMARY KEY,
  ruc_account_id integer NOT NULL REFERENCES ruc_accounts(id) ON DELETE CASCADE,
  cuenta_bancaria_id integer NOT NULL,
  periodo_clave varchar(7) NOT NULL CHECK (periodo_clave ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  fecha_corte date NOT NULL,
  saldo_banco numeric(14,2) NOT NULL DEFAULT 0.00,
  saldo_libros numeric(14,2) NOT NULL DEFAULT 0.00,
  depositos_transito numeric(14,2) NOT NULL DEFAULT 0.00,
  cheques_girados_no_cobrados numeric(14,2) NOT NULL DEFAULT 0.00,
  nd_no_registradas numeric(14,2) NOT NULL DEFAULT 0.00,
  nc_no_registradas numeric(14,2) NOT NULL DEFAULT 0.00,
  diferencia numeric(14,2) NOT NULL DEFAULT 0.00,
  estado varchar(16) NOT NULL DEFAULT 'BORRADOR' CHECK (estado IN ('BORRADOR', 'CERRADA', 'CONCILIADA')),
  cerrada_at timestamptz,
  cerrada_by_user_id integer REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_conciliaciones_id_tenant UNIQUE (id, ruc_account_id),
  CONSTRAINT fk_conc_cta_tenant FOREIGN KEY (cuenta_bancaria_id, ruc_account_id)
    REFERENCES cuentas_bancarias(id, ruc_account_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_conciliaciones_cta_periodo ON conciliaciones_bancarias (ruc_account_id, cuenta_bancaria_id, periodo_clave);

CREATE TABLE IF NOT EXISTS conciliacion_items (
  id serial PRIMARY KEY,
  ruc_account_id integer NOT NULL REFERENCES ruc_accounts(id) ON DELETE CASCADE,
  conciliacion_id integer NOT NULL,
  movimiento_bancario_id integer,
  asiento_detalle_id integer,
  tipo_match varchar(16) NOT NULL DEFAULT 'AUTO' CHECK (tipo_match IN ('AUTO', 'MANUAL', 'AJUSTE_ND', 'AJUSTE_NC')),
  monto numeric(14,2) NOT NULL,
  confirmado boolean NOT NULL DEFAULT true,
  nota text,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_conc_item_conc_tenant FOREIGN KEY (conciliacion_id, ruc_account_id)
    REFERENCES conciliaciones_bancarias(id, ruc_account_id) ON DELETE CASCADE,
  CONSTRAINT fk_conc_item_mov_tenant FOREIGN KEY (movimiento_bancario_id, ruc_account_id)
    REFERENCES movimientos_bancarios(id, ruc_account_id) ON DELETE RESTRICT,
  CONSTRAINT fk_conc_item_adet_tenant FOREIGN KEY (asiento_detalle_id, ruc_account_id)
    REFERENCES asientos_detalle(id, ruc_account_id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_conc_item_mov_unique
  ON conciliacion_items (ruc_account_id, conciliacion_id, movimiento_bancario_id)
  WHERE movimiento_bancario_id IS NOT NULL;

-- 2.9 Planes y Cuotas SaaS
CREATE TABLE IF NOT EXISTS planes (
  id varchar(24) PRIMARY KEY,
  nombre text NOT NULL,
  precio_mensual numeric(10,2) NOT NULL CHECK (precio_mensual >= 0),
  precio_anual numeric(10,2) NOT NULL CHECK (precio_anual >= 0),
  max_rucs_base integer NOT NULL DEFAULT 1 CHECK (max_rucs_base >= 1),
  cuota_tickets_mes integer NOT NULL DEFAULT 5 CHECK (cuota_tickets_mes >= 0),
  modulos_default_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  activo boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS suscripciones_ruc (
  id serial PRIMARY KEY,
  ruc_account_id integer NOT NULL UNIQUE REFERENCES ruc_accounts(id) ON DELETE CASCADE,
  plan_id varchar(24) NOT NULL REFERENCES planes(id) ON DELETE RESTRICT,
  estado varchar(20) NOT NULL DEFAULT 'PRUEBA' CHECK (estado IN ('ACTIVO', 'PRUEBA', 'PENDIENTE_PAGO', 'SUSPENDIDO')),
  ciclo varchar(12) NOT NULL DEFAULT 'MENSUAL' CHECK (ciclo IN ('MENSUAL', 'ANUAL')),
  max_rucs integer NOT NULL DEFAULT 1 CHECK (max_rucs >= 1),
  cuota_tickets_mes integer NOT NULL DEFAULT 5 CHECK (cuota_tickets_mes >= 0),
  tarifa_mensual numeric(10,2) NOT NULL DEFAULT 0.00,
  fecha_inicio date,
  fecha_fin_prueba date,
  fecha_vencimiento date,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT NOW()
);

-- Seed idempotente de catálogo de planes SaaS
INSERT INTO planes (id, nombre, precio_mensual, precio_anual, max_rucs_base, cuota_tickets_mes, modulos_default_json, activo)
VALUES
  ('FACTURACION', 'Plan Facturación', 9.00, 89.00, 1, 5, '{"facturas":true,"notasCredito":true,"guiasRemision":true,"comercial":true,"reportes":true}'::jsonb, true),
  ('NEGOCIO', 'Plan Tributario / Negocio', 18.00, 179.00, 1, 15, '{"facturas":true,"notasCredito":true,"guiasRemision":true,"comercial":true,"inventarios":true,"compras":true,"cruceSri":true,"retenciones":true,"declaracionIva":true,"ats":true,"cartera":true,"reportes":true}'::jsonb, true),
  ('CORPORATIVO', 'Plan Corporativo NIIF', 35.00, 349.00, 1, 40, '{"facturas":true,"notasCredito":true,"guiasRemision":true,"comercial":true,"inventarios":true,"compras":true,"cruceSri":true,"retenciones":true,"declaracionIva":true,"ats":true,"cartera":true,"nomina":true,"contabilidad":true,"reportes":true}'::jsonb, true),
  ('CONTADOR', 'Plan Contador / Multiempresa', 29.00, 290.00, 5, 60, '{"facturas":true,"notasCredito":true,"guiasRemision":true,"comercial":true,"inventarios":true,"compras":true,"cruceSri":true,"retenciones":true,"declaracionIva":true,"ats":true,"cartera":true,"nomina":true,"contabilidad":true,"reportes":true,"portalMultiempresa":true}'::jsonb, true)
ON CONFLICT (id) DO UPDATE SET
  nombre = EXCLUDED.nombre,
  precio_mensual = EXCLUDED.precio_mensual,
  precio_anual = EXCLUDED.precio_anual,
  max_rucs_base = EXCLUDED.max_rucs_base,
  cuota_tickets_mes = EXCLUDED.cuota_tickets_mes,
  modulos_default_json = EXCLUDED.modulos_default_json,
  updated_at = NOW();

-- ----------------------------------------------------------------------------
-- TRIGGERS DUROS DE INTEGRIDAD CONTABLE Y BLOQUEO DE PERÍODOS/CONCILIACIONES
-- ----------------------------------------------------------------------------

-- T1: Garantizar partida doble (SUM(debe) = SUM(haber) > 0) al contabilizar asientos
CREATE OR REPLACE FUNCTION fn_chk_asiento_doble_partida()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_asiento_id integer;
  v_estado varchar(16);
  v_debe numeric(14,2);
  v_haber numeric(14,2);
BEGIN
  IF TG_TABLE_NAME = 'asientos_contables' THEN
    v_asiento_id := COALESCE(NEW.id, OLD.id);
  ELSE
    v_asiento_id := COALESCE(NEW.asiento_id, OLD.asiento_id);
  END IF;

  SELECT estado INTO v_estado FROM asientos_contables WHERE id = v_asiento_id;
  IF v_estado = 'CONTABILIZADO' THEN
    SELECT COALESCE(SUM(debe), 0), COALESCE(SUM(haber), 0)
      INTO v_debe, v_haber
      FROM asientos_detalle
     WHERE asiento_id = v_asiento_id;

    IF v_debe <= 0 OR v_debe <> v_haber THEN
      RAISE EXCEPTION 'PARTIDA_DOBLE_DESBALANCEADA: asiento % tiene debe=% y haber=%', v_asiento_id, v_debe, v_haber
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_asiento_doble_partida_hdr ON asientos_contables;
CREATE CONSTRAINT TRIGGER trg_asiento_doble_partida_hdr
  AFTER INSERT OR UPDATE OF estado, total_debe, total_haber ON asientos_contables
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION fn_chk_asiento_doble_partida();

DROP TRIGGER IF EXISTS trg_asiento_doble_partida_det ON asientos_detalle;
CREATE CONSTRAINT TRIGGER trg_asiento_doble_partida_det
  AFTER INSERT OR UPDATE OR DELETE ON asientos_detalle
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION fn_chk_asiento_doble_partida();

-- T2: Bloqueo duro para períodos contables CERRADO o CONCILIADO (salvo ajuste/reverso autorizado)
CREATE OR REPLACE FUNCTION fn_chk_periodo_abierto_asiento()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_tenant integer;
  v_fecha date;
  v_autorizado boolean;
  v_periodo_id integer;
  v_estado_periodo varchar(16);
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_tenant := OLD.ruc_account_id;
    v_fecha := OLD.fecha;
    v_periodo_id := OLD.periodo_id;
    v_autorizado := false;
  ELSE
    v_tenant := NEW.ruc_account_id;
    v_fecha := NEW.fecha;
    v_periodo_id := NEW.periodo_id;
    v_autorizado := COALESCE(NEW.autorizado_ajuste, false) OR NEW.estado = 'REVERSO';
  END IF;

  IF v_periodo_id IS NOT NULL THEN
    SELECT estado INTO v_estado_periodo
      FROM periodos_contables
     WHERE id = v_periodo_id AND ruc_account_id = v_tenant;
  ELSE
    SELECT estado INTO v_estado_periodo
      FROM periodos_contables
     WHERE ruc_account_id = v_tenant
       AND v_fecha BETWEEN fecha_inicio AND fecha_fin
       AND estado IN ('CERRADO', 'CONCILIADO')
     LIMIT 1;
  END IF;

  IF v_estado_periodo IN ('CERRADO', 'CONCILIADO') AND NOT v_autorizado THEN
    RAISE EXCEPTION 'PERIODO_CERRADO: no se permite modificar asientos en período % (estado=%)', v_fecha, v_estado_periodo
      USING ERRCODE = '55000';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_periodo_abierto_asiento ON asientos_contables;
CREATE TRIGGER trg_periodo_abierto_asiento
  BEFORE INSERT OR UPDATE OR DELETE ON asientos_contables
  FOR EACH ROW EXECUTE FUNCTION fn_chk_periodo_abierto_asiento();

-- T3: Bloqueo duro para movimientos bancarios y líneas dentro de una conciliación CERRADA o CONCILIADA
CREATE OR REPLACE FUNCTION fn_chk_conciliacion_cerrada_mov()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_locked boolean := false;
  v_mov_id integer;
  v_tenant integer;
  v_cta_id integer;
  v_periodo varchar(7);
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_tenant := NEW.ruc_account_id;
    v_cta_id := NEW.cuenta_bancaria_id;
    v_periodo := to_char(NEW.fecha, 'YYYY-MM');
    SELECT EXISTS (
      SELECT 1 FROM conciliaciones_bancarias cb
       WHERE cb.ruc_account_id = v_tenant
         AND cb.cuenta_bancaria_id = v_cta_id
         AND cb.periodo_clave = v_periodo
         AND cb.estado IN ('CERRADA', 'CONCILIADA')
    ) INTO v_locked;
  ELSE
    v_mov_id := OLD.id;
    v_tenant := OLD.ruc_account_id;
    v_cta_id := OLD.cuenta_bancaria_id;
    v_periodo := to_char(OLD.fecha, 'YYYY-MM');
    SELECT EXISTS (
      SELECT 1 FROM conciliacion_items ci
      JOIN conciliaciones_bancarias cb ON cb.id = ci.conciliacion_id AND cb.ruc_account_id = ci.ruc_account_id
      WHERE ci.ruc_account_id = v_tenant
        AND ci.movimiento_bancario_id = v_mov_id
        AND cb.estado IN ('CERRADA', 'CONCILIADA')
    ) OR EXISTS (
      SELECT 1 FROM conciliaciones_bancarias cb
       WHERE cb.ruc_account_id = v_tenant
         AND cb.cuenta_bancaria_id = v_cta_id
         AND cb.periodo_clave = v_periodo
         AND cb.estado IN ('CERRADA', 'CONCILIADA')
    ) INTO v_locked;
  END IF;

  IF v_locked THEN
    RAISE EXCEPTION 'CONCILIACION_CERRADA: no se puede alterar o borrar movimientos bancarios en un período conciliado/cerrado (%).', v_periodo
      USING ERRCODE = '55000';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_conciliacion_cerrada_mov ON movimientos_bancarios;
CREATE TRIGGER trg_conciliacion_cerrada_mov
  BEFORE INSERT OR UPDATE OR DELETE ON movimientos_bancarios
  FOR EACH ROW EXECUTE FUNCTION fn_chk_conciliacion_cerrada_mov();

CREATE OR REPLACE FUNCTION fn_chk_conciliacion_cerrada_item()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_conc_id integer;
  v_tenant integer;
  v_estado varchar(16);
BEGIN
  v_conc_id := COALESCE(NEW.conciliacion_id, OLD.conciliacion_id);
  v_tenant := COALESCE(NEW.ruc_account_id, OLD.ruc_account_id);
  SELECT estado INTO v_estado
    FROM conciliaciones_bancarias
   WHERE id = v_conc_id AND ruc_account_id = v_tenant;
  IF v_estado IN ('CERRADA', 'CONCILIADA') THEN
    RAISE EXCEPTION 'CONCILIACION_CERRADA: no se permite modificar ítems de una conciliación cerrada (id=%).', v_conc_id
      USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_conciliacion_cerrada_item ON conciliacion_items;
CREATE TRIGGER trg_conciliacion_cerrada_item
  BEFORE INSERT OR UPDATE OR DELETE ON conciliacion_items
  FOR EACH ROW EXECUTE FUNCTION fn_chk_conciliacion_cerrada_item();

-- T4: Bloqueo duro para modificar/borrar asientos incluidos en una conciliación CERRADA o CONCILIADA
CREATE OR REPLACE FUNCTION fn_chk_conciliacion_cerrada_asiento_det()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_det_id integer;
  v_tenant integer;
  v_locked boolean := false;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    v_det_id := OLD.id;
    v_tenant := OLD.ruc_account_id;
    SELECT EXISTS (
      SELECT 1 FROM conciliacion_items ci
      JOIN conciliaciones_bancarias cb ON cb.id = ci.conciliacion_id AND cb.ruc_account_id = ci.ruc_account_id
      WHERE ci.ruc_account_id = v_tenant
        AND ci.asiento_detalle_id = v_det_id
        AND cb.estado IN ('CERRADA', 'CONCILIADA')
    ) INTO v_locked;
    IF v_locked THEN
      RAISE EXCEPTION 'CONCILIACION_CERRADA: no se permite alterar/borrar un detalle de asiento conciliado (id=%).', v_det_id
        USING ERRCODE = '55000';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_conciliacion_cerrada_asiento_det ON asientos_detalle;
CREATE TRIGGER trg_conciliacion_cerrada_asiento_det
  BEFORE UPDATE OR DELETE ON asientos_detalle
  FOR EACH ROW EXECUTE FUNCTION fn_chk_conciliacion_cerrada_asiento_det();

-- T5: Inmutabilidad de audit_log (append-only)
CREATE OR REPLACE FUNCTION fn_block_audit_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND pg_trigger_depth() > 1
     AND (OLD.ruc_account_id IS DISTINCT FROM NEW.ruc_account_id AND NEW.ruc_account_id IS NULL
          OR OLD.actor_user_id IS DISTINCT FROM NEW.actor_user_id AND NEW.actor_user_id IS NULL)
     AND OLD.accion = NEW.accion
     AND OLD.tabla = NEW.tabla
     AND OLD.registro_id IS NOT DISTINCT FROM NEW.registro_id
     AND OLD.antes_json IS NOT DISTINCT FROM NEW.antes_json
     AND OLD.despues_json IS NOT DISTINCT FROM NEW.despues_json
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'AUDIT_LOG_INMUTABLE: no se permite UPDATE ni DELETE en audit_log.'
    USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_immutable ON audit_log;
CREATE TRIGGER trg_audit_immutable
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION fn_block_audit_mutation();

COMMIT;
