// Per-shop feature switches: which named features an admin has turned on for a shop. Pure and
// import-free, like access.ts: the rules live here, the database reads and writes live elsewhere
// (features-store.ts), handed to changeShopFeature as a FeatureDb so the steps of a change run
// under node:test without a database.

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
  /** The seller's page for the feature (the shop is added as ?shopId=), or null while it has none. */
  href: string | null
}

export const LOCKED_SENTENCE = 'Not switched on for this shop. Ask Bala Pasa to turn it on.'

export const FEATURES: readonly FeatureDef[] = [
  {
    key: 'products.edit', group: 'Catalog', label: 'Product editor',
    forAdmin: 'Lets the shop create and change its own products.',
    forSeller: 'Create and change the products of this shop.',
    dependsOn: null, built: true, href: '/vendor/products',
  },
  {
    key: 'products.autopublish', group: 'Catalog', label: 'Publish without review',
    forAdmin: 'New and changed products go live without waiting for a check.',
    forSeller: 'Your products go live as soon as you save them.',
    // No page of its own: it changes what a save does in the product editor, whose row links to Products.
    dependsOn: 'products.edit', built: true, href: null,
  },
  {
    key: 'daraz.clone', group: 'Daraz', label: 'Clone to another Daraz shop',
    forAdmin: 'Lets the shop copy its Daraz products to another Daraz shop it owns.',
    forSeller: 'Copy your products from one Daraz shop to another.',
    dependsOn: null, built: false, href: null,
  },
  {
    key: 'daraz.publish', group: 'Daraz', label: 'Send products to Daraz',
    forAdmin: 'Lets the shop send products from the editor to its Daraz shop.',
    forSeller: 'Send your products to your Daraz shop.',
    dependsOn: 'products.edit', built: false, href: null,
  },
  {
    key: 'pos', group: 'Selling tools', label: 'Counter sales (POS)',
    forAdmin: 'Gives the shop a till for sales made in person.',
    forSeller: 'Record sales made in person at your counter.',
    dependsOn: 'products.edit', built: false, href: null,
  },
  {
    key: 'stock', group: 'Selling tools', label: 'Stock control',
    forAdmin: 'Lets the shop count and adjust its stock.',
    forSeller: 'Count and adjust the stock you hold.',
    dependsOn: 'products.edit', built: false, href: null,
  },
  {
    key: 'books', group: 'Selling tools', label: 'Expenses and invoices',
    forAdmin: 'Lets the shop keep expenses and issue invoices.',
    forSeller: 'Keep your expenses and issue invoices.',
    dependsOn: null, built: false, href: null,
  },
  {
    key: 'site.subdomain', group: 'Website', label: 'Own website address',
    forAdmin: 'Gives the shop its own address under the Bala Pasa domain.',
    forSeller: 'Get your own website address.',
    dependsOn: null, built: false, href: null,
  },
  {
    key: 'site.domain', group: 'Website', label: 'Own domain',
    forAdmin: 'Lets the shop serve its website from a domain it owns.',
    forSeller: 'Use a domain you own for your website.',
    dependsOn: 'site.subdomain', built: false, href: null,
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
 * allowed and also switches off, transitively, every dependent that is on: also when the feature
 * itself is already off, so a dependent left on without its dependency is switched off too.
 * Nothing to change is an empty plan. opts.built replaces the list's flag (for tests while
 * nothing is built).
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

  if (enabled) {
    if (on.has(key)) return { ok: true, writes: [] }
    const isBuilt = opts?.built ?? ((k: FeatureKey) => DEF.get(k)!.built)
    if (!isBuilt(key)) return { ok: false, error: `${def.label} is not built yet.` }
    if (def.dependsOn && !on.has(def.dependsOn)) {
      return { ok: false, error: `${def.label} needs ${DEF.get(def.dependsOn)!.label} switched on first.` }
    }
    return { ok: true, writes: [{ key, enabled: true }] }
  }

  const writes: { key: FeatureKey; enabled: boolean }[] = on.has(key) ? [{ key, enabled: false }] : []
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
 * What a shop can really use: a row must be enabled and not paused, the feature it depends on
 * (if any) must itself be usable, and the shop must not be banned or archived. A paused shop
 * keeps its features. Keys the list does not know are ignored.
 */
export function effectiveFeatures(
  rows: { key: string; enabled: boolean; pausedReason?: string | null }[],
  shop: { status: string; bannedAt: Date | null },
): Record<FeatureKey, boolean> {
  const out = Object.fromEntries(FEATURES.map(f => [f.key, false])) as Record<FeatureKey, boolean>
  if (shop.bannedAt != null || shop.status === 'ARCHIVED') return out
  const own = new Set<FeatureKey>()
  for (const r of rows) {
    if (isFeatureKey(r.key) && r.enabled && !r.pausedReason) own.add(r.key)
  }
  // Up the chain of dependencies: every link must have its own row on. The list has no cycle
  // (features.test.mjs holds the dependencies), and the step count stops one written by mistake.
  for (const f of FEATURES) {
    let at: FeatureKey | null = f.key
    let usable = true
    for (let steps = 0; at && usable; steps++) {
      usable = own.has(at) && steps < FEATURES.length
      at = DEF.get(at)!.dependsOn
    }
    out[f.key] = usable
  }
  return out
}

/** The longest note kept with a change. */
export const NOTE_MAX = 500

/** A note as it is stored: trimmed, cut to NOTE_MAX, and null when nothing is left. */
export function cleanNote(note: unknown): string | null {
  return typeof note === 'string' ? note.trim().slice(0, NOTE_MAX).trim() || null : null
}

/** The database as one change needs it, inside one transaction (features-store.ts gives it). */
export interface FeatureDb {
  /** Lock the shop until the transaction ends, so two changes to one shop never plan from the same rows. Null: no such shop. */
  lockShop(shopId: string): Promise<{ status: string; bannedAt: Date | null } | null>
  rows(shopId: string): Promise<{ key: string; enabled: boolean; pausedReason: string | null }[]>
  /** Store one switch and its history row, both stamped `at`. */
  write(w: { shopId: string; key: FeatureKey; enabled: boolean; note: string | null; actorId: string; at: Date }): Promise<void>
}

export type FeatureChangeResult =
  | { ok: true; features: Record<FeatureKey, boolean> }
  | { ok: false; status: 400 | 404 | 503; error: string }

/**
 * One change to a shop's switches: lock the shop, read its rows, plan (planChange) and write.
 * Every write of the plan carries the same actor, note and time, so the history rows of a cascade
 * can be told as one change. A refused plan writes nothing. Answers what the shop can use after.
 */
export async function changeShopFeature(
  db: FeatureDb,
  shopId: string,
  input: { key: unknown; enabled: unknown; note?: unknown },
  actorId: string,
  now: Date,
  opts?: { built?: (key: FeatureKey) => boolean },
): Promise<FeatureChangeResult> {
  const shop = await db.lockShop(shopId)
  if (!shop) return { ok: false, status: 404, error: 'Shop not found' }
  const rows = await db.rows(shopId)
  const on = new Set<FeatureKey>()
  for (const r of rows) if (r.enabled && isFeatureKey(r.key)) on.add(r.key)
  const plan = planChange(on, input.key, input.enabled, opts)
  if (!plan.ok) return { ok: false, status: 400, error: plan.error }

  const note = cleanNote(input.note)
  const after = new Map(rows.map(r => [r.key, { key: r.key, enabled: r.enabled, pausedReason: r.pausedReason }]))
  for (const w of plan.writes) {
    await db.write({ shopId, key: w.key, enabled: w.enabled, note, actorId, at: now })
    after.set(w.key, { key: w.key, enabled: w.enabled, pausedReason: after.get(w.key)?.pausedReason ?? null })
  }
  return { ok: true, features: effectiveFeatures([...after.values()], shop) }
}

export interface ToolRow { key: FeatureKey; label: string; forSeller: string; state: 'on' | 'locked'; href: string | null }

/**
 * The seller's list of tools for one shop, in the order of the list: every built feature, on or
 * locked. A feature that is not built is left out, so while nothing is built the list is empty and
 * the seller sees nothing. A missing entry reads locked. opts.built replaces the list's flag. Each
 * row carries the feature's page (href), which ShopTools links only while the row is on.
 */
export function toolRows(
  features: Partial<Record<FeatureKey, boolean>>,
  opts?: { built?: (key: FeatureKey) => boolean },
): ToolRow[] {
  const isBuilt = opts?.built ?? ((k: FeatureKey) => DEF.get(k)!.built)
  return FEATURES.filter(f => isBuilt(f.key)).map(f => ({
    key: f.key, label: f.label, forSeller: f.forSeller, state: features[f.key] === true ? 'on' : 'locked', href: f.href,
  }))
}
