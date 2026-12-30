-- ============================================================================
-- ROLLBACK DEL PARCHE CORRECTIVO — 20261229_phase1_phase2_erp_fix_down.sql
-- ============================================================================

BEGIN;

DROP TABLE IF EXISTS parametros_laborales_ecuador;
DELETE FROM platform_config WHERE key = 'ecuador_labor_params';

ALTER TABLE asientos_contables DROP CONSTRAINT IF EXISTS chk_asiento_balanceado;
ALTER TABLE asientos_contables
  ADD CONSTRAINT chk_asiento_balanceado CHECK (
    estado <> 'CONTABILIZADO' OR (total_debe > 0 AND total_debe = total_haber)
  );

COMMIT;
