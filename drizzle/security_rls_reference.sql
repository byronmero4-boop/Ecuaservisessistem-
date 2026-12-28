-- ============================================================================
-- Referencia DBA de producción: Separación de privilegios, vista segura .p12
-- y Row-Level Security (RLS) para PostgreSQL 15+ / Cloud SQL.
-- Ejecutar con usuario DBA (no ejecutar con el usuario de la API general).
-- ============================================================================

-- 1. Roles dedicados (mínimo privilegio)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_rw') THEN
    CREATE ROLE app_rw NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'signer_svc') THEN
    CREATE ROLE signer_svc NOLOGIN;
  END IF;
END $$;

-- 2. Vista pública sin ciphertext para que la API general solo lea metadatos .p12
CREATE OR REPLACE VIEW v_p12_metadata AS
SELECT
  id,
  ruc_account_id,
  file_name,
  subject_name,
  issuer_name,
  ruc_detected,
  cert_serial,
  valid_from,
  cert_not_after,
  uploaded_at,
  kms_key_version,
  rotated_at,
  updated_at,
  (p12_ciphertext <> '' AND password_ciphertext <> '') AS has_stored_credential
FROM p12_vault;

REVOKE ALL ON TABLE p12_vault FROM PUBLIC, app_rw;
GRANT SELECT ON v_p12_metadata TO app_rw;
GRANT SELECT, INSERT, UPDATE, DELETE ON p12_vault TO signer_svc;

-- 3. Auditoría inmutable (append-only)
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE audit_log FROM PUBLIC, app_rw;
GRANT INSERT, SELECT ON audit_log TO app_rw;

-- 4. Políticas RLS por tenant (el backend debe fijar SET LOCAL en cada transacción)
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'clients',
    'products',
    'bodegas',
    'comprobantes',
    'recibidos',
    'comercial_docs',
    'inventario_movimientos',
    'comprobante_retenciones',
    'guias_remision',
    'guia_remision_detalles',
    'iva_period_adjustments',
    'sri_secuenciales',
    'sri_jobs',
    'audit_log'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I;', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I
         USING (ruc_account_id = NULLIF(current_setting(''app.current_ruc_account_id'', true), '''')::INTEGER)
         WITH CHECK (ruc_account_id = NULLIF(current_setting(''app.current_ruc_account_id'', true), '''')::INTEGER);',
      tbl
    );
  END LOOP;
END $$;

ALTER TABLE ruc_memberships ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS membership_isolation ON ruc_memberships;
CREATE POLICY membership_isolation ON ruc_memberships
  USING (user_id = NULLIF(current_setting(''app.current_user_id'', true), '''')::INTEGER)
  WITH CHECK (ruc_account_id = NULLIF(current_setting(''app.current_ruc_account_id'', true), '''')::INTEGER);
