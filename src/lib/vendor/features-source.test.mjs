import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

// Reads source, like pages-source.test.mjs.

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

test('context.ts exports requireShopFeature', () => {
  assert.match(code('src/lib/vendor/context.ts'), /export async function requireShopFeature\(/)
})

test('features-store.ts plans with planChange and writes inside prisma.$transaction', () => {
  const store = code('src/lib/vendor/features-store.ts')
  assert.match(store, /\bplanChange\(/)
  assert.match(store, /prisma\.\$transaction\(/)
  const tx = store.slice(store.indexOf('prisma.$transaction('))
  assert.match(tx, /\bplanChange\(/, 'the plan is made inside the transaction')
  assert.match(tx, /shopFeature\.upsert\(/)
  assert.match(tx, /shopFeatureChange\.create\(/)
})

test('no route under src/app/api/vendor/ imports setShopFeature', () => {
  const dir = root + 'src/app/api/vendor'
  for (const file of filesUnder(dir)) {
    if (!/\.(ts|tsx|mjs|js)$/.test(file)) continue
    assert.equal(/\bsetShopFeature\b/.test(readFileSync(file, 'utf8')), false, `${file} uses setShopFeature`)
  }
})

const ADMIN_ROUTE = 'src/app/api/admin/shops/[shopId]/features/route.ts'

/** The body of an exported handler: from its declaration to the next export, or the end. */
function handler(route, name) {
  const start = route.indexOf(`export async function ${name}(`)
  assert.notEqual(start, -1, `the route exports ${name}`)
  const open = route.indexOf('{\n', start)
  const next = route.indexOf('\nexport ', open)
  return route.slice(open + 1, next === -1 ? undefined : next)
}

for (const name of ['GET', 'PATCH']) {
  test(`the admin features route: ${name} calls requireRole('ADMIN') before anything else`, () => {
    const lines = handler(code(ADMIN_ROUTE), name).split('\n').map(l => l.trim()).filter(Boolean)
    assert.equal(lines[0], "const guard = await requireRole('ADMIN')")
    assert.equal(lines[1], "if ('error' in guard) return guard.error")
  })
}

test('the admin features route is never cached: dynamic = force-dynamic', () => {
  assert.match(code(ADMIN_ROUTE), /^export const dynamic = 'force-dynamic'$/m)
})

test('the admin features route writes through setShopFeature with the admin as actor', () => {
  const patch = handler(code(ADMIN_ROUTE), 'PATCH')
  assert.match(patch, /setShopFeature\(shopId, [^)]*, guard\.user\.sub\)/)
})

// The seller's view (read only): getShop carries the shop's features, ShopTools lists the built ones.

test('getShop reads the features after the shop is found under the caller\'s vendor', () => {
  const queries = code('src/lib/vendor/queries.ts')
  const start = queries.indexOf('export async function getShop(')
  assert.notEqual(start, -1)
  const fn = queries.slice(start, queries.indexOf('\nexport ', start + 1))
  const found = fn.indexOf('where: { id: shopId, vendorId: access.vendorId }')
  const read = fn.indexOf('shopFeatures(')
  assert.ok(found !== -1 && read > found, 'the features are read only after the vendor-scoped find')
  assert.match(fn, /if \(!shop\) return null/)
  assert.match(fn, /features: Record<FeatureKey, boolean>/)
  assert.equal(/\bsetShopFeature\b/.test(queries), false, 'a vendor query never writes a switch')
})

test('ShopTools renders nothing when toolRows is empty, and says the locked sentence from features.ts', () => {
  const tools = code('src/components/vendor/ShopTools.tsx')
  assert.match(tools, /const rows = features \? toolRows\(features\) : \[\]/)
  assert.match(tools, /if \(rows\.length === 0\) return null/)
  assert.ok(tools.indexOf('if (rows.length === 0) return null') < tools.indexOf('<section'), 'the empty check comes before any markup')
  assert.match(tools, /\{LOCKED_SENTENCE\}/)
  assert.match(tools, />Tools for this shop</)
  assert.equal(/Not switched on/.test(tools), false, 'the sentence is not retyped')
  assert.equal(/—/.test(src('src/components/vendor/ShopTools.tsx')), false)
  assert.equal(/\bfetch\(|\bapi[<(]|onClick|<button|<input/.test(tools), false, 'the list is read only')
})

test('the seller\'s shop page shows ShopTools once, from the features of its own load', () => {
  const page = code('src/app/(vendor)/vendor/shops/[shopId]/page.tsx')
  assert.equal(page.split('<ShopTools ').length - 1, 1)
  assert.match(page, /<ShopTools features=\{shop\.features\} \/>/)
})
