// What each partner's requestPickup does once its account is known. Type imports only: the
// client call comes in as an argument, so node --test runs these against the fake courier.
// The adapters (adapters/*.ts) add the account config and call these.

import type { HsnCfg } from '../helloservice'
import type { PndPickupAccount } from './pnd-pickup-client'

export interface PickupAnswer { ok: boolean; message: string; automatic: boolean }

/** Hello Service gets at most this many "Ready for pickup" notes per request. */
export const HSN_PICKUP_NOTE_CAP = 20

const parcels = (n: number) => `${n} parcel${n === 1 ? '' : 's'}`

/**
 * Pick & Drop: one pickup notification for the account's business address. A thrown client
 * error comes back as ok:false with its message; no address means no call.
 */
export async function pndPickup(
  cfg: PndPickupAccount,
  vendorAddress: string | null,
  post: (cfg: PndPickupAccount, vendorAddress: string) => Promise<{ ok: boolean; message: string }>,
): Promise<PickupAnswer> {
  if (!vendorAddress) {
    return { ok: false, automatic: false, message: 'Pick & Drop gave no pickup address for this account. Check its keys in Settings.' }
  }
  try {
    const r = await post(cfg, vendorAddress)
    return { ok: r.ok, message: r.message, automatic: false }
  } catch (err) {
    return { ok: false, automatic: false, message: err instanceof Error ? err.message : 'Pick & Drop pickup failed' }
  }
}

/**
 * Hello Service has no pickup call: a booked parcel is already in its pickup queue. This posts
 * the comment "Ready for pickup" on each waiting parcel (the first 20; the rest are counted in
 * the message). ok unless every comment failed.
 */
export async function hsnPickupNote(
  cfg: HsnCfg,
  trackingIds: string[],
  addComment: (cfg: HsnCfg, trackingId: string, remarks: string) => Promise<void>,
): Promise<PickupAnswer> {
  const batch = trackingIds.slice(0, HSN_PICKUP_NOTE_CAP)
  let noted = 0
  const errors: string[] = []
  for (const id of batch) {
    try {
      await addComment(cfg, id, 'Ready for pickup')
      noted += 1
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err))
    }
  }
  let message = `Hello Service collects booked parcels on its own. A note was added to ${parcels(noted)}.`
  const rest = trackingIds.length - batch.length
  if (rest > 0) message += ` ${rest} more got no note (at most ${HSN_PICKUP_NOTE_CAP} at a time).`
  if (errors.length) message += ` ${errors.length} could not be noted: ${errors[0]}`
  return { ok: batch.length === 0 || noted > 0, automatic: true, message }
}

/** Pathao dispatches a rider when the order is booked, so nothing is sent. */
export function pathaoPickup(): PickupAnswer {
  return { ok: true, automatic: true, message: 'Pathao sends a rider when you book.' }
}
