import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  senderLabel, previewPrefix, botChip, botBar, unreadBadge, conversationTitle,
  spendText, todayLine, modelOptions, bodyToRaw, rawFromSettings,
} from './admin-view.ts'
import { parseBotSettings, BOT_KEYS, BOT_MODELS } from './settings.ts'
import { pricePerMillion } from './rules.ts'

const CURRENT = {
  app: true, web: false, name: 'Asha', greeting: 'Hello', facts: 'Open 10-6',
  dailyCapUsd: 2, idleHours: 8, model: 'claude-sonnet-5-5',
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

test('Bot/You chip only where the bot can answer (app and website)', () => {
  assert.equal(botChip('APP', 'BOT'), 'Bot')
  assert.equal(botChip('WEB', 'HUMAN'), 'You')
  assert.equal(botChip('WEB', 'BOT'), 'Bot')
  assert.equal(botChip('WHATSAPP', 'BOT'), null)
  assert.equal(botChip('MESSENGER', 'HUMAN'), null)
})

test('hand-over bar', () => {
  assert.deepEqual(botBar('APP', 'BOT'), { text: 'The bot is answering', action: 'Take over', next: 'HUMAN' })
  assert.deepEqual(botBar('WEB', 'HUMAN'), { text: 'You are answering', action: 'Give back to bot', next: 'BOT' })
  assert.equal(botBar('WHATSAPP', 'BOT'), null)
  assert.equal(botBar('MESSENGER', 'HUMAN'), null)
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
  assert.equal(raw.CHATBOT_FACTS, 'Open 10-6')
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
