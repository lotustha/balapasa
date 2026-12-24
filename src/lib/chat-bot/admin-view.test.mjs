import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  senderLabel, previewPrefix, botChip, botBar, unreadBadge, conversationTitle,
  spendText, todayLine, modelOptions, bodyToRaw, rawFromSettings, savedNote, WEBSITE_VISITOR_NAME,
  sinceOnSave, waLinkLine,
} from './admin-view.ts'
import { parseBotSettings, BOT_KEYS, BOT_MODELS } from './settings.ts'
import { pricePerMillion, botOn } from './rules.ts'

const CURRENT = {
  app: true, web: false, name: 'Asha', greeting: 'Hello', facts: '',
  dailyCapUsd: 2, idleHours: 8, model: 'claude-sonnet-5-5',
  wa: true, orderUpdates: false, orderUpdatesSince: new Date('2026-12-15T00:00:00.000Z'),
  invoices: false, invoicesSince: null,
  orders: false, orderMaxTotal: 10000, orderMaxPerDay: 2,
}

test('bubble labels: bot rows are the assistant, staff and old rows are the team, customer rows none', () => {
  assert.equal(senderLabel('OUT', 'BOT'), 'Assistant')
  assert.equal(senderLabel('OUT', 'STAFF'), 'Bala Pasa team')
  assert.equal(senderLabel('OUT', null), 'Bala Pasa team')
  assert.equal(senderLabel('OUT', undefined), 'Bala Pasa team')
  assert.equal(senderLabel('IN', 'CUSTOMER'), null)
  assert.equal(senderLabel('IN', null), null)
})

test('list preview prefix', () => {
  assert.equal(previewPrefix('OUT', 'BOT'), 'Assistant: ')
  assert.equal(previewPrefix('OUT', 'STAFF'), 'You: ')
  assert.equal(previewPrefix('OUT', null), 'You: ')
  assert.equal(previewPrefix('IN', 'CUSTOMER'), '')
})

test('Bot/You chip only where the bot can answer now', () => {
  assert.equal(botChip('APP', 'BOT', true), 'Bot')
  assert.equal(botChip('WEB', 'HUMAN', true), 'You')
  assert.equal(botChip('WEB', 'BOT', true), 'Bot')
  // Switched off, no key or over the limit: nobody but staff answers, so no chip claims otherwise.
  assert.equal(botChip('APP', 'BOT', false), null)
  assert.equal(botChip('WEB', 'HUMAN', false), null)
  assert.equal(botChip('WHATSAPP', 'BOT', false), null)
  assert.equal(botChip('MESSENGER', 'HUMAN', true), null)
})

test('hand-over bar', () => {
  assert.deepEqual(botBar('APP', 'BOT', true), { text: 'The bot is answering', action: 'Take over', next: 'HUMAN' })
  assert.deepEqual(botBar('WEB', 'HUMAN', true), { text: 'You are answering', action: 'Give back to bot', next: 'BOT' })
  assert.equal(botBar('WHATSAPP', 'BOT', false), null)
  assert.equal(botBar('MESSENGER', 'HUMAN', true), null)
})

test('the bar says the bot is off, with no buttons, when it cannot answer', () => {
  const off = { text: 'The bot is off for this chat. You are answering.', action: null, next: null }
  assert.deepEqual(botBar('APP', 'BOT', false), off)
  assert.deepEqual(botBar('WEB', 'HUMAN', false), off)
})

test('whether the bot can answer a chat now: the same rule the bot runs on, plus a saved key', () => {
  const s = { ...CURRENT, app: true, web: false, dailyCapUsd: 1 }
  assert.equal(botOn('APP', s, true, 0), true)
  assert.equal(botOn('APP', s, true, 999_999), true)
  assert.equal(botOn('APP', s, true, 1_000_000), false, 'today\'s limit reached')
  assert.equal(botOn('APP', s, false, 0), false, 'no key saved')
  assert.equal(botOn('WEB', s, true, 0), false, 'website switch off')
  assert.equal(botOn('APP', { ...s, app: false }, true, 0), false, 'app switch off')
  assert.equal(botOn('WEB', { ...s, web: true }, true, 0), true)
  assert.equal(botOn('WHATSAPP', { ...s, web: true }, true, 0), false)
  assert.equal(botOn('MESSENGER', { ...s, web: true }, true, 0), false)
})

