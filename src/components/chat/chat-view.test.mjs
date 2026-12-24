import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  showChat, floatBottom, allowedHref, cardImage, nepalTime, nepalDay, dayLabel, withDayChips,
  nextPollDelay, mergeMessages, settleSent, pollCursor, newestQuickReplies, hasUnreadReply,
  arrivedAlready, dropArrived, withPending, settleArrived, timeoutSignal, whatsAppButtonShown,
} from './chat-view.ts'

const on = { CHATBOT_WEB: true, mode: { kind: 'open' } }

test('the bubble shows only when the switch is on, off checkout and admin, and the store is not closed', () => {
  assert.equal(showChat(on, '/'), true)
  assert.equal(showChat(on, '/products/x'), true)
  assert.equal(showChat({ CHATBOT_WEB: true }, '/'), true)
  assert.equal(showChat({ CHATBOT_WEB: false, mode: { kind: 'open' } }, '/'), false)
  assert.equal(showChat({ CHATBOT_WEB: 'true' }, '/'), false)
  assert.equal(showChat({}, '/'), false)
  assert.equal(showChat(null, '/'), false)
  assert.equal(showChat(on, '/checkout'), false)
  assert.equal(showChat(on, '/checkout/payment'), false)
  assert.equal(showChat(on, '/admin/orders'), false)
  assert.equal(showChat({ CHATBOT_WEB: true, mode: { kind: 'closed' } }, '/'), false)
  assert.equal(showChat({ CHATBOT_WEB: true, mode: { kind: 'paused' } }, '/'), true)
  assert.equal(showChat(on, null), true)
})

test('floatBottom without the bubble is exactly the WhatsApp button offset it always was', () => {
  assert.equal(floatBottom(true, false, false, false), 'max(1.5rem, calc(var(--mk-bottom) + env(safe-area-inset-bottom) + 0.75rem))')
  assert.equal(floatBottom(true, true, true, false), 'max(1.5rem, calc(var(--mk-bottom) + env(safe-area-inset-bottom) + 5.5rem))')
  assert.equal(floatBottom(false, true, false, false), '1.5rem')
  assert.equal(floatBottom(false, true, true, false), '6rem')
  assert.equal(floatBottom(false, false, false, false), 'calc(env(safe-area-inset-bottom) + 4.5rem)')
  assert.equal(floatBottom(false, false, true, false), 'calc(env(safe-area-inset-bottom) + 9rem)')
})

test('floatBottom above the bubble lifts by the bubble and a gap', () => {
  assert.equal(floatBottom(false, true, false, true), 'calc(1.5rem + 4.25rem)')
  assert.equal(floatBottom(true, false, false, true), 'calc(max(1.5rem, calc(var(--mk-bottom) + env(safe-area-inset-bottom) + 0.75rem)) + 4.25rem)')
})

test('allowedHref keeps same-site paths and own-origin URLs, nothing else', () => {
  const o = 'https://balapasa.com'
  assert.equal(allowedHref('/products/red-kettle', o), '/products/red-kettle')
  assert.equal(allowedHref('/products/a?x=1#top', o), '/products/a?x=1#top')
  assert.equal(allowedHref('https://balapasa.com/products/a', o), '/products/a')
  assert.equal(allowedHref('//evil.com/x', o), null)
  assert.equal(allowedHref('/\\evil.com', o), null)
  assert.equal(allowedHref('javascript:alert(1)', o), null)
  assert.equal(allowedHref('https://balapasa.com.evil.com/a', o), null)
  assert.equal(allowedHref('http://balapasa.com/a', o), null)
  assert.equal(allowedHref('https://evil.com/products/a', o), null)
  assert.equal(allowedHref('data:text/html,hi', o), null)
  assert.equal(allowedHref('', o), null)
  assert.equal(allowedHref(42, o), null)
})

