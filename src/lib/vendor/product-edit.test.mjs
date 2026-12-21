import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PRODUCT_LIMITS, REVIEWED_FIELDS, readProductInput, planCreate, planUpdate, planApprove, planReject,
  newSku, variantSku, slugFor, sellerProductState, hasPendingEdit, salePriceProblem, clearsReviewNote, refusedChangeNote,
  cleanedDescription, publishesWithoutReview,
} from './product-edit.ts'
import { cleanSellerHtml } from '../../../scripts/daraz/clean-html.mjs'

const NOW = new Date('2026-12-21T06:00:00.000Z')
const EARLIER = new Date('2026-12-20T06:00:00.000Z')

const base = () => ({
  name: 'Blue cotton shirt',
  description: 'Soft and light.',
  images: ['/uploads/images/a.webp'],
  categoryId: 'cat_1',
  price: 1200,
})

const whole = (patch = {}) => readProductInput({ ...base(), ...patch }, { partial: false })
const part = body => readProductInput(body, { partial: true })

function good(patch) {
  const r = whole(patch)
  assert.equal(r.ok, true, r.ok ? '' : `${r.field}: ${r.error}`)
  return r.input
}

function bad(patch, field) {
  const r = whole(patch)
  assert.equal(r.ok, false, `expected ${field} to be refused`)
  assert.equal(r.status, 400)
  assert.equal(r.field, field)
  assert.equal(typeof r.error, 'string')
  assert.ok(r.error.length > 0)
  assert.ok(!r.error.includes('—'), 'no em dash in screen copy')
}

const pictures = n => Array.from({ length: n }, (_, i) => `/uploads/images/p${i}.webp`)

// ── the numbers ──────────────────────────────────────────────────────────────────────────────

test('the limits are the plan\'s numbers', () => {
  assert.equal(PRODUCT_LIMITS.nameMin, 3)
  assert.equal(PRODUCT_LIMITS.nameMax, 160)
  assert.equal(PRODUCT_LIMITS.descriptionMax, 20000)
  assert.equal(PRODUCT_LIMITS.imagesMin, 1)
  assert.equal(PRODUCT_LIMITS.imagesMax, 8)
  assert.equal(PRODUCT_LIMITS.priceMax, 10000000)
  assert.equal(PRODUCT_LIMITS.stockMax, 100000)
  assert.equal(PRODUCT_LIMITS.weightMaxKg, 100)
  assert.equal(PRODUCT_LIMITS.tagsMax, 10)
  assert.equal(PRODUCT_LIMITS.tagMax, 30)
  assert.equal(PRODUCT_LIMITS.optionsMax, 3)
  assert.equal(PRODUCT_LIMITS.variantsMax, 50)
  assert.equal(PRODUCT_LIMITS.productsPerShop, 500)
})

test('reviewed content is exactly these five fields', () => {
  assert.deepEqual([...REVIEWED_FIELDS], ['name', 'description', 'images', 'videoUrl', 'categoryId'])
})

// ── each limit, at its edge and one past it ──────────────────────────────────────────────────

test('name: 3 to 160 characters', () => {
  assert.equal(good({ name: 'abc' }).name, 'abc')
  assert.equal(good({ name: 'a'.repeat(160) }).name.length, 160)
  bad({ name: 'ab' }, 'name')
  bad({ name: 'a'.repeat(161) }, 'name')
  bad({ name: '  ab  ' }, 'name')
  bad({ name: 42 }, 'name')
  assert.equal(good({ name: '  Blue shirt  ' }).name, 'Blue shirt')
})

test('description: up to 20,000 characters once cleaned', () => {
  const at = cleanedDescription(good({ description: 'd'.repeat(20000) }).description, cleanSellerHtml)
  assert.deepEqual(at, { ok: true, description: 'd'.repeat(20000) })
  const over = cleanedDescription(good({ description: 'd'.repeat(20001) }).description, cleanSellerHtml)
  assert.deepEqual(over, { ok: false, status: 400, error: 'The description can be up to 20,000 characters', field: 'description' })
  bad({ description: 'd'.repeat(PRODUCT_LIMITS.descriptionSentMax + 1) }, 'description')
  bad({ description: 7 }, 'description')
})

