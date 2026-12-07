import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parsePndTimestamp } from './pnd-time.ts'

test('MM-DD-YYYY HH:mm:ss is read as Nepal time (+05:45)', () => {
  assert.equal(parsePndTimestamp('12-07-2026 16:20:00').toISOString(), '2026-12-07T10:35:00.000Z')
})
test('ISO strings pass through', () => {
  assert.equal(parsePndTimestamp('2026-12-07T10:35:00.000Z').toISOString(), '2026-12-07T10:35:00.000Z')
})
test('garbage and empty input give null', () => {
  assert.equal(parsePndTimestamp('not a date'), null)
  assert.equal(parsePndTimestamp(''), null)
  assert.equal(parsePndTimestamp(null), null)
})
test('an impossible calendar date gives null', () => {
  assert.equal(parsePndTimestamp('13-45-2026 16:20:00'), null)
})
