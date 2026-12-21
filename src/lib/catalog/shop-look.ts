// Every rule about a shop's appearance: its store page template, its colour, its own uploaded
// pictures, what a save may change, and which blocks a store page draws. Import-free, so it is
// tested with plain values (shop-look.test.mjs) and runs on the server and in the browser alike.

export type ShopTemplate = 'modern' | 'classic' | 'market' | 'editorial'
export type ShopImageKind = 'logo' | 'banner'

/**
 * The four store page templates, in the order the vendor panel offers them. The first is the default.
 * They are the four designs the owner made in Google Stitch (2026-12-21). The old values (front,
 * catalogue, collections, deals) are no longer offered; a shop still storing one reads as Modern.
 */
export const SHOP_TEMPLATES: readonly { value: ShopTemplate; label: string; hint: string; usesCover: boolean }[] = [
  { value: 'modern',    label: 'Modern',    hint: 'A photo cover with your shop card on top, then rows of popular products, deals, categories and new products.', usesCover: true },
  { value: 'classic',   label: 'Classic',   hint: 'A cover band, your shop details, then popular products, a deals band, category tiles and new products.', usesCover: true },
  { value: 'market',    label: 'Market',    hint: 'A compact coloured header and quick filters, a bold deals band, then rows of products. For busy shops.', usesCover: false },
  { value: 'editorial', label: 'Editorial', hint: 'A split cover with your headline, a side menu of your categories, then sections of products.', usesCover: true },
]

/**
 * The nine shop colours, each at least 5:1 against white. A shop's colour is only ever a fill
 * (awning, letter mark, the tint of a cover with no photo), never text on a surface.
 */
export const SHOP_ACCENTS: readonly { name: string; label: string; hex: string }[] = [
  { name: 'forest', label: 'Forest', hex: '#15803D' },
  { name: 'teal',   label: 'Teal',   hex: '#0F766E' },
  { name: 'ocean',  label: 'Ocean',  hex: '#1D4ED8' },
  { name: 'indigo', label: 'Indigo', hex: '#4338CA' },
  { name: 'plum',   label: 'Plum',   hex: '#7E22CE' },
  { name: 'berry',  label: 'Berry',  hex: '#BE185D' },
  { name: 'brick',  label: 'Brick',  hex: '#B91C1C' },
  { name: 'clay',   label: 'Clay',   hex: '#9A3412' },
  { name: 'slate',  label: 'Slate',  hex: '#334155' },
]

const accentNamed = (name: unknown) => (typeof name === 'string' ? SHOP_ACCENTS.find(a => a.name === name) : undefined)

/** The colour of a shop that chose none: one of the nine, the same every time for one slug (FNV-1a). */
export function defaultAccent(slug: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return SHOP_ACCENTS[h % SHOP_ACCENTS.length].name
}

/** The hex of a shop's colour: the one it chose, else the one its slug gives. */
export function shopAccentHex(accent: string | null | undefined, slug: string): string {
  return (accentNamed(accent) ?? accentNamed(defaultAccent(slug)) ?? SHOP_ACCENTS[0]).hex
}

/** The template a shop that chose none gets: the first in the list. */
export const DEFAULT_TEMPLATE: ShopTemplate = SHOP_TEMPLATES[0].value

/** The template a stored value names; null and anything unknown (the old names too) are Modern. */
export function shopTemplate(raw: string | null | undefined): ShopTemplate {
  return SHOP_TEMPLATES.find(t => t.value === raw)?.value ?? DEFAULT_TEMPLATE
}

/** The cover photo's hint on the Appearance screen: the templates that draw a cover, by name. */
export function coverUsedBy(): string {
  const names = SHOP_TEMPLATES.filter(t => t.usesCover).map(t => t.label)
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names.join('')
  return `Used by the ${list} templates.`
}

/**
 * Whether a shop's look differs from what it would get with nothing chosen: one of the other
 * templates, or one of the named colours. An old or unknown stored value is drawn as the default,
 * so it is not a choice to reset (lookSummary says the same).
 */
