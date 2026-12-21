// The write paths of a seller's prices: who may price a product (ownProduct), what one product's save writes
// (setProductPrice), what a shop's rule writes to its catalog (applyShopRule), and the rule a new shop starts on
// (createShop). The decisions are price-save.mjs, run here; that the database code uses them, and nothing
// else, is read from its source.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  HOUSE_SHOP_RULE, NOT_DARAZ, PLATFORM_SHOP_RULE, RULE_SOURCE, SAVE_TOO_SLOW, SITE_PRODUCT_PRICE, TYPED_SOURCE,
  chunks, isTimeout, ownProductWhere, planProductSave, readProductInput, shopRuleBatch, shopRuleGate, siteProductRefusal, startColumns,
} from './price-save.mjs'
import { MANUAL_PRICE_ERROR, NEW_OPTION_NOTE, newOptionIds } from './manual-price.mjs'
import { vendorPricing } from '../../../scripts/daraz/catalog-rules.mjs'

const src = file => readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
function body(source, name) {
  const start = source.search(new RegExp(`^(?:export )?(?:async )?function ${name}\\b`, 'm'))
  assert.ok(start >= 0, `${name} not found`)
  return source.slice(start, source.indexOf('\n}\n', start) + 3)
}

const NOW = new Date('2026-12-08T06:00:00Z')
const access = (over = {}) => ({
  isPlatform: false, vendorId: 'ven-a', shopIds: ['shop-a1', 'shop-a2'], bannedShopIds: [],
  can: ability => ability === 'shops.manage', ...over,
})
const SHOP = { priceRule: 'PERCENT', pricePercent: -8, priceAmount: null }
const row = (over = {}) => ({
  id: 'p1', sku: 'DZ-111', name: 'Lamp', price: 130, salePrice: null, salePriceStartsAt: null, salePriceExpiresAt: null,
  darazPrice: 130, darazSalePrice: null, priceRule: null, priceRuleValue: null, variants: [], shop: SHOP, ...over,
})
const option = (id, over = {}) => ({ id, isActive: true, price: null, darazPrice: null, darazRegularPrice: null, ...over })

// ── ownProduct ───────────────────────────────────────────────────────────────

test('ownProduct: only an owner of a seller\'s account, and only a product in a shop of that account', () => {
  assert.deepEqual(ownProductWhere(access(), 'p1'), { id: 'p1', shopId: { in: ['shop-a1', 'shop-a2'] }, shop: { vendorId: 'ven-a' } })
  // A manager or a packer (no shops.manage), the platform vendor, an owner with no shop: no product at all.
  assert.equal(ownProductWhere(access({ can: a => a === 'catalog.view' || a === 'shop.edit' }), 'p1'), null)
  assert.equal(ownProductWhere(access({ can: () => false }), 'p1'), null)
  assert.equal(ownProductWhere(access({ isPlatform: true }), 'p1'), null)
  assert.equal(ownProductWhere(access({ shopIds: [] }), 'p1'), null)
  // Seller B asking for seller A's product: B's own shops and B's vendor are in the WHERE, so A's row is not found.
  const b = ownProductWhere(access({ vendorId: 'ven-b', shopIds: ['shop-b1'] }), 'p-of-a')
  assert.deepEqual([b.shopId.in, b.shop.vendorId], [['shop-b1'], 'ven-b'])

  const code = src('src/lib/vendor/product-price.ts')
  const own = body(code, 'ownProduct')
  assert.match(own, /const mine = ownProductWhere\(access, productId\)/)
  assert.match(own, /if \(!mine\) return null\n\s+const product = await prisma\.product\.findFirst\(\{ where: mine, select: OWN_SELECT \}\)/)
  // Both the read and the write of a product's price start from it.
  assert.match(body(code, 'getProductPrice'), /await ownProduct\(access, productId\)/)
  const set = body(code, 'setProductPrice')
  assert.ok(set.indexOf('await ownProduct(access, productId)') < set.indexOf('prisma.$transaction'))
  assert.match(set, /if \(access\.bannedShopIds\.includes\(product\.shopId\)\) return SHOP_BANNED/)
  // The write names the vendor and the ban again: a shop banned or moved since the read changes nothing.
  assert.match(set, /where: \{ id: productId, shopId: product\.shopId, shop: \{ vendorId: access\.vendorId, bannedAt: null \} \}/)
})

