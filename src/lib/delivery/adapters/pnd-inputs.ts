// What the Pick & Drop adapter hands calculatePndRates for a Destination:
// the city, the address atoms for branch matching, and location/city_area.
// Pure (relative imports only) so node --test can check it.
//
// Three cases, each matching the route that used to call calculatePndRates:
//   • cityOnly (estimate): no atoms, so calculatePndRates uses the single-string
//     branch lookup on the city alone; no location or city_area.
//   • parts present (coverage): province, district, municipality, ward, street,
//     tole, landmark, in that order, non-empty only; location = street,
//     city_area = tole (or the chosen area).
//   • neither: the pieces of the free-text address, split by `textAtoms`
//     (the adapter passes addressAtoms from pndBranchMatch.ts; it is a parameter
//     because a .ts value import would need allowImportingTsExtensions).

import type { Destination } from '../types'

const clean = (s: unknown): string | undefined => (typeof s === 'string' && s.trim() ? s.trim() : undefined)

export interface PndQuoteInputs {
  toCity: string
  destinationBranchOverride?: string
  /** Undefined means: match on the city alone. */
  destinationAtoms?: string[]
  location?: string
  cityArea?: string
}

export function pndQuoteInputs(dest: Destination, textAtoms: (text: string) => string[]): PndQuoteInputs {
  const toCity = dest.district ?? dest.municipality ?? 'Kathmandu'
  const destinationBranchOverride = clean(dest.pnd?.branch)

  if (dest.cityOnly) return { toCity, destinationBranchOverride }

  const p = dest.parts
  const destinationAtoms = p
    ? [p.province, dest.district, dest.municipality, p.ward, p.street, p.tole, p.landmark]
        .filter((s): s is string => typeof s === 'string' && !!s.trim())
    : textAtoms(dest.text)

  return {
    toCity,
    destinationBranchOverride,
    destinationAtoms,
    // Per PnD spec: location = street/road, city_area = tole
    location: clean(p?.street),
    cityArea: clean(dest.pnd?.area) ?? clean(p?.tole),
  }
}
