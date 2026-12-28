import type { SupportTicketItem } from './cloudApi';

const STORAGE_PREFIX = 'ecua_read_tickets_v1:';

function storageKey(scope: string): string {
  const clean = (scope || 'default').trim().toLowerCase().replace(/[^a-z0-9@._\-]/g, '_');
  return `${STORAGE_PREFIX}${clean}`;
}

export function getReadTicketVersions(scope: string): Record<number, string> {
  try {
    const raw = window.localStorage.getItem(storageKey(scope));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const result: Record<number, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      const id = Number(k);
      if (Number.isInteger(id) && id > 0 && typeof v === 'string') {
        result[id] = v;
      }
    }
    return result;
  } catch {
    return {};
  }
}

function saveReadTicketVersions(scope: string, map: Record<number, string>): Record<number, string> {
  try {
    window.localStorage.setItem(storageKey(scope), JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
  return map;
}

export function markTicketRead(
  scope: string,
  ticketId: number,
  updatedAt: string
): Record<number, string> {
  const next = { ...getReadTicketVersions(scope), [ticketId]: updatedAt };
  return saveReadTicketVersions(scope, next);
}

export function markAllTicketsRead(
  scope: string,
  tickets: Array<Pick<SupportTicketItem, 'id' | 'updatedAt'>>
): Record<number, string> {
  const next = { ...getReadTicketVersions(scope) };
  for (const t of tickets) {
    next[t.id] = t.updatedAt;
  }
  return saveReadTicketVersions(scope, next);
}

export function hasBankDetailsText(text?: string | null): boolean {
  if (!text) return false;
  return /datos bancarios|n\.?º?\s*cuenta|banco\s+|produbanco|pichincha|guayaquil|pac[ií]fico|bolivariano|austro|internacional/i.test(
    text
  );
}

export function isTicketUnreadForUser(
  ticket: SupportTicketItem,
  readMap: Record<number, string>
): boolean {
  const hasNotification =
    Boolean(ticket.respuestaSoporte?.trim()) ||
    ticket.estado === 'RESUELTO' ||
    ticket.estado === 'CANCELADO';
  if (!hasNotification) return false;
  return readMap[ticket.id] !== ticket.updatedAt;
}

export function isTicketUnreadForAdmin(
  ticket: SupportTicketItem,
  readMap: Record<number, string>
): boolean {
  if (ticket.estado !== 'RESUELTO' && ticket.estado !== 'CANCELADO') return false;
  return readMap[ticket.id] !== ticket.updatedAt;
}
