import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planIncoming } from './incoming-plan.ts'
import { botMayAnswer } from './rules.ts'
import { parseBotSettings } from './settings.ts'

const NOW = new Date('2026-12-14T10:00:00.000Z')
const on = parseBotSettings({ CHATBOT_APP: '1', CHATBOT_DAILY_CAP_USD: '1' })
const off = parseBotSettings({})
const fresh = (over = {}) => ({ platform: 'APP', botState: 'BOT', botPendingAt: null, ...over })
const plan = (f, s = on, spent = 0, now = NOW) => planIncoming(f, s, spent, now, botMayAnswer)
const staff = { pendingAt: null, trigger: false, pushStaff: true }

test('bot on and the chat is the bot\'s: wait for the bot, start a run, no staff push', () => {
  assert.deepEqual(plan(fresh()), { pendingAt: NOW, trigger: true, pushStaff: false })
})

test('bot off: staff are told, nothing waits for the bot', () => {
  assert.deepEqual(plan(fresh(), off), staff)
  assert.deepEqual(plan(fresh({ platform: 'WEB' })), staff)
  assert.deepEqual(plan(fresh({ platform: 'WHATSAPP' })), staff)
})

test('a person has the chat: staff are told even with the bot on', () => {
  assert.deepEqual(plan(fresh({ botState: 'HUMAN' })), staff)
  // The fresh state decides, whatever an older pending value says.
  assert.deepEqual(plan(fresh({ botState: 'HUMAN', botPendingAt: new Date(NOW.getTime() - 5000) })), staff)
})

test('daily cap reached: staff are told', () => {
  assert.deepEqual(plan(fresh(), on, 1_000_000), staff)
  assert.deepEqual(plan(fresh(), on, 2_000_000), staff)
  assert.deepEqual(plan(fresh(), on, 999_999), { pendingAt: NOW, trigger: true, pushStaff: false })
})

test('an earlier pending value in the past: the new one is now', () => {
  const r = plan(fresh({ botPendingAt: new Date(NOW.getTime() - 60_000) }))
  assert.equal(r.pendingAt.getTime(), NOW.getTime())
  assert.equal(r.trigger, true)
})

test('an earlier pending value at the same millisecond or later: one millisecond after it', () => {
  const same = plan(fresh({ botPendingAt: new Date(NOW.getTime()) }))
  assert.equal(same.pendingAt.getTime(), NOW.getTime() + 1)
  const ahead = plan(fresh({ botPendingAt: new Date(NOW.getTime() + 250) }))
  assert.equal(ahead.pendingAt.getTime(), NOW.getTime() + 251)
  assert.equal(ahead.trigger, true)
  assert.equal(ahead.pushStaff, false)
})

test('the new pending value is always strictly later than the old one', () => {
  for (const d of [-1, 0, 1, 2, 1000]) {
    const prev = new Date(NOW.getTime() + d)
    assert.ok(plan(fresh({ botPendingAt: prev })).pendingAt.getTime() > prev.getTime())
  }
})
