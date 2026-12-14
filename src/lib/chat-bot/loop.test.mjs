import { test } from 'node:test'
import assert from 'node:assert/strict'
import { converse, BotFailed, MAX_TURNS, MAX_REPLY_CHARS } from './loop.ts'

const U = { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 }
const ctx = { conversationId: 'c1', platform: 'APP', userId: 'u1', phone: null }
const turns = [{ role: 'user', content: 'hi' }]
const text = (t) => ({ type: 'text', text: t })
const use = (id, name, input) => ({ type: 'tool_use', id, name, input })
const end = (t) => ({ content: [text(t)], stop_reason: 'end_turn', usage: U })
const tools_ = (content) => ({ content, stop_reason: 'tool_use', usage: U })

// scripted ask: returns responses in order, records a snapshot of each request
function script(responses) {
  const requests = []
  let i = 0
  const ask = async (req) => {
    requests.push({ ...req, messages: [...req.messages] })
    if (i >= responses.length) throw new Error('ask called too many times')
    return responses[i++]
  }
  return { ask, requests }
}
function tool(name, run) {
  return { name, description: name, input_schema: {}, run }
}
const ok = async () => ({ ok: true })
const handOverTool = tool('hand_over', ok)
const showTool = tool('show_products', ok)
const repliesTool = tool('suggest_replies', ok)

test('end_turn with one text block', async () => {
  const { ask, requests } = script([end('Hello there')])
  const r = await converse(ask, [], 'SYS', turns, ctx)
  assert.equal(r.text, 'Hello there')
  assert.equal(r.handOver, null)
  assert.equal(r.meta, null)
  assert.deepEqual(r.usage, [U])
  assert.equal(requests[0].system, 'SYS')
  assert.deepEqual(requests[0].messages, turns)
})

test('tool_use then end_turn passes input, ctx and results back', async () => {
  const seen = []
  const t = tool('lookup', async (input, c) => { seen.push([input, c]); return { found: 1 } })
  const first = [{ type: 'thinking', thinking: 'hmm', signature: 's' }, use('t1', 'lookup', { q: 'rice' })]
  const { ask, requests } = script([tools_(first), end('Done')])
  const r = await converse(ask, [t], 'S', turns, ctx)
  assert.equal(r.text, 'Done')
  assert.deepEqual(seen, [[{ q: 'rice' }, ctx]])
  assert.equal(r.usage.length, 2)
  const msgs = requests[1].messages
  assert.equal(msgs.length, 3)
  assert.equal(msgs[1].role, 'assistant')
  assert.equal(msgs[1].content, first)
  assert.ok(msgs[1].content.some((b) => b.type === 'thinking'))
  assert.equal(msgs[2].role, 'user')
  assert.deepEqual(msgs[2].content, [
    { type: 'tool_result', tool_use_id: 't1', content: JSON.stringify({ found: 1 }) },
  ])
})

test('two tool_use blocks run and answer in one user message', async () => {
  const ran = []
  const t = tool('lookup', async (input) => { ran.push(input.n); return { n: input.n } })
  const { ask, requests } = script([
    tools_([use('a', 'lookup', { n: 1 }), use('b', 'lookup', { n: 2 })]),
    end('ok'),
  ])
  await converse(ask, [t], 'S', turns, ctx)
  assert.deepEqual(ran, [1, 2])
  const msgs = requests[1].messages
  assert.equal(msgs.length, 3)
  assert.deepEqual(msgs[2].content.map((b) => b.tool_use_id), ['a', 'b'])
})

test('a throwing tool gives is_error and the loop continues', async () => {
  const t = tool('boom', async () => { throw new Error('nope') })
  const { ask, requests } = script([tools_([use('x', 'boom', {})]), end('sorry')])
  const r = await converse(ask, [t], 'S', turns, ctx)
  assert.equal(r.text, 'sorry')
  const block = requests[1].messages[2].content[0]
  assert.equal(block.is_error, true)
  assert.equal(block.tool_use_id, 'x')
})

test('an unknown tool gives is_error', async () => {
  const { ask, requests } = script([tools_([use('x', 'ghost', {})]), end('hm')])
  await converse(ask, [], 'S', turns, ctx)
  assert.equal(requests[1].messages[2].content[0].is_error, true)
})

test('hand_over stops without another ask', async () => {
  const { ask, requests } = script([
    tools_([text('one moment'), use('h', 'hand_over', { reason: 'refund request' })]),
  ])
  const r = await converse(ask, [handOverTool], 'S', turns, ctx)
  assert.equal(r.handOver, 'refund request')
  assert.equal(r.text, '')
  assert.equal(requests.length, 1)
  assert.equal(r.usage.length, 1)
})

test('hand_over wins over other tool calls in the same response', async () => {
  const other = tool('lookup', ok)
  const { ask, requests } = script([
    tools_([use('a', 'lookup', {}), use('h', 'hand_over', { reason: 'complaint' })]),
  ])
  const r = await converse(ask, [other, handOverTool], 'S', turns, ctx)
  assert.equal(r.handOver, 'complaint')
  assert.equal(requests.length, 1)
})