test('a shop\'s rule: owners of a seller\'s account only, never a shop of the platform vendor', () => {
  assert.equal(shopRuleGate(access(), 'shop-a1'), null)
  assert.equal(shopRuleGate(access({ can: a => a === 'shop.edit' }), 'shop-a1'), 'hidden', 'a manager')
  assert.equal(shopRuleGate(access(), 'shop-b1'), 'hidden', 'another seller\'s shop')
  assert.equal(shopRuleGate(access({ bannedShopIds: ['shop-a1'] }), 'shop-a1'), 'banned')
  // The platform vendor: the house shop and every other shop of its own.
  assert.equal(shopRuleGate(access({ isPlatform: true }), 'shop-a1', { isHouse: true }), 'house')
  assert.equal(shopRuleGate(access({ isPlatform: true }), 'shop-a2'), 'platform')
  assert.ok(HOUSE_SHOP_RULE.includes('managed in Settings') && PLATFORM_SHOP_RULE.includes('platform'))

  const set = body(src('src/lib/vendor/queries.ts'), 'setPriceRule')
  assert.match(set, /const gate = shopRuleGate\(access, shopId, \{ isHouse: shop \? isHouseShop\(access, shop\) : false \}\)/)
  assert.match(set, /if \(gate === 'hidden' \|\| !shop\) return null/)
  assert.match(set, /if \(gate === 'house'\) return \{ error: HOUSE_SHOP_RULE \}\n\s+if \(gate === 'platform'\) return \{ error: PLATFORM_SHOP_RULE \}/)
  assert.ok(set.indexOf("gate === 'platform'") < set.indexOf('prisma.$transaction'), 'a platform shop is refused before anything is written')
  // The panel is not offered the form on a platform shop either.
  assert.match(src('src/lib/vendor/queries.ts'), /priceRule: access\.can\('shops\.manage'\) && !access\.isPlatform && !s\.bannedAt,/)
})

// ── setProductPrice ──────────────────────────────────────────────────────────

test('setProductPrice: the body is read before anything is written', () => {
  assert.deepEqual(readProductInput(row(), { mode: 'DEFAULT' }), { rule: null, typed: false })
  assert.deepEqual(readProductInput(row(), { mode: 'AMOUNT', value: -20 }), { rule: { mode: 'AMOUNT', value: -20 }, typed: false })
  assert.equal(readProductInput(row(), { mode: 'MANUAL', price: 125 }).typed, true)
  assert.equal(readProductInput(row(), { mode: 'MANUAL', variants: [] }).typed, true)
  assert.equal(readProductInput(row(), { mode: 'MANUAL' }).typed, false)
  assert.equal(readProductInput(row(), { mode: 'SAME', price: 125 }).typed, false, 'a typed price only counts under MANUAL')
  for (const bad of [{ mode: 'PERCENT', value: 150 }, { mode: 'AMOUNT', value: 1.5 }, { mode: 'NOPE' }, {}]) assert.ok(readProductInput(row(), bad).error, JSON.stringify(bad))
  // A product made by hand has no Daraz price to follow.
  for (const sku of [null, '', 'HAND-1', 'DZ-12-A']) assert.deepEqual(readProductInput(row({ sku }), { mode: 'SAME' }), { error: NOT_DARAZ })
})

