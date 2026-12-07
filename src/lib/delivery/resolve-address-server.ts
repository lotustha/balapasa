// Server side of the address resolver: loads the lists resolveAddressWith matches against
// (Pick & Drop branches of the house account, active Hello Service cities, the Nepal
// districts) and folds in a map pin when one is given.

import { prisma } from '@/lib/prisma'
import { getBranches } from '@/lib/pickndrop'
import { NEPAL_PROVINCES } from '@/data/nepal-addresses'
import { HSN_CITY_DISTRICT } from '@/data/hsn-districts'
import { isInValleyCoords } from '@/lib/delivery-zone'
import { geocodeReverse } from '@/lib/geocode'
import { normPnd, matchBranchForAddress } from '@/lib/pndBranchMatch'
import { resolveAddressWith, type HsnCityLite, type Resolved } from './resolve-address'

const HSN_TTL_MS = 60_000
let hsnCache: { at: number; cities: HsnCityLite[] } | null = null

async function activeHsnCities(): Promise<HsnCityLite[]> {
  if (hsnCache && Date.now() - hsnCache.at < HSN_TTL_MS) return hsnCache.cities
  try {
    const rows = await prisma.hsnCity.findMany({
      where: { isActive: true },
      select: { id: true, name: true, nearbyLocations: true, inValley: true },
    })
    const cities = rows.map(r => ({ ...r, district: HSN_CITY_DISTRICT[r.id] ?? null }))
    hsnCache = { at: Date.now(), cities }
    return cities
  } catch {
    // No database: resolve without Hello Service cities (the last good list if there is one).
    return hsnCache?.cities ?? []
  }
}

/**
 * Resolve a free-text address. A pin sets the valley flag from its coordinates and adds the
 * reverse-geocoded place names as extra tokens (a geocoder failure is ignored). `pick` is a
 * candidate id from an earlier answer.
 */
export async function resolveAddress(
  text: string,
  pin?: { lat: number; lng: number },
  pick?: string,
): Promise<Resolved> {
  const [pndBranches, hsnCities] = await Promise.all([getBranches(), activeHsnCities()])

  const p = pin && Number.isFinite(pin.lat) && Number.isFinite(pin.lng) ? { lat: pin.lat, lng: pin.lng } : undefined
  let extraTokens: string[] | undefined
  if (p) {
    try {
      const g = await geocodeReverse({ lat: p.lat, lon: p.lng })
      if (g) extraTokens = [g.neighbourhood, g.suburb, g.road, g.city, g.district].filter((s): s is string => !!s && !!s.trim())
    } catch {
      // ignored: the text alone still resolves
    }
  }

  const r = resolveAddressWith(
    { provinces: NEPAL_PROVINCES, pndBranches, hsnCities },
    text,
    { inValley: p ? isInValleyCoords(p.lat, p.lng) : undefined, extraTokens, pick },
    { normPnd, matchBranchForAddress },
  )
  if (!p) return r
  const withPin = <T extends { lat?: number; lng?: number }>(d: T): T => ({ ...d, lat: p.lat, lng: p.lng })
  return { ...r, dest: withPin(r.dest), candidates: r.candidates.map(c => ({ ...c, dest: withPin(c.dest) })) }
}
