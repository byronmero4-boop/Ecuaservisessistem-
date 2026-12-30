-- ============================================================================
-- ESQUEMA COMPLETO SUPABASE / POSTGRESQL — ECUASERVISES ERP (SRI + IESS + NIIF)
-- Archivo: drizzle/supabase_full_schema.sql
-- Incluye: 41 tablas base + ERP, FKs compuestas, índices únicos de idempotencia,
--          7 triggers obligatorios (partida doble diferida, período cerrado,
--          conciliación bancaria, audit_log inmutable) y seeds de planes/SBU.
-- Ejecutar en: Supabase Dashboard -> SQL Editor -> New query -> Run
-- ============================================================================

BEGIN;

CREATE TABLE "asientos_contables" (
	"id" serial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"periodo_id" integer,
	"numero" varchar(32) NOT NULL,
	"fecha" date NOT NULL,
	"tipo_asiento" varchar(24) DEFAULT 'DIARIO' NOT NULL,
	"glosa" text NOT NULL,
	"origen_modulo" varchar(24) DEFAULT 'MANUAL' NOT NULL,
	"origen_id" text,
	"idempotency_key" text,
	"estado" varchar(16) DEFAULT 'BORRADOR' NOT NULL,
	"reverso_de_id" integer,
	"total_debe" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"total_haber" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"autorizado_ajuste" boolean DEFAULT false NOT NULL,
	"motivo_ajuste" text,
	"created_by_user_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_asientos_id_tenant" UNIQUE("id","ruc_account_id"),
	CONSTRAINT "chk_asiento_estado" CHECK ("asientos_contables"."estado" IN ('BORRADOR', 'CONTABILIZADO', 'ANULADO', 'REVERSO')),
	CONSTRAINT "chk_asiento_montos_no_neg" CHECK ("asientos_contables"."total_debe" >= 0 AND "asientos_contables"."total_haber" >= 0),
	CONSTRAINT "chk_asiento_balanceado" CHECK ("asientos_contables"."estado" IN ('BORRADOR', 'ANULADO') OR ("asientos_contables"."total_debe" > 0 AND "asientos_contables"."total_debe" = "asientos_contables"."total_haber"))
);

CREATE TABLE "asientos_detalle" (
	"id" serial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"asiento_id" integer NOT NULL,
	"cuenta_id" integer NOT NULL,
	"linea" integer DEFAULT 1 NOT NULL,
	"descripcion" text DEFAULT '' NOT NULL,
	"debe" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"haber" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"centro_costo" varchar(32),
	"tercero_identificacion" varchar(20),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_asientos_det_id_tenant" UNIQUE("id","ruc_account_id"),
	CONSTRAINT "chk_asiento_det_no_neg" CHECK ("asientos_detalle"."debe" >= 0 AND "asientos_detalle"."haber" >= 0),
	CONSTRAINT "chk_asiento_det_un_lado" CHECK (("asientos_detalle"."debe" > 0 AND "asientos_detalle"."haber" = 0) OR ("asientos_detalle"."haber" > 0 AND "asientos_detalle"."debe" = 0))
);

CREATE TABLE "audit_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"actor_user_id" integer,
	"ruc_account_id" integer,
	"tabla" text NOT NULL,
	"registro_id" text NOT NULL,
	"accion" varchar(16) NOT NULL,
	"antes_json" jsonb,
	"despues_json" jsonb,
	"ip_address" varchar(64),
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_audit_accion" CHECK ("audit_log"."accion" IN ('INSERT', 'UPDATE', 'DELETE', 'LOGIN', 'REVOKE', 'SIGN', 'ANULAR', 'CIERRE', 'REABRIR', 'CONCILIAR', 'ROTATE'))
);

CREATE TABLE "bodegas" (
	"id" serial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"codigo" varchar(20) NOT NULL,
	"nombre" text NOT NULL,
	"estab" char(3),
	"direccion" text,
	"es_principal" boolean DEFAULT false NOT NULL,
	"activa" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_bodegas_id_tenant" UNIQUE("id","ruc_account_id"),
	CONSTRAINT "chk_bodegas_estab" CHECK ("bodegas"."estab" IS NULL OR "bodegas"."estab" ~ '^[0-9]{3}$')
);

CREATE TABLE "clients" (
	"id" serial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"external_id" text NOT NULL,
	"identificacion" text NOT NULL,
	"tipo_identificacion" varchar(2),
	"razon_social" text,
	"email" text,
	"es_cliente" boolean DEFAULT true NOT NULL,
	"es_proveedor" boolean DEFAULT false NOT NULL,
	"dias_credito" integer DEFAULT 0 NOT NULL,
	"cuenta_cxc_codigo" varchar(32),
	"cuenta_cxp_codigo" varchar(32),
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_clients_id_tenant" UNIQUE("id","ruc_account_id"),
	CONSTRAINT "chk_clients_dias_credito" CHECK ("clients"."dias_credito" >= 0 AND "clients"."dias_credito" <= 730)
);

CREATE TABLE "comercial_docs" (
	"id" serial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"external_id" text NOT NULL,
	"tipo" varchar(8) NOT NULL,
	"numero" text NOT NULL,
	"estado" varchar(24) NOT NULL,
	"comprobante_id" integer,
	"origen_cotizacion_ext_id" text,
	"fecha_emision_dt" date,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "comprobante_retenciones" (
	"id" serial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"direccion" varchar(10) NOT NULL,
	"comprobante_id" integer,
	"recibido_id" integer,
	"clave_acceso" varchar(49),
	"codigo_impuesto" varchar(2) NOT NULL,
	"codigo_retencion" varchar(10) NOT NULL,
	"base_imponible" numeric(14, 2) NOT NULL,
	"porcentaje_retener" numeric(6, 2) NOT NULL,
	"valor_retenido" numeric(14, 2) NOT NULL,
	"cod_doc_sustento" char(2) DEFAULT '01' NOT NULL,
	"num_doc_sustento" varchar(17),
	"fecha_emision_sustento" date,
	"periodo_fiscal" char(7),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_ret_direccion" CHECK ("comprobante_retenciones"."direccion" IN ('EMITIDA', 'RECIBIDA')),
	CONSTRAINT "chk_ret_impuesto" CHECK ("comprobante_retenciones"."codigo_impuesto" IN ('1', '2', '6')),
	CONSTRAINT "chk_ret_clave" CHECK ("comprobante_retenciones"."clave_acceso" IS NULL OR "comprobante_retenciones"."clave_acceso" ~ '^[0-9]{49}$'),
	CONSTRAINT "chk_ret_cod_sustento" CHECK ("comprobante_retenciones"."cod_doc_sustento" ~ '^[0-9]{2}$'),
	CONSTRAINT "chk_ret_num_sustento" CHECK ("comprobante_retenciones"."num_doc_sustento" IS NULL OR "comprobante_retenciones"."num_doc_sustento" ~ '^[0-9]{3}-[0-9]{3}-[0-9]{9}$'),
	CONSTRAINT "chk_ret_periodo_fiscal" CHECK ("comprobante_retenciones"."periodo_fiscal" IS NULL OR "comprobante_retenciones"."periodo_fiscal" ~ '^(0[1-9]|1[0-2])/[0-9]{4}$'),
	CONSTRAINT "chk_ret_montos" CHECK ("comprobante_retenciones"."base_imponible" >= 0 AND "comprobante_retenciones"."porcentaje_retener" >= 0 AND "comprobante_retenciones"."porcentaje_retener" <= 100 AND "comprobante_retenciones"."valor_retenido" >= 0),
	CONSTRAINT "chk_ret_parent" CHECK (("comprobante_retenciones"."direccion" = 'EMITIDA' AND "comprobante_retenciones"."comprobante_id" IS NOT NULL AND "comprobante_retenciones"."recibido_id" IS NULL) OR ("comprobante_retenciones"."direccion" = 'RECIBIDA' AND "comprobante_retenciones"."recibido_id" IS NOT NULL AND "comprobante_retenciones"."comprobante_id" IS NULL))
);

CREATE TABLE "comprobantes" (
	"id" serial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"external_id" text NOT NULL,
	"tipo_documento" varchar(4) NOT NULL,
	"numero_completo" text NOT NULL,
	"fecha_emision" varchar(20) NOT NULL,
	"estado" varchar(24) NOT NULL,
	"ambiente" char(1) DEFAULT '1' NOT NULL,
	"estab" char(3),
	"pto_emi" char(3),
	"secuencial" char(9),
	"clave_acceso" varchar(49),
	"numero_autorizacion" varchar(49),
	"fecha_emision_dt" date,
	"fecha_autorizacion" timestamp with time zone,
	"estado_sri" varchar(20) DEFAULT 'RECIBIDA' NOT NULL,
	"subtotal_no_iva" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"subtotal_iva" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"monto_iva" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"total" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"sustento_tributario" char(2),
	"estado_pago" varchar(20) DEFAULT 'PENDIENTE' NOT NULL,
	"doc_modificado_num" varchar(17),
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_comprobantes_id_tenant" UNIQUE("id","ruc_account_id"),
	CONSTRAINT "chk_comp_tipo_doc" CHECK ("comprobantes"."tipo_documento" IN ('01', '03', '04', '05', '06', '07')),
	CONSTRAINT "chk_comp_ambiente" CHECK ("comprobantes"."ambiente" IN ('1', '2')),
	CONSTRAINT "chk_comp_estab" CHECK ("comprobantes"."estab" IS NULL OR "comprobantes"."estab" ~ '^[0-9]{3}$'),
	CONSTRAINT "chk_comp_pto_emi" CHECK ("comprobantes"."pto_emi" IS NULL OR "comprobantes"."pto_emi" ~ '^[0-9]{3}$'),
	CONSTRAINT "chk_comp_secuencial" CHECK ("comprobantes"."secuencial" IS NULL OR "comprobantes"."secuencial" ~ '^[0-9]{9}$'),
	CONSTRAINT "chk_comp_estado_sri" CHECK ("comprobantes"."estado_sri" IN ('RECIBIDA', 'DEVUELTA', 'AUTORIZADA', 'NO_AUTORIZADA', 'ANULADA')),
	CONSTRAINT "chk_comp_estado_pago" CHECK ("comprobantes"."estado_pago" IN ('PENDIENTE', 'PARCIAL', 'PAGADO', 'ANULADO')),
	CONSTRAINT "chk_comp_clave_acceso" CHECK ("comprobantes"."clave_acceso" IS NULL OR "comprobantes"."clave_acceso" ~ '^[0-9]{49}$'),
	CONSTRAINT "chk_comp_num_aut" CHECK ("comprobantes"."numero_autorizacion" IS NULL OR "comprobantes"."numero_autorizacion" ~ '^[0-9]{49}$'),
	CONSTRAINT "chk_comp_sustento" CHECK ("comprobantes"."sustento_tributario" IS NULL OR "comprobantes"."sustento_tributario" ~ '^[0-9]{2}$'),
	CONSTRAINT "chk_comp_doc_mod" CHECK ("comprobantes"."doc_modificado_num" IS NULL OR "comprobantes"."doc_modificado_num" ~ '^[0-9]{3}-[0-9]{3}-[0-9]{9}$'),
	CONSTRAINT "chk_comp_montos_no_neg" CHECK ("comprobantes"."subtotal_no_iva" >= 0 AND "comprobantes"."subtotal_iva" >= 0 AND "comprobantes"."monto_iva" >= 0 AND "comprobantes"."total" >= 0)
);

CREATE TABLE "conciliacion_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"conciliacion_id" integer NOT NULL,
	"movimiento_bancario_id" integer,
	"asiento_detalle_id" integer,
	"tipo_match" varchar(16) DEFAULT 'AUTO' NOT NULL,
	"monto" numeric(14, 2) NOT NULL,
	"confirmado" boolean DEFAULT true NOT NULL,
	"nota" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_conc_item_tipo" CHECK ("conciliacion_items"."tipo_match" IN ('AUTO', 'MANUAL', 'AJUSTE_ND', 'AJUSTE_NC'))
);

