import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pickHsnAccount, HSN_DEFAULTS } from './hsn-account.ts'
import { pickCourierAccount } from './pick-account.ts'

const pick = (h, a, id) => pickHsnAccount(h, a, id, pickCourierAccount)

const house = {
  isActive: true, baseUrl: 'http://127.0.0.1:4599', apiKey: 'FAKE-HOUSE-KEY', apiSecret: 'FAKE-HOUSE-SECRET',
  webhookSecret: 'fake-house-hook',
  extra: { shopId: 279, parcelTypeId: 18, serviceType: 2, valleyRate: 80, outsideRate: 160, etaText: '3-5 days' },
}
const shopAccount = {
  isActive: true, baseUrl: null, apiKey: 'FAKE-SHOP-KEY', apiSecret: 'FAKE-SHOP-SECRET', webhookSecret: 'fake-shop-hook',
  extra: { shopId: '9001', parcelTypeId: 1, serviceType: 1, valleyRate: 1, outsideRate: 1, etaText: 'never used' },
}

test('an order with no shop uses the house row', () => {
  const c = pick(house, null, null)
  assert.deepEqual(c, {
    accountKey: 'house', isActive: true, baseUrl: 'http://127.0.0.1:4599', apiKey: 'FAKE-HOUSE-KEY', apiSecret: 'FAKE-HOUSE-SECRET',
    webhookSecret: 'fake-house-hook', shopId: 279, parcelTypeId: 18, serviceType: 2, valleyRate: 80, outsideRate: 160, etaText: '3-5 days',
  })
})

test('a vendor shop with an active account uses its own keys and pickup shop; rates and ETA stay the house ones', () => {
  const c = pick(house, shopAccount, 'shop_1')
  assert.equal(c.accountKey, 'shop_1')
  assert.equal(c.isActive, true)
  assert.equal(c.apiKey, 'FAKE-SHOP-KEY')
  assert.equal(c.apiSecret, 'FAKE-SHOP-SECRET')
  assert.equal(c.webhookSecret, 'fake-shop-hook')
  assert.equal(c.baseUrl, HSN_DEFAULTS.baseUrl)
  assert.equal(c.shopId, 9001)
  assert.equal(c.parcelTypeId, 1)
  assert.equal(c.serviceType, 1)
  assert.equal(c.valleyRate, 80)
  assert.equal(c.outsideRate, 160)
  assert.equal(c.etaText, '3-5 days')
})

test('a vendor shop with no account, or an inactive one, is inactive and never carries the house keys', () => {
  for (const acc of [null, { ...shopAccount, isActive: false }]) {
    const c = pick(house, acc, 'shop_1')
    assert.equal(c.isActive, false)
    assert.equal(c.accountKey, 'shop_1')
    assert.equal(c.apiKey, '')
    assert.equal(c.apiSecret, '')
    assert.equal(c.webhookSecret, null)
    assert.equal(c.shopId, null)
    assert.doesNotMatch(JSON.stringify(c), /HOUSE/)
  }
})

test('no house row: inactive with the defaults (75 / 150, door to door, 2-4 days)', () => {
  const c = pick(null, null, null)
  assert.equal(c.isActive, false)
  assert.equal(c.shopId, null)
  assert.equal(c.parcelTypeId, null)
  assert.equal(c.serviceType, 1)
  assert.equal(c.valleyRate, 75)
  assert.equal(c.outsideRate, 150)
  assert.equal(c.etaText, '2-4 days')
  assert.equal(c.baseUrl, HSN_DEFAULTS.baseUrl)
})

test('bad values in extra fall back to the defaults', () => {
  const c = pick({ ...house, baseUrl: '  ', extra: { shopId: 'abc', parcelTypeId: -1, serviceType: 7, valleyRate: 0, outsideRate: 'x', etaText: '' } }, null, null)
  assert.equal(c.shopId, null)
  assert.equal(c.parcelTypeId, null)
  assert.equal(c.serviceType, 1)
  assert.equal(c.valleyRate, 75)
  assert.equal(c.outsideRate, 150)
  assert.equal(c.etaText, '2-4 days')
  assert.equal(c.baseUrl, HSN_DEFAULTS.baseUrl)
})
