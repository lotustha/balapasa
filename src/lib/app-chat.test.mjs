import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chatText, chatMediaUrl, chatAfter, chatMessageJson, CHAT_MAX_CHARS, replyPushBody, chatMeta, WEB_PLATFORM, botTyping, BOT_TYPING_MS } from './app-chat.ts'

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
    { id: 'm1', fromMe: true, text: 'hello', mediaUrl: null, mediaType: null, createdAt: '2026-12-10T10:00:00.000Z', sender: 'me', meta: null },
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

test('who sent a message: me, bot or staff (old rows without a label are staff)', () => {
  const at = new Date('2026-12-10T10:00:00Z')
  const row = { id: 'm', content: 'x', mediaUrl: null, mediaType: null, createdAt: at }
  assert.equal(chatMessageJson({ ...row, direction: 'IN' }).sender, 'me')
  assert.equal(chatMessageJson({ ...row, direction: 'OUT', sender: 'BOT' }).sender, 'bot')
  assert.equal(chatMessageJson({ ...row, direction: 'OUT', sender: 'STAFF' }).sender, 'staff')
  assert.equal(chatMessageJson({ ...row, direction: 'OUT', sender: null }).sender, 'staff')
  const m = chatMessageJson({ ...row, direction: 'OUT', sender: 'BOT', meta: { quickReplies: ['a'] } })
  assert.deepEqual(m.meta, { quickReplies: ['a'] })
  assert.equal(WEB_PLATFORM, 'WEB')
})

test('meta keeps only well-formed products and quick replies', () => {
  const p = (n) => ({ slug: 's' + n, name: 'N' + n, price: n, image: null, url: '/p/' + n })
  const out = chatMeta({ junk: 1, products: [1, 2, 3, 4, 5].map(p), quickReplies: ['a', 'b', 'c', 'd', 7] })
  assert.equal(out.products.length, 4)
  assert.deepEqual(out.quickReplies, ['a', 'b', 'c'])
  assert.equal('junk' in out, false)
  assert.deepEqual(chatMeta({ products: [{ slug: 's', name: 'n', price: Infinity, url: '/u' }, { slug: 's', name: 'n', price: 1 }, p(9)] }).products, [p(9)])
  for (const bad of ['x', [], null, undefined, {}, { other: 1 }, { products: [], quickReplies: [] }]) assert.equal(chatMeta(bad), null)
})

test('a message client id is optional, short and url-safe; anything else is refused', async () => {
  const { chatClientId } = await import('./app-chat.ts')
  assert.equal(chatClientId(undefined), null)
  assert.equal(chatClientId(null), null)
  assert.equal(chatClientId('Ab3_-xYz9QwErTyUiOpAsD'), 'Ab3_-xYz9QwErTyUiOpAsD')
  assert.equal(chatClientId('a'.repeat(64)), 'a'.repeat(64))
  for (const bad of ['', 'short', 'a'.repeat(65), 'has space here', 'slash/es/are/out', 'dots.are.out.too', 42, {}, ['abcdefgh']]) {
    assert.equal(chatClientId(bad), 'invalid', JSON.stringify(bad))
  }
})

test('the client id is echoed on a message that has one, and the shape is unchanged without', () => {
  const at = new Date('2026-12-10T10:00:00Z')
  const row = { id: 'm1', direction: 'IN', content: 'hi', mediaUrl: null, mediaType: null, createdAt: at }
  assert.equal(chatMessageJson({ ...row, clientId: 'FAKEclient01' }).clientId, 'FAKEclient01')
  assert.equal('clientId' in chatMessageJson(row), false)
  assert.equal('clientId' in chatMessageJson({ ...row, clientId: null }), false)
})

test('a unique-index conflict is told from other errors', async () => {
  const { isUniqueConflict } = await import('./app-chat.ts')
  assert.equal(isUniqueConflict({ code: 'P2002' }), true)
  assert.equal(isUniqueConflict(Object.assign(new Error('x'), { code: 'P2002' })), true)
  for (const other of [{ code: 'P2025' }, new Error('P2002'), null, undefined, 'P2002']) assert.equal(isUniqueConflict(other), false)
})

test('the bot shows as typing only while a recent reply is owed in a bot chat', () => {
  const now = new Date('2026-12-15T12:00:00Z')
  const ago = ms => new Date(now.getTime() - ms)
  assert.equal(botTyping({ botState: 'BOT', botPendingAt: ago(3_000) }, now), true)
  assert.equal(botTyping({ botState: 'BOT', botPendingAt: null }, now), false)
  assert.equal(botTyping({ botState: 'HUMAN', botPendingAt: ago(3_000) }, now), false)
  // A failed run leaves the mark for the cron: no dots forever.
  assert.equal(botTyping({ botState: 'BOT', botPendingAt: ago(BOT_TYPING_MS) }, now), false)
  // A server clock a little ahead still counts.
  assert.equal(botTyping({ botState: 'BOT', botPendingAt: ago(-2_000) }, now), true)
})

test('meta: an order summary keeps only a four-digit code, an order only a code and a /track link', () => {
  assert.deepEqual(chatMeta({ orderSummary: { code: '4821', total: 1 } }), { orderSummary: { code: '4821' } })
  for (const bad of [{ code: '48211' }, { code: 4821 }, { code: 'abcd' }, null, 'x']) assert.equal(chatMeta({ orderSummary: bad }), null)
  assert.deepEqual(chatMeta({ order: { code: 'BLP-AIRP-0001', url: '/track?code=BLP-AIRP-0001' } }), { order: { code: 'BLP-AIRP-0001', url: '/track?code=BLP-AIRP-0001' } })
  for (const bad of [{ code: 'BLP-1', url: 'https://evil.example/track' }, { code: 'BLP-1', url: '//evil.example' }, { code: 'blp 1', url: '/track' }, { code: 'BLP-1', url: '/admin' }, { code: 'BLP-1', url: '/track"onclick=' }]) {
    assert.equal(chatMeta({ order: bad }), null, JSON.stringify(bad))
  }
})
