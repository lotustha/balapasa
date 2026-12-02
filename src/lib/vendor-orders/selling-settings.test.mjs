import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  SELLING_DEFAULTS, SELLING_KEYS, SELLING_TEXT_KEYS, NOTICE_KEYS,
  parseSellingSettings, parseSellingTexts, validateSellingPatch, trackingLink, isRefusedSettingKey,
} from './selling-settings.ts'

const refused = raw => {
  const r = validateSellingPatch(raw)
  assert.ok('error' in r, `expected a refusal for ${JSON.stringify(raw)}, got ${JSON.stringify(r)}`)
  assert.equal(typeof r.error, 'string')
  assert.ok(r.error.length > 0)
}
const accepted = raw => {
  const r = validateSellingPatch(raw)
  assert.ok('values' in r, `expected acceptance for ${JSON.stringify(raw)}, got ${JSON.stringify(r)}`)
  return r.values
}

test('the setting names are the plan\'s exact strings', () => {
  assert.deepEqual(SELLING_KEYS, {
    commissionBps: 'VENDOR_COMMISSION_BPS', floorRs: 'VENDOR_CREDIT_FLOOR', warnRs: 'VENDOR_CREDIT_WARN',
    acceptHours: 'VENDOR_ACCEPT_HOURS', handoverDays: 'VENDOR_HANDOVER_DAYS', manualCloseDays: 'VENDOR_MANUAL_CLOSE_DAYS',
    courierSilentDays: 'VENDOR_COURIER_SILENT_DAYS', deliveryMaxRs: 'VENDOR_DELIVERY_MAX', topupMinRs: 'VENDOR_TOPUP_MIN',
  })
  assert.deepEqual(Object.keys(SELLING_KEYS).sort(), Object.keys(SELLING_DEFAULTS).sort())
  assert.deepEqual([...NOTICE_KEYS].sort(), ['VENDOR_COMMISSION_BPS', 'VENDOR_CREDIT_FLOOR'])
})

test('missing settings give every default', () => {
  assert.deepEqual(parseSellingSettings({}), SELLING_DEFAULTS)
  assert.deepEqual(SELLING_DEFAULTS, { commissionBps: 500, floorRs: 500, warnRs: 1500, acceptHours: 24, handoverDays: 3, manualCloseDays: 15, courierSilentDays: 10, deliveryMaxRs: 500, topupMinRs: 1000 })
})

test('a setting that is not a number gives its default', () => {
  const s = parseSellingSettings({ VENDOR_COMMISSION_BPS: 'abc', VENDOR_CREDIT_FLOOR: '', VENDOR_CREDIT_WARN: '12.5', VENDOR_ACCEPT_HOURS: '-3', VENDOR_HANDOVER_DAYS: '5', VENDOR_DELIVERY_MAX: '0' })
  assert.equal(s.commissionBps, 500)
  assert.equal(s.floorRs, 500)
  assert.equal(s.warnRs, 1500)
  assert.equal(s.acceptHours, 24)
  assert.equal(s.handoverDays, 5)
  assert.equal(s.deliveryMaxRs, 0)
})

test('a warn level under the floor is refused', () => {
  refused({ floorRs: 2000, warnRs: 1000 })
  refused({ warnRs: 400 }, undefined)
  // Only one side sent: the other is the value in force.
  assert.ok('error' in validateSellingPatch({ warnRs: 400 }, { ...SELLING_DEFAULTS }))
  assert.ok('error' in validateSellingPatch({ floorRs: 3000 }, { ...SELLING_DEFAULTS }))
  assert.deepEqual(accepted({ floorRs: 1500, warnRs: 1500 }), { VENDOR_CREDIT_FLOOR: '1500', VENDOR_CREDIT_WARN: '1500' })
})

test('an empty value is refused, zero is accepted where the range allows it', () => {
  for (const k of Object.keys(SELLING_DEFAULTS)) {
    refused({ [k]: '' })
    refused({ [k]: '   ' })
    refused({ [k]: null })
  }
  assert.deepEqual(accepted({ commissionBps: 0, floorRs: 0, deliveryMaxRs: '0' }), { VENDOR_COMMISSION_BPS: '0', VENDOR_CREDIT_FLOOR: '0', VENDOR_DELIVERY_MAX: '0' })
  for (const k of ['acceptHours', 'handoverDays', 'manualCloseDays', 'courierSilentDays', 'topupMinRs']) refused({ [k]: 0 })
})

