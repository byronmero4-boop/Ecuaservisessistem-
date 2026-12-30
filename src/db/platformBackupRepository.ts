import type { PoolClient } from 'pg';
import { pool } from './index.ts';

export const BACKUP_FORMAT = 'ecuaservises-platform-backup';
export const BACKUP_VERSION = 1;

/**
 * Strict topological order respecting foreign keys across the ERP schema.
 * Sensitive ephemeral tables (`sessions`, `p12_vault`) are intentionally excluded.
 */
export const BACKUP_TABLE_ORDER = [
  'planes',
  'parametros_laborales_ecuador',
  'users',
  'ruc_accounts',
  'ruc_memberships',
  'suscripciones_ruc',
  'sri_secuenciales',
  'clients',
  'products',
  'bodegas',
  'comprobantes',
  'recibidos',
  'comercial_docs',
  'comprobante_retenciones',
  'guias_remision',
  'guia_remision_detalles',
  'inventario_movimientos',
  'iva_period_adjustments',
  'import_batches',
  'periodos_contables',
  'plan_cuentas',
  'reglas_contables',
  'asientos_contables',
  'asientos_detalle',
  'cuentas_documentos',
  'pagos_aplicados',
  'empleados',
  'rubros_nomina',
  'roles_pago',
  'roles_pago_detalle',
  'cuentas_bancarias',
  'extractos_bancarios',
  'movimientos_bancarios',
  'conciliaciones_bancarias',
  'conciliacion_items',
  'sri_jobs',
  'platform_support_tickets',
  'platform_config',
  'audit_log',
] as const;

export type BackupTableName = (typeof BACKUP_TABLE_ORDER)[number];

const ALLOWED_TABLES_SET = new Set<string>(BACKUP_TABLE_ORDER);

// Admin login hash/salt must never leave the source server or overwrite target server admin credentials.
const EXCLUDED_PLATFORM_CONFIG_KEYS = new Set<string>(['platform_admin_credentials']);

export interface PlatformBackupPayload {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  exportedAt: string;
  exportedBy: string;
  counts: Record<string, number>;
  skippedTables: string[];
  excludedNotes: string[];
  tables: Record<string, Array<Record<string, unknown>>>;
}

export interface PlatformBackupImportResult {
  ok: true;
  importedAt: string;
  counts: Record<string, number>;
  skippedTables: string[];
  warnings: string[];
}

interface ColumnMeta {
  name: string;
  dataType: string;
  udtName: string;
}

function quoteIdent(ident: string): string {
  if (!/^[a-z_][a-z0-9_]*$/i.test(ident)) {
    throw new Error(`Identificador SQL inválido: ${ident}`);
  }
  return `"${ident}"`;
}

async function getPublicTableSet(client: PoolClient): Promise<Set<string>> {
  const res = await client.query<{ table_name: string }>(
    `SELECT table_name
       FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_type = 'BASE TABLE'`
  );
  return new Set(res.rows.map((r) => r.table_name));
}

async function getTableColumns(
  client: PoolClient,
  tableName: string
): Promise<Map<string, ColumnMeta>> {
  const res = await client.query<{
    column_name: string;
    data_type: string;
    udt_name: string;
  }>(
    `SELECT column_name, data_type, udt_name
       FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = $1
      ORDER BY ordinal_position`,
    [tableName]
  );
  const map = new Map<string, ColumnMeta>();
  for (const row of res.rows) {
    map.set(row.column_name, {
      name: row.column_name,
      dataType: row.data_type,
      udtName: row.udt_name,
    });
  }
  return map;
}

function normalizeValueForPg(value: unknown, meta: ColumnMeta): unknown {
  if (value === undefined || value === null) return null;
  if (meta.dataType === 'json' || meta.dataType === 'jsonb') {
    return typeof value === 'string' ? value : JSON.stringify(value);
  }
  if (meta.dataType === 'bytea' && typeof value === 'string') {
    return Buffer.from(value, 'base64');
  }
  return value;
}

function serializeValueForJson(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value)) return value.toString('base64');
  return value;
}

