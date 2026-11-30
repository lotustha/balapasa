import './ts-hook.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'

const { contrast, luminance } = await import('../../src/lib/theme/color.ts')
const { PRESETS, normalizeTheme } = await import('../../src/lib/theme/presets.ts')
const { buildThemeCss, themeColors, themeWarnings } = await import('../../src/lib/theme/css.ts')
const { marketTokens, marketCss, MARKET_PAIRS } = await import('../../src/lib/theme/market.ts')

const NAMES = ['aurora', 'bazaar', 'atelier', 'midnight', 'bloom', 'bolt']
const HEX = /^#[0-9A-F]{6}$/

const tokensOf = theme => ({ c: themeColors(theme), t: marketTokens(themeColors(theme), theme.radius) })

/** A pair names a market token first, then a theme colour (surface, bg, ink, chromeBg). */
function checkPairs(label, { c, t }) {
  assert.ok(MARKET_PAIRS.length >= 12, 'the pair list is filled in')
  for (const [text, back, least] of MARKET_PAIRS) {
    const fg = t[text] ?? c[text]
    const bg = t[back] ?? c[back]
    assert.match(String(fg), HEX, `${label}: ${text} is a colour`)
    assert.match(String(bg), HEX, `${label}: ${back} is a colour`)
    const ratio = contrast(fg, bg)
    assert.ok(ratio >= least, `${label}: ${text} ${fg} on ${back} ${bg} is ${ratio.toFixed(2)}, needs ${least}`)
  }
}

// Each palette keeps its background and card colours on the same side (both light or both
// dark), because the text colour is derived from the background alone: a dark page with a
// white card fails "ink on card" in the theme itself, before any Marketplace token.
const HARD = {
  'pale yellow accent on white': { palette: { dominant: '#FFFFFF', secondary: '#FFFFFF', accent: '#FFF7AE' } },
  'pale yellow accent, accent header': { palette: { dominant: '#FFFFFF', secondary: '#FFFFFF', accent: '#FFF7AE' }, chrome: 'accent' },
  'white accent on black': { palette: { dominant: '#000000', secondary: '#111111', accent: '#FFFFFF' } },
  'white accent on black, accent header': { palette: { dominant: '#000000', secondary: '#111111', accent: '#FFFFFF' }, chrome: 'accent' },
  'middle grey accent': { palette: { dominant: '#F4F6FF', secondary: '#FFFFFF', accent: '#808080' } },
  'middle grey accent, dark page': { palette: { dominant: '#0B0F14', secondary: '#151B23', accent: '#808080' } },
  'accent equal to the card': { palette: { dominant: '#F1F3F6', secondary: '#FFFFFF', accent: '#FFFFFF' } },
  'accent equal to the card, dark': { palette: { dominant: '#0B0F14', secondary: '#151B23', accent: '#151B23' } },
  'dark page, dark accent': { palette: { dominant: '#0B0F14', secondary: '#151B23', accent: '#1E3A8A' } },
  'dark page, dark accent, accent header': { palette: { dominant: '#0B0F14', secondary: '#151B23', accent: '#1E3A8A' }, chrome: 'accent' },
  'grey page and card': { palette: { dominant: '#9CA3AF', secondary: '#A3A3A3', accent: '#16A34A' }, chrome: 'ink' },
}

test('every text pair is readable in every preset', () => {
  for (const name of NAMES) checkPairs(name, tokensOf(normalizeTheme(PRESETS[name])))
})

test('and in palettes chosen to break it', () => {
  for (const [label, raw] of Object.entries(HARD)) {
    for (const radius of ['sharp', 'round']) {
      const theme = normalizeTheme({ preset: 'aurora', decor: 'none', radius, ...raw })
      checkPairs(`${label} (${radius})`, tokensOf(theme))
    }
  }
})

test("Aurora's button is a darker green with a white label", () => {
  const { t } = tokensOf(normalizeTheme(PRESETS.aurora))
  assert.notEqual(t.action, '#16A34A')
  assert.equal(t.onAction, '#FFFFFF')
  assert.ok(contrast(t.action, t.onAction) >= 4.5)
  assert.ok(luminance(t.action) < luminance('#16A34A'), 'darker than the raw accent')
  // Still the same green, not black: within a few steps of the spec's "about #15803D".
  assert.ok(contrast(t.action, '#15803D') < 1.25, `${t.action} is close to #15803D`)
})

