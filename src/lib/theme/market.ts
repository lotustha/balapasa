import { cleanHex, contrast, isDark, luminance, mix } from './color'
import { RADIUS_OPTIONS } from './presets'
import type { ThemeColors } from './css'

// The Marketplace layout's own colour roles and corners, computed from the theme's colours.
// The admin may pick any palette, so nothing here is chosen per preset: every text colour is
// moved until it reads at the ratio the layout promises (MARKET_PAIRS), and the test walks the
// presets and palettes picked to break it. Classic never sees any of this: `buildThemeCss`
// writes these tokens only when the theme's shell is 'marketplace'.

export interface MarketTokens {
  action: string; onAction: string; actionLine: string; accentText: string; chromeAccent: string; chromeText: string
  muted: string; line: string; lineStrong: string; sunk: string; tint: string; tintLine: string
  dealBg: string; dealFg: string; dealFill: string; warnBg: string; warnFg: string; warnLine: string
  danger: string; star: string
  rSm: string; rMd: string; rLg: string; rPill: string; awning: 'scallop' | 'tab'
}

/**
 * Every pair that must be readable: [text, background, least ratio]. A name is a key of
 * `MarketTokens` first, else of `ThemeColors` (surface, bg, ink, chromeBg). The test walks
 * this list for every preset and for palettes chosen to break it.
 */
export const MARKET_PAIRS: readonly (readonly [string, string, number])[] = [
  ['onAction', 'action', 4.5],
  ['accentText', 'surface', 4.5],
  ['accentText', 'bg', 4.5],
  ['chromeAccent', 'chromeBg', 4.5],
  ['chromeText', 'chromeBg', 4.5],
  ['muted', 'surface', 4.5],
  ['muted', 'bg', 4.5],
  ['muted', 'sunk', 4.5],
  ['lineStrong', 'surface', 3],
  ['ink', 'tint', 4.5],
  ['dealFg', 'dealBg', 4.5],
  ['warnFg', 'warnBg', 4.5],
  ['danger', 'surface', 4.5],
  ['danger', 'bg', 4.5],
]

const WHITE = '#FFFFFF'
const NEAR_BLACK = '#111111'
const STEPS = 100

const worst = (color: string, backs: string[]) => Math.min(...backs.map(b => contrast(color, b)))

/**
 * `color` moved in small steps until it reaches `ratio` on every one of `backs`. It goes
 * towards `towards` first, then towards black or white, whichever needs the smaller step. When
 * nothing on those paths is enough (two backgrounds far apart in opposite directions), the
 * candidate with the best worst-case contrast is returned.
 */
export function readable(color: string, backs: string[], ratio: number, towards?: string): string {
  const start = cleanHex(color, NEAR_BLACK)
  if (worst(start, backs) >= ratio) return start
  const walk = (target: string): string | null => {
    for (let step = 1; step <= STEPS; step++) {
      const next = mix(start, target, step / STEPS)
      if (worst(next, backs) >= ratio) return next
    }
    return null
  }
  if (towards) {
    const found = walk(towards)
    if (found) return found
  }
  for (let step = 1; step <= STEPS; step++) {
    for (const pole of ['#000000', WHITE]) {
      const next = mix(start, pole, step / STEPS)
      if (worst(next, backs) >= ratio) return next
    }
  }
  const fallbacks = [towards, NEAR_BLACK, WHITE, '#000000'].filter((v): v is string => !!v)
  return fallbacks.reduce((best, v) => (worst(v, backs) > worst(best, backs) ? v : best))
}

// Fixed hues for sales, warnings, errors and stars: one set for light themes, one for dark.
// They still go through `readable`, so an odd palette cannot break them.
const LIGHT = {
  dealBg: '#FCE7EB', dealFg: '#9F1239', dealFill: '#BE123C',
  warnBg: '#FEF3C7', warnFg: '#78350F', warnLine: '#D97706',
  danger: '#B91C1C', star: '#B45309',
}
const DARK = {
  dealBg: '#4A1424', dealFg: '#FDA4AF', dealFill: '#F43F5E',
  warnBg: '#3D2C08', warnFg: '#FCD34D', warnLine: '#B45309',
  danger: '#FCA5A5', star: '#FBBF24',
}

/** The filled button: label on fill at least 4.5:1, keeping the accent wherever it can. */
function actionPair(accent: string, bg: string, dark: boolean): { action: string; onAction: string } {
  if (contrast(accent, WHITE) >= 4.5) return { action: accent, onAction: WHITE }
  if (luminance(accent) > 0.5) {
    // A light accent (Bolt's yellow, Midnight's lime) keeps its colour with a dark label.
    if (contrast(accent, NEAR_BLACK) >= 4.5) return { action: accent, onAction: NEAR_BLACK }
    if (dark && contrast(accent, bg) >= 4.5) return { action: accent, onAction: bg }
  }
  // Otherwise the accent darkened until white reads on it (Aurora: about #15803D).
  for (let step = 1; step <= STEPS; step++) {
    const next = mix(accent, '#000000', step / STEPS)
    if (contrast(next, WHITE) >= 4.5) return { action: next, onAction: WHITE }
  }
  return { action: '#000000', onAction: WHITE }
}

