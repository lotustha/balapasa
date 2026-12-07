import { test } from 'node:test'
import assert from 'node:assert/strict'
import { maskSecret, maskLogisticsRow, stripMaskedSecrets, houseSettingsPatch } from './mask-secret.ts'

test('a secret shows as bullets plus its last 4', () => {
  assert.equal(maskSecret('FAKE-secret-abcd1234'), '••••1234')
})
test('empty and very short secrets do not leak', () => {
  assert.equal(maskSecret(''), '')
  assert.equal(maskSecret(null), null)
  assert.equal(maskSecret('abc'), '••••')
})
test('only the three secret fields are masked', () => {
  const row = maskLogisticsRow({ provider: 'PICKNDROP', apiKey: 'FAKE-key-1', apiSecret: 'FAKE-0000aaaa', clientSecret: null, webhookSecret: 'FAKE-1111bbbb' })
  assert.equal(row.apiSecret, '••••aaaa')
  assert.equal(row.webhookSecret, '••••bbbb')
  assert.equal(row.clientSecret, null)
  assert.equal(row.apiKey, 'FAKE-key-1')
})
test('a masked value coming back is ignored, a new value is kept', () => {
  const out = stripMaskedSecrets({ apiSecret: '••••aaaa', webhookSecret: 'FAKE-new', baseUrl: 'x' })
  assert.deepEqual(out, { webhookSecret: 'FAKE-new', baseUrl: 'x' })
})
test('clearing a secret with an empty string is still allowed', () => {
  assert.deepEqual(stripMaskedSecrets({ apiSecret: '' }), { apiSecret: '' })
})
test('a whole settings row sent back by the panel loses what a save must not write', () => {
  // The panel loads the row and PATCHes all of it: extra arrives as null, which Prisma refuses for a Json column.
  const out = houseSettingsPatch({
    id: 'FAKE-id', updatedAt: '2026-12-07T00:00:00.000Z', extra: null, lastWebhookSigned: true, lastWebhookHeader: 'x-signature',
    lastWebhookAt: '2026-12-07T00:00:00.000Z', apiSecret: '••••aaaa', apiKey: 'FAKE-key-1', isActive: false, requireSignedWebhook: true, baseUrl: null,
  })
  assert.deepEqual(out, { apiKey: 'FAKE-key-1', isActive: false, requireSignedWebhook: true, baseUrl: null })
  assert.deepEqual(houseSettingsPatch({ extra: { shopId: 279 }, webhookSecret: 'FAKE-new' }), { webhookSecret: 'FAKE-new' })
})
