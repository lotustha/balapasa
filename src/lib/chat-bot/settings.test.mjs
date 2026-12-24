import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBotSettings, BOT_KEYS } from './settings.ts'

test('defaults when nothing is set', () => {
  assert.deepEqual(parseBotSettings({}), {
    app: false, web: false, name: 'Bala Pasa Assistant',
    greeting: 'Hi! Ask me about products, delivery or your order.',
    facts: '', dailyCapUsd: 1, idleHours: 6, model: 'claude-haiku-5-5',
    wa: false, orderUpdates: false, orderUpdatesSince: null, invoices: false, invoicesSince: null,
    orders: false, orderMaxTotal: 10000, orderMaxPerDay: 2,
  })
})

test('keys list', () => {
  assert.deepEqual([...BOT_KEYS].sort(), ['CHATBOT_APP', 'CHATBOT_DAILY_CAP_USD', 'CHATBOT_GREETING', 'CHATBOT_IDLE_HOURS', 'CHATBOT_MODEL', 'CHATBOT_NAME', 'CHATBOT_ORDERS', 'CHATBOT_WA', 'CHATBOT_WEB', 'CHAT_ORDER_MAX_PER_DAY', 'CHAT_ORDER_MAX_TOTAL', 'WA_INVOICES', 'WA_INVOICES_SINCE', 'WA_ORDER_UPDATES', 'WA_ORDER_UPDATES_SINCE'])
})

test('on/off values', () => {
  assert.equal(parseBotSettings({ CHATBOT_APP: '1' }).app, true)
  assert.equal(parseBotSettings({ CHATBOT_APP: 'true' }).app, true)
  assert.equal(parseBotSettings({ CHATBOT_APP: '0' }).app, false)
  assert.equal(parseBotSettings({ CHATBOT_APP: '' }).app, false)
  assert.equal(parseBotSettings({ CHATBOT_WEB: null }).web, false)
  assert.equal(parseBotSettings({ CHATBOT_WEB: 'true' }).web, true)
})

test('cap clamps 0..50', () => {
  assert.equal(parseBotSettings({ CHATBOT_DAILY_CAP_USD: '-5' }).dailyCapUsd, 0)
  assert.equal(parseBotSettings({ CHATBOT_DAILY_CAP_USD: '0' }).dailyCapUsd, 0)
  assert.equal(parseBotSettings({ CHATBOT_DAILY_CAP_USD: '2.5' }).dailyCapUsd, 2.5)
  assert.equal(parseBotSettings({ CHATBOT_DAILY_CAP_USD: '999' }).dailyCapUsd, 50)
  assert.equal(parseBotSettings({ CHATBOT_DAILY_CAP_USD: 'abc' }).dailyCapUsd, 1)
})

test('idle hours clamp 1..72', () => {
  assert.equal(parseBotSettings({ CHATBOT_IDLE_HOURS: '0' }).idleHours, 1)
  assert.equal(parseBotSettings({ CHATBOT_IDLE_HOURS: '12' }).idleHours, 12)
  assert.equal(parseBotSettings({ CHATBOT_IDLE_HOURS: '500' }).idleHours, 72)
})

test('hours are whole numbers; the spending limit keeps its cents', () => {
  assert.equal(parseBotSettings({ CHATBOT_IDLE_HOURS: '2.5' }).idleHours, 3)
  assert.equal(parseBotSettings({ CHATBOT_IDLE_HOURS: '2.4' }).idleHours, 2)
  assert.equal(parseBotSettings({ CHATBOT_IDLE_HOURS: '0.4' }).idleHours, 1)
  assert.equal(parseBotSettings({ CHATBOT_IDLE_HOURS: '71.6' }).idleHours, 72)
  assert.equal(parseBotSettings({ CHATBOT_DAILY_CAP_USD: '2.5' }).dailyCapUsd, 2.5)
  assert.equal(parseBotSettings({ CHATBOT_IDLE_HOURS: 'x' }).idleHours, 6)
})

test('text fields are cut', () => {
  assert.equal(parseBotSettings({ CHATBOT_FACTS: 'a'.repeat(5000) }).facts.length, 4000)
  assert.equal(parseBotSettings({ CHATBOT_NAME: 'n'.repeat(100) }).name.length, 40)
  assert.equal(parseBotSettings({ CHATBOT_GREETING: 'g'.repeat(300) }).greeting.length, 200)
  assert.equal(parseBotSettings({ CHATBOT_NAME: '' }).name, 'Bala Pasa Assistant')
})

test('model must be one of the three', () => {
  assert.equal(parseBotSettings({ CHATBOT_MODEL: 'claude-sonnet-5-5' }).model, 'claude-sonnet-5-5')
  assert.equal(parseBotSettings({ CHATBOT_MODEL: 'claude-haiku-5-5' }).model, 'claude-haiku-5-5')
  assert.equal(parseBotSettings({ CHATBOT_MODEL: 'gpt-4' }).model, 'claude-haiku-5-5')
})

test('WhatsApp switches and the order-update start time', () => {
  const d = parseBotSettings({ CHATBOT_WA: '1', WA_ORDER_UPDATES: 'true', WA_ORDER_UPDATES_SINCE: '2026-12-15T00:00:00Z' })
  assert.equal(d.wa, true)
  assert.equal(d.orderUpdates, true)
  assert.equal(d.orderUpdatesSince.toISOString(), '2026-12-15T00:00:00.000Z')
  assert.equal(parseBotSettings({ WA_ORDER_UPDATES_SINCE: 'nonsense' }).orderUpdatesSince, null)
  const off = parseBotSettings({})
  assert.equal(off.wa, false)
  assert.equal(off.orderUpdates, false)
  assert.equal(off.orderUpdatesSince, null)
})

test('chat ordering is off by default, with limits kept in range', () => {
  const d = parseBotSettings({})
  assert.equal(d.orders, false)
  assert.equal(d.orderMaxTotal, 10000)
  assert.equal(d.orderMaxPerDay, 2)
  const s = parseBotSettings({ CHATBOT_ORDERS: 'true', CHAT_ORDER_MAX_TOTAL: '5', CHAT_ORDER_MAX_PER_DAY: '99' })
  assert.equal(s.orders, true)
  assert.equal(s.orderMaxTotal, 100)
  assert.equal(s.orderMaxPerDay, 10)
  assert.equal(parseBotSettings({ CHAT_ORDER_MAX_TOTAL: '2500.6', CHAT_ORDER_MAX_PER_DAY: 'x' }).orderMaxTotal, 2501)
  assert.equal(parseBotSettings({ CHAT_ORDER_MAX_PER_DAY: 'x' }).orderMaxPerDay, 2)
})
