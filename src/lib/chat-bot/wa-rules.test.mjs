import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isStop, isStart, waReplyText, rupees, customerKey, orderUpdateText, orderUpdateDue, STOP_REPLY, START_REPLY, START_REPLY_STAFF, chatInBody, waIncomingAction, lidRename } from './wa-rules.ts'

const SITE = 'https://balapasa.com.np'

test('stop and start', () => {
  assert.equal(isStop(' STOP '), true)
  assert.equal(isStop('Unsubscribe'), true)
  assert.equal(isStop('please stop sending'), false)
  assert.equal(isStart('Start'), true)
  assert.equal(isStart('start now'), false)
  assert.equal(STOP_REPLY, "You won't get automatic messages from Bala Pasa here any more. Send START to turn them back on.")
  assert.equal(START_REPLY, 'Messages from Bala Pasa are on again. How can we help?')
  assert.equal(START_REPLY_STAFF, 'Messages from Bala Pasa are on again. Reply here and our team will help.')
})

test('waReplyText adds cards and quick replies', () => {
  const meta = {
    products: [
      { slug: 'red-mug', name: 'Red Mug', price: 450, image: null, url: '/p/red-mug' },
      { slug: 'blue-mug', name: 'Blue Mug', price: 12000, image: null, url: '/p/blue-mug' },
    ],
    quickReplies: ['Track my order', 'Talk to a person'],
  }
  const out = waReplyText('Here you go', meta, SITE)
  assert.ok(out.startsWith('Here you go'))
  assert.ok(out.includes('• Red Mug - Rs 450\nhttps://balapasa.com.np/products/red-mug'))
  assert.ok(out.includes('• Blue Mug - Rs 12,000\nhttps://balapasa.com.np/products/blue-mug'))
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

test('waReplyText cuts hard when the last line end is far back', () => {
  const out = waReplyText('Hi\n' + 'x'.repeat(3600), null, SITE)
  assert.ok(out.length <= 3500)
  assert.ok(out.length >= 3490, String(out.length))
  assert.ok(out.startsWith('Hi\nxxx'))
})

test('customerKey', () => {
  assert.equal(customerKey('9779812345678', 'x@s.whatsapp.net'), '9779812345678')
  assert.equal(customerKey(null, '123456789012345@lid'), 'lid:123456789012345')
})

test('rupees: whole rupees, half up, thousands grouped', () => {
  assert.equal(rupees(0), 'Rs 0')
  assert.equal(rupees(450), 'Rs 450')
  assert.equal(rupees(1250), 'Rs 1,250')
  assert.equal(rupees(1249.5), 'Rs 1,250')
  assert.equal(rupees(1249.49), 'Rs 1,249')
  assert.equal(rupees(12000), 'Rs 12,000')
  assert.equal(rupees(123456), 'Rs 123,456')
  assert.equal(rupees(1234567.5), 'Rs 1,234,568')
})

test('orderUpdateText', () => {
  const o = { code: 'DZ-1', status: 'PENDING', trackingUrl: null, total: 1249.5 }
  const F = '\nReply STOP to stop these messages.'
  const t = (status, extra = {}) => orderUpdateText({ ...o, status, ...extra }, SITE)
  assert.equal(t('PENDING'), "Bala Pasa: we received your order DZ-1 (Rs 1,250). We'll message you when it is confirmed." + F)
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

const GOOD = { id: '3EB0ABC123', jid: '9779812345678@s.whatsapp.net', phone: '9779812345678', name: 'Sita', text: ' hello ', kind: 'text' }

test('chatInBody accepts a forwarded message and trims it', () => {
  assert.deepEqual(chatInBody(GOOD), { id: '3EB0ABC123', jid: '9779812345678@s.whatsapp.net', phone: '9779812345678', name: 'Sita', text: 'hello' })
  assert.deepEqual(chatInBody({ ...GOOD, jid: '123456789@lid', phone: null, name: null }),
    { id: '3EB0ABC123', jid: '123456789@lid', phone: null, name: null, text: 'hello' })
  assert.equal(chatInBody({ ...GOOD, phone: undefined, name: undefined }).phone, null)
  assert.equal(chatInBody({ ...GOOD, name: '   ' }).name, null)
})

test('chatInBody id is 1-128 characters', () => {
  assert.equal(chatInBody({ ...GOOD, id: '' }), null)
  assert.equal(chatInBody({ ...GOOD, id: null }), null)
  assert.equal(chatInBody({ ...GOOD, id: 42 }), null)
  assert.equal(chatInBody({ ...GOOD, id: 'x'.repeat(128) }).id, 'x'.repeat(128))
  assert.equal(chatInBody({ ...GOOD, id: 'x'.repeat(129) }), null)
})

test('chatInBody jid ends in @s.whatsapp.net or @lid', () => {
  assert.equal(chatInBody({ ...GOOD, jid: '1203630@g.us' }), null)
  assert.equal(chatInBody({ ...GOOD, jid: 'status@broadcast' }), null)
  assert.equal(chatInBody({ ...GOOD, jid: '@lid' }), null)
  assert.equal(chatInBody({ ...GOOD, jid: '' }), null)
  assert.equal(chatInBody({ ...GOOD, jid: 'x'.repeat(200) + '@lid' }), null)
})

test('chatInBody text is 1-4000 characters after trim (a longer one is cut, not refused)', () => {
  assert.equal(chatInBody({ ...GOOD, text: '   ' }), null)
  assert.equal(chatInBody({ ...GOOD, text: 7 }), null)
  assert.equal(chatInBody({ ...GOOD, text: ' ' + 'a'.repeat(4000) + ' ' }).text.length, 4000)
  assert.equal(chatInBody({ ...GOOD, text: 'a'.repeat(4001) }).text, 'a'.repeat(4000))
  assert.equal(chatInBody({ ...GOOD, text: 'b'.repeat(9000) }).text.length, 4000)
})

test('chatInBody name is at most 60 characters (a longer one is cut, not refused)', () => {
  assert.equal(chatInBody({ ...GOOD, name: 'n'.repeat(80) }).name, 'n'.repeat(60))
  assert.equal(chatInBody({ ...GOOD, name: 5 }), null)
})

test('chatInBody phone is 8-15 digits, otherwise null (the message is kept)', () => {
  assert.equal(chatInBody({ ...GOOD, phone: '12345678' }).phone, '12345678')
  assert.equal(chatInBody({ ...GOOD, phone: '1'.repeat(15) }).phone, '1'.repeat(15))
  assert.equal(chatInBody({ ...GOOD, phone: '1234567' }).phone, null)
  assert.equal(chatInBody({ ...GOOD, phone: '1'.repeat(16) }).phone, null)
  assert.equal(chatInBody({ ...GOOD, phone: '+9779812345678' }).phone, null)
  assert.equal(chatInBody({ ...GOOD, phone: 9779812345678 }).phone, null)
  assert.equal(chatInBody({ ...GOOD, phone: '1234567' }).text, 'hello')
})

test('chatInBody refuses what is not an object', () => {
  assert.equal(chatInBody(null), null)
  assert.equal(chatInBody('hi'), null)
  assert.equal(chatInBody([]), null)
})

test('waIncomingAction: stop, start, and a chat that has opted out', () => {
  assert.deepEqual(waIncomingAction('STOP', false, true), { noBot: true, optOut: 'set', reply: STOP_REPLY })
  assert.deepEqual(waIncomingAction(' Start ', true, true), { noBot: true, optOut: 'clear', reply: START_REPLY })
  // Already in that state: the message is kept, and no second confirmation line.
  assert.deepEqual(waIncomingAction('stop', true, true), { noBot: true, optOut: null, reply: null })
  assert.deepEqual(waIncomingAction('start', false, true), { noBot: true, optOut: null, reply: null })
  assert.deepEqual(waIncomingAction('where is my order', true, true), { noBot: true, optOut: null, reply: null })
  assert.deepEqual(waIncomingAction('where is my order', false, true), { noBot: false, optOut: null, reply: null })
})

test('waIncomingAction: with the bot off (order updates only) START promises the team, not the assistant', () => {
  assert.deepEqual(waIncomingAction('start', true, false), { noBot: true, optOut: 'clear', reply: START_REPLY_STAFF })
  assert.deepEqual(waIncomingAction('STOP', false, false), { noBot: true, optOut: 'set', reply: STOP_REPLY })
  assert.deepEqual(waIncomingAction('start', false, false), { noBot: true, optOut: null, reply: null })
})

test('lidRename: a privacy-id thread moves to the phone once the phone is known', () => {
  assert.deepEqual(lidRename('9779812345678', '123456789@lid'), { from: 'lid:123456789', to: '9779812345678' })
  assert.equal(lidRename(null, '123456789@lid'), null)
  assert.equal(lidRename('9779812345678', '9779812345678@s.whatsapp.net'), null)
})
