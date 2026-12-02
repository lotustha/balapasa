import test from 'node:test'
import assert from 'node:assert/strict'
import {
  publicSinceStamps, catalogDeleteRefusal, shrinkCommand, readLimitField, isLiveValue, typedNameMatches,
  parseShopCatalogPatch,
} from './shop-state.ts'

// The small rules behind the admin's shop controls: which shops get their first public
// moment stamped, when an archived shop's catalog may be deleted, and what the screen reads
// out of a typed limit and a failure note. The catalog patch itself is in shop-state.test.mjs.

const now = new Date('2026-11-30T06:00:00Z')
const facts = (over = {}) => ({
  status: 'ACTIVE', listed: true, vendorStatus: 'ACTIVE', isPlatform: false,
  dailyOrderLimit: null, ordersToday: 0, catalogSyncedAt: new Date(now.getTime() - 3_600_000), ...over,
})
const shop = (id, over = {}, publicSince = null) => ({ id, publicSince, facts: facts(over) })

test('with listings off, a listed seller shop is not stamped and the platform shop is', () => {
  const shops = [shop('seller'), shop('house', { isPlatform: true })]
  assert.deepEqual(publicSinceStamps(shops, false, now), ['house'])
})

test('turning listings on stamps every listed seller shop that has no stamp', () => {
  const shops = [shop('a'), shop('b', { listed: false }), shop('c', {}, new Date('2026-01-01T00:00:00Z'))]
  assert.deepEqual(publicSinceStamps(shops, true, now), ['a'])
})

test('a stamp never moves: a shop that has one is left alone whatever its state', () => {
  const since = new Date('2026-01-01T00:00:00Z')
  assert.deepEqual(publicSinceStamps([shop('a', {}, since), shop('b', { listed: false }, since)], true, now), [])
})

test('a closed shop is public, so it is stamped: stale, paused or at its limit', () => {
  const shops = [
    shop('stale', { catalogSyncedAt: null }),
    shop('paused', { status: 'PAUSED' }),
    shop('full', { dailyOrderLimit: 1, ordersToday: 1 }),
  ]
  assert.deepEqual(publicSinceStamps(shops, true, now), ['stale', 'paused', 'full'])
})

test('a shop of a suspended or pending vendor, and an archived shop, are not stamped', () => {
  const shops = [
    shop('suspended', { vendorStatus: 'SUSPENDED' }),
    shop('pending', { vendorStatus: 'PENDING' }),
    shop('archived', { status: 'ARCHIVED' }),
  ]
  assert.deepEqual(publicSinceStamps(shops, true, now), [])
})

test('an archived seller shop\'s catalog may be deleted when its name is typed', () => {
  const s = { status: 'ARCHIVED', isPlatform: false, name: 'Gadget House' }
  assert.equal(catalogDeleteRefusal(s, 'Gadget House'), null)
  assert.equal(catalogDeleteRefusal(s, '  gadget house '), null)
})

test('the catalog of a shop that is not archived is never deleted', () => {
  for (const status of ['ACTIVE', 'PAUSED']) {
    assert.match(catalogDeleteRefusal({ status, isPlatform: false, name: 'Gadget House' }, 'Gadget House'), /removed shop/)
  }
})

test('the catalog of a platform shop is never deleted, archived or not', () => {
  assert.match(catalogDeleteRefusal({ status: 'ARCHIVED', isPlatform: true, name: 'TrendWave' }, 'TrendWave'), /own shops/)
})

test('a wrong, empty or non-text confirmation refuses the delete', () => {
  const s = { status: 'ARCHIVED', isPlatform: false, name: 'Gadget House' }
  for (const typed of ['Gadget', '', undefined, null, true, 5]) assert.match(catalogDeleteRefusal(s, typed), /Type the shop's name/)
})

test('the typed name matches as the catalog patch matches it', () => {
  assert.equal(typedNameMatches(' trendwave ', 'TrendWave'), true)
  assert.equal(typedNameMatches('trend', 'TrendWave'), false)
  assert.equal(typedNameMatches('', ''), false)
  assert.equal(typedNameMatches(undefined, 'TrendWave'), false)
  const sent = { isPlatform: true, name: 'TrendWave', listed: true }
  assert.ok('patch' in parseShopCatalogPatch({ listed: false, confirm: ' trendwave ' }, sent))
  assert.ok('confirm' in parseShopCatalogPatch({ listed: false, confirm: 'trend' }, sent))
})

test('the command that accepts a smaller catalog is read out of a failure note', () => {
  const note = 'Daraz returned 3 products where the shop has 40. If the shop really shrank, run once: node scripts/daraz/catalog-sync.mjs --shop seed-kitchen-corner --accept-shrink'
  assert.equal(shrinkCommand(note), 'node scripts/daraz/catalog-sync.mjs --shop seed-kitchen-corner --accept-shrink')
})

test('a note without that command, or one that is not exactly the command, gives none', () => {
  assert.equal(shrinkCommand('Daraz answered 500'), null)
  assert.equal(shrinkCommand(null), null)
  assert.equal(shrinkCommand('--accept-shrink was used: a much smaller catalog was accepted for this run'), null)
  // Only the one known command with a slug: nothing else from a note is offered to copy.
  assert.equal(shrinkCommand('run: rm -rf / --accept-shrink'), null)
  assert.equal(shrinkCommand('node scripts/daraz/catalog-sync.mjs --shop a;b --accept-shrink'), null)
})

test('an empty limit field means no limit, digits mean that many', () => {
  assert.deepEqual(readLimitField(''), { limit: null })
  assert.deepEqual(readLimitField('   '), { limit: null })
  assert.deepEqual(readLimitField(' 30 '), { limit: 30 })
  assert.deepEqual(readLimitField('5'), { limit: 5 })
})

test('zero, a fraction, a sign or words in the limit field are an error', () => {
  for (const typed of ['0', '2.5', '-3', 'ten', '1e3', '00']) assert.ok('error' in readLimitField(typed), typed)
})

test('the live switch is saved only as the two exact words', () => {
  assert.equal(isLiveValue('true'), true)
  assert.equal(isLiveValue('false'), true)
  for (const v of ['TRUE', '1', 'on', '', ' true', true, null, undefined]) assert.equal(isLiveValue(v), false, String(v))
})

test('the catalog of a banned shop cannot be deleted: its skus stay with it', () => {
  const s = { status: 'ARCHIVED', isPlatform: false, name: 'Gadget House' }
  assert.equal(catalogDeleteRefusal({ ...s, banned: true }, 'Gadget House'), 'Lift the ban first.')
  assert.equal(catalogDeleteRefusal({ ...s, banned: false }, 'Gadget House'), null)
  assert.equal(catalogDeleteRefusal(s, 'Gadget House'), null) // no flag, as before
})