export function lookIsCustom(pageTemplate: string | null | undefined, accent: string | null | undefined): boolean {
  const known = SHOP_TEMPLATES.some(t => t.value === pageTemplate)
  return (known && pageTemplate !== DEFAULT_TEMPLATE) || accentNamed(accent) !== undefined
}

/** The admin's one-line summary of a shop's look: the template shoppers see and its colour. */
export function lookSummary(pageTemplate: string | null | undefined, accent: string | null | undefined): string {
  const label = SHOP_TEMPLATES.find(t => t.value === shopTemplate(pageTemplate))?.label ?? SHOP_TEMPLATES[0].label
  const chosen = accentNamed(accent)
  return `${label} template, ${chosen ? `in ${chosen.label}` : 'in the colour its name gives it'}.`
}

/**
 * The address, when it is a picture this site made for this shop and this kind:
 * /uploads/images/shop-<shopId>-<kind>-<lower-case letters and digits>.webp. Anything else is
 * null, so a save can never point a shop at an outside address or at another shop's file.
 * Shop ids are cuids (lower-case letters and digits); any other id matches nothing.
 */
export function ownUpload(shopId: string, kind: ShopImageKind, url: unknown): string | null {
  if (typeof url !== 'string' || !/^[a-z0-9]+$/.test(shopId) || (kind !== 'logo' && kind !== 'banner')) return null
  return new RegExp(`^/uploads/images/shop-${shopId}-${kind}-[a-z0-9]+\\.webp$`).test(url) ? url : null
}

export const PICTURE_REFUSAL = 'That picture cannot be used here. Upload it again.'
export const TEMPLATE_REFUSAL = 'Choose one of the four store page templates.'
export const ACCENT_REFUSAL = 'Choose one of the nine colours.'
export const THEME_REFUSAL = "Choose one of the six themes, or the site's look."

/**
 * A shop's own theme: one of the site's six presets (src/lib/theme/presets.ts, kept in step by a
 * test). It re-skins the shop's store page only (colours, font, corners), never the site's header
 * and footer. Null is "follow the site's theme".
 */
export const SHOP_THEMES = [
  { value: 'aurora', label: 'Aurora' },
  { value: 'bazaar', label: 'Bazaar' },
  { value: 'atelier', label: 'Atelier' },
  { value: 'midnight', label: 'Midnight' },
  { value: 'bloom', label: 'Bloom' },
  { value: 'bolt', label: 'Bolt' },
] as const
export type ShopTheme = typeof SHOP_THEMES[number]['value']

/** The theme of that name, or null for anything else (an empty or unknown name, a non-string). */
export function shopThemeNamed(v: unknown): ShopTheme | null {
  return typeof v === 'string' ? (SHOP_THEMES.find(t => t.value === v)?.value ?? null) : null
}

export interface AppearanceData { logo?: string | null; banner?: string | null; pageTemplate?: ShopTemplate; accent?: string; themePreset?: ShopTheme | null }

/**
 * What a seller's save may change. Unknown keys are ignored; `null` for logo or banner removes
 * it; one bad field refuses the whole save, so nothing is half written.
 */
export function cleanAppearance(shopId: string, input: unknown): { ok: true; data: AppearanceData } | { ok: false; error: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'Nothing to save.' }
  const raw = input as Record<string, unknown>
  const data: AppearanceData = {}
  for (const kind of ['logo', 'banner'] as const) {
    if (raw[kind] === undefined) continue
    if (raw[kind] === null) { data[kind] = null; continue }
    const url = ownUpload(shopId, kind, raw[kind])
    if (!url) return { ok: false, error: PICTURE_REFUSAL }
    data[kind] = url
  }
  if (raw.pageTemplate !== undefined) {
    const t = SHOP_TEMPLATES.find(x => x.value === raw.pageTemplate)
    if (!t) return { ok: false, error: TEMPLATE_REFUSAL }
    data.pageTemplate = t.value
  }
  if (raw.accent !== undefined) {
    const a = accentNamed(raw.accent)
    if (!a) return { ok: false, error: ACCENT_REFUSAL }
    data.accent = a.name
  }
  if (raw.themePreset !== undefined) {
    if (raw.themePreset === null) data.themePreset = null
    else {
      const t = shopThemeNamed(raw.themePreset)
      if (!t) return { ok: false, error: THEME_REFUSAL }
      data.themePreset = t
    }
  }
  return { ok: true, data }
}

