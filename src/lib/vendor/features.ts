// Per-shop feature switches: which named features an admin has turned on for a shop. Pure and
// import-free, like access.ts: the rules live here, the database reads and writes live elsewhere.

export type FeatureKey =
  | 'products.edit' | 'products.autopublish'
  | 'daraz.clone' | 'daraz.publish'
  | 'pos' | 'stock' | 'books'
  | 'site.subdomain' | 'site.domain'

export type FeatureGroup = 'Catalog' | 'Daraz' | 'Selling tools' | 'Website'

export interface FeatureDef {
  key: FeatureKey
  group: FeatureGroup
  label: string
  /** One line for the admin switch screen. */
  forAdmin: string
  /** One line for the seller, shown beside the feature. */
  forSeller: string
  /** Must be on before this one can be switched on; switching it off switches this one off. */
  dependsOn: FeatureKey | null
  /** False until the feature itself exists. An unbuilt feature cannot be switched on. */
  built: boolean
}

export const LOCKED_SENTENCE = 'Not switched on for this shop. Ask Bala Pasa to turn it on.'

export const FEATURES: readonly FeatureDef[] = [
  {
    key: 'products.edit', group: 'Catalog', label: 'Product editor',
    forAdmin: 'Lets the shop create and change its own products.',
    forSeller: 'Create and change the products of this shop.',
    dependsOn: null, built: false,
  },
  {
    key: 'products.autopublish', group: 'Catalog', label: 'Publish without review',
    forAdmin: 'New and changed products go live without waiting for a check.',
    forSeller: 'Your products go live as soon as you save them.',
    dependsOn: 'products.edit', built: false,
  },
  {
    key: 'daraz.clone', group: 'Daraz', label: 'Clone to another Daraz shop',
    forAdmin: 'Lets the shop copy its Daraz products to another Daraz shop it owns.',
    forSeller: 'Copy your products from one Daraz shop to another.',
    dependsOn: null, built: false,
  },
  {
    key: 'daraz.publish', group: 'Daraz', label: 'Send products to Daraz',
    forAdmin: 'Lets the shop send products from the editor to its Daraz shop.',
    forSeller: 'Send your products to your Daraz shop.',
    dependsOn: 'products.edit', built: false,
  },
  {
    key: 'pos', group: 'Selling tools', label: 'Counter sales (POS)',
    forAdmin: 'Gives the shop a till for sales made in person.',
    forSeller: 'Record sales made in person at your counter.',
    dependsOn: 'products.edit', built: false,
  },
  {
    key: 'stock', group: 'Selling tools', label: 'Stock control',
    forAdmin: 'Lets the shop count and adjust its stock.',
    forSeller: 'Count and adjust the stock you hold.',
    dependsOn: 'products.edit', built: false,
  },
  {
    key: 'books', group: 'Selling tools', label: 'Expenses and invoices',
    forAdmin: 'Lets the shop keep expenses and issue invoices.',
    forSeller: 'Keep your expenses and issue invoices.',
    dependsOn: null, built: false,
  },
  {
    key: 'site.subdomain', group: 'Website', label: 'Own website address',
    forAdmin: 'Gives the shop its own address under the Bala Pasa domain.',
    forSeller: 'Get your own website address.',
    dependsOn: null, built: false,
  },
  {
    key: 'site.domain', group: 'Website', label: 'Own domain',
    forAdmin: 'Lets the shop serve its website from a domain it owns.',
    forSeller: 'Use a domain you own for your website.',
    dependsOn: 'site.subdomain', built: false,
  },
]

const KEYS: ReadonlySet<string> = new Set(FEATURES.map(f => f.key))
const DEF = new Map<FeatureKey, FeatureDef>(FEATURES.map(f => [f.key, f]))

export function isFeatureKey(v: unknown): v is FeatureKey {
  return typeof v === 'string' && KEYS.has(v)
}

export type FeaturePlan =
  | { ok: true; writes: { key: FeatureKey; enabled: boolean }[] }
  | { ok: false; error: string }

/**
 * What to write to move one feature on or off, given the keys now on. Switching on is refused
 * for a feature that is not built, or whose dependency is not on. Switching off is always
 * allowed and also switches off, transitively, every dependent that is on. Already in the asked
 * state is an empty plan. opts.built replaces the list's flag (for tests while nothing is built).
 */
export function planChange(
  on: ReadonlySet<FeatureKey>,
  key: unknown,
  enabled: unknown,
  opts?: { built?: (key: FeatureKey) => boolean },
): FeaturePlan {
  if (!isFeatureKey(key)) return { ok: false, error: 'Unknown feature.' }
  if (typeof enabled !== 'boolean') return { ok: false, error: 'Say whether to switch it on or off.' }
  const def = DEF.get(key)!
  if (on.has(key) === enabled) return { ok: true, writes: [] }

  if (enabled) {
    const isBuilt = opts?.built ?? ((k: FeatureKey) => DEF.get(k)!.built)
    if (!isBuilt(key)) return { ok: false, error: `${def.label} is not built yet.` }
    if (def.dependsOn && !on.has(def.dependsOn)) {
      return { ok: false, error: `${def.label} needs ${DEF.get(def.dependsOn)!.label} switched on first.` }
    }
    return { ok: true, writes: [{ key, enabled: true }] }
  }

  const writes: { key: FeatureKey; enabled: boolean }[] = [{ key, enabled: false }]
  const off = new Set<FeatureKey>([key])
  for (let grew = true; grew;) {
    grew = false
    for (const f of FEATURES) {
      if (f.dependsOn && off.has(f.dependsOn) && !off.has(f.key) && on.has(f.key)) {
        off.add(f.key)
        writes.push({ key: f.key, enabled: false })
        grew = true
      }
    }
  }
  return { ok: true, writes }
}

/**
 * What a shop can really use: a row must be enabled and not paused, and the shop must not be
 * banned or archived. A paused shop keeps its features. Keys the list does not know are ignored.
 */
export function effectiveFeatures(
  rows: { key: string; enabled: boolean; pausedReason?: string | null }[],
  shop: { status: string; bannedAt: Date | null },
): Record<FeatureKey, boolean> {
  const out = Object.fromEntries(FEATURES.map(f => [f.key, false])) as Record<FeatureKey, boolean>
  if (shop.bannedAt != null || shop.status === 'ARCHIVED') return out
  for (const r of rows) {
    if (isFeatureKey(r.key) && r.enabled && !r.pausedReason) out[r.key] = true
  }
  return out
}
