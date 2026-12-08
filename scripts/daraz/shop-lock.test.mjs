// The lock shared by a shop's catalog run and the website's price saves: a save lands wholly before the run
// reads the rules or wholly after it has written its prices. No database: the wait is pure, and the rest is read
// from the source of the four places that must agree.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { LOCK_BUSY, LOCK_TRIES, LOCK_WAIT_MS, RUN_LOCK_TRIES, RUN_LOCK_WAIT_MS, catalogLockName, waitForShopLock } from './shop-lock.mjs'

const src = file => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
/** The text of one exported function, to its closing brace at column 0. */
function body(source, name) {
  const start = source.search(new RegExp(`^export (?:async )?function ${name}\\b`, 'm'))
  assert.ok(start >= 0, `${name} not found`)
  return source.slice(start, source.indexOf('\n}\n', start) + 3)
}

test('the save asks a few times, a short wait apart, and then gives up', async () => {
  const waits = []
  const sleep = async ms => { waits.push(ms) }
  let asked = 0
  assert.equal(await waitForShopLock(async () => { asked++; return true }, { sleep }), true)
  assert.deepEqual([asked, waits], [1, []], 'a free lock is taken at once')

  asked = 0
  assert.equal(await waitForShopLock(async () => ++asked === 3, { sleep }), true)
  assert.deepEqual([asked, waits], [3, [LOCK_WAIT_MS, LOCK_WAIT_MS]])

  asked = 0; waits.length = 0
  assert.equal(await waitForShopLock(async () => { asked++; return false }, { sleep }), false)
  assert.equal(asked, LOCK_TRIES)
  assert.equal(waits.length, LOCK_TRIES - 1, 'no wait after the last try')
  // Bounded: a few seconds, never a request that hangs behind a run that takes minutes.
  assert.ok((LOCK_TRIES - 1) * LOCK_WAIT_MS <= 5000)
  assert.equal(LOCK_BUSY, 'Prices are being copied from Daraz right now. Try again in a minute.')
})

test('the save and the run take the same lock', () => {
  assert.equal(catalogLockName('shop-1'), 'daraz-catalog:shop-1')
  const lib = src('scripts/daraz/catalog-lib.mjs')
  // The run: a session lock on hashtext('daraz-catalog:' || <shop id>), taken and released with the same text.
  assert.equal([...lib.matchAll(/hashtext\('daraz-catalog:' \|\| \$1\)/g)].length, 2)
  // The save: the transaction form, on hashtext of the same text. A single-key advisory lock is one lock space.
  const save = src('src/lib/vendor/product-price.ts')
  assert.match(body(save, 'lockShop'), /SELECT pg_try_advisory_xact_lock\(hashtext\(\$\{catalogLockName\(shopId\)\}\)\) AS locked/)
  assert.match(body(save, 'lockShop'), /waitForShopLock\(/)
})

test('both price saves take the lock first, inside their transaction, and answer "busy" without writing', () => {
  const product = body(src('src/lib/vendor/product-price.ts'), 'setProductPrice')
  const tx = product.slice(product.indexOf('prisma.$transaction(async tx =>'))
  assert.ok(tx.indexOf('if (!(await lockShop(tx, product.shopId))) throw new ShopBusy()') > 0, 'the product save takes no lock')
  for (const later of ['tx.product.updateMany(', 'tx.product.findUniqueOrThrow(', 'planProductSave(', 'writePlan(']) {
    assert.ok(tx.indexOf('lockShop(tx') < tx.indexOf(later), `the product save reaches ${later} before the lock`)
  }
  assert.match(product, /if \(e instanceof ShopBusy\) return SHOP_BUSY/)

  const shop = body(src('src/lib/vendor/queries.ts'), 'setPriceRule')
  const stx = shop.slice(shop.indexOf('prisma.$transaction(async tx =>'))
  assert.ok(stx.indexOf('if (!(await lockShop(tx, shopId))) throw new ShopBusy()') > 0, 'the shop rule save takes no lock')
  for (const later of ['tx.shop.updateMany(', 'applyShopRule(tx']) {
    assert.ok(stx.indexOf('lockShop(tx') < stx.indexOf(later), `the shop rule save reaches ${later} before the lock`)
  }
  assert.match(shop, /if \(e instanceof ShopBusy\) return SHOP_BUSY/)
  // Nothing of a price is written by either outside that transaction.
  assert.equal([...product.matchAll(/prisma\.product\.update/g)].length, 0)
  assert.equal([...shop.matchAll(/prisma\.shop\.update/g)].length, 0)
  assert.match(src('src/lib/vendor/product-price.ts'), /export const SHOP_BUSY: Refusal = \{ error: LOCK_BUSY, status: 409 \}/)
})

test('the run reads the shop\'s rule and the product rules under its lock, after Daraz has answered and before it plans', () => {
  const lib = src('scripts/daraz/catalog-lib.mjs')
  const run = lib.slice(lib.indexOf('export async function syncShopCatalog'))
  const at = text => { const i = run.indexOf(text); assert.ok(i >= 0, `${text} not in the run`); return i }
  assert.ok(at('await fetchRaw(shop)') < at('await freshShopRule(db, shop)'))
  assert.ok(at('await freshShopRule(db, shop)') < at('await loadPricing(db, scope)'))
  assert.ok(at('await loadPricing(db, scope)') < at('planShop(raw, existing, shop, controls,'))
  assert.ok(at('planShop(raw, existing, shop, controls,') < at("await db.query('BEGIN')\n    try {\n      for (const c of applied)"))
  // Each is read once: nothing planned with is carried over from before the lock.
  assert.equal([...run.matchAll(/freshShopRule\(/g)].length, 1)
  assert.equal([...run.matchAll(/loadPricing\(/g)].length, 1)
  assert.match(run, /vendorPricing\(all, pricing, ruled\)/)
  // And the run is only ever called holding the lock.
  const sync = src('scripts/daraz/catalog-sync.mjs')
  const locked = sync.slice(sync.indexOf('await withShopLock(db, shop.shopId, async () => {'))
  assert.ok(locked.indexOf('syncShopCatalog(') > 0 && locked.indexOf('syncShopCatalog(') < locked.indexOf('if (!got.locked)'))
})

test('a run waits out a save: longer than the longest save may hold the lock', () => {
  const sync = src('scripts/daraz/catalog-sync.mjs')
  assert.match(sync, /\}, \{ tries: RUN_LOCK_TRIES, waitMs: RUN_LOCK_WAIT_MS \}\)/)
  const longest = Number(/export const SHOP_RULE_TIMEOUT_MS = ([\d_]+)/.exec(src('src/lib/vendor/product-price.ts'))[1].replace(/_/g, ''))
  assert.ok((RUN_LOCK_TRIES - 1) * RUN_LOCK_WAIT_MS > longest, 'a run could skip a shop while a save is still allowed to run')
})
