// The admin product edit page's variants: loading the saved ones into the editor, matching
// rows when the options change, and turning a save into updates, creates and deletes so a
// variant keeps its id, its Daraz ids, its picture and its active flag. Pure: no imports.

export interface VOption { name: string; values: string[] }
export interface VVariant {
  /** The saved row's id; a row the admin added has none. */
  id?:     string
  title:   string
  options: Record<string, string>
  sku:     string
  price:   string
  stock:   string
  image:   string
  /** False for a variant hidden on the shop. Missing means true. */
  isActive?: boolean
}

/** A saved option as GET /api/products/[id] sends it. */
export interface SavedOption { name: string; values: string[]; position?: number | null }
/** A saved variant as GET /api/products/[id] sends it (inactive ones included). */
export interface SavedVariant {
  id: string
  title: string
  sku?: string | null
  price?: number | null
  stock?: number | null
  image?: string | null
  options?: unknown
  isActive?: boolean | null
  createdAt?: string | Date | null
}

function optionsMap(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v != null) out[k] = String(v)
  }
  return out
}

const time = (v: SavedVariant['createdAt']) => (v ? new Date(v).getTime() || 0 : 0)

/**
 * The editor's starting state: the saved options in position order and exactly the saved
 * variants, oldest first. Saved variants without any saved option rows get options built from
 * the variants' own values, so the editor has something to show and regenerate from;
 * `optionsDerived` says so, and a save that left them unchanged should not write them.
 */
