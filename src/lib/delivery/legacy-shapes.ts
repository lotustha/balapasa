// Maps a DeliveryOption back to the shapes the old /api/shipping/coverage and
// /api/shipping/estimate answers have always had (the Flutter apps read them).
// Pure: only type imports. `estimated` appears in meta, and only when true.

import type { DeliveryOption } from './types'

export interface CoverageOption {
  id: string
  provider: 'PATHAO' | 'PICKNDROP' | 'STORE_PICKUP' | 'COURIER'
  providerLabel: string
  name: string
  charge: number
  dropoff_eta: number
  available: boolean
  meta?: Record<string, unknown>
}

export interface UnifiedShippingOption {
  id: string
  provider: 'PATHAO' | 'PICKNDROP'
  providerLabel: string
  name: string
  charge: number
  charge_after_discount: number
  discount: number
  dropoff_eta: number
  distance: number
  meta?: Record<string, unknown>   // pathao sid, pnd zone, etc.
}

/** Short ETA text for a DeliveryOption from the seconds a partner gives. */
export function etaFromSeconds(seconds: number): string | null {
  if (!(seconds > 0)) return null
  if (seconds < 6 * 3600) {
    const h = Math.max(1, Math.round(seconds / 3600))
    return h === 1 ? '1 hour' : `${h} hours`
  }
  if (seconds < 86400) return 'Same day'
  const d = Math.round(seconds / 86400)
  return d === 1 ? '1 day' : `${d} days`
}

const num = (v: unknown): number => (typeof v === 'number' ? v : 0)

function pickMeta(o: DeliveryOption, keys: string[]): Record<string, unknown> {
  const m = o.meta ?? {}
  const out: Record<string, unknown> = {}
  for (const k of keys) if (m[k] !== undefined) out[k] = m[k]
  if (o.estimated) out.estimated = true
  return out
}

const COVERAGE_META: Record<string, string[]> = {
  PICKNDROP: ['zone', 'type', 'branch', 'basePrice', 'surgePrice'],
  PATHAO:    ['sid', 'serviceOptionId', 'distance', 'discount', 'chargeAfterDiscount', 'pickupEta'],
}
const ESTIMATE_META: Record<string, string[]> = {
  PICKNDROP: ['zone', 'type'],
  PATHAO:    ['sid', 'serviceOptionId'],
}

/** A partner option in the /api/shipping/coverage shape. */
export function toCoverageOption(o: DeliveryOption): CoverageOption {
  return {
    id:            o.id,
    provider:      o.provider as CoverageOption['provider'],
    providerLabel: o.providerLabel,
    name:          o.name,
    charge:        o.charge,
    dropoff_eta:   num(o.meta?.dropoffEta),
    available:     true,
    meta:          pickMeta(o, COVERAGE_META[o.provider] ?? []),
  }
}

/** A partner option in the /api/shipping/estimate shape. */
export function toEstimateOption(o: DeliveryOption): UnifiedShippingOption {
  const pathao = o.provider === 'PATHAO'
  return {
    id:                    o.id,
    provider:              o.provider as UnifiedShippingOption['provider'],
    providerLabel:         o.providerLabel,
    name:                  o.name,
    charge:                pathao ? o.charge : num(o.meta?.chargeBeforeDiscount ?? o.charge),
    charge_after_discount: pathao ? num(o.meta?.chargeAfterDiscount) : o.charge,
    discount:              num(o.meta?.discount),
    dropoff_eta:           num(o.meta?.dropoffEta),
    distance:              num(o.meta?.distance),
    meta:                  pickMeta(o, ESTIMATE_META[o.provider] ?? []),
  }
}