test('allowedHref never returns a protocol-relative path, however the URL is spelt', () => {
  const o = 'https://balapasa.com'
  assert.equal(allowedHref('/.//evil.com/x', o), null)
  assert.equal(allowedHref('https://balapasa.com//evil.com/x', o), null)
  assert.equal(allowedHref('/./\\evil.com', o), null)
  assert.equal(allowedHref('/a/..//evil.com', o), null)
  // A doubled slash later in the path is harmless: it stays on this site.
  assert.equal(allowedHref('/products//x', o), '/products//x')
})

test('cardImage passes a site path or an http(s) URL, else null', () => {
  assert.equal(cardImage('/uploads/a.webp'), '/uploads/a.webp')
  assert.equal(cardImage('https://img.daraz.com.np/a.jpg'), 'https://img.daraz.com.np/a.jpg')
  assert.equal(cardImage('//evil.com/a.jpg'), null)
  assert.equal(cardImage('javascript:alert(1)'), null)
  assert.equal(cardImage(''), null)
  assert.equal(cardImage(null), null)
})

test('times and days are Nepal time (UTC+5:45)', () => {
  assert.equal(nepalTime('2026-12-14T04:15:00Z'), '10:00')
  assert.equal(nepalTime('2026-12-14T18:14:00Z'), '23:59')
  assert.equal(nepalTime('2026-12-14T18:15:00Z'), '00:00')
  assert.equal(nepalDay('2026-12-14T18:14:00Z'), '2026-12-14')
  assert.equal(nepalDay('2026-12-14T18:15:00Z'), '2026-12-15')
})

test('day labels: Today, Yesterday, then a date', () => {
  const now = new Date('2026-12-15T06:00:00Z') // 11:45 on 15 Dec in Nepal
  assert.equal(dayLabel('2026-12-15', now), 'Today')
  assert.equal(dayLabel('2026-12-14', now), 'Yesterday')
  assert.equal(dayLabel('2026-12-10', now), '10 Dec 2026')
  assert.equal(dayLabel('2026-01-01', now), '1 Jan 2026')
  // Just after Nepal midnight, a message from 23:00 the evening before is yesterday.
  const early = new Date('2026-12-14T18:30:00Z')
  assert.equal(dayLabel(nepalDay('2026-12-14T17:15:00Z'), early), 'Yesterday')
})

const msg = (id, createdAt, over = {}) => ({ id, fromMe: false, text: id, mediaUrl: null, mediaType: null, createdAt, sender: 'bot', meta: null, ...over })

test('withDayChips puts a chip before the first message of each Nepal day', () => {
  const now = new Date('2026-12-15T06:00:00Z')
  const items = withDayChips([
    msg('a', '2026-12-14T10:00:00Z'),
    msg('b', '2026-12-14T18:14:00Z'),
    msg('c', '2026-12-14T18:16:00Z'),
  ], now)
  assert.deepEqual(items.map(i => i.kind === 'day' ? `day:${i.label}` : i.message.id), ['day:Yesterday', 'a', 'b', 'day:Today', 'c'])
  assert.deepEqual(withDayChips([], now), [])
})

test('poll delay: 5s open, 1.5s and 3s after a send, 30s closed with a thread, none hidden or without one', () => {
  const never = Infinity
  assert.equal(nextPollDelay({ open: true, hasThread: false, hidden: false, msSinceSend: never }), 5000)
  assert.equal(nextPollDelay({ open: true, hasThread: true, hidden: false, msSinceSend: 0 }), 1500)
  assert.equal(nextPollDelay({ open: true, hasThread: true, hidden: false, msSinceSend: 1000 }), 500)
  assert.equal(nextPollDelay({ open: true, hasThread: true, hidden: false, msSinceSend: 1500 }), 1500)
  assert.equal(nextPollDelay({ open: true, hasThread: true, hidden: false, msSinceSend: 2900 }), 100)
  assert.equal(nextPollDelay({ open: true, hasThread: true, hidden: false, msSinceSend: 3000 }), 5000)
  assert.equal(nextPollDelay({ open: false, hasThread: true, hidden: false, msSinceSend: never }), 30000)
  assert.equal(nextPollDelay({ open: false, hasThread: false, hidden: false, msSinceSend: never }), null)
  assert.equal(nextPollDelay({ open: true, hasThread: true, hidden: true, msSinceSend: 0 }), null)
  assert.equal(nextPollDelay({ open: false, hasThread: true, hidden: true, msSinceSend: never }), null)
})