test('Bolt keeps its yellow, with a dark label and an outline', () => {
  const { c, t } = tokensOf(normalizeTheme(PRESETS.bolt))
  assert.equal(t.action, '#FFD60A')
  assert.ok(luminance(t.onAction) < 0.05, 'a dark label')
  assert.ok(contrast(t.action, t.onAction) >= 4.5)
  assert.ok(contrast(t.action, c.surface) < 3)
  assert.equal(t.actionLine, c.ink)
})

test('Midnight keeps its lime with a dark label', () => {
  const { t } = tokensOf(normalizeTheme(PRESETS.midnight))
  assert.equal(t.action, '#B6F23C')
  assert.ok(luminance(t.onAction) < 0.05, 'a dark label')
  assert.ok(contrast(t.action, t.onAction) >= 4.5)
  assert.equal(t.actionLine, 'transparent', 'the lime stands out from the dark card on its own')
})

test('input borders are at least 3 to 1 on the surface in every preset', () => {
  for (const name of NAMES) {
    const { c, t } = tokensOf(normalizeTheme(PRESETS[name]))
    assert.ok(contrast(t.lineStrong, c.surface) >= 3, `${name}: ${t.lineStrong} on ${c.surface}`)
    // A filled button is told apart from the card by its fill or by its outline.
    const edge = t.actionLine === 'transparent' ? t.action : t.actionLine
    assert.ok(contrast(edge, c.surface) >= 3, `${name}: the filled button's edge`)
  }
})

test('sharp corners give square tabs and no pill', () => {
  const { t } = tokensOf(normalizeTheme({ preset: 'aurora', radius: 'sharp' }))
  assert.deepEqual([t.rSm, t.rMd, t.rLg, t.rPill], ['2px', '2px', '2px', '2px'])
  assert.equal(t.awning, 'tab')
})

test('the wrapper\'s awning attribute agrees with the token for every corner scale', async () => {
  const { awningFor } = await import('../../src/lib/theme/market.ts')
  for (const radius of ['sharp', 'soft', 'round', 'pill']) {
    assert.equal(awningFor(radius), tokensOf(normalizeTheme({ preset: 'aurora', radius })).t.awning, radius)
  }
  assert.equal(awningFor('sharp'), 'tab')
})

test('round corners give scallops', () => {
  const round = tokensOf(normalizeTheme({ preset: 'aurora', radius: 'round' })).t
  assert.deepEqual([round.rSm, round.rMd, round.rLg, round.rPill], ['0.375rem', '0.625rem', '1rem', '999px'])
  assert.equal(round.awning, 'scallop')
  const soft = tokensOf(normalizeTheme({ preset: 'aurora', radius: 'soft' })).t
  assert.deepEqual([soft.rSm, soft.rMd, soft.rLg, soft.rPill], ['0.1875rem', '0.3125rem', '0.5rem', '999px'])
  assert.equal(soft.awning, 'scallop')
  const pill = tokensOf(normalizeTheme({ preset: 'aurora', radius: 'pill' })).t
  assert.deepEqual([pill.rSm, pill.rMd, pill.rLg, pill.rPill], ['0.525rem', '0.875rem', '1.4rem', '999px'])
})

test('the Classic stylesheet carries no --mk- token', () => {
  for (const name of NAMES) {
    assert.doesNotMatch(buildThemeCss(normalizeTheme(PRESETS[name])), /--mk-/, name)
    assert.doesNotMatch(buildThemeCss(normalizeTheme({ preset: name, shell: 'classic' })), /--mk-/, name)
  }
  assert.doesNotMatch(buildThemeCss(normalizeTheme(null)), /--mk-/)
})

const TOKEN_NAMES = [
  'action', 'on-action', 'action-line', 'accent-text', 'chrome-accent', 'chrome-text', 'muted', 'line', 'line-strong',
  'sunk', 'tint', 'tint-line', 'deal-bg', 'deal-fg', 'deal-fill', 'warn-bg', 'warn-fg', 'warn-line',
  'danger', 'star', 'r-sm', 'r-md', 'r-lg', 'r-pill', 'awning',
]

