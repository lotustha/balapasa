// What a signed-out visitor asked for just before being sent to sign in: "follow this shop"
// or "save this product". It is kept for the browser tab, so the page they come back to can
// finish it once without a second press. Import-free; the storage is passed in.

export const PENDING_KEY = 'pendingShopAction'

export type PendingAction =
  | { type: 'follow'; slug: string; path: string }
  | { type: 'save'; productId: string; path: string }

/** The three methods of sessionStorage this file uses. */
export interface ActionStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

const isText = (v: unknown): v is string => typeof v === 'string' && v !== ''

/** The stored action, or null for nothing, broken JSON, an unknown shape or a storage that refuses. */
function read(storage: ActionStorage): PendingAction | null {
  let raw: string | null
  try { raw = storage.getItem(PENDING_KEY) } catch { return null }
  if (!raw) return null
  let v: unknown
  try { v = JSON.parse(raw) } catch { return null }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const a = v as Record<string, unknown>
  if (typeof a.path !== 'string') return null
  if (a.type === 'follow' && isText(a.slug)) return { type: 'follow', slug: a.slug, path: a.path }
  if (a.type === 'save' && isText(a.productId)) return { type: 'save', productId: a.productId, path: a.path }
  return null
}

/** Remembers one action; a newer one replaces it. A storage that refuses is ignored. */
export function rememberAction(storage: ActionStorage, action: PendingAction): void {
  try { storage.setItem(PENDING_KEY, JSON.stringify(action)) } catch { /* private mode: nothing to remember */ }
}

/** Returns the pending action and removes it when `match` is true; otherwise leaves it and returns null. */
export function takeAction(storage: ActionStorage, match: (a: PendingAction) => boolean): PendingAction | null {
  const action = read(storage)
  if (!action || !match(action)) return null
  try { storage.removeItem(PENDING_KEY) } catch { return null }
  return action
}

/** The path of a pending action, if it is a safe local path: one leading '/', no backslash. It is not taken. */
export function peekReturnPath(storage: ActionStorage): string | null {
  const path = read(storage)?.path
  if (!path || !path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return null
  return path
}

/**
 * What the visitor was doing when sent to sign in, for the Marketplace sign-in card's note:
 * the pending action's kind when it was left on exactly the page `returnTo` names, else null.
 * The action is only read, never taken (the page it belongs to finishes it).
 */
export function pendingFor(storage: ActionStorage, returnTo: string | null): PendingAction['type'] | null {
  const pending = peekReturnPath(storage)
  if (pending === null || pending !== safeReturnTo(returnTo)) return null
  return read(storage)?.type ?? null
}

/** The `returnTo` of the sign-in pages: a local path or nothing. (The login page's rule, unchanged.) */
export function safeReturnTo(raw: string | null): string | null {
  if (!raw) return null
  if (raw.startsWith('//') || /^https?:/i.test(raw)) return null
  if (!raw.startsWith('/')) return null
  // Browsers read '\' as '/', so '/\evil.example' would leave the site.
  if (raw.includes('\\')) return null
  return raw
}

/** Where the login page goes after signing in: the asked-for page when safe, else staff to the admin and customers to their account. */
export function afterLoginPath(role: string | undefined | null, returnTo: string | null): string {
  const safe = safeReturnTo(returnTo)
  if (safe) return safe
  const isStaff = role === 'ADMIN' || role === 'MANAGER' || role === 'STAFF'
  return isStaff ? '/admin' : '/account'
}

/**
 * Where the register page goes after a new account is made: back to the page of a pending
 * action when the page was opened for exactly that address, otherwise the account page as
 * always. With nothing pending `returnTo` is not honoured.
 */
export function returnAfterRegister(storage: ActionStorage, returnTo: string | null): string {
  const pending = peekReturnPath(storage)
  return pending !== null && pending === safeReturnTo(returnTo) ? pending : '/account'
}
