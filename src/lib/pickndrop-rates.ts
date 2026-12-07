// Pure pieces of the Pick & Drop rate quote: the rate cache key, the fallback
// price table, ETA bands and the option builder. No imports, so node --test can
// load this file; pickndrop.ts re-exports what callers use.

// Default package dims/weight when caller doesn't supply them. PnD rate is
// usually weight-zone driven, so a sensible mid-sized box (10×10×10 cm @ 1 kg)
// gives a representative estimate without under-billing tiny accessories.
export const DEFAULT_PKG = { lengthCm: 10, widthCm: 10, heightCm: 10, weightKg: 1 }

export function normPndKey(s: string) { return s.toLowerCase().replace(/\s+/g, '') }

export interface PndRateKeyInput {
  pickup:            string
  destinationBranch: string
  cityArea:          string
  location?:         string
  lengthCm:          number
  widthCm:           number
  heightCm:          number
  weightKg:          number
}

/**
 * Rate cache key. Includes baseUrl so a rate cached on the demo server never answers for
 * production, and the account ('house' or the vendor shop's id) so one shop's rate is never
 * served to another.
 */
export function pndRateCacheKey(input: PndRateKeyInput, baseUrl: string, accountKey = 'house'): string {
  const dims = `${input.lengthCm}x${input.widthCm}x${input.heightCm}@${input.weightKg}`
  return `${accountKey}|${baseUrl}|${input.pickup}|${input.destinationBranch}|${input.cityArea}|${input.location ?? ''}|${dims}`
}

/** Branch list cache key: one list per account and server. */
export function pndBranchCacheKey(accountKey: string, baseUrl: string): string {
  return `${accountKey}|${baseUrl}`
}

export interface PndServiceOption {
  id: string
  provider: 'PICKNDROP'
  name: string
  type: 'STANDARD'
  charge: number
  charge_after_discount: number
  discount: number
  dropoff_eta: number   // seconds
  distance: number
  zone: string          // branch name (replaces old SAME/NEAR/etc tier label)
  /** True when the price is the hand-tuned fallback table, not a live Pick & Drop answer. */
  estimated: boolean
  meta: { destinationBranch: string; surgePrice: number; basePrice: number }
}

// ── Fallback pricing (used only when live API unavailable) ────────────────────
// Hand-tuned tiers verified against owner-provided lane prices. Kept as a
// safety net so checkout works in dev without credentials.

type Zone = 'SAME' | 'NEAR' | 'TERAI' | 'MID' | 'FAR'
const STANDARD_RATE: Record<Zone, number> = { SAME: 100, NEAR: 150, TERAI: 170, MID: 200, FAR: 250 }
const ETA_SECS:      Record<Zone, number> = { SAME: 28800, NEAR: 86400, TERAI: 172800, MID: 172800, FAR: 259200 }

const TERAI_HINT = new Set([
  'morang','biratnagar','sunsari','itahari','dharan','inaruwa','jhapa','birtamod','damak','mechinagar',
  'parsa','birgunj','bara','kalaiya','rupandehi','bhairahawa','siddharthanagar','butwal',
])
const KTM_VALLEY = new Set(['kathmandu','lalitpur','bhaktapur'])
const MID_HINT   = new Set(['pokhara','kaski','chitwan','bharatpur'])

function fallbackRate(toCity: string): { charge: number; zone: string; branchHint: string } {
  const c = toCity.toLowerCase().replace(/\s+/g, '')
  let zone: Zone = 'FAR'
  let hint = 'KATHMANDU VALLEY'
  if (KTM_VALLEY.has(c))      { zone = 'SAME';  hint = 'KATHMANDU VALLEY' }
  else if (TERAI_HINT.has(c)) { zone = 'TERAI'; hint = 'BIRATNAGAR' }
  else if (MID_HINT.has(c))   { zone = 'MID';   hint = 'POKHARA' }
  return { charge: STANDARD_RATE[zone], zone, branchHint: hint }
}

function etaFor(branchOrZone: string, branchAreas: string[] = [], cityArea = ''): number {
  // Combine every signal we have about the destination — branch name plus its
  // coverage area list plus the customer's typed city — so a branch named
  // "Capital" with area ["Kathmandu", "Lalitpur"] still resolves to SAME.
  const haystack = [branchOrZone, ...branchAreas, cityArea].join(' ').toLowerCase()
  const compact  = haystack.replace(/\s+/g, '')
  if (/kathmandu|lalitpur|bhaktapur|kavre|sindhupalchok|nuwakot|kirtipur|gokarneshwar|budhanilkantha/.test(haystack)) return ETA_SECS.SAME
  if (/pokhara|chitwan|kaski|bharatpur/.test(haystack))                                                                return ETA_SECS.MID
  for (const t of TERAI_HINT) if (compact.includes(t))                                                                 return ETA_SECS.TERAI
  return ETA_SECS.FAR
}

function option(o: { zoneLabel: string; branchName: string; charge: number; surge: number; branchAreas: string[]; toCity: string; estimated: boolean }): PndServiceOption {
  // ETA bands (seconds) — PnD doesn't return ETA from rate endpoint; we infer
  // from branch (KTM Valley = same-day, Terai/Mid = 1-2d, Far = 3d).
  return {
    id: `pnd-standard-${normPndKey(o.zoneLabel)}`,
    provider: 'PICKNDROP',
    name: 'Pick & Drop',
    type: 'STANDARD',
    charge: o.charge,
    charge_after_discount: o.charge,
    discount: 0,
    dropoff_eta: etaFor(o.zoneLabel, o.branchAreas, o.toCity),
    distance: 0,
    zone: o.zoneLabel,
    estimated: o.estimated,
    meta: { destinationBranch: o.branchName, surgePrice: o.surge, basePrice: o.charge },
  }
}

/** The option for a live Pick & Drop rate (the customer pays the base; surge is reported only). */
export function livePndOption(o: { branchName: string; branchAreas: string[]; toCity: string; charge: number; surge: number }): PndServiceOption {
  return option({ ...o, zoneLabel: o.branchName, estimated: false })
}

/**
 * The hand-tuned table option used when the live rate or branch lookup fails. Always estimated.
 * `branchAreas` (of a branch that matched before the rate call failed) only feeds the ETA band.
 */
export function fallbackPndOption(toCity: string, branchAreas: string[] = []): PndServiceOption {
  const fb = fallbackRate(toCity)
  return option({ zoneLabel: fb.zone, branchName: fb.branchHint, charge: fb.charge, surge: 0, branchAreas, toCity, estimated: true })
}

/** The shape assign-delivery has always returned: `estimated` is shown in meta, and only when true. */
export function legacyPndOption(o: PndServiceOption) {
  const { estimated, ...rest } = o
  return estimated ? { ...rest, meta: { ...rest.meta, estimated: true } } : rest
}
