// The catalog job reads from Daraz and nothing more, and every statement of it names a shop. These
// tests read the source, so a later edit that reaches for a write, a renewal or an unscoped
// statement fails here before it reaches a shop.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = name => readFileSync(new URL(name, import.meta.url), 'utf8')
const CATALOG_FILES = ['./catalog-lib.mjs', './catalog-sync.mjs', './catalog-rules.mjs', './daily-sync.mjs', './blocks.mjs']
const ENTRY_POINTS = ['./daily-sync.mjs', './catalog-sync.mjs']
const NETWORK = ['fetchProducts', 'fetchCategoryPaths', 'getAccessToken', 'getAccessTokenForShop']

test('the catalog code cannot write to Daraz or force a renewal', () => {
  for (const file of CATALOG_FILES) {
    const text = source(file)
    for (const word of ['darazPost', '/auth/', 'DARAZ_TOKEN_FORCE_RENEW', 'push-price', 'mirror-']) {
      assert.ok(!text.includes(word), `${file} contains ${word}`)
    }
  }
})

test('the only things taken from api.mjs are the two reads', () => {
  let found = 0
  for (const file of CATALOG_FILES) {
    for (const m of source(file).matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]\.\/api\.mjs['"]/g)) {
      found++
      assert.deepEqual(m[1].split(',').map(s => s.trim()).filter(Boolean).sort(), ['fetchCategoryPaths', 'fetchProducts'], file)
    }
    assert.ok(!/import\s+(\*|[A-Za-z_$][\w$]*)\s+(as\s+\w+\s+)?from\s*['"]\.\/api\.mjs['"]/.test(source(file)), `${file} imports api.mjs whole`)
  }
  assert.equal(found, 2, 'each entry point imports the two reads, and nothing else does')
})

test('no statement treats the DZ- prefix as an owner', () => {
  const strings = source('./catalog-lib.mjs').match(/`[^`]*`/g) ?? []
  const withPrefix = strings.filter(s => s.includes('DZ-%'))
  assert.ok(withPrefix.length >= 3, 'the house predicate is not in catalog-lib.mjs')
  for (const s of withPrefix) assert.ok(s.includes('shop_id'), `a statement tests the prefix without a shop: ${s}`)
  // And the prefix is never written as a plain string, where the check above would not see it.
  assert.ok(!source('./catalog-lib.mjs').replace(/`[^`]*`/g, '').includes('DZ-%'), 'the prefix is written outside a statement')
})

test('the catalog library cannot reach Daraz by itself', () => {
  const text = source('./catalog-lib.mjs')
  assert.ok(!text.includes('./api.mjs'), 'catalog-lib.mjs imports api.mjs')
  assert.ok(!text.includes('./tokens.mjs'), 'catalog-lib.mjs imports tokens.mjs')
  assert.ok(!text.includes('fetch('), 'catalog-lib.mjs calls fetch')
})

test('a fixture run is given no network function', () => {
  for (const file of ENTRY_POINTS) {
    const text = source(file).replace(/\r\n/g, '\n')
    // The one place that may name a token or a Daraz read: the function used when there is no fixture.
    const live = text.match(/\nasync function liveReads\([^)]*\) \{\n[\s\S]*?\n\}\n/)
    assert.ok(live, `${file} has no liveReads function`)
    for (const word of ['fetchProducts', 'fetchCategoryPaths', 'getAccessToken']) assert.ok(live[0].includes(word), `${file}: liveReads does not use ${word}`)
    const rest = text.replace(live[0], '\n').split('\n').filter(line => !/^import /.test(line)).join('\n')
    for (const word of NETWORK) assert.ok(!rest.includes(word), `${file} names ${word} outside liveReads`)
    assert.match(rest, /FIXTURE \? fixtureReads\(FIXTURE\) : await liveReads\(/, `${file} does not choose between the fixture and the live reads in one place`)
    assert.ok(rest.includes('assertLocalOnly('), `${file} does not guard --fixture`)
  }
})

test('the vendor job waits for the backfill, and never alerts the owner', () => {
  const text = source('./catalog-sync.mjs')
  assert.ok(text.includes('refusing: the house shop has not been backfilled. Run node scripts/vendor/assign-products.mjs first.'))
  assert.ok(!text.includes('notify'), 'catalog-sync.mjs mentions notify')
  // The refusal comes before any lock, token or shop list.
  const at = word => text.indexOf(word)
  for (const later of ['withShopLock(', 'liveReads(', 'listCatalogShops(']) {
    assert.ok(at('has not been backfilled') < text.lastIndexOf(later), `${later} comes before the refusal`)
  }
})

test('the pinned files are not imported for anything new', () => {
  for (const file of ['./map.mjs', './families.mjs', './plan-sync.mjs', './flags.mjs']) {
    assert.ok(!/shop/i.test(source(file)), `${file} mentions a shop`)
  }
})

test('the one-off tools refuse on a database with more than one shop', () => {
  for (const file of ['./import-website.mjs', './regroup-categories.mjs']) {
    assert.ok(source(file).includes('refuseOnOtherShops('), `${file} has no multi-shop guard`)
  }
  assert.ok(source('./connections.mjs').includes('refusing: this database has products of more than one shop'))
})
