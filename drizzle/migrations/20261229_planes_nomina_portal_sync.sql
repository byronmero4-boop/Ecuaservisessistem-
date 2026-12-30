-- ============================================================================
-- MIGRACIÓN IDEMPOTENTE UP — SINCRONIZACIÓN DE PLANES / MÓDULOS (NÓMINA + PORTAL)
-- Archivo: 20261229_planes_nomina_portal_sync.sql
-- Única fuente de verdad para `planes.modulos_default_json`:
--   - FACTURACION : nomina = false, cartera = false, portalMultiempresa = false
--   - NEGOCIO     : nomina = false, cartera = true,  portalMultiempresa = false
--   - CORPORATIVO : nomina = true,  cartera = true,  portalMultiempresa = false
--   - CONTADOR    : nomina = true,  cartera = true,  portalMultiempresa = true
-- ============================================================================

BEGIN;

INSERT INTO planes (id, nombre, precio_mensual, precio_anual, max_rucs_base, cuota_tickets_mes, modulos_default_json, activo, updated_at)
VALUES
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

-- Sincronizar suscripciones_ruc para empresas existentes que aún no tengan fila
INSERT INTO suscripciones_ruc (
  ruc_account_id,
  plan_id,
  estado,
  ciclo,
  max_rucs,
  cuota_tickets_mes,
  tarifa_mensual,
  updated_by,
  updated_at
)
SELECT
  ra.id,
  CASE
    WHEN ra.issuer_config->'planConfig'->>'planId' IN ('FACTURACION','NEGOCIO','CORPORATIVO','CONTADOR')
      THEN ra.issuer_config->'planConfig'->>'planId'
    WHEN (ra.issuer_config->>'contabilidadCompleta')::boolean IS TRUE
      THEN 'CORPORATIVO'
    ELSE 'NEGOCIO'
  END AS plan_id,
  CASE
    WHEN ra.issuer_config->'planConfig'->>'estadoPago' IN ('ACTIVO','PRUEBA','PENDIENTE_PAGO','SUSPENDIDO')
      THEN ra.issuer_config->'planConfig'->>'estadoPago'
    ELSE 'ACTIVO'
  END AS estado,
  CASE
    WHEN ra.issuer_config->'planConfig'->>'cicloFacturacion' IN ('MENSUAL','ANUAL')
      THEN ra.issuer_config->'planConfig'->>'cicloFacturacion'
    ELSE 'MENSUAL'
  END AS ciclo,
  CASE
    WHEN ra.issuer_config->'planConfig'->>'planId' = 'CONTADOR' THEN 5
    ELSE 1
  END AS max_rucs,
  COALESCE(p.cuota_tickets_mes, 15),
  COALESCE((ra.issuer_config->'planConfig'->>'tarifaMensual')::numeric(10,2), p.precio_mensual, 0.00),
  'sync_migration',
  NOW()
FROM ruc_accounts ra
LEFT JOIN planes p
  ON p.id = CASE
    WHEN ra.issuer_config->'planConfig'->>'planId' IN ('FACTURACION','NEGOCIO','CORPORATIVO','CONTADOR')
      THEN ra.issuer_config->'planConfig'->>'planId'
    WHEN (ra.issuer_config->>'contabilidadCompleta')::boolean IS TRUE
      THEN 'CORPORATIVO'
    ELSE 'NEGOCIO'
  END
ON CONFLICT (ruc_account_id) DO NOTHING;

COMMIT;
