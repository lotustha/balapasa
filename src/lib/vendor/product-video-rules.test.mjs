import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ownProductWhere, ownProductWrite } from './product-video-rules.mjs'

// Whose product video a seller may change. The filter is applied to rows here the way the
// database applies it, so "another vendor's product" and "a banned shop" are shown as not found.

const who = { vendorId: 'v1', editShopIds: ['s1', 's2'], bannedShopIds: [] }

const rows = [
  { id: 'mine', master: 'DARAZ', blockedAt: null, shopId: 's1', shop: { vendorId: 'v1', status: 'ACTIVE', bannedAt: null } },
  { id: 'mine-2', master: 'DARAZ', blockedAt: null, shopId: 's2', shop: { vendorId: 'v1', status: 'ACTIVE', bannedAt: null } },
  { id: 'packer-only', master: 'DARAZ', blockedAt: null, shopId: 's3', shop: { vendorId: 'v1', status: 'ACTIVE', bannedAt: null } },   // same vendor, a shop this member only packs for
  { id: 'theirs', master: 'DARAZ', blockedAt: null, shopId: 's9', shop: { vendorId: 'v2', status: 'ACTIVE', bannedAt: null } },
  { id: 'blocked', master: 'DARAZ', blockedAt: new Date(), shopId: 's1', shop: { vendorId: 'v1', status: 'ACTIVE', bannedAt: null } },
  { id: 'house', master: 'DARAZ', blockedAt: null, shopId: null, shop: null },
]

/** The few Prisma operators the filter uses. */
function matches(row, where) {
  return Object.entries(where).every(([key, want]) => {
    const have = row?.[key]
    if (want === null) return have === null || have === undefined
    if (typeof want !== 'object') return have === want
    if ('in' in want) return want.in.includes(have)
    if ('not' in want) return have !== want.not
    return have !== null && have !== undefined && matches(have, want)
  })
}
const found = (w, ids, table = rows) => { const where = ownProductWhere(w, ids); return where ? table.filter(r => matches(r, where)).map(r => r.id) : [] }

test('a seller reaches the products of the shops they own or manage, and no others', () => {
  const all = rows.map(r => r.id)
  assert.deepEqual(found(who, all), ['mine', 'mine-2'])
  assert.deepEqual(found(who, ['theirs']), [], "another vendor's product is not found")
  assert.deepEqual(found(who, ['packer-only']), [], 'a shop the member only packs for')
  assert.deepEqual(found(who, ['blocked']), [], 'a product Bala Pasa has blocked')
  assert.deepEqual(found(who, ['house']), [], 'a product of no shop')
  assert.deepEqual(found(who, ['mine', 'theirs']), ['mine'], 'a list is answered only for what is theirs')
})

test('a banned shop, a banned vendor shop row, and an archived shop are not found', () => {
  assert.deepEqual(found({ ...who, bannedShopIds: ['s1'] }, ['mine', 'mine-2']), ['mine-2'], 'the access object names the shop as banned')
  const bannedRow = rows.map(r => (r.id === 'mine' ? { ...r, shop: { ...r.shop, bannedAt: new Date() } } : r))
  assert.deepEqual(found(who, ['mine'], bannedRow), [], 'banned in the database, whatever the session says')
  const archived = rows.map(r => (r.id === 'mine' ? { ...r, shop: { ...r.shop, status: 'ARCHIVED' } } : r))
  assert.deepEqual(found(who, ['mine'], archived), [])
  // A shop id that belongs to another vendor in the session's list still finds nothing: the vendor is in the filter too.
  assert.deepEqual(found({ ...who, editShopIds: ['s9'] }, ['theirs']), [])
})

test('with no shop to edit, or nothing asked, no query is made at all', () => {
  assert.equal(ownProductWhere({ ...who, editShopIds: [] }, ['mine']), null)
  assert.equal(ownProductWhere({ ...who, editShopIds: ['s1'], bannedShopIds: ['s1'] }, ['mine']), null)
  assert.equal(ownProductWhere(who, []), null)
  assert.equal(ownProductWhere({ ...who, vendorId: '' }, ['mine']), null)
  assert.equal(ownProductWhere(null, ['mine']), null)
  assert.equal(ownProductWhere(who, [null, '', 42]), null)
})

