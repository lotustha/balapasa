import { test } from 'node:test'
import assert from 'node:assert/strict'
import { newLinkCode, parseVerify, verifyText, waMeUrl, codeUsable, linkFresh, chatDetails, sameMobile, bubbleState, offerAllowed, offerPhone, LookupMemo, linkDecision } from './chat-link.ts'
const norm = (s) => (/^9[78]\d{8}$/.test(s) ? s : null)

test('newLinkCode makes BP- plus 6 safe characters', () => {
  const c = newLinkCode(new Uint8Array([0, 1, 31, 32, 255, 100]))
  assert.match(c, /^BP-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/)
  assert.equal(c, 'BP-AB9A9E')
})
test('parseVerify reads the code in any case and spacing', () => {
  assert.equal(parseVerify('  verify   bp-ab9a9e '), 'BP-AB9A9E')
  assert.equal(parseVerify('Verify BP-AB9A9E please'), null)
  assert.equal(parseVerify('BP-AB9A9E'), null)
  assert.equal(parseVerify('Verify BP-AB9A9'), null)
})
test('verifyText and waMeUrl', () => {
  assert.equal(verifyText('BP-AB9A9E'), 'Verify BP-AB9A9E')
  assert.equal(waMeUrl('9779765346535', 'BP-AB9A9E'), 'https://wa.me/9779765346535?text=Verify%20BP-AB9A9E')
})
test('code expires after 15 minutes', () => {
  const now = new Date('2026-12-21T10:00:00Z')
  assert.equal(codeUsable(new Date('2026-12-21T10:00:01Z'), now), true)
  assert.equal(codeUsable(new Date('2026-12-21T10:00:00Z'), now), false)
  assert.equal(codeUsable(null, now), false)
})
test('link ends 30 days after last message', () => {
  const now = new Date('2026-12-31T00:00:00Z')
  assert.equal(linkFresh(new Date('2026-12-01T00:00:01Z'), now), true)
  assert.equal(linkFresh(new Date('2026-12-01T00:00:00Z'), now), false)
  assert.equal(linkFresh(null, now), false)
})
test('chatDetails trims, caps and checks', () => {
  assert.deepEqual(chatDetails({ name: ' Ram ', phone: '9812345678', address: ' Lakeside, Pokhara ' }, norm),
    { ok: true, name: 'Ram', phone: '9812345678', address: 'Lakeside, Pokhara' })
  assert.equal(chatDetails({ name: 'x'.repeat(80), phone: '9812345678', address: 'abc' }, norm).name.length, 60)
  assert.equal(chatDetails({ name: 'R', phone: '9812345678', address: 'a'.repeat(300) }, norm).address.length, 200)
  assert.deepEqual(chatDetails({ name: '', phone: '9812345678', address: 'abc' }, norm), { ok: false, error: 'Enter your name' })
  assert.deepEqual(chatDetails({ name: 'R', phone: '12', address: 'abc' }, norm), { ok: false, error: 'Enter your mobile number (98XXXXXXXX)' })
  assert.deepEqual(chatDetails({ name: 'R', phone: '9812345678', address: 'ab' }, norm), { ok: false, error: 'Enter your address (area, city)' })
  assert.equal(chatDetails(null, norm).ok, false)
})
test('sameMobile matches the 977 form only', () => {
  assert.equal(sameMobile('9843742374', '9779843742374'), true)
  assert.equal(sameMobile('9843742374', '9779843742375'), false)
  assert.equal(sameMobile(null, '9779843742374'), false)
  assert.equal(sameMobile('9843742374', null), false)
})
test('bubbleState decides the form and the offer', () => {
  assert.deepEqual(bubbleState({ hasThread: false, linkedFresh: false, codeValid: false }), { needsDetails: true, offer: false })
  assert.deepEqual(bubbleState({ hasThread: false, linkedFresh: false, codeValid: true }), { needsDetails: true, offer: false })
  assert.deepEqual(bubbleState({ hasThread: true, linkedFresh: false, codeValid: true }), { needsDetails: false, offer: true })
  assert.deepEqual(bubbleState({ hasThread: true, linkedFresh: false, codeValid: false }), { needsDetails: false, offer: false })
  assert.equal(bubbleState({ hasThread: true, linkedFresh: true, codeValid: true }).offer, false)
  assert.equal(bubbleState({ hasThread: true, linkedFresh: true, codeValid: false }).offer, false)
})
test('offer is null when the helper fails', () => {
  const up = { ok: true, connected: true }
  const on = { ok: true, onWhatsApp: true }
  assert.equal(offerAllowed('bot', up, on), true)
  assert.equal(offerAllowed('bot', { ok: false }, on), false)
  assert.equal(offerAllowed('bot', { ok: true, connected: false }, on), false)
  assert.equal(offerAllowed('bot', { ok: true }, on), false)
  assert.equal(offerAllowed('bot', up, { ok: false }), false)
  assert.equal(offerAllowed('bot', up, { ok: true, onWhatsApp: false }), false)
  assert.equal(offerAllowed('inbox', up, on), false)
  assert.equal(offerAllowed('off', up, on), false)
})
test('offerPhone uses the profile mobile in any spelling, else the form', () => {
  const nm = (s) => { const d = s.replace(/\D/g, '').replace(/^977(?=\d{10}$)/, ''); return /^9[78]\d{8}$/.test(d) ? d : null }
  assert.equal(offerPhone('+977-9812345678', '9800000000', nm), '9812345678')
  assert.equal(offerPhone('9812345678', '9800000000', nm), '9812345678')
  assert.equal(offerPhone('01-4412345', '9800000000', nm), '9800000000')
  assert.equal(offerPhone(null, '9800000000', nm), '9800000000')
  assert.equal(offerPhone('', '9800000000', nm), '9800000000')
})
test('LookupMemo remembers an answer until it is too old', () => {
  const m = new LookupMemo(1000)
  assert.equal(m.get('a', 0), null)
  m.set('a', true, 0)
  m.set('b', false, 0)
  assert.equal(m.get('a', 999), true)
  assert.equal(m.get('b', 999), false)
  assert.equal(m.get('a', 1000), null)
})
test('LookupMemo drops the oldest when full', () => {
  const m = new LookupMemo(1000, 2)
  m.set('a', true, 0)
  m.set('b', true, 1)
  m.set('c', true, 2)
  assert.equal(m.get('a', 3), null)
  assert.equal(m.get('b', 3), true)
  assert.equal(m.get('c', 3), true)
})

