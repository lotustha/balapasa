import { cleanHex } from './color'

// A theme is three independent choices: a 60-30-10 palette, a style (fonts, corners, decoration)
// and a layout (which variant of each storefront block is used). A preset is a named starting
// point for all three; the admin can change any part of it afterwards.

export interface ThemePalette {
  /** 60%: the page background. */
  dominant: string
  /** 30%: cards, panels, menus. */
  secondary: string
  /** 10%: buttons, prices, badges, links. */
  accent: string
}

export const FONT_OPTIONS = {
  modern:    { label: 'Modern',    hint: 'Plus Jakarta Sans + Inter', heading: 'var(--font-jakarta)',  body: 'var(--font-inter)' },
  editorial: { label: 'Editorial', hint: 'Playfair Display + Inter',  heading: 'var(--font-playfair)', body: 'var(--font-inter)' },
  clean:     { label: 'Clean',     hint: 'Inter throughout',          heading: 'var(--font-inter)',    body: 'var(--font-inter)' },
  tech:      { label: 'Tech',      hint: 'IBM Plex Sans throughout',  heading: 'var(--font-plex)',     body: 'var(--font-plex)' },
} as const

export const RADIUS_OPTIONS = {
  sharp: { label: 'Sharp',  scale: 0 },
  soft:  { label: 'Soft',   scale: 0.5 },
  round: { label: 'Round',  scale: 1 },
  pill:  { label: 'Extra round', scale: 1.4 },
} as const

export const DECOR_OPTIONS = {
  aurora: { label: 'Aurora glow', hint: 'Soft colour wash and blurred shapes behind the page' },
  none:   { label: 'Plain',       hint: 'Flat background, nothing behind the content' },
} as const

export const CHROME_OPTIONS = {
  surface: { label: 'Card colour' },
  dominant: { label: 'Background colour' },
  accent:  { label: 'Accent colour' },
  ink:     { label: 'Text colour (strong contrast)' },
} as const

export const LAYOUT_OPTIONS = {
  header: {
    label: 'Header',
    options: {
      floating: { label: 'Floating',  hint: 'Rounded bar that floats over the page' },
      bar:      { label: 'Full bar',  hint: 'Edge-to-edge bar with a wide search box' },
      minimal:  { label: 'Minimal',   hint: 'Thin line, centred name, quiet icons' },
    },
  },
  hero: {
    label: 'Homepage top',
    options: {
      showcase:  { label: 'Showcase',  hint: 'Big animated intro with trending products' },
      banner:    { label: 'Banner',    hint: 'Wide colour banner with one message' },
      editorial: { label: 'Editorial', hint: 'Large headline, lots of space' },
      compact:   { label: 'Compact',   hint: 'One slim strip, products start right away' },
    },
  },
  card: {
    label: 'Product card',
    options: {
      glass:   { label: 'Soft',    hint: 'Rounded card with a floating add button' },
      compact: { label: 'Compact', hint: 'Small and dense, more products per row' },
      minimal: { label: 'Minimal', hint: 'Image first, no box around the text' },
      bold:    { label: 'Bold',    hint: 'Thick outline and a full-width button' },
    },
  },
  grid: {
    label: 'Products per row',
    options: {
      spacious: { label: 'Few (3)',  hint: 'Large pictures' },
      cozy:     { label: 'Normal (4)', hint: 'Balanced' },
      dense:    { label: 'Many (6)', hint: 'Marketplace style' },
    },
  },
  categories: {
    label: 'Categories block',
    options: {
      tiles:   { label: 'Tiles',   hint: 'Cards with a product collage' },
      circles: { label: 'Circles', hint: 'Round pictures in one row' },
      strip:   { label: 'Chips',   hint: 'A simple row of names' },
    },
  },
  footer: {
    label: 'Footer',
    options: {
      classic: { label: 'Classic', hint: 'Light, four columns' },
      dark:    { label: 'Dark',    hint: 'Strong contrast block' },
      minimal: { label: 'Minimal', hint: 'One line of links' },
    },
  },
} as const

export type LayoutKey = keyof typeof LAYOUT_OPTIONS
export type ThemeLayout = { [K in LayoutKey]: keyof (typeof LAYOUT_OPTIONS)[K]['options'] }

