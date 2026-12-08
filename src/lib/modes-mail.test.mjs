import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { orderableIds, remindableLines } from './abandoned-cart-lines.ts'

// The dispatch line of a holiday that still takes orders (mail and success page), and the two
// nudges that stay quiet while the store takes no orders. The templates start with
// `import 'server-only'`, so they are held by reading their source, comments taken out first.

const root = fileURLToPath(new URL('../../', import.meta.url))
const read = path => readFileSync(root + path, 'utf8').replace(/\r\n/g, '\n')
const strip = text => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/([^:'"`\\])\/\/.*$/gm, '$1')
const src = path => strip(read(path))

const LOOKS = [
  'src/lib/emails/order-confirmation.ts',                     // the branded look renders through it
  'src/lib/emails/templates/order-confirmed/compact.ts',
  'src/lib/emails/templates/order-confirmed/minimal.ts',
]

test('each order-confirmed look appends dispatchParagraph', () => {
  for (const file of LOOKS) {
    const text = src(file)
    assert.match(text, /import \{ dispatchParagraph \} from '[./]+dispatch-note'/, file)
    // Once, and glued to the closing tag before it: with no note the mail gains not one byte.
    assert.equal(text.split('${dispatchParagraph(data.dispatchNote, escapeHtml)}').length - 1, 1, file)
    assert.match(text, /<\/(table|p)>\$\{dispatchParagraph\(data\.dispatchNote, escapeHtml\)\}\n/, file)
  }
  assert.match(src('src/lib/emails/templates/order-confirmed/branded.ts'), /renderOrderConfirmation/)
  assert.match(src('src/lib/emails/order-confirmation.ts'), /dispatchNote\?:\s+string \| null/)
})

test('the order route gives the mail the note of the moment the order is written', () => {
  const text = src('src/app/api/orders/route.ts')
  assert.match(text, /const siteMode = effectiveSiteMode\(maintenance, placedAt\)/)
  assert.match(text, /dispatchNote: siteMode\.dispatchFrom \? siteMode\.strip : null/)
})

test('the success page passes the order createdAt to effectiveSiteMode', () => {
  const text = src('src/app/(shop)/checkout/success/[orderId]/page.tsx')
  assert.match(text, /effectiveSiteMode\(settings\.maintenance, order\.createdAt\)/)
  assert.match(text, /dispatchLineFor\(placedMode\.dispatchFrom, nepalDayOf\(new Date\(\)\)\) \? placedMode\.strip : null/)
  // Both layouts draw it.
  assert.equal(text.split('{dispatchLine && <p').length - 1, 2)
})

test('back-in-stock returns before stamping notifiedAt while orders are blocked', () => {
  const text = src('src/lib/back-in-stock.ts')
  const body = text.slice(text.indexOf('export async function runBackInStockNotifications'))
  const gate = body.indexOf('ordersBlocked')
  assert.ok(gate > 0)
  assert.match(body, /effectiveSiteMode\(settings\.maintenance, new Date\(\)\)\.ordersBlocked\) \{\s*return \{ notified: 0, productsInStock: 0, skipped: 'orders-blocked' \}/)
  // The check sits before the first query, the first mail and the stamp.
  assert.ok(gate < body.indexOf('prisma.'))
  assert.ok(gate < body.indexOf('sendEmailLogged('))
  assert.ok(gate < body.indexOf('notifiedAt: new Date()'))
})

test('abandoned-cart recovery does not run while orders are blocked', () => {
  const text = src('src/lib/abandoned-cart.ts')
  const body = text.slice(text.indexOf('export async function runAbandonedCartRecovery'))
  const gate = body.indexOf('ordersBlocked')
  assert.ok(gate > 0)
  assert.match(body, /effectiveSiteMode\(settings\.maintenance, new Date\(\)\)\.ordersBlocked\) \{\s*return \{ total: 0, whatsapp: 0, email: 0, skipped: 'orders-blocked' \}/)
  // Before any cart is read, any message sent, any cart marked as reminded.
  assert.ok(gate < body.indexOf('prisma.'))
  assert.ok(gate < body.indexOf('waAbandonedCart('))
  assert.ok(gate < body.indexOf('reminded: true'))
  assert.match(body, /orderableIds\([\s\S]*shopId => blockFor\(scope, shopId\)\)/)
})

test('a reminder leaves out the products of a shop that takes no orders', () => {
  const products = [
    { id: 'house', shopId: null },
    { id: 'open', shopId: 's-open' },
    { id: 'closed', shopId: 's-closed' },
    { id: 'idle', shopId: 's-idle' },
  ]
  const blockOf = shopId => (shopId === 's-closed' ? 'closed' : shopId === 's-idle' ? 'not-open' : null)
  const ids = orderableIds(products, blockOf)
  assert.deepEqual([...ids].sort(), ['house', 'open'])

  const lines = [
    { id: 'house', name: 'A', quantity: 1, price: 10 },
    { id: 'closed', name: 'B', quantity: 2, price: 20 },
    { id: null, name: 'Old line', quantity: 1, price: 5 },
  ]
  assert.deepEqual(remindableLines(lines, ids).map(l => l.name), ['A', 'Old line'])
  // A cart whose every known line is of a shop that takes no orders is left with nothing to say.
  assert.deepEqual(remindableLines([lines[1]], ids), [])
})

test('with every shop orderable the reminder names what it named before', () => {
  const products = [{ id: 'a', shopId: null }, { id: 'b', shopId: 's1' }]
  assert.deepEqual([...orderableIds(products, () => null)], ['a', 'b'])
  assert.deepEqual([...orderableIds([], () => null)], [])
})

// ── Fixes from review: a cart waiting on a shop that is only closed for now ──

import { cartDecision, waitingIds } from './abandoned-cart-lines.ts'

test('a cart emptied only by a shop that is closed for now is not marked as reminded', () => {
  const products = [
    { id: 'house', shopId: null }, { id: 'limit', shopId: 's-limit' }, { id: 'idle', shopId: 's-idle' },
  ]
  const blockOf = shopId => (shopId === 's-limit' ? 'closed' : shopId === 's-idle' ? 'not-open' : null)
  const orderable = orderableIds(products, blockOf)
  const waiting = waitingIds(products, blockOf)
  assert.deepEqual([...waiting], ['limit'])
  const line = id => ({ id, name: String(id), quantity: 1, price: 10 })
  // Only the closed shop's product: nothing to say now, and the cart waits.
  assert.deepEqual(cartDecision([line('limit')], orderable, waiting), { items: [], mark: false })
  // Beside a product that is gone for good, it still waits.
  assert.deepEqual(cartDecision([line('limit'), line('gone')], orderable, waiting), { items: [], mark: false })
  // Every line gone for good (hidden, blocked, or of a shop that does not sell): finished.
  assert.deepEqual(cartDecision([line('gone'), line('idle')], orderable, waiting), { items: [], mark: true })
  // Something to name: the reminder goes out and the cart is finished.
  const sent = cartDecision([line('house'), line('limit')], orderable, waiting)
  assert.deepEqual([sent.items.map(i => i.name), sent.mark], [['house'], true])
  assert.equal(cartDecision([line(null)], orderable, waiting).mark, true)
  // The house shop at its limit (products with no shop) waits too.
  const full = shopId => (shopId === null ? 'closed' : null)
  assert.deepEqual(cartDecision([line('house')], orderableIds(products, full), waitingIds(products, full)), { items: [], mark: false })
})

test('the recovery run skips a waiting cart before it sends or marks anything', () => {
  const text = src('src/lib/abandoned-cart.ts')
  const loop = text.slice(text.indexOf('for (const cart of eligible)'))
  const skip = loop.indexOf('if (!mark) { waited++; continue }')
  assert.ok(skip > 0)
  assert.ok(skip < loop.indexOf('waAbandonedCart('))
  assert.ok(skip < loop.indexOf('reminded: true'))
  assert.match(text, /waitingIds\(products, shopId => blockFor\(scope, shopId\)\)/)
})

test('a cart stops waiting for a closed shop once it is older than 7 days', async () => {
  const { cartDecision: decide, CART_WAIT_DAYS } = await import('./abandoned-cart-lines.ts')
  assert.equal(CART_WAIT_DAYS, 7)
  const l = id => ({ id, name: id, quantity: 1, price: 100 })
  const now = new Date('2027-03-20T06:00:00Z')
  const ago = days => ({ savedAt: new Date(now.getTime() - days * 86_400_000), now })
  const none = new Set()
  const waiting = new Set(['closed'])
  // Still inside the 7 days (and exactly at them): it waits, unmarked.
  assert.deepEqual(decide([l('closed')], none, waiting, ago(6)), { items: [], mark: false })
  assert.deepEqual(decide([l('closed')], none, waiting, ago(7)), { items: [], mark: false })
  // Older: marked as reminded with nothing to send.
  assert.deepEqual(decide([l('closed')], none, waiting, ago(7.01)), { items: [], mark: true })
  // A cart with something to name is reminded whatever its age, and with no age given nothing changes.
  assert.equal(decide([l('open'), l('closed')], new Set(['open']), waiting, ago(30)).items.length, 1)
  assert.deepEqual(decide([l('closed')], none, waiting), { items: [], mark: false })
  const runner = (await import('node:fs')).readFileSync(new URL('./abandoned-cart.ts', import.meta.url), 'utf8')
  assert.match(runner, /cartDecision\(lines\.get\(cart\.id\) \?\? \[\], visible, waiting, \{ savedAt: cartSavedAt\(cart\.expiresAt\), now: new Date\(\) \}\)/)
})

test("the 7 days run from the cart's last save, so a returning customer's new cart gets them in full", async () => {
  const lines = await import('./abandoned-cart-lines.ts')
  const fs = await import('node:fs')
  const now = new Date('2027-03-20T06:00:00Z')
  // One row per phone: created a month ago, saved again an hour ago (its reminder time is an hour ahead).
  const expiresAt = new Date(now.getTime() + 3_600_000)
  const savedAt = lines.cartSavedAt(expiresAt)
  assert.equal(savedAt.toISOString(), '2027-03-20T05:00:00.000Z')
  const l = { id: 'closed', name: 'x', quantity: 1, price: 1 }
  assert.deepEqual(lines.cartDecision([l], new Set(), new Set(['closed']), { savedAt, now }), { items: [], mark: false })
  // The route sets that time on create and on every update, the same 2 hours, and never touches createdAt.
  const route = fs.readFileSync(new URL('../app/api/cart/abandon/route.ts', import.meta.url), 'utf8')
  assert.equal(lines.CART_REMIND_HOURS, 2)
  assert.equal(route.split('expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000)').length - 1, 2)
  const runner = fs.readFileSync(new URL('./abandoned-cart.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(runner, /cart\.createdAt/)
})
