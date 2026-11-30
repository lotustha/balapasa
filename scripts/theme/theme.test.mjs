import './ts-hook.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'

const { contrast, ensureContrast, mix, onColor, cleanHex } = await import('../../src/lib/theme/color.ts')
const {
  PRESETS, normalizeTheme, parseThemeSetting, LAYOUT_OPTIONS, HOME_SECTIONS,
  SHELL_OPTIONS, MARKET_HOME_SECTIONS, DEFAULT_MARKET_HOME,
} = await import('../../src/lib/theme/presets.ts')
const { buildThemeCss, themeColors } = await import('../../src/lib/theme/css.ts')

test('colour maths', () => {
  assert.equal(mix('#000000', '#FFFFFF', 0.5), '#808080')
  assert.equal(Math.round(contrast('#000', '#fff')), 21)
  assert.equal(onColor('#FFD60A'), '#111827')
  assert.equal(onColor('#16A34A'), '#FFFFFF')
  assert.equal(cleanHex('abc', '#000000'), '#AABBCC')
  assert.equal(cleanHex('javascript:alert(1)', '#123456'), '#123456')
  assert.ok(contrast(ensureContrast('#FFD60A', '#FFFFFF', 3.6), '#FFFFFF') >= 3.6)
})

test('every preset is complete and valid', () => {
  for (const [id, preset] of Object.entries(PRESETS)) {
    assert.deepEqual(normalizeTheme(preset), {
      preset: id, palette: preset.palette, font: preset.font, radius: preset.radius, decor: preset.decor,
      chrome: preset.chrome, layout: preset.layout, home: preset.home, homeKnown: Object.keys(HOME_SECTIONS),
      shell: 'classic', marketHome: DEFAULT_MARKET_HOME, marketHomeKnown: Object.keys(MARKET_HOME_SECTIONS),
    }, id)
    for (const key of Object.keys(LAYOUT_OPTIONS)) assert.ok(preset.layout[key] in LAYOUT_OPTIONS[key].options, `${id}.${key}`)
  }
})

test('text stays readable in every preset', () => {
  for (const [id, preset] of Object.entries(PRESETS)) {
    const c = themeColors(preset)
    assert.ok(contrast(c.ink, c.bg) >= 7, `${id}: body text on background`)
    assert.ok(contrast(c.ink, c.surface) >= 7, `${id}: body text on cards`)
    assert.ok(contrast(c.onAccent, c.accent) >= 3, `${id}: button label`)
    assert.ok(contrast(c.accentText, c.surface) >= 3.6, `${id}: price on card`)
    assert.ok(contrast(c.chromeFg, c.chromeBg) >= 3, `${id}: header text`)
  }
})