test('each number keeps to its range and is whole', () => {
  const edges = {
    commissionBps: [0, 5000], floorRs: [0, 100000], acceptHours: [1, 72], handoverDays: [1, 14],
    manualCloseDays: [3, 60], courierSilentDays: [3, 60], deliveryMaxRs: [0, 2000], topupMinRs: [100, 100000],
  }
  for (const [k, [lo, hi]] of Object.entries(edges)) {
    const extra = k === 'floorRs' ? { warnRs: 100000 } : {}
    accepted({ [k]: lo, ...extra })
    accepted({ [k]: String(hi), ...extra })
    refused({ [k]: hi + 1, ...extra })
    if (lo > 0) refused({ [k]: lo - 1 })
    refused({ [k]: lo + 0.5, ...extra })
    refused({ [k]: 'ten' })
  }
})

test('a key the selling settings do not have is refused, and so is a body that is not an object', () => {
  refused({ VENDOR_COMMISSION_BPS: 600 })
  refused({ somethingElse: 1 })
  refused(null)
  refused([])
  refused('commissionBps=5')
  refused({})
})

test('top-up instructions of 2,001 characters are refused', () => {
  refused({ topupText: 'a'.repeat(2001) })
  refused({ courierHelp: 'a'.repeat(2001) })
  assert.deepEqual(accepted({ topupText: 'a'.repeat(2000) }), { VENDOR_TOPUP_TEXT: 'a'.repeat(2000) })
  assert.deepEqual(accepted({ courierHelp: '' }), { VENDOR_COURIER_HELP: '' })
  refused({ topupText: 42 })
})

test('a QR that is not https or an uploads path is refused', () => {
  for (const bad of ['http://x.example/qr.png', 'javascript:alert(1)', 'uploads/qr.png', '//evil.example/qr.png', '/api/qr', 'https://', 'https://x .example/a.png', 5]) {
    refused({ topupQr: bad })
  }
  assert.deepEqual(accepted({ topupQr: 'https://cdn.example/qr.png' }), { VENDOR_TOPUP_QR: 'https://cdn.example/qr.png' })
  assert.deepEqual(accepted({ topupQr: '/uploads/qr-1.png' }), { VENDOR_TOPUP_QR: '/uploads/qr-1.png' })
  assert.deepEqual(accepted({ topupQr: '' }), { VENDOR_TOPUP_QR: '' })
})

test('a courier entry named PICKNDROP or with an http pattern is refused', () => {
  const ok = { key: 'NCM', name: 'Nepal Can Move', trackUrl: 'https://track.example/{tracking}' }
  for (const key of ['PICKNDROP', 'PATHAO', 'MANUAL', 'OTHER', 'a', 'lower', 'TOO-LONG-KEY', 'X', 'ABCDEFGHIJKLMNOPQRSTU']) {
    refused({ courierList: [{ ...ok, key }] })
  }
  refused({ courierList: [{ ...ok, trackUrl: 'http://track.example/{tracking}' }] })
  refused({ courierList: [{ ...ok, trackUrl: 'https://track.example/' }] })
  refused({ courierList: [{ ...ok, trackUrl: 'https://track.example/{tracking}/{tracking}' }] })
  refused({ courierList: [{ ...ok, name: '' }] })
  refused({ courierList: [{ ...ok, name: 'n'.repeat(41) }] })
  refused({ courierList: [ok, ok] })
  refused({ courierList: Array.from({ length: 31 }, (_, i) => ({ ...ok, key: `C${i}` })) })
  refused({ courierList: 'not a list' })
  const v = accepted({ courierList: [ok, { key: 'GAAUN2', name: 'Gaaun', trackUrl: '' }] })
  assert.deepEqual(JSON.parse(v.VENDOR_COURIER_LIST), [ok, { key: 'GAAUN2', name: 'Gaaun', trackUrl: '' }])
  assert.deepEqual(accepted({ courierList: [] }), { VENDOR_COURIER_LIST: '[]' })
})