export const HOME_SECTIONS = {
  hero:       'Top banner',
  dealOfDay:  'Deal of the day',
  categories: 'Categories',
  newArrivals: 'Newly added',
  featured:   'Featured products',
  deals:      'Flash deals',
  trust:      'Trust bar (delivery, returns, support)',
  newsletter: 'Newsletter sign-up',
  featuredShops: 'Featured shops',
  followedShops: 'From shops you follow',
} as const
export type HomeSection = keyof typeof HOME_SECTIONS
export const DEFAULT_HOME: HomeSection[] = ['hero', 'followedShops', 'dealOfDay', 'categories', 'featuredShops', 'newArrivals', 'featured', 'deals', 'trust', 'newsletter']
/** Every section there is today: what a theme saved now knows about. */
const HOME_KNOWN = Object.keys(HOME_SECTIONS) as HomeSection[]
/** The sections a theme knew when it was saved before it recorded which ones it knew. */
const ORIGINAL_HOME: HomeSection[] = ['hero', 'dealOfDay', 'categories', 'newArrivals', 'featured', 'deals', 'trust', 'newsletter']

/**
 * The storefront layout family. `classic` is the store as it has always been; `marketplace` is
 * the dense multi-shop layout. A theme saved before this choice existed is Classic.
 */
export const SHELL_OPTIONS = {
  classic:     { label: 'Classic',     hint: 'The storefront as it is today, with its own header, hero, card and footer choices' },
  marketplace: { label: 'Marketplace', hint: 'A dense multi-shop layout: search always in view, categories, shop signs' },
} as const
export type Shell = keyof typeof SHELL_OPTIONS

/** The Marketplace layout's homepage sections, in their default order. */
export const MARKET_HOME_SECTIONS = {
  categories:     'Categories (phones and tablets)',
  welcome:        'Welcome block (your hero text, deal of the day)',
  flashDeals:     'Flash deals',
  featuredShops:  'Featured shops',
  followedShops:  'From shops you follow',
  featured:       'Featured products',
  trending:       'Trending now',
  newArrivals:    'New arrivals',
  categoryRows:   'Rows by category',
  recentlyViewed: 'Recently viewed',
  facts:          'Payment and delivery facts',
  sell:           'Sell with us',
} as const
export type MarketSection = keyof typeof MARKET_HOME_SECTIONS
export const DEFAULT_MARKET_HOME: MarketSection[] = Object.keys(MARKET_HOME_SECTIONS) as MarketSection[]
/** Every Marketplace section there is today: what a theme saved now knows about. */
const MARKET_KNOWN = Object.keys(MARKET_HOME_SECTIONS) as MarketSection[]

export interface ThemeConfig {
  preset:  string
  palette: ThemePalette
  font:    keyof typeof FONT_OPTIONS
  radius:  keyof typeof RADIUS_OPTIONS
  decor:   keyof typeof DECOR_OPTIONS
  /** Colour of the header and footer when their layout is a solid block. */
  chrome:  keyof typeof CHROME_OPTIONS
  layout:  ThemeLayout
  /** Homepage sections in display order. A section left out is hidden. */
  home:    HomeSection[]
  /**
   * The sections that existed when the theme was saved. A section added to the storefront
   * later is not in this list, which is how it is told apart from one the admin hid.
   */
  homeKnown: HomeSection[]
  /** The storefront layout. Never taken from a preset: choosing a preset keeps the layout. */
  shell:   Shell
  /** Marketplace homepage sections in display order. A section left out is hidden. Classic ignores it. */
  marketHome: MarketSection[]
  /** The Marketplace sections that existed when the theme was saved, as `homeKnown` is for `home`. */
  marketHomeKnown: MarketSection[]
}

export interface ThemePreset extends ThemeConfig {
  name:    string
  tagline: string
}

/** Every preset is Classic with the default Marketplace home. A preset never chooses the shell. */
const MARKET_DEFAULTS: Pick<ThemeConfig, 'shell' | 'marketHome' | 'marketHomeKnown'> = {
  shell: 'classic', marketHome: DEFAULT_MARKET_HOME, marketHomeKnown: MARKET_KNOWN,
}

const AURORA_LAYOUT: ThemeLayout = { header: 'floating', hero: 'showcase', card: 'glass', grid: 'cozy', categories: 'tiles', footer: 'classic' }

