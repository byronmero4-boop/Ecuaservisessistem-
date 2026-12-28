import { pool } from './index.ts';

export interface DbSchemaCapabilities {
  hasLegacyRucPasswordCols: boolean;
  hasLegacyRucCertCol: boolean;
  hasP12MetadataCols: boolean;
  hasBodegasTable: boolean;
  hasInvBodegaCols: boolean;
  hasUsersRucCol: boolean;
}

let cachedCaps: DbSchemaCapabilities | null = null;

/**
 * Detects which optional/migrated columns exist in the active PostgreSQL database
 * so the application stays operational on both hardened and pre-migration databases.
 */
export async function getSchemaCapabilities(forceRefresh = false): Promise<DbSchemaCapabilities> {
  if (cachedCaps && !forceRefresh) return cachedCaps;

  const fallback: DbSchemaCapabilities = {
    hasLegacyRucPasswordCols: false,
    hasLegacyRucCertCol: false,
    hasP12MetadataCols: true,
    hasBodegasTable: true,
    hasInvBodegaCols: true,
    hasUsersRucCol: false,
  };

  try {
    const [colRes, tblRes] = await Promise.all([
      pool.query<{ table_name: string; column_name: string }>(`
        SELECT table_name, column_name
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND (
            (table_name = 'ruc_accounts' AND column_name IN ('password_hash', 'password_salt', 'certificate'))
            OR (table_name = 'p12_vault' AND column_name IN ('subject_name', 'issuer_name', 'ruc_detected', 'valid_from', 'uploaded_at'))
            OR (table_name = 'inventario_movimientos' AND column_name IN ('bodega_id', 'bodega_destino_id'))
            OR (table_name = 'users' AND column_name = 'ruc')
          )
      `),
      pool.query<{ exists: boolean }>(`
        SELECT to_regclass('public.bodegas') IS NOT NULL AS exists
      `),
    ]);

    const has = (table: string, col: string) =>
      colRes.rows.some((r) => r.table_name === table && r.column_name === col);

    cachedCaps = {
      hasLegacyRucPasswordCols:
        has('ruc_accounts', 'password_hash') && has('ruc_accounts', 'password_salt'),
      hasLegacyRucCertCol: has('ruc_accounts', 'certificate'),
      hasP12MetadataCols:
        has('p12_vault', 'subject_name') &&
        has('p12_vault', 'issuer_name') &&
        has('p12_vault', 'ruc_detected') &&
        has('p12_vault', 'valid_from') &&
        has('p12_vault', 'uploaded_at'),
      hasBodegasTable: Boolean(tblRes.rows[0]?.exists),
      hasInvBodegaCols:
        has('inventario_movimientos', 'bodega_id') &&
        has('inventario_movimientos', 'bodega_destino_id'),
      hasUsersRucCol: has('users', 'ruc'),
    };
    return cachedCaps;
  } catch {
    return fallback;
  }
}

export function resetSchemaCapabilitiesCache(): void {
  cachedCaps = null;
}
