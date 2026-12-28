import { pool } from './index.ts';

const CONFIG_TABLE_TAG = '__platform_config';
const TICKET_TABLE_TAG = '__platform_ticket';

export interface FallbackTicketRow {
  id: number;
  ruc_account_id: number | null;
  ruc: string;
  razon_social: string;
  contacto_email: string;
  categoria: string;
  prioridad: string;
  asunto: string;
  descripcion: string;
  estado: string;
  respuesta_soporte: string;
  created_by_user_id: number | null;
  created_at: string;
  updated_at: string;
}

export function getPgCode(err: unknown): string {
  if (!err || typeof err !== 'object') return '';
  const e = err as { code?: unknown; pgCode?: unknown; cause?: { code?: unknown } };
  if (typeof e.pgCode === 'string' && e.pgCode) return e.pgCode;
  if (typeof e.code === 'string' && e.code) return e.code;
  if (e.cause && typeof e.cause.code === 'string' && e.cause.code) return e.cause.code;
  return '';
}

export function isUndefinedTableError(err: unknown): boolean {
  return getPgCode(err) === '42P01';
}

export async function fallbackGetConfig<T = unknown>(key: string): Promise<T | null> {
  const res = await pool.query<{ despues_json: T | null }>(
    `SELECT despues_json
     FROM audit_log
     WHERE tabla = $1 AND registro_id = $2
     ORDER BY id DESC
     LIMIT 1`,
    [CONFIG_TABLE_TAG, key]
  );
  return res.rows[0]?.despues_json ?? null;
}

export async function fallbackGetConfigs(
  keys: string[]
): Promise<Array<{ key: string; value: unknown }>> {
  if (keys.length === 0) return [];
  const res = await pool.query<{ registro_id: string; despues_json: unknown }>(
    `SELECT DISTINCT ON (registro_id) registro_id, despues_json
     FROM audit_log
     WHERE tabla = $1 AND registro_id = ANY($2::text[])
     ORDER BY registro_id, id DESC`,
    [CONFIG_TABLE_TAG, keys]
  );
  return res.rows.map((r) => ({ key: r.registro_id, value: r.despues_json }));
}

export async function fallbackSetConfig(key: string, jsonValue: string): Promise<void> {
  await pool.query(
    `INSERT INTO audit_log (actor_user_id, ruc_account_id, tabla, registro_id, accion, despues_json, created_at)
     VALUES (NULL, NULL, $1, $2, 'UPDATE', $3::jsonb, now())`,
    [CONFIG_TABLE_TAG, key, jsonValue]
  );
}

export async function fallbackInsertConfigIfAbsent(
  key: string,
  jsonValue: string
): Promise<boolean> {
  const existing = await fallbackGetConfig(key);
  if (existing !== null) return false;
  await pool.query(
    `INSERT INTO audit_log (actor_user_id, ruc_account_id, tabla, registro_id, accion, despues_json, created_at)
     VALUES (NULL, NULL, $1, $2, 'INSERT', $3::jsonb, now())`,
    [CONFIG_TABLE_TAG, key, jsonValue]
  );
  return true;
}

export async function fallbackCreateTicket(input: {
  ruc_account_id: number | null;
  ruc: string;
  razon_social: string;
  contacto_email: string;
  categoria: string;
  prioridad: string;
  asunto: string;
  descripcion: string;
  created_by_user_id: number | null;
}): Promise<FallbackTicketRow> {
  const nowIso = new Date().toISOString();
  const payload = {
    ruc_account_id: input.ruc_account_id,
    ruc: input.ruc,
    razon_social: input.razon_social,
    contacto_email: input.contacto_email,
    categoria: input.categoria,
    prioridad: input.prioridad,
    asunto: input.asunto,
    descripcion: input.descripcion,
    estado: 'ABIERTO',
    respuesta_soporte: '',
    created_by_user_id: input.created_by_user_id,
    created_at: nowIso,
    updated_at: nowIso,
  };
  const ins = await pool.query<{ id: string }>(
    `INSERT INTO audit_log (actor_user_id, ruc_account_id, tabla, registro_id, accion, despues_json, created_at)
     VALUES (NULL, NULL, $1, 'pending', 'INSERT', $2::jsonb, now())
     RETURNING id::text AS id`,
    [TICKET_TABLE_TAG, JSON.stringify(payload)]
  );
  const ticketId = Number(ins.rows[0].id);
  const fullRow: FallbackTicketRow = { id: ticketId, ...payload };
  // Append canonical event keyed by ticketId so folding finds it cleanly (append-only, no UPDATE needed)
  await pool.query(
    `INSERT INTO audit_log (actor_user_id, ruc_account_id, tabla, registro_id, accion, despues_json, created_at)
     VALUES (NULL, NULL, $1, $2, 'INSERT', $3::jsonb, now())`,
    [TICKET_TABLE_TAG, String(ticketId), JSON.stringify(fullRow)]
  );
  return fullRow;
}