const local = (localId, text, status = 'sending', cursorAtSend = null) => ({ localId, text, status, cursorAtSend })

test('mergeMessages: no duplicates, oldest first, pending kept', () => {
  const a = msg('a', '2026-12-14T10:00:00Z')
  const b = msg('b', '2026-12-14T10:01:00Z')
  const c = msg('c', '2026-12-14T10:02:00Z')
  assert.deepEqual(mergeMessages([a, b], [b, c]).map(m => m.id), ['a', 'b', 'c'])
  assert.deepEqual(mergeMessages([c], [a]).map(m => m.id), ['a', 'c'])
  assert.deepEqual(mergeMessages([], []), [])
  // A later copy of the same id replaces the earlier one.
  assert.equal(mergeMessages([a], [{ ...a, text: 'new' }])[0].text, 'new')
})

test('settleSent swaps the pending message for the server one, once', () => {
  const a = msg('a', '2026-12-14T10:00:00Z')
  const mine = msg('m1', '2026-12-14T10:01:00Z', { sender: 'me', fromMe: true, text: 'hi' })
  const out = settleSent({ messages: [a], pending: [local('l1', 'hi'), local('l2', 'more')] }, 'l1', mine)
  assert.deepEqual(out.messages.map(m => m.id), ['a', 'm1'])
  assert.deepEqual(out.pending.map(p => p.localId), ['l2'])
  // The poll already brought it: still one copy.
  const again = settleSent({ messages: [a, mine], pending: [local('l1', 'hi')] }, 'l1', mine)
  assert.deepEqual(again.messages.map(m => m.id), ['a', 'm1'])
  assert.deepEqual(again.pending, [])
})

test('pollCursor is the newest server message time, or null', () => {
  assert.equal(pollCursor([]), null)
  assert.equal(pollCursor([msg('a', '2026-12-14T10:00:00Z'), msg('b', '2026-12-14T10:05:00Z'), msg('c', '2026-12-14T10:01:00Z')]), '2026-12-14T10:05:00Z')
})

test('quick replies come only from the newest message, and only a shop one', () => {
  const q = { quickReplies: ['Yes', 'No'] }
  assert.deepEqual(newestQuickReplies([msg('a', '2026-12-14T10:00:00Z', { meta: q })]), { id: 'a', replies: ['Yes', 'No'] })
  assert.equal(newestQuickReplies([msg('a', '2026-12-14T10:00:00Z', { meta: q }), msg('b', '2026-12-14T10:01:00Z')]), null)
  assert.equal(newestQuickReplies([msg('a', '2026-12-14T10:00:00Z', { meta: q, sender: 'me' })]), null)
  assert.equal(newestQuickReplies([]), null)
  assert.equal(newestQuickReplies([msg('a', '2026-12-14T10:00:00Z')], 1), null)
  assert.deepEqual(newestQuickReplies([msg('a', '2026-12-14T10:00:00Z', { meta: q })], 0), { id: 'a', replies: ['Yes', 'No'] })
})

test('an unread reply is a shop message newer than the last one seen', () => {
  const m = [msg('a', '2026-12-14T10:00:00Z'), msg('b', '2026-12-14T10:05:00Z', { sender: 'me' })]
  assert.equal(hasUnreadReply(m, null), true)
  assert.equal(hasUnreadReply(m, '2026-12-14T09:59:00Z'), true)
  assert.equal(hasUnreadReply(m, '2026-12-14T10:00:00Z'), false)
  assert.equal(hasUnreadReply([msg('b', '2026-12-14T10:05:00Z', { sender: 'me' })], null), false)
  assert.equal(hasUnreadReply([msg('s', '2026-12-14T10:05:00Z', { sender: 'staff' })], '2026-12-14T10:00:00Z'), true)
})

const mine = (id, at, text = 'ok') => msg(id, at, { sender: 'me', fromMe: true, text })
const C0 = '2026-12-14T10:00:00Z'

