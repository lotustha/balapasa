import { test } from 'node:test'
import assert from 'node:assert/strict'
import { orderUpdateAction, sendFailureAction, waNumber, lastDigits, orderCode, ORDER_UPDATE_BATCH } from './wa-rules.ts'

const SITE = 'https://balapasa.com.np'
const since = new Date('2026-12-15T00:00:00Z')
const base = {
  id: 'cmabcdefgh123', orderCode: 'DZ-7', status: 'CONFIRMED', total: 1200, trackingUrl: null, waToldStatus: null,
  createdAt: new Date('2026-12-16T00:00:00Z'), shopId: null, paymentMethod: 'COD', paymentStatus: 'UNPAID',
}
const ok = { optedOut: false, jid: '9779812345678@s.whatsapp.net' }
const act = (o, ctx = ok, s = since) => orderUpdateAction({ ...base, ...o }, s, ctx, SITE)

test('batch size', () => {
  assert.equal(ORDER_UPDATE_BATCH, 20)
})

test('orderUpdateAction: send with the status text', () => {
  const a = act({})
  assert.equal(a.do, 'send')
  assert.equal(a.text, "Bala Pasa: your order DZ-7 is confirmed. We're getting it ready.\nReply STOP to stop these messages.")
  const s = act({ status: 'SHIPPED', waToldStatus: 'PENDING', trackingUrl: 'https://t.example/9' })
  assert.equal(s.do, 'send')
  assert.ok(s.text.includes('Track it: https://t.example/9'))
})

test('orderUpdateAction: order code falls back to the id', () => {
  const a = act({ orderCode: null })
  assert.ok(a.text.includes('your order CMABCDEF is confirmed'))
})

test('orderUpdateAction: skip as orderUpdateDue skips', () => {
  assert.deepEqual(act({ createdAt: new Date('2026-12-14T00:00:00Z') }), { do: 'skip' })
  assert.deepEqual(act({}, ok, null), { do: 'skip' })
  assert.deepEqual(act({ shopId: 's1' }), { do: 'skip' })
  assert.deepEqual(act({ waToldStatus: 'CONFIRMED' }), { do: 'skip' })
  assert.deepEqual(act({ status: 'PENDING', paymentMethod: 'ESEWA' }), { do: 'skip' })
})

test('orderUpdateAction: record without sending', () => {
  // Put back to PENDING after being told something: no second "received".
  assert.deepEqual(act({ status: 'PENDING', waToldStatus: 'CONFIRMED' }), { do: 'record', why: 'repeat' })
  // Opted out: told, nothing sent.
  assert.deepEqual(act({}, { optedOut: true, jid: ok.jid }), { do: 'record', why: 'opted-out' })
  // No valid number.
  assert.deepEqual(act({}, { optedOut: false, jid: null }), { do: 'record', why: 'no-number' })
  // A status with no text.
  assert.deepEqual(act({ status: 'ODD' }), { do: 'record', why: 'no-text' })
})

test('sendFailureAction', () => {
  assert.equal(sendFailureAction(429), 'stop')
  assert.equal(sendFailureAction(503), 'stop')
  assert.equal(sendFailureAction(502), 'stop')
  assert.equal(sendFailureAction(400), 'record')
  assert.equal(sendFailureAction(500), 'wait')
})

test('waNumber: 977 and the 10 digits, else null', () => {
  assert.equal(waNumber('9812345678'), '9779812345678')
  assert.equal(waNumber(null), null)
})

test('lastDigits shows only the last 3', () => {
  assert.equal(lastDigits('9779812345678'), '...678')
  assert.equal(lastDigits('+977 981-234-5678'), '...678')
  assert.equal(lastDigits(''), '...')
})

test('orderCode', () => {
  assert.equal(orderCode({ id: 'cmabcdefgh', orderCode: 'DZ-1' }), 'DZ-1')
  assert.equal(orderCode({ id: 'cmabcdefgh', orderCode: null }), 'CMABCDEF')
})