test('unread badge: hidden at 0, capped at 99+', () => {
  assert.equal(unreadBadge(0), null)
  assert.equal(unreadBadge(undefined), null)
  assert.equal(unreadBadge(-1), null)
  assert.equal(unreadBadge(Number.NaN), null)
  assert.equal(unreadBadge(1), '1')
  assert.equal(unreadBadge(99), '99')
  assert.equal(unreadBadge(100), '99+')
})

test('website guests are titled by their phone', () => {
  assert.equal(WEBSITE_VISITOR_NAME, 'Website visitor')
  assert.equal(conversationTitle({ customerName: 'Website visitor', customerPhone: '9800000071', customerId: 'web:abc' }), '9800000071')
  assert.equal(conversationTitle({ customerName: 'Website visitor', customerPhone: null, customerId: 'web:abc' }), 'Website visitor')
  assert.equal(conversationTitle({ customerName: 'Ram', customerPhone: '9800000071', customerId: 'x' }), 'Ram')
  assert.equal(conversationTitle({ customerName: null, customerPhone: null, customerId: 'x' }), 'x')
})

test('spend text', () => {
  assert.equal(spendText(0), 'US$0.00')
  assert.equal(spendText(0.0007), 'under US$0.01')
  assert.equal(spendText(0.03), 'US$0.03')
  assert.equal(spendText(1.234), 'US$1.23')
})

test('today line only from real figures', () => {
  assert.equal(todayLine({ replies: 0, costUsd: 0 }), null)
  assert.equal(todayLine(null), null)
  assert.equal(todayLine({ replies: 37, costUsd: 0.03 }), 'Today: 37 replies, US$0.03')
  assert.equal(todayLine({ replies: 1, costUsd: 0.0007 }), 'Today: 1 reply, under US$0.01')
  assert.equal(todayLine({ replies: 0, costUsd: 0.002 }), 'Today: 0 replies, under US$0.01')
})

test('model options come from the price table, cheapest first and recommended', () => {
  const opts = modelOptions(pricePerMillion)
  assert.deepEqual(opts.map((o) => o.label), ['Cheapest', 'Balanced', 'Best'])
  assert.deepEqual(opts.map((o) => o.id).sort(), [...BOT_MODELS].sort())
  assert.equal(opts[0].id, parseBotSettings({}).model)
  assert.equal(opts[0].recommended, true)
  assert.equal(opts[1].recommended, false)
  assert.equal(opts[0].blurb, 'Fast and very cheap. Good for most shops.')
  assert.equal(opts[0].price, 'US$0.10 in, US$0.50 out per million tokens')
  assert.equal(opts[2].price, 'US$4 in, US$20 out per million tokens')
  // A model missing from the table shows no price rather than an invented one.
  assert.equal(modelOptions(() => null)[0].price, '')
})

test('a saved body keeps only bot settings, merged onto what is saved', () => {
  const raw = bodyToRaw({ name: 'Maya', dailyCapUsd: 3, ANTHROPIC_API_KEY: 'sk-x', CHATBOT_APP: 'false', other: 1 }, CURRENT)
  assert.deepEqual(Object.keys(raw).sort(), [...BOT_KEYS].sort())
  assert.equal(raw.CHATBOT_NAME, 'Maya')
  assert.equal(raw.CHATBOT_DAILY_CAP_USD, '3')
  assert.equal(raw.CHATBOT_APP, 'true', 'CHATBOT_* keys in the body are not fields; the current value stays')
  assert.equal(raw.CHATBOT_MODEL, 'claude-sonnet-5-5')
  assert.equal(raw.CHATBOT_FACTS, undefined, 'shop facts come from the shop settings, never from the form')
})

test('body values of the wrong type keep the saved value', () => {
  const raw = bodyToRaw({ app: 'yes', web: 1, name: 5, dailyCapUsd: 'abc', idleHours: null, model: ['x'] }, CURRENT)
  assert.deepEqual(parseBotSettings(raw), CURRENT)
})

test('switches, numbers as text and clamping go through parseBotSettings', () => {
  const s = parseBotSettings(bodyToRaw({ app: false, web: true, dailyCapUsd: 999, idleHours: '0', model: 'gpt' }, CURRENT))
  assert.equal(s.app, false)
  assert.equal(s.web, true)
  assert.equal(s.dailyCapUsd, 50)
  assert.equal(s.idleHours, 1)
  assert.equal(s.model, 'claude-haiku-5-5')
})

