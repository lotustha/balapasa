// Which Hello Service cities count as inside Kathmandu Valley (base price valleyRate).
// Pure: no imports. The districts table (src/data/hsn-districts.ts) is passed in.

const VALLEY_DISTRICTS = new Set(['KATHMANDU', 'LALITPUR', 'BHAKTAPUR'])

/** Upper case, letters and digits only: "Madhyapur Thimi" and "MADHYAPUR-THIMI" match. */
export function normHsnName(s: string): string {
  return String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
}

/** The set `tagInValley` expects, from plain names. Empty names are skipped. */
export function valleyNameSet(names: Iterable<string>): Set<string> {
  const out = new Set<string>()
  for (const n of names) {
    const k = normHsnName(n)
    if (k) out.add(k)
  }
  return out
}

/**
 * A city whose id is in the panel's districts table is in the valley exactly when its district
 * is Kathmandu, Lalitpur or Bhaktapur. A city the table does not know (added later) is in the
 * valley when its normalised name is in `valleyNames`. `nearbyLocations` is not used: too noisy.
 */
export function tagInValley(
  city: { id: number; name: string; nearbyLocations: string | null },
  valleyNames: Set<string>,
  districtById: Record<number, string>,
): boolean {
  const district = districtById[city.id]
  if (district) return VALLEY_DISTRICTS.has(district.toUpperCase())
  return valleyNames.has(normHsnName(city.name))
}