// ── The seller's form and preview (vendor panel, Shop appearance) ────────────

/** The four values of the Shop appearance form. `accent` null is "the colour the slug gives". */
export interface LookForm { pageTemplate: ShopTemplate; accent: string | null; logo: string | null; banner: string | null; themePreset?: ShopTheme | null }

/** The seller's preview of their store page with the form's unsaved values. Empty means none. */
export function previewHref(shopId: string, f: LookForm): string {
  const q = new URLSearchParams({ template: f.pageTemplate, accent: f.accent ?? '', logo: f.logo ?? '', banner: f.banner ?? '', theme: f.themePreset ?? '' })
  return `/vendor/shops/${encodeURIComponent(shopId)}/appearance/preview?${q.toString()}`
}

/**
 * The look the preview draws, from its address. Each value passes the same rule as a save; a
 * missing or refused value is the saved one, so a hand-edited address can never show another
 * shop's file or an outside picture (a saved outside logo is shown because it is the saved one).
 */
export function previewLook(shopId: string, query: Record<string, string | undefined>, saved: LookForm):
  { template: ShopTemplate; accent: string | null; logo: string | null; banner: string | null; themePreset: ShopTheme | null } {
  const one = (key: string, value: unknown) => {
    const r = cleanAppearance(shopId, { [key]: value })
    return r.ok ? r.data : null
  }
  const pic = (kind: ShopImageKind) => {
    const raw = query[kind]
    if (raw === undefined) return saved[kind]
    if (raw === '') return null
    const d = one(kind, raw)
    return d ? (d[kind] ?? null) : saved[kind]
  }
  const t = query.template === undefined ? undefined : one('pageTemplate', query.template)?.pageTemplate
  const accentRaw = query.accent
  const accent = accentRaw === undefined ? saved.accent
    : accentRaw === '' ? null
      : (one('accent', accentRaw)?.accent ?? saved.accent)
  const savedTheme = saved.themePreset ?? null
  const themePreset = query.theme === undefined ? savedTheme
    : query.theme === '' ? null
      : (shopThemeNamed(query.theme) ?? savedTheme)
  return { template: t ?? saved.pageTemplate, accent, logo: pic('logo'), banner: pic('banner'), themePreset }
}

/** Whether the form differs from what is saved. */
export function lookChanged(saved: LookForm, form: LookForm): boolean {
  return Object.keys(lookPatch(saved, form)).length > 0
}

/** The body of a save: only the values that changed. A colour is sent only once one is chosen. */
export function lookPatch(saved: LookForm, form: LookForm): Partial<LookForm> {
  const out: Partial<LookForm> = {}
  if (form.logo !== saved.logo) out.logo = form.logo
  if (form.banner !== saved.banner) out.banner = form.banner
  if (form.pageTemplate !== saved.pageTemplate) out.pageTemplate = form.pageTemplate
  if (form.accent !== saved.accent && typeof form.accent === 'string') out.accent = form.accent
  if ((form.themePreset ?? null) !== (saved.themePreset ?? null)) out.themePreset = form.themePreset ?? null
  return out
}

// ── The mark ─────────────────────────────────────────────────────────────────

/** The five sizes of a shop's mark, in px: card line, cart groups, rows, tiles, store header. */
export const MARK_SIZES = [18, 32, 44, 56, 80] as const
export type MarkSize = (typeof MARK_SIZES)[number]

/**
 * What a shop's mark shows at a size. At 18px (the card's "Sold by" line) only a logo that is a
 * file of this site is drawn: one small optimised picture per shop, cached across every card; an
 * outside logo stays the two letters there, so no card asks another host. From 32px a file of this site
 * is drawn as a local picture, an https address as an outside one, and anything else (none, a
 * protocol-relative or plain-http address, data:) as the two letters.
 */