test('setProductPrice: a product made on the website is priced in its editor, 409 before the body is read', () => {
  assert.equal(SITE_PRODUCT_PRICE, "Set this product's price in its editor.")
  assert.deepEqual(siteProductRefusal({ master: 'SITE' }), { error: SITE_PRODUCT_PRICE, status: 409 })
  assert.equal(siteProductRefusal({ master: 'DARAZ' }), null)
  assert.equal(siteProductRefusal({}), null)

  const code = src('src/lib/vendor/product-price.ts')
  assert.match(code, /const PRODUCT_SELECT = \{[^}]*\bmaster: true\b/)
  const set = body(code, 'setProductPrice')
  const refusal = set.indexOf('siteProductRefusal(product)')
  assert.ok(refusal > set.indexOf('await ownProduct(access, productId)'), 'after the product is found')
  assert.ok(refusal < set.indexOf('readProductInput('), 'before the body is read')
  assert.ok(refusal < set.indexOf('prisma.$transaction'), 'before anything is written')
})

test('setProductPrice: a rule is applied at once from the stored Daraz figures, as a rule move', () => {
  // Back to the shop's rule (8% below): Daraz 130 → 120.
  const follow = planProductSave(row({ price: 130 }), { mode: 'DEFAULT' }, NOW)
  assert.deepEqual([follow.plan.product.price, follow.source, follow.applied, follow.changed], [120, RULE_SOURCE, true, true])
  assert.equal(follow.plan.history.newPrice, 120)
  // Its own rule replaces the shop's.
  const own = planProductSave(row({ priceRule: 'AMOUNT', priceRuleValue: -20 }), {}, NOW)
  assert.equal(own.plan.product.price, 110)
  assert.equal(planProductSave(row({ priceRule: 'SAME' }), {}, NOW).plan.product.price, 130)
  // Already at the right price: applied, nothing to write, no history row.
  const still = planProductSave(row({ price: 120 }), {}, NOW)
  assert.deepEqual([still.applied, still.changed, still.plan.history], [true, false, null])
  // No Daraz price stored yet: the rule is saved and waits for the next copy.
  assert.deepEqual(planProductSave(row({ darazPrice: null }), {}, NOW), { plan: null, source: RULE_SOURCE, applied: false, changed: false })
})

test('setProductPrice: "I set this price myself" writes the typed price, or keeps the prices when none is sent', () => {
  const manual = row({ priceRule: 'MANUAL', price: 120, salePrice: 110 })
  const typed = planProductSave(manual, { mode: 'MANUAL', price: 125 }, NOW)
  assert.deepEqual(typed.plan.product, { price: 125, salePrice: null, salePriceStartsAt: null, salePriceExpiresAt: null })
  assert.deepEqual([typed.source, typed.applied, typed.changed], [TYPED_SOURCE, true, true])
  assert.deepEqual(planProductSave(manual, { mode: 'MANUAL' }, NOW), { plan: null, source: TYPED_SOURCE, applied: false, changed: false })
  // A price that cannot be read refuses the whole save: the caller throws, and the rule written just before rolls back.
  assert.deepEqual(planProductSave(manual, { mode: 'MANUAL', price: '12.5' }, NOW), { error: MANUAL_PRICE_ERROR })
  // Options with their own prices: every one is priced, the product shows the lowest.
  const options = [option('v1', { price: 120 }), option('v2', { price: 150 })]
  const each = planProductSave({ ...manual, variants: options }, { mode: 'MANUAL', variants: [{ id: 'v1', price: 140 }, { id: 'v2', price: 110 }] }, NOW)
  assert.equal(each.plan.product.price, 110)
  assert.deepEqual(each.plan.variants, [{ id: 'v1', price: 140 }, { id: 'v2', price: 110 }])
  assert.ok(planProductSave({ ...manual, variants: options }, { mode: 'MANUAL', variants: [{ id: 'v1', price: 140 }] }, NOW).error)

  const set = body(src('src/lib/vendor/product-price.ts'), 'setProductPrice')
  assert.match(set, /const save = planProductSave\(fresh, input, now\)/)
  assert.match(set, /if \('error' in save\) throw new Refused\(save\.error\)/)
  assert.match(set, /if \(save\.plan\) await writePlan\(tx, fresh, save\.plan, \{ shopId: product\.shopId, source: save\.source \}\)/)
  // The row planned from is read inside the transaction, after the rule is written and under the shop's lock.
  assert.ok(set.indexOf('tx.product.updateMany(') < set.indexOf('tx.product.findUniqueOrThrow('))
  assert.ok(set.indexOf('tx.product.findUniqueOrThrow(') < set.indexOf('planProductSave('))
  assert.match(set, /data: \{ priceRule: rule\?\.mode \?\? null, priceRuleValue: rule \? rule\.value : null, priceRuleAt: now \}/)
})

