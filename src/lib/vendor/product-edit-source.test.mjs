import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

// The seller's product routes and their store, read as source (like features-source.test.mjs): the
// gates come first, the body is never spread into a write, and the store keeps the rules the
// routes cannot see from outside.

const root = fileURLToPath(new URL('../../../', import.meta.url))
const src = path => readFileSync(root + path, 'utf8').replace(/\r\n/g, '\n')
/** Source with comments removed, so a comment never satisfies a check. */
const code = path => src(path).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

function filesUnder(dir) {
  const out = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...filesUnder(full))
    else out.push(full)
  }
  return out
}

/** The body of an exported function: from its declaration to the next export, or the end. */
function fn(text, name) {
  const start = text.search(new RegExp(`^export (?:async )?function ${name}\\(`, 'm'))
  assert.notEqual(start, -1, `${name} is exported`)
  const next = text.indexOf('\nexport ', start + 1)
  return text.slice(start, next === -1 ? undefined : next)
}

const LIST_ROUTE = 'src/app/api/vendor/products/route.ts'
const ONE_ROUTE = 'src/app/api/vendor/products/[id]/route.ts'
const CATEGORIES_ROUTE = 'src/app/api/vendor/categories/route.ts'
const STORE = 'src/lib/vendor/product-edit-store.ts'
const STORE_CALLS = /\b(createSellerProduct|updateSellerProduct|deleteSellerProduct|getSellerProduct)\(/

const WRITES = [[LIST_ROUTE, 'POST'], [ONE_ROUTE, 'PATCH'], [ONE_ROUTE, 'DELETE']]

for (const [route, verb] of WRITES) {
  test(`${route} ${verb}: requireVendor('catalog.edit', shopId), then requireShopFeature(products.edit), then the store`, () => {
    const body = fn(code(route), verb)
    const vendor = body.indexOf("requireVendor('catalog.edit', shopId)")
    const feature = body.indexOf("requireShopFeature(gate.access, shopId, 'products.edit')")
    const store = body.search(STORE_CALLS)
    assert.notEqual(vendor, -1, 'the vendor gate names catalog.edit and the shop')
    assert.notEqual(feature, -1, 'the feature gate names products.edit')
    assert.notEqual(store, -1, 'the handler writes through the store')
    assert.ok(vendor < feature && feature < store, 'vendor gate, then feature gate, then the store')
    assert.match(body.slice(vendor, feature), /if \('error' in gate\) return gate\.error/)
    assert.match(body.slice(feature, store), /if \('error' in feature\) return feature\.error/)
  })
}

test(`${ONE_ROUTE} GET: requireVendor('catalog.view', shopId), then requireShopFeature(products.edit), then the store`, () => {
  const body = fn(code(ONE_ROUTE), 'GET')
  const vendor = body.indexOf("requireVendor('catalog.view', shopId)")
  const feature = body.indexOf("requireShopFeature(gate.access, shopId, 'products.edit')")
  const store = body.indexOf('getSellerProduct(')
  assert.ok(vendor !== -1 && vendor < feature && feature < store)
})

test('the product routes take the shop from the body or the query, never a product\'s own column, and pass the actor', () => {
  assert.match(fn(code(LIST_ROUTE), 'POST'), /createSellerProduct\(shopId, [^)]*, gate\.user\.sub\)/)
  assert.match(fn(code(ONE_ROUTE), 'PATCH'), /updateSellerProduct\(shopId, id, [^)]*, gate\.user\.sub\)/)
  assert.match(fn(code(ONE_ROUTE), 'DELETE'), /deleteSellerProduct\(shopId, id\)/)
})

test('no route under src/app/api/vendor/products spreads the request body into a Prisma call', () => {
  for (const file of filesUnder(root + 'src/app/api/vendor/products')) {
    if (!/\.(ts|tsx|mjs|js)$/.test(file)) continue
    const text = readFileSync(file, 'utf8')
    assert.equal(/\bprisma\./.test(text), false, `${file} calls Prisma itself`)
    assert.equal(/\.\.\.\s*(body|input|raw|json|req|payload|data)\b/.test(text), false, `${file} spreads a request object`)
  }
})