test('the Marketplace stylesheet carries every token once', () => {
  for (const name of NAMES) {
    const theme = normalizeTheme({ preset: name, shell: 'marketplace' })
    const css = buildThemeCss(theme)
    const classic = buildThemeCss(normalizeTheme({ preset: name }))
    for (const token of TOKEN_NAMES) {
      const count = css.match(new RegExp(`--mk-${token}:`, 'g'))?.length ?? 0
      assert.equal(count, 1, `${name}: --mk-${token}`)
    }
    assert.equal(css.match(/--mk-[a-z-]+:/g).length, TOKEN_NAMES.length, `${name}: no other --mk- token`)
    // Added inside the main block, after everything Classic writes there.
    const block = css.slice(0, css.indexOf('}') + 1)
    assert.ok(block.includes(marketCss(marketTokens(themeColors(theme), theme.radius))), `${name}: inside the main block`)
    assert.equal(css.replace(';' + marketCss(marketTokens(themeColors(theme), theme.radius)), ''), classic, `${name}: the rest is Classic's`)
  }
})

test("marketCss writes each token as a declaration", () => {
  const theme = normalizeTheme(PRESETS.aurora)
  const t = marketTokens(themeColors(theme), theme.radius)
  const css = marketCss(t)
  assert.ok(css.startsWith(`--mk-action:${t.action};--mk-on-action:${t.onAction};`))
  assert.ok(!css.endsWith(';'))
  assert.equal(css.split(';').length, TOKEN_NAMES.length)
  assert.match(css, /--mk-awning:scallop/)
})

const BAZAAR_LINE = "This orange is another marketplace's brand colour. Choose your own accent."

test("Bazaar's orange is warned about only in the Marketplace shell", () => {
  assert.ok(!themeWarnings(normalizeTheme(PRESETS.bazaar)).includes(BAZAAR_LINE))
  const market = themeWarnings(normalizeTheme({ preset: 'bazaar', shell: 'marketplace' }))
  assert.equal(market.filter(w => w === BAZAAR_LINE).length, 1)
  // Any letter case, and with no normalizeTheme in between.
  const lower = { ...normalizeTheme({ preset: 'bazaar', shell: 'marketplace' }) }
  lower.palette = { ...lower.palette, accent: '#f85606' }
  assert.ok(themeWarnings(lower).includes(BAZAAR_LINE))
  // Another accent in the Marketplace shell is not warned about.
  assert.ok(!themeWarnings(normalizeTheme({ preset: 'bazaar', shell: 'marketplace', palette: { accent: '#0F766E' } })).includes(BAZAAR_LINE))
  // Classic warnings are unchanged for every preset.
  for (const name of NAMES) assert.ok(!themeWarnings(normalizeTheme(PRESETS[name])).includes(BAZAAR_LINE), name)
})

test('a hex smuggled through the palette cannot add CSS', () => {
  const evil = '#fff;}body{display:none}'
  const theme = normalizeTheme({
    preset: 'aurora', shell: 'marketplace',
    palette: { dominant: evil, secondary: '#FFF;}', accent: '#16A34A;}html{color:red' },
  })
  const css = buildThemeCss(theme)
  assert.doesNotMatch(css, /display:none|color:red/)
  const t = marketTokens(themeColors(theme), theme.radius)
  for (const [key, value] of Object.entries(t)) assert.doesNotMatch(String(value), /[;{}]/, key)
  // Every brace in the output is one the builder wrote: one open and one close per rule.
  assert.equal(css.split('{').length, css.split('}').length)
  for (const rule of css.split('}').filter(Boolean)) assert.equal(rule.split('{').length, 2, rule.slice(0, 60))
})

test('the header text reads at 4.5 to 1 on the header, Bazaar included', () => {
  assert.ok(MARKET_PAIRS.some(([a, b, n]) => a === 'chromeText' && b === 'chromeBg' && n >= 4.5), 'the pair is walked')
  for (const name of NAMES) {
    const { c, t } = tokensOf(normalizeTheme({ preset: name, shell: 'marketplace' }))
    assert.match(String(t.chromeText), HEX, name)
    assert.ok(contrast(t.chromeText, c.chromeBg) >= 4.5, `${name}: ${t.chromeText} on ${c.chromeBg}`)
    // Where the theme's own header text already reads, it is kept as it is.
    if (contrast(c.chromeFg, c.chromeBg) >= 4.5) assert.equal(t.chromeText, c.chromeFg, name)
  }
  // Bazaar's white on orange (3.3 to 1) becomes a dark text.
  const bazaar = tokensOf(normalizeTheme({ preset: 'bazaar', shell: 'marketplace' }))
  assert.ok(contrast(bazaar.c.chromeFg, bazaar.c.chromeBg) < 4.5)
  assert.ok(luminance(bazaar.t.chromeText) < 0.1)
})
