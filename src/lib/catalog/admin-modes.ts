// What the admin may ask of a shop's mode, decided without a database. Pure and import-free
// (node --test loads it directly). The writes are in src/lib/catalog/admin-modes-store.ts.

export type ModeAction =
  | { action: 'hold'; note: string }
  | { action: 'release' }
  | { action: 'end-holiday' }
  | { action: 'end-maintenance' }

export const HOLD_NOTE_MIN = 3
export const HOLD_NOTE_MAX = 500

export const HOLD_NOTE_NEEDED = `Write a note to the seller, ${HOLD_NOTE_MIN} to ${HOLD_NOTE_MAX} characters. They read it in their panel.`
export const PLATFORM_LISTINGS_OFF_ADMIN = 'While seller listings are off, use Settings, Store status.'
export const HOLD_NAME_NEEDED = "Closing your own shop takes its products, and the products with no shop, off sale. Type the shop's name to confirm."
export const UNKNOWN_ACTION = 'Unknown action.'
export const NOT_HELD = 'This shop is not closed by Bala Pasa.'
export const NO_HOLIDAY = 'This shop has no holiday set.'
export const NO_VENDOR_MAINTENANCE = 'This shop has no maintenance of its own to end.'
/** Under the admin's "Vendor listings" switch. */
export const LISTINGS_OFF_NOTE = 'Shop holidays and maintenance of your own shop do not apply while seller listings are off.'

/** A copy of shop-state.ts's typedNameMatches (no import possible here); a test holds the two together. */
export function _typedNameMatches(typed: unknown, name: string): boolean {
  const t = typeof typed === 'string' ? typed.trim().toLowerCase() : ''
  return t !== '' && t === name.trim().toLowerCase()
}

/**
 * Reads `{ action, note?, confirmName? }`.
 * - `hold` needs a note of 3 to 500 characters (the seller reads it).
 * - The platform's own shop cannot be held while seller listings are off (the whole store is
 *   closed instead), and while they are on its name must be typed, as for unlisting it.
 * - The three that only end something need nothing else, whatever the switch says.
 */
export function parseModeAction(raw: unknown, ctx: { isPlatform: boolean; listingsLive: boolean; shopName: string }):
  ModeAction | { error: string; status: 400 | 409 } {
  const body = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
  const action = body.action
  if (action === 'release' || action === 'end-holiday' || action === 'end-maintenance') return { action }
  if (action !== 'hold') return { error: UNKNOWN_ACTION, status: 400 }
  if (ctx.isPlatform && !ctx.listingsLive) return { error: PLATFORM_LISTINGS_OFF_ADMIN, status: 409 }
  const note = typeof body.note === 'string' ? body.note.trim() : ''
  if (note.length < HOLD_NOTE_MIN || note.length > HOLD_NOTE_MAX) return { error: HOLD_NOTE_NEEDED, status: 400 }
  if (ctx.isPlatform && !_typedNameMatches(body.confirmName, ctx.shopName)) return { error: HOLD_NAME_NEEDED, status: 409 }
  return { action: 'hold', note }
}

/** What the admin reads on the vendor page after each action. */
export const MODE_DONE: Record<ModeAction['action'], string> = {
  hold: 'Closed. The seller sees your note in their panel.',
  release: 'Reopened.',
  'end-holiday': 'Holiday ended.',
  'end-maintenance': 'Maintenance ended.',
}
