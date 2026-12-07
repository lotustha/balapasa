import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toCoverageOption, toEstimateOption, etaFromSeconds } from './legacy-shapes.ts'

const pnd = (estimated) => ({
  id: 'pnd-standard-fakevalleyhub', provider: 'PICKNDROP', providerLabel: 'Pick & Drop', name: 'Pick & Drop',
  charge: 135, eta: 'Same day', estimated,
  meta: { zone: 'FAKE VALLEY HUB', type: 'STANDARD', branch: 'FAKE VALLEY HUB', basePrice: 135, surgePrice: 0,
    dropoffEta: 28800, chargeBeforeDiscount: 135, discount: 0, distance: 0 },
})
const pathao = {
  id: 'pathao-2', provider: 'PATHAO', providerLabel: 'Pathao', name: 'Same Day Delivery', charge: 160, eta: '4 hours', estimated: false,
  meta: { sid: 'FAKE-SID', serviceOptionId: 2, distance: 5400, discount: 10, chargeAfterDiscount: 150, pickupEta: 3600, dropoffEta: 14400 },
}

test('coverage: a Pick & Drop option keeps today\'s fields and meta keys', () => {
  assert.deepEqual(toCoverageOption(pnd(false)), {
    id: 'pnd-standard-fakevalleyhub', provider: 'PICKNDROP', providerLabel: 'Pick & Drop', name: 'Pick & Drop',
    charge: 135, dropoff_eta: 28800, available: true,
    meta: { zone: 'FAKE VALLEY HUB', type: 'STANDARD', branch: 'FAKE VALLEY HUB', basePrice: 135, surgePrice: 0 },
  })
})

test('coverage: an estimated option says so in meta, a live one does not', () => {
  assert.equal(toCoverageOption(pnd(true)).meta.estimated, true)
  assert.equal('estimated' in toCoverageOption(pnd(false)).meta, false)
  assert.equal('estimated' in toCoverageOption(pnd(true)), false)
})

test('coverage: a Pathao option keeps today\'s fields and meta keys', () => {
  assert.deepEqual(toCoverageOption(pathao), {
    id: 'pathao-2', provider: 'PATHAO', providerLabel: 'Pathao', name: 'Same Day Delivery',
    charge: 160, dropoff_eta: 14400, available: true,
    meta: { sid: 'FAKE-SID', serviceOptionId: 2, distance: 5400, discount: 10, chargeAfterDiscount: 150, pickupEta: 3600 },
  })
})

test('estimate: options keep the unified shape with the before-discount charge on top', () => {
  assert.deepEqual(toEstimateOption(pathao), {
    id: 'pathao-2', provider: 'PATHAO', providerLabel: 'Pathao', name: 'Same Day Delivery',
    charge: 160, charge_after_discount: 150, discount: 10, dropoff_eta: 14400, distance: 5400,
    meta: { sid: 'FAKE-SID', serviceOptionId: 2 },
  })
  assert.deepEqual(toEstimateOption(pnd(false)), {
    id: 'pnd-standard-fakevalleyhub', provider: 'PICKNDROP', providerLabel: 'Pick & Drop', name: 'Pick & Drop',
    charge: 135, charge_after_discount: 135, discount: 0, dropoff_eta: 28800, distance: 0,
    meta: { zone: 'FAKE VALLEY HUB', type: 'STANDARD' },
  })
  assert.equal(toEstimateOption(pnd(true)).meta.estimated, true)
})

test('eta text from seconds', () => {
  assert.equal(etaFromSeconds(0), null)
  assert.equal(etaFromSeconds(3600), '1 hour')
  assert.equal(etaFromSeconds(14400), '4 hours')
  assert.equal(etaFromSeconds(28800), 'Same day')
  assert.equal(etaFromSeconds(86400), '1 day')
  assert.equal(etaFromSeconds(259200), '3 days')
})