CREATE TABLE "conciliaciones_bancarias" (
	"id" serial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"cuenta_bancaria_id" integer NOT NULL,
	"periodo_clave" varchar(7) NOT NULL,
	"fecha_corte" date NOT NULL,
	"saldo_banco" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"saldo_libros" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"depositos_transito" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"cheques_girados_no_cobrados" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"nd_no_registradas" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"nc_no_registradas" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"diferencia" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"estado" varchar(16) DEFAULT 'BORRADOR' NOT NULL,
	"cerrada_at" timestamp with time zone,
	"cerrada_by_user_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_conciliaciones_id_tenant" UNIQUE("id","ruc_account_id"),
	CONSTRAINT "chk_conc_periodo" CHECK ("conciliaciones_bancarias"."periodo_clave" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "chk_conc_estado" CHECK ("conciliaciones_bancarias"."estado" IN ('BORRADOR', 'CERRADA', 'CONCILIADA'))
);

CREATE TABLE "cuentas_bancarias" (
	"id" serial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"banco" text NOT NULL,
	"numero_cuenta" varchar(40) NOT NULL,
	"tipo_cuenta" varchar(16) DEFAULT 'CORRIENTE' NOT NULL,
	"moneda" char(3) DEFAULT 'USD' NOT NULL,
	"cuenta_contable_id" integer NOT NULL,
	"saldo_inicial" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"activa" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_ctas_bancarias_id_tenant" UNIQUE("id","ruc_account_id"),
	CONSTRAINT "chk_cta_bancaria_tipo" CHECK ("cuentas_bancarias"."tipo_cuenta" IN ('CORRIENTE', 'AHORROS', 'TARJETA'))
);

CREATE TABLE "cuentas_documentos" (
	"id" serial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"tipo_cartera" varchar(4) NOT NULL,
	"origen_tipo" varchar(16) DEFAULT 'MANUAL' NOT NULL,
	"comprobante_id" integer,
	"recibido_id" integer,
	"numero_documento" varchar(40) NOT NULL,
	"tercero_identificacion" varchar(20) NOT NULL,
	"tercero_nombre" text NOT NULL,
	"fecha_emision" date NOT NULL,
	"fecha_vencimiento" date NOT NULL,
	"moneda" char(3) DEFAULT 'USD' NOT NULL,
	"monto_original" numeric(14, 2) NOT NULL,
	"saldo_pendiente" numeric(14, 2) NOT NULL,
	"estado" varchar(16) DEFAULT 'PENDIENTE' NOT NULL,
	"idempotency_key" text NOT NULL,
	"notas" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_cuentas_doc_id_tenant" UNIQUE("id","ruc_account_id"),
	CONSTRAINT "chk_cdoc_tipo_cartera" CHECK ("cuentas_documentos"."tipo_cartera" IN ('CXC', 'CXP')),
	CONSTRAINT "chk_cdoc_estado" CHECK ("cuentas_documentos"."estado" IN ('PENDIENTE', 'PARCIAL', 'PAGADO', 'ANULADO')),
	CONSTRAINT "chk_cdoc_origen" CHECK ("cuentas_documentos"."origen_tipo" IN ('COMPROBANTE', 'RECIBIDO', 'MANUAL', 'SALDO_INICIAL')),
	CONSTRAINT "chk_cdoc_montos" CHECK ("cuentas_documentos"."monto_original" > 0 AND "cuentas_documentos"."saldo_pendiente" >= 0),
	CONSTRAINT "chk_cdoc_fechas" CHECK ("cuentas_documentos"."fecha_vencimiento" >= "cuentas_documentos"."fecha_emision")
);

CREATE TABLE "empleados" (
	"id" serial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"identificacion" varchar(20) NOT NULL,
	"tipo_identificacion" varchar(2) DEFAULT '05' NOT NULL,
	"nombres" text NOT NULL,
	"apellidos" text NOT NULL,
	"email" text,
	"fecha_ingreso" date NOT NULL,
	"fecha_salida" date,
	"tipo_contrato" varchar(24) DEFAULT 'INDEFINIDO' NOT NULL,
	"cargo" text DEFAULT 'COLABORADOR' NOT NULL,
	"sueldo_base" numeric(14, 2) NOT NULL,
	"acumula_xiii" boolean DEFAULT true NOT NULL,
	"acumula_xiv" boolean DEFAULT true NOT NULL,
	"acumula_fondo_reserva" boolean DEFAULT true NOT NULL,
	"aplica_fondo_reserva" boolean DEFAULT false NOT NULL,
	"banco_nombre" text,
	"tipo_cuenta" varchar(16),
	"numero_cuenta" varchar(40),
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_empleados_id_tenant" UNIQUE("id","ruc_account_id"),
	CONSTRAINT "chk_emp_sueldo" CHECK ("empleados"."sueldo_base" > 0),
	CONSTRAINT "chk_emp_fechas" CHECK ("empleados"."fecha_salida" IS NULL OR "empleados"."fecha_salida" >= "empleados"."fecha_ingreso")
);

CREATE TABLE "extractos_bancarios" (
	"id" serial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"cuenta_bancaria_id" integer NOT NULL,
	"periodo_clave" varchar(7) NOT NULL,
	"formato" varchar(12) DEFAULT 'CSV' NOT NULL,
	"nombre_archivo" text NOT NULL,
	"file_hash_sha256" char(64) NOT NULL,
	"saldo_inicial" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"saldo_final" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"total_movimientos" integer DEFAULT 0 NOT NULL,
	"created_by_user_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_extractos_id_tenant" UNIQUE("id","ruc_account_id"),
	CONSTRAINT "chk_extracto_formato" CHECK ("extractos_bancarios"."formato" IN ('CSV', 'XLSX', 'OFX', 'MANUAL')),
	CONSTRAINT "chk_extracto_periodo" CHECK ("extractos_bancarios"."periodo_clave" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);

CREATE TABLE "guia_remision_detalles" (
	"id" serial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"guia_id" integer NOT NULL,
	"codigo_interno" text NOT NULL,
	"codigo_adicional" text,
	"descripcion" text NOT NULL,
	"cantidad" numeric(14, 4) NOT NULL,
	CONSTRAINT "chk_guia_det_cant" CHECK ("guia_remision_detalles"."cantidad" > 0)
);

CREATE TABLE "guias_remision" (
	"id" serial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"comprobante_id" integer,
	"ambiente" char(1) DEFAULT '1' NOT NULL,
	"estab" char(3) NOT NULL,
	"pto_emi" char(3) NOT NULL,
	"secuencial" char(9) NOT NULL,
	"clave_acceso" varchar(49),
	"numero_autorizacion" varchar(49),
	"fecha_autorizacion" timestamp with time zone,
	"estado_sri" varchar(20) DEFAULT 'RECIBIDA' NOT NULL,
	"dir_partida" text NOT NULL,
	"razon_social_transp" text NOT NULL,
	"tipo_id_transp" char(2) NOT NULL,
	"id_transportista" varchar(20) NOT NULL,
	"placa" varchar(20) NOT NULL,
	"fecha_ini_transporte" date NOT NULL,
	"fecha_fin_transporte" date NOT NULL,
	"identificacion_dest" varchar(20) NOT NULL,
	"razon_social_dest" text NOT NULL,
	"dir_destinatario" text NOT NULL,
	"motivo_traslado" text NOT NULL,
	"doc_aduanero_unico" varchar(40),
	"cod_doc_sustento" char(2),
	"num_doc_sustento" varchar(17),
	"fecha_emision_sustento" date,
	"ruta" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_guias_id_tenant" UNIQUE("id","ruc_account_id"),
	CONSTRAINT "chk_guia_ambiente" CHECK ("guias_remision"."ambiente" IN ('1', '2')),
	CONSTRAINT "chk_guia_estab" CHECK ("guias_remision"."estab" ~ '^[0-9]{3}$'),
	CONSTRAINT "chk_guia_pto_emi" CHECK ("guias_remision"."pto_emi" ~ '^[0-9]{3}$'),
	CONSTRAINT "chk_guia_secuencial" CHECK ("guias_remision"."secuencial" ~ '^[0-9]{9}$'),
	CONSTRAINT "chk_guia_clave" CHECK ("guias_remision"."clave_acceso" IS NULL OR "guias_remision"."clave_acceso" ~ '^[0-9]{49}$'),
	CONSTRAINT "chk_guia_estado_sri" CHECK ("guias_remision"."estado_sri" IN ('RECIBIDA', 'DEVUELTA', 'AUTORIZADA', 'NO_AUTORIZADA', 'ANULADA')),
	CONSTRAINT "chk_guia_num_sustento" CHECK ("guias_remision"."num_doc_sustento" IS NULL OR "guias_remision"."num_doc_sustento" ~ '^[0-9]{3}-[0-9]{3}-[0-9]{9}$'),
	CONSTRAINT "chk_guia_fechas" CHECK ("guias_remision"."fecha_fin_transporte" >= "guias_remision"."fecha_ini_transporte")
);

CREATE TABLE "import_batches" (
	"id" serial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"tipo" varchar(24) NOT NULL,
	"nombre_archivo" text NOT NULL,
	"file_hash_sha256" char(64) NOT NULL,
	"total_registros" integer DEFAULT 0 NOT NULL,
	"procesados" integer DEFAULT 0 NOT NULL,
	"duplicados" integer DEFAULT 0 NOT NULL,
	"errores" integer DEFAULT 0 NOT NULL,
	"estado" varchar(16) DEFAULT 'PREVIEW' NOT NULL,
	"resumen_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_by_user_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_import_batch_tipo" CHECK ("import_batches"."tipo" IN ('XML_COMPRAS', 'XML_VENTAS', 'ZIP_SRI', 'EXCEL_ATS', 'EXTRACTO_BANCARIO')),
	CONSTRAINT "chk_import_batch_estado" CHECK ("import_batches"."estado" IN ('PENDIENTE', 'PREVIEW', 'CONTABILIZADO', 'ERROR'))
);

CREATE TABLE "inventario_movimientos" (
	"id" serial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"external_id" text NOT NULL,
	"codigo_principal" text NOT NULL,
	"fecha" varchar(20) NOT NULL,
	"product_id" integer,
	"bodega_id" integer,
	"bodega_destino_id" integer,
	"fecha_mov" timestamp with time zone,
	"tipo_mov" varchar(16) NOT NULL,
	"cantidad" numeric(14, 4) DEFAULT '0.0000' NOT NULL,
	"costo_unitario" numeric(14, 6) DEFAULT '0.000000' NOT NULL,
	"costo_total" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"saldo_cantidad" numeric(14, 4) DEFAULT '0.0000' NOT NULL,
	"saldo_costo_promedio" numeric(14, 6) DEFAULT '0.000000' NOT NULL,
	"unidad_medida" varchar(20) DEFAULT 'UN' NOT NULL,
	"factor_conversion" numeric(12, 4) DEFAULT '1.0000' NOT NULL,
	"origen_tipo" varchar(24),
	"origen_id" bigint,
	"referencia_doc" text,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_inv_tipo_mov" CHECK ("inventario_movimientos"."tipo_mov" IN ('ENTRADA', 'SALIDA', 'AJUSTE', 'REVERSION', 'TRASLADO_IN', 'TRASLADO_OUT')),
	CONSTRAINT "chk_inv_costos_no_neg" CHECK ("inventario_movimientos"."costo_unitario" >= 0 AND "inventario_movimientos"."costo_total" >= 0 AND "inventario_movimientos"."saldo_costo_promedio" >= 0 AND "inventario_movimientos"."factor_conversion" > 0),
	CONSTRAINT "chk_inv_cantidad_por_tipo" CHECK (("inventario_movimientos"."tipo_mov" IN ('ENTRADA', 'SALIDA', 'TRASLADO_IN', 'TRASLADO_OUT') AND "inventario_movimientos"."cantidad" > 0) OR ("inventario_movimientos"."tipo_mov" IN ('AJUSTE', 'REVERSION') AND "inventario_movimientos"."cantidad" <> 0)),
	CONSTRAINT "chk_inv_traslado_bodegas" CHECK ("inventario_movimientos"."tipo_mov" NOT IN ('TRASLADO_IN', 'TRASLADO_OUT') OR ("inventario_movimientos"."bodega_id" IS NOT NULL AND "inventario_movimientos"."bodega_destino_id" IS NOT NULL AND "inventario_movimientos"."bodega_id" <> "inventario_movimientos"."bodega_destino_id")),
	CONSTRAINT "chk_inv_reversion_ref" CHECK ("inventario_movimientos"."tipo_mov" <> 'REVERSION' OR "inventario_movimientos"."origen_id" IS NOT NULL OR "inventario_movimientos"."referencia_doc" IS NOT NULL)
);

CREATE TABLE "iva_period_adjustments" (
	"id" serial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"periodo_clave" varchar(16) NOT NULL,
	"periodo_tipo" varchar(10) DEFAULT 'MENSUAL' NOT NULL,
	"c605_credito_mes_ant_adq" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"c606_credito_mes_ant_ret" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"c903_interes_mora" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"c904_multa" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"motivo_ajuste" text,
	"updated_by_user_id" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_iva_adj_tipo" CHECK ("iva_period_adjustments"."periodo_tipo" IN ('MENSUAL', 'SEMESTRAL')),
	CONSTRAINT "chk_iva_adj_periodo_clave" CHECK (("iva_period_adjustments"."periodo_tipo" = 'MENSUAL' AND "iva_period_adjustments"."periodo_clave" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$') OR ("iva_period_adjustments"."periodo_tipo" = 'SEMESTRAL' AND "iva_period_adjustments"."periodo_clave" ~ '^[0-9]{4}-S[12]$')),
	CONSTRAINT "chk_iva_adj_non_neg" CHECK ("iva_period_adjustments"."c605_credito_mes_ant_adq" >= 0 AND "iva_period_adjustments"."c606_credito_mes_ant_ret" >= 0 AND "iva_period_adjustments"."c903_interes_mora" >= 0 AND "iva_period_adjustments"."c904_multa" >= 0)
);

CREATE TABLE "movimientos_bancarios" (
	"id" serial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"cuenta_bancaria_id" integer NOT NULL,
	"extracto_id" integer,
	"fecha" date NOT NULL,
	"referencia" text DEFAULT '' NOT NULL,
	"descripcion" text NOT NULL,
	"tipo" varchar(10) NOT NULL,
	"monto" numeric(14, 2) NOT NULL,
	"fingerprint_hash" char(64) NOT NULL,
	"estado_conciliacion" varchar(16) DEFAULT 'PENDIENTE' NOT NULL,
	"asiento_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_mov_bancarios_id_tenant" UNIQUE("id","ruc_account_id"),
	CONSTRAINT "chk_mov_tipo" CHECK ("movimientos_bancarios"."tipo" IN ('DEBITO', 'CREDITO')),
	CONSTRAINT "chk_mov_monto_pos" CHECK ("movimientos_bancarios"."monto" > 0),
	CONSTRAINT "chk_mov_estado_conc" CHECK ("movimientos_bancarios"."estado_conciliacion" IN ('PENDIENTE', 'CONCILIADO', 'AJUSTADO'))
);

CREATE TABLE "p12_vault" (
	"id" serial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"file_name" text NOT NULL,
	"subject_name" text,
	"issuer_name" text,
	"ruc_detected" varchar(13),
	"cert_serial" text,
	"valid_from" timestamp with time zone,
	"cert_not_after" timestamp with time zone,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"kms_key_version" text DEFAULT 'v1' NOT NULL,
	"rotated_at" timestamp with time zone,
	"p12_ciphertext" text NOT NULL,
	"p12_iv" text NOT NULL,
	"p12_tag" text NOT NULL,
	"password_ciphertext" text NOT NULL,
	"password_iv" text NOT NULL,
	"password_tag" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "p12_vault_ruc_account_id_unique" UNIQUE("ruc_account_id"),
	CONSTRAINT "chk_p12_ruc_detected" CHECK ("p12_vault"."ruc_detected" IS NULL OR "p12_vault"."ruc_detected" ~ '^[0-9]{13}$')
);

CREATE TABLE "pagos_aplicados" (
	"id" serial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"cuenta_doc_id" integer NOT NULL,
	"fecha_pago" date NOT NULL,
	"tipo_pago" varchar(20) NOT NULL,
	"referencia" text DEFAULT '' NOT NULL,
	"monto_aplicado" numeric(14, 2) NOT NULL,
	"es_sobrepago" boolean DEFAULT false NOT NULL,
	"sobrepago_motivo" text,
	"asiento_id" integer,
	"idempotency_key" text NOT NULL,
	"anulado" boolean DEFAULT false NOT NULL,
	"created_by_user_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_pago_tipo" CHECK ("pagos_aplicados"."tipo_pago" IN ('EFECTIVO', 'TRANSFERENCIA', 'CHEQUE', 'TARJETA', 'RETENCION_CRUCE', 'NC_CRUCE', 'COMPENSACION')),
	CONSTRAINT "chk_pago_monto_pos" CHECK ("pagos_aplicados"."monto_aplicado" > 0)
);

CREATE TABLE "parametros_laborales_ecuador" (
	"anio" integer PRIMARY KEY NOT NULL,
	"sbu" numeric(10, 2) NOT NULL,
	"pct_iess_personal" numeric(6, 3) NOT NULL,
	"pct_iess_patronal" numeric(6, 3) NOT NULL,
	"pct_fondo_reserva" numeric(6, 3) NOT NULL,
	"pct_prov_xiii" numeric(6, 3) NOT NULL,
	"pct_prov_vacaciones" numeric(6, 3) NOT NULL,
	"vigente_desde" date NOT NULL,
	"fuente_oficial" text DEFAULT 'Ministerio del Trabajo / IESS Ecuador' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_param_lab_anio" CHECK ("parametros_laborales_ecuador"."anio" >= 2020 AND "parametros_laborales_ecuador"."anio" <= 2100),
	CONSTRAINT "chk_param_lab_sbu" CHECK ("parametros_laborales_ecuador"."sbu" > 0),
	CONSTRAINT "chk_param_lab_iess_pers" CHECK ("parametros_laborales_ecuador"."pct_iess_personal" >= 0 AND "parametros_laborales_ecuador"."pct_iess_personal" <= 100),
	CONSTRAINT "chk_param_lab_iess_pat" CHECK ("parametros_laborales_ecuador"."pct_iess_patronal" >= 0 AND "parametros_laborales_ecuador"."pct_iess_patronal" <= 100),
	CONSTRAINT "chk_param_lab_fr" CHECK ("parametros_laborales_ecuador"."pct_fondo_reserva" >= 0 AND "parametros_laborales_ecuador"."pct_fondo_reserva" <= 100),
	CONSTRAINT "chk_param_lab_xiii" CHECK ("parametros_laborales_ecuador"."pct_prov_xiii" >= 0 AND "parametros_laborales_ecuador"."pct_prov_xiii" <= 100),
	CONSTRAINT "chk_param_lab_vac" CHECK ("parametros_laborales_ecuador"."pct_prov_vacaciones" >= 0 AND "parametros_laborales_ecuador"."pct_prov_vacaciones" <= 100)
);

CREATE TABLE "periodos_contables" (
	"id" serial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"periodo_clave" varchar(16) NOT NULL,
	"tipo" varchar(12) DEFAULT 'MENSUAL' NOT NULL,
	"fecha_inicio" date NOT NULL,
	"fecha_fin" date NOT NULL,
	"estado" varchar(16) DEFAULT 'ABIERTO' NOT NULL,
	"cerrado_at" timestamp with time zone,
	"cerrado_by_user_id" integer,
	"motivo_cierre" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_periodos_id_tenant" UNIQUE("id","ruc_account_id"),
	CONSTRAINT "chk_periodo_tipo" CHECK ("periodos_contables"."tipo" IN ('MENSUAL', 'SEMESTRAL')),
	CONSTRAINT "chk_periodo_estado" CHECK ("periodos_contables"."estado" IN ('ABIERTO', 'CERRADO', 'CONCILIADO')),
	CONSTRAINT "chk_periodo_fechas" CHECK ("periodos_contables"."fecha_fin" >= "periodos_contables"."fecha_inicio")
);

CREATE TABLE "plan_cuentas" (
	"id" serial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"parent_id" integer,
	"codigo" varchar(32) NOT NULL,
	"nombre" text NOT NULL,
	"nivel" integer DEFAULT 4 NOT NULL,
	"grupo" varchar(16) NOT NULL,
	"naturaleza" varchar(12) NOT NULL,
	"subgrupo" varchar(32) NOT NULL,
	"flujo_efectivo" varchar(20) DEFAULT 'OPERACION' NOT NULL,
	"es_movimiento" boolean DEFAULT true NOT NULL,
	"saldo_inicial_debe" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"saldo_inicial_haber" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"activa" boolean DEFAULT true NOT NULL,
	"es_sistema" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_plan_cuentas_id_tenant" UNIQUE("id","ruc_account_id"),
	CONSTRAINT "chk_plan_grupo" CHECK ("plan_cuentas"."grupo" IN ('ACTIVO', 'PASIVO', 'PATRIMONIO', 'INGRESO', 'COSTO', 'GASTO')),
	CONSTRAINT "chk_plan_naturaleza" CHECK ("plan_cuentas"."naturaleza" IN ('DEUDORA', 'ACREEDORA')),
	CONSTRAINT "chk_plan_nivel" CHECK ("plan_cuentas"."nivel" >= 1 AND "plan_cuentas"."nivel" <= 8),
	CONSTRAINT "chk_plan_saldos_no_neg" CHECK ("plan_cuentas"."saldo_inicial_debe" >= 0 AND "plan_cuentas"."saldo_inicial_haber" >= 0)
);

CREATE TABLE "planes" (
	"id" varchar(24) PRIMARY KEY NOT NULL,
	"nombre" text NOT NULL,
	"precio_mensual" numeric(10, 2) NOT NULL,
	"precio_anual" numeric(10, 2) NOT NULL,
	"max_rucs_base" integer DEFAULT 1 NOT NULL,
	"cuota_tickets_mes" integer DEFAULT 5 NOT NULL,
	"modulos_default_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_planes_precios" CHECK ("planes"."precio_mensual" >= 0 AND "planes"."precio_anual" >= 0),
	CONSTRAINT "chk_planes_limites" CHECK ("planes"."max_rucs_base" >= 1 AND "planes"."cuota_tickets_mes" >= 0)
);

CREATE TABLE "platform_config" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "platform_support_tickets" (
	"id" serial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer,
	"ruc" varchar(13) DEFAULT '' NOT NULL,
	"razon_social" text DEFAULT '' NOT NULL,
	"contacto_email" text DEFAULT '' NOT NULL,
	"categoria" varchar(32) DEFAULT 'CONSULTA' NOT NULL,
	"prioridad" varchar(16) DEFAULT 'MEDIA' NOT NULL,
	"asunto" text NOT NULL,
	"descripcion" text NOT NULL,
	"estado" varchar(20) DEFAULT 'ABIERTO' NOT NULL,
	"respuesta_soporte" text DEFAULT '' NOT NULL,
	"created_by_user_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "products" (
	"id" serial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"external_id" text NOT NULL,
	"codigo_principal" text NOT NULL,
	"descripcion" text,
	"tipo_item" varchar(12) DEFAULT 'BIEN' NOT NULL,
	"iva_codigo" varchar(2) DEFAULT '4' NOT NULL,
	"iva_tarifa" numeric(5, 2) DEFAULT '15.00' NOT NULL,
	"precio_unitario" numeric(14, 4) DEFAULT '0.0000' NOT NULL,
	"costo_promedio" numeric(14, 6) DEFAULT '0.000000' NOT NULL,
	"maneja_inventario" boolean DEFAULT true NOT NULL,
	"cuenta_ingreso_codigo" varchar(32),
	"cuenta_costo_codigo" varchar(32),
	"cuenta_inventario_codigo" varchar(32),
	"cuenta_gasto_codigo" varchar(32),
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_products_id_tenant" UNIQUE("id","ruc_account_id"),
	CONSTRAINT "chk_products_tipo_item" CHECK ("products"."tipo_item" IN ('BIEN', 'SERVICIO')),
	CONSTRAINT "chk_products_iva_codigo" CHECK ("products"."iva_codigo" IN ('0', '2', '4', '5', '6', '7')),
	CONSTRAINT "chk_products_montos_no_neg" CHECK ("products"."iva_tarifa" >= 0 AND "products"."precio_unitario" >= 0 AND "products"."costo_promedio" >= 0)
);

CREATE TABLE "recibidos" (
	"id" serial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"external_id" text NOT NULL,
	"tipo" varchar(8) NOT NULL,
	"numero_comprobante" text NOT NULL,
	"fecha_emision" varchar(20) NOT NULL,
	"ambiente" char(1) DEFAULT '2' NOT NULL,
	"ruc_emisor" varchar(13),
	"clave_acceso" varchar(49),
	"numero_autorizacion" varchar(49),
	"fecha_emision_dt" date,
	"fecha_autorizacion" timestamp with time zone,
	"estado_sri" varchar(20) DEFAULT 'AUTORIZADA' NOT NULL,
	"subtotal_no_iva" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"subtotal_iva" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"monto_iva" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"total" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"sustento_tributario" char(2),
	"estado_pago" varchar(20) DEFAULT 'PENDIENTE' NOT NULL,
	"num_doc_modificado" varchar(17),
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_recibidos_id_tenant" UNIQUE("id","ruc_account_id"),
	CONSTRAINT "chk_rec_ambiente" CHECK ("recibidos"."ambiente" IN ('1', '2')),
	CONSTRAINT "chk_rec_ruc_emisor" CHECK ("recibidos"."ruc_emisor" IS NULL OR "recibidos"."ruc_emisor" ~ '^[0-9]{13}$'),
	CONSTRAINT "chk_rec_estado_sri" CHECK ("recibidos"."estado_sri" IN ('RECIBIDA', 'DEVUELTA', 'AUTORIZADA', 'NO_AUTORIZADA', 'ANULADA')),
	CONSTRAINT "chk_rec_estado_pago" CHECK ("recibidos"."estado_pago" IN ('PENDIENTE', 'PARCIAL', 'PAGADO', 'ANULADO')),
	CONSTRAINT "chk_rec_clave_acceso" CHECK ("recibidos"."clave_acceso" IS NULL OR "recibidos"."clave_acceso" ~ '^[0-9]{49}$'),
	CONSTRAINT "chk_rec_num_aut" CHECK ("recibidos"."numero_autorizacion" IS NULL OR "recibidos"."numero_autorizacion" ~ '^[0-9]{49}$'),
	CONSTRAINT "chk_rec_sustento" CHECK ("recibidos"."sustento_tributario" IS NULL OR "recibidos"."sustento_tributario" ~ '^[0-9]{2}$'),
	CONSTRAINT "chk_rec_doc_mod" CHECK ("recibidos"."num_doc_modificado" IS NULL OR "recibidos"."num_doc_modificado" ~ '^[0-9]{3}-[0-9]{3}-[0-9]{9}$'),
	CONSTRAINT "chk_rec_montos_no_neg" CHECK ("recibidos"."subtotal_no_iva" >= 0 AND "recibidos"."subtotal_iva" >= 0 AND "recibidos"."monto_iva" >= 0 AND "recibidos"."total" >= 0)
);

CREATE TABLE "reglas_contables" (
	"id" serial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"nombre" text NOT NULL,
	"prioridad" integer DEFAULT 100 NOT NULL,
	"ambito" varchar(16) NOT NULL,
	"ruc_contraparte" varchar(13),
	"codigo_producto" text,
	"sustento_tributario" char(2),
	"iva_codigo" varchar(2),
	"codigo_retencion" varchar(10),
	"cuenta_debe_codigo" varchar(32) NOT NULL,
	"cuenta_haber_codigo" varchar(32) NOT NULL,
	"activa" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_regla_ambito" CHECK ("reglas_contables"."ambito" IN ('COMPRA', 'VENTA', 'RETENCION', 'NC', 'ND', 'BANCO')),
	CONSTRAINT "chk_regla_ruc" CHECK ("reglas_contables"."ruc_contraparte" IS NULL OR "reglas_contables"."ruc_contraparte" ~ '^[0-9]{13}$')
);

CREATE TABLE "roles_pago" (
	"id" serial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"periodo_clave" varchar(7) NOT NULL,
	"fecha_pago" date NOT NULL,
	"sbu_vigente" numeric(10, 2) DEFAULT '470.00' NOT NULL,
	"total_ingresos" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"total_descuentos" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"total_iess_personal" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"total_iess_patronal" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"total_provisiones" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"total_neto_pagar" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"estado" varchar(16) DEFAULT 'BORRADOR' NOT NULL,
	"asiento_id" integer,
	"idempotency_key" text NOT NULL,
	"created_by_user_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_roles_pago_id_tenant" UNIQUE("id","ruc_account_id"),
	CONSTRAINT "chk_rol_periodo" CHECK ("roles_pago"."periodo_clave" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "chk_rol_estado" CHECK ("roles_pago"."estado" IN ('BORRADOR', 'APROBADO', 'CONTABILIZADO', 'ANULADO')),
	CONSTRAINT "chk_rol_sbu" CHECK ("roles_pago"."sbu_vigente" > 0)
);

CREATE TABLE "roles_pago_detalle" (
	"id" serial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"rol_id" integer NOT NULL,
	"empleado_id" integer NOT NULL,
	"dias_trabajados" integer DEFAULT 30 NOT NULL,
	"sueldo_ganado" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"horas_extra" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"bonificaciones" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"otros_ingresos" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"aporte_iess_personal" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"otros_descuentos" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"liquido_recibir" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"aporte_iess_patronal" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"prov_xiii" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"prov_xiv" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"prov_vacaciones" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"prov_fondo_reserva" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"desglose_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "chk_rol_det_dias" CHECK ("roles_pago_detalle"."dias_trabajados" >= 1 AND "roles_pago_detalle"."dias_trabajados" <= 31)
);

CREATE TABLE "rubros_nomina" (
	"id" serial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"codigo" varchar(24) NOT NULL,
	"nombre" text NOT NULL,
	"tipo" varchar(20) NOT NULL,
	"porcentaje" numeric(6, 3) DEFAULT '0.000' NOT NULL,
	"monto_fijo" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"es_iess" boolean DEFAULT false NOT NULL,
	"gravable_iess" boolean DEFAULT true NOT NULL,
	"cuenta_debe_codigo" varchar(32),
	"cuenta_haber_codigo" varchar(32),
	"es_sistema" boolean DEFAULT false NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_rubro_tipo" CHECK ("rubros_nomina"."tipo" IN ('INGRESO', 'DESCUENTO', 'APORTE_PERSONAL', 'APORTE_PATRONAL', 'PROVISION')),
	CONSTRAINT "chk_rubro_pct" CHECK ("rubros_nomina"."porcentaje" >= 0 AND "rubros_nomina"."porcentaje" <= 100)
);

CREATE TABLE "ruc_accounts" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"ruc" varchar(13) NOT NULL,
	"razon_social" text NOT NULL,
	"nombre_comercial" text NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"issuer_config" jsonb NOT NULL,
	"iva_adjustments" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_ruc_accounts_ruc" CHECK ("ruc_accounts"."ruc" ~ '^[0-9]{13}$')
);

CREATE TABLE "ruc_memberships" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"role" varchar(16) NOT NULL,
	"estado" varchar(16) DEFAULT 'ACTIVO' NOT NULL,
	"invited_by_user_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_membership_role" CHECK ("ruc_memberships"."role" IN ('OWNER', 'ADMIN', 'ACCOUNTANT', 'OPERATOR')),
	CONSTRAINT "chk_membership_estado" CHECK ("ruc_memberships"."estado" IN ('ACTIVO', 'SUSPENDIDO'))
);

CREATE TABLE "sessions" (
	"id" serial PRIMARY KEY NOT NULL,
	"token_hash" text NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"token_family_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"replaced_by_hash" text,
	"revoked_at" timestamp with time zone,
	"revoke_reason" text,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ip_address" varchar(64),
	"user_agent" text,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sessions_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "chk_sessions_exp" CHECK ("sessions"."expires_at" > "sessions"."created_at")
);

CREATE TABLE "sri_jobs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"entidad_tipo" varchar(20) NOT NULL,
	"entidad_id" bigint NOT NULL,
	"ambiente" char(1) NOT NULL,
	"clave_acceso" varchar(49) NOT NULL,
	"accion" varchar(20) NOT NULL,
	"estado" varchar(16) DEFAULT 'PENDING' NOT NULL,
	"intentos" integer DEFAULT 0 NOT NULL,
	"max_intentos" integer DEFAULT 8 NOT NULL,
	"next_retry_at" timestamp with time zone DEFAULT now() NOT NULL,
	"locked_at" timestamp with time zone,
	"locked_by" text,
	"ultimo_codigo_error" text,
	"ultimo_mensaje_error" text,
	"dead_letter_at" timestamp with time zone,
	"dead_letter_reason" text,
	"resolved_at" timestamp with time zone,
	"resolved_by_user_id" integer,
	"idempotency_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_job_entidad" CHECK ("sri_jobs"."entidad_tipo" IN ('COMPROBANTE', 'GUIA_REMISION', 'RETENCION')),
	CONSTRAINT "chk_job_ambiente" CHECK ("sri_jobs"."ambiente" IN ('1', '2')),
	CONSTRAINT "chk_job_accion" CHECK ("sri_jobs"."accion" IN ('RECEPCION', 'AUTORIZACION', 'ANULACION')),
	CONSTRAINT "chk_job_estado" CHECK ("sri_jobs"."estado" IN ('PENDING', 'PROCESSING', 'RETRYING', 'COMPLETED', 'DEAD_LETTER')),
	CONSTRAINT "chk_job_clave" CHECK ("sri_jobs"."clave_acceso" ~ '^[0-9]{49}$'),
	CONSTRAINT "chk_job_intentos" CHECK ("sri_jobs"."max_intentos" >= 1 AND "sri_jobs"."intentos" >= 0 AND "sri_jobs"."intentos" <= "sri_jobs"."max_intentos"),
	CONSTRAINT "chk_job_lock_sync" CHECK (("sri_jobs"."estado" = 'PROCESSING' AND "sri_jobs"."locked_at" IS NOT NULL AND "sri_jobs"."locked_by" IS NOT NULL) OR ("sri_jobs"."estado" <> 'PROCESSING' AND "sri_jobs"."locked_at" IS NULL AND "sri_jobs"."locked_by" IS NULL))
);

CREATE TABLE "sri_secuenciales" (
	"id" serial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"estab" char(3) NOT NULL,
	"pto_emi" char(3) NOT NULL,
	"tipo_documento" char(2) NOT NULL,
	"ambiente" char(1) NOT NULL,
	"ultimo_secuencial" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_sec_estab" CHECK ("sri_secuenciales"."estab" ~ '^[0-9]{3}$'),
	CONSTRAINT "chk_sec_pto" CHECK ("sri_secuenciales"."pto_emi" ~ '^[0-9]{3}$'),
	CONSTRAINT "chk_sec_tipo" CHECK ("sri_secuenciales"."tipo_documento" IN ('01', '03', '04', '05', '06', '07')),
	CONSTRAINT "chk_sec_ambiente" CHECK ("sri_secuenciales"."ambiente" IN ('1', '2')),
	CONSTRAINT "chk_sec_rango" CHECK ("sri_secuenciales"."ultimo_secuencial" >= 0 AND "sri_secuenciales"."ultimo_secuencial" <= 999999999)
);

CREATE TABLE "suscripciones_ruc" (
	"id" serial PRIMARY KEY NOT NULL,
	"ruc_account_id" integer NOT NULL,
	"plan_id" varchar(24) NOT NULL,
	"estado" varchar(20) DEFAULT 'PRUEBA' NOT NULL,
	"ciclo" varchar(12) DEFAULT 'MENSUAL' NOT NULL,
	"max_rucs" integer DEFAULT 1 NOT NULL,
	"cuota_tickets_mes" integer DEFAULT 5 NOT NULL,
	"tarifa_mensual" numeric(10, 2) DEFAULT '0.00' NOT NULL,
	"fecha_inicio" date,
	"fecha_fin_prueba" date,
	"fecha_vencimiento" date,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suscripciones_ruc_ruc_account_id_unique" UNIQUE("ruc_account_id"),
	CONSTRAINT "chk_susc_estado" CHECK ("suscripciones_ruc"."estado" IN ('ACTIVO', 'PRUEBA', 'PENDIENTE_PAGO', 'SUSPENDIDO')),
	CONSTRAINT "chk_susc_ciclo" CHECK ("suscripciones_ruc"."ciclo" IN ('MENSUAL', 'ANUAL')),
	CONSTRAINT "chk_susc_limites" CHECK ("suscripciones_ruc"."max_rucs" >= 1 AND "suscripciones_ruc"."cuota_tickets_mes" >= 0)
);

CREATE TABLE "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"uid" text NOT NULL,
	"email" text NOT NULL,
	"display_name" text,
	"ruc" varchar(13),
	"password_hash" text DEFAULT '' NOT NULL,
	"password_salt" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_uid_unique" UNIQUE("uid"),
	CONSTRAINT "chk_users_ruc" CHECK ("users"."ruc" IS NULL OR "users"."ruc" ~ '^[0-9]{13}$')
);

ALTER TABLE "asientos_contables" ADD CONSTRAINT "asientos_contables_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "asientos_contables" ADD CONSTRAINT "asientos_contables_reverso_de_id_asientos_contables_id_fk" FOREIGN KEY ("reverso_de_id") REFERENCES "public"."asientos_contables"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "asientos_contables" ADD CONSTRAINT "asientos_contables_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "asientos_contables" ADD CONSTRAINT "fk_asientos_periodo_tenant" FOREIGN KEY ("periodo_id","ruc_account_id") REFERENCES "public"."periodos_contables"("id","ruc_account_id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "asientos_detalle" ADD CONSTRAINT "asientos_detalle_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "asientos_detalle" ADD CONSTRAINT "fk_asiento_det_asiento_tenant" FOREIGN KEY ("asiento_id","ruc_account_id") REFERENCES "public"."asientos_contables"("id","ruc_account_id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "asientos_detalle" ADD CONSTRAINT "fk_asiento_det_cuenta_tenant" FOREIGN KEY ("cuenta_id","ruc_account_id") REFERENCES "public"."plan_cuentas"("id","ruc_account_id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "bodegas" ADD CONSTRAINT "bodegas_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "clients" ADD CONSTRAINT "clients_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "comercial_docs" ADD CONSTRAINT "comercial_docs_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "comercial_docs" ADD CONSTRAINT "fk_comercial_comprobante_tenant" FOREIGN KEY ("comprobante_id","ruc_account_id") REFERENCES "public"."comprobantes"("id","ruc_account_id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "comprobante_retenciones" ADD CONSTRAINT "comprobante_retenciones_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "comprobante_retenciones" ADD CONSTRAINT "fk_ret_comprobante_tenant" FOREIGN KEY ("comprobante_id","ruc_account_id") REFERENCES "public"."comprobantes"("id","ruc_account_id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "comprobante_retenciones" ADD CONSTRAINT "fk_ret_recibido_tenant" FOREIGN KEY ("recibido_id","ruc_account_id") REFERENCES "public"."recibidos"("id","ruc_account_id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "comprobantes" ADD CONSTRAINT "comprobantes_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "conciliacion_items" ADD CONSTRAINT "conciliacion_items_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "conciliacion_items" ADD CONSTRAINT "fk_conc_item_conc_tenant" FOREIGN KEY ("conciliacion_id","ruc_account_id") REFERENCES "public"."conciliaciones_bancarias"("id","ruc_account_id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "conciliacion_items" ADD CONSTRAINT "fk_conc_item_mov_tenant" FOREIGN KEY ("movimiento_bancario_id","ruc_account_id") REFERENCES "public"."movimientos_bancarios"("id","ruc_account_id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "conciliacion_items" ADD CONSTRAINT "fk_conc_item_adet_tenant" FOREIGN KEY ("asiento_detalle_id","ruc_account_id") REFERENCES "public"."asientos_detalle"("id","ruc_account_id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "conciliaciones_bancarias" ADD CONSTRAINT "conciliaciones_bancarias_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "conciliaciones_bancarias" ADD CONSTRAINT "conciliaciones_bancarias_cerrada_by_user_id_users_id_fk" FOREIGN KEY ("cerrada_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "conciliaciones_bancarias" ADD CONSTRAINT "fk_conc_cta_tenant" FOREIGN KEY ("cuenta_bancaria_id","ruc_account_id") REFERENCES "public"."cuentas_bancarias"("id","ruc_account_id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "cuentas_bancarias" ADD CONSTRAINT "cuentas_bancarias_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "cuentas_bancarias" ADD CONSTRAINT "fk_cta_bancaria_plan_tenant" FOREIGN KEY ("cuenta_contable_id","ruc_account_id") REFERENCES "public"."plan_cuentas"("id","ruc_account_id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "cuentas_documentos" ADD CONSTRAINT "cuentas_documentos_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "cuentas_documentos" ADD CONSTRAINT "fk_cdoc_comprobante_tenant" FOREIGN KEY ("comprobante_id","ruc_account_id") REFERENCES "public"."comprobantes"("id","ruc_account_id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "cuentas_documentos" ADD CONSTRAINT "fk_cdoc_recibido_tenant" FOREIGN KEY ("recibido_id","ruc_account_id") REFERENCES "public"."recibidos"("id","ruc_account_id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "empleados" ADD CONSTRAINT "empleados_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "extractos_bancarios" ADD CONSTRAINT "extractos_bancarios_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "extractos_bancarios" ADD CONSTRAINT "extractos_bancarios_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "extractos_bancarios" ADD CONSTRAINT "fk_extracto_cta_tenant" FOREIGN KEY ("cuenta_bancaria_id","ruc_account_id") REFERENCES "public"."cuentas_bancarias"("id","ruc_account_id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "guia_remision_detalles" ADD CONSTRAINT "guia_remision_detalles_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "guia_remision_detalles" ADD CONSTRAINT "fk_guia_det_guia_tenant" FOREIGN KEY ("guia_id","ruc_account_id") REFERENCES "public"."guias_remision"("id","ruc_account_id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "guias_remision" ADD CONSTRAINT "guias_remision_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "guias_remision" ADD CONSTRAINT "fk_guias_comprobante_tenant" FOREIGN KEY ("comprobante_id","ruc_account_id") REFERENCES "public"."comprobantes"("id","ruc_account_id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "inventario_movimientos" ADD CONSTRAINT "inventario_movimientos_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "inventario_movimientos" ADD CONSTRAINT "fk_inv_product_tenant" FOREIGN KEY ("product_id","ruc_account_id") REFERENCES "public"."products"("id","ruc_account_id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "inventario_movimientos" ADD CONSTRAINT "fk_inv_bodega_tenant" FOREIGN KEY ("bodega_id","ruc_account_id") REFERENCES "public"."bodegas"("id","ruc_account_id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "inventario_movimientos" ADD CONSTRAINT "fk_inv_bodega_dest_tenant" FOREIGN KEY ("bodega_destino_id","ruc_account_id") REFERENCES "public"."bodegas"("id","ruc_account_id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "iva_period_adjustments" ADD CONSTRAINT "iva_period_adjustments_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "iva_period_adjustments" ADD CONSTRAINT "iva_period_adjustments_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "movimientos_bancarios" ADD CONSTRAINT "movimientos_bancarios_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "movimientos_bancarios" ADD CONSTRAINT "fk_mov_cta_tenant" FOREIGN KEY ("cuenta_bancaria_id","ruc_account_id") REFERENCES "public"."cuentas_bancarias"("id","ruc_account_id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "movimientos_bancarios" ADD CONSTRAINT "fk_mov_extracto_tenant" FOREIGN KEY ("extracto_id","ruc_account_id") REFERENCES "public"."extractos_bancarios"("id","ruc_account_id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "movimientos_bancarios" ADD CONSTRAINT "fk_mov_asiento_tenant" FOREIGN KEY ("asiento_id","ruc_account_id") REFERENCES "public"."asientos_contables"("id","ruc_account_id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "p12_vault" ADD CONSTRAINT "p12_vault_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "pagos_aplicados" ADD CONSTRAINT "pagos_aplicados_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "pagos_aplicados" ADD CONSTRAINT "pagos_aplicados_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "pagos_aplicados" ADD CONSTRAINT "fk_pago_cdoc_tenant" FOREIGN KEY ("cuenta_doc_id","ruc_account_id") REFERENCES "public"."cuentas_documentos"("id","ruc_account_id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "pagos_aplicados" ADD CONSTRAINT "fk_pago_asiento_tenant" FOREIGN KEY ("asiento_id","ruc_account_id") REFERENCES "public"."asientos_contables"("id","ruc_account_id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "periodos_contables" ADD CONSTRAINT "periodos_contables_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "periodos_contables" ADD CONSTRAINT "periodos_contables_cerrado_by_user_id_users_id_fk" FOREIGN KEY ("cerrado_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "plan_cuentas" ADD CONSTRAINT "plan_cuentas_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "plan_cuentas" ADD CONSTRAINT "fk_plan_cuentas_parent_tenant" FOREIGN KEY ("parent_id","ruc_account_id") REFERENCES "public"."plan_cuentas"("id","ruc_account_id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "platform_support_tickets" ADD CONSTRAINT "platform_support_tickets_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "platform_support_tickets" ADD CONSTRAINT "platform_support_tickets_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "products" ADD CONSTRAINT "products_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "recibidos" ADD CONSTRAINT "recibidos_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "reglas_contables" ADD CONSTRAINT "reglas_contables_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "roles_pago" ADD CONSTRAINT "roles_pago_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "roles_pago" ADD CONSTRAINT "roles_pago_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "roles_pago" ADD CONSTRAINT "fk_rol_asiento_tenant" FOREIGN KEY ("asiento_id","ruc_account_id") REFERENCES "public"."asientos_contables"("id","ruc_account_id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "roles_pago_detalle" ADD CONSTRAINT "roles_pago_detalle_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "roles_pago_detalle" ADD CONSTRAINT "fk_rol_det_rol_tenant" FOREIGN KEY ("rol_id","ruc_account_id") REFERENCES "public"."roles_pago"("id","ruc_account_id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "roles_pago_detalle" ADD CONSTRAINT "fk_rol_det_emp_tenant" FOREIGN KEY ("empleado_id","ruc_account_id") REFERENCES "public"."empleados"("id","ruc_account_id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "rubros_nomina" ADD CONSTRAINT "rubros_nomina_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "ruc_accounts" ADD CONSTRAINT "ruc_accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "ruc_memberships" ADD CONSTRAINT "ruc_memberships_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "ruc_memberships" ADD CONSTRAINT "ruc_memberships_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "ruc_memberships" ADD CONSTRAINT "ruc_memberships_invited_by_user_id_users_id_fk" FOREIGN KEY ("invited_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "sri_jobs" ADD CONSTRAINT "sri_jobs_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "sri_jobs" ADD CONSTRAINT "sri_jobs_resolved_by_user_id_users_id_fk" FOREIGN KEY ("resolved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "sri_secuenciales" ADD CONSTRAINT "sri_secuenciales_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "suscripciones_ruc" ADD CONSTRAINT "suscripciones_ruc_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "suscripciones_ruc" ADD CONSTRAINT "suscripciones_ruc_plan_id_planes_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."planes"("id") ON DELETE restrict ON UPDATE no action;
CREATE UNIQUE INDEX "uq_asientos_numero_tenant" ON "asientos_contables" USING btree ("ruc_account_id","numero");
CREATE UNIQUE INDEX "uq_asientos_idem_tenant" ON "asientos_contables" USING btree ("ruc_account_id","idempotency_key") WHERE "asientos_contables"."idempotency_key" IS NOT NULL;
CREATE INDEX "idx_asientos_fecha_estado" ON "asientos_contables" USING btree ("ruc_account_id","fecha","estado");
CREATE INDEX "idx_asiento_det_asiento" ON "asientos_detalle" USING btree ("ruc_account_id","asiento_id");
CREATE INDEX "idx_asiento_det_cuenta" ON "asientos_detalle" USING btree ("ruc_account_id","cuenta_id");
CREATE INDEX "idx_audit_tenant_time" ON "audit_log" USING btree ("ruc_account_id","created_at");
CREATE UNIQUE INDEX "uq_bodegas_account_codigo" ON "bodegas" USING btree ("ruc_account_id","codigo");
CREATE UNIQUE INDEX "uq_bodegas_principal" ON "bodegas" USING btree ("ruc_account_id") WHERE "bodegas"."es_principal" = true AND "bodegas"."activa" = true;
CREATE UNIQUE INDEX "clients_account_ext_idx" ON "clients" USING btree ("ruc_account_id","external_id");
CREATE INDEX "clients_account_ident_idx" ON "clients" USING btree ("ruc_account_id","identificacion");
CREATE UNIQUE INDEX "comercial_docs_account_ext_idx" ON "comercial_docs" USING btree ("ruc_account_id","external_id");
CREATE INDEX "idx_comercial_comprobante_idx" ON "comercial_docs" USING btree ("ruc_account_id","comprobante_id");
CREATE INDEX "idx_ret_periodo" ON "comprobante_retenciones" USING btree ("ruc_account_id","direccion","periodo_fiscal","codigo_impuesto");
CREATE UNIQUE INDEX "uq_ret_idempotency" ON "comprobante_retenciones" USING btree ("ruc_account_id","direccion",COALESCE("comprobante_id", 0),COALESCE("recibido_id", 0),"codigo_impuesto","codigo_retencion",COALESCE("num_doc_sustento", ''),"base_imponible","porcentaje_retener");
CREATE UNIQUE INDEX "comprobantes_account_ext_idx" ON "comprobantes" USING btree ("ruc_account_id","external_id");
CREATE UNIQUE INDEX "uq_comp_amb_clave" ON "comprobantes" USING btree ("ruc_account_id","ambiente","clave_acceso") WHERE "comprobantes"."clave_acceso" IS NOT NULL AND "comprobantes"."clave_acceso" <> '';
CREATE UNIQUE INDEX "uq_comp_serie_amb" ON "comprobantes" USING btree ("ruc_account_id","ambiente","tipo_documento","estab","pto_emi","secuencial") WHERE "comprobantes"."estab" IS NOT NULL AND "comprobantes"."pto_emi" IS NOT NULL AND "comprobantes"."secuencial" IS NOT NULL;
CREATE INDEX "idx_comp_periodo_f104" ON "comprobantes" USING btree ("ruc_account_id","ambiente","fecha_emision_dt","tipo_documento","estado_sri");
CREATE UNIQUE INDEX "uq_conc_item_mov_unique" ON "conciliacion_items" USING btree ("ruc_account_id","conciliacion_id","movimiento_bancario_id") WHERE "conciliacion_items"."movimiento_bancario_id" IS NOT NULL;
CREATE UNIQUE INDEX "uq_conciliaciones_cta_periodo" ON "conciliaciones_bancarias" USING btree ("ruc_account_id","cuenta_bancaria_id","periodo_clave");
CREATE UNIQUE INDEX "uq_ctas_bancarias_num_tenant" ON "cuentas_bancarias" USING btree ("ruc_account_id","banco","numero_cuenta");
CREATE UNIQUE INDEX "uq_cuentas_doc_idem_tenant" ON "cuentas_documentos" USING btree ("ruc_account_id","idempotency_key");
CREATE INDEX "idx_cuentas_doc_aging" ON "cuentas_documentos" USING btree ("ruc_account_id","tipo_cartera","estado","fecha_vencimiento");
CREATE UNIQUE INDEX "uq_empleados_ident_tenant" ON "empleados" USING btree ("ruc_account_id","identificacion");
CREATE INDEX "idx_empleados_activo" ON "empleados" USING btree ("ruc_account_id","activo");
CREATE UNIQUE INDEX "uq_extractos_hash_cuenta" ON "extractos_bancarios" USING btree ("ruc_account_id","cuenta_bancaria_id","file_hash_sha256");
CREATE INDEX "idx_guia_det_guia" ON "guia_remision_detalles" USING btree ("ruc_account_id","guia_id");
CREATE UNIQUE INDEX "uq_guias_serie_amb" ON "guias_remision" USING btree ("ruc_account_id","ambiente","estab","pto_emi","secuencial");
CREATE UNIQUE INDEX "uq_import_batches_hash_tenant" ON "import_batches" USING btree ("ruc_account_id","tipo","file_hash_sha256");
CREATE INDEX "idx_import_batches_tenant_time" ON "import_batches" USING btree ("ruc_account_id","created_at");
CREATE UNIQUE INDEX "inv_mov_account_ext_idx" ON "inventario_movimientos" USING btree ("ruc_account_id","external_id");
CREATE INDEX "idx_inv_kardex_lookup" ON "inventario_movimientos" USING btree ("ruc_account_id","product_id","bodega_id","fecha_mov");
CREATE UNIQUE INDEX "iva_period_adj_account_period_idx" ON "iva_period_adjustments" USING btree ("ruc_account_id","periodo_clave");
CREATE UNIQUE INDEX "uq_mov_bancarios_fp_cuenta" ON "movimientos_bancarios" USING btree ("ruc_account_id","cuenta_bancaria_id","fingerprint_hash");
CREATE INDEX "idx_mov_bancarios_fecha" ON "movimientos_bancarios" USING btree ("ruc_account_id","cuenta_bancaria_id","fecha");
CREATE UNIQUE INDEX "uq_pagos_idem_tenant" ON "pagos_aplicados" USING btree ("ruc_account_id","idempotency_key");
CREATE INDEX "idx_pagos_cdoc" ON "pagos_aplicados" USING btree ("ruc_account_id","cuenta_doc_id","anulado");
CREATE UNIQUE INDEX "uq_periodos_clave_tenant" ON "periodos_contables" USING btree ("ruc_account_id","periodo_clave");
CREATE UNIQUE INDEX "uq_plan_cuentas_codigo_tenant" ON "plan_cuentas" USING btree ("ruc_account_id","codigo");
CREATE INDEX "idx_plan_cuentas_grupo" ON "plan_cuentas" USING btree ("ruc_account_id","grupo","activa");
CREATE INDEX "idx_platform_support_estado" ON "platform_support_tickets" USING btree ("estado","created_at");
CREATE INDEX "idx_platform_support_tenant_mes" ON "platform_support_tickets" USING btree ("ruc_account_id","created_at");
CREATE UNIQUE INDEX "products_account_ext_idx" ON "products" USING btree ("ruc_account_id","external_id");
CREATE INDEX "products_account_cod_idx" ON "products" USING btree ("ruc_account_id","codigo_principal");
CREATE UNIQUE INDEX "recibidos_account_ext_idx" ON "recibidos" USING btree ("ruc_account_id","external_id");
CREATE UNIQUE INDEX "uq_rec_clave" ON "recibidos" USING btree ("ruc_account_id","clave_acceso") WHERE "recibidos"."clave_acceso" IS NOT NULL AND "recibidos"."clave_acceso" <> '';
CREATE INDEX "idx_rec_periodo_ats" ON "recibidos" USING btree ("ruc_account_id","fecha_emision_dt","tipo","ruc_emisor");
CREATE INDEX "idx_reglas_contables_lookup" ON "reglas_contables" USING btree ("ruc_account_id","ambito","activa","prioridad");
CREATE UNIQUE INDEX "uq_roles_pago_idem_tenant" ON "roles_pago" USING btree ("ruc_account_id","idempotency_key");
CREATE UNIQUE INDEX "uq_roles_pago_periodo_activo" ON "roles_pago" USING btree ("ruc_account_id","periodo_clave") WHERE "roles_pago"."estado" <> 'ANULADO';
CREATE UNIQUE INDEX "uq_rol_det_emp" ON "roles_pago_detalle" USING btree ("ruc_account_id","rol_id","empleado_id");
CREATE UNIQUE INDEX "uq_rubros_codigo_tenant" ON "rubros_nomina" USING btree ("ruc_account_id","codigo");
CREATE UNIQUE INDEX "ruc_accounts_user_ruc_idx" ON "ruc_accounts" USING btree ("user_id","ruc");
CREATE INDEX "idx_ruc_accounts_ruc" ON "ruc_accounts" USING btree ("ruc");
CREATE UNIQUE INDEX "ruc_memberships_user_account_idx" ON "ruc_memberships" USING btree ("user_id","ruc_account_id");
CREATE INDEX "ruc_memberships_account_idx" ON "ruc_memberships" USING btree ("ruc_account_id","role");
CREATE UNIQUE INDEX "uq_ruc_membership_single_owner" ON "ruc_memberships" USING btree ("ruc_account_id") WHERE "ruc_memberships"."role" = 'OWNER' AND "ruc_memberships"."estado" = 'ACTIVO';
CREATE INDEX "sessions_account_active_idx" ON "sessions" USING btree ("ruc_account_id","revoked_at","expires_at");
CREATE INDEX "sessions_family_idx" ON "sessions" USING btree ("token_family_id");
CREATE UNIQUE INDEX "uq_sri_jobs_idem" ON "sri_jobs" USING btree ("ruc_account_id","idempotency_key");
CREATE UNIQUE INDEX "uq_sri_jobs_active" ON "sri_jobs" USING btree ("ruc_account_id","entidad_tipo","entidad_id","accion") WHERE "sri_jobs"."estado" IN ('PENDING', 'PROCESSING', 'RETRYING');
CREATE INDEX "idx_sri_jobs_poll" ON "sri_jobs" USING btree ("estado","next_retry_at") WHERE "sri_jobs"."estado" IN ('PENDING', 'RETRYING');
CREATE INDEX "idx_sri_jobs_dead_letter" ON "sri_jobs" USING btree ("ruc_account_id","dead_letter_at") WHERE "sri_jobs"."estado" = 'DEAD_LETTER';
CREATE UNIQUE INDEX "uq_sri_secuenciales_series" ON "sri_secuenciales" USING btree ("ruc_account_id","estab","pto_emi","tipo_documento","ambiente");
CREATE UNIQUE INDEX "users_email_lower_uq" ON "users" USING btree (lower("email"));

-- ----------------------------------------------------------------------------
-- TRIGGERS DE INTEGRIDAD CONTABLE, BANCARIA Y AUDITORÍA (VERSIONES FINALES)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION fn_chk_asiento_doble_partida()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_asiento_id integer;
  v_estado varchar(16);
  v_hdr_debe numeric(14,2);
  v_hdr_haber numeric(14,2);
  v_det_debe numeric(14,2);
  v_det_haber numeric(14,2);
  v_lineas integer;
BEGIN
  IF TG_TABLE_NAME = 'asientos_contables' THEN
    v_asiento_id := COALESCE(NEW.id, OLD.id);
  ELSE
    v_asiento_id := COALESCE(NEW.asiento_id, OLD.asiento_id);
  END IF;

  SELECT estado, total_debe, total_haber
    INTO v_estado, v_hdr_debe, v_hdr_haber
    FROM asientos_contables
   WHERE id = v_asiento_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF v_estado IN ('CONTABILIZADO', 'REVERSO') THEN
    SELECT COALESCE(SUM(debe), 0), COALESCE(SUM(haber), 0), COUNT(*)::int
      INTO v_det_debe, v_det_haber, v_lineas
      FROM asientos_detalle
     WHERE asiento_id = v_asiento_id;

    IF v_lineas < 2 OR v_det_debe <= 0 OR v_det_debe <> v_det_haber THEN
      RAISE EXCEPTION 'PARTIDA_DOBLE_DESBALANCEADA: asiento % tiene % líneas, debe=% y haber=%',
        v_asiento_id, v_lineas, v_det_debe, v_det_haber
        USING ERRCODE = '23514';
    END IF;

    IF v_hdr_debe <> v_det_debe OR v_hdr_haber <> v_det_haber THEN
      RAISE EXCEPTION 'PARTIDA_DOBLE_CABECERA_DIVERGENTE: asiento % cabecera(%/%) != detalle(%/%)',
        v_asiento_id, v_hdr_debe, v_hdr_haber, v_det_debe, v_det_haber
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

CREATE OR REPLACE FUNCTION fn_chk_conciliacion_cerrada_mov()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_old_periodo varchar(7);
  v_new_periodo varchar(7);
  v_locked_conc_id integer;
  v_locked_periodo varchar(7);
  v_ref_conc_id integer;
  v_ref_estado varchar(16);
  v_ref_periodo varchar(7);
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    v_old_periodo := to_char(OLD.fecha, 'YYYY-MM');

    SELECT ci.conciliacion_id, cb.estado, cb.periodo_clave
      INTO v_ref_conc_id, v_ref_estado, v_ref_periodo
      FROM conciliacion_items ci
      JOIN conciliaciones_bancarias cb
        ON cb.id = ci.conciliacion_id AND cb.ruc_account_id = ci.ruc_account_id
     WHERE ci.ruc_account_id = OLD.ruc_account_id
       AND ci.movimiento_bancario_id = OLD.id
     ORDER BY (cb.estado IN ('CERRADA', 'CONCILIADA')) DESC, ci.id DESC
     LIMIT 1;

    IF v_ref_conc_id IS NOT NULL THEN
      IF v_ref_estado IN ('CERRADA', 'CONCILIADA') THEN
        RAISE EXCEPTION 'CONCILIACION_CERRADA: movimiento id=% pertenece a conciliación cerrada/conciliada id=% (período %).',
          OLD.id, v_ref_conc_id, v_ref_periodo
          USING ERRCODE = '55000';
      ELSIF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'MOVIMIENTO_CONCILIADO_EN_USO: movimiento id=% está referenciado en conciliación id=% (estado=%, período %). Desvincula antes de eliminar.',
          OLD.id, v_ref_conc_id, v_ref_estado, v_ref_periodo
          USING ERRCODE = '23503';
      END IF;
    END IF;

    SELECT cb.id, cb.periodo_clave
      INTO v_locked_conc_id, v_locked_periodo
      FROM conciliaciones_bancarias cb
     WHERE cb.ruc_account_id = OLD.ruc_account_id
       AND cb.cuenta_bancaria_id = OLD.cuenta_bancaria_id
       AND cb.estado IN ('CERRADA', 'CONCILIADA')
       AND (
         cb.periodo_clave = v_old_periodo
         OR (OLD.fecha <= cb.fecha_corte AND cb.periodo_clave >= v_old_periodo)
       )
     LIMIT 1;

    IF v_locked_conc_id IS NOT NULL THEN
      RAISE EXCEPTION 'CONCILIACION_CERRADA: no se puede alterar o borrar movimiento id=% del período % (conciliación id=% cerrada hasta corte).',
        OLD.id, v_old_periodo, v_locked_conc_id
        USING ERRCODE = '55000';
    END IF;
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    v_new_periodo := to_char(NEW.fecha, 'YYYY-MM');

    SELECT cb.id, cb.periodo_clave
      INTO v_locked_conc_id, v_locked_periodo
      FROM conciliaciones_bancarias cb
     WHERE cb.ruc_account_id = NEW.ruc_account_id
       AND cb.cuenta_bancaria_id = NEW.cuenta_bancaria_id
       AND cb.estado IN ('CERRADA', 'CONCILIADA')
       AND (
         cb.periodo_clave = v_new_periodo
         OR (NEW.fecha <= cb.fecha_corte AND cb.periodo_clave >= v_new_periodo)
       )
     LIMIT 1;

    IF v_locked_conc_id IS NOT NULL THEN
      RAISE EXCEPTION 'CONCILIACION_CERRADA: no se permite registrar ni mover movimientos bancarios hacia período cerrado % (conciliación id=%).',
        v_new_periodo, v_locked_conc_id
        USING ERRCODE = '55000';
    END IF;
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

CREATE OR REPLACE FUNCTION fn_chk_conciliacion_cerrada_asiento_det()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_locked boolean := false;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    SELECT EXISTS (
      SELECT 1 FROM conciliacion_items ci
      JOIN conciliaciones_bancarias cb
        ON cb.id = ci.conciliacion_id AND cb.ruc_account_id = ci.ruc_account_id
      WHERE ci.ruc_account_id = OLD.ruc_account_id
        AND ci.asiento_detalle_id = OLD.id
        AND cb.estado IN ('CERRADA', 'CONCILIADA')
    ) INTO v_locked;
    IF v_locked THEN
      RAISE EXCEPTION 'CONCILIACION_CERRADA: no se permite alterar/borrar un detalle de asiento conciliado (id=%).', OLD.id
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

CREATE OR REPLACE FUNCTION fn_block_audit_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND pg_trigger_depth() > 1
     AND (
       (OLD.ruc_account_id IS NOT NULL AND NEW.ruc_account_id IS NULL)
       OR (OLD.actor_user_id IS NOT NULL AND NEW.actor_user_id IS NULL)
     )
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

-- ----------------------------------------------------------------------------
-- SEEDS BASE (PLANES SAAS + PARÁMETROS LABORALES ECUADOR 2024-2026)
-- ----------------------------------------------------------------------------

INSERT INTO planes (
  id, nombre, precio_mensual, precio_anual, max_rucs_base, cuota_tickets_mes, modulos_default_json, activo, updated_at
) VALUES
  (
    'FACTURACION',
    'Plan Facturación',
    9.00,
    89.00,
    1,
    5,
    '{"facturas":true,"notasCredito":true,"guiasRemision":true,"comercial":true,"reportes":true,"inventarios":false,"compras":false,"cruceSri":false,"retenciones":false,"declaracionIva":false,"ats":false,"contabilidad":false,"cartera":false,"nomina":false,"portalMultiempresa":false}'::jsonb,
    true,
    NOW()
  ),
  (
    'NEGOCIO',
    'Plan Tributario / Negocio',
    18.00,
    179.00,
    1,
    15,
    '{"facturas":true,"notasCredito":true,"guiasRemision":true,"comercial":true,"reportes":true,"inventarios":true,"compras":true,"cruceSri":true,"retenciones":true,"declaracionIva":true,"ats":true,"contabilidad":false,"cartera":true,"nomina":false,"portalMultiempresa":false}'::jsonb,
    true,
    NOW()
  ),
  (
    'CORPORATIVO',
    'Plan Corporativo NIIF',
    35.00,
    349.00,
    1,
    40,
    '{"facturas":true,"notasCredito":true,"guiasRemision":true,"comercial":true,"reportes":true,"inventarios":true,"compras":true,"cruceSri":true,"retenciones":true,"declaracionIva":true,"ats":true,"contabilidad":true,"cartera":true,"nomina":true,"portalMultiempresa":false}'::jsonb,
    true,
    NOW()
  ),
  (
    'CONTADOR',
    'Plan Contador / Multiempresa',
    29.00,
    290.00,
    5,
    60,
    '{"facturas":true,"notasCredito":true,"guiasRemision":true,"comercial":true,"reportes":true,"inventarios":true,"compras":true,"cruceSri":true,"retenciones":true,"declaracionIva":true,"ats":true,"contabilidad":true,"cartera":true,"nomina":true,"portalMultiempresa":true}'::jsonb,
    true,
    NOW()
  )
ON CONFLICT (id) DO UPDATE SET
  nombre = EXCLUDED.nombre,
  precio_mensual = EXCLUDED.precio_mensual,
  precio_anual = EXCLUDED.precio_anual,
  max_rucs_base = EXCLUDED.max_rucs_base,
  cuota_tickets_mes = EXCLUDED.cuota_tickets_mes,
  modulos_default_json = EXCLUDED.modulos_default_json,
  activo = EXCLUDED.activo,
  updated_at = NOW();

INSERT INTO parametros_laborales_ecuador (
  anio, sbu, pct_iess_personal, pct_iess_patronal, pct_fondo_reserva, pct_prov_xiii, pct_prov_vacaciones, vigente_desde, fuente_oficial
) VALUES
  (2024, 460.00, 9.450, 12.150, 8.333, 8.333, 4.167, '2024-01-01', 'Acuerdo MDT-2023-175 / IESS'),
  (2025, 470.00, 9.450, 12.150, 8.333, 8.333, 4.167, '2025-01-01', 'Acuerdo MDT-2024-300 / IESS'),
  (2026, 470.00, 9.450, 12.150, 8.333, 8.333, 4.167, '2026-01-01', 'Valor base editable en Configuración de Plataforma')
ON CONFLICT (anio) DO NOTHING;

INSERT INTO platform_config (key, value, updated_at)
VALUES (
  'ecuador_labor_params',
  '{"2024":{"sbu":460,"pctIessPersonal":9.45,"pctIessPatronal":12.15,"pctFondoReserva":8.333},"2025":{"sbu":470,"pctIessPersonal":9.45,"pctIessPatronal":12.15,"pctFondoReserva":8.333},"2026":{"sbu":470,"pctIessPersonal":9.45,"pctIessPatronal":12.15,"pctFondoReserva":8.333}}'::jsonb,
  NOW()
)
ON CONFLICT (key) DO NOTHING;

COMMIT;
