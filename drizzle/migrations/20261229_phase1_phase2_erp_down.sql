-- ============================================================================
-- MIGRACIÓN REVERSIBLE DOWN (ROLLBACK) — FASE 1 + FASE 2
-- Revierte en orden inverso de dependencias todas las tablas, triggers, índices
-- y columnas agregadas por 20261229_phase1_phase2_erp_up.sql y _fix_up.sql
-- ============================================================================

BEGIN;

-- Triggers y funciones
DROP TRIGGER IF EXISTS trg_audit_immutable ON audit_log;
DROP FUNCTION IF EXISTS fn_block_audit_mutation();

DROP TRIGGER IF EXISTS trg_conciliacion_cerrada_asiento_det ON asientos_detalle;
DROP FUNCTION IF EXISTS fn_chk_conciliacion_cerrada_asiento_det();

DROP TRIGGER IF EXISTS trg_conciliacion_cerrada_item ON conciliacion_items;
DROP FUNCTION IF EXISTS fn_chk_conciliacion_cerrada_item();

DROP TRIGGER IF EXISTS trg_conciliacion_cerrada_mov ON movimientos_bancarios;
DROP FUNCTION IF EXISTS fn_chk_conciliacion_cerrada_mov();

DROP TRIGGER IF EXISTS trg_periodo_abierto_asiento ON asientos_contables;
DROP FUNCTION IF EXISTS fn_chk_periodo_abierto_asiento();

DROP TRIGGER IF EXISTS trg_asiento_doble_partida_det ON asientos_detalle;
DROP TRIGGER IF EXISTS trg_asiento_doble_partida_hdr ON asientos_contables;
DROP FUNCTION IF EXISTS fn_chk_asiento_doble_partida();

-- Tablas Fase 2 (orden inverso de dependencias FK)
DROP TABLE IF EXISTS parametros_laborales_ecuador;
DELETE FROM platform_config WHERE key = 'ecuador_labor_params';

DROP TABLE IF EXISTS suscripciones_ruc;
DROP TABLE IF EXISTS planes;

DROP TABLE IF EXISTS conciliacion_items;
DROP TABLE IF EXISTS conciliaciones_bancarias;
DROP TABLE IF EXISTS movimientos_bancarios;
DROP TABLE IF EXISTS extractos_bancarios;
DROP TABLE IF EXISTS cuentas_bancarias;

DROP TABLE IF EXISTS roles_pago_detalle;
DROP TABLE IF EXISTS roles_pago;
DROP TABLE IF EXISTS rubros_nomina;
DROP TABLE IF EXISTS empleados;

DROP TABLE IF EXISTS pagos_aplicados;
DROP TABLE IF EXISTS cuentas_documentos;

DROP TABLE IF EXISTS reglas_contables;
DROP TABLE IF EXISTS import_batches;

DROP TABLE IF EXISTS asientos_detalle;
DROP TABLE IF EXISTS asientos_contables;
DROP TABLE IF EXISTS periodos_contables;
DROP TABLE IF EXISTS plan_cuentas;

-- Reversión Fase 1 (índices, constraints y columnas opcionales)
DROP INDEX IF EXISTS idx_platform_support_tenant_mes;

ALTER TABLE audit_log DROP CONSTRAINT IF EXISTS chk_audit_accion;
ALTER TABLE audit_log
  ADD CONSTRAINT chk_audit_accion CHECK (
    accion IN ('INSERT', 'UPDATE', 'DELETE', 'LOGIN', 'REVOKE', 'SIGN', 'ANULAR')
  );

DROP INDEX IF EXISTS idx_sri_jobs_dead_letter;
ALTER TABLE sri_jobs
  DROP COLUMN IF EXISTS resolved_by_user_id,
  DROP COLUMN IF EXISTS resolved_at,
  DROP COLUMN IF EXISTS dead_letter_reason,
  DROP COLUMN IF EXISTS dead_letter_at;

DROP INDEX IF EXISTS uq_ret_idempotency;

ALTER TABLE products
  DROP CONSTRAINT IF EXISTS chk_products_montos_no_neg,
  DROP CONSTRAINT IF EXISTS chk_products_iva_codigo,
  DROP CONSTRAINT IF EXISTS chk_products_tipo_item,
  DROP COLUMN IF EXISTS updated_at,
  DROP COLUMN IF EXISTS cuenta_gasto_codigo,
  DROP COLUMN IF EXISTS cuenta_inventario_codigo,
  DROP COLUMN IF EXISTS cuenta_costo_codigo,
  DROP COLUMN IF EXISTS cuenta_ingreso_codigo,
  DROP COLUMN IF EXISTS maneja_inventario,
  DROP COLUMN IF EXISTS costo_promedio,
  DROP COLUMN IF EXISTS precio_unitario,
  DROP COLUMN IF EXISTS iva_tarifa,
  DROP COLUMN IF EXISTS iva_codigo,
  DROP COLUMN IF EXISTS tipo_item,
  DROP COLUMN IF EXISTS descripcion;

ALTER TABLE clients
  DROP CONSTRAINT IF EXISTS chk_clients_dias_credito,
  DROP COLUMN IF EXISTS updated_at,
  DROP COLUMN IF EXISTS cuenta_cxp_codigo,
  DROP COLUMN IF EXISTS cuenta_cxc_codigo,
  DROP COLUMN IF EXISTS dias_credito,
  DROP COLUMN IF EXISTS es_proveedor,
  DROP COLUMN IF EXISTS es_cliente,
  DROP COLUMN IF EXISTS email,
  DROP COLUMN IF EXISTS razon_social,
  DROP COLUMN IF EXISTS tipo_identificacion;

DROP INDEX IF EXISTS uq_ruc_membership_single_owner;
DROP INDEX IF EXISTS idx_ruc_accounts_ruc;

COMMIT;
