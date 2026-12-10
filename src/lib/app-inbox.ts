// The app's notifications inbox: every push a customer is sent is also kept as a row,
// so the app can list past order updates and messages. Pure helpers (no imports) for
// the push writer and the /api/account/notifications routes.

export type InboxType = 'order' | 'message' | 'product' | 'general'

/** A repeat of the same notification inside this window is dropped (couriers re-send events). */
export const DUPLICATE_WINDOW_MS = 10 * 60 * 1000

/** What the notification opens, from the push's data keys. */
export function inboxType(data: Record<string, string> | undefined | null): InboxType {
  if (!data) return 'general'
  if (data.orderId) return 'order'
  if (data.conversationId) return 'message'
  if (data.productSlug) return 'product'
  return 'general'
}

/** Page and limit from the query: page from 1, limit 20 by default and at most 50. */
export function inboxPaging(page: string | null, limit: string | null): { page: number; limit: number; skip: number } {
  const p = Math.max(1, Math.floor(Number(page)) || 1)
  const raw = Math.floor(Number(limit))
  const l = Number.isFinite(raw) && raw > 0 ? Math.min(50, raw) : 20
  return { page: p, limit: l, skip: (p - 1) * l }
}

export interface InboxRow {
  id: string
  title: string
  body: string
  type: string
  data: unknown
  readAt: Date | null
  createdAt: Date
}

export interface InboxItem {
  id: string
  title: string
  body: string
  type: string
  data: Record<string, string>
  read: boolean
  createdAt: string
}

export function inboxJson(r: InboxRow): InboxItem {
  const data = r.data && typeof r.data === 'object' && !Array.isArray(r.data) ? (r.data as Record<string, string>) : {}
  return { id: r.id, title: r.title, body: r.body, type: r.type, data, read: r.readAt !== null, createdAt: r.createdAt.toISOString() }
}

function sameData(a: unknown, b: Record<string, string>): boolean {
  const left = a && typeof a === 'object' && !Array.isArray(a) ? (a as Record<string, unknown>) : {}
  const keys = Object.keys(left)
  return keys.length === Object.keys(b).length && keys.every(k => left[k] === b[k])
}

/** Is `data` the same as one already stored? Stored JSON comes back with its keys re-ordered. */
export function isRepeat(stored: unknown[], data: Record<string, string>): boolean {
  return stored.some(s => sameData(s, data))
}
