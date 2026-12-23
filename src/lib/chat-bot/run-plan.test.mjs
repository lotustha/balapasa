import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planAfterRun } from './run-plan.ts'

const T0 = new Date('2026-12-14T10:00:00Z')
const T1 = new Date('2026-12-14T10:00:01Z')
const before = { botPendingAt: T0 }
const same = { botState: 'BOT', botPendingAt: new Date(T0.getTime()) }
const meta = { quickReplies: ['Yes'] }
const result = (over = {}) => ({ text: 'We have it for Rs 500.', meta, handOver: null, usage: [], ...over })

test('a normal result is sent', () => {
  assert.deepEqual(planAfterRun(before, same, result()), { do: 'send', text: 'We have it for Rs 500.', meta })
  assert.deepEqual(planAfterRun(before, same, result({ meta: null })), { do: 'send', text: 'We have it for Rs 500.', meta: null })
})

test('second message during a run', () => {
  const later = { botState: 'BOT', botPendingAt: T1 }
  assert.deepEqual(planAfterRun(before, later, result()), { do: 'drop' })
  for (const ended of ['failed', 'cap', 'nokey', 'asked', result({ handOver: 'complaint' })]) {
    assert.deepEqual(planAfterRun(before, later, ended), { do: 'drop' })
  }
})

test('staff took over mid-run', () => {
  const human = { botState: 'HUMAN', botPendingAt: null }
  for (const ended of [result(), result({ handOver: 'x' }), result({ text: '' }), 'failed', 'cap', 'nokey', 'asked']) {
    assert.deepEqual(planAfterRun(before, human, ended), { do: 'drop' })
    assert.deepEqual(planAfterRun(before, { botState: 'HUMAN', botPendingAt: T0 }, ended), { do: 'drop' })
  }
})

test('a handover from the model or the customer asking is said and handed over', () => {
  assert.deepEqual(planAfterRun(before, same, result({ text: '', handOver: 'refund request' })), { do: 'handover', say: true })
  assert.deepEqual(planAfterRun(before, same, 'asked'), { do: 'handover', say: true })
})

test('failure hands over once', () => {
  for (const ended of ['failed', 'cap', 'nokey']) {
    assert.deepEqual(planAfterRun(before, same, ended), { do: 'handover', say: true })
    assert.deepEqual(planAfterRun(before, { botState: 'HUMAN', botPendingAt: null }, ended), { do: 'drop' })
  }
})

test('an empty reply without a handover is handed over', () => {
  assert.deepEqual(planAfterRun(before, same, result({ text: '' })), { do: 'handover', say: true })
  assert.deepEqual(planAfterRun(before, same, result({ text: '   \n' })), { do: 'handover', say: true })
})

// Pure-function case only: the runner's guarded commit (botPendingAt must still equal `before`)
// rejects this send, so in practice it ends as a drop.
test('pending cleared by someone else (not later) still sends', () => {
  assert.deepEqual(planAfterRun(before, { botState: 'BOT', botPendingAt: null }, result()), { do: 'send', text: 'We have it for Rs 500.', meta })
})

test('the words before a hand-over travel with it, but not past staff or a newer message', () => {
  const ended = result({ text: ' Sorry. Please send photos. ', meta: null, handOver: 'damaged item' })
  assert.deepEqual(planAfterRun(before, same, ended), { do: 'handover', say: true, first: 'Sorry. Please send photos.' })
  assert.deepEqual(planAfterRun(before, { botState: 'HUMAN', botPendingAt: null }, ended), { do: 'drop' })
  assert.deepEqual(planAfterRun(before, { botState: 'BOT', botPendingAt: T1 }, ended), { do: 'drop' })
})