test('setProductPrice (a seller\'s product): after a Daraz sale has ended the options are priced from their regular price', () => {
  // Daraz 1000, sale 800, the sale has ended here; the shop's rule is 10% below.
  const ended = row({
    price: 1000, salePrice: 800, salePriceStartsAt: new Date('2026-11-20T00:00:00Z'), salePriceExpiresAt: new Date('2026-12-07T06:00:00Z'),
    darazPrice: 1000, darazSalePrice: 800, shop: { priceRule: 'PERCENT', pricePercent: -10, priceAmount: null },
    variants: [option('v1', { price: 800, darazPrice: 800, darazRegularPrice: 1000 }), option('v2', { price: 960, darazPrice: 960, darazRegularPrice: 1200 })],
  })
  const save = planProductSave(ended, { mode: 'DEFAULT' }, NOW)
  assert.deepEqual([save.plan.product.price, save.plan.product.salePrice], [900, null])
  assert.deepEqual(save.plan.variants, [{ id: 'v1', price: 900 }, { id: 'v2', price: 1080 }], 'not 720 and 864')
  // Rows from before the regular price was stored: the product moves, the options are left as they are.
  const old = { ...ended, variants: ended.variants.map(v => ({ ...v, darazRegularPrice: null })) }
  assert.deepEqual(planProductSave(old, { mode: 'DEFAULT' }, NOW).plan.variants, [])
})

// ── applyShopRule ────────────────────────────────────────────────────────────

const ids = () => { let n = 0; return () => `h${++n}` }

test('applyShopRule: the shop\'s rule moves its followers only, each with a history row', () => {
  const rows = [
    row({ id: 'p1', sku: 'DZ-1', name: 'Follows', price: 130 }),
    row({ id: 'p2', sku: 'DZ-2', name: 'Own rule', price: 130, priceRule: 'AMOUNT', priceRuleValue: -5 }),
    row({ id: 'p3', sku: 'DZ-3', name: 'Typed', price: 99, priceRule: 'MANUAL' }),
    row({ id: 'p4', sku: 'DZ-4', name: 'Already there', price: 120 }),
    row({ id: 'p5', sku: 'DZ-5', name: 'No Daraz price yet', darazPrice: null }),
    row({ id: 'p6', sku: 'DZ-6', name: 'With options', price: 1000, darazPrice: 1000, variants: [
      option('v1', { price: 1000, darazPrice: 1000, darazRegularPrice: 1000 }), option('v2', { price: 1500, darazPrice: 1500, darazRegularPrice: 1500 })] }),
  ]
  const batch = shopRuleBatch(rows, { mode: 'PERCENT', value: -8 }, { now: NOW, newId: ids() })
  assert.deepEqual([batch.total, batch.changes], [3, 2], 'p1, p4 and p6 follow; p1 and p6 move')
  assert.deepEqual(batch.products, [
    { id: 'p1', price: 120, sale: null, starts: null, expires: null },
    { id: 'p6', price: 920, sale: null, starts: null, expires: null },
  ])
  assert.deepEqual(batch.variants, [{ id: 'v1', price: 920 }, { id: 'v2', price: 1380 }])
  assert.deepEqual(batch.history, [
    { id: 'h1', productId: 'p1', sku: 'DZ-1', name: 'Follows', oldPrice: 130, newPrice: 120, oldSalePrice: null, newSalePrice: null, changePercent: -7.7 },
    { id: 'h2', productId: 'p6', sku: 'DZ-6', name: 'With options', oldPrice: 1000, newPrice: 920, oldSalePrice: null, newSalePrice: null, changePercent: -8 },
  ])
  // A product the seller priced, and one with its own rule, are in none of the three lists.
  for (const list of [batch.products, batch.history]) assert.ok(!list.some(r => ['p2', 'p3'].includes(r.id ?? r.productId) || ['p2', 'p3'].includes(r.productId)))
  // Rupees, and "Same as Daraz" bringing a shop back to Daraz's own prices.
  assert.equal(shopRuleBatch(rows, { mode: 'AMOUNT', value: -10 }, { now: NOW, newId: ids() }).products[0].price, 120)
  assert.deepEqual(shopRuleBatch(rows, { mode: 'SAME', value: 0 }, { now: NOW, newId: ids() }).products.map(p => [p.id, p.price]), [['p4', 130]])
})

