// Does the cash the courier will collect still equal what the order needs collected?
// No imports, so node --test can load this file. Callers work out the expected cash with
// codToCollect(order, order.total) from booking-rules.ts and pass it in.

export type CodState = 'match' | 'mismatch' | 'unknown' | 'not_needed'

type BookedShape = { carrierTrackingId?: string | null; pathaoOrderId?: string | null; pndOrderId?: string | null; trackingUrl?: string | null }

/** True when a courier parcel exists (any tracking field is set). */
export function isBooked(o: BookedShape): boolean {
  return !!(o.carrierTrackingId || o.pathaoOrderId || o.pndOrderId || o.trackingUrl)
}

/**
 * not_needed: nothing to collect, or no parcel yet. unknown: booked cash order whose courier
 * amount has not been read. Amounts within 0.5 count as equal.
 */
export function codMatch(o: { paymentMethod: string } & BookedShape, expected: number, carrierCod: number | null | undefined): CodState {
  if (o.paymentMethod !== 'COD' && o.paymentMethod !== 'PARTIAL_COD') return 'not_needed'
  if (!isBooked(o)) return 'not_needed'
  if (carrierCod === null || carrierCod === undefined || !Number.isFinite(carrierCod)) return 'unknown'
  return Math.abs(carrierCod - expected) <= 0.5 ? 'match' : 'mismatch'
}

/** A courier's amount (number or numeric string) as a number; blank, junk or negative is null. */
export function parseCarrierAmount(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  return Number.isFinite(n) && n >= 0 ? n : null
}

/** The id a Pick & Drop parcel is asked about: the new-format column first, then the old one. */
export function pndParcelId(o: { carrierTrackingId?: string | null; pndOrderId?: string | null }): string | null {
  return o.carrierTrackingId || o.pndOrderId || null
}

export interface CodCheck { carrierCod: number | null; expected: number; state: CodState; checkedAt: Date | null }

/**
 * The whole check with its two I/O steps passed in, so it runs under node --test. Not booked or
 * prepaid: not_needed and `read` is never called. Booked cash order whose read gave nothing:
 * unknown, `store` is not called and the stored amount is kept. A store failure is swallowed
 * (the answer still carries what was read) and handed to `onStoreError`.
 */
export async function checkCarrierCod<O extends { id: string; paymentMethod: string; carrierCod?: number | null; carrierCodCheckedAt?: Date | null } & BookedShape>(
  order: O,
  expected: number,
  read: (o: O) => Promise<number | null>,
  store: (id: string, amount: number) => Promise<Date | null>,
  onStoreError: (e: unknown) => void = () => {},
): Promise<CodCheck> {
  const stored = { carrierCod: order.carrierCod ?? null, checkedAt: order.carrierCodCheckedAt ?? null }
  const cash = order.paymentMethod === 'COD' || order.paymentMethod === 'PARTIAL_COD'
  if (!cash || !isBooked(order)) return { ...stored, expected, state: 'not_needed' }
  const got = await read(order)
  if (got === null) return { ...stored, expected, state: 'unknown' }
  let checkedAt: Date | null = null
  try { checkedAt = await store(order.id, got) } catch (e) { onStoreError(e) }
  return { carrierCod: got, expected, state: codMatch(order, expected, got), checkedAt }
}
