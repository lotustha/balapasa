import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apiMinRole, pageMinRole } from './admin-access.ts'

test('chat bot settings are for managers and up, page and API', () => {
  assert.equal(pageMinRole('/admin/chat-bot'), 'MANAGER')
  assert.equal(apiMinRole('/api/admin/chat-bot'), 'MANAGER')
  // The inbox stays open to staff.
  assert.equal(apiMinRole('/api/admin/messaging'), 'STAFF')
})