test('description: the limit is on the cleaned text, so a stored description is never over it', () => {
  // 19,999 ampersands pass as sent, and are stored as &amp;: five times as long.
  const sent = good({ description: '&'.repeat(19999) }).description
  assert.equal(sent.length, 19999)
  const r = cleanedDescription(sent, cleanSellerHtml)
  assert.equal(r.ok, false)
  assert.equal(r.field, 'description')
  assert.equal(r.error, whole({ description: 'd'.repeat(PRODUCT_LIMITS.descriptionSentMax + 1) }).error, 'the same field error')
  // Text that cleaning shrinks under the limit is taken, and saving the stored text again is too.
  const shrinks = cleanedDescription('<p>Soft</p>' + '<script>x</script>'.repeat(1500), cleanSellerHtml)
  assert.deepEqual(shrinks, { ok: true, description: '<p>Soft</p>' })
  const full = cleanedDescription('a&b '.repeat(2400), cleanSellerHtml)
  assert.equal(full.ok, true)
  assert.ok(full.description.length > 12000 && full.description.length <= 20000)
  const again = cleanedDescription(good({ description: full.description }).description, cleanSellerHtml)
  assert.deepEqual(again, full)
})

test('pictures: 1 to 8', () => {
  assert.equal(good({ images: pictures(1) }).images.length, 1)
  assert.equal(good({ images: pictures(8) }).images.length, 8)
  bad({ images: [] }, 'images')
  bad({ images: pictures(9) }, 'images')
  bad({ images: 'nope' }, 'images')
})

test('a picture must be one of our own uploads', () => {
  bad({ images: ['https://evil.example/x.png'] }, 'images')
  assert.deepEqual(good({ images: ['/uploads/images/a.webp'] }).images, ['/uploads/images/a.webp'])
  bad({ images: ['//evil.example/uploads/x.png'] }, 'images')
  bad({ images: ['/uploads/../../etc/passwd'] }, 'images')
  bad({ images: ['/uploads\\..\\x.png'] }, 'images')
  bad({ images: ['/uploads/%2e%2e/x.png'] }, 'images')
  bad({ images: ['/uploads/images/a%2fb.webp'] }, 'images')
  bad({ images: ['/uploads/a.webp', 5] }, 'images')
  bad({ images: ['javascript:alert(1)'] }, 'images')
})

test('price: above 0, at most 10,000,000', () => {
  assert.equal(good({ price: 0.01 }).price, 0.01)
  assert.equal(good({ price: 10000000 }).price, 10000000)
  assert.equal(good({ price: '1500' }).price, 1500)
  bad({ price: 0 }, 'price')
  bad({ price: -5 }, 'price')
  bad({ price: 10000000.01 }, 'price')
  bad({ price: 'abc' }, 'price')
  bad({ price: Infinity }, 'price')
  bad({ price: null }, 'price')
})

test('sale price: above 0 and below price', () => {
  assert.equal(good({ price: 1200, salePrice: 1199.99 }).salePrice, 1199.99)
  assert.equal(good({ price: 1200, salePrice: 0.01 }).salePrice, 0.01)
  assert.equal(good({ salePrice: null }).salePrice, null)
  assert.equal(good({ salePrice: '' }).salePrice, null)
  bad({ price: 1200, salePrice: 1200 }, 'salePrice')
  bad({ price: 1200, salePrice: 1300 }, 'salePrice')
  bad({ price: 1200, salePrice: 0 }, 'salePrice')
  bad({ price: 1200, salePrice: -1 }, 'salePrice')
})

test('the sale price rule is there for a save that sends only one of the two', () => {
  assert.equal(salePriceProblem(1200, null), null)
  assert.equal(salePriceProblem(1200, 1199), null)
  assert.equal(typeof salePriceProblem(1200, 1200), 'string')
  assert.equal(typeof salePriceProblem(1200, 0), 'string')
  // A partial save cannot know the saved price: it only refuses what is wrong on its own.
  assert.equal(part({ salePrice: 500 }).ok, true)
  assert.equal(part({ salePrice: 0 }).field, 'salePrice')
})

test('sale dates are read as dates, and the end comes after the start', () => {
  const r = good({ salePrice: 900, salePriceStartsAt: '2026-12-22T00:00:00.000Z', salePriceExpiresAt: '2026-12-25T00:00:00.000Z' })
  assert.ok(r.salePriceStartsAt instanceof Date)
  assert.equal(r.salePriceExpiresAt.toISOString(), '2026-12-25T00:00:00.000Z')
  assert.equal(good({}).salePriceStartsAt, null)
  bad({ salePriceStartsAt: 'next week' }, 'salePriceStartsAt')
  bad({ salePriceExpiresAt: 12 }, 'salePriceExpiresAt')
  bad({ salePriceStartsAt: '2026-12-25T00:00:00.000Z', salePriceExpiresAt: '2026-12-22T00:00:00.000Z' }, 'salePriceExpiresAt')
})