export async function exportFullPlatformBackup(
  adminEmail: string
): Promise<PlatformBackupPayload> {
  const client = await pool.connect();
  try {
    const existingTables = await getPublicTableSet(client);
    const tables: Record<string, Array<Record<string, unknown>>> = {};
    const counts: Record<string, number> = {};
    const skippedTables: string[] = [];

    for (const table of BACKUP_TABLE_ORDER) {
      if (!existingTables.has(table)) {
        skippedTables.push(table);
        continue;
      }
      const cols = await getTableColumns(client, table);
      const orderBy = cols.has('id') ? ` ORDER BY ${quoteIdent('id')} ASC` : '';
      let queryText = `SELECT * FROM ${quoteIdent(table)}${orderBy}`;
      let params: unknown[] = [];

      if (table === 'platform_config' && cols.has('key')) {
        queryText = `SELECT * FROM ${quoteIdent(table)} WHERE ${quoteIdent('key')} <> ALL($1::text[]) ORDER BY ${quoteIdent('key')} ASC`;
        params = [Array.from(EXCLUDED_PLATFORM_CONFIG_KEYS)];
      }

      const res = await client.query<Record<string, unknown>>(queryText, params);
      const rows = res.rows.map((r) => {
        const clean: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(r)) {
          clean[k] = serializeValueForJson(v);
        }
        return clean;
      });
      tables[table] = rows;
      counts[table] = rows.length;
    }

    return {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      exportedAt: new Date().toISOString(),
      exportedBy: adminEmail,
      counts,
      skippedTables,
      excludedNotes: [
        'Las sesiones activas (sessions) se omiten para que los usuarios inicien sesión nuevamente.',
        'La bóveda de certificados (p12_vault) se omite por seguridad; vuelve a cargar cada firma .p12 con tu P12_ENCRYPTION_KEY definitiva.',
        'Las credenciales del administrador de plataforma (platform_admin_credentials) no se exportan.',
      ],
      tables,
    };
  } finally {
    client.release();
  }
}

async function batchInsertRows(
  client: PoolClient,
  table: string,
  colNames: string[],
  colMeta: Map<string, ColumnMeta>,
  rows: Array<Record<string, unknown>>,
  conflictIgnore = false
): Promise<void> {
  if (rows.length === 0 || colNames.length === 0) return;

  // Keep parameter count safely below PostgreSQL's 65,535 limit.
  const maxRowsPerBatch = Math.max(1, Math.min(200, Math.floor(50000 / colNames.length)));
  const quotedCols = colNames.map(quoteIdent).join(', ');
  const suffix = conflictIgnore ? ' ON CONFLICT DO NOTHING' : '';

  for (let start = 0; start < rows.length; start += maxRowsPerBatch) {
    const chunk = rows.slice(start, start + maxRowsPerBatch);
    const params: unknown[] = [];
    const tuples: string[] = [];

    for (const row of chunk) {
      const placeholders: string[] = [];
      for (const col of colNames) {
        const meta = colMeta.get(col)!;
        params.push(normalizeValueForPg(row[col], meta));
        placeholders.push(`$${params.length}`);
      }
      tuples.push(`(${placeholders.join(', ')})`);
    }

    await client.query(
      `INSERT INTO ${quoteIdent(table)} (${quotedCols}) VALUES ${tuples.join(', ')}${suffix}`,
      params
    );
  }
}

async function resetTableIdSequence(client: PoolClient, table: string): Promise<void> {
  const seqRes = await client.query<{ seq: string | null }>(
    `SELECT pg_get_serial_sequence($1, 'id') AS seq`,
    [`public.${table}`]
  );
  const seqName = seqRes.rows[0]?.seq;
  if (!seqName) return;

  const maxRes = await client.query<{ max_id: string | null }>(
    `SELECT MAX(${quoteIdent('id')})::text AS max_id FROM ${quoteIdent(table)}`
  );
  const maxId = maxRes.rows[0]?.max_id;
  if (maxId && /^\d+$/.test(maxId) && Number(maxId) > 0) {
    await client.query(`SELECT setval($1::regclass, $2::bigint, true)`, [seqName, maxId]);
  } else {
    await client.query(`SELECT setval($1::regclass, 1, false)`, [seqName]);
  }
}

