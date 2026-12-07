import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseHsnSettingsPatch, mergeHsnExtra, hsnSettingsView } from './hsn-settings.ts'
import { pickHsnAccount } from './hsn-account.ts'
import { pickCourierAccount } from './pick-account.ts'

test('a house save: keys, pickup shop, parcel type, service type, rates and ETA', () => {
  const p = parseHsnSettingsPatch({
    isActive: true, baseUrl: 'http://127.0.0.1:4599/', apiKey: ' FAKE-KEY ', apiSecret: 'FAKE-SECRET',
    pickupShopId: '279', parcelTypeId: 18, serviceType: '2', valleyRate: '80', outsideRate: 160, etaText: ' 3-5 days ',
  }, true)
  assert.deepEqual(p, {
    columns: { isActive: true, baseUrl: 'http://127.0.0.1:4599', apiKey: 'FAKE-KEY', apiSecret: 'FAKE-SECRET' },
    extra: { shopId: 279, parcelTypeId: 18, serviceType: 2, valleyRate: 80, outsideRate: 160, etaText: '3-5 days' },
  })
})

test('a masked secret means unchanged; an emptied pickup shop or base URL is cleared', () => {
  const p = parseHsnSettingsPatch({ apiSecret: '••••CRET', pickupShopId: '', parcelTypeId: null, baseUrl: '' }, true)
  assert.deepEqual(p, { columns: { baseUrl: null }, extra: { shopId: null, parcelTypeId: null } })
})

test('a vendor shop save never writes the shared rates or ETA', () => {
  const p = parseHsnSettingsPatch({ pickupShopId: 9001, valleyRate: 1, outsideRate: 1, etaText: 'x' }, false)
  assert.deepEqual(p, { columns: {}, extra: { shopId: 9001 } })
})

test('bad values are refused with a reason', () => {
  assert.match(parseHsnSettingsPatch({ pickupShopId: 'abc' }, true).error, /whole number/)
  assert.match(parseHsnSettingsPatch({ parcelTypeId: 1.5 }, true).error, /whole number/)
  assert.match(parseHsnSettingsPatch({ serviceType: 4 }, true).error, /1, 2 or 3/)
  assert.match(parseHsnSettingsPatch({ valleyRate: 0 }, true).error, /above 0/)
  assert.match(parseHsnSettingsPatch({ etaText: '' }, true).error, /ETA/)
  assert.match(parseHsnSettingsPatch({ baseUrl: 'ftp://x' }, true).error, /http/)
  assert.match(parseHsnSettingsPatch({ isActive: 'yes' }, true).error, /true or false/)
  assert.match(parseHsnSettingsPatch(null, true).error, /JSON object/)
})

test('extra keeps keys the save does not name', () => {
  assert.deepEqual(mergeHsnExtra({ shopId: 279, valleyRate: 80 }, { valleyRate: 90 }), { shopId: 279, valleyRate: 90 })
  assert.deepEqual(mergeHsnExtra(null, { shopId: null }), { shopId: null })
})

test('the view masks the secret and shows rates for the house only', () => {
  const cfg = pickHsnAccount({ isActive: false, baseUrl: null, apiKey: 'FAKE-KEY', apiSecret: 'FAKE-SECRET-9876', webhookSecret: 'x', extra: { shopId: 279 } }, null, null, pickCourierAccount)
  const house = hsnSettingsView(cfg, true)
  assert.equal(house.apiSecret, '••••9876')
  assert.equal(house.hasWebhookSecret, true)
  assert.equal(house.pickupShopId, 279)
  assert.equal(house.valleyRate, 75)
  assert.equal(house.isActive, false)
  assert.doesNotMatch(JSON.stringify(house), /FAKE-SECRET/)
  const shop = hsnSettingsView(cfg, false)
  assert.equal('valleyRate' in shop, false)
  assert.equal('etaText' in shop, false)
})