test('stock: a whole number 0 to 100,000', () => {
  assert.equal(good({ stock: 0 }).stock, 0)
  assert.equal(good({ stock: 100000 }).stock, 100000)
  bad({ stock: -1 }, 'stock')
  bad({ stock: 100001 }, 'stock')
  bad({ stock: 1.5 }, 'stock')
  bad({ stock: 'many' }, 'stock')
})

test('weight: 0 to 100 kg', () => {
  assert.equal(good({ weight: 0 }).weight, 0)
  assert.equal(good({ weight: 100 }).weight, 100)
  assert.equal(good({ weight: null }).weight, null)
  bad({ weight: -0.1 }, 'weight')
  bad({ weight: 100.1 }, 'weight')
  bad({ weight: 'heavy' }, 'weight')
})

test('size: each side names its own field', () => {
  const r = good({ length: 30, width: 20, height: 0 })
  assert.deepEqual([r.length, r.width, r.height], [30, 20, 0])
  bad({ length: -1 }, 'length')
  bad({ width: 'wide' }, 'width')
  bad({ height: PRODUCT_LIMITS.sideMaxCm + 1 }, 'height')
})

test('tags: up to 10, each up to 30 characters', () => {
  const ten = Array.from({ length: 10 }, (_, i) => `tag${i}`)
  assert.equal(good({ tags: ten }).tags.length, 10)
  assert.equal(good({ tags: ['t'.repeat(30)] }).tags[0].length, 30)
  bad({ tags: [...ten, 'one-more'] }, 'tags')
  bad({ tags: ['t'.repeat(31)] }, 'tags')
  bad({ tags: 'shirt' }, 'tags')
  bad({ tags: [3] }, 'tags')
  assert.deepEqual(good({ tags: [' cotton ', '', 'cotton'] }).tags, ['cotton'])
})

const variant = (n, patch = {}) => ({ title: `Size ${n}`, price: 1000, stock: 2, options: { Size: `${n}` }, ...patch })

test('options: up to 3', () => {
  const opt = n => ({ name: `Option ${n}`, values: ['a', 'b'] })
  assert.equal(good({ options: [opt(1), opt(2), opt(3)] }).options.length, 3)
  bad({ options: [opt(1), opt(2), opt(3), opt(4)] }, 'options')
  bad({ options: [{ name: '', values: ['a'] }] }, 'options')
  bad({ options: [{ name: 'Size', values: [] }] }, 'options')
  bad({ options: [opt(1), opt(1)] }, 'options')
  bad({ options: {} }, 'options')
})

test('variants: up to 50', () => {
  const many = n => Array.from({ length: n }, (_, i) => variant(i))
  assert.equal(good({ variants: many(50) }).variants.length, 50)
  bad({ variants: many(51) }, 'variants')
  bad({ variants: [variant(1, { title: '' })] }, 'variants')
  bad({ variants: [variant(1, { price: 0 })] }, 'variants')
  bad({ variants: [variant(1, { stock: 1.5 })] }, 'variants')
  bad({ variants: [variant(1, { stock: 100001 })] }, 'variants')
  bad({ variants: [variant(1, { image: 'https://evil.example/x.png' })] }, 'variants')
  bad({ variants: [variant(1, { options: { Size: 4 } })] }, 'variants')
  bad({ variants: ['x'] }, 'variants')
})

test('a variant is rebuilt from its own short list of fields', () => {
  const [v] = good({
    variants: [{ id: 'v1', title: ' Red / M ', price: '', stock: '4', image: '', options: { Colour: 'Red', Size: 'M' }, sku: 'DZ-1-1', darazSkuId: '9', productId: 'other' }],
  }).variants
  assert.deepEqual(v, { id: 'v1', title: 'Red / M', price: null, stock: 4, image: null, options: { Colour: 'Red', Size: 'M' }, isActive: true })
})

test('brand and barcode are short text or nothing', () => {
  const r = good({ brand: ' Acme ', barcode: '' })
  assert.equal(r.brand, 'Acme')
  assert.equal(r.barcode, null)
  bad({ brand: 'b'.repeat(PRODUCT_LIMITS.brandMax + 1) }, 'brand')
  bad({ barcode: 'c'.repeat(PRODUCT_LIMITS.barcodeMax + 1) }, 'barcode')
  bad({ barcode: 12345 }, 'barcode')
})