export async function importFullPlatformBackup(
  rawPayload: unknown,
  adminEmail: string
): Promise<PlatformBackupImportResult> {
  if (!rawPayload || typeof rawPayload !== 'object') {
    throw new Error('BAD_BACKUP:El archivo JSON de respaldo no es válido.');
  }
  const payload = rawPayload as Partial<PlatformBackupPayload>;
  if (payload.format !== BACKUP_FORMAT || payload.version !== BACKUP_VERSION) {
    throw new Error(
      'BAD_BACKUP:El archivo no corresponde a un respaldo completo de Ecuaservises (formato o versión inválidos).'
    );
  }
  if (!payload.tables || typeof payload.tables !== 'object') {
    throw new Error('BAD_BACKUP:El archivo no contiene la sección de tablas.');
  }

  const usersRows = Array.isArray(payload.tables.users) ? payload.tables.users : [];
  const rucsRows = Array.isArray(payload.tables.ruc_accounts) ? payload.tables.ruc_accounts : [];
  if (usersRows.length === 0 && rucsRows.length === 0) {
    throw new Error(
      'BAD_BACKUP:El respaldo no contiene usuarios ni empresas (RUCs). Importación cancelada para proteger tus datos.'
    );
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const existingTables = await getPublicTableSet(client);
    const skippedTables: string[] = [];
    const warnings: string[] = [];
    const importedCounts: Record<string, number> = {};

    // Truncate all existing business tables in one atomic statement (preserves platform_config admin credentials).
    const tablesToTruncate = BACKUP_TABLE_ORDER.filter(
      (t) => existingTables.has(t) && t !== 'platform_config'
    );
    if (tablesToTruncate.length > 0) {
      const truncateList = tablesToTruncate.map(quoteIdent).join(', ');
      await client.query(`TRUNCATE TABLE ${truncateList} RESTART IDENTITY CASCADE`);
    }

    // Track states temporarily relaxed to satisfy triggers during bulk historical load.
    const periodosEstadoRestore: Array<{ id: unknown; estado: unknown }> = [];
    const conciliacionesEstadoRestore: Array<{ id: unknown; estado: unknown }> = [];
    const planCuentasParentRestore: Array<{ id: unknown; parent_id: unknown }> = [];

    for (const table of BACKUP_TABLE_ORDER) {
      if (!ALLOWED_TABLES_SET.has(table)) continue;
      const incoming = payload.tables[table];
      if (!Array.isArray(incoming)) {
        if (!existingTables.has(table)) skippedTables.push(table);
        continue;
      }
      if (!existingTables.has(table)) {
        skippedTables.push(table);
        if (incoming.length > 0) {
          warnings.push(`La tabla "${table}" no existe en la base destino (${incoming.length} filas omitidas).`);
        }
        continue;
      }

      const colMeta = await getTableColumns(client, table);

      // Special handling for platform_config: never delete/overwrite platform_admin_credentials.
      if (table === 'platform_config') {
        await client.query(
          `DELETE FROM ${quoteIdent('platform_config')} WHERE ${quoteIdent('key')} <> ALL($1::text[])`,
          [Array.from(EXCLUDED_PLATFORM_CONFIG_KEYS)]
        );
        const safeConfigRows = incoming.filter(
          (r) =>
            r &&
            typeof r === 'object' &&
            typeof r.key === 'string' &&
            !EXCLUDED_PLATFORM_CONFIG_KEYS.has(r.key)
        );
        const cols = Array.from(
          new Set(safeConfigRows.flatMap((r) => Object.keys(r)))
        ).filter((c) => colMeta.has(c));
        await batchInsertRows(client, table, cols, colMeta, safeConfigRows, false);
        importedCounts[table] = safeConfigRows.length;
        continue;
      }

      if (incoming.length === 0) {
        importedCounts[table] = 0;
        continue;
      }

      const rowsToInsert = incoming
        .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
        .map((r) => ({ ...r }));

      // Intersect incoming keys with target DB columns so missing newer columns use DB defaults.
      const cols = Array.from(new Set(rowsToInsert.flatMap((r) => Object.keys(r)))).filter((c) =>
        colMeta.has(c)
      );

      if (table === 'periodos_contables' && colMeta.has('estado') && colMeta.has('id')) {
        for (const r of rowsToInsert) {
          if (r.estado && r.estado !== 'ABIERTO') {
            periodosEstadoRestore.push({ id: r.id, estado: r.estado });
            r.estado = 'ABIERTO';
          }
        }
      }

      if (table === 'conciliaciones_bancarias' && colMeta.has('estado') && colMeta.has('id')) {
        for (const r of rowsToInsert) {
          if (r.estado && r.estado !== 'BORRADOR') {
            conciliacionesEstadoRestore.push({ id: r.id, estado: r.estado });
            r.estado = 'BORRADOR';
          }
        }
      }

      if (table === 'plan_cuentas' && colMeta.has('parent_id') && colMeta.has('id')) {
        for (const r of rowsToInsert) {
          if (r.parent_id !== null && r.parent_id !== undefined) {
            planCuentasParentRestore.push({ id: r.id, parent_id: r.parent_id });
            r.parent_id = null;
          }
        }
      }

      await batchInsertRows(client, table, cols, colMeta, rowsToInsert, false);
      importedCounts[table] = rowsToInsert.length;
    }

    // Restore self-referencing plan_cuentas hierarchy after all account rows exist.
    for (const item of planCuentasParentRestore) {
      await client.query(
        `UPDATE ${quoteIdent('plan_cuentas')} SET ${quoteIdent('parent_id')} = $1 WHERE ${quoteIdent('id')} = $2`,
        [item.parent_id, item.id]
      );
    }

    // Restore closed period & bank reconciliation statuses after dependent rows are loaded.
    for (const item of periodosEstadoRestore) {
      await client.query(
        `UPDATE ${quoteIdent('periodos_contables')} SET ${quoteIdent('estado')} = $1 WHERE ${quoteIdent('id')} = $2`,
        [item.estado, item.id]
      );
    }
    for (const item of conciliacionesEstadoRestore) {
      await client.query(
        `UPDATE ${quoteIdent('conciliaciones_bancarias')} SET ${quoteIdent('estado')} = $1 WHERE ${quoteIdent('id')} = $2`,
        [item.estado, item.id]
      );
    }

    // Sync serial sequences so subsequent INSERTs never collide with restored IDs.
    for (const table of BACKUP_TABLE_ORDER) {
      if (!existingTables.has(table)) continue;
      const colMeta = await getTableColumns(client, table);
      if (colMeta.has('id')) {
        await resetTableIdSequence(client, table);
      }
    }

    // Record summary migration event in audit_log without sensitive payloads.
    if (existingTables.has('audit_log')) {
      const summary = {
        adminEmail,
        users: importedCounts.users ?? 0,
        rucAccounts: importedCounts.ruc_accounts ?? 0,
        memberships: importedCounts.ruc_memberships ?? 0,
        comprobantes: importedCounts.comprobantes ?? 0,
        recibidos: importedCounts.recibidos ?? 0,
        retenciones: importedCounts.comprobante_retenciones ?? 0,
      };
      await client.query(
        `INSERT INTO ${quoteIdent('audit_log')} ("accion", "tabla", "registro_id", "despues_json")
         VALUES ($1, $2, $3, $4::jsonb)`,
        ['INSERT', 'platform_backup', 'full-restore', JSON.stringify(summary)]
      );
    }

    await client.query('COMMIT');

    warnings.push(
      'Las firmas electrónicas (.p12) deben volver a subirse en Configuración de cada RUC si cambiaste P12_ENCRYPTION_KEY.'
    );
    warnings.push(
      'Las sesiones anteriores no se migran; cada usuario (incluyendo el contador) deberá iniciar sesión nuevamente con su misma contraseña.'
    );

    return {
      ok: true,
      importedAt: new Date().toISOString(),
      counts: importedCounts,
      skippedTables,
      warnings,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
