import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseMessage, createPending, summaryDue, createSentStore, customerMessage, typingDelayMs, createSendLimits, unwrapMessage, lastDigits, createHourCap, staffJid } from "./bot-logic.mjs"

test('a message splits into a lower-case command and the rest', () => {
  assert.deepEqual(parseMessage('  Order   DZ-12-0001 '), { command: 'order', arg: 'DZ-12-0001' })
  assert.deepEqual(parseMessage('STOCK water bottle'), { command: 'stock', arg: 'water bottle' })
  assert.deepEqual(parseMessage('yes'), { command: 'yes', arg: '' })
  assert.deepEqual(parseMessage(''), { command: '', arg: '' })
})

test('a yes inside two minutes releases the waiting action, once', () => {
  const p = createPending()
  p.set('chat', { command: 'cancel', arg: 'A1' }, 1000)
  assert.deepEqual(p.take('chat', 1000 + 119_000), { command: 'cancel', arg: 'A1' })
  assert.equal(p.take('chat', 1000 + 119_000), null)
})

test('a yes after two minutes does nothing', () => {
  const p = createPending()
  p.set('chat', { command: 'cancel', arg: 'A1' }, 1000)
  assert.equal(p.take('chat', 1000 + 121_000), null)
})

test('a yes from another chat does nothing, and another command drops the wait', () => {
  const p = createPending()
  p.set('a', { command: 'ship', arg: 'A1' }, 0)
  assert.equal(p.take('b', 10), null)
  p.clear('a')
  assert.equal(p.take('a', 10), null)
})

test('the summary is due from 8 pm Nepal time, once per day', () => {
  // 14:15 UTC = 20:00 Nepal
  assert.equal(summaryDue(new Date('2026-11-20T14:14:00Z'), null), null)
  assert.equal(summaryDue(new Date('2026-11-20T14:15:00Z'), null), '2026-11-20')
  assert.equal(summaryDue(new Date('2026-11-20T14:15:00Z'), '2026-11-19'), '2026-11-20')
  assert.equal(summaryDue(new Date('2026-11-20T15:00:00Z'), '2026-11-20'), null)
  // 18:20 UTC = 00:05 Nepal the next day: not due again until that evening
  assert.equal(summaryDue(new Date('2026-11-20T18:20:00Z'), '2026-11-20'), null)
})

test('the sent store returns a remembered message by id and forgets the oldest past its limit', () => {
  const store = createSentStore(2)
  store.remember({ key: { id: 'a' }, message: { conversation: 'one' } })
  store.remember({ key: { id: 'b' }, message: { conversation: 'two' } })
  assert.deepEqual(store.get('b'), { conversation: 'two' })
  store.remember({ key: { id: 'c' }, message: { conversation: 'three' } })
  assert.equal(store.get('a'), undefined)
  assert.deepEqual(store.get('c'), { conversation: 'three' })
  assert.equal(store.get(undefined), undefined)
  assert.equal(store.remember(undefined), undefined)
})

test('the sent store can be rebuilt from its entries after a restart and reports each addition', () => {
  let changes = 0
  const first = createSentStore(2, { onChange: () => changes++ })
  first.remember({ key: { id: 'a' }, message: { conversation: 'one' } })
  first.remember({ key: { id: 'b' }, message: { conversation: 'two' } })
  assert.equal(changes, 2)
  const second = createSentStore(2, { initial: JSON.parse(JSON.stringify(first.entries())) })
  assert.deepEqual(second.get('a'), { conversation: 'one' })
  assert.deepEqual(second.get('b'), { conversation: 'two' })
  assert.equal(createSentStore(2, { initial: 'broken' }).get('a'), undefined)
})

const msg = (key, message, pushName) => ({ key: { remoteJid: '9779812345678@s.whatsapp.net', id: 'ID1', ...key }, message, pushName })

test('customerMessage ignores own messages, groups, broadcasts and status', () => {
  assert.equal(customerMessage(msg({ fromMe: true }, { conversation: 'hi' })), null)
  assert.equal(customerMessage(msg({ remoteJid: '123@g.us' }, { conversation: 'hi' })), null)
  assert.equal(customerMessage(msg({ remoteJid: 'status@broadcast' }, { conversation: 'hi' })), null)
  assert.equal(customerMessage(msg({ remoteJid: '1@newsletter' }, { conversation: 'hi' })), null)
})

