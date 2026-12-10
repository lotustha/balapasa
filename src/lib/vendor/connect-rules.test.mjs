import test from 'node:test'
import assert from 'node:assert/strict'
import { canBind, ordersFloor, darazErrorText, SELLER_TAKEN, OTHER_ACCOUNT, LINK_EXPIRED } from './connect-rules.ts'

test('a shop with no seller id and a free seller passes', () => {
  assert.deepEqual(canBind({ shopSellerId: null, incomingSellerId: 'X', liveShopIdForSeller: null, shopId: 's1' }), { ok: true })
})

test('a new shop (no id yet) and a free seller passes', () => {
  assert.deepEqual(canBind({ shopSellerId: null, incomingSellerId: 'X', liveShopIdForSeller: null, shopId: null }), { ok: true })
})

test('a seller live on another shop fails with the first message', () => {
  const r = canBind({ shopSellerId: null, incomingSellerId: 'X', liveShopIdForSeller: 's2', shopId: 's1' })
  assert.deepEqual(r, { ok: false, error: SELLER_TAKEN, code: 'taken' })
  assert.equal(SELLER_TAKEN, 'This Daraz account is already connected to another shop')
})

test('a seller live on any shop cannot make a new shop from Daraz', () => {
  assert.equal(canBind({ shopSellerId: null, incomingSellerId: 'X', liveShopIdForSeller: 's2', shopId: null }).ok, false)
})

test('a shop bound to seller X receiving seller Y fails with the second message', () => {
  const r = canBind({ shopSellerId: 'X', incomingSellerId: 'Y', liveShopIdForSeller: null, shopId: 's1' })
  assert.deepEqual(r, { ok: false, error: OTHER_ACCOUNT, code: 'other_account' })
  assert.equal(OTHER_ACCOUNT, 'This shop is linked to a different Daraz account. Add a new shop for that account.')
})

test('the same seller reconnecting its own shop passes, live or disconnected', () => {
  assert.deepEqual(canBind({ shopSellerId: 'X', incomingSellerId: 'X', liveShopIdForSeller: 's1', shopId: 's1' }), { ok: true })
  assert.deepEqual(canBind({ shopSellerId: 'X', incomingSellerId: 'X', liveShopIdForSeller: null, shopId: 's1' }), { ok: true })
})

test('ordersFloor: now when the seller was connected to another shop before, else none', () => {
  const now = new Date(Date.UTC(2026, 11, 10))
  assert.equal(ordersFloor(true, now), now)
  assert.equal(ordersFloor(false, now), null)
})

test('error codes read as plain sentences; an unknown code reads as the general one', () => {
  assert.equal(darazErrorText('state'), LINK_EXPIRED)
  assert.equal(LINK_EXPIRED, 'The Daraz connection link expired. Try again.')
  assert.equal(darazErrorText('taken'), SELLER_TAKEN)
  assert.equal(darazErrorText('<script>'), darazErrorText('server'))
  assert.match(darazErrorText('blocked'), /cannot be connected/)
  assert.equal(darazErrorText(null), null)
})
