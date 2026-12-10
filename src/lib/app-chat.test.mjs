import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chatText, chatMediaUrl, chatAfter, chatMessageJson, CHAT_MAX_CHARS, replyPushBody } from './app-chat.ts'

test('text is trimmed and capped', () => {
  assert.equal(chatText('  hi  '), 'hi')
  assert.equal(chatText(42), '')
  assert.equal(chatText('x'.repeat(CHAT_MAX_CHARS + 50)).length, CHAT_MAX_CHARS)
  assert.equal(CHAT_MAX_CHARS, 2000)
})

test('only our own uploaded files may be attached', () => {
  assert.equal(chatMediaUrl('/uploads/images/a.webp'), '/uploads/images/a.webp')
  assert.equal(chatMediaUrl('https://evil.example/x.png'), null)
  assert.equal(chatMediaUrl('/uploads/../.env'), null)
  assert.equal(chatMediaUrl('//evil.example/uploads/x'), null)
  assert.equal(chatMediaUrl('/uploads/a b.png'), null)
  assert.equal(chatMediaUrl(undefined), null)
})

test('after: an ISO time, else nothing', () => {
  assert.equal(chatAfter('2026-12-10T10:00:00.000Z')?.toISOString(), '2026-12-10T10:00:00.000Z')
  assert.equal(chatAfter('nonsense'), null)
  assert.equal(chatAfter(null), null)
})

test('a message goes out as mine or theirs, with no internal fields', () => {
  const at = new Date('2026-12-10T10:00:00Z')
  assert.deepEqual(
    chatMessageJson({ id: 'm1', direction: 'IN', content: 'hello', mediaUrl: null, mediaType: null, createdAt: at, externalId: 'x', status: 'SENT' }),
    { id: 'm1', fromMe: true, text: 'hello', mediaUrl: null, mediaType: null, createdAt: '2026-12-10T10:00:00.000Z' },
  )
  assert.equal(chatMessageJson({ id: 'm2', direction: 'OUT', content: '', mediaUrl: '/uploads/a.png', mediaType: 'image', createdAt: at }).fromMe, false)
})

test('the reply push says what was sent', () => {
  assert.equal(replyPushBody('Your order ships today'), 'Your order ships today')
  assert.equal(replyPushBody(''), 'Sent you a photo')
  assert.equal(replyPushBody('y'.repeat(300)).length, 140)
})

test('only ordinary photo files, never an SVG or other type', () => {
  for (const ok of ['/uploads/a.webp', '/uploads/images/b.JPG', '/uploads/c.jpeg', '/uploads/d.png', '/uploads/e.gif']) {
    assert.equal(chatMediaUrl(ok), ok, ok)
  }
  for (const bad of ['/uploads/x.svg', '/uploads/x.html', '/uploads/x.bin', '/uploads/x', '/uploads/x.svg.png/../y.svg']) {
    assert.equal(chatMediaUrl(bad), null, bad)
  }
})
