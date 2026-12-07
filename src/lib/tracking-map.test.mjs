import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mapPndStatus, mapPathaoStatus, STAGE } from './tracking-map.ts'

test('out_for_delivery is not Delivered', () => {
  assert.equal(mapPndStatus('out_for_delivery'), STAGE.SHIPPED)
  assert.equal(mapPathaoStatus('out_for_delivery'), STAGE.SHIPPED)
  assert.equal(mapPndStatus('Out For Delivery'), STAGE.SHIPPED)
})
test('delivery_failed_and_cancelled is failed', () => {
  assert.equal(mapPndStatus('delivery_failed_and_cancelled'), -1)
  assert.equal(mapPathaoStatus('delivery_failed'), -1)
})
test('returns are failed, not delivered', () => {
  assert.equal(mapPndStatus('returned_to_vendor'), -1)
})
test('Delivered is Delivered', () => {
  assert.equal(mapPndStatus('Delivered'), STAGE.DELIVERED)
  assert.equal(mapPathaoStatus('Delivered'), STAGE.DELIVERED)
})
test('package_pickup_success is the picked-up stage', () => {
  assert.equal(mapPndStatus('package_pickup_success'), STAGE.PROCESSING)
})
