/**
 * The pure parts of shoot.mjs (one frozen, masked picture of one page) and shot-diff.mjs (how
 * much two such pictures differ).
 *
 * The store's pages are never still: sale countdowns tick every second, the product page shows a
 * live "N viewing" count, the hero rotates its trending product, the trending stack turns. A
 * picture is only worth comparing when those are covered, so each is named here. A Classic
 * component may not gain an attribute (the Classic invariant), so the masks find the live parts
 * by the classes they already carry, and a test holds each mask to its component's source.
 * Marketplace components mark their own live parts with [data-mk-live].
 *
 * Pure, no imports.
 */

/** { name, selector, source }: what moves on its own, and the file that draws it. */
export const LIVE_MASKS = [
  // The home's flash deals: the hours, minutes and seconds boxes.
  { name: 'countdown', selector: 'div.w-14.h-14.tabular-nums', source: 'src/components/home/DealsSection.tsx' },
  // The deal of the day: "12h 04m 31s".
  { name: 'countdown', selector: 'div.font-extrabold.tabular-nums', source: 'src/components/home/HeroDealOfTheDay.tsx' },
  // The deals page: the timer on each card.
  { name: 'countdown', selector: 'div.absolute.top-2.left-2.tabular-nums', source: 'src/app/(shop)/deals/DealsGrid.tsx' },
  // The product page: "Ends in 3h 10m 05s".
  { name: 'countdown', selector: 'span.tabular-nums.font-extrabold', source: 'src/app/(shop)/products/[slug]/ProductDetailClient.tsx' },
  // The product page: "5 viewing", a number that changes as people come and go.
  { name: 'viewers', selector: 'span:has(> span.animate-pulse.bg-green-400)', source: 'src/app/(shop)/products/[slug]/ProductDetailClient.tsx' },
  // The hero's trending stack (wide screens), turning every few seconds. lg:flex is matched as an
  // attribute: the browse tool drops backslashes from the code it runs, so lg\:flex would not survive.
  { name: 'trending', selector: 'div.hidden.flex-col.items-center.gap-5[class~="lg:flex"]', source: 'src/components/home/TrendingStack.tsx' },
  // The hero's trending card, which rotates through the top products.
  { name: 'trending', selector: 'a.flex-1.glass-card.delay-100', source: 'src/components/home/Hero.tsx' },
  // Whatever a Marketplace component says is live.
  { name: 'live', selector: '[data-mk-live]', source: null },
]

/** Injected before a picture: nothing moves, no caret blinks. */
export const FREEZE_CSS = '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}'

/** The class names a selector asks for, Tailwind's escapes undone: 'div.lg\\:flex' or 'div[class~="lg:flex"]' → ['lg:flex']. */
export function selectorClasses(selector) {
  const text = String(selector)
  const outside = text.replace(/\[[^\]]*\]/g, '')
  const dotted = [...outside.matchAll(/\.((?:\\.|[\w-])+)/g)].map(m => m[1].replace(/\\(.)/g, '$1'))
  const word = [...text.matchAll(/\[class~="([^"]+)"\]/g)].map(m => m[1])
  return [...dotted, ...word]
}

/**
 * The style that covers every masked element with a flat grey block: its own box painted grey
 * and its text and children hidden, in place, so nothing on the page moves. A rule applies to a
 * part that arrives after the picture was set up as well. One rule per selector, so a selector a
 * browser does not know drops only itself.
 */
export function maskCss(selectors) {
  return selectors.map(sel =>
    `${sel}{background:#7f7f7f!important;color:transparent!important;border-color:transparent!important;box-shadow:none!important;text-shadow:none!important}` +
    `${sel} *{visibility:hidden!important}`).join('')
}

/** Every selector to cover: the live masks plus a step's own comma-separated list. */
export function masksFor(extra) {
  const more = String(extra ?? '').split(',').map(s => s.trim()).filter(Boolean)
  return [...LIVE_MASKS.map(m => m.selector), ...more]
}

/** Why the page's shell is not the one the picture was meant to show, or null. */
export function shellFailure({ expected, found }) {
  if (!expected) return null
  if (found == null || found === '') return `the page has no data-shell (expected ${expected})`
  if (found !== expected) return `data-shell is ${found}, expected ${expected}`
  return null
}

const CUSTOMER = 'seed-look-customer@example.invalid'

/**
 * Why the browser was not in the session the picture was meant for, or null. `who` is what the
 * page's own GET /api/auth/me answered from inside the browser ({ role: null } when signed out),
 * or null when it could not be asked. A cell is labelled with its session only when this is null.
 */
export function sessionFailure({ session, who }) {
  if (!who || typeof who !== 'object') return 'could not tell who the browser is signed in as'
  const as = who.role ? `signed in as ${who.email ?? who.role}` : 'signed out'
  if (session === 'signed-out') return who.role ? `${as}, expected signed out` : null
  if (session === 'customer') return who.role && who.email === CUSTOMER ? null : `${as}, expected ${CUSTOMER}`
  if (session === 'admin') return who.role === 'ADMIN' ? null : `${as}, expected an admin`
  return `unknown session ${session}`
}

const slug = text => String(text).replace(/\[([^\]]+)\]/g, '$1').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase()

/** The file name of one cell's picture: <preset>-<width>-<session>-<page>-<state>.png. */
export function pictureName({ preset, width, session, route, state }) {
  const page = route === '/' ? 'home' : slug(route)
  return `${preset}-${width}-${session}-${page}${state ? `-${slug(state)}` : ''}.png`
}

/**
 * The share of pixels (0 to 1) that differ between two raw pictures of the same size by more
 * than `distance` in any channel. `ignore` is a list of { x, y, w, h } rectangles (needs `width`)
 * left out of the comparison and of the count.
 */
export function differingShare(a, b, { channels = 4, distance = 8, width = null, ignore = [] } = {}) {
  if (a.length !== b.length) throw new Error(`the pictures are not the same size: ${a.length} and ${b.length} bytes`)
  const pixels = a.length / channels
  const skip = (i) => {
    if (!ignore.length || !width) return false
    const x = i % width, y = Math.floor(i / width)
    return ignore.some(r => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h)
  }
  let counted = 0, differing = 0
  for (let i = 0; i < pixels; i++) {
    if (skip(i)) continue
    counted++
    const at = i * channels
    for (let c = 0; c < channels; c++) {
      if (Math.abs(a[at + c] - b[at + c]) > distance) { differing++; break }
    }
  }
  return counted === 0 ? 0 : differing / pixels
}