test('a video address is text or nothing, the category a real id, shown or hidden a yes or no', () => {
  assert.equal(good({ videoUrl: '' }).videoUrl, null)
  assert.equal(good({ videoUrl: ' /uploads/videos/a.mp4 ' }).videoUrl, '/uploads/videos/a.mp4')
  bad({ videoUrl: 5 }, 'videoUrl')
  bad({ videoUrl: 'v'.repeat(PRODUCT_LIMITS.videoUrlMax + 1) }, 'videoUrl')
  bad({ categoryId: '' }, 'categoryId')
  bad({ categoryId: { id: 'x' } }, 'categoryId')
  bad({ isActive: 'yes' }, 'isActive')
  assert.equal(good({ isActive: false }).isActive, false)
})

// ── whole and partial ────────────────────────────────────────────────────────────────────────

test('a new product needs its name, pictures, category and price; the rest has a plain start', () => {
  for (const field of ['name', 'images', 'categoryId', 'price']) {
    const body = base()
    delete body[field]
    const r = readProductInput(body, { partial: false })
    assert.equal(r.ok, false)
    assert.equal(r.field, field)
  }
  const body = base()
  delete body.description
  const r = readProductInput(body, { partial: false })
  assert.equal(r.ok, true)
  assert.deepEqual(r.input, {
    name: 'Blue cotton shirt', description: '', images: ['/uploads/images/a.webp'], videoUrl: null, categoryId: 'cat_1',
    price: 1200, salePrice: null, salePriceStartsAt: null, salePriceExpiresAt: null,
    stock: 0, weight: null, length: null, width: null, height: null,
    tags: [], brand: null, barcode: null, isActive: true, options: [], variants: [],
  })
})

test('a partial save holds only what was sent, checked the same way', () => {
  const r = part({ price: 900, stock: 3 })
  assert.equal(r.ok, true)
  assert.deepEqual(r.input, { price: 900, stock: 3 })
  assert.deepEqual(part({}).input, {})
  assert.equal(part({ name: 'ab' }).field, 'name')
  assert.equal(part({ images: [] }).field, 'images')
  assert.equal(part({ price: 1000, salePrice: 1000 }).field, 'salePrice')
})

test('a body that is not an object is refused', () => {
  for (const body of [null, undefined, 'x', 5, [], [base()]]) {
    const r = readProductInput(body, { partial: true })
    assert.equal(r.ok, false)
    assert.equal(r.status, 400)
    assert.equal(r.field, 'body')
  }
})

// ── what a seller can never set ──────────────────────────────────────────────────────────────

const FORBIDDEN = {
  shopId: 'shop_of_somebody_else', master: 'DARAZ', reviewState: null, isFeatured: true, featuredByAdmin: true,
  isNew: true, isDealOfTheDay: true, costPrice: 1, supplierId: 's1', kind: 'DIGITAL', planId: 'p1',
  bundleComponents: [{ productId: 'x', quantity: 1 }], components: [{ productId: 'x' }], boughtTogetherIds: ['x'],
  rating: 5, reviewCount: 900, rankScore: 99, blockedAt: null, darazItemId: '123', darazCategoryId: '9',
  priceRule: 'MANUAL', priceRuleValue: 4, aiFaqJson: [{ q: 'a', a: 'b' }], freeDelivery: true, isTaxable: true,
  slug: 'my-own-slug', sku: 'DZ-123',
  // Not in the plan's list, and no more writable for that.
  id: 'p_other', pendingEdit: { name: 'x' }, reviewNote: 'ok', reviewedAt: '2026-01-01', reviewedBy: 'me',
  submittedAt: '2026-01-01', trackInventory: false, viewCount: 5, videoStatus: 'READY', videoPoster: '/x', contentHash: 'h',
  saleInitialStock: 1, maxPerCustomerOnSale: 1, lowStockThreshold: 0, soldOutHereAt: null, createdAt: '2020-01-01',
}

const ALLOWED = ['name', 'description', 'images', 'videoUrl', 'categoryId', 'price', 'salePrice', 'salePriceStartsAt',
  'salePriceExpiresAt', 'stock', 'weight', 'length', 'width', 'height', 'tags', 'brand', 'barcode', 'isActive', 'options', 'variants']

