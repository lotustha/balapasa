// Whether to ask a delivery partner to collect a shop's waiting parcels. Pure (a type import
// only), so node --test can load it. A request is never sent on booking: it is always the
// explicit "Request pickup" action, and pickupDecision decides, per partner, if it goes through.

import type { ProviderKey } from './types'

export const PICKUP_REPEAT_MINUTES = 30

/**
 * How each partner collects. `automatic`: it comes for booked parcels without being asked.
 * `sendsRequest`: requestPickup contacts it (Pick & Drop: a pickup notification; Hello Service:
 * a "Ready for pickup" note on each parcel). Pathao sends a rider at booking, so nothing is sent.
 */
export const PICKUP_MODE: Record<ProviderKey, { automatic: boolean; sendsRequest: boolean }> = {
  PICKNDROP:    { automatic: false, sendsRequest: true },
  HELLOSERVICE: { automatic: true,  sendsRequest: true },
  PATHAO:       { automatic: true,  sendsRequest: false },
}

export interface PartnerPickupResult {
  provider: ProviderKey
  label: string
  waitingCount: number
  ok: boolean
  message: string
  automatic: boolean
  skipped?: PickupRefusal
}

/**
 * One answer for a pickup over several partners (the button's line, the assistant's reply).
 * ok: something was waiting and no partner failed (a 30-minute refusal is not a failure).
 * The message names each partner that had parcels waiting, with its own answer.
 */
export function summarisePickup(results: Pick<PartnerPickupResult, 'label' | 'waitingCount' | 'ok' | 'message' | 'automatic' | 'skipped'>[]): {
  totalWaiting: number
  allAutomatic: boolean
  ok: boolean
  message: string
} {
  const totalWaiting = results.reduce((n, r) => n + (r.waitingCount > 0 ? r.waitingCount : 0), 0)
  const allAutomatic = results.length > 0 && results.every(r => r.automatic)
  if (totalWaiting === 0) return { totalWaiting, allAutomatic, ok: false, message: 'No parcel is waiting for pickup.' }
  const shown = results.filter(r => r.skipped !== 'nothing-waiting')
  return {
    totalWaiting,
    allAutomatic,
    ok: shown.every(r => r.ok || r.skipped === 'recently-requested'),
    message: shown.map(r => `${r.label}: ${r.message}`).join(' '),
  }
}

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