export const PRESETS: Record<string, ThemePreset> = {
  aurora: {
    preset: 'aurora', name: 'Aurora', tagline: 'Soft glass over a pastel glow. The original look.',
    palette: { dominant: '#F4F6FF', secondary: '#FFFFFF', accent: '#16A34A' },
    font: 'modern', radius: 'round', decor: 'aurora', chrome: 'surface',
    layout: AURORA_LAYOUT, home: DEFAULT_HOME, homeKnown: HOME_KNOWN, ...MARKET_DEFAULTS,
  },
  bazaar: {
    preset: 'bazaar', name: 'Bazaar', tagline: 'Busy marketplace: big search, dense shelves, loud deals.',
    palette: { dominant: '#F1F3F6', secondary: '#FFFFFF', accent: '#F85606' },
    font: 'clean', radius: 'soft', decor: 'none', chrome: 'accent',
    layout: { header: 'bar', hero: 'banner', card: 'compact', grid: 'dense', categories: 'circles', footer: 'classic' },
    home: ['hero', 'followedShops', 'categories', 'featuredShops', 'deals', 'dealOfDay', 'featured', 'newArrivals', 'trust', 'newsletter'],
    homeKnown: HOME_KNOWN, ...MARKET_DEFAULTS,
  },
  atelier: {
    preset: 'atelier', name: 'Atelier', tagline: 'Quiet and editorial: serif headlines, big pictures, room to breathe.',
    palette: { dominant: '#F7F4EF', secondary: '#EDE8E0', accent: '#1C1917' },
    font: 'editorial', radius: 'sharp', decor: 'none', chrome: 'dominant',
    layout: { header: 'minimal', hero: 'editorial', card: 'minimal', grid: 'spacious', categories: 'strip', footer: 'minimal' },
    home: ['hero', 'followedShops', 'featured', 'categories', 'featuredShops', 'newArrivals', 'deals', 'trust', 'newsletter'],
    homeKnown: HOME_KNOWN, ...MARKET_DEFAULTS,
  },
  midnight: {
    preset: 'midnight', name: 'Midnight', tagline: 'Dark and electric, made for gadgets.',
    palette: { dominant: '#0B0F14', secondary: '#151B23', accent: '#B6F23C' },
    font: 'tech', radius: 'soft', decor: 'none', chrome: 'surface',
    layout: { header: 'bar', hero: 'banner', card: 'glass', grid: 'cozy', categories: 'tiles', footer: 'dark' },
    home: DEFAULT_HOME, homeKnown: HOME_KNOWN, ...MARKET_DEFAULTS,
  },
  bloom: {
    preset: 'bloom', name: 'Bloom', tagline: 'Soft and warm, made for beauty and gifts.',
    palette: { dominant: '#FFF4F1', secondary: '#FFFBF7', accent: '#BE185D' },
    font: 'editorial', radius: 'pill', decor: 'none', chrome: 'surface',
    layout: { header: 'floating', hero: 'editorial', card: 'glass', grid: 'cozy', categories: 'circles', footer: 'classic' },
    home: ['hero', 'followedShops', 'categories', 'featuredShops', 'featured', 'dealOfDay', 'newArrivals', 'deals', 'trust', 'newsletter'],
    homeKnown: HOME_KNOWN, ...MARKET_DEFAULTS,
  },
  bolt: {
    preset: 'bolt', name: 'Bolt', tagline: 'Loud and blunt: black, white and one shout of yellow.',
    palette: { dominant: '#FAFAF7', secondary: '#FFFFFF', accent: '#FFD60A' },
    font: 'modern', radius: 'sharp', decor: 'none', chrome: 'ink',
    layout: { header: 'bar', hero: 'banner', card: 'bold', grid: 'cozy', categories: 'strip', footer: 'dark' },
    home: ['hero', 'followedShops', 'deals', 'categories', 'featuredShops', 'featured', 'newArrivals', 'dealOfDay', 'trust', 'newsletter'],
    homeKnown: HOME_KNOWN, ...MARKET_DEFAULTS,
  },
}

export const DEFAULT_PRESET = 'aurora'

// The old "Theme Color" setting: eight accent colours for the Aurora look.
export const LEGACY_ACCENTS: Record<string, string> = {
  emerald: '#16A34A', blue: '#2563EB', purple: '#7C3AED', rose: '#E11D48',
  orange: '#EA580C', teal: '#0D9488', indigo: '#4F46E5', slate: '#475569',
}

const pick = <T extends string>(value: unknown, allowed: Record<string, unknown>, fallback: T): T =>
  typeof value === 'string' && value in allowed ? (value as T) : fallback

const isSection = (s: unknown): s is HomeSection => typeof s === 'string' && s in HOME_SECTIONS