test('a body carrying every forbidden key: none appears in the input, and none is an error', () => {
  for (const partial of [false, true]) {
    const r = readProductInput({ ...base(), ...FORBIDDEN, somethingElse: 1 }, { partial })
    assert.equal(r.ok, true)
    for (const key of [...Object.keys(FORBIDDEN), 'somethingElse']) {
      assert.equal(Object.prototype.hasOwnProperty.call(r.input, key), false, `${key} got through`)
    }
    for (const key of Object.keys(r.input)) assert.ok(ALLOWED.includes(key), `${key} is not on the whitelist`)
  }
  assert.deepEqual(part(FORBIDDEN).input, {})
})

test('the plan of a new product carries nothing the body smuggled in', () => {
  const input = good({})
  const { data } = planCreate({ ...input, shopId: 'other', isFeatured: true, sku: 'DZ-1', slug: 'x', reviewState: null, master: 'DARAZ' }, { autopublish: true, now: NOW })
  assert.deepEqual(Object.keys(data).sort(), [...ALLOWED, 'master', 'reviewState', 'submittedAt'].sort())
  assert.equal(data.master, 'SITE')
})

// ── a new product ────────────────────────────────────────────────────────────────────────────

test('a new product waits for review unless the shop publishes on its own', () => {
  const input = good({})
  const waiting = planCreate(input, { autopublish: false, now: NOW }).data
  assert.equal(waiting.reviewState, 'PENDING')
  assert.equal(waiting.submittedAt, NOW)
  assert.equal(waiting.master, 'SITE')
  assert.equal(waiting.name, 'Blue cotton shirt')

  const live = planCreate(input, { autopublish: true, now: NOW }).data
  assert.equal(live.reviewState, null)
  assert.equal(live.submittedAt, null)
  assert.equal(live.master, 'SITE')
})

// ── a change ─────────────────────────────────────────────────────────────────────────────────

const approved = (patch = {}) => ({
  reviewState: null, pendingEdit: null,
  name: 'Blue cotton shirt', description: 'Soft and light.', images: ['/uploads/images/a.webp'], videoUrl: null, categoryId: 'cat_1',
  ...patch,
})
const review = { autopublish: false, now: NOW }
const trusted = { autopublish: true, now: NOW }

test('approved product: the price goes straight in, the new name waits', () => {
  const plan = planUpdate(approved(), { price: 999, name: 'Navy cotton shirt' }, review)
  assert.deepEqual(plan.direct, { price: 999 })
  assert.deepEqual(plan.pendingEdit, { name: 'Navy cotton shirt' })
  assert.equal(plan.reviewState, null)
  assert.equal(plan.waiting, true)
  assert.equal(plan.submittedAt, NOW)
})

test('approved product: only unreviewed fields changed, nothing waits', () => {
  const plan = planUpdate(approved(), { price: 999, stock: 4, isActive: false, tags: ['a'] }, review)
  assert.deepEqual(plan.direct, { price: 999, stock: 4, isActive: false, tags: ['a'] })
  assert.equal(plan.pendingEdit, null)
  assert.equal(plan.reviewState, null)
  assert.equal(plan.waiting, false)
  assert.equal(plan.submittedAt, null)
})

test('an earlier waiting name and new pictures are held together', () => {
  const plan = planUpdate(approved({ pendingEdit: { name: 'A' } }), { images: ['/uploads/images/b.webp'] }, review)
  assert.deepEqual(plan.pendingEdit, { name: 'A', images: ['/uploads/images/b.webp'] })
  assert.deepEqual(plan.direct, {})
  assert.equal(plan.reviewState, null)
  assert.equal(plan.waiting, true)
})

test('one pending edit holds the latest of each field', () => {
  const plan = planUpdate(approved({ pendingEdit: { name: 'A', description: 'Old try' } }), { name: 'B' }, review)
  assert.deepEqual(plan.pendingEdit, { name: 'B', description: 'Old try' })
})

test('a reviewed field sent back to its approved value stops waiting; nothing left is null', () => {
  const both = planUpdate(approved({ pendingEdit: { name: 'A', images: ['/uploads/images/b.webp'] } }), { name: 'Blue cotton shirt' }, review)
  assert.deepEqual(both.pendingEdit, { images: ['/uploads/images/b.webp'] })
  assert.equal(both.waiting, true)

  const last = planUpdate(approved({ pendingEdit: { name: 'A' } }), { name: 'Blue cotton shirt' }, review)
  assert.equal(last.pendingEdit, null)
  assert.equal(last.waiting, false)
  assert.equal(last.submittedAt, null)
  assert.equal(last.reviewState, null)

  // The form sends everything back: unchanged reviewed content never waits.
  const same = planUpdate(approved(), { name: 'Blue cotton shirt', description: 'Soft and light.', images: ['/uploads/images/a.webp'], videoUrl: null, categoryId: 'cat_1', price: 5 }, review)
  assert.equal(same.pendingEdit, null)
  assert.deepEqual(same.direct, { price: 5 })
})

