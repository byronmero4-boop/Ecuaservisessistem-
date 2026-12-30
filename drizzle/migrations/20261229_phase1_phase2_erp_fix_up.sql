-- ============================================================================
-- PARCHE / MIGRACIÓN CORRECTIVA UP — REMEDIACIÓN DE AUDITORÍA ERP
-- Archivo: 20261229_phase1_phase2_erp_fix_up.sql
-- Transaccional e idempotente. Seguro de aplicar sobre desarrollo y producción
-- sin borrar datos existentes.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. PARTIDA DOBLE: chk_asiento_balanceado + fn_chk_asiento_doble_partida
--    Coherente con ciclo de vida BORRADOR -> CONTABILIZADO / REVERSO / ANULADO
--    y evita choques con CONSTRAINT TRIGGER DEFERRABLE INITIALLY DEFERRED.
-- ----------------------------------------------------------------------------
ALTER TABLE asientos_contables DROP CONSTRAINT IF EXISTS chk_asiento_balanceado;
ALTER TABLE asientos_contables
  ADD CONSTRAINT chk_asiento_balanceado CHECK (
    estado IN ('BORRADOR', 'ANULADO')
    OR (total_debe > 0 AND total_debe = total_haber)
  );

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

-- ----------------------------------------------------------------------------
-- 2. CONCILIACIÓN BANCARIA: cerrar huecos en UPDATE (OLD y NEW) + fecha_corte
--    (comparación pura DATE sin desfase de zona horaria) + error claro en DELETE
-- ----------------------------------------------------------------------------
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

    -- Verificar vínculo directo en conciliacion_items (mensaje claro y trazable)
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

    -- Verificar período/fecha_corte cerrado para OLD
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

-- ----------------------------------------------------------------------------
-- 3. AUDIT_LOG: reafirmar fn_block_audit_mutation permitiendo SOLO ON DELETE SET NULL interno
-- ----------------------------------------------------------------------------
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
-- 4. PARÁMETROS LABORALES ECUADOR POR AÑO (SBU / IESS / PROVISIONES)
--    Sin hardcodeo en lógica de negocio; roles_pago guarda el snapshot usado.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS parametros_laborales_ecuador (
  anio integer PRIMARY KEY CHECK (anio >= 2020 AND anio <= 2100),
  sbu numeric(10,2) NOT NULL CHECK (sbu > 0),
  pct_iess_personal numeric(6,3) NOT NULL CHECK (pct_iess_personal >= 0 AND pct_iess_personal <= 100),
  pct_iess_patronal numeric(6,3) NOT NULL CHECK (pct_iess_patronal >= 0 AND pct_iess_patronal <= 100),
  pct_fondo_reserva numeric(6,3) NOT NULL CHECK (pct_fondo_reserva >= 0 AND pct_fondo_reserva <= 100),
  pct_prov_xiii numeric(6,3) NOT NULL CHECK (pct_prov_xiii >= 0 AND pct_prov_xiii <= 100),
  pct_prov_vacaciones numeric(6,3) NOT NULL CHECK (pct_prov_vacaciones >= 0 AND pct_prov_vacaciones <= 100),
  vigente_desde date NOT NULL,
  fuente_oficial text NOT NULL DEFAULT 'Ministerio del Trabajo / IESS Ecuador',
  updated_at timestamptz NOT NULL DEFAULT NOW()
);

INSERT INTO parametros_laborales_ecuador (
  anio, sbu, pct_iess_personal, pct_iess_patronal, pct_fondo_reserva, pct_prov_xiii, pct_prov_vacaciones, vigente_desde, fuente_oficial
) VALUES
  (2024, 460.00, 9.450, 12.150, 8.333, 8.333, 4.167, '2024-01-01', 'Acuerdo MDT-2023-175 / IESS'),
  (2025, 470.00, 9.450, 12.150, 8.333, 8.333, 4.167, '2025-01-01', 'Acuerdo MDT-2024-300 / IESS'),
  (2026, 470.00, 9.450, 12.150, 8.333, 8.333, 4.167, '2026-01-01', 'Valor base editable en Configuración de Plataforma')
ON CONFLICT (anio) DO NOTHING;

-- Sincronizar copia de consulta rápida en platform_config (si no existe)
INSERT INTO platform_config (key, value, updated_at)
VALUES (
  'ecuador_labor_params',
  '{"2024":{"sbu":460,"pctIessPersonal":9.45,"pctIessPatronal":12.15,"pctFondoReserva":8.333},"2025":{"sbu":470,"pctIessPersonal":9.45,"pctIessPatronal":12.15,"pctFondoReserva":8.333},"2026":{"sbu":470,"pctIessPersonal":9.45,"pctIessPatronal":12.15,"pctFondoReserva":8.333}}'::jsonb,
  NOW()
)
ON CONFLICT (key) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 5. APERTURA IDEMPOTENTE DE PERÍODOS CONTABLES (MES ACTUAL Y SIGUIENTE)
--    Para empresas existentes que aún no tienen períodos abiertos.
-- ----------------------------------------------------------------------------
INSERT INTO periodos_contables (ruc_account_id, periodo_clave, tipo, fecha_inicio, fecha_fin, estado)
SELECT
  ra.id,
  to_char(m.dt, 'YYYY-MM'),
  'MENSUAL',
  date_trunc('month', m.dt)::date,
  (date_trunc('month', m.dt) + interval '1 month - 1 day')::date,
  'ABIERTO'
FROM ruc_accounts ra
CROSS JOIN (
  VALUES
    (date_trunc('month', (NOW() AT TIME ZONE 'America/Guayaquil'))::date),
    ((date_trunc('month', (NOW() AT TIME ZONE 'America/Guayaquil')) + interval '1 month')::date)
) AS m(dt)
ON CONFLICT (ruc_account_id, periodo_clave) DO NOTHING;

COMMIT;