export function markFace(logo: string | null | undefined, size: number): 'letters' | 'local' | 'remote' {
  if (typeof logo !== 'string' || !logo) return 'letters'
  if (logo.startsWith('/') && !logo.startsWith('//')) return 'local'
  if (size <= 18) return 'letters'
  return /^https:\/\//i.test(logo) ? 'remote' : 'letters'
}

export type StoreBlock =
  | 'cover' | 'tint' | 'head-overlap' | 'head-band' | 'head-compact' | 'head-split' | 'notice'
  | 'tools' | 'filters' | 'chips' | 'rail' | 'best' | 'deals' | 'categories' | 'new' | 'grid' | 'pager' | 'empty'

/**
 * Each design's header: Modern's shop card overlapping the cover, Classic's details on a band
 * under the cover, Market's compact coloured header, Editorial's split cover.
 */
const HEADS: Record<ShopTemplate, StoreBlock> = {
  modern: 'head-overlap', classic: 'head-band', market: 'head-compact', editorial: 'head-split',
}

/**
 * What every page of a design keeps, before and after its sections: in-shop search (tools),
 * Market's quick filters and sort, Editorial's side rail of categories (its category filter
 * from 1024px; under it the chips stand in, drawn for phones only), then the full grid and its pages.
 */
const LEAD: Record<ShopTemplate, StoreBlock[]> = {
  modern: ['tools'], classic: ['tools'], market: ['tools', 'filters'], editorial: ['rail', 'tools'],
}
const TAIL: Record<ShopTemplate, StoreBlock[]> = {
  modern: ['chips', 'grid', 'pager'], classic: ['chips', 'grid', 'pager'], market: ['chips', 'grid', 'pager'], editorial: ['chips', 'grid', 'pager'],
}

/** A shop needs this many products for any section: fewer, and the grid alone shows them all. */
export const SECTIONS_FROM = 5
/** New in store needs this many, so it is not the popular row again. */
export const NEW_FROM = 10
/** The deals band needs this many products on sale, so it is never half empty. */
export const DEALS_FROM = 3
/** The categories section needs this many categories. */
export const CATEGORIES_FROM = 2

/**
 * The blocks of a store page, in order. All four designs share the same sections (popular products,
 * the deals band, categories, new in store); each template draws them in its own style.
 *  - `filtered`: the address carries q, category, an explicit sort, or a page above 1.
 *  - `products`: the shop's visible products, unfiltered (0 is an empty shop).
 *  - `onSale`: of those, how many have a live sale.
 *  - `categories`: how many categories hold the shop's products.
 * Every result has exactly one header; a closed shop's notice comes straight after it; the cover
 * (or, with no photo, the tint band) belongs to the header of every design but Market, and only on
 * an unfiltered page. The header, cover and notice are placed by StoreFront; a template is handed
 * the body blocks only.
 */
export function storeBlocks(v: {
  template: ShopTemplate | string | null; hasBanner: boolean; closed: boolean; filtered: boolean; products: number; onSale: number; categories: number
}): StoreBlock[] {
  const template = shopTemplate(v.template)
  const blocks: StoreBlock[] = []
  const usesCover = SHOP_TEMPLATES.find(t => t.value === template)?.usesCover ?? false
  if (usesCover && !v.filtered) blocks.push(v.hasBanner ? 'cover' : 'tint')
  blocks.push(HEADS[template])
  if (v.closed) blocks.push('notice')
  if (!(v.products > 0)) return [...blocks, 'empty']
  const sections: StoreBlock[] = []
  if (!v.filtered && v.products >= SECTIONS_FROM) {
    sections.push('best')
    if (v.onSale >= DEALS_FROM) sections.push('deals')
    if (v.categories >= CATEGORIES_FROM) sections.push('categories')
    if (v.products >= NEW_FROM) sections.push('new')
  }
  return [...blocks, ...LEAD[template], ...sections, ...TAIL[template]]
}