const linkNow = new Date('2026-12-21T10:00:00Z')
const freshRow = { customerPhone: '9843742374', linkCodeExpiresAt: new Date('2026-12-21T10:10:00Z') }
test('links a fresh code from the same number', () => {
  assert.equal(linkDecision({ code: 'BP-AB9A9E', row: freshRow, senderPhone: '9779843742374', now: linkNow }), 'link')
})
test('refuses a code from another number', () => {
  assert.equal(linkDecision({ code: 'BP-AB9A9E', row: freshRow, senderPhone: '9779843742375', now: linkNow }), 'refuse')
})
test('no phone means no link', () => {
  assert.equal(linkDecision({ code: 'BP-AB9A9E', row: freshRow, senderPhone: null, now: linkNow }), 'refuse')
  assert.equal(linkDecision({ code: 'BP-AB9A9E', row: { ...freshRow, customerPhone: null }, senderPhone: '9779843742374', now: linkNow }), 'refuse')
})
test('unknown code refuses', () => {
  assert.equal(linkDecision({ code: 'BP-AB9A9E', row: null, senderPhone: '9779843742374', now: linkNow }), 'refuse')
})
test('expired code refuses', () => {
  const row = { ...freshRow, linkCodeExpiresAt: new Date('2026-12-21T10:00:00Z') }
  assert.equal(linkDecision({ code: 'BP-AB9A9E', row, senderPhone: '9779843742374', now: linkNow }), 'refuse')
})
test('plain text is none', () => {
  assert.equal(linkDecision({ code: null, row: freshRow, senderPhone: '9779843742374', now: linkNow }), 'none')
  assert.equal(linkDecision({ code: null, row: null, senderPhone: null, now: linkNow }), 'none')
})
test('code is single use', () => {
  const used = { ...freshRow, linkCodeExpiresAt: null }
  assert.equal(linkDecision({ code: 'BP-AB9A9E', row: used, senderPhone: '9779843742374', now: linkNow }), 'refuse')
})

test('linkState: use, stale or paused', async () => {
  const { linkState } = await import('./chat-link.ts')
  const now = new Date('2026-12-21T00:00:00Z')
  const fresh = { platform: 'WHATSAPP', lastMessageAt: new Date('2026-12-20T00:00:00Z'), waOptOutAt: null }
  assert.equal(linkState(fresh, 'bot', now), 'use')
  assert.equal(linkState(null, 'bot', now), 'stale')
  assert.equal(linkState({ ...fresh, platform: 'WEB' }, 'bot', now), 'stale')
  assert.equal(linkState({ ...fresh, lastMessageAt: new Date('2026-11-01T00:00:00Z') }, 'bot', now), 'stale')
  assert.equal(linkState({ ...fresh, waOptOutAt: now }, 'bot', now), 'paused')
  assert.equal(linkState(fresh, 'inbox', now), 'paused')
  assert.equal(linkState(fresh, 'off', now), 'paused')
})
test('withoutVerify leaves out only the customer Verify messages', async () => {
  const { withoutVerify } = await import('./chat-link.ts')
  const rows = [
    { direction: 'IN', content: 'price of shoes?' },
    { direction: 'IN', content: 'Verify BP-AB9A9E' },
    { direction: 'OUT', content: 'Verify BP-AB9A9E' },
    { direction: 'IN', content: 'verify the size please' },
  ]
  assert.deepEqual(withoutVerify(rows).map((r) => r.content), ['price of shoes?', 'Verify BP-AB9A9E', 'verify the size please'])
})
test('linkReplyAllowed: only the bot, only its own thread, no line to a STOP chat on a refusal', async () => {
  const { linkReplyAllowed } = await import('./chat-link.ts')
  const ok = { mode: 'bot', botState: 'BOT', optedOut: false, linked: false }
  assert.equal(linkReplyAllowed(ok), true)
  assert.equal(linkReplyAllowed({ ...ok, mode: 'inbox' }), false)
  assert.equal(linkReplyAllowed({ ...ok, mode: 'inbox', linked: true }), false)
  assert.equal(linkReplyAllowed({ ...ok, botState: 'HUMAN' }), false)
  assert.equal(linkReplyAllowed({ ...ok, optedOut: true }), false)
  assert.equal(linkReplyAllowed({ ...ok, optedOut: true, linked: true }), true)
})
