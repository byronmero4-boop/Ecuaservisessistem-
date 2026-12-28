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
	CONSTRAINT "chk_audit_accion" CHECK ("audit_log"."accion" IN ('INSERT', 'UPDATE', 'DELETE', 'LOGIN', 'REVOKE', 'SIGN', 'ANULAR'))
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
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_clients_id_tenant" UNIQUE("id","ruc_account_id")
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
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_products_id_tenant" UNIQUE("id","ruc_account_id")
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
ALTER TABLE "guia_remision_detalles" ADD CONSTRAINT "guia_remision_detalles_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "guia_remision_detalles" ADD CONSTRAINT "fk_guia_det_guia_tenant" FOREIGN KEY ("guia_id","ruc_account_id") REFERENCES "public"."guias_remision"("id","ruc_account_id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "guias_remision" ADD CONSTRAINT "guias_remision_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "guias_remision" ADD CONSTRAINT "fk_guias_comprobante_tenant" FOREIGN KEY ("comprobante_id","ruc_account_id") REFERENCES "public"."comprobantes"("id","ruc_account_id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "inventario_movimientos" ADD CONSTRAINT "inventario_movimientos_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "inventario_movimientos" ADD CONSTRAINT "fk_inv_product_tenant" FOREIGN KEY ("product_id","ruc_account_id") REFERENCES "public"."products"("id","ruc_account_id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "inventario_movimientos" ADD CONSTRAINT "fk_inv_bodega_tenant" FOREIGN KEY ("bodega_id","ruc_account_id") REFERENCES "public"."bodegas"("id","ruc_account_id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "inventario_movimientos" ADD CONSTRAINT "fk_inv_bodega_dest_tenant" FOREIGN KEY ("bodega_destino_id","ruc_account_id") REFERENCES "public"."bodegas"("id","ruc_account_id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "iva_period_adjustments" ADD CONSTRAINT "iva_period_adjustments_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "iva_period_adjustments" ADD CONSTRAINT "iva_period_adjustments_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "p12_vault" ADD CONSTRAINT "p12_vault_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "platform_support_tickets" ADD CONSTRAINT "platform_support_tickets_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "platform_support_tickets" ADD CONSTRAINT "platform_support_tickets_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "products" ADD CONSTRAINT "products_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "recibidos" ADD CONSTRAINT "recibidos_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "ruc_accounts" ADD CONSTRAINT "ruc_accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "ruc_memberships" ADD CONSTRAINT "ruc_memberships_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "ruc_memberships" ADD CONSTRAINT "ruc_memberships_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "ruc_memberships" ADD CONSTRAINT "ruc_memberships_invited_by_user_id_users_id_fk" FOREIGN KEY ("invited_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "sri_jobs" ADD CONSTRAINT "sri_jobs_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "sri_secuenciales" ADD CONSTRAINT "sri_secuenciales_ruc_account_id_ruc_accounts_id_fk" FOREIGN KEY ("ruc_account_id") REFERENCES "public"."ruc_accounts"("id") ON DELETE cascade ON UPDATE no action;
CREATE INDEX "idx_audit_tenant_time" ON "audit_log" USING btree ("ruc_account_id","created_at");
CREATE UNIQUE INDEX "uq_bodegas_account_codigo" ON "bodegas" USING btree ("ruc_account_id","codigo");
CREATE UNIQUE INDEX "uq_bodegas_principal" ON "bodegas" USING btree ("ruc_account_id") WHERE "bodegas"."es_principal" = true AND "bodegas"."activa" = true;
CREATE UNIQUE INDEX "clients_account_ext_idx" ON "clients" USING btree ("ruc_account_id","external_id");
CREATE INDEX "clients_account_ident_idx" ON "clients" USING btree ("ruc_account_id","identificacion");
CREATE UNIQUE INDEX "comercial_docs_account_ext_idx" ON "comercial_docs" USING btree ("ruc_account_id","external_id");
CREATE INDEX "idx_comercial_comprobante_idx" ON "comercial_docs" USING btree ("ruc_account_id","comprobante_id");
CREATE INDEX "idx_ret_periodo" ON "comprobante_retenciones" USING btree ("ruc_account_id","direccion","periodo_fiscal","codigo_impuesto");
CREATE UNIQUE INDEX "comprobantes_account_ext_idx" ON "comprobantes" USING btree ("ruc_account_id","external_id");
CREATE UNIQUE INDEX "uq_comp_amb_clave" ON "comprobantes" USING btree ("ruc_account_id","ambiente","clave_acceso") WHERE "comprobantes"."clave_acceso" IS NOT NULL AND "comprobantes"."clave_acceso" <> '';
CREATE UNIQUE INDEX "uq_comp_serie_amb" ON "comprobantes" USING btree ("ruc_account_id","ambiente","tipo_documento","estab","pto_emi","secuencial") WHERE "comprobantes"."estab" IS NOT NULL AND "comprobantes"."pto_emi" IS NOT NULL AND "comprobantes"."secuencial" IS NOT NULL;
CREATE INDEX "idx_comp_periodo_f104" ON "comprobantes" USING btree ("ruc_account_id","ambiente","fecha_emision_dt","tipo_documento","estado_sri");
CREATE INDEX "idx_guia_det_guia" ON "guia_remision_detalles" USING btree ("ruc_account_id","guia_id");
CREATE UNIQUE INDEX "uq_guias_serie_amb" ON "guias_remision" USING btree ("ruc_account_id","ambiente","estab","pto_emi","secuencial");
CREATE UNIQUE INDEX "inv_mov_account_ext_idx" ON "inventario_movimientos" USING btree ("ruc_account_id","external_id");
CREATE INDEX "idx_inv_kardex_lookup" ON "inventario_movimientos" USING btree ("ruc_account_id","product_id","bodega_id","fecha_mov");
CREATE UNIQUE INDEX "iva_period_adj_account_period_idx" ON "iva_period_adjustments" USING btree ("ruc_account_id","periodo_clave");
CREATE INDEX "idx_platform_support_estado" ON "platform_support_tickets" USING btree ("estado","created_at");
CREATE UNIQUE INDEX "products_account_ext_idx" ON "products" USING btree ("ruc_account_id","external_id");
CREATE INDEX "products_account_cod_idx" ON "products" USING btree ("ruc_account_id","codigo_principal");
CREATE UNIQUE INDEX "recibidos_account_ext_idx" ON "recibidos" USING btree ("ruc_account_id","external_id");
CREATE UNIQUE INDEX "uq_rec_clave" ON "recibidos" USING btree ("ruc_account_id","clave_acceso") WHERE "recibidos"."clave_acceso" IS NOT NULL AND "recibidos"."clave_acceso" <> '';
CREATE INDEX "idx_rec_periodo_ats" ON "recibidos" USING btree ("ruc_account_id","fecha_emision_dt","tipo","ruc_emisor");
CREATE UNIQUE INDEX "ruc_accounts_user_ruc_idx" ON "ruc_accounts" USING btree ("user_id","ruc");
CREATE UNIQUE INDEX "ruc_memberships_user_account_idx" ON "ruc_memberships" USING btree ("user_id","ruc_account_id");
CREATE INDEX "ruc_memberships_account_idx" ON "ruc_memberships" USING btree ("ruc_account_id","role");
CREATE INDEX "sessions_account_active_idx" ON "sessions" USING btree ("ruc_account_id","revoked_at","expires_at");
CREATE INDEX "sessions_family_idx" ON "sessions" USING btree ("token_family_id");
CREATE UNIQUE INDEX "uq_sri_jobs_idem" ON "sri_jobs" USING btree ("ruc_account_id","idempotency_key");
CREATE UNIQUE INDEX "uq_sri_jobs_active" ON "sri_jobs" USING btree ("ruc_account_id","entidad_tipo","entidad_id","accion") WHERE "sri_jobs"."estado" IN ('PENDING', 'PROCESSING', 'RETRYING');
CREATE INDEX "idx_sri_jobs_poll" ON "sri_jobs" USING btree ("estado","next_retry_at") WHERE "sri_jobs"."estado" IN ('PENDING', 'RETRYING');
CREATE UNIQUE INDEX "uq_sri_secuenciales_series" ON "sri_secuenciales" USING btree ("ruc_account_id","estab","pto_emi","tipo_documento","ambiente");
CREATE UNIQUE INDEX "users_email_lower_uq" ON "users" USING btree (lower("email"));