test('a non-object body is refused', () => {
  assert.equal(bodyToRaw(null, CURRENT), null)
  assert.equal(bodyToRaw('x', CURRENT), null)
  assert.equal(bodyToRaw([1], CURRENT), null)
})

test('what is stored reads back as the same settings', () => {
  const raw = rawFromSettings(CURRENT)
  assert.deepEqual(Object.keys(raw).sort(), [...BOT_KEYS].sort())
  assert.equal(raw.CHATBOT_APP, 'true')
  assert.equal(raw.CHATBOT_WEB, 'false')
  assert.deepEqual(parseBotSettings(raw), CURRENT)
})

test('a __proto__ key in the body is ignored and pollutes nothing', () => {
  const body = JSON.parse('{"__proto__":{"name":"Evil","app":true},"constructor":{"x":1},"greeting":"Hi there"}')
  const raw = bodyToRaw(body, CURRENT)
  assert.equal(raw.CHATBOT_NAME, 'Asha')
  assert.equal(raw.CHATBOT_APP, 'true')
  assert.equal(raw.CHATBOT_GREETING, 'Hi there')
  assert.deepEqual(Object.keys(raw).sort(), [...BOT_KEYS].sort())
  assert.equal({}.name, undefined)
  assert.equal(Object.prototype.hasOwnProperty.call(Object.prototype, 'name'), false)
})

test('the saved note mentions a moved number only when one was typed and changed', () => {
  const saved = { ...CURRENT, dailyCapUsd: 50, idleHours: 3 }
  const moved = 'Saved. A number was outside the allowed range, so it was changed to the nearest allowed value.'
  assert.equal(savedNote({ dailyCapUsd: '75', idleHours: '3' }, saved), moved)
  assert.equal(savedNote({ dailyCapUsd: '50', idleHours: '2.6' }, saved), moved)
  assert.equal(savedNote({ dailyCapUsd: '50', idleHours: '3' }, saved), 'Saved.')
  assert.equal(savedNote({ dailyCapUsd: ' 50 ', idleHours: '3.0' }, saved), 'Saved.')
  // A blank field keeps the saved value: nothing was moved.
  assert.equal(savedNote({ dailyCapUsd: '', idleHours: '  ' }, saved), 'Saved.')
})

test('order updates: switching on with no start time starts it now', () => {
  const now = new Date('2026-12-15T10:00:00.000Z')
  assert.equal(sinceOnSave(null, false, true, now), now)
  // On with no saved time (should not happen): starts now too.
  assert.equal(sinceOnSave(null, true, true, now), now)
})

test('order updates: the start time is kept while it stays on', () => {
  const prev = new Date('2026-12-01T00:00:00.000Z')
  const now = new Date('2026-12-15T10:00:00.000Z')
  assert.equal(sinceOnSave(prev, true, true, now), prev)
})

test('order updates: the start time is reset on off to on, so orders from the off period are not messaged', () => {
  const prev = new Date('2026-12-01T00:00:00.000Z')
  const now = new Date('2026-12-15T10:00:00.000Z')
  assert.equal(sinceOnSave(prev, false, true, now), now)
})

test('order updates: the start time is kept when turned off, or while it stays off', () => {
  const prev = new Date('2026-12-01T00:00:00.000Z')
  const now = new Date('2026-12-15T10:00:00.000Z')
  assert.equal(sinceOnSave(prev, true, false, now), prev)
  assert.equal(sinceOnSave(prev, false, false, now), prev)
})

test('order updates: never switched on means no start time', () => {
  assert.equal(sinceOnSave(null, false, false, new Date()), null)
})

test('the linked number line', () => {
  assert.deepEqual(waLinkLine({ state: 'connected', me: '9779812345678' }), { ok: true, text: 'Linked number: connected (+9779812345678)' })
  assert.deepEqual(waLinkLine({ state: 'connected', me: null }), { ok: true, text: 'Linked number: connected' })
  assert.deepEqual(waLinkLine({ state: 'disconnected', me: null }), { ok: false, text: 'Linked number: not connected' })
  assert.deepEqual(waLinkLine({ state: 'unset', me: null }), { ok: false, text: 'Linked number: not set up on this server' })
  assert.deepEqual(waLinkLine(undefined), { ok: false, text: 'Linked number: not connected' })
})
