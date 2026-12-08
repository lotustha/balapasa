// Server side of the address resolver: loads the lists resolveAddressWith matches against
// (Pick & Drop branches of the house account, active Hello Service cities, the Nepal
// districts) and folds in a map pin when one is given.
//
// The checkout cannot place an order without this answering, so nothing here may wait on an
// outside server for long: the branch list is bounded in getBranches, the reverse lookup here.

import { prisma } from '@/lib/prisma'
import { getBranches } from '@/lib/pickndrop'
import { getPicknDropConfig } from '@/lib/logistics-config'
import { NEPAL_PROVINCES } from '@/data/nepal-addresses'
import { HSN_CITY_DISTRICT } from '@/data/hsn-districts'
import { HSN_BUNDLED_CITIES } from '@/data/hsn-cities'
import { isInValleyCoords } from '@/lib/delivery-zone'
import { geocodeReverse } from '@/lib/geocode'
import { normPnd, matchBranchForAddress } from '@/lib/pndBranchMatch'
import { canonicalDistrict } from '@/data/nepal-districts'
import { resolveAddressWith, pinIsAt, type HsnCityLite, type Resolved } from './resolve-address'

const HSN_TTL_MS = 60_000
const REVERSE_TIMEOUT_MS = 4_000
let hsnCache: { at: number; cities: HsnCityLite[] } | null = null

/**
 * The cities neighbourhood names are matched against. The hsn_cities table once it has been
 * synced (its active rows); while it is empty or cannot be read, the list bundled in
 * src/data/hsn-cities.ts, so an address like "Kalanki, near Bafal chowk" resolves on a shop
 * that has never synced Hello Service. Hello Service itself is only quoted when its account is on.
 */
async function activeHsnCities(): Promise<HsnCityLite[]> {
  if (hsnCache && Date.now() - hsnCache.at < HSN_TTL_MS) return hsnCache.cities
  try {
    const rows = await prisma.hsnCity.findMany({
      select: { id: true, name: true, nearbyLocations: true, inValley: true, isActive: true },
    })
    const cities: HsnCityLite[] = rows.length === 0
      ? HSN_BUNDLED_CITIES
      : rows.filter(r => r.isActive).map(r => ({
          id: r.id, name: r.name, nearbyLocations: r.nearbyLocations, inValley: r.inValley, district: HSN_CITY_DISTRICT[r.id] ?? null,
        }))
    hsnCache = { at: Date.now(), cities }
    return cities
  } catch (e) {
    // No database: the last good list if there is one, else the bundled one. Said in the log,
    // since a silent empty list would turn most addresses into the flat courier fallback.
    console.error('[resolve-address] hsn_cities could not be read; using', hsnCache ? 'the last list' : 'the bundled list', e instanceof Error ? e.message : e)
    return hsnCache?.cities ?? HSN_BUNDLED_CITIES
  }
}

/** The house Pick & Drop branches; none (and no outside call) while the house account is off. */
async function houseBranches(): Promise<{ branches: Awaited<ReturnType<typeof getBranches>>; unavailable: boolean }> {
  try {
    if (!(await getPicknDropConfig(null)).isActive) return { branches: [], unavailable: false }
    const branches = await getBranches()
    return { branches, unavailable: branches.length === 0 }
  } catch {
    return { branches: [], unavailable: true }
  }
}

/** Place names for a pin. A failure or a slow geocoder is ignored: the text alone still resolves. */
async function pinPlace(p: { lat: number; lng: number }): Promise<{ tokens: string[]; district?: string } | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const lookup = geocodeReverse({ lat: p.lat, lon: p.lng })
    lookup.catch(() => {}) // a late rejection after the timeout must not go unhandled
    const g = await Promise.race([
      lookup,
      new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), REVERSE_TIMEOUT_MS) }),
    ])
    if (!g) return undefined
    return {
      tokens: [g.neighbourhood, g.suburb, g.road, g.city, g.district].filter((s): s is string => !!s && !!s.trim()),
      district: g.district?.trim() || undefined,
    }
  } catch {
    return undefined
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * Resolve a free-text address. A pin sets the valley flag from its coordinates, adds the
 * reverse-geocoded place names as extra tokens and, when its district is a known one, decides
 * the district (a geocoder failure is ignored: the text alone resolves). `pick` is a
 * candidate id from an earlier answer. `pndBranchesUnavailable`: the house Pick & Drop account
 * is on but its branch list could not be read, so no address could match a branch.
 */
export async function resolveAddress(
  text: string,
  pin?: { lat: number; lng: number },
  pick?: string,
): Promise<Resolved & { pndBranchesUnavailable: boolean }> {
  const p = pin && Number.isFinite(pin.lat) && Number.isFinite(pin.lng) ? { lat: pin.lat, lng: pin.lng } : undefined
  const [pnd, hsnCities, place] = await Promise.all([houseBranches(), activeHsnCities(), p ? pinPlace(p) : undefined])

  const r = resolveAddressWith(
    { provinces: NEPAL_PROVINCES, pndBranches: pnd.branches, hsnCities },
    text,
    { inValley: p ? isInValleyCoords(p.lat, p.lng) : undefined, extraTokens: place?.tokens, pinDistrict: place?.district, pick },
    { normPnd, matchBranchForAddress, canonicalDistrict },
  )
  const out = { ...r, pndBranchesUnavailable: pnd.unavailable }
  if (!p) return out
  const withPin = <T extends { lat?: number; lng?: number; district?: string }>(d: T): T => (pinIsAt(d, r.pinDistrict) ? { ...d, lat: p.lat, lng: p.lng } : d)
  return { ...out, dest: withPin(r.dest), candidates: r.candidates.map(c => ({ ...c, dest: withPin(c.dest) })) }
}