/**
 * The header's text. The theme's own header text where it reads at 4.5:1; otherwise (Bazaar's
 * white on orange, 3.3:1) near-black or white, whichever reads better, moved until it reaches 4.5.
 */
function headerText(fg: string, chromeBg: string): string {
  if (contrast(fg, chromeBg) >= 4.5) return fg
  const pole = contrast(NEAR_BLACK, chromeBg) >= contrast(WHITE, chromeBg) ? NEAR_BLACK : WHITE
  return readable(pole, [chromeBg], 4.5)
}

function corner(rem: number, scale: number): string {
  const value = +(rem * scale).toFixed(4)
  return value * 16 < 2 ? '2px' : `${value}rem`
}

/**
 * The awning's lower edge: square tabs on the sharp corner scale, scallops otherwise. The
 * storefront wrapper carries it as `data-mk-awning`, which is how market.css picks the mask.
 */
export function awningFor(radius: keyof typeof RADIUS_OPTIONS): MarketTokens['awning'] {
  return (RADIUS_OPTIONS[radius]?.scale ?? 1) === 0 ? 'tab' : 'scallop'
}

export function marketTokens(c: ThemeColors, radius: keyof typeof RADIUS_OPTIONS): MarketTokens {
  const { bg, surface, ink, accent, chromeBg } = c
  const dark = isDark(bg)
  const fixed = dark ? DARK : LIGHT

  const { action, onAction } = actionPair(accent, bg, dark)
  const sunk = mix(surface, ink, dark ? 0.1 : 0.06)

  // The welcome block and "Following": the accent mixed into the card, as long as ink reads on it.
  let tint = surface
  for (let w = dark ? 0.24 : 0.14; w > 0; w -= 0.01) {
    const next = mix(surface, accent, w)
    if (contrast(ink, next) >= 4.5) { tint = next; break }
  }

  const scale = RADIUS_OPTIONS[radius]?.scale ?? 1
  return {
    action,
    onAction,
    actionLine: contrast(action, surface) < 3 ? ink : 'transparent',
    accentText: readable(accent, [surface, bg], 4.5, ink),
    chromeAccent: readable(accent, [chromeBg], 4.5),
    chromeText: headerText(c.chromeFg, chromeBg),
    muted: readable(mix(surface, ink, 0.56), [surface, bg, sunk], 4.5, ink),
    line: mix(surface, ink, dark ? 0.16 : 0.12),
    lineStrong: readable(mix(surface, ink, 0.4), [surface], 3, ink),
    sunk,
    tint,
    tintLine: mix(surface, accent, dark ? 0.45 : 0.35),
    dealBg: fixed.dealBg,
    dealFg: readable(fixed.dealFg, [fixed.dealBg], 4.5),
    dealFill: fixed.dealFill,
    warnBg: fixed.warnBg,
    warnFg: readable(fixed.warnFg, [fixed.warnBg], 4.5),
    warnLine: fixed.warnLine,
    danger: readable(fixed.danger, [surface, bg], 4.5, ink),
    star: fixed.star,
    rSm: corner(0.375, scale),
    rMd: corner(0.625, scale),
    rLg: corner(1, scale),
    rPill: scale === 0 ? '2px' : '999px',
    awning: awningFor(radius),
  }
}

const CSS_NAMES: [keyof MarketTokens, string][] = [
  ['action', 'action'], ['onAction', 'on-action'], ['actionLine', 'action-line'],
  ['accentText', 'accent-text'], ['chromeAccent', 'chrome-accent'], ['chromeText', 'chrome-text'], ['muted', 'muted'],
  ['line', 'line'], ['lineStrong', 'line-strong'], ['sunk', 'sunk'], ['tint', 'tint'], ['tintLine', 'tint-line'],
  ['dealBg', 'deal-bg'], ['dealFg', 'deal-fg'], ['dealFill', 'deal-fill'],
  ['warnBg', 'warn-bg'], ['warnFg', 'warn-fg'], ['warnLine', 'warn-line'],
  ['danger', 'danger'], ['star', 'star'],
  ['rSm', 'r-sm'], ['rMd', 'r-md'], ['rLg', 'r-lg'], ['rPill', 'r-pill'], ['awning', 'awning'],
]

/** The tokens as declarations for the theme's scope: '--mk-action:#15803D;--mk-on-action:#FFFFFF;...' */
export function marketCss(t: MarketTokens): string {
  return CSS_NAMES.map(([key, name]) => `--mk-${name}:${t[key]}`).join(';')
}
