import { pool } from './index.ts';

export interface DbSchemaCapabilities {
  hasLegacyRucPasswordCols: boolean;
  hasLegacyRucCertCol: boolean;
  hasP12MetadataCols: boolean;
  hasBodegasTable: boolean;
  hasInvBodegaCols: boolean;
  hasUsersRucCol: boolean;
  hasClientErpCols: boolean;
  hasProductErpCols: boolean;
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
    hasClientErpCols: false,
    hasProductErpCols: false,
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
            OR (table_name = 'clients' AND column_name IN ('tipo_identificacion', 'razon_social', 'email', 'es_cliente', 'es_proveedor', 'dias_credito', 'updated_at'))
            OR (table_name = 'products' AND column_name IN ('descripcion', 'tipo_item', 'iva_codigo', 'iva_tarifa', 'precio_unitario', 'costo_promedio', 'maneja_inventario', 'updated_at'))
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
      hasClientErpCols:
        has('clients', 'tipo_identificacion') &&
        has('clients', 'razon_social') &&
        has('clients', 'email') &&
        has('clients', 'es_cliente') &&
        has('clients', 'es_proveedor') &&
        has('clients', 'dias_credito') &&
        has('clients', 'updated_at'),
      hasProductErpCols:
        has('products', 'descripcion') &&
        has('products', 'tipo_item') &&
        has('products', 'iva_codigo') &&
        has('products', 'iva_tarifa') &&
        has('products', 'precio_unitario') &&
        has('products', 'costo_promedio') &&
        has('products', 'maneja_inventario') &&
        has('products', 'updated_at'),
    };
    return cachedCaps;
  } catch {
    return fallback;
  }
}

export function resetSchemaCapabilitiesCache(): void {
  cachedCaps = null;
}