test('the default look is left exactly as it was', () => {
  const setting = parseThemeSetting(null, 'blue')
  assert.equal(setting.published.preset, 'aurora')
  assert.equal(setting.published.palette.accent, '#2563EB')
  const css = buildThemeCss(setting.published)
  assert.match(css, /--clr-primary:#2563EB;--clr-primary-dark:#1D4ED8;--clr-primary-light:#DBEAFE;--clr-primary-bg:#EFF6FF/)
  assert.doesNotMatch(css.split('}')[0], /--color-slate-/)
  assert.doesNotMatch(css, /--radius-/)
})

test('bad input cannot break a theme or inject CSS', () => {
  const t = normalizeTheme({
    preset: 'nope', palette: { dominant: 'red;}body{display:none', accent: '#0f0' }, font: 'x', radius: 7,
    layout: { header: 'sideways' }, home: ['hero', 'hero', 'evil', 'deals'],
  })
  assert.equal(t.preset, 'aurora')
  assert.equal(t.palette.dominant, PRESETS.aurora.palette.dominant)
  assert.equal(t.palette.accent, '#00FF00')
  assert.equal(t.layout.header, 'floating')
  // The two rows this saved theme never knew are placed, not treated as hidden.
  assert.deepEqual(t.home, ['hero', 'followedShops', 'deals', 'featuredShops'])
  assert.doesNotMatch(buildThemeCss(t), /display:none/)
  assert.equal(parseThemeSetting('{not json').published.preset, 'aurora')
})

test('a dark theme mirrors the neutral ramp', () => {
  const css = buildThemeCss(PRESETS.midnight)
  const shade = n => css.match(new RegExp(`--color-slate-${n}:(#[0-9A-F]{6})`))[1]
  assert.ok(contrast(shade(900), PRESETS.midnight.palette.dominant) > 12, 'slate-900 is light text on dark')
  assert.ok(contrast(shade(50), PRESETS.midnight.palette.dominant) < 1.3, 'slate-50 is a faint panel')
  assert.match(css, /color-scheme:dark/)
})

const ORIGINAL_EIGHT = ['hero', 'dealOfDay', 'categories', 'newArrivals', 'featured', 'deals', 'trust', 'newsletter']
const without = (list, ...gone) => list.filter(s => !gone.includes(s))

test('a theme saved before the new rows existed shows them in their default places', () => {
  const saved = ['newsletter', 'categories', 'deals', 'hero', 'trust', 'featured', 'newArrivals', 'dealOfDay']
  const t = normalizeTheme({ preset: 'aurora', home: saved })
  assert.deepEqual(t.home, ['newsletter', 'categories', 'featuredShops', 'deals', 'hero', 'followedShops', 'trust', 'featured', 'newArrivals', 'dealOfDay'])
  assert.deepEqual(without(t.home, 'featuredShops', 'followedShops'), saved, 'the saved order of the eight is kept')
  assert.deepEqual(t.homeKnown, Object.keys(HOME_SECTIONS))
  // Saved again as it now is, it comes back unchanged.
  assert.deepEqual(normalizeTheme(JSON.parse(JSON.stringify(t))), t)
})

test('a section hidden after the new rows existed stays hidden', () => {
  const all = Object.keys(HOME_SECTIONS)
  const t = normalizeTheme({ preset: 'aurora', homeKnown: all, home: without(PRESETS.aurora.home, 'featuredShops') })
  assert.ok(!t.home.includes('featuredShops'))
  assert.ok(t.home.includes('followedShops'))
  assert.deepEqual(t.homeKnown, all)
  // An original section the admin hid long ago is not brought back either.
  assert.ok(!normalizeTheme({ preset: 'aurora', home: without(ORIGINAL_EIGHT, 'deals') }).home.includes('deals'))
})

test('a new section whose neighbour is hidden goes to the end', () => {
  const t = normalizeTheme({ preset: 'aurora', home: without(ORIGINAL_EIGHT, 'categories') })
  assert.equal(t.home.at(-1), 'featuredShops')
  assert.equal(t.home[t.home.indexOf('hero') + 1], 'followedShops')
  assert.deepEqual(without(t.home, 'featuredShops', 'followedShops'), without(ORIGINAL_EIGHT, 'categories'))
})

test('what a saved theme knew is read safely', () => {
  // Garbage in homeKnown is dropped; an unknown name never counts as known.
  const t = normalizeTheme({ preset: 'aurora', home: ORIGINAL_EIGHT, homeKnown: ['hero', 'evil', 7, 'featuredShops'] })
  assert.ok(!t.home.includes('featuredShops'), 'known and left out: hidden')
  assert.ok(t.home.includes('followedShops'), 'not known: placed')
  assert.deepEqual(t.homeKnown, Object.keys(HOME_SECTIONS))
  // homeKnown that is not a list is taken as the original eight.
  assert.ok(normalizeTheme({ preset: 'aurora', home: ORIGINAL_EIGHT, homeKnown: 'all' }).home.includes('featuredShops'))
})

test('every preset lists both new sections', () => {
  assert.equal(HOME_SECTIONS.featuredShops, 'Featured shops')
  assert.equal(HOME_SECTIONS.followedShops, 'From shops you follow')
  for (const [id, preset] of Object.entries(PRESETS)) {
    assert.equal(preset.home[preset.home.indexOf('hero') + 1], 'followedShops', `${id}: followed row after the top banner`)
    assert.equal(preset.home[preset.home.indexOf('categories') + 1], 'featuredShops', `${id}: featured shops after categories`)
    assert.deepEqual(preset.homeKnown, Object.keys(HOME_SECTIONS), id)
    assert.deepEqual(normalizeTheme({ preset: id }).home, preset.home, id)
  }
})

// The storefront layout (shell) and the Marketplace home.

const MARKET_ORDER = ['categories', 'welcome', 'flashDeals', 'featuredShops', 'followedShops', 'featured', 'trending', 'newArrivals', 'categoryRows', 'recentlyViewed', 'facts', 'sell']
const omit = (obj, ...keys) => Object.fromEntries(Object.entries(obj).filter(([k]) => !keys.includes(k)))
const MARKET_FIELDS = ['shell', 'marketHome', 'marketHomeKnown']
const savedBeforeShell = name => JSON.parse(JSON.stringify(omit(PRESETS[name], ...MARKET_FIELDS, 'name', 'tagline')))

test('a theme saved before the shell existed is Classic', () => {
  assert.equal(normalizeTheme(null).shell, 'classic')
  assert.equal(normalizeTheme({}).shell, 'classic')
  const aurora = savedBeforeShell('aurora')
  assert.ok(!('shell' in aurora) && !('marketHome' in aurora))
  assert.equal(normalizeTheme(aurora).shell, 'classic')
  assert.deepEqual(normalizeTheme(aurora).marketHome, MARKET_ORDER, 'and it gets the default Marketplace home')
  // The old accent setting, with nothing saved.
  assert.equal(normalizeTheme(null, 'blue').shell, 'classic')
  assert.equal(parseThemeSetting(null, 'blue').published.shell, 'classic')
  assert.equal(parseThemeSetting(JSON.stringify({ published: aurora, draft: aurora })).draft.shell, 'classic')
})

test('a shell that is not one of the two is Classic', () => {
  for (const shell of ['market', 'Marketplace', 5, '<style>', null, ['marketplace'], { marketplace: true }, 'constructor', 'toString', '__proto__']) {
    assert.equal(normalizeTheme({ preset: 'aurora', shell }).shell, 'classic', String(shell))
  }
  assert.equal(normalizeTheme({ preset: 'aurora', shell: 'classic' }).shell, 'classic')
})

test('a saved Marketplace theme stays Marketplace under any preset', () => {
  for (const id of Object.keys(PRESETS)) {
    const t = normalizeTheme({ ...savedBeforeShell(id), shell: 'marketplace' })
    assert.equal(t.shell, 'marketplace', id)
    // Saved again as it now is, it comes back unchanged.
    assert.deepEqual(normalizeTheme(JSON.parse(JSON.stringify(t))), t, id)
  }
  assert.equal(parseThemeSetting(JSON.stringify({ published: { preset: 'midnight', shell: 'marketplace' } })).published.shell, 'marketplace')
})

test('choosing a preset does not choose a shell', () => {
  for (const [id, preset] of Object.entries(PRESETS)) {
    assert.equal(preset.shell, 'classic', id)
    assert.equal(normalizeTheme({ preset: id }).shell, 'classic', id)
  }
  assert.equal(normalizeTheme({ preset: 'bolt', shell: 'marketplace' }).shell, 'marketplace')
  assert.deepEqual(Object.keys(SHELL_OPTIONS), ['classic', 'marketplace'])
  for (const option of Object.values(SHELL_OPTIONS)) {
    assert.equal(typeof option.label, 'string')
    assert.equal(typeof option.hint, 'string')
  }
})

test('the Marketplace home has its twelve sections in the default order, categories first', () => {
  assert.deepEqual(Object.keys(MARKET_HOME_SECTIONS), MARKET_ORDER)
  assert.deepEqual(DEFAULT_MARKET_HOME, MARKET_ORDER)
  assert.equal(DEFAULT_MARKET_HOME[0], 'categories')
  assert.equal(DEFAULT_MARKET_HOME[DEFAULT_MARKET_HOME.indexOf('flashDeals') + 1], 'featuredShops')
  assert.equal(MARKET_HOME_SECTIONS.featuredShops, 'Featured shops')
  assert.equal(MARKET_HOME_SECTIONS.sell, 'Sell with us')
  for (const [id, preset] of Object.entries(PRESETS)) {
    assert.deepEqual(preset.marketHome, MARKET_ORDER, id)
    assert.deepEqual(preset.marketHomeKnown, MARKET_ORDER, id)
  }
  const t = normalizeTheme(null)
  assert.deepEqual(t.marketHome, MARKET_ORDER)
  assert.deepEqual(t.marketHomeKnown, MARKET_ORDER)
  // The default list is not shared: changing one theme's list changes no other.
  t.marketHome.pop()
  assert.deepEqual(normalizeTheme(null).marketHome, MARKET_ORDER)
  assert.deepEqual(DEFAULT_MARKET_HOME, MARKET_ORDER)
})

test('a Marketplace section the admin hid stays hidden', () => {
  const t = normalizeTheme({ preset: 'aurora', shell: 'marketplace', marketHome: without(MARKET_ORDER, 'trending', 'sell'), marketHomeKnown: MARKET_ORDER })
  assert.deepEqual(t.marketHome, without(MARKET_ORDER, 'trending', 'sell'))
  assert.deepEqual(t.marketHomeKnown, MARKET_ORDER)
  // The admin's own order is kept.
  const moved = ['sell', ...without(MARKET_ORDER, 'sell', 'facts')]
  assert.deepEqual(normalizeTheme({ shell: 'marketplace', marketHome: moved, marketHomeKnown: MARKET_ORDER }).marketHome, moved)
  // A saved list with no record of what it knew was saved with all twelve there to choose from.
  assert.deepEqual(normalizeTheme({ marketHome: without(MARKET_ORDER, 'facts') }).marketHome, without(MARKET_ORDER, 'facts'))
  // Every section hidden is an empty home, not the default one.
  assert.deepEqual(normalizeTheme({ marketHome: [], marketHomeKnown: MARKET_ORDER }).marketHome, [])
})

test('a Marketplace section added later is placed after its neighbour', () => {
  const knewEleven = without(MARKET_ORDER, 'recentlyViewed')
  const saved = ['sell', ...without(knewEleven, 'sell')]
  const t = normalizeTheme({ shell: 'marketplace', marketHome: saved, marketHomeKnown: knewEleven })
  assert.equal(t.marketHome[t.marketHome.indexOf('categoryRows') + 1], 'recentlyViewed')
  assert.deepEqual(without(t.marketHome, 'recentlyViewed'), saved, 'the saved order is kept')
  // Its neighbour hidden: at the end. Leading the default order: first.
  const noRows = normalizeTheme({ marketHome: without(knewEleven, 'categoryRows'), marketHomeKnown: knewEleven })
  assert.ok(!noRows.marketHome.includes('categoryRows'))
  assert.equal(noRows.marketHome.at(-1), 'recentlyViewed')
  const noCategories = normalizeTheme({ marketHome: without(MARKET_ORDER, 'categories'), marketHomeKnown: without(MARKET_ORDER, 'categories') })
  assert.equal(noCategories.marketHome[0], 'categories')
  assert.deepEqual(t.marketHomeKnown, MARKET_ORDER)
})

test('a Marketplace theme keeps its Classic layout choices and home order', () => {
  const saved = {
    preset: 'bolt', layout: { header: 'minimal', card: 'glass' },
    home: without(PRESETS.bolt.home, 'trust'), homeKnown: Object.keys(HOME_SECTIONS),
  }
  const classic = normalizeTheme(saved)
  const market = normalizeTheme({ ...saved, shell: 'marketplace', marketHome: ['sell'], marketHomeKnown: MARKET_ORDER })
  assert.equal(market.shell, 'marketplace')
  assert.deepEqual(market.layout, classic.layout)
  assert.deepEqual(market.home, classic.home)
  assert.deepEqual(market.homeKnown, classic.homeKnown)
  // Going back to Classic restores them, and keeps the Marketplace home for next time.
  const back = normalizeTheme({ ...JSON.parse(JSON.stringify(market)), shell: 'classic' })
  assert.deepEqual({ ...back, shell: 'marketplace' }, market)
  assert.deepEqual(back.marketHome, ['sell'])
  // The Marketplace fields change nothing the Classic layout reads.
  assert.deepEqual(omit(market, ...MARKET_FIELDS), omit(classic, ...MARKET_FIELDS))
  assert.equal(buildThemeCss(normalizeTheme({ ...saved, marketHome: ['sell'] })), buildThemeCss(classic))
})

test('unknown and repeated Marketplace sections are dropped', () => {
  const t = normalizeTheme({ marketHome: ['facts', 'facts', 'evil', 7, 'hero', null, 'sell', 'toString'], marketHomeKnown: MARKET_ORDER })
  assert.deepEqual(t.marketHome, ['facts', 'sell'], "a Classic section name is not a Marketplace one")
  // Garbage in what it knew is dropped; an unknown name never counts as known.
  const g = normalizeTheme({ marketHome: ['facts'], marketHomeKnown: ['facts', 'evil', 3, 'categories'] })
  assert.ok(!g.marketHome.includes('categories'), 'categories known and left out: hidden')
  assert.deepEqual([...g.marketHome].sort(), without(MARKET_ORDER, 'categories').sort(), 'the rest placed')
  assert.equal(g.marketHome[0], 'facts')
  assert.deepEqual(g.marketHomeKnown, MARKET_ORDER)
  // A list that is not a list is the default order.
  assert.deepEqual(normalizeTheme({ marketHome: 'all' }).marketHome, MARKET_ORDER)
  assert.deepEqual(normalizeTheme({ marketHome: { 0: 'sell' } }).marketHome, MARKET_ORDER)
})
