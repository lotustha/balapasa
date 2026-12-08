import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { buildScope, blockFor, canOpen, isPlatformProduct } from './shop-state.ts'

// What staff tools and admin writes rely on, beyond the order gate: a removed platform shop's
// products stay the platform's to edit, the admin's featured switch reaches every featured
// list, an admin write is not failed by its follow-up stamp, a deleted catalog leaves no
// orphan rows, and a route handler loads the scope once. Mostly reads source, like
// public-scope.test.mjs.

const root = fileURLToPath(new URL('../../../', import.meta.url))
const src = path => readFileSync(root + path, 'utf8').replace(/\r\n/g, '\n')

const now = new Date('2026-11-30T06:00:00Z')
const facts = (over = {}) => ({
  status: 'ACTIVE', listed: true, vendorStatus: 'ACTIVE', isPlatform: false,
  dailyOrderLimit: null, ordersToday: 0, catalogSyncedAt: new Date(now.getTime() - 3_600_000), ...over,
})
const house = () => ({ id: 'house', slug: 'trendwave', catalogBackfilledAt: now, facts: facts({ isPlatform: true }) })
const removed = () => ({ id: 'old', slug: 'old-shop', catalogBackfilledAt: null, facts: facts({ isPlatform: true, status: 'ARCHIVED' }) })

// ── A removed platform shop ──────────────────────────────────────────────────

test('the scope reads every platform shop, removed ones too', () => {
  const text = src('src/lib/catalog/scope.ts')
  assert.match(text, /WHERE s\.status <> 'ARCHIVED' OR s\.slug = 'trendwave' OR v\.is_platform\n/)
})

test('a removed platform shop is the platform\'s to edit and is public nowhere', () => {
  for (const live of [false, true]) {
    const scope = buildScope([house(), removed()], { live, now })
    assert.equal(isPlatformProduct(scope, 'old'), true)
    assert.deepEqual(scope.platformShopIds, ['house', 'old'])
    assert.deepEqual(scope.pageShopIds, ['house'])
    assert.deepEqual(scope.listShopIds, ['house'])
    assert.deepEqual(scope.orderShopIds, ['house'])
    assert.equal(blockFor(scope, 'old'), 'hidden')
    assert.equal(canOpen(scope, { shopId: 'old', isActive: true }), false)
  }
})

test('the admin preview cannot open a removed shop', () => {
  const scope = buildScope([house(), removed()], { live: false, now, forceLive: true, alsoVisible: ['old'] })
  assert.deepEqual(scope.pageShopIds, ['house'])
  assert.equal(canOpen(scope, { shopId: 'old', isActive: true }), false)
})

// ── Featured by the admin ────────────────────────────────────────────────────

test('one filter says "featured": flagged by the sync or picked by the admin', () => {
  const text = src('src/lib/catalog/scope.ts')
  assert.match(text, /export const FEATURED_WHERE: Prisma\.ProductWhereInput = \{ OR: \[\{ isFeatured: true \}, \{ featuredByAdmin: true \}\] \}/)
})

test('every featured list of the Prisma kind uses that filter, with the switch on or off', () => {
  for (const file of [
    'src/components/home/FeaturedProducts.tsx',
    'src/components/shop/ProductView.tsx',
    'src/app/api/products/route.ts',
  ]) {
    const text = src(file)
    assert.match(text, /FEATURED_WHERE/, file)
    assert.equal(/isFeatured:\s*true,|where\.isFeatured\s*=/.test(text), false, `${file} still filters on isFeatured alone`)
  }
  assert.equal([...src('src/components/home/FeaturedProducts.tsx').matchAll(/FEATURED_WHERE, listWhere\(scope\)/g)].length, 2)
})

// ── The stamp after an admin write ───────────────────────────────────────────

test('a failed public-since stamp is logged and never fails the write that caused it', () => {
  const admin = src('src/lib/catalog/admin.ts')
  const quiet = admin.slice(admin.indexOf('export async function stampPublicSinceQuietly'))
  assert.match(quiet, /try \{\s*await stampPublicSince\(\)\s*\} catch/)
  assert.match(quiet, /console\.error/)
  for (const file of ['src/app/api/admin/settings/route.ts', 'src/app/api/admin/vendors/[id]/route.ts']) {
    const text = src(file)
    assert.match(text, /await stampPublicSinceQuietly\(\)/, file)
    assert.equal(/stampPublicSince\(/.test(text), false, `${file} calls the stamp that throws`)
  }
})

// ── Deleting a removed shop's catalog ────────────────────────────────────────

test('deleting a catalog takes the questions, answers and restock requests of its products with it', () => {
  const admin = src('src/lib/catalog/admin.ts')
  const body = admin.slice(admin.indexOf('export async function deleteArchivedCatalog'))
  const at = needle => { const i = body.indexOf(needle); assert.notEqual(i, -1, needle); return i }
  const products = at('tx.product.deleteMany({ where: { shopId } })')
  const answers = at('DELETE FROM product_answers WHERE question_id IN (SELECT q.id FROM product_questions q JOIN products p ON p.id = q.product_id WHERE p.shop_id = ${shopId})')
  const questions = at('DELETE FROM product_questions WHERE product_id IN (SELECT id FROM products WHERE shop_id = ${shopId})')
  const restock = at('DELETE FROM back_in_stock_subscriptions WHERE product_id IN (SELECT id FROM products WHERE shop_id = ${shopId})')
  assert.ok(answers < questions && questions < products && restock < products)
})

// ── One scope per route handler ──────────────────────────────────────────────

test('the two product lookups load the scope once and hand it on', () => {
  for (const file of ['src/app/api/products/[id]/route.ts', 'src/app/api/products/slug/[slug]/route.ts']) {
    const text = src(file)
    const get = text.slice(text.indexOf('export async function GET'), text.includes('export async function PATCH') ? text.indexOf('export async function PATCH') : undefined)
    assert.equal([...get.matchAll(/getShopScope\(\)/g)].length, 1, file)
    assert.match(get, /callerCanOpen\(product, scope\)/, file)
  }
})

test('cart-flags reads a bundle\'s parts with the scope it already holds', () => {
  assert.match(src('src/app/api/products/cart-flags/route.ts'), /getBundleComponents\(r\.id, scope\)/)
  const bundle = src('src/lib/bundle.ts')
  assert.match(bundle, /export async function getBundleComponents\(bundleProductId: string, given\?: ShopScope\)/)
  assert.match(bundle, /const scope = given \?\? await getShopScope\(\)/)
  assert.match(src('src/lib/catalog/scope.ts'), /scope \?\? await getShopScope\(\)/)
})

// ── No mode reaches the till ─────────────────────────────────────────────────

test('the till and the add-item route have no mode check', () => {
  // Staff sell in person during maintenance and holidays: no site mode and no shop mode gates these.
  const strip = text => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  for (const file of ['src/app/api/admin/pos/route.ts', 'src/app/api/admin/orders/[id]/items/route.ts']) {
    const text = strip(src(file))
    assert.doesNotMatch(text, /effectiveSiteMode|ordersBlocked|shopMode|site-mode|getSiteSettings/, file)
  }
})
