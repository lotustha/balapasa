import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isStop, isStart, waReplyText, customerKey, orderUpdateText, orderUpdateDue, STOP_REPLY, START_REPLY } from './wa-rules.ts'

const SITE = 'https://balapasa.com.np'

test('stop and start', () => {
  assert.equal(isStop(' STOP '), true)
  assert.equal(isStop('Unsubscribe'), true)
  assert.equal(isStop('please stop sending'), false)
  assert.equal(isStart('Start'), true)
  assert.equal(isStart('start now'), false)
  assert.equal(STOP_REPLY, "You won't get automatic messages from Bala Pasa here any more. Send START to turn them back on.")
  assert.equal(START_REPLY, 'Messages from Bala Pasa are on again. How can we help?')
})

test('waReplyText adds cards and quick replies', () => {
  const meta = {
    products: [
      { slug: 'red-mug', name: 'Red Mug', price: 450, image: null, url: '/p/red-mug' },
      { slug: 'blue-mug', name: 'Blue Mug', price: 500, image: null, url: '/p/blue-mug' },
    ],
    quickReplies: ['Track my order', 'Talk to a person'],
  }
  const out = waReplyText('Here you go', meta, SITE)
  assert.ok(out.startsWith('Here you go'))
  assert.ok(out.includes('• Red Mug - Rs 450\nhttps://balapasa.com.np/products/red-mug'))
  assert.ok(out.includes('• Blue Mug - Rs 500\nhttps://balapasa.com.np/products/blue-mug'))
  assert.ok(out.endsWith('Reply with: Track my order / Talk to a person'))
  assert.equal(waReplyText('Hi', null, SITE), 'Hi')
})

test('waReplyText cuts long text at a line end', () => {
  const text = Array.from({ length: 100 }, (_, i) => `line ${i} ${'x'.repeat(50)}`).join('\n')
  assert.ok(text.length > 5000)
  const out = waReplyText(text, null, SITE)
  assert.ok(out.length <= 3500)
  assert.ok(text.split('\n').includes(out.split('\n').at(-1)))
})

test('customerKey', () => {
  assert.equal(customerKey('9779812345678', 'x@s.whatsapp.net'), '9779812345678')
  assert.equal(customerKey(null, '123456789012345@lid'), 'lid:123456789012345')
})

test('orderUpdateText', () => {
  const o = { code: 'DZ-1', status: 'PENDING', trackingUrl: null, total: 1200 }
  const F = '\nReply STOP to stop these messages.'
  const t = (status, extra = {}) => orderUpdateText({ ...o, status, ...extra }, SITE)
  assert.equal(t('PENDING'), "Bala Pasa: we received your order DZ-1 (Rs 1200). We'll message you when it is confirmed." + F)
  assert.equal(t('CONFIRMED'), "Bala Pasa: your order DZ-1 is confirmed. We're getting it ready." + F)
  assert.equal(t('PROCESSING'), 'Bala Pasa: your order DZ-1 is being packed.' + F)
  assert.equal(t('SHIPPED'), 'Bala Pasa: your order DZ-1 is on its way.' + F)
  assert.equal(t('SHIPPED', { trackingUrl: 'https://t.example/1' }), 'Bala Pasa: your order DZ-1 is on its way. Track it: https://t.example/1' + F)
  assert.equal(t('DELIVERED'), 'Bala Pasa: your order DZ-1 was delivered. Thank you for shopping with us.' + F)
  assert.equal(t('CANCELLED'), 'Bala Pasa: your order DZ-1 was cancelled. Reply here if you have a question.' + F)
  assert.equal(t('ODD'), null)
})

test('orderUpdateDue', () => {
  const since = new Date('2026-12-15T00:00:00Z')
  const base = { status: 'CONFIRMED', waToldStatus: null, createdAt: new Date('2026-12-16T00:00:00Z'), shopId: null, paymentMethod: 'COD', paymentStatus: 'UNPAID' }
  const d = (o, s = since) => orderUpdateDue({ ...base, ...o }, s)
  assert.equal(d({ shopId: 's1' }), 'skip')
  assert.equal(d({}, null), 'skip')
  assert.equal(d({ createdAt: new Date('2026-12-14T00:00:00Z') }), 'skip')
  assert.equal(d({ waToldStatus: 'CONFIRMED' }), 'skip')
  assert.equal(d({ status: 'PENDING', waToldStatus: 'CONFIRMED' }), 'record')
  assert.equal(d({ status: 'PENDING', paymentMethod: 'ESEWA', paymentStatus: 'UNPAID' }), 'skip')
  assert.equal(d({ status: 'PENDING', paymentMethod: 'COD', paymentStatus: 'UNPAID' }), 'send')
  assert.equal(d({ status: 'CONFIRMED', waToldStatus: 'PENDING' }), 'send')
  assert.equal(d({ status: 'SHIPPED', waToldStatus: null }), 'send')
})