test('the write names the shop and the vendor again', () => {
  assert.deepEqual(ownProductWrite(who, { id: 'mine', shopId: 's1' }), { id: 'mine', shopId: 's1', master: 'DARAZ', shop: { vendorId: 'v1' } })
  assert.deepEqual(ownProductWrite({ ...who, isPlatform: true }, { id: 'mine', shopId: 's1' }), { id: 'mine', shopId: 's1', shop: { vendorId: 'v1' } })
})

// videoUrl is reviewed content. This route writes it live at once, so a seller's own (SITE)
// product is not found here: its video goes through the editor and its review.
test("a seller's own SITE product is not found; the platform's own shops keep every row", () => {
  const mixed = [
    { id: 'daraz', master: 'DARAZ', blockedAt: null, shopId: 's1', shop: { vendorId: 'v1', status: 'ACTIVE', bannedAt: null } },
    { id: 'made-here', master: 'SITE', blockedAt: null, shopId: 's1', shop: { vendorId: 'v1', status: 'ACTIVE', bannedAt: null } },
  ]
  assert.equal(ownProductWhere(who, ['made-here']).master, 'DARAZ')
  assert.deepEqual(found(who, ['daraz', 'made-here'], mixed), ['daraz'])
  assert.deepEqual(found({ ...who, isPlatform: false }, ['made-here'], mixed), [])
  // Only a real true opens it: a session that leaves the flag out is a seller.
  assert.deepEqual(found({ ...who, isPlatform: 'yes' }, ['made-here'], mixed), [])
  const platform = { ...who, isPlatform: true }
  assert.equal('master' in ownProductWhere(platform, ['made-here']), false)
  assert.deepEqual(found(platform, ['daraz', 'made-here'], mixed), ['daraz', 'made-here'])
})

test('every seller video action goes through that one filter', () => {
  const lib = readFileSync(new URL('./product-video.ts', import.meta.url), 'utf8')
  assert.equal(lib.match(/prisma\.product\.find/g).length, 1, 'one read')
  assert.ok(lib.includes("ownProductWhere({ vendorId: access.vendorId, editShopIds: access.shopsWith('shop.edit'), bannedShopIds: access.bannedShopIds, isPlatform: access.isPlatform }, ids)"))
  assert.equal(lib.match(/prisma\.product\.updateMany\(\{ where: ownProductWrite\(access, product\)/g).length, 2, 'both writes')
  assert.equal(lib.match(/prisma\.product\.update/g).length, 2)
  for (const name of ['videoShopOf', 'getProductVideo', 'setProductVideo', 'removeProductVideo']) {
    const body = lib.slice(lib.indexOf(`export async function ${name}`))
    assert.ok(body.slice(0, body.indexOf('\n}\n')).includes('await ownProduct(access, productId)'), name)
  }
  assert.ok(lib.includes('await ownProducts(access, ids.slice(0, 100))'))
  // The routes ask who is there before anything else.
  for (const file of ['../../app/api/vendor/product-video/[id]/route.ts', '../../app/api/vendor/product-video/route.ts']) {
    const route = readFileSync(new URL(file, import.meta.url), 'utf8')
    for (const handler of route.split(/export async function (?=GET|POST|DELETE)/).slice(1)) {
      const first = handler.indexOf('await requireVendor()')
      assert.ok(first > 0 && first < handler.indexOf("if ('error' in gate) return gate.error"), file)
      for (const call of ['getProductVideo(', 'setProductVideo(', 'removeProductVideo(', 'listProductVideos(', 'videoShopOf(', 'req.body']) {
        const at = handler.indexOf(call)
        if (at >= 0) assert.ok(at > first, `${file}: ${call} before the session check`)
      }
    }
  }
})