test('settleArrived: two "ok" sends in flight, the first saved, the second failed: the second stays failed', () => {
  const pending = [local('l2', 'ok', 'failed', C0)]
  // The first send's POST returned m1, so m1 is claimed.
  assert.deepEqual(settleArrived(pending, [mine('m1', '2026-12-14T10:00:02Z')], ['m1']), [])
  // Even before its POST returned: the first (still sending) reserves m1.
  assert.deepEqual(settleArrived([local('l1', 'ok', 'sending', C0), ...pending], [mine('m1', '2026-12-14T10:00:02Z')], []), [])
})

test('settleArrived: two failures and two saved messages settle one each, oldest first', () => {
  const pending = [local('l1', 'ok', 'failed', C0), local('l2', 'ok', 'failed', C0)]
  const messages = [mine('m2', '2026-12-14T10:00:03Z'), mine('m1', '2026-12-14T10:00:02Z')]
  assert.deepEqual(settleArrived(pending, messages, []), [{ localId: 'l1', messageId: 'm1' }, { localId: 'l2', messageId: 'm2' }])
})

test('settleArrived: a saved message already claimed by a successful send settles nothing', () => {
  assert.deepEqual(settleArrived([local('l2', 'ok', 'failed', C0)], [mine('m1', '2026-12-14T10:00:02Z')], ['m1']), [])
})

test('settleArrived: a send with no cursor (history not loaded) is never settled', () => {
  assert.deepEqual(settleArrived([local('l1', 'ok', 'failed', null)], [mine('m1', '2026-12-14T10:00:02Z')], []), [])
  // ...and it does not free a message for a later identical send either.
  const pending = [local('l1', 'ok', 'failed', null), local('l2', 'ok', 'failed', C0)]
  assert.deepEqual(settleArrived(pending, [mine('m1', '2026-12-14T10:00:02Z')], []), [])
})

test('settleArrived: only newer, same words, mine; a chosen item can be settled while sending (Retry)', () => {
  const p = local('l1', 'ok', 'sending', C0)
  assert.deepEqual(settleArrived([p], [mine('m0', '2026-12-14T09:59:00Z')], [], (x) => x.localId === 'l1'), [])
  assert.deepEqual(settleArrived([p], [mine('m1', C0)], [], (x) => x.localId === 'l1'), [])
  assert.deepEqual(settleArrived([p], [mine('m1', '2026-12-14T10:00:02Z', 'hello')], [], (x) => x.localId === 'l1'), [])
  assert.deepEqual(settleArrived([p], [msg('b1', '2026-12-14T10:00:02Z', { text: 'ok' })], [], (x) => x.localId === 'l1'), [])
  assert.deepEqual(settleArrived([p], [mine('m1', '2026-12-14T10:00:02Z')], [], (x) => x.localId === 'l1'), [{ localId: 'l1', messageId: 'm1' }])
  // By default a sending item is not settled (its POST will answer).
  assert.deepEqual(settleArrived([p], [mine('m1', '2026-12-14T10:00:02Z')], []), [])
})

test('arrivedAlready and dropArrived follow the same rule', () => {
  assert.equal(arrivedAlready(local('l1', 'ok', 'failed', C0), [mine('m1', '2026-12-14T10:00:02Z')]), true)
  assert.equal(arrivedAlready(local('l1', 'ok', 'failed', null), [mine('m1', '2026-12-14T10:00:02Z')]), false)
  const pending = [local('l1', 'ok', 'failed', C0), local('l2', 'ok', 'failed', C0), local('l3', 'x', 'sending', C0)]
  assert.deepEqual(dropArrived(pending, [mine('m1', '2026-12-14T10:00:02Z')]).map(p => p.localId), ['l2', 'l3'])
  assert.deepEqual(dropArrived(pending, [mine('m1', '2026-12-14T10:00:02Z')], ['m1']).map(p => p.localId), ['l1', 'l2', 'l3'])
  assert.equal(dropArrived(pending, []), pending)
})

