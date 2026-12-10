import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inboxType, inboxPaging, DUPLICATE_WINDOW_MS, inboxJson } from './app-inbox.ts'

test('the type comes from what the push opens', () => {
  assert.equal(inboxType({ orderId: 'o1', screen: 'orders' }), 'order')
  assert.equal(inboxType({ conversationId: 'c1', screen: 'chat' }), 'message')
  assert.equal(inboxType({ productSlug: 'belt' }), 'product')
  assert.equal(inboxType({}), 'general')
  assert.equal(inboxType(undefined), 'general')
})

test('paging: defaults, floors and the 50 cap', () => {
  assert.deepEqual(inboxPaging(null, null), { page: 1, limit: 20, skip: 0 })
  assert.deepEqual(inboxPaging('3', '10'), { page: 3, limit: 10, skip: 20 })
  assert.deepEqual(inboxPaging('-2', '500'), { page: 1, limit: 50, skip: 0 })
  assert.deepEqual(inboxPaging('abc', '0'), { page: 1, limit: 20, skip: 0 })
})

test('a repeat inside ten minutes is the same notification', () => {
  assert.equal(DUPLICATE_WINDOW_MS, 10 * 60 * 1000)
})

test('a row goes out with read as a flag and the time as ISO', () => {
  const at = new Date('2026-12-10T10:00:00Z')
  assert.deepEqual(
    inboxJson({ id: 'n1', title: 'T', body: 'B', type: 'order', data: { orderId: 'o1' }, readAt: null, createdAt: at }),
    { id: 'n1', title: 'T', body: 'B', type: 'order', data: { orderId: 'o1' }, read: false, createdAt: '2026-12-10T10:00:00.000Z' },
  )
  assert.equal(inboxJson({ id: 'n', title: '', body: '', type: 'general', data: null, readAt: at, createdAt: at }).read, true)
  assert.deepEqual(inboxJson({ id: 'n', title: '', body: '', type: 'general', data: 'junk', readAt: null, createdAt: at }).data, {})
})

test('a repeat matches whatever order the stored keys come back in', async () => {
  const { isRepeat } = await import('./app-inbox.ts')
  const stored = [{ screen: 'orders', orderId: 'o1' }]
  assert.equal(isRepeat(stored, { orderId: 'o1', screen: 'orders' }), true)
  assert.equal(isRepeat(stored, { orderId: 'o2', screen: 'orders' }), false)
  assert.equal(isRepeat([null], {}), true)
  assert.equal(isRepeat([], {}), false)
})
