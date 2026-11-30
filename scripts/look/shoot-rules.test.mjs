import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { LIVE_MASKS, FREEZE_CSS, shellFailure, differingShare, masksFor, maskCss, pictureName, selectorClasses, sessionFailure } from './shoot-rules.mjs'

test('the live masks name the countdown, the viewers line and the trending stack', () => {
  const names = new Set(LIVE_MASKS.map(m => m.name))
  for (const name of ['countdown', 'viewers', 'trending', 'live']) assert.ok(names.has(name), name)
  assert.ok(LIVE_MASKS.some(m => m.selector === '[data-mk-live]'))
  // Several countdowns: the deals section, the hero deal, the deals page and the product page.
  assert.ok(LIVE_MASKS.filter(m => m.name === 'countdown').length >= 4)
})

test('every live mask names classes its component really has', () => {
  // A Classic component may not gain an attribute, so the masks find live parts by the classes
  // they already carry. If a component is rewritten, this fails instead of a mask quietly missing.
  for (const mask of LIVE_MASKS) {
    if (!mask.source) continue
    const text = fs.readFileSync(new URL(`../../${mask.source}`, import.meta.url), 'utf8')
    for (const cls of selectorClasses(mask.selector)) assert.ok(text.includes(cls), `${cls} of ${mask.selector} is not in ${mask.source}`)
  }
})

test('no live mask holds a backslash (the browse tool drops them from the code it runs)', () => {
  for (const mask of LIVE_MASKS) assert.ok(!mask.selector.includes('\\'), mask.selector)
})

test('a mask is a flat grey block that keeps its place, also for parts that arrive later', () => {
  const css = maskCss(['.a', '[data-mk-live]'])
  assert.match(css, /\.a\{background:#7f7f7f!important;color:transparent!important[^}]*\}/)
  assert.match(css, /\.a \*\{visibility:hidden!important\}/)
  assert.match(css, /\[data-mk-live\] \*\{visibility:hidden!important\}/)
  // Nothing that would move the page: no display, no size.
  assert.ok(!/display|width|height/.test(css))
})

test('the class names of a selector are read with Tailwind escapes undone', () => {
  assert.deepEqual(selectorClasses('div.hidden.lg\\:flex.flex-col'), ['hidden', 'lg:flex', 'flex-col'])
  assert.deepEqual(selectorClasses('div.hidden[class~="lg:flex"]'), ['hidden', 'lg:flex'])
  assert.deepEqual(selectorClasses('span:has(> .animate-pulse.bg-green-400)'), ['animate-pulse', 'bg-green-400'])
  assert.deepEqual(selectorClasses('[data-mk-live]'), [])
})

test('motion is frozen: no animation, no transition, no caret', () => {
  for (const word of ['animation:none!important', 'transition:none!important', 'caret-color:transparent!important']) assert.ok(FREEZE_CSS.includes(word), word)
  assert.ok(FREEZE_CSS.startsWith('*,*::before,*::after{'))
})

test('a page whose shell is not the expected one is a failure', () => {
  assert.equal(shellFailure({ expected: 'marketplace', found: 'marketplace' }), null)
  assert.match(shellFailure({ expected: 'marketplace', found: 'classic' }), /classic/)
  assert.match(shellFailure({ expected: 'marketplace', found: null }), /no data-shell/)
  assert.match(shellFailure({ expected: 'classic', found: 'marketplace' }), /marketplace/)
  // Nothing expected: nothing to fail.
  assert.equal(shellFailure({ expected: null, found: 'classic' }), null)
})

test('a picture taken in another session than the one asked for is a failure', () => {
  const customer = 'seed-look-customer@example.invalid'
  assert.equal(sessionFailure({ session: 'signed-out', who: { role: null } }), null)
  assert.equal(sessionFailure({ session: 'customer', who: { role: 'CUSTOMER', email: customer } }), null)
  assert.equal(sessionFailure({ session: 'admin', who: { role: 'ADMIN', email: 'someone@example.invalid' } }), null)
  assert.match(sessionFailure({ session: 'signed-out', who: { role: 'CUSTOMER', email: customer } }), /signed in as seed-look-customer/)
  assert.match(sessionFailure({ session: 'customer', who: { role: null } }), /signed out/)
  assert.match(sessionFailure({ session: 'customer', who: { role: 'ADMIN', email: 'a@example.invalid' } }), /a@example\.invalid/)
  assert.match(sessionFailure({ session: 'admin', who: { role: 'CUSTOMER', email: customer } }), /expected an admin/)
  // Nobody could say who the browser is: that is not a pass either.
  assert.match(sessionFailure({ session: 'signed-out', who: null }), /could not tell/)
})

test('the masks are the live ones plus whatever the step adds', () => {
  assert.deepEqual(masksFor(null), LIVE_MASKS.map(m => m.selector))
  assert.deepEqual(masksFor('.a, .b'), [...LIVE_MASKS.map(m => m.selector), '.a', '.b'])
})

test('two equal pictures differ by nothing; one changed pixel in four is a quarter', () => {
  const a = Buffer.from([0, 0, 0, 255, 255, 255, 10, 10, 10, 50, 60, 70])
  assert.equal(differingShare(a, Buffer.from(a), { channels: 3 }), 0)
  const b = Buffer.from(a); b[0] = 200
  assert.equal(differingShare(a, b, { channels: 3 }), 0.25)
  // A colour step smaller than the distance is antialiasing, not a difference.
  const c = Buffer.from(a); c[0] = 6
  assert.equal(differingShare(a, c, { channels: 3 }), 0)
  assert.throws(() => differingShare(a, Buffer.alloc(3), { channels: 3 }), /size/)
})

test('a rectangle given as a mask is not compared', () => {
  // A 2 by 2 picture, the top-left pixel changed and masked.
  const a = Buffer.alloc(12), b = Buffer.alloc(12); b[0] = 255
  assert.equal(differingShare(a, b, { channels: 3, width: 2, ignore: [{ x: 0, y: 0, w: 1, h: 1 }] }), 0)
  assert.equal(differingShare(a, b, { channels: 3, width: 2, ignore: [{ x: 1, y: 1, w: 1, h: 1 }] }), 0.25)
})

test('a picture is named by preset, width, session and page', () => {
  assert.equal(pictureName({ preset: 'bolt', width: 360, session: 'signed-out', route: '/', state: 'plain' }), 'bolt-360-signed-out-home-plain.png')
  assert.equal(pictureName({ preset: 'aurora', width: 1440, session: 'customer', route: '/account/orders/[id]', state: 'shipped' }),
    'aurora-1440-customer-account-orders-id-shipped.png')
})
