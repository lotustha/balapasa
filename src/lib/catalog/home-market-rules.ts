// The Marketplace home page's small rules, with no imports (home-market-rules.test.mjs). The
// server reads that use them are in home-market.ts.

/**
 * The category rows: for each category, in the order given (best-selling first), its products,
 * cut at `take`; a category with fewer than `min` products is skipped and the next one takes its
 * place, up to `rows` rows.
 */
export function pickCategoryRows<C extends { id: string }, P>(
  categories: readonly C[],
  productsByCategory: ReadonlyMap<string, readonly P[]> | Readonly<Record<string, readonly P[] | undefined>>,
  { rows = 3, min = 4, take = 6 }: { rows?: number; min?: number; take?: number } = {},
): { category: C; products: P[] }[] {
  const listOf = (id: string): readonly P[] => {
    const list = productsByCategory instanceof Map
      ? productsByCategory.get(id)
      : (productsByCategory as Readonly<Record<string, readonly P[] | undefined>>)[id]
    return Array.isArray(list) ? list : []
  }
  const out: { category: C; products: P[] }[] = []
  for (const category of categories) {
    if (out.length >= rows) break
    const list = listOf(category.id)
    if (list.length < min) continue
    out.push({ category, products: list.slice(0, take) })
  }
  return out
}

/** The trending row: the list when it has at least three products, otherwise nothing. */
export function trendingRow<T>(list: readonly T[] | null | undefined): T[] {
  return Array.isArray(list) && list.length >= 3 ? [...list] : []
}

export interface HomeFact { kind: 'pay' | 'free' | 'track'; text: string }

const METHOD_NAMES: Record<string, string> = { COD: 'cash on delivery', ESEWA: 'eSewa', KHALTI: 'Khalti' }

function listWords(words: string[]): string {
  if (words.length <= 1) return words.join('')
  return `${words.slice(0, -1).join(', ')} or ${words[words.length - 1]}`
}

/**
 * The facts strip: how to pay (only the methods that are on, by name), free delivery over the
 * configured amount (left out unless it is a positive number), and where to track an order.
 * Nothing else: no promise the store has not configured.
 */
export function factsFor({ methods, freeOver }: { methods: readonly string[]; freeOver: unknown }): HomeFact[] {
  const facts: HomeFact[] = []
  const names = [...new Set(methods)].map(m => METHOD_NAMES[m]).filter((n): n is string => Boolean(n))
  if (names.length) facts.push({ kind: 'pay', text: `Pay by ${listWords(names)}` })
  const amount = typeof freeOver === 'number' ? freeOver
    : typeof freeOver === 'string' && freeOver.trim() !== '' ? Number(freeOver) : NaN
  if (Number.isFinite(amount) && amount > 0) {
    facts.push({ kind: 'free', text: `Free delivery on orders over NPR ${Math.round(amount).toLocaleString('en-US')}` })
  }
  facts.push({ kind: 'track', text: 'Track your order' })
  return facts
}

/** A picture address: a site path or an https address. Anything else (an emoji, blank) is not one. */
const isPicture = (s: unknown): s is string =>
  typeof s === 'string' && (/^\/[^/]/.test(s.trim()) || /^https:\/\//i.test(s.trim()))

/** A category's picture: its image, else its first preview picture, else null. Never its icon. */
export function categoryPicture(c: { image?: string | null; previewImages?: readonly string[] | null; icon?: string | null }): string | null {
  if (isPicture(c.image)) return c.image.trim()
  const first = (c.previewImages ?? []).find(isPicture)
  return first ? first.trim() : null
}

/**
 * The share of a sale's starting stock that has been bought, in whole percent, for the deal of
 * the day's claimed bar; null (no bar) when the sale has no starting stock to measure against.
 */
export function claimedShare(p: { stock: number; saleInitialStock?: number | null }): number | null {
  const initial = p.saleInitialStock
  if (typeof initial !== 'number' || !Number.isFinite(initial) || initial <= 0) return null
  if (!Number.isFinite(p.stock) || p.stock > initial) return null
  return Math.round(((initial - Math.max(0, p.stock)) / initial) * 100)
}

/** The browser's note that this shopper follows shops, so the home page's followed row holds its place. */
export const FOLLOWS_KEY = 'bp_follows'

interface NoteStore { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }

export const followsNote = {
  read(store: NoteStore | null | undefined): boolean {
    try { return store?.getItem(FOLLOWS_KEY) === '1' } catch { return false }
  },
  write(store: NoteStore | null | undefined, on: boolean): void {
    try {
      if (!store) return
      if (on) store.setItem(FOLLOWS_KEY, '1')
      else store.removeItem(FOLLOWS_KEY)
    } catch { /* private mode: the row simply holds no place */ }
  },
}