test('applyShopRule: a running sale keeps its dates as text the database reads; an ended one goes with its dates', () => {
  const starts = new Date('2026-12-01T00:00:00Z'), ends = new Date('2026-12-20T00:00:00Z')
  const live = row({ price: 1000, salePrice: 800, salePriceStartsAt: starts, salePriceExpiresAt: ends, darazPrice: 1000, darazSalePrice: 800 })
  const [p] = shopRuleBatch([live], { mode: 'PERCENT', value: -10 }, { now: NOW, newId: ids() }).products
  assert.deepEqual(p, { id: 'p1', price: 900, sale: 720, starts: '2026-12-01T00:00:00.000Z', expires: '2026-12-20T00:00:00.000Z' })
  const ended = row({ ...live, salePriceExpiresAt: new Date('2026-12-07T00:00:00Z'), variants: [option('v1', { price: 800, darazPrice: 800, darazRegularPrice: 1000 }), option('v2', { price: 960, darazPrice: 960, darazRegularPrice: 1200 })] })
  const out = shopRuleBatch([ended], { mode: 'PERCENT', value: -10 }, { now: NOW, newId: ids() })
  assert.deepEqual(out.products, [{ id: 'p1', price: 900, sale: null, starts: null, expires: null }])
  assert.deepEqual(out.variants, [{ id: 'v1', price: 900 }, { id: 'v2', price: 1080 }], 'from the regular Daraz price, not the ended sale')
})

