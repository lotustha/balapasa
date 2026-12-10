import { test } from 'node:test'
import assert from 'node:assert/strict'
import { imageUploadRefusal, CUSTOMER_IMAGE_MAX_BYTES } from './upload-rules.ts'

test('signed out: refused', () => {
  assert.equal(imageUploadRefusal({ contentType: 'image/png', bytes: 5000, role: null })?.status, 401)
})

test('a customer may send ordinary photos only', () => {
  for (const t of ['image/png', 'image/jpeg', 'image/webp', 'image/gif']) {
    assert.equal(imageUploadRefusal({ contentType: t, bytes: 5000, role: 'CUSTOMER' }), null, t)
  }
  assert.equal(imageUploadRefusal({ contentType: 'image/svg+xml', bytes: 5000, role: 'CUSTOMER' })?.status, 415)
  assert.equal(imageUploadRefusal({ contentType: 'image/x-icon', bytes: 5000, role: 'CUSTOMER' })?.status, 415)
})

test('staff may also send logos and icons', () => {
  assert.equal(imageUploadRefusal({ contentType: 'image/svg+xml', bytes: 5000, role: 'STAFF' }), null)
  assert.equal(imageUploadRefusal({ contentType: 'image/x-icon', bytes: 5000, role: 'ADMIN' }), null)
  assert.equal(imageUploadRefusal({ contentType: 'text/html', bytes: 5000, role: 'ADMIN' })?.status, 400)
})

test('size: too small for anyone, a customer capped at 10 MB', () => {
  assert.equal(imageUploadRefusal({ contentType: 'image/png', bytes: 100, role: 'ADMIN' })?.status, 400)
  assert.equal(CUSTOMER_IMAGE_MAX_BYTES, 10 * 1024 * 1024)
  assert.equal(imageUploadRefusal({ contentType: 'image/png', bytes: CUSTOMER_IMAGE_MAX_BYTES + 1, role: 'CUSTOMER' })?.status, 413)
  assert.equal(imageUploadRefusal({ contentType: 'image/png', bytes: CUSTOMER_IMAGE_MAX_BYTES + 1, role: 'MANAGER' }), null)
})