const product = (slug, extra = {}) => ({ slug, name: `Name ${slug}`, price: 100, image: `/i/${slug}.jpg`, url: `/products/${slug}`, ...extra })

test('show_products keeps the first 4 known slugs and drops unknown ones', async () => {
  const found = ['a', 'b', 'c', 'd', 'e'].map((s) => product(s))
  const search = tool('search_products', async () => found)
  const { ask } = script([
    tools_([use('s', 'search_products', { q: 'x' })]),
    tools_([use('p', 'show_products', { slugs: ['a', 'zzz', 'b', 'c', 'd', 'e'] })]),
    end('Here you go'),
  ])
  const r = await converse(ask, [search, showTool], 'S', turns, ctx)
  assert.deepEqual(r.meta, {
    products: ['a', 'b', 'c', 'd'].map((s) => ({
      slug: s, name: `Name ${s}`, price: 100, image: `/i/${s}.jpg`, url: `/products/${s}`,
    })),
  })
})

test('get_product results count, salePrice wins, missing image is null', async () => {
  const get = tool('get_product', async () => ({ slug: 'g', name: 'G', price: 100, salePrice: 80, url: '/products/g' }))
  const { ask } = script([
    tools_([use('s', 'get_product', { slug: 'g' })]),
    tools_([use('p', 'show_products', { slugs: ['g'] })]),
    end('ok'),
  ])
  const r = await converse(ask, [get, showTool], 'S', turns, ctx)
  assert.deepEqual(r.meta, {
    products: [{ slug: 'g', name: 'G', price: 80, image: null, url: '/products/g' }],
  })
})

test('suggest_replies keeps 3 options cut to 24 chars', async () => {
  const long = 'x'.repeat(40)
  const { ask } = script([
    tools_([use('r', 'suggest_replies', { options: ['one', long, 'three', 'four', 'five'] })]),
    end('ok'),
  ])
  const r = await converse(ask, [repliesTool], 'S', turns, ctx)
  assert.deepEqual(r.meta, { quickReplies: ['one', 'x'.repeat(24), 'three'] })
})

test('refusal throws BotFailed carrying usage', async () => {
  const { ask } = script([{ content: [], stop_reason: 'refusal', usage: U }])
  await assert.rejects(converse(ask, [], 'S', turns, ctx), (e) => {
    assert.ok(e instanceof BotFailed)
    assert.deepEqual(e.usage, [U])
    return true
  })
})

test('max_tokens throws BotFailed', async () => {
  const { ask } = script([{ content: [text('cut')], stop_reason: 'max_tokens', usage: U }])
  await assert.rejects(converse(ask, [], 'S', turns, ctx), BotFailed)
})

test('still tool_use on turn MAX_TURNS throws with every call counted', async () => {
  const t = tool('lookup', ok)
  const responses = Array.from({ length: MAX_TURNS + 2 }, (_, i) => tools_([use(`t${i}`, 'lookup', {})]))
  const { ask, requests } = script(responses)
  await assert.rejects(converse(ask, [t], 'S', turns, ctx), (e) => {
    assert.ok(e instanceof BotFailed)
    assert.equal(e.usage.length, MAX_TURNS)
    return true
  })
  assert.equal(requests.length, MAX_TURNS)
})

test('long final text is cut at the last sentence end', async () => {
  const sentence = 'This is a sentence. '
  const long = sentence.repeat(Math.ceil(2000 / sentence.length)).slice(0, 2000)
  const { ask } = script([end(long)])
  const r = await converse(ask, [], 'S', turns, ctx)
  assert.ok(r.text.length <= MAX_REPLY_CHARS)
  assert.ok(r.text.endsWith('.'))
  assert.ok(r.text.length > MAX_REPLY_CHARS - sentence.length)
})

test('sentence cut also honours ? ! and the danda', async () => {
  const body = 'a'.repeat(1400) + '। ' + 'b'.repeat(700)
  const { ask } = script([end(body)])
  const r = await converse(ask, [], 'S', turns, ctx)
  assert.equal(r.text, 'a'.repeat(1400) + '।')
})

test('no sentence end falls back to whitespace, then a hard cut', async () => {
  const words = ('word ').repeat(500)
  const a = await converse(script([end(words)]).ask, [], 'S', turns, ctx)
  assert.ok(a.text.length <= MAX_REPLY_CHARS)
  assert.ok(a.text.endsWith('word'))
  const b = await converse(script([end('z'.repeat(2000))]).ask, [], 'S', turns, ctx)
  assert.equal(b.text.length, MAX_REPLY_CHARS)
})

test('text blocks of the last response are concatenated', async () => {
  const { ask } = script([{ content: [text('Hel'), { type: 'thinking', thinking: 'x' }, text('lo')], stop_reason: 'end_turn', usage: U }])
  const r = await converse(ask, [], 'S', turns, ctx)
  assert.equal(r.text, 'Hello')
})