// The fields added for the Marketplace layout accept only the object's own keys, so a name such
// as "toString" or "__proto__" is never mistaken for a choice. (The older fields keep `pick` as
// it was, so a Classic theme reads exactly as before.)
const own = (allowed: Record<string, unknown>, value: unknown): value is string =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(allowed, value)
const pickShell = (value: unknown): Shell => (own(SHELL_OPTIONS, value) ? (value as Shell) : 'classic')
const isMarketSection = (s: unknown): s is MarketSection => own(MARKET_HOME_SECTIONS, s)

/**
 * A saved list of sections, with every section the theme never knew put where the reference
 * order has it: directly after the section it follows there, at the end when that one is
 * hidden, first when it leads the order. A section the theme knew and left out stays out.
 * `all` is every section of that home there is today. Used for both homes.
 */
function placeNewSections<S extends string>(saved: S[], known: S[], order: S[], all: S[]): S[] {
  const home = [...saved]
  for (const section of all) {
    if (known.includes(section) || home.includes(section)) continue
    const at = order.indexOf(section)
    if (at === 0) { home.unshift(section); continue }
    const after = at > 0 ? home.indexOf(order[at - 1]) : -1
    if (after < 0) home.push(section)
    else home.splice(after + 1, 0, section)
  }
  return home
}

/** Turns anything (saved JSON, a draft from the admin page, garbage) into a complete, valid theme. */
export function normalizeTheme(input: unknown, legacyAccent?: string): ThemeConfig {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const base = PRESETS[pick(raw.preset, PRESETS, DEFAULT_PRESET)]
  const palette = (raw.palette && typeof raw.palette === 'object' ? raw.palette : {}) as Record<string, unknown>
  const layout = (raw.layout && typeof raw.layout === 'object' ? raw.layout : {}) as Record<string, unknown>
  const accentFallback = !input && legacyAccent && LEGACY_ACCENTS[legacyAccent] ? LEGACY_ACCENTS[legacyAccent] : base.palette.accent

  // A theme saved before it recorded what it knew is taken to know the original eight.
  const known = Array.isArray(raw.homeKnown) ? raw.homeKnown.filter(isSection) : ORIGINAL_HOME
  const home = Array.isArray(raw.home)
    ? placeNewSections([...new Set(raw.home.filter(isSection))], known, base.home, HOME_KNOWN)
    : base.home

  // The Marketplace home came with its record of what it knew, so a saved list without that
  // record was saved with all twelve to choose from. A theme with no list gets the default.
  const marketKnown = Array.isArray(raw.marketHomeKnown) ? raw.marketHomeKnown.filter(isMarketSection) : MARKET_KNOWN
  const marketHome = Array.isArray(raw.marketHome)
    ? placeNewSections([...new Set(raw.marketHome.filter(isMarketSection))], marketKnown, DEFAULT_MARKET_HOME, MARKET_KNOWN)
    : [...DEFAULT_MARKET_HOME]

  return {
    preset: base.preset,
    palette: {
      dominant:  cleanHex(palette.dominant, base.palette.dominant),
      secondary: cleanHex(palette.secondary, base.palette.secondary),
      accent:    cleanHex(palette.accent, accentFallback),
    },
    font:   pick(raw.font, FONT_OPTIONS, base.font),
    radius: pick(raw.radius, RADIUS_OPTIONS, base.radius),
    decor:  pick(raw.decor, DECOR_OPTIONS, base.decor),
    chrome: pick(raw.chrome, CHROME_OPTIONS, base.chrome),
    layout: Object.fromEntries(
      (Object.keys(LAYOUT_OPTIONS) as LayoutKey[]).map(k => [k, pick(layout[k], LAYOUT_OPTIONS[k].options, base.layout[k])]),
    ) as ThemeLayout,
    home,
    // Whatever comes out of here has been shown every current section.
    homeKnown: [...HOME_KNOWN],
    // Only ever from the saved theme, never from the preset.
    shell: pickShell(raw.shell),
    marketHome,
    marketHomeKnown: [...MARKET_KNOWN],
  }
}

export const THEME_SETTING_KEY = 'THEME_JSON'

export interface ThemeSetting {
  published: ThemeConfig
  /** What the admin is working on. Only they see it, in the preview. */
  draft: ThemeConfig | null
}

export function parseThemeSetting(rawJson: string | null | undefined, legacyAccent?: string): ThemeSetting {
  let saved: { published?: unknown; draft?: unknown } = {}
  try { if (rawJson) saved = JSON.parse(rawJson) ?? {} } catch { /* fall back to the default theme */ }
  return {
    published: normalizeTheme(saved.published ?? null, legacyAccent),
    draft:     saved.draft ? normalizeTheme(saved.draft) : null,
  }
}
