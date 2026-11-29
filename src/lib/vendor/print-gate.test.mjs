import test from 'node:test'
import assert from 'node:assert/strict'
import { createGate } from './print-gate.ts'

test('one job per shop', () => {
  const gate = createGate()
  const first = gate.enter(['s1'])
  assert.equal(first.ok, true)
  assert.deepEqual(first.shops, ['s1'])
  assert.deepEqual(first.busy, [])
  assert.deepEqual(gate.enter(['s1']), { ok: false, reason: 'shops', busy: ['s1'] })
})

test('a job with one busy shop enters with the free one', () => {
  const gate = createGate()
  gate.enter(['s1'])
  const second = gate.enter(['s1', 's2'])
  assert.equal(second.ok, true)
  assert.deepEqual(second.shops, ['s2'])
  assert.deepEqual(second.busy, ['s1'])
  // and now s2 is held as well
  assert.deepEqual(gate.enter(['s2']), { ok: false, reason: 'shops', busy: ['s2'] })
})

test('at most two jobs at once', () => {
  const gate = createGate()
  assert.equal(gate.enter(['s1']).ok, true)
  assert.equal(gate.enter(['s2']).ok, true)
  assert.deepEqual(gate.enter(['s3']), { ok: false, reason: 'total', busy: [] })
  // a refused job holds nothing: s3 is free once a slot is
  const one = createGate({ total: 1 })
  const held = one.enter(['a'])
  assert.deepEqual(one.enter(['b']), { ok: false, reason: 'total', busy: [] })
  held.leave()
  assert.equal(one.enter(['b']).ok, true)
})

test('a job whose shops are all held is told so even when the process is full', () => {
  const gate = createGate()
  gate.enter(['s1'])
  gate.enter(['s2'])
  assert.deepEqual(gate.enter(['s2', 's1']), { ok: false, reason: 'shops', busy: ['s2', 's1'] })
})

test('leaving frees the shop and the slot, and leaving twice is harmless', () => {
  const gate = createGate()
  const a = gate.enter(['s1'])
  const b = gate.enter(['s2'])
  a.leave()
  a.leave()                                  // must not free a second slot or somebody else's shop
  const c = gate.enter(['s1'])
  assert.equal(c.ok, true)
  assert.deepEqual(gate.enter(['s3']), { ok: false, reason: 'total', busy: [] })
  assert.deepEqual(gate.enter(['s2']), { ok: false, reason: 'shops', busy: ['s2'] })
  b.leave()
  c.leave()
  a.leave()                                  // a stale leave after s1 was taken again by c and freed
  assert.equal(gate.enter(['s1', 's2', 's3']).ok, true)
})

test('a stale leave does not free a shop another job has taken since', () => {
  const gate = createGate()
  const a = gate.enter(['s1'])
  a.leave()
  const b = gate.enter(['s1'])
  a.leave()
  assert.equal(b.ok, true)
  assert.deepEqual(gate.enter(['s1']), { ok: false, reason: 'shops', busy: ['s1'] })
})

test('a shop named twice in one job is held once, and no shops is no job', () => {
  const gate = createGate()
  const a = gate.enter(['s1', 's1'])
  assert.deepEqual(a.shops, ['s1'])
  assert.deepEqual(gate.enter([]), { ok: false, reason: 'shops', busy: [] })
  a.leave()
  assert.equal(gate.enter(['s1']).ok, true)
})
