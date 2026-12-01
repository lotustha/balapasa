import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ROUTES, routesFor, pageFiles, NOT_FOUND_PATH, SAMPLE_PICKS } from './routes.mjs'

const SHOP_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'app', '(shop)')
const everything = { switchOn: true, signedIn: true, checkoutLive: true }

test('every page under src/app/(shop) is in the list, and nothing in the list is missing from disk', () => {
  const onDisk = pageFiles(SHOP_DIR).sort()
  const listed = ROUTES.filter(r => r.name !== 'not-found').map(r => r.path).sort()
  assert.deepEqual(listed, onDisk)
  assert.equal(new Set(ROUTES.map(r => r.path)).size, ROUTES.length, 'a route is listed twice')
  assert.equal(new Set(ROUTES.map(r => r.name)).size, ROUTES.length, 'a name is used twice')
  assert.equal(ROUTES.filter(r => r.name === 'not-found').length, 1)
  assert.equal(ROUTES.length, onDisk.length + 1)
})

test('every route says what it needs, its phase and at least one state', () => {
  for (const r of ROUTES) {
    assert.ok(['none', 'customer', 'switch', 'checkout'].includes(r.needs), `${r.path}: needs`)
    assert.ok(['A', 'B'].includes(r.phase), `${r.path}: phase`)
    assert.ok(Array.isArray(r.states) && r.states.length > 0 && r.states.every(s => typeof s === 'string' && s), `${r.path}: states`)
    assert.equal(new Set(r.states).size, r.states.length, `${r.path}: a state is named twice`)
    assert.match(r.name, /^[a-z0-9-]+$/, `${r.path}: name`)
  }
  const states = p => ROUTES.find(r => r.path === p).states
  assert.deepEqual(states('/cart'), ['empty', 'filled'])
  assert.deepEqual(states('/products/[slug]'), ['plain', 'variants', 'on-sale', 'sold-out', 'closed-shop'])
  assert.deepEqual(states('/shop/[slug]'), ['front', 'catalogue', 'collections', 'deals', 'closed', 'empty'])
})

test('a route that needs the switch is left out when it is off', () => {
  const off = routesFor({ switchOn: false, signedIn: true, checkoutLive: true }).map(r => r.route)
  const on = routesFor(everything).map(r => r.route)
  for (const p of ['/shops', '/shop/[slug]', '/account/following']) {
    assert.ok(!off.includes(p), `${p} with the switch off`)
    assert.ok(on.includes(p), `${p} with the switch on`)
  }
  assert.ok(off.includes('/') && off.includes('/products/[slug]') && off.includes('/account/orders'))
  assert.equal(on.length, ROUTES.length)
})

test('a page for a signed-in customer is left out for a visitor', () => {
  const visitor = routesFor({ switchOn: true, signedIn: false, checkoutLive: true }).map(r => r.route)
  assert.ok(!visitor.some(p => p === '/account' || p.startsWith('/account/')), 'an account page for a visitor')
  for (const p of ['/', '/cart', '/checkout', '/login', '/shops', '/track-order']) assert.ok(visitor.includes(p), p)
  // Following needs both: the switch alone is not enough.
  assert.ok(!visitor.includes('/account/following'))
})

test('a route that needs the new checkout is left out until it is live', () => {
  const routes = [...ROUTES, { path: '/checkout/placed/[checkoutId]', name: 'checkout-placed', needs: 'checkout', states: ['placed'], phase: 'B' }]
  const before = routesFor({ switchOn: true, signedIn: true, checkoutLive: false }, { routes }).map(r => r.route)
  const after = routesFor(everything, { routes, picks: { checkoutId: 'abc' } })
  assert.ok(!before.includes('/checkout/placed/[checkoutId]'))
  assert.equal(after.find(r => r.route === '/checkout/placed/[checkoutId]').path, '/checkout/placed/abc')
})

test('every [param] is given a concrete path', () => {
  const all = routesFor(everything)
  for (const r of all) {
    assert.ok(!/[\[\]]/.test(r.path), `${r.route} was left as ${r.path}`)
    assert.ok(r.path.startsWith('/'), r.path)
  }
  const withParams = ROUTES.filter(r => r.path.includes('['))
  assert.ok(withParams.length >= 7)
  for (const r of withParams) assert.notEqual(all.find(x => x.route === r.path).path, r.path)
  assert.equal(all.find(r => r.name === 'not-found').path, NOT_FOUND_PATH)

  const picked = routesFor(everything, { picks: { slug: 'a b', id: 'order-1', orderId: 'order-2', token: 't', shop: 's' } })
  const at = route => picked.find(r => r.route === route).path
  assert.equal(at('/products/[slug]'), '/products/a%20b')
  assert.equal(at('/shop/[slug]'), '/shop/s')
  assert.equal(at('/account/orders/[id]/return'), '/account/orders/order-1/return')
  assert.equal(at('/checkout/success/[orderId]'), '/checkout/success/order-2')
  assert.equal(at('/invite/[token]'), '/invite/t')
  assert.throws(() => routesFor(everything, { routes: [{ path: '/x/[nothing]', name: 'x', needs: 'none', states: ['plain'], phase: 'A' }] }), /nothing/)
})

test('the seed invite token has the shape the invite page accepts (64 hex), so the invite page opens its real states', () => {
  assert.match(SAMPLE_PICKS.token, /^[a-f0-9]{64}$/)
})
