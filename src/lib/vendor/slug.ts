// A shop's slug: its permanent, public handle (the seller page address in a later piece).
// Pure and import-free.

/** Words a shop may not take: site routes, and the platform's own two shops. */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  'admin', 'vendor', 'api', 'sell', 'shop', 'shops', 'cart', 'checkout', 'login', 'register',
  'account', 'products', 'invite', 'trendwave', 'balapasa',
])

const MAX = 40
const MIN = 3

/** A unique slug for a shop name: a-z, 0-9 and hyphens, 3 to 40 characters. */
export function shopSlug(name: string, taken: (slug: string) => boolean): string {
  let base = name.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, MAX).replace(/-+$/, '')
  if (base.length < MIN) base = base ? `${base}-shop` : 'shop'

  if (!RESERVED_SLUGS.has(base) && !taken(base)) return base
  for (let n = 2; ; n++) {
    const suffix = `-${n}`
    const candidate = base.slice(0, MAX - suffix.length).replace(/-+$/, '') + suffix
    if (!RESERVED_SLUGS.has(candidate) && !taken(candidate)) return candidate
  }
}

/**
 * What is wrong with a shop name, or null. The name is printed on public pages and in their
 * structured data; those escape it, and it is refused here as well.
 */
export function shopNameProblem(name: string): string | null {
  if (name.length < 2) return 'Give the shop a name'
  if (/[<>]/.test(name)) return 'A shop name cannot contain < or >'
  return null
}
