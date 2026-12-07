import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  pickCourierAccount, pndShopConfig, parsePndShopPatch, pndShopActivationError, webhookAccountShop, PND_PICKUP_DEFAULTS,
} from './pick-account.ts'

const house = { isActive: true, apiKey: 'FAKE-HOUSE-KEY' }
const shopOn = { isActive: true, apiKey: 'FAKE-SHOP-KEY' }
const shopOff = { isActive: false, apiKey: 'FAKE-SHOP-KEY' }

test('pickCourierAccount: an order with no shop uses the house account, switched on or off', () => {
  assert.equal(pickCourierAccount(house, shopOn, null), house)
  const off = { ...house, isActive: false }
  assert.equal(pickCourierAccount(off, shopOn, null), off)
  assert.equal(pickCourierAccount(null, shopOn, null), null)
})

test("pickCourierAccount: a vendor shop uses its own account when it is active", () => {
  assert.equal(pickCourierAccount(house, shopOn, 'shop_1'), shopOn)
})

test('pickCourierAccount: a vendor shop with no account, or an inactive one, gets none', () => {
  assert.equal(pickCourierAccount(house, null, 'shop_1'), null)
  assert.equal(pickCourierAccount(house, shopOff, 'shop_1'), null)
})

test('pickCourierAccount: never the house account for a vendor shop', () => {
  for (const acc of [null, shopOff, shopOn]) {
    assert.notEqual(pickCourierAccount(house, acc, 'shop_1'), house)
  }
})

const houseCfg = { baseUrl: 'http://127.0.0.1:4599', maxWeightKg: 40, maxLengthCm: 100, maxWidthCm: 70, maxHeightCm: 60 }
const pndAccount = {
  isActive: true, baseUrl: 'http://127.0.0.1:4600 ', apiKey: ' FAKE-PND-SHOP-KEY ', apiSecret: 'FAKE-PND-SHOP-SECRET',
  extra: { pickupBranch: 'FAKE BRANCH', pickupArea: 'FAKE AREA', pickupLocation: 'FAKE TOLE' },
}

test("pndShopConfig: a vendor shop's active account gives its own keys and pickup, keyed by the shop, with the house limits", () => {
  assert.deepEqual(pndShopConfig(pndAccount, 'shop_1', houseCfg), {
    accountKey: 'shop_1', isActive: true, baseUrl: 'http://127.0.0.1:4600',
    apiKey: 'FAKE-PND-SHOP-KEY', apiSecret: 'FAKE-PND-SHOP-SECRET',
    pickupBranch: 'FAKE BRANCH', pickupArea: 'FAKE AREA', pickupLocation: 'FAKE TOLE',
    maxWeightKg: 40, maxLengthCm: 100, maxWidthCm: 70, maxHeightCm: 60,
  })
})

test("pndShopConfig: blank base URL and pickup fields fall back to the platform's server and the code defaults", () => {
  const c = pndShopConfig({ ...pndAccount, baseUrl: null, extra: { pickupBranch: '  ' } }, 'shop_1', houseCfg)
  assert.equal(c.baseUrl, houseCfg.baseUrl)
  assert.equal(c.pickupBranch, PND_PICKUP_DEFAULTS.pickupBranch)
  assert.equal(c.pickupArea, PND_PICKUP_DEFAULTS.pickupArea)
  assert.equal(c.pickupLocation, PND_PICKUP_DEFAULTS.pickupLocation)
})

test('pndShopConfig: no account is inactive and carries no keys at all', () => {
  const c = pndShopConfig(null, 'shop_1', houseCfg)
  assert.equal(c.isActive, false)
  assert.equal(c.accountKey, 'shop_1')
  assert.equal(c.apiKey, '')
  assert.equal(c.apiSecret, '')
  assert.equal(c.maxWeightKg, 40)
})

test('parsePndShopPatch: whitelists the columns and puts the pickup fields in extra', () => {
  const p = parsePndShopPatch({
    provider: 'PICKNDROP', apiKey: ' FAKE-K ', apiSecret: 'FAKE-S', baseUrl: ' http://127.0.0.1:4599 ', isActive: true,
    webhookSecret: 'fake-hook', requireSignedWebhook: true,
    pickupBranch: ' FAKE BRANCH ', pickupArea: 'FAKE AREA', pickupLocation: '',
    lastWebhookSigned: true, lastWebhookAt: 'x', shopId: 'other', storeName: 'nope',
  })
  assert.deepEqual(p, {
    columns: { apiKey: 'FAKE-K', apiSecret: 'FAKE-S', baseUrl: 'http://127.0.0.1:4599', isActive: true, webhookSecret: 'fake-hook', requireSignedWebhook: true },
    extra: { pickupBranch: 'FAKE BRANCH', pickupArea: 'FAKE AREA', pickupLocation: '' },
  })
})

test('parsePndShopPatch: absent fields stay absent (a masked secret was already stripped), blank base URL is null', () => {
  assert.deepEqual(parsePndShopPatch({ baseUrl: '  ' }), { columns: { baseUrl: null }, extra: {} })
  assert.deepEqual(parsePndShopPatch({}), { columns: {}, extra: {} })
})

test('parsePndShopPatch: refuses another provider and wrong types', () => {
  assert.ok('error' in parsePndShopPatch({ provider: 'PATHAO' }))
  assert.ok('error' in parsePndShopPatch({ isActive: 'yes' }))
  assert.ok('error' in parsePndShopPatch({ apiKey: 5 }))
  assert.ok('error' in parsePndShopPatch(null))
})

test('pndShopActivationError: switching on needs a key and a secret, saved or in the same save', () => {
  const saved = { isActive: false, apiKey: 'FAKE-K', apiSecret: 'FAKE-S' }
  assert.equal(pndShopActivationError(null, { isActive: true, apiKey: 'FAKE-K', apiSecret: 'FAKE-S' }), null)
  assert.equal(pndShopActivationError(saved, { isActive: true }), null)
  assert.match(pndShopActivationError(null, { isActive: true }), /key and secret/)
  assert.match(pndShopActivationError(saved, { isActive: true, apiKey: '' }), /key and secret/)
  assert.match(pndShopActivationError({ ...saved, isActive: true }, { apiSecret: '' }), /key and secret/)
})

test('pndShopActivationError: an inactive result, or a save that leaves an active account whole, is fine', () => {
  assert.equal(pndShopActivationError(null, { apiKey: '' }), null)
  assert.equal(pndShopActivationError({ isActive: true, apiKey: '', apiSecret: '' }, { isActive: false }), null)
  assert.equal(pndShopActivationError({ isActive: true, apiKey: 'FAKE-K', apiSecret: 'FAKE-S' }, {}), null)
})

test('webhookAccountShop: the house account unless only vendor orders carry the tracking id', () => {
  assert.equal(webhookAccountShop([]), null)
  assert.equal(webhookAccountShop([{ shopId: null }]), null)
  assert.equal(webhookAccountShop([{ shopId: 'shop_1' }, { shopId: null }]), null)
  assert.equal(webhookAccountShop([{ shopId: 'shop_1' }]), 'shop_1')
})