export function seedVariants(
  options: SavedOption[] | null | undefined,
  variants: SavedVariant[] | null | undefined,
): { options: VOption[]; variants: VVariant[]; optionsDerived: boolean } {
  const savedVariants = [...(variants ?? [])]
    .sort((a, b) => time(a.createdAt) - time(b.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((v): VVariant => ({
      id:       v.id,
      title:    v.title ?? '',
      options:  optionsMap(v.options),
      sku:      v.sku ?? '',
      price:    v.price != null ? String(v.price) : '',
      stock:    String(v.stock ?? 0),
      image:    v.image ?? '',
      isActive: v.isActive !== false,
    }))

  let seededOptions: VOption[] = [...(options ?? [])]
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
    .map(o => ({ name: o.name, values: [...(o.values ?? [])] }))

  const optionsDerived = !seededOptions.length && savedVariants.length > 0
  if (optionsDerived) {
    const byName = new Map<string, string[]>()
    for (const v of savedVariants) {
      for (const [name, value] of Object.entries(v.options)) {
        const values = byName.get(name) ?? []
        if (!values.includes(value)) values.push(value)
        byName.set(name, values)
      }
    }
    seededOptions = [...byName].map(([name, values]) => ({ name, values }))
  }

  return { options: seededOptions, variants: savedVariants, optionsDerived }
}

/** True when two option lists hold the same names and values in the same order. */
export function sameOptionList(a: VOption[], b: VOption[]): boolean {
  return a.length === b.length && a.every((o, i) =>
    o.name === b[i].name && o.values.length === b[i].values.length && o.values.every((v, j) => v === b[i].values[j]))
}

/** True when two option maps hold the same names and values, in any key order. */
export function sameOptions(a: Record<string, string>, b: Record<string, string>): boolean {
  const ka = Object.keys(a)
  if (ka.length !== Object.keys(b).length) return false
  return ka.every(k => Object.prototype.hasOwnProperty.call(b, k) && b[k] === a[k])
}

/** True when the title is just the option values joined by " / " (in any order). */
function isGeneratedTitle(title: string, options: Record<string, string>): boolean {
  const parts = title.split(' / ').sort()
  const values = Object.values(options).sort()
  return parts.length === values.length && parts.every((p, i) => p === values[i])
}

/** True when the row's option values are exactly these values, whatever the options are called. */
function sameValues(options: Record<string, string>, combo: string[]): boolean {
  const have = Object.values(options).sort()
  const want = [...combo].sort()
  return have.length > 0 && have.length === want.length && have.every((v, i) => v === want[i])
}

/**
 * The variant rows for the current options. Each combination takes a previous row and keeps
 * that row's id, sku, price, stock, picture and active flag; a previous row is used once at
 * most. Rows are matched in three rounds over all combinations, a closer match always first:
 * by the options map, then by title, then by the option values alone, whatever the options are
 * called (an option renamed: a row with a title of its own would otherwise match nothing and
 * be replaced by an empty one). In every round a row shown on the shop wins over a hidden one:
 * the sync leaves a re-listed colour's old row hidden beside the new active row with the same
 * options, and the hidden one must not take the place of the row customers buy.
 * A matched row's own title is kept unless it was only its values joined by " / " (then it
 * follows the new option order). Combinations with no previous row come from `fresh`.
 */
export function regenerateVariants(
  validOptions: VOption[],
  previous: VVariant[],
  fresh: (title: string, options: Record<string, string>, index: number) => VVariant,
): VVariant[] {
  const combos = validOptions.reduce<string[][]>(
    (acc, o) => acc.flatMap(x => o.values.map(y => [...x, y])),
    [[]],
  )
  const titles = combos.map(combo => combo.join(' / '))
  const maps = combos.map(combo => Object.fromEntries(validOptions.map((o, j) => [o.name, combo[j]])) as Record<string, string>)

  const used = new Set<number>()
  const taken = new Map<number, number>()            // combination index -> previous index
  const rounds: ((v: VVariant, i: number) => boolean)[] = [
    (v, i) => sameOptions(v.options, maps[i]),
    (v, i) => v.title === titles[i],
    (v, i) => sameValues(v.options, combos[i]),
  ]
  for (const matches of rounds) {
    combos.forEach((_combo, i) => {
      if (taken.has(i)) return
      const free = (v: VVariant, k: number) => !used.has(k) && matches(v, i)
      let at = previous.findIndex((v, k) => v.isActive !== false && free(v, k))
      if (at < 0) at = previous.findIndex(free)
      if (at < 0) return
      used.add(at)
      taken.set(i, at)
    })
  }

  return combos.map((_combo, i) => {
    const at = taken.get(i)
    if (at === undefined) return fresh(titles[i], maps[i], i)
    const prev = previous[at]
    return {
      ...prev,
      title: isGeneratedTitle(prev.title, prev.options) ? titles[i] : prev.title,
      options: maps[i],
    }
  })
}

/**
 * How many saved variants shown on the shop a save would delete: the active saved rows that are
 * not among the rows being sent (by id, or by a non-empty sku, as planVariantWrites matches
 * them). 0 when the variants are not sent at all (`incoming` undefined: not touched).
 */
export function countDroppedVariants(
  saved: { id?: string; sku?: string | null; isActive?: boolean | null }[],
  incoming: { id?: string | null; sku?: string | null }[] | undefined,
): number {
  if (!incoming) return 0
  const existing = saved.filter((v): v is typeof v & { id: string } => typeof v.id === 'string' && v.id !== '')
    .map(v => ({ id: v.id, sku: v.sku ?? null, isActive: v.isActive !== false }))
  return planVariantWrites(existing, incoming).deleteIds.length
}

export interface ExistingVariantRow { id: string; sku: string | null; isActive: boolean }
export interface IncomingVariant { id?: string | null; sku?: string | null; [key: string]: unknown }

/**
 * A save of the variants section as row writes. An incoming variant updates the saved row with
 * its id, or else the saved row with its (non-empty) sku; a saved row is matched once at most.
 * An id that is not one of `existing` is dropped, so a create never carries an id. Active saved
 * rows matched by nothing are deleted; inactive ones are left alone.
 */
export function planVariantWrites<T extends IncomingVariant>(
  existing: ExistingVariantRow[],
  incoming: T[],
): { update: (Omit<T, 'id'> & { id: string })[]; create: Omit<T, 'id'>[]; deleteIds: string[] } {
  const byId = new Map(existing.map(e => [e.id, e]))
  const matched = new Map<number, string>()          // incoming index -> existing id
  const taken = new Set<string>()

  // Ids first, so a row named by its id is not taken by another row's sku.
  incoming.forEach((v, i) => {
    const id = typeof v.id === 'string' ? v.id : ''
    if (id && byId.has(id) && !taken.has(id)) { matched.set(i, id); taken.add(id) }
  })
  incoming.forEach((v, i) => {
    if (matched.has(i)) return
    const sku = typeof v.sku === 'string' ? v.sku : ''
    if (!sku) return
    const row = existing.find(e => !taken.has(e.id) && e.sku === sku)
    if (row) { matched.set(i, row.id); taken.add(row.id) }
  })

  const update: (Omit<T, 'id'> & { id: string })[] = []
  const create: Omit<T, 'id'>[] = []
  incoming.forEach((v, i) => {
    const { id: _ignored, ...rest } = v
    const id = matched.get(i)
    if (id) update.push({ ...rest, id })
    else create.push(rest)
  })
  const deleteIds = existing.filter(e => e.isActive && !taken.has(e.id)).map(e => e.id)
  return { update, create, deleteIds }
}
