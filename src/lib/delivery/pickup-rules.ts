// Whether to send Pick & Drop a "come and collect" notice for a shop's waiting parcels. Pure, no
// imports, so node --test can load it. The notice is never sent on booking: it is always the
// explicit "Request pickup" action, and this decides if that action goes through.

export const PICKUP_REPEAT_MINUTES = 30

const asObject = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}

/** When this account last requested a pickup, from its `extra` JSON (null: never, or unreadable). */
export function lastPickupRequestAt(extra: unknown): Date | null {
  const v = asObject(extra).lastPickupRequestAt
  if (typeof v !== 'string') return null
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? null : d
}

/** The account's `extra` with the pickup request recorded, every other key kept. */
export function withPickupRequest(extra: unknown, at: Date, by: string): Record<string, unknown> {
  return { ...asObject(extra), lastPickupRequestAt: at.toISOString(), lastPickupRequestBy: by }
}

export type PickupRefusal = 'nothing-waiting' | 'recently-requested'

export function pickupDecision(v: {
  waitingCount: number
  lastRequestedAt: Date | null
  now: Date
  force: boolean
}): { allow: boolean; reason?: PickupRefusal } {
  if (!(v.waitingCount > 0)) return { allow: false, reason: 'nothing-waiting' }
  if (!v.force && v.lastRequestedAt && v.now.getTime() - v.lastRequestedAt.getTime() < PICKUP_REPEAT_MINUTES * 60_000) {
    return { allow: false, reason: 'recently-requested' }
  }
  return { allow: true }
}