test('customerMessage reads the phone from a number chat or from the alternates of a lid chat', () => {
  const direct = customerMessage(msg({}, { conversation: 'hello' }, 'Sita'))
  assert.deepEqual(direct, { id: 'ID1', jid: '9779812345678@s.whatsapp.net', phone: '9779812345678', name: 'Sita', text: 'hello', kind: 'text' })
  const lid = customerMessage(msg({ remoteJid: '555@lid', senderPn: '9779812345678@s.whatsapp.net' }, { extendedTextMessage: { text: 'hi' } }))
  assert.equal(lid.phone, '9779812345678')
  assert.equal(lid.jid, '555@lid')
  assert.equal(customerMessage(msg({ remoteJid: '555@lid' }, { conversation: 'hi' })).phone, null)
})

test('customerMessage never takes a privacy id as the phone', () => {
  const c = customerMessage(msg({ remoteJid: '9779812345678@s.whatsapp.net', remoteJidAlt: '555@lid' }, { conversation: 'hi' }))
  assert.equal(c.phone, '9779812345678')
  assert.equal(customerMessage(msg({ remoteJid: '555@lid', remoteJidAlt: '777@lid' }, { conversation: 'hi' })).phone, null)
})

test('customerMessage names non-text messages', () => {
  const img = customerMessage(msg({}, { imageMessage: { caption: 'price?' } }))
  assert.equal(img.kind, 'image'); assert.equal(img.text, 'price?')
  assert.equal(customerMessage(msg({}, { imageMessage: {} })).text, '[photo]')
  assert.deepEqual(customerMessage(msg({}, { audioMessage: {} })).text, '[voice message]')
  assert.equal(customerMessage(msg({}, { audioMessage: {} })).kind, 'audio')
  assert.equal(customerMessage(msg({}, { videoMessage: {} })).text, '[video]')
  assert.equal(customerMessage(msg({}, { documentMessage: {} })).text, '[file]')
  assert.equal(customerMessage(msg({}, { stickerMessage: {} })).text, '[sticker]')
  assert.deepEqual(customerMessage(msg({}, { locationMessage: {} })), { id: 'ID1', jid: '9779812345678@s.whatsapp.net', phone: '9779812345678', name: null, text: '[message]', kind: 'other' })
})

test('customerMessage unwraps disappearing, view-once and captioned-document messages', () => {
  assert.equal(customerMessage(msg({}, { ephemeralMessage: { message: { extendedTextMessage: { text: 'hi there' } } } })).text, 'hi there')
  const once = customerMessage(msg({}, { viewOnceMessage: { message: { imageMessage: { caption: 'this one' } } } }))
  assert.equal(once.kind, 'image'); assert.equal(once.text, 'this one')
  assert.equal(customerMessage(msg({}, { viewOnceMessageV2: { message: { videoMessage: {} } } })).text, '[video]')
  assert.equal(customerMessage(msg({}, { viewOnceMessageV2Extension: { message: { audioMessage: {} } } })).kind, 'audio')
  const doc = customerMessage(msg({}, { documentWithCaptionMessage: { message: { documentMessage: { caption: 'bill' } } } }))
  assert.equal(doc.kind, 'document'); assert.equal(doc.text, 'bill')
  // Nested wrappers (a view-once photo in a disappearing chat).
  assert.equal(customerMessage(msg({}, { ephemeralMessage: { message: { viewOnceMessageV2: { message: { imageMessage: {} } } } } })).text, '[photo]')
  // Bookkeeping next to the content does not get in the way.
  assert.equal(customerMessage(msg({}, { conversation: 'hello', messageContextInfo: { deviceListMetadata: {} } })).text, 'hello')
})

test('customerMessage uses the unwrapper it is given', () => {
  let seen = null
  const c = customerMessage(msg({}, { wrapped: true }), m => { seen = m; return { conversation: 'inner' } })
  assert.deepEqual(seen, { wrapped: true })
  assert.equal(c.text, 'inner')
  assert.equal(unwrapMessage(undefined), undefined)
  assert.deepEqual(unwrapMessage({ ephemeralMessage: { message: { conversation: 'x' } } }), { conversation: 'x' })
})

test('customerMessage drops a message with no content', () => {
  assert.equal(customerMessage(msg({}, undefined)), null)
  assert.equal(customerMessage(msg({}, null)), null)
  assert.equal(customerMessage(msg({}, {})), null)
  // Fields Baileys leaves null are not content.
  assert.equal(customerMessage(msg({}, { conversation: null, imageMessage: null })), null)
  assert.equal(customerMessage(msg({}, { ephemeralMessage: { message: null } })), null)
})

