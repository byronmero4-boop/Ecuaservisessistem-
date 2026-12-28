-- ============================================================================
-- Migración NO destructiva para producción (cloud_sql_production_database)
-- Crea únicamente las tablas y columnas faltantes respecto a src/db/schema.ts.
-- No elimina columnas ni modifica tipos de datos existentes.
-- Ejecutar en Google Cloud Console -> Cloud SQL Studio sobre:
--   cloud_sql_production_database
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.platform_config (
  key text PRIMARY KEY NOT NULL,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.platform_support_tickets (
  id serial PRIMARY KEY,
  ruc_account_id integer REFERENCES public.ruc_accounts(id) ON DELETE SET NULL,
  ruc varchar(13) NOT NULL DEFAULT '',
  razon_social text NOT NULL DEFAULT '',
  contacto_email text NOT NULL DEFAULT '',
  categoria varchar(32) NOT NULL DEFAULT 'CONSULTA',
  prioridad varchar(16) NOT NULL DEFAULT 'MEDIA',
  asunto text NOT NULL,
  descripcion text NOT NULL,
  estado varchar(20) NOT NULL DEFAULT 'ABIERTO',
  respuesta_soporte text NOT NULL DEFAULT '',
  created_by_user_id integer REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_platform_support_estado
  ON public.platform_support_tickets (estado, created_at);

CREATE TABLE IF NOT EXISTS public.bodegas (
  id serial PRIMARY KEY,
  ruc_account_id integer NOT NULL REFERENCES public.ruc_accounts(id) ON DELETE CASCADE,
  codigo varchar(20) NOT NULL,
  nombre text NOT NULL,
  estab char(3),
  direccion text,
  es_principal boolean NOT NULL DEFAULT false,
  activa boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_bodegas_id_tenant UNIQUE (id, ruc_account_id),
  CONSTRAINT uq_bodegas_account_codigo UNIQUE (ruc_account_id, codigo),
  CONSTRAINT chk_bodegas_estab CHECK (estab IS NULL OR estab ~ '^[0-9]{3}$')
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_bodegas_principal
  ON public.bodegas (ruc_account_id)
  WHERE es_principal = true AND activa = true;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS ruc varchar(13);

ALTER TABLE public.p12_vault
  ADD COLUMN IF NOT EXISTS subject_name text,
  ADD COLUMN IF NOT EXISTS issuer_name text,
  ADD COLUMN IF NOT EXISTS ruc_detected varchar(13),
  ADD COLUMN IF NOT EXISTS valid_from timestamptz,
  ADD COLUMN IF NOT EXISTS uploaded_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.inventario_movimientos
  ADD COLUMN IF NOT EXISTS bodega_id integer,
  ADD COLUMN IF NOT EXISTS bodega_destino_id integer;