test('a save that leaves the waiting change as it was keeps its place in the queue', () => {
  const plan = planUpdate(approved({ pendingEdit: { name: 'A' }, submittedAt: EARLIER }), { price: 5 }, review)
  assert.deepEqual(plan.pendingEdit, { name: 'A' })
  assert.equal(plan.submittedAt, EARLIER)
  const changed = planUpdate(approved({ pendingEdit: { name: 'A' }, submittedAt: EARLIER }), { name: 'B' }, review)
  assert.equal(changed.submittedAt, NOW)
})

test('a stored pending edit holding anything but reviewed content is not carried on', () => {
  const plan = planUpdate(approved({ pendingEdit: { name: 'A', price: 1, isFeatured: true, shopId: 'x', images: 'nope' } }), { description: 'New words' }, review)
  assert.deepEqual(plan.pendingEdit, { name: 'A', description: 'New words' })
})

for (const state of ['PENDING', 'REJECTED']) {
  test(`a ${state} product, never approved: every field goes in and it waits again`, () => {
    const plan = planUpdate(approved({ reviewState: state }), { name: 'Navy cotton shirt', price: 999, images: ['/uploads/images/b.webp'] }, review)
    assert.deepEqual(plan.direct, { name: 'Navy cotton shirt', price: 999, images: ['/uploads/images/b.webp'] })
    assert.equal(plan.pendingEdit, null)
    assert.equal(plan.reviewState, 'PENDING')
    assert.equal(plan.submittedAt, NOW)
    assert.equal(plan.waiting, true)
  })
}

test('a shop that publishes on its own: everything goes straight in', () => {
  const live = planUpdate(approved({ pendingEdit: { name: 'A' } }), { name: 'Navy cotton shirt', price: 999 }, trusted)
  assert.deepEqual(live.direct, { name: 'Navy cotton shirt', price: 999 })
  assert.equal(live.pendingEdit, null)
  assert.equal(live.reviewState, null)
  assert.equal(live.submittedAt, null)
  assert.equal(live.waiting, false)

  const waiting = planUpdate(approved({ reviewState: 'PENDING' }), { name: 'Navy cotton shirt' }, trusted)
  assert.deepEqual(waiting.direct, { name: 'Navy cotton shirt' })
  assert.equal(waiting.pendingEdit, null)
  assert.equal(waiting.reviewState, null)
  assert.equal(waiting.submittedAt, null)
  assert.equal(waiting.waiting, false)
})

test('a product staff refused is not put on sale by its seller\'s own save, whatever the shop\'s switch', () => {
  const plan = planUpdate(approved({ reviewState: 'REJECTED' }), { name: 'Navy cotton shirt' }, trusted)
  assert.deepEqual(plan.direct, { name: 'Navy cotton shirt' })
  assert.equal(plan.reviewState, 'PENDING')
  assert.equal(plan.submittedAt, NOW)
  assert.equal(plan.waiting, true)
})

test('the plan of a change is built from the whitelist too', () => {
  const plan = planUpdate(approved(), { price: 5, shopId: 'other', isFeatured: true, reviewState: null, master: 'DARAZ', sku: 'DZ-1' }, review)
  assert.deepEqual(plan.direct, { price: 5 })
  assert.equal(plan.pendingEdit, null)
})

// ── the reviewer ─────────────────────────────────────────────────────────────────────────────

test('approving a never-approved product applies nothing and clears the state', () => {
  const plan = planApprove({ reviewState: 'PENDING', pendingEdit: null })
  assert.deepEqual(plan.apply, {})
  assert.equal(plan.reviewState, null)
  assert.equal(plan.pendingEdit, null)
})

