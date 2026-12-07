import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pollOrder, pickPollBatch } from './poll-rotation.ts'

const t = (min) => new Date(Date.UTC(2026, 11, 1, 0, min))

test('never asked first, then oldest asked, then oldest updated', () => {
  const rows = [
    { id: 'a', carrierPolledAt: t(30), updatedAt: t(1) },
    { id: 'b', carrierPolledAt: null,  updatedAt: t(5) },
    { id: 'c', carrierPolledAt: t(10), updatedAt: t(9) },
    { id: 'd', carrierPolledAt: null,  updatedAt: t(2) },
    { id: 'e', carrierPolledAt: t(10), updatedAt: t(3) },
  ]
  assert.deepEqual(pollOrder(rows).map(r => r.id), ['d', 'b', 'e', 'c', 'a'])
})

test('keeps input order on a full tie and does not mutate the input', () => {
  const rows = [
    { id: 'x', carrierPolledAt: null, updatedAt: t(1) },
    { id: 'y', carrierPolledAt: null, updatedAt: t(1) },
  ]
  const copy = rows.slice()
  assert.deepEqual(pollOrder(rows).map(r => r.id), ['x', 'y'])
  assert.deepEqual(rows, copy)
})

test('pickPollBatch caps the batch', () => {
  const rows = Array.from({ length: 5 }, (_, i) => ({ id: String(i), carrierPolledAt: null, updatedAt: t(i) }))
  assert.equal(pickPollBatch(rows, 3).length, 3)
  assert.equal(pickPollBatch(rows, 0).length, 0)
  assert.equal(pickPollBatch(rows, -1).length, 0)
})

// The review case: 60 parcels stuck on a status the cron skips (no log row, updatedAt never
// moves), all older than 10 healthy orders. With the old updatedAt-only order and a cap of 50,
// the healthy orders were never asked. With carrierPolledAt recorded per ask, every order is
// asked within two runs and no order waits more than ceil(70 / 50) runs.
test('more than 50 stuck orders do not starve the orders behind them', () => {
  const CAP = 50
  const stuck = Array.from({ length: 60 }, (_, i) => ({ id: `stuck-${i}`, carrierPolledAt: null, updatedAt: t(i) }))
  const healthy = Array.from({ length: 10 }, (_, i) => ({ id: `ok-${i}`, carrierPolledAt: null, updatedAt: t(100 + i) }))
  const rows = [...healthy, ...stuck]

  // old behaviour, for contrast: updatedAt order, first 50, nothing recorded
  const oldPick = rows.slice().sort((a, b) => a.updatedAt - b.updatedAt).slice(0, CAP).map(r => r.id)
  assert.ok(healthy.every(h => !oldPick.includes(h.id)), 'old order never reaches the healthy orders')

  const asked = new Map(rows.map(r => [r.id, []]))
  for (let run = 0; run < 6; run++) {
    const now = t(1000 + run * 60)
    for (const r of pickPollBatch(rows, CAP)) {
      asked.get(r.id).push(run)
      r.carrierPolledAt = now // what the cron writes before asking; updatedAt stays put
    }
  }
  for (const [id, runs] of asked) {
    assert.ok(runs.length >= 2, `${id} asked ${runs.length} times in 6 runs`)
    assert.ok(runs[0] <= 1, `${id} first asked on run ${runs[0]}`)
    for (let i = 1; i < runs.length; i++) assert.ok(runs[i] - runs[i - 1] <= 2, `${id} waited ${runs[i] - runs[i - 1]} runs`)
  }
  assert.ok(healthy.every(h => asked.get(h.id)[0] === 1), 'healthy orders are asked on the second run')
})
