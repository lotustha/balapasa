import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planIncoming } from './incoming-plan.ts'
import { botMayAnswer } from './rules.ts'
import { parseBotSettings } from './settings.ts'

const NOW = new Date('2026-12-14T10:00:00.000Z')
const on = parseBotSettings({ CHATBOT_APP: '1', CHATBOT_DAILY_CAP_USD: '1' })
const off = parseBotSettings({})
const fresh = (over = {}) => ({ platform: 'APP', botState: 'BOT', botPendingAt: null, ...over })
const plan = (f, s = on, spent = 0, now = NOW, keySet = true) => planIncoming(f, s, spent, now, botMayAnswer, keySet)
const staff = { pendingAt: null, trigger: false, pushStaff: true, handover: null }
const run = (pendingAt) => ({ pendingAt, trigger: true, pushStaff: false, handover: null })

test('bot on and the chat is the bot\'s: wait for the bot, start a run, no staff push', () => {
  assert.deepEqual(plan(fresh()), run(NOW))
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

test('daily limit reached with the switch on: the handover line now, once, and no run', () => {
  const cap = { pendingAt: null, trigger: false, pushStaff: false, handover: 'cap' }
  assert.deepEqual(plan(fresh(), on, 1_000_000), cap)
  assert.deepEqual(plan(fresh(), on, 2_000_000), cap)
  assert.deepEqual(plan(fresh({ platform: 'WEB' }), parseBotSettings({ CHATBOT_WEB: '1' }), 1_000_000), cap)
  // A limit of 0 is always reached.
  assert.deepEqual(plan(fresh(), parseBotSettings({ CHATBOT_APP: '1', CHATBOT_DAILY_CAP_USD: '0' }), 0), cap)
  assert.deepEqual(plan(fresh(), on, 999_999), run(NOW))
})

test('no key saved with the switch on: the handover line now, once, and no run', () => {
  const nokey = { pendingAt: null, trigger: false, pushStaff: false, handover: 'nokey' }
  assert.deepEqual(plan(fresh(), on, 0, NOW, false), nokey)
  assert.deepEqual(plan(fresh({ platform: 'WEB' }), parseBotSettings({ CHATBOT_WEB: '1' }), 0, NOW, false), nokey)
  // Both at once: the limit is named.
  assert.deepEqual(plan(fresh(), on, 1_000_000, NOW, false).handover, 'cap')
})

test('switch off: as before the bot, whatever the limit or key', () => {
  assert.deepEqual(plan(fresh(), off, 5_000_000, NOW, false), staff)
  assert.deepEqual(plan(fresh({ platform: 'WEB' }), on, 5_000_000, NOW, false), staff)
  assert.deepEqual(plan(fresh({ platform: 'WHATSAPP' }), on, 5_000_000, NOW, false), staff)
})

test('already a person\'s chat: no second handover line, staff are told', () => {
  assert.deepEqual(plan(fresh({ botState: 'HUMAN' }), on, 5_000_000), staff)
  assert.deepEqual(plan(fresh({ botState: 'HUMAN' }), on, 0, NOW, false), staff)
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