test('approving a pending edit applies exactly those fields', () => {
  const plan = planApprove({ reviewState: null, pendingEdit: { name: 'A', images: ['/uploads/images/b.webp'] } })
  assert.deepEqual(plan.apply, { name: 'A', images: ['/uploads/images/b.webp'] })
  assert.equal(plan.reviewState, null)
  assert.equal(plan.pendingEdit, null)
  // Whatever else sits in the column is never applied.
  assert.deepEqual(planApprove({ reviewState: null, pendingEdit: { name: 'A', price: 1, shopId: 'x', isFeatured: true } }).apply, { name: 'A' })
})

test('approving runs the cleaner on the description it applies, and on nothing else', () => {
  const pendingEdit = { name: '<b>A</b>', description: '<p onclick="x()">Soft</p><script>steal()</script><img src="/uploads/%2e%2e/x.png">' }
  const plan = planApprove({ reviewState: null, pendingEdit }, cleanSellerHtml)
  assert.deepEqual(plan.apply, { name: '<b>A</b>', description: '<p>Soft</p>' })
  // No description in the edit: nothing to clean, and the cleaner is not needed.
  assert.deepEqual(planApprove({ reviewState: null, pendingEdit: { name: 'A' } }, () => { throw new Error('called') }).apply, { name: 'A' })
})

test('a shop with a blocked product, or a ban, does not publish without review', () => {
  const clear = { autopublish: true, activeBlocks: 0, shopBanned: false, vendorBanned: false }
  assert.equal(publishesWithoutReview(clear), true)
  assert.equal(publishesWithoutReview({ ...clear, autopublish: false }), false)
  assert.equal(publishesWithoutReview({ ...clear, activeBlocks: 1 }), false)
  assert.equal(publishesWithoutReview({ ...clear, shopBanned: true }), false)
  assert.equal(publishesWithoutReview({ ...clear, vendorBanned: true }), false)
  // What that means for a save: a new product waits, and so does a change to reviewed content.
  const autopublish = publishesWithoutReview({ ...clear, activeBlocks: 2 })
  assert.equal(planCreate(good({}), { autopublish, now: NOW }).data.reviewState, 'PENDING')
  const current = { reviewState: null, pendingEdit: null, name: 'Blue cotton shirt', description: '', images: ['/uploads/images/a.webp'], videoUrl: null, categoryId: 'cat_1' }
  const plan = planUpdate(current, { name: 'Blue cotton shirt again', price: 900 }, { autopublish, now: NOW })
  assert.deepEqual(plan.pendingEdit, { name: 'Blue cotton shirt again' })
  assert.deepEqual(plan.direct, { price: 900 })
  assert.equal(plan.waiting, true)
})

test('refusing: a never-approved product comes off, an approved one with a pending edit stays on sale', () => {
  assert.equal(planReject({ reviewState: 'PENDING', pendingEdit: null }).keepLive, false)
  assert.equal(planReject({ reviewState: 'REJECTED', pendingEdit: null }).keepLive, false)
  assert.equal(planReject({ reviewState: null, pendingEdit: { name: 'A' } }).keepLive, true)
  assert.equal(planReject({ reviewState: 'PENDING', pendingEdit: { name: 'A' } }).keepLive, false)
})

// ── codes and addresses ──────────────────────────────────────────────────────────────────────

test('a new SKU is SP- and 10 characters, never a Daraz one', () => {
  const sku = newSku(() => 'k3j9x0q2ab7zz')
  assert.equal(sku, 'SP-K3J9X0Q2AB')
  assert.equal(sku.length, 13)
  assert.ok(sku.startsWith('SP-'))
  assert.ok(!sku.startsWith('DZ-'))
  // Short or odd pieces are put together until there are ten.
  assert.equal(newSku(() => 'a-b_c').length, 13)
  assert.match(newSku(() => 'DZ-12'), /^SP-[A-Z0-9]{10}$/)
  assert.throws(() => newSku(() => ''))
})

test('a variant\'s SKU is the product\'s plus its number', () => {
  assert.equal(variantSku('SP-K3J9X0Q2AB', 1), 'SP-K3J9X0Q2AB-1')
  assert.equal(variantSku('SP-K3J9X0Q2AB', 12), 'SP-K3J9X0Q2AB-12')
})

test('a slug is the name in plain letters plus the suffix', () => {
  assert.equal(slugFor('Blue Cotton Shirt (M)', 'K3J9X0'), 'blue-cotton-shirt-m-k3j9x0')
  assert.equal(slugFor('  --Tea & Co\'s--  ', 'ab12'), 'tea-cos-ab12')
  assert.equal(slugFor('कपडा', 'ab12'), 'product-ab12')
  const long = slugFor('a'.repeat(300), 'ab12')
  assert.ok(long.length <= 100)
  assert.ok(long.endsWith('-ab12'))
  assert.match(slugFor('x/../y?z#', 'A_B'), /^[a-z0-9]+(-[a-z0-9]+)*$/)
})

