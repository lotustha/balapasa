import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PND_STATUS_LABELS, friendlyStatusLabel } from '../pnd-status-labels.ts'

// The courier statuses keep their emoji for Classic pages and gain an icon name for Marketplace ones.
const NAMES = new Set(['clipboard', 'alert', 'check', 'truck', 'warehouse', 'package', 'pin', 'send', 'store',
  'bike', 'bell', 'repeat', 'x', 'delivered', 'return', 'dot'])
const EMOJI = /\p{Extended_Pictographic}/u

test('every courier status has an icon name beside its emoji', () => {
  for (const [key, v] of Object.entries(PND_STATUS_LABELS)) {
    assert.ok(NAMES.has(v.iconName), `${key}: ${v.iconName}`)
    assert.ok(v.icon.length > 0, key)
    assert.equal(EMOJI.test(v.iconName), false)
  }
})

test('the emoji are unchanged for Classic pages', () => {
  assert.deepEqual(friendlyStatusLabel('delivered'), { label: 'Delivered', icon: '🎉', iconName: 'delivered' })
  assert.equal(friendlyStatusLabel('out_for_delivery').icon, '🛵')
})

test('a status nobody knows is titled and drawn as a dot', () => {
  assert.deepEqual(friendlyStatusLabel('admin_note-added'), { label: 'Admin Note Added', icon: '•', iconName: 'dot' })
})