test('the categories route is a read for catalog.view: every category as { id, name, parentId }', () => {
  const get = fn(code(CATEGORIES_ROUTE), 'GET')
  assert.match(get, /requireVendor\('catalog\.view'\)/)
  // categories has no parent column: the list is flat, so every parentId is null.
  assert.match(code(CATEGORIES_ROUTE), /select: \{ id: true, name: true \}/)
  assert.match(code(CATEGORIES_ROUTE), /parentId: null/)
  assert.equal(/export async function (POST|PATCH|PUT|DELETE)\b/.test(code(CATEGORIES_ROUTE)), false)
})

test('the store\'s create runs inside prisma.$transaction and calls applyBlocks there', () => {
  const create = fn(code(STORE), 'createSellerProduct')
  const tx = create.indexOf('prisma.$transaction(')
  assert.notEqual(tx, -1)
  const inside = create.slice(tx)
  assert.match(inside, /tx\.product\.create\(/)
  assert.ok(inside.indexOf('applyBlocks(tx, ') > inside.indexOf('tx.product.create('), 'applyBlocks after the insert, in the same transaction')
})

test('every write of the store locks the shop row first, as features-store does', () => {
  const store = code(STORE)
  assert.match(store, /FROM shops WHERE id = \$\{shopId\} FOR NO KEY UPDATE/)
  for (const name of ['createSellerProduct', 'updateSellerProduct', 'deleteSellerProduct']) {
    const body = fn(store, name)
    assert.match(body, /prisma\.\$transaction\(/, name)
    assert.match(body, /lockShopRow\(tx, shopId\)/, name)
  }
})

/** A property's value: the text up to the first comma, semicolon or closing brace outside parentheses. */
function valueOf(rest) {
  let depth = 0
  for (let i = 0; i < rest.length; i++) {
    const c = rest[i]
    if (c === '(') depth++
    else if (c === ')') depth--
    else if ((c === ',' || c === '}' || c === ';') && depth === 0) return rest.slice(0, i).trim()
  }
  return rest.trim()
}

test('the store never writes a SKU from input: SP- codes it makes itself', () => {
  const store = code(STORE)
  // Every `sku:` in the store: a select (true), a type, the saved row read back, or a code it made.
  for (const m of store.matchAll(/\bsku:\s*([^\n]+)/g)) {
    assert.match(valueOf(m[1]), /^(true|sku|variantSku\(sku, n\)|sku \? variantSku\(sku, n\) : null|string( \| null)?|p\.sku)$/, `sku written from ${m[1]}`)
  }
  assert.match(store, /const sku = newSku\(/)
  assert.equal(/\b(input|body|raw|v)\.sku\b/.test(store), false, 'no SKU is read from what the seller sent')
  assert.equal(/'DZ-/.test(store), false)
})

test('autopublish is read from the shop\'s features inside the store, never from the body', () => {
  const store = code(STORE)
  assert.match(store, /await shopFeatures\(shopId\)/)
  assert.match(store, /\['products\.autopublish'\]/)
  assert.equal(/\b(input|body|raw)\.autopublish\b/.test(store), false)
  for (const route of [LIST_ROUTE, ONE_ROUTE]) assert.equal(/autopublish/.test(code(route)), false, route)
})

test('delete: a product an order names is refused with the sentence; else the staff DELETE\'s rows go in one transaction', () => {
  const store = code(STORE)
  assert.match(store, /This product has orders\. Hide it instead\./)
  const del = fn(store, 'deleteSellerProduct')
  assert.match(del, /tx\.orderItem\.count\(\{ where: \{ productId \} \}\)/)
  for (const model of ['review', 'wishlistItem', 'inventoryLog', 'productVariant', 'productOption', 'bundleItem']) {
    assert.match(del, new RegExp(`tx\\.${model}\\.deleteMany\\(`), model)
  }
  assert.match(del, /tx\.product\.delete\(/)
})

test('delete: a product Bala Pasa has blocked is refused before anything is removed', () => {
  const store = code(STORE)
  assert.match(store, /const BLOCKED_PRODUCT = 'Bala Pasa has hidden this product\. It cannot be deleted\.'/)
  const del = fn(store, 'deleteSellerProduct')
  assert.match(del, /select: \{[^}]*blockedAt: true/)
  const refusal = del.indexOf('if (product.blockedAt) throw new Refused(409, BLOCKED_PRODUCT)')
  assert.notEqual(refusal, -1)
  assert.ok(refusal < del.indexOf('deleteMany('), 'refused before any row is removed')
})

test('a seller\'s description is cleaned before it is planned and stored', () => {
  const store = code(STORE)
  assert.match(store, /import \{ cleanSellerHtml \} from '\.\.\/\.\.\/\.\.\/scripts\/daraz\/clean-html\.mjs'/)
  // cleanedDescription cleans and checks the limit on the cleaned text (product-edit.test.mjs).
  const create = fn(store, 'createSellerProduct')
  const cleanAt = create.indexOf('const description = cleanedDescription(input.description, cleanSellerHtml)')
  assert.notEqual(cleanAt, -1)
  assert.match(create, /if \(!description\.ok\) return description\n\s*input\.description = description\.description/)
  assert.ok(cleanAt < create.indexOf('planCreate('), 'create cleans before planning')
  const update = fn(store, 'updateSellerProduct')
  const cleanUpdate = update.indexOf('const description = cleanedDescription(input.description, cleanSellerHtml)')
  assert.notEqual(cleanUpdate, -1)
  assert.match(update, /if \(!description\.ok\) return description\n\s*input\.description = description\.description/)
  assert.ok(cleanUpdate < update.indexOf('planUpdate('), 'update cleans before planning')
})

test('publishing without review is off while the shop has an active block or a ban', () => {
  // The rule is publishesWithoutReview (product-edit.test.mjs); the store feeds it what it reads.
  const store = code(STORE)
  const auto = store.slice(store.indexOf('async function autopublishOf('), store.indexOf('\n}\n', store.indexOf('async function autopublishOf(')))
  assert.ok(auto.length > 0)
  assert.match(auto, /prisma\.productBlock\.count\(\{ where: \{ shopId, liftedAt: null \} \}\)/)
  assert.match(auto, /select: \{ bannedAt: true, vendor: \{ select: \{ bannedAt: true \} \} \}/)
  assert.match(auto, /return publishesWithoutReview\(\{\n\s*autopublish: true, activeBlocks, shopBanned: shop\.bannedAt !== null, vendorBanned: shop\.vendor\.bannedAt !== null,/)
})

test('a save that sends something new for review clears the reviewer\'s old note', () => {
  const update = fn(code(STORE), 'updateSellerProduct')
  assert.match(update, /if \(clearsReviewNote\(plan, now\)\) data\.reviewNote = null/)
})

test('a refused video address names its field, so the form says it there', () => {
  assert.match(code(STORE), /error: BAD_VIDEO_ADDRESS, field: 'videoUrl'/)
})

test('a change customers see rebuilds the product page, as the staff PATCH does', () => {
  const store = code(STORE)
  assert.match(store, /import \{ revalidatePath \} from 'next\/cache'/)
  assert.match(store, /revalidatePath\(`\/products\/\$\{[^}]+\}`\)/)
})

// ── the review queue (staff) ─────────────────────────────────────────────────────────────────

const REVIEW_LIST_ROUTE = 'src/app/api/admin/product-reviews/route.ts'
const REVIEW_ONE_ROUTE = 'src/app/api/admin/product-reviews/[id]/route.ts'
const REVIEW_STORE = 'src/lib/catalog/product-review-store.ts'

/** The statements of a handler's body, from its opening brace. */
function firstStatements(body) {
  return body.slice(body.indexOf('{') + 1).trim().split('\n').map(l => l.trim()).filter(Boolean)
}

for (const [route, verb] of [[REVIEW_LIST_ROUTE, 'GET'], [REVIEW_ONE_ROUTE, 'POST']]) {
  test(`${route} ${verb}: the first statement is requireRole('MANAGER'), refused at once`, () => {
    const lines = firstStatements(fn(code(route), verb))
    assert.match(lines[0], /^const (\w+) = await requireRole\('MANAGER'\)$/)
    const name = lines[0].match(/^const (\w+)/)[1]
    assert.equal(lines[1], `if ('error' in ${name}) return ${name}.error`)
  })
}

test('the review routes write through the store and never call Prisma or spread the body', () => {
  assert.match(fn(code(REVIEW_LIST_ROUTE), 'GET'), /listWaiting\(/)
  const post = fn(code(REVIEW_ONE_ROUTE), 'POST')
  assert.match(post, /readReviewDecision\(/)
  assert.match(post, /decideReview\(id, [^)]*, guard\.user\.sub\)/)
  for (const route of [REVIEW_LIST_ROUTE, REVIEW_ONE_ROUTE]) {
    const text = code(route)
    assert.equal(/\bprisma\./.test(text), false, route)
    assert.equal(/\.\.\.\s*(body|input|raw|json|req|payload|data)\b/.test(text), false, route)
    assert.equal(/export async function (PATCH|PUT|DELETE)\b/.test(text), false, route)
  }
})

test('the review API is for managers in the middleware table too', async () => {
  const { apiMinRole } = await import('../admin-access.ts')
  assert.equal(apiMinRole('/api/admin/product-reviews'), 'MANAGER')
  assert.equal(apiMinRole('/api/admin/product-reviews/abc'), 'MANAGER')
})

test('decideReview runs in one transaction: shop locked, product read, stale check, write, applyBlocks', () => {
  const decide = fn(code(REVIEW_STORE), 'decideReview')
  const tx = decide.indexOf('prisma.$transaction(')
  assert.notEqual(tx, -1, 'one transaction')
  assert.equal(decide.split('prisma.$transaction(').length, 2, 'exactly one transaction')
  const inside = decide.slice(tx)
  const lock = inside.search(/FROM shops WHERE id = \$\{[^}]+\} FOR NO KEY UPDATE/)
  const read = inside.search(/tx\.product\.findUnique\(/)
  const stale = inside.indexOf('sameSubmission(')
  const write = inside.indexOf('tx.product.update(')
  const blocks = inside.indexOf('applyBlocks(tx, ')
  assert.ok(lock !== -1 && read !== -1 && stale !== -1 && write !== -1 && blocks !== -1)
  assert.ok(lock < read && read < stale && stale < write && write < blocks, 'lock, read, check, write, applyBlocks')
  assert.match(inside, /STALE_REVIEW/)
})

test('decideReview decides with Task 4\'s rules and writes no key from the request', () => {
  const store = code(REVIEW_STORE)
  const decide = fn(store, 'decideReview')
  // Both approvals clean the description they apply (planApprove with the cleaner, product-edit.test.mjs).
  assert.equal((decide.match(/planApprove\(/g) ?? []).length, 2)
  assert.equal((decide.match(/planApprove\((before|p), cleanSellerHtml\)/g) ?? []).length, 2)
  assert.match(decide, /planReject\(/)
  assert.match(decide, /reviewedBy: actorId/)
  assert.match(decide, /reviewedAt: now/)
  assert.equal(/\.\.\.\s*(decision|body|input|raw|apply)\b/.test(store), false, 'nothing is spread into a write')
  // An approved video goes through the video columns, as the seller's own save does.
  assert.match(store, /videoColumnsFor\(/)
  assert.match(store, /revalidatePath\(`\/products\/\$\{[^}]+\}`\)/)
})

test('listWaiting reads the seller-made products that wait: new ones, and approved ones with a change', () => {
  const list = fn(code(REVIEW_STORE), 'listWaiting')
  assert.match(list, /master: 'SITE'/)
  assert.match(list, /reviewState: 'PENDING'/)
  assert.match(list, /pendingEdit: \{ not: Prisma\.DbNull \}/)
  assert.match(list, /hasPendingEdit\(/)
})

test('a refused field travels from the rules to the answer, so the form can put the sentence beside it', () => {
  const store = code(STORE)
  // The two writes hand back the field readProductInput named.
  assert.match(store, /status: 400; error: string; field\?: string \}/)
  assert.equal((store.match(/if \(!read\.ok\) return \{ ok: false, status: 400, error: read\.error, field: read\.field \}/g) ?? []).length, 2)
  for (const [route, verb] of [[LIST_ROUTE, 'POST'], [ONE_ROUTE, 'PATCH']]) {
    const body = fn(code(route), verb)
    assert.match(body, /Response\.json\(\{ error: out\.error, \.\.\.\('field' in out && out\.field \? \{ field: out\.field \} : \{\}\) \}, \{ status: out\.status \}\)/, `${route} ${verb}`)
  }
})
