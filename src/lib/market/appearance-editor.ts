// The admin Appearance editor's small rules: when the preview frame must be reloaded to show
// the edited layout, what the layout-change dialog says, and which preview pages there are.
// No imports, so the tests run in Node.

type Layout = { shell: string; marketHome: readonly string[] }
type FrameReport = { shell?: unknown; marketHome?: unknown; preview?: unknown } | null

/** What makes two themes need different server renders: the shell, and the home order only in Marketplace. */
export function layoutKey(t: Layout): string {
  return t.shell === 'marketplace' ? `marketplace:${t.marketHome.join(',')}` : t.shell
}

function frameKey(frame: FrameReport): string | null {
  if (!frame || typeof frame.shell !== 'string') return null
  if (frame.shell !== 'marketplace') return frame.shell
  if (!Array.isArray(frame.marketHome) || !frame.marketHome.every(s => typeof s === 'string')) return null
  return layoutKey({ shell: frame.shell, marketHome: frame.marketHome })
}

/**
 * What the editor does when the frame reports what the server drew it with ("ready"), or when
 * the edited theme changes:
 *   'post'   the frame shows the edited layout, so the colours are posted to it;
 *   'reload' save the draft, turn the preview on, reload the frame (once per edited layout);
 *   'stuck'  it was reloaded for this edited layout and still differs: say so, do not loop.
 */
export function frameStep(v: { edited: Layout; frame: FrameReport; reloadedFor: string | null }): 'post' | 'reload' | 'stuck' {
  const want = layoutKey(v.edited)
  if (frameKey(v.frame) === want) return 'post'
  return v.reloadedFor === want ? 'stuck' : 'reload'
}

const NAMES: Record<string, string> = { classic: 'Classic', marketplace: 'Marketplace' }
const nameOf = (shell: string) => NAMES[shell] ?? shell

/** The words of the layout guard, from the published shell to the edited one. */
export function layoutDialog(from: string, to: string) {
  const f = nameOf(from)
  const t = nameOf(to)
  return {
    title: `This changes the storefront layout for every shopper to ${t}.`,
    publishLayout: 'Publish layout',
    keepLayout: `Publish colours only, keep ${f}`,
    keptNotice: `Colours published. The ${t} layout is still only your draft.`,
    standing: `Your draft uses ${t}. Shoppers still see ${f}.`,
    goBack: `Go back to ${f} in this draft`,
  }
}

/** A word to search for: the first word of a product name with three letters or more. */
export function searchWord(name: unknown): string {
  if (typeof name !== 'string') return ''
  const word = name.split(/[^\p{L}\p{N}]+/u).find(w => w.length >= 3 && /\p{L}/u.test(w))
  return word ?? ''
}

/** An address no page answers, for the "Not found" preview. */
export const NOT_FOUND_PATH = '/this-page-does-not-exist'

/**
 * The preview's pages, in the spec's order. Search, Product and Store need an address looked up
 * when the editor opens; a page whose address was not found is left out. Store and Shops exist
 * only with the marketplace switch on.
 */
export function previewPages(v: { word: string; product: string | null; store: string | null; marketplace: boolean }): [string, string][] {
  const pages: [string, string][] = [['/', 'Home'], ['/products', 'Shop']]
  if (v.word) pages.push([`/products?search=${encodeURIComponent(v.word)}`, 'Search'])
  if (v.product) pages.push([`/products/${encodeURIComponent(v.product)}`, 'Product'])
  if (v.marketplace && v.store) pages.push([`/shop/${encodeURIComponent(v.store)}`, 'Store'])
  if (v.marketplace) pages.push(['/shops', 'Shops'])
  pages.push(['/deals', 'Deals'], ['/cart', 'Cart'], ['/checkout', 'Checkout'], ['/account', 'Account'], ['/login', 'Sign in'], [NOT_FOUND_PATH, 'Not found'])
  return pages
}

/** What to normalise when a preset is chosen: the preset, with the layout and the Marketplace home kept. */
export function withPreset<T extends { shell: string; marketHome: readonly string[]; marketHomeKnown: readonly string[] }>(current: T, preset: string) {
  return { preset, shell: current.shell, marketHome: current.marketHome, marketHomeKnown: current.marketHomeKnown }
}
