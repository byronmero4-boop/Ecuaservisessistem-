-- ============================================================================
-- Migración incremental segura (PostgreSQL 15+ / Cloud SQL)
-- Fases: 1) Expand (sin DROP COLUMN) -> 2) Backfill & Verify -> 3) Enforce -> 4) Contract
-- ============================================================================

-- FASE 1: EXPAND (no destructivo)
ALTER TABLE p12_vault
  ADD COLUMN IF NOT EXISTS subject_name text,
  ADD COLUMN IF NOT EXISTS issuer_name  text,
  ADD COLUMN IF NOT EXISTS ruc_detected varchar(13),
  ADD COLUMN IF NOT EXISTS valid_from   timestamptz,
  ADD COLUMN IF NOT EXISTS uploaded_at  timestamptz NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS bodegas (
  id              serial PRIMARY KEY,
  ruc_account_id  integer NOT NULL REFERENCES ruc_accounts(id) ON DELETE CASCADE,
  codigo          varchar(20) NOT NULL,
  nombre          text NOT NULL,
  estab           char(3),
  direccion       text,
  es_principal    boolean NOT NULL DEFAULT false,
  activa          boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_bodegas_id_tenant UNIQUE (id, ruc_account_id),
  CONSTRAINT uq_bodegas_account_codigo UNIQUE (ruc_account_id, codigo),
  CONSTRAINT chk_bodegas_estab CHECK (estab IS NULL OR estab ~ '^[0-9]{3}$')
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_bodegas_principal
  ON bodegas (ruc_account_id)
  WHERE es_principal = true AND activa = true;

ALTER TABLE inventario_movimientos
  ADD COLUMN IF NOT EXISTS bodega_id         integer,
  ADD COLUMN IF NOT EXISTS bodega_destino_id integer;

-- FASE 2: BACKFILL (ejecutar antes de cualquier DROP COLUMN)
UPDATE users u
SET
  password_hash = ra.password_hash,
  password_salt = ra.password_salt
FROM ruc_accounts ra
WHERE ra.user_id = u.id
  AND (u.password_hash = '' OR u.password_salt = '')
  AND ra.password_hash <> ''
  AND ra.password_salt <> '';

UPDATE p12_vault v
SET
  subject_name = COALESCE(v.subject_name, ra.certificate->>'subjectName'),
  issuer_name  = COALESCE(v.issuer_name,  ra.certificate->>'issuerName'),
  ruc_detected = COALESCE(v.ruc_detected, NULLIF(regexp_replace(COALESCE(ra.certificate->>'rucDetected',''), '\D', '', 'g'), '')),
  valid_from   = COALESCE(v.valid_from,   NULLIF(ra.certificate->>'validFrom', '')::timestamptz),
  uploaded_at  = COALESCE(NULLIF(ra.certificate->>'uploadedAt', '')::timestamptz, v.uploaded_at)
FROM ruc_accounts ra
WHERE ra.id = v.ruc_account_id
  AND ra.certificate IS NOT NULL;

INSERT INTO bodegas (ruc_account_id, codigo, nombre, estab, es_principal, activa)
SELECT ra.id, '001', 'BODEGA PRINCIPAL', '001', true, true
FROM ruc_accounts ra
ON CONFLICT (ruc_account_id, codigo) DO NOTHING;

UPDATE inventario_movimientos im
SET bodega_id = b.id
FROM bodegas b
WHERE b.ruc_account_id = im.ruc_account_id
  AND b.es_principal = true
  AND im.bodega_id IS NULL;

-- FASE 3: VERIFY (todas deben devolver 0 filas antes de Fase 4)
-- SELECT count(*) FROM comprobante_retenciones r LEFT JOIN comprobantes c ON c.id = r.comprobante_id WHERE r.comprobante_id IS NOT NULL AND (c.id IS NULL OR c.ruc_account_id <> r.ruc_account_id);
-- SELECT count(*) FROM comprobante_retenciones r LEFT JOIN recibidos rec ON rec.id = r.recibido_id WHERE r.recibido_id IS NOT NULL AND (rec.id IS NULL OR rec.ruc_account_id <> r.ruc_account_id);
-- SELECT count(*) FROM guia_remision_detalles d LEFT JOIN guias_remision g ON g.id = d.guia_id WHERE g.id IS NULL OR g.ruc_account_id <> d.ruc_account_id;
-- SELECT count(*) FROM ruc_accounts ra JOIN users u ON u.id = ra.user_id WHERE ra.password_hash <> '' AND u.password_hash = '';
-- SELECT count(*) FROM sessions WHERE user_id IS NULL;

-- FASE 4: CONTRACT (solo tras desplegar backend sin referencias legacy y verificar backup)
-- ALTER TABLE ruc_accounts DROP COLUMN IF EXISTS password_hash, DROP COLUMN IF EXISTS password_salt, DROP COLUMN IF EXISTS certificate;

-- FASE 5 (OPCIONAL DBA): Escalamiento de PKs/FKs existentes a bigint y vista pública de metadatos
-- Nota: drizzle-kit@0.31.11 intenta emitir `SET DATA TYPE bigserial` (no válido en PostgreSQL),
-- por lo que los PKs existentes permanecen en `serial` dentro de `src/db/schema.ts`.
-- Si una instalación de producción proyecta > 2.1 mil millones de filas por tabla, ejecutar
-- manualmente en ventana de mantenimiento (tras validar FKs dependientes):
--
-- ALTER SEQUENCE sessions_id_seq AS bigint;
-- ALTER TABLE sessions ALTER COLUMN id TYPE bigint;
-- ALTER SEQUENCE comprobantes_id_seq AS bigint;
-- ALTER TABLE comprobantes ALTER COLUMN id TYPE bigint;
-- ALTER TABLE comercial_docs ALTER COLUMN comprobante_id TYPE bigint;
-- ALTER TABLE comprobante_retenciones ALTER COLUMN comprobante_id TYPE bigint;
-- ALTER TABLE guias_remision ALTER COLUMN comprobante_id TYPE bigint;
-- ALTER SEQUENCE recibidos_id_seq AS bigint;
-- ALTER TABLE recibidos ALTER COLUMN id TYPE bigint;
-- ALTER TABLE comprobante_retenciones ALTER COLUMN recibido_id TYPE bigint;
-- ALTER SEQUENCE comprobante_retenciones_id_seq AS bigint;
-- ALTER TABLE comprobante_retenciones ALTER COLUMN id TYPE bigint;
-- ALTER SEQUENCE guias_remision_id_seq AS bigint;
-- ALTER TABLE guias_remision ALTER COLUMN id TYPE bigint;
-- ALTER TABLE guia_remision_detalles ALTER COLUMN guia_id TYPE bigint;
-- ALTER SEQUENCE guia_remision_detalles_id_seq AS bigint;
-- ALTER TABLE guia_remision_detalles ALTER COLUMN id TYPE bigint;
-- ALTER SEQUENCE comercial_docs_id_seq AS bigint;
-- ALTER TABLE comercial_docs ALTER COLUMN id TYPE bigint;
-- ALTER SEQUENCE inventario_movimientos_id_seq AS bigint;
-- ALTER TABLE inventario_movimientos ALTER COLUMN id TYPE bigint;
--
-- Vista de solo metadatos no sensibles para p12_vault (consultar `drizzle/security_rls_reference.sql`):
-- CREATE OR REPLACE VIEW v_p12_metadata AS
-- SELECT id, ruc_account_id, file_name, subject_name, issuer_name, ruc_detected,
--        valid_from, cert_serial, cert_not_after, uploaded_at, rotated_at, updated_at,
--        kms_key_version, (p12_ciphertext <> '' AND password_ciphertext <> '') AS has_stored_credential
-- FROM p12_vault;