test('timeoutSignal aborts after the time, and not once cleared', async () => {
  const a = timeoutSignal(20)
  assert.equal(a.signal.aborted, false)
  await new Promise((r) => setTimeout(r, 40))
  assert.equal(a.signal.aborted, true)
  const b = timeoutSignal(20)
  b.clear()
  await new Promise((r) => setTimeout(r, 40))
  assert.equal(b.signal.aborted, false)
})

test('withPending puts a pending message before server messages newer than its send', () => {
  const now = new Date('2026-12-15T06:00:00Z')
  const old = msg('a', '2026-12-14T10:00:00Z')
  const reply = msg('r', '2026-12-15T05:00:00Z')
  const show = (items) => items.map(i => i.kind === 'day' ? `day:${i.label}` : i.kind === 'pending' ? `p:${i.pending.localId}` : i.message.id)
  assert.deepEqual(show(withPending([old, reply], [local('l1', 'q', 'sending', old.createdAt)], now)), ['day:Yesterday', 'a', 'day:Today', 'p:l1', 'r'])
  // Nothing newer: at the end, in the order sent.
  assert.deepEqual(show(withPending([old], [local('l1', 'q'), local('l2', 'q2')].map(p => ({ ...p, cursorAtSend: old.createdAt })), now)), ['day:Yesterday', 'a', 'p:l1', 'p:l2'])
  // Sent into an empty thread: before everything that came after.
  assert.deepEqual(show(withPending([reply], [local('l1', 'q', 'failed', null)], now)), ['day:Today', 'p:l1', 'r'])
  assert.deepEqual(show(withPending([], [local('l1', 'q')], now)), ['p:l1'])
})

// A pending message with the bubble's client id, and the saved message that carries it back.
const withId = (localId, clientId, status = 'failed', cursorAtSend = C0, text = 'ok') => ({ ...local(localId, text, status, cursorAtSend), clientId })
const mineWithId = (id, at, clientId, text = 'ok') => ({ ...mine(id, at, text), clientId })

test('settleArrived by client id: two identical texts, one saved, the other failed: only its own settles', () => {
  const pending = [withId('l1', 'cid-AAAAAAAA'), withId('l2', 'cid-BBBBBBBB')]
  const saved = [mineWithId('m2', '2026-12-14T10:00:03Z', 'cid-BBBBBBBB')]
  // The text rule would have given m2 to l1 (the oldest pending); the id gives it to l2.
  assert.deepEqual(settleArrived(pending, saved, []), [{ localId: 'l2', messageId: 'm2' }])
})

test('settleArrived by client id: no cursor needed, never a message of another id or one without an id', () => {
  assert.deepEqual(settleArrived([withId('l1', 'cid-AAAAAAAA', 'failed', null)], [mineWithId('m1', '2026-12-14T09:00:00Z', 'cid-AAAAAAAA')], []), [{ localId: 'l1', messageId: 'm1' }])
  assert.deepEqual(settleArrived([withId('l1', 'cid-AAAAAAAA')], [mineWithId('m1', '2026-12-14T10:00:02Z', 'cid-OTHER000')], []), [])
  assert.deepEqual(settleArrived([withId('l1', 'cid-AAAAAAAA')], [mine('m1', '2026-12-14T10:00:02Z')], []), [])
  // Still only failed ones by default: a send on its way is answered by its own POST.
  assert.deepEqual(settleArrived([withId('l1', 'cid-AAAAAAAA', 'sending')], [mineWithId('m1', '2026-12-14T10:00:02Z', 'cid-AAAAAAAA')], []), [])
})

test('settleArrived: a pending item without an id never takes a message that carries one', () => {
  assert.deepEqual(settleArrived([local('l1', 'ok', 'failed', C0)], [mineWithId('m1', '2026-12-14T10:00:02Z', 'cid-AAAAAAAA')], []), [])
  // Mixed: the id'd one settles by id, the old one by text on the message without an id.
  const pending = [local('l0', 'ok', 'failed', C0), withId('l1', 'cid-AAAAAAAA')]
  const saved = [mineWithId('m1', '2026-12-14T10:00:02Z', 'cid-AAAAAAAA'), mine('m2', '2026-12-14T10:00:03Z')]
  assert.deepEqual(settleArrived(pending, saved, []), [{ localId: 'l0', messageId: 'm2' }, { localId: 'l1', messageId: 'm1' }])
})