test('a tracking link is the admin\'s pattern with the number encoded, and null for OTHER', () => {
  const couriers = [
    { key: 'NCM', name: 'Nepal Can Move', trackUrl: 'https://track.example/find?id={tracking}' },
    { key: 'GAAUN', name: 'Gaaun', trackUrl: null },
  ]
  assert.equal(trackingLink(couriers, 'NCM', 'AB-12 34'), 'https://track.example/find?id=AB-12%2034')
  assert.equal(trackingLink(couriers, 'NCM', 'a&b=c/d'), 'https://track.example/find?id=a%26b%3Dc%2Fd')
  assert.equal(trackingLink(couriers, 'OTHER', 'AB1234'), null)
  assert.equal(trackingLink(couriers, null, 'AB1234'), null)
  assert.equal(trackingLink(couriers, 'NOPE', 'AB1234'), null)
  assert.equal(trackingLink(couriers, 'GAAUN', 'AB1234'), null)
})

test('a holiday that is not a date is refused', () => {
  for (const bad of ['2026-13-01', '2026-02-30', '26-01-01', '2026/01/01', 'tomorrow', '', 20260101]) {
    refused({ holidays: [bad] })
  }
  refused({ holidays: Array.from({ length: 61 }, (_, i) => `2027-01-${String((i % 28) + 1).padStart(2, '0')}`) })
  assert.deepEqual(accepted({ holidays: ['2026-12-25', '2027-02-28'] }), { VENDOR_HOLIDAYS: '["2026-12-25","2027-02-28"]' })
  assert.deepEqual(accepted({ holidays: [] }), { VENDOR_HOLIDAYS: '[]' })
})

test('broken JSON in a stored list reads as an empty list', () => {
  const t = parseSellingTexts({ VENDOR_COURIER_LIST: '[{"key":', VENDOR_HOLIDAYS: 'not json' })
  assert.deepEqual(t.couriers, [])
  assert.deepEqual(t.holidays, [])
  assert.deepEqual(parseSellingTexts({ VENDOR_COURIER_LIST: '{"key":"NCM"}', VENDOR_HOLIDAYS: '"2026-12-25"' }).couriers, [])
  assert.deepEqual(parseSellingTexts({}), { topupText: '', topupQr: null, courierHelp: '', couriers: [], holidays: [] })
  const good = parseSellingTexts({
    VENDOR_TOPUP_TEXT: 'Pay into account 1', VENDOR_TOPUP_QR: '/uploads/qr.png', VENDOR_COURIER_HELP: 'Help',
    VENDOR_COURIER_LIST: '[{"key":"NCM","name":"Nepal Can Move","trackUrl":""},{"bad":1}]',
    VENDOR_HOLIDAYS: '["2026-12-25","nope"]',
  })
  assert.deepEqual(good, {
    topupText: 'Pay into account 1', topupQr: '/uploads/qr.png', courierHelp: 'Help',
    couriers: [{ key: 'NCM', name: 'Nepal Can Move', trackUrl: null }], holidays: ['2026-12-25'],
  })
})

test('every VENDOR_ key except the two live switches is refused by the generic route\'s rule', () => {
  for (const key of [...Object.values(SELLING_KEYS), ...Object.values(SELLING_TEXT_KEYS), 'VENDOR_TICK_AT', 'VENDOR_ANYTHING', 'vendor_commission_bps']) {
    assert.equal(isRefusedSettingKey(key), true, key)
  }
  assert.equal(isRefusedSettingKey('VENDOR_LISTINGS_LIVE'), false)
  assert.equal(isRefusedSettingKey('VENDOR_CHECKOUT_LIVE'), false)
  for (const key of ['STORE_NAME', 'CHECKOUT_KEY', 'RANK_STANDARD_DELIVERY', 'WHATSAPP_TEMPLATE_ORDER_CANCELLED', 'MY_VENDOR_X']) {
    assert.equal(isRefusedSettingKey(key), false, key)
  }
})
