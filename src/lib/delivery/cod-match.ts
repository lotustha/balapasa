// Does the cash the courier will collect still equal what the order needs collected?
// The only import is codToCollect (booking-rules.ts, itself import-free), so node --test
// can load this file. The '.ts' extension is what node needs; tsconfig allows it.
import { codToCollect } from './booking-rules.ts'

export type CodState = 'match' | 'mismatch' | 'unknown' | 'not_needed'

type PayShape = { paymentMethod: string; advancePaid: number | null; total: number }
type BookedShape = { carrierTrackingId?: string | null; pathaoOrderId?: string | null; pndOrderId?: string | null; trackingUrl?: string | null }

/** Cash the courier should collect: codToCollect on the order's current total. */
export function expectedCod(o: PayShape): number {
  return codToCollect(o, o.total)
}

/** True when a courier parcel exists (any tracking field is set). */
export function isBooked(o: BookedShape): boolean {
  return !!(o.carrierTrackingId || o.pathaoOrderId || o.pndOrderId || o.trackingUrl)
}

/**
 * not_needed: nothing to collect, or no parcel yet. unknown: booked cash order whose courier
 * amount has not been read. Amounts within 0.5 count as equal.
 */
export function codMatch(o: PayShape & BookedShape, carrierCod: number | null | undefined): CodState {
  const expected = expectedCod(o)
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
