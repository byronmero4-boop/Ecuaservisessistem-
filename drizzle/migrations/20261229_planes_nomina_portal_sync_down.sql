-- ============================================================================
-- ROLLBACK — 20261229_planes_nomina_portal_sync_down.sql
-- Restaura las banderas previas de modulos_default_json (sin borrar planes ni
-- suscripciones activas de clientes).
-- ============================================================================

BEGIN;

UPDATE planes
SET modulos_default_json = modulos_default_json - 'nomina' - 'cartera' - 'portalMultiempresa',
    updated_at = NOW()
WHERE id IN ('FACTURACION', 'NEGOCIO');

UPDATE planes
SET modulos_default_json = (modulos_default_json - 'portalMultiempresa'),
    updated_at = NOW()
WHERE id = 'CORPORATIVO';

COMMIT;