// ── what the seller sees ─────────────────────────────────────────────────────────────────────

test('the state of a product: blocked wins over pending, pending over hidden', () => {
  const p = (patch = {}) => ({ isActive: true, blockedAt: null, reviewState: null, pendingEdit: null, ...patch })
  assert.equal(sellerProductState(p()), 'visible')
  assert.equal(sellerProductState(p({ isActive: false })), 'hidden')
  assert.equal(sellerProductState(p({ reviewState: 'PENDING', isActive: false })), 'pending')
  assert.equal(sellerProductState(p({ reviewState: 'REJECTED', isActive: false })), 'rejected')
  assert.equal(sellerProductState(p({ reviewState: 'PENDING', blockedAt: NOW })), 'blocked')
  assert.equal(sellerProductState(p({ reviewState: 'REJECTED', blockedAt: NOW })), 'blocked')
  assert.equal(sellerProductState(p({ blockedAt: NOW, isActive: false })), 'blocked')
  // A pending edit does not take an approved product off the store.
  assert.equal(sellerProductState(p({ pendingEdit: { name: 'A' } })), 'visible')
  // A state nobody knows is never shown as on sale.
  assert.equal(sellerProductState(p({ reviewState: 'SOMETHING' })), 'pending')
})

test('a pending edit is one that holds reviewed content', () => {
  assert.equal(hasPendingEdit({ pendingEdit: { name: 'A' } }), true)
  assert.equal(hasPendingEdit({ pendingEdit: null }), false)
  assert.equal(hasPendingEdit({ pendingEdit: {} }), false)
  assert.equal(hasPendingEdit({ pendingEdit: 'x' }), false)
  assert.equal(hasPendingEdit({ pendingEdit: [] }), false)
  assert.equal(hasPendingEdit({ pendingEdit: { price: 5 } }), false)
})

test('refusedChangeNote: a product on sale whose change was not approved shows the note', () => {
  // decideReview on a refused change: state stays visible or hidden, nothing waits, the note is kept.
  assert.equal(refusedChangeNote({ state: 'visible', reviewNote: 'Name is misleading', hasPendingEdit: false }), 'Name is misleading')
  assert.equal(refusedChangeNote({ state: 'hidden', reviewNote: 'Name is misleading', hasPendingEdit: false }), 'Name is misleading')
  // A new change waits: the old note is not the news.
  assert.equal(refusedChangeNote({ state: 'visible', reviewNote: 'Name is misleading', hasPendingEdit: true }), null)
  // A refused new product shows its note as Not approved; waiting and blocked show none here.
  for (const state of ['rejected', 'pending', 'blocked']) assert.equal(refusedChangeNote({ state, reviewNote: 'x', hasPendingEdit: false }), null)
  assert.equal(refusedChangeNote({ state: 'visible', reviewNote: null, hasPendingEdit: false }), null)
})

test('clearsReviewNote: a new change sent for review, or reviewed content written directly, clears the old note', () => {
  const approved = { reviewState: null, pendingEdit: null, submittedAt: null, name: 'Blue cotton shirt', description: 'Soft and light.', images: ['/uploads/images/a.webp'], videoUrl: null, categoryId: 'cat_1' }
  const opts = { autopublish: false, now: NOW }
  // A new name waits for review: the note of the refused one is out of date.
  assert.equal(clearsReviewNote(planUpdate(approved, { name: 'Blue linen shirt' }, opts), NOW), true)
  // Only the price: the refused change is still what the note is about.
  assert.equal(clearsReviewNote(planUpdate(approved, { price: 900 }, opts), NOW), false)
  // The approved name sent back unchanged: nothing new.
  assert.equal(clearsReviewNote(planUpdate(approved, { name: 'Blue cotton shirt' }, opts), NOW), false)
  // A shop that publishes on its own writes the name directly.
  assert.equal(clearsReviewNote(planUpdate(approved, { name: 'Blue linen shirt' }, { autopublish: true, now: NOW }), NOW), true)
  // A refused new product nobody changed keeps its note.
  const refused = { ...approved, reviewState: 'REJECTED', submittedAt: EARLIER }
  assert.equal(clearsReviewNote(planUpdate(refused, {}, opts), NOW), false)
})