test('customerMessage drops a stub, even one that carries content', () => {
  // CIPHERTEXT (2): Baileys could not decrypt it, asks the phone again, and the real message comes
  // later with the same id. Forwarding the stub would make the store treat the real one as a repeat.
  assert.equal(customerMessage({ ...msg({}, { conversation: 'hi' }), messageStubType: 2, messageStubParameters: ['No session'] }), null)
  assert.equal(customerMessage({ ...msg({}, undefined), messageStubType: 2 }), null)
  assert.equal(customerMessage({ ...msg({}, { senderKeyDistributionMessage: { groupId: 'x' } }), messageStubType: 2 }), null)
  // Any other stub (calls, chat events) too.
  assert.equal(customerMessage({ ...msg({}, undefined), messageStubType: 40 }), null)
  // Baileys leaves an unset stub type null.
  assert.equal(customerMessage({ ...msg({}, { conversation: 'hi' }), messageStubType: null }).text, 'hi')
})

test('customerMessage drops reactions, edits, deletes and poll votes', () => {
  assert.equal(customerMessage(msg({}, { reactionMessage: { text: '\u{1F44D}', key: { id: 'X' } } })), null)
  assert.equal(customerMessage(msg({}, { encReactionMessage: { targetMessageKey: { id: 'X' } } })), null)
  // A delete.
  assert.equal(customerMessage(msg({}, { protocolMessage: { type: 0, key: { id: 'X' } } })), null)
  // An edit, bare and as Baileys wraps it.
  assert.equal(customerMessage(msg({}, { protocolMessage: { type: 14, editedMessage: { conversation: 'new text' } } })), null)
  assert.equal(customerMessage(msg({}, { editedMessage: { message: { protocolMessage: { type: 14, editedMessage: { conversation: 'new text' } } } } })), null)
  assert.equal(customerMessage(msg({}, { pollUpdateMessage: { vote: {} } })), null)
})

test('customerMessage drops encryption bookkeeping with nothing written', () => {
  assert.equal(customerMessage(msg({}, { senderKeyDistributionMessage: { groupId: 'x' } })), null)
  assert.equal(customerMessage(msg({}, { senderKeyDistributionMessage: { groupId: 'x' }, messageContextInfo: {} })), null)
  assert.equal(customerMessage(msg({}, { messageContextInfo: {} })), null)
  // With real content beside it, the message goes through.
  assert.equal(customerMessage(msg({}, { senderKeyDistributionMessage: { groupId: 'x' }, conversation: 'hi' })).text, 'hi')
})

test('lastDigits shows only the end of a number or chat id', () => {
  assert.equal(lastDigits('9779812345678'), '...678')
  assert.equal(lastDigits('9779812345678@s.whatsapp.net'), '...678')
  assert.equal(lastDigits('123456789:12@lid'), '...789')
  assert.equal(lastDigits(''), '?')
  assert.equal(lastDigits(null), '?')
})

test('typingDelayMs grows with length and is capped', () => {
  assert.equal(typingDelayMs(''), 1200)
  assert.equal(typingDelayMs('x'.repeat(10)), 1450)
  assert.equal(typingDelayMs('x'.repeat(1000)), 8000)
})

test('send limits are a sliding hour per number and in total', () => {
  const l = createSendLimits({ perNumberHour: 2, totalHour: 3 })
  assert.equal(l.take('A', 0), true)
  assert.equal(l.take('A', 0), true)
  assert.equal(l.take('A', 0), false)
  assert.equal(l.take('B', 0), true)
  assert.equal(l.take('C', 0), false)
  assert.equal(l.take('A', 3600001), true)
})

test('number checks are capped per hour in total', () => {
  const cap = createHourCap(2)
  assert.equal(cap.take(0), true)
  assert.equal(cap.take(1), true)
  assert.equal(cap.take(2), false)
  assert.equal(cap.take(3600000), false, 'the use at 1 ms is still within the hour')
  assert.equal(cap.take(3600002), true)
})

test('a staff number is sent to by its privacy id when known, else by phone number', () => {
  assert.equal(staffJid('9779843742374', { '9779843742374': '174440096776399' }), '174440096776399@lid')
  assert.equal(staffJid('9779843742374', {}), '9779843742374@s.whatsapp.net')
  assert.equal(staffJid('9779843742374'), '9779843742374@s.whatsapp.net')
  assert.equal(staffJid('9779843742374', { '9779843742374': '' }), '9779843742374@s.whatsapp.net')
})

test('isVerifyText: only a whole Verify BP- message', async () => {
  const { isVerifyText } = await import('./bot-logic.mjs')
  assert.equal(isVerifyText('Verify BP-55AMYE'), true)
  assert.equal(isVerifyText('  verify   bp-55amye '), true)
  assert.equal(isVerifyText('Sign in BP-55AMYE'), true)
  assert.equal(isVerifyText('verify BP-55AMYE please'), false)
  assert.equal(isVerifyText('status'), false)
  assert.equal(isVerifyText(undefined), false)
})
