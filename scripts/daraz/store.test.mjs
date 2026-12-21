import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { insertProduct } from './store.mjs'

function fakeDb() {
  const calls = []
  return { calls, async query(sql, params = []) { calls.push({ sql, params }); return { rows: [], rowCount: 0 } } }
}

const ITEM = {
  name: 'Kettle', slug: 'kettle', description: '', price: 100, salePrice: null, salePriceStartsAt: null, salePriceExpiresAt: null,
  stock: 3, images: [], brand: null, sku: 'DZ-123', weight: null, length: null, width: null, height: null, options: [], variants: [],
}

test('a product the Daraz copy inserts is named as the copy\'s own: master DARAZ', async () => {
  const db = fakeDb()
  await insertProduct(db, ITEM, 'cat-1', 'sup-1', { shopId: 'shop-1' })
  const insert = db.calls.find(c => /^\s*INSERT INTO products\b/.test(c.sql))
  assert.ok(insert, 'an insert into products')
  const [, columns, values] = insert.sql.match(/INSERT INTO products \(([\s\S]*?)\)\s*VALUES \(([\s\S]*)\)\s*$/)
  const names = columns.split(',').map(s => s.trim())
  // The column is named, not left to the default: the row says who owns it whatever the default becomes.
  assert.equal(names.at(-1), 'master')
  assert.match(values, /,\s*'DARAZ'$/)
  // The value is written in the statement, never passed in: no caller can make the copy insert a SITE row.
  assert.ok(!insert.params.includes('DARAZ') && !insert.params.includes('SITE'))
  assert.doesNotMatch(insert.sql, /'SITE'/)
})

test('a product staff make by hand is the site\'s own: master SITE, unless its SKU is a Daraz one', () => {
  const route = fs.readFileSync(new URL('../../src/app/api/products/route.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  const create = route.slice(route.indexOf('tx.product.create({'))
  assert.ok(create.length > 0 && route.includes('tx.product.create({'))
  const data = create.slice(0, create.indexOf('await applyBlocks(tx'))
  // Unless staff typed a DZ- SKU: that row is the Daraz copy's, as SITE_MASTERS_SQL decides. The rule,
  // and the refusal of a DZ- variant SKU on a product made here, is staffCreateMaster (staff-sku.test.mjs).
  assert.match(data, /^\s*master: owner\.master,/m)
  assert.match(route, /const owner = staffCreateMaster\(\{ sku, variantSkus: Array\.isArray\(variants\) \? variants\.map\(v => v\?\.sku\) : \[\] \}\)\n\s*if \(!owner\.ok\) return Response\.json\(\{ error: owner\.error \}, \{ status: 400 \}\)/)
  // Fixed in the code: the body cannot name it.
  assert.doesNotMatch(route, /master:\s*(body|master)\b/)
  assert.doesNotMatch(route, /\bmaster\b[^\n]*=\s*body/)
})

test('a SKU staff change in the PATCH moves the master with it, by the same rule as the POST', () => {
  const route = fs.readFileSync(new URL('../../src/app/api/products/[id]/route.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  const patch = route.slice(route.indexOf('export async function PATCH('), route.indexOf('export async function DELETE('))
  assert.match(patch, /select: \{ shopId: true, sku: true, darazItemId: true, variants: \{ select: \{ sku: true \} \} \}/)
  assert.match(patch, /const owned = staffPatchMaster\(\n\s*\{ sku: owner\.sku, darazItemId: owner\.darazItemId, variantSkus: owner\.variants\.map\(v => v\.sku\) \},\n\s*\{ sku, variantSkus: Array\.isArray\(variants\) \? variants\.map\(v => v\?\.sku\) : undefined \},\n\s*\)/)
  assert.match(patch, /if \(!owned\.ok\) return Response\.json\(\{ error: owned\.error \}, \{ status: 400 \}\)\n\s*if \(owned\.master\) data\.master = owned\.master/)
  // Decided before anything is written.
  assert.ok(patch.indexOf('staffPatchMaster(') < patch.indexOf('prisma.$transaction('))
})