test('applyShopRule: a large shop is a few statements, not three per product', () => {
  const rows = Array.from({ length: 3200 }, (_, i) => row({ id: `p${i}`, sku: `DZ-${i}`, price: 130 }))
  const batch = shopRuleBatch(rows, { mode: 'PERCENT', value: -8 }, { now: NOW, newId: ids() })
  assert.deepEqual([batch.total, batch.changes, batch.products.length, batch.history.length], [3200, 3200, 3200, 3200])
  assert.deepEqual(chunks(batch.products).map(c => c.length), [500, 500, 500, 500, 500, 500, 200])
  assert.deepEqual(chunks([]), [])
  assert.deepEqual(chunks([1, 2, 3], 2), [[1, 2], [3]])

  const apply = body(src('src/lib/vendor/product-price.ts'), 'applyShopRule')
  assert.match(apply, /const batch = shopRuleBatch\(rows, rule, \{ now, newId: createId \}\)/)
  // One read, then one statement per 500 rows of each table. No per-product writer in a loop.
  assert.equal([...apply.matchAll(/for \(const part of chunks\(batch\.(products|variants|history)\)\)/g)].length, 3)
  assert.equal([...apply.matchAll(/tx\.\$executeRaw`/g)].length, 3)
  assert.doesNotMatch(apply, /writePlan\(|tx\.product\.update\(|tx\.productVariant\.update\(|tx\.priceHistory\.create\(/)
  // Every statement names the shop, and the history rows are the rule's.
  assert.equal([...apply.matchAll(/p\.shop_id = \$\{shopId\}/g)].length, 2)
  assert.match(apply, /'APPLIED', \$\{RULE_SOURCE\}, now\(\) AT TIME ZONE 'UTC', \$\{shopId\}/)
  // The casts are the columns' types: sale dates are timestamp (Prisma DateTime), never timestamptz.
  assert.match(apply, /AS d\(id text, price float8, sale float8, starts timestamp, expires timestamp\)/)
  assert.doesNotMatch(apply, /timestamptz/)
  const schema = src('prisma/schema.prisma')
  assert.match(schema, /salePriceStartsAt\s+DateTime\?\s+@map\("sale_price_starts_at"\)/)
  assert.doesNotMatch(schema, /@db\.Timestamptz/)
  assert.match(apply, /where: \{ shopId, darazPrice: \{ not: null \} \}/)
  assert.match(apply, /return \{ total: batch\.total, changes: batch\.changes \}/)
})

test('a shop rule that cannot finish in time saves nothing and says so; the panel then reads what is stored', () => {
  assert.equal(isTimeout({ code: 'P2028' }), true)
  for (const other of [{ code: 'P2002' }, new Error('x'), null, undefined]) assert.equal(isTimeout(other), false)
  assert.ok(SAVE_TOO_SLOW.includes('nothing was saved') && SAVE_TOO_SLOW.includes('as they were'))
  const set = body(src('src/lib/vendor/queries.ts'), 'setPriceRule')
  // The rule and the prices are one transaction: past its time all of it rolls back.
  const tx = set.slice(set.indexOf('prisma.$transaction(async tx =>'), set.indexOf('} catch (e) {'))
  assert.ok(tx.includes('tx.shop.updateMany(') && tx.includes('applyShopRule(tx, shopId, rule)') && tx.includes('{ timeout: SHOP_RULE_TIMEOUT_MS }'))
  assert.match(set, /if \(isTimeout\(e\)\) return \{ error: SAVE_TOO_SLOW, status: 503 \}/)
  // The route passes the status and the sentence on.
  assert.match(src('src/app/api/vendor/shops/[shopId]/price-rule/route.ts'), /Response\.json\(\{ error: shop\.error \}, \{ status: shop\.status \?\? 400 \}\)/)
  assert.match(src('src/app/api/vendor/products/[id]/price/route.ts'), /Response\.json\(\{ error: out\.error \}, \{ status: out\.status \?\? 400 \}\)/)
  // A save that failed, or whose answer was cut off, makes the form's parents read the shop again.
  const form = src('src/components/vendor/PriceRuleForm.tsx')
  assert.match(form, /\} catch \(err\) \{\n\s+setError\(\(err as Error\)\.message\)\n\s+onFailed\?\.\(\)/)
  assert.match(src('src/components/vendor/ProductsBoard.tsx'), /onFailed=\{\(\) => \{ reloadShops\(\); reload\(\) \}\}/)
  assert.match(src('src/app/(vendor)/vendor/shops/[shopId]/page.tsx'), /onFailed=\{reload\}/)
  // "Now:" is the shop as the server last sent it, never the draft.
  assert.match(form, /Now: <span[^>]*>\{ruleWords\(shop\.rule\)\}<\/span>/)
})

// ── createShop ───────────────────────────────────────────────────────────────

test('createShop: a seller\'s new shop starts on the platform\'s rule of the moment; a platform shop takes none', () => {
  assert.deepEqual(startColumns(false, -8), { priceRule: 'PERCENT', pricePercent: -8, priceAmount: null })
  assert.deepEqual(startColumns(false, 5), { priceRule: 'PERCENT', pricePercent: 5, priceAmount: null })
  // Nothing set yet (0): "Same as Daraz", which is what a shop got before this feature.
  assert.deepEqual(startColumns(false, 0), { priceRule: 'SAME', pricePercent: 0, priceAmount: null })
  assert.deepEqual(startColumns(true, -8), {})
  // The catalog job prices a shop created this way 8% below Daraz: Rs 130 → Rs 120.
  const m = { sku: 'DZ-1', price: 130, salePrice: null, variants: [] }
  assert.equal(vendorPricing([m], { products: [], variants: [] }, startColumns(false, -8)).reprice(m).price, 120)

  const code = src('src/lib/vendor/product-price.ts')
  assert.match(body(code, 'newShopColumns'), /return startColumns\(isPlatform, isPlatform \? 0 : await getSellerDefault\(\)\)/)
  const create = body(src('src/lib/vendor/queries.ts'), 'createShop')
  assert.match(create, /const startRule = await newShopColumns\(access\.isPlatform\)/)
  // Written on the shop's own row at creation, in the one place a shop is made.
  assert.match(create, /tx\.shop\.create\(\{\n\s+data: \{[\s\S]*?\.\.\.startRule,\n\s+\},/)
  assert.equal([...src('src/lib/vendor/queries.ts').matchAll(/shop\.create\(/g)].length, 1)
  // The default is read from the setting and nowhere else changes a shop: saving it touches app_settings only.
  const save = body(code, 'saveSellerDefault')
  assert.match(save, /prisma\.appSetting\.upsert\(/)
  assert.doesNotMatch(save, /prisma\.(shop|product)\./)
})

// ── A new option on a product the seller priced ──────────────────────────────

test('a new Daraz option on a seller-priced product is named until the seller saves the price dialog again', () => {
  const saved = new Date('2026-12-01T10:00:00Z')
  const variants = [
    { id: 'v1', isActive: true, createdAt: new Date('2026-11-01T00:00:00Z') },
    { id: 'v2', isActive: true, createdAt: new Date('2026-12-05T01:00:00Z') },
    { id: 'v3', isActive: false, createdAt: new Date('2026-12-06T01:00:00Z') },
  ]
  assert.deepEqual(newOptionIds({ priceRule: 'MANUAL', priceRuleAt: saved }, variants), ['v2'])
  assert.deepEqual(newOptionIds({ priceRule: 'MANUAL', priceRuleAt: '2026-12-05T02:00:00Z' }, variants), [], 'saved again since')
  // Only for a typed price: a product under a rule prices a new option by that rule.
  for (const priceRule of [null, 'SAME', 'PERCENT', 'AMOUNT']) assert.deepEqual(newOptionIds({ priceRule, priceRuleAt: saved }, variants), [])
  assert.deepEqual(newOptionIds({ priceRule: 'MANUAL', priceRuleAt: null }, variants), [])
  // An old option Daraz brought back, or one that moved here from another product: attached after the save.
  const back = [...variants, { id: 'v4', isActive: true, createdAt: new Date('2026-10-01T00:00:00Z'), attachedAt: new Date('2026-12-06T01:00:00Z') },
    { id: 'v5', isActive: true, createdAt: new Date('2026-10-01T00:00:00Z'), attachedAt: new Date('2026-11-20T01:00:00Z') }]
  assert.deepEqual(newOptionIds({ priceRule: 'MANUAL', priceRuleAt: saved }, back), ['v2', 'v4'])
  assert.equal(NEW_OPTION_NOTE, 'New option from Daraz: check its price')

  // The list says it on the product's row; the dialog marks the option; any save of the dialog moves priceRuleAt.
  const queries = src('src/lib/vendor/queries.ts')
  assert.match(queries, /newOption: newOptionIds\(\{ priceRule, priceRuleAt \}, options\.filter\(o => o\.productId === p\.id\)\)\.length > 0,/)
  assert.match(src('src/components/vendor/ProductsBoard.tsx'), /\{p\.newOption && <span[^>]*>\{NEW_OPTION_NOTE\}<\/span>\}/)
  const code = src('src/lib/vendor/product-price.ts')
  assert.match(body(code, 'stateOf'), /const fresh = newOptionIds\(product, product\.variants\)/)
  assert.match(src('src/components/vendor/ProductPriceDialog.tsx'), /\{state\.newOptions > 0 && \(/)
})