export async function fallbackListAllTickets(): Promise<FallbackTicketRow[]> {
  const res = await pool.query<{
    registro_id: string;
    accion: string;
    despues_json: Partial<FallbackTicketRow> | null;
    created_at: Date | string;
  }>(
    `SELECT registro_id, accion, despues_json, created_at
     FROM audit_log
     WHERE tabla = $1 AND registro_id <> 'pending'
     ORDER BY id ASC`,
    [TICKET_TABLE_TAG]
  );

  const byId = new Map<number, FallbackTicketRow>();
  for (const row of res.rows) {
    const id = Number(row.registro_id);
    if (!Number.isInteger(id) || id <= 0) continue;
    if (row.accion === 'DELETE') {
      byId.delete(id);
      continue;
    }
    const data = row.despues_json;
    if (!data || typeof data !== 'object') continue;
    const prev = byId.get(id);
    const createdIso =
      data.created_at ||
      prev?.created_at ||
      (row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at));
    const updatedIso =
      data.updated_at ||
      (row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at));
    byId.set(id, {
      id,
      ruc_account_id:
        data.ruc_account_id !== undefined
          ? data.ruc_account_id
          : (prev?.ruc_account_id ?? null),
      ruc: String(data.ruc ?? prev?.ruc ?? ''),
      razon_social: String(data.razon_social ?? prev?.razon_social ?? ''),
      contacto_email: String(data.contacto_email ?? prev?.contacto_email ?? ''),
      categoria: String(data.categoria ?? prev?.categoria ?? 'CONSULTA'),
      prioridad: String(data.prioridad ?? prev?.prioridad ?? 'MEDIA'),
      asunto: String(data.asunto ?? prev?.asunto ?? ''),
      descripcion: String(data.descripcion ?? prev?.descripcion ?? ''),
      estado: String(data.estado ?? prev?.estado ?? 'ABIERTO'),
      respuesta_soporte: String(data.respuesta_soporte ?? prev?.respuesta_soporte ?? ''),
      created_by_user_id:
        data.created_by_user_id !== undefined
          ? data.created_by_user_id
          : (prev?.created_by_user_id ?? null),
      created_at: String(createdIso),
      updated_at: String(updatedIso),
    });
  }

  return Array.from(byId.values()).sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
}

export async function fallbackGetTicketById(ticketId: number): Promise<FallbackTicketRow | null> {
  const all = await fallbackListAllTickets();
  return all.find((t) => t.id === ticketId) ?? null;
}

export async function fallbackUpdateTicket(
  ticketId: number,
  patch: { estado: string; respuesta_soporte: string }
): Promise<FallbackTicketRow | null> {
  const existing = await fallbackGetTicketById(ticketId);
  if (!existing) return null;
  const updated: FallbackTicketRow = {
    ...existing,
    estado: patch.estado,
    respuesta_soporte: patch.respuesta_soporte,
    updated_at: new Date().toISOString(),
  };
  await pool.query(
    `INSERT INTO audit_log (actor_user_id, ruc_account_id, tabla, registro_id, accion, despues_json, created_at)
     VALUES (NULL, NULL, $1, $2, 'UPDATE', $3::jsonb, now())`,
    [TICKET_TABLE_TAG, String(ticketId), JSON.stringify(updated)]
  );
  return updated;
}

export async function fallbackDeleteTicket(ticketId: number): Promise<void> {
  await pool.query(
    `INSERT INTO audit_log (actor_user_id, ruc_account_id, tabla, registro_id, accion, despues_json, created_at)
     VALUES (NULL, NULL, $1, $2, 'DELETE', '{}'::jsonb, now())`,
    [TICKET_TABLE_TAG, String(ticketId)]
  );
}
