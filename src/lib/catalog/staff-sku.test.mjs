import test from 'node:test'
import assert from 'node:assert/strict'
import { DZ_VARIANT_SKU, staffCreateMaster, staffPatchMaster } from './staff-sku.ts'

test('create: a DZ- SKU makes the row the Daraz copy\'s, any other SKU or none the site\'s', () => {
  assert.deepEqual(staffCreateMaster({ sku: 'DZ-9920000001', variantSkus: ['DZ-9920000001-1'] }), { ok: true, master: 'DARAZ' })
  assert.deepEqual(staffCreateMaster({ sku: 'TW-1', variantSkus: ['TW-1-1', null, undefined] }), { ok: true, master: 'SITE' })
  assert.deepEqual(staffCreateMaster({ sku: '', variantSkus: [] }), { ok: true, master: 'SITE' })
  assert.deepEqual(staffCreateMaster({ sku: undefined, variantSkus: [] }), { ok: true, master: 'SITE' })
})

test('create: a product made here cannot take a DZ- variant SKU', () => {
  assert.deepEqual(staffCreateMaster({ sku: 'TW-1', variantSkus: ['TW-1-1', 'DZ-9920000001-1'] }), { ok: false, error: DZ_VARIANT_SKU })
  assert.deepEqual(staffCreateMaster({ sku: null, variantSkus: ['DZ-1'] }), { ok: false, error: DZ_VARIANT_SKU })
})

const site = { sku: 'TW-1', darazItemId: null, variantSkus: ['TW-1-1'] }
const daraz = { sku: 'DZ-9920000001', darazItemId: null, variantSkus: ['DZ-9920000001-1'] }

test('patch: a SKU changed to DZ- makes the row the Daraz copy\'s; changed away from DZ-, the site\'s', () => {
  assert.deepEqual(staffPatchMaster(site, { sku: 'DZ-9920000002', variantSkus: ['DZ-9920000002-1'] }), { ok: true, master: 'DARAZ' })
  assert.deepEqual(staffPatchMaster(site, { sku: 'DZ-9920000002' }), { ok: true, master: 'DARAZ' })
  assert.deepEqual(staffPatchMaster(daraz, { sku: 'TW-7', variantSkus: ['TW-7-1'] }), { ok: true, master: 'SITE' })
  assert.deepEqual(staffPatchMaster(daraz, { sku: '', variantSkus: [] }), { ok: true, master: 'SITE' })
  // A row with a Daraz item id stays the copy's, as SITE_MASTERS_SQL keeps it.
  assert.deepEqual(staffPatchMaster({ ...daraz, darazItemId: '99200' }, { sku: 'TW-7', variantSkus: [] }), { ok: true, master: 'DARAZ' })
})

test('patch: the master is left alone when the SKU is not sent or not changed', () => {
  // The admin form sends the SKU on every save: the same SKU is no change.
  assert.deepEqual(staffPatchMaster(daraz, { sku: 'DZ-9920000001' }), { ok: true })
  assert.deepEqual(staffPatchMaster(site, { sku: 'TW-1', variantSkus: ['TW-1-1', 'TW-1-2'] }), { ok: true })
  assert.deepEqual(staffPatchMaster(site, {}), { ok: true })
  assert.deepEqual(staffPatchMaster({ ...site, sku: null }, { sku: '' }), { ok: true })
})

test('patch: a product made here cannot hold a DZ- variant SKU, sent or kept', () => {
  assert.deepEqual(staffPatchMaster(site, { variantSkus: ['TW-1-1', 'DZ-9920000001-1'] }), { ok: false, error: DZ_VARIANT_SKU })
  assert.deepEqual(staffPatchMaster(site, { sku: 'TW-2', variantSkus: ['DZ-9920000001-1'] }), { ok: false, error: DZ_VARIANT_SKU })
  // The SKU changed away from DZ- while the saved variants keep theirs: refused.
  assert.deepEqual(staffPatchMaster(daraz, { sku: 'TW-7' }), { ok: false, error: DZ_VARIANT_SKU })
  // A Daraz product keeps its DZ- variants.
  assert.deepEqual(staffPatchMaster(daraz, { variantSkus: ['DZ-9920000001-1', 'DZ-9920000001-2'] }), { ok: true })
  // A save that sends neither is not refused for what is already stored.
  assert.deepEqual(staffPatchMaster({ ...site, variantSkus: ['DZ-old'] }, {}), { ok: true })
})