test('a client id is 22 url-safe characters from 16 random bytes, and the server would take it', async () => {
  const { newClientId } = await import('./chat-view.ts')
  const { chatClientId } = await import('../../lib/app-chat.ts')
  const id = newClientId(new Uint8Array(16).fill(255))
  assert.equal(id, '_____________________w')
  const a = newClientId(crypto.getRandomValues(new Uint8Array(16)))
  const b = newClientId(crypto.getRandomValues(new Uint8Array(16)))
  assert.notEqual(a, b)
  for (const x of [id, a, b]) { assert.match(x, /^[A-Za-z0-9_-]{22}$/); assert.equal(chatClientId(x), x) }
})

test('while the bot writes, an open chat looks every 2 seconds', () => {
  assert.equal(nextPollDelay({ open: true, hasThread: true, hidden: false, msSinceSend: 10_000, botTyping: true }), 2000)
  assert.equal(nextPollDelay({ open: true, hasThread: true, hidden: false, msSinceSend: 10_000, botTyping: false }), 5000)
  // Closed or hidden: typing changes nothing.
  assert.equal(nextPollDelay({ open: false, hasThread: true, hidden: false, msSinceSend: 10_000, botTyping: true }), 30_000)
  assert.equal(nextPollDelay({ open: true, hasThread: true, hidden: true, msSinceSend: 10_000, botTyping: true }), null)
})

test('whatsapp button hides exactly when chat shows', () => {
  assert.equal(whatsAppButtonShown({ CHATBOT_WEB: true }, '/'), false)
  assert.equal(whatsAppButtonShown({ CHATBOT_WEB: true }, '/checkout'), true)
  assert.equal(whatsAppButtonShown({ CHATBOT_WEB: false }, '/'), true)
  assert.equal(whatsAppButtonShown({ CHATBOT_WEB: true, mode: { kind: 'closed' } }, '/'), true)
})

test('while a WhatsApp code waits, a closed chat looks every 5 seconds', () => {
  assert.equal(nextPollDelay({ open: false, hasThread: true, hidden: false, msSinceSend: Infinity, offerWaiting: true }), 5000)
  assert.equal(nextPollDelay({ open: false, hasThread: true, hidden: false, msSinceSend: Infinity, offerWaiting: false }), 30_000)
  assert.equal(nextPollDelay({ open: true, hasThread: true, hidden: false, msSinceSend: Infinity, offerWaiting: true }), 5000)
  assert.equal(nextPollDelay({ open: false, hasThread: true, hidden: true, msSinceSend: Infinity, offerWaiting: true }), null)
})

test('the order buttons show only under a newest shop message that is an order summary', async () => {
  const { newestOrderSummary, CHANGE_ORDER_TEXT, CONFIRM_ORDER_TEXT } = await import('./chat-view.ts')
  const { plainYes } = await import('../../lib/chat-bot/order-draft.ts')
  const m = (id, meta, sender = 'bot') => ({ id, fromMe: sender === 'me', text: 't', mediaUrl: null, mediaType: null, createdAt: '2026-12-22T10:00:00Z', sender, meta })
  const sum = { orderSummary: { code: '4821' } }
  assert.deepEqual(newestOrderSummary([m('a', sum)]), { id: 'a', code: '4821' })
  assert.equal(newestOrderSummary([m('a', sum), m('b', null, 'me')]), null)
  assert.equal(newestOrderSummary([m('a', sum), m('b', null)]), null)
  assert.equal(newestOrderSummary([m('a', sum, 'me')]), null)
  assert.equal(newestOrderSummary([m('a', sum)], 1), null)
  assert.equal(newestOrderSummary([]), null)
  assert.ok(CHANGE_ORDER_TEXT.length <= 24)
  assert.equal(plainYes(CONFIRM_ORDER_TEXT), true, 'the button must read as a yes, or it orders nothing')
  assert.equal(plainYes(CHANGE_ORDER_TEXT), false)
})
