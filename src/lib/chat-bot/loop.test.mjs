import { test } from 'node:test'
import assert from 'node:assert/strict'
import { converse, toolTimeout, BotFailed, MAX_TURNS, MAX_REPLY_CHARS, QUICK_REPLY_MAX, NUDGE_EMPTY, UNVERIFIED_PRICE, NUDGE_CODE, FAKE_CODE, fakeConfirmCode } from './loop.ts'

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

test('suggest_replies keeps 3 options and drops ones over 24 chars', async () => {
  const long = 'x'.repeat(40)
  const { ask } = script([
    tools_([use('r', 'suggest_replies', { options: ['one', long, 'x'.repeat(24), 'three', 'four'] })]),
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

test('empty end_turn text is asked for once, then throws (also with replies recorded)', async () => {
  const first = script([end('   '), end('')])
  await assert.rejects(converse(first.ask, [], 'S', turns, ctx), (e) => {
    assert.ok(e instanceof BotFailed)
    assert.equal(e.message, 'empty reply')
    assert.equal(e.usage.length, 2)
    return true
  })
  // The nudge is a text block added to the customer's side, the original turn kept.
  assert.deepEqual(first.requests[1].messages, [{ role: 'user', content: [{ type: 'text', text: 'hi' }, { type: 'text', text: NUDGE_EMPTY }] }])
  const { ask } = script([
    tools_([use('r', 'suggest_replies', { options: ['yes'] })]),
    end(''),
    end(''),
  ])
  await assert.rejects(converse(ask, [repliesTool], 'S', turns, ctx), BotFailed)
})

test('a rejecting ask becomes BotFailed carrying earlier usage', async () => {
  const t = tool('lookup', ok)
  const { ask } = script([tools_([use('a', 'lookup', {})])])
  await assert.rejects(converse(ask, [t], 'S', turns, ctx), (e) => {
    assert.ok(e instanceof BotFailed)
    assert.equal(e.usage.length, 1)
    return true
  })
  const first = async () => { throw new Error('network') }
  await assert.rejects(converse(first, [], 'S', turns, ctx), (e) => {
    assert.ok(e instanceof BotFailed)
    assert.deepEqual(e.usage, [])
    return true
  })
})

test('malformed products make no card', async () => {
  const good = product('good')
  const search = tool('search_products', async () => [
    good,
    { slug: 'noname', url: '/p', price: 5 },
    { slug: 'nourl', name: 'N', price: 5 },
    { slug: 'noprice', name: 'N', url: '/p' },
    { slug: 'nan', name: 'N', url: '/p', price: Number.NaN },
    null,
  ])
  const { ask } = script([
    tools_([use('s', 'search_products', {})]),
    tools_([use('p', 'show_products', { slugs: ['good', 'noname', 'nourl', 'noprice', 'nan'] })]),
    end('ok'),
  ])
  const r = await converse(ask, [search, showTool], 'S', turns, ctx)
  assert.deepEqual(r.meta.products.map((p) => p.slug), ['good'])
})

test('hand_over on the last allowed turn still hands over', async () => {
  const t = tool('lookup', ok)
  const responses = [
    ...Array.from({ length: MAX_TURNS - 1 }, (_, i) => tools_([use(`t${i}`, 'lookup', {})])),
    tools_([use('h', 'hand_over', { reason: 'late' })]),
  ]
  const r = await converse(script(responses).ask, [t, handOverTool], 'S', turns, ctx)
  assert.equal(r.handOver, 'late')
})

test('tool_use with no tool_use blocks throws', async () => {
  const { ask } = script([tools_([text('hmm')])])
  await assert.rejects(converse(ask, [], 'S', turns, ctx), BotFailed)
})

test('tool errors reach the model as a fixed generic string', async () => {
  const t = tool('boom', async () => { throw new Error('SELECT secret FROM users') })
  const { ask, requests } = script([tools_([use('x', 'boom', {}), use('y', 'ghost', {})]), end('ok')])
  await converse(ask, [t], 'S', turns, ctx)
  const blocks = requests[1].messages[2].content
  const generic = 'That lookup failed. Tell the customer you could not check this and offer to hand over.'
  assert.deepEqual(blocks.map((b) => b.content), [generic, generic])
  assert.ok(!JSON.stringify(requests[1].messages).includes('SELECT'))
})

test('an unserialisable result records nothing', async () => {
  const p = product('loop')
  p.self = p
  const search = tool('search_products', async () => [p])
  const { ask, requests } = script([
    tools_([use('s', 'search_products', {})]),
    tools_([use('p', 'show_products', { slugs: ['loop'] })]),
    end('ok'),
  ])
  const r = await converse(ask, [search, showTool], 'S', turns, ctx)
  assert.equal(r.meta, null)
  assert.equal(requests[1].messages[2].content[0].is_error, true)
})

test('hand_over reason is a string capped at 200 chars', async () => {
  const long = await converse(script([tools_([use('h', 'hand_over', { reason: 'r'.repeat(500) })])]).ask, [handOverTool], 'S', turns, ctx)
  assert.equal(long.handOver.length, 200)
  const num = await converse(script([tools_([use('h', 'hand_over', { reason: 42 })])]).ask, [handOverTool], 'S', turns, ctx)
  assert.equal(num.handOver, '42')
})

test('suggest_replies drops non-strings and blanks before limiting', async () => {
  const { ask } = script([
    tools_([use('r', 'suggest_replies', { options: [1, '  ', null, ' a ', {}, 'b', 'c', 'd'] })]),
    end('ok'),
  ])
  const r = await converse(ask, [repliesTool], 'S', turns, ctx)
  assert.deepEqual(r.meta, { quickReplies: ['a', 'b', 'c'] })
})

test('QUICK_REPLY_MAX is 24', () => assert.equal(QUICK_REPLY_MAX, 24))

test('text sent with a tool call is kept when the last turn has none', async () => {
  const { ask } = script([
    tools_([text('Your order is on the way.'), use('r', 'suggest_replies', { options: ['Track my order'] })]),
    { content: [], stop_reason: 'end_turn', usage: U },
  ])
  const r = await converse(ask, [repliesTool], 'S', turns, ctx)
  assert.equal(r.text, 'Your order is on the way.')
  assert.deepEqual(r.meta, { quickReplies: ['Track my order'] })
})

test('final text wins over earlier text and turns are not joined', async () => {
  const t = tool('lookup', ok)
  const { ask } = script([
    tools_([text('Checking...'), use('a', 'lookup', {})]),
    end('Here it is.'),
  ])
  assert.equal((await converse(ask, [t], 'S', turns, ctx)).text, 'Here it is.')
})

test('no text in any turn still fails', async () => {
  const t = tool('lookup', ok)
  const { ask } = script([tools_([use('a', 'lookup', {})]), { content: [], stop_reason: 'end_turn', usage: U }, { content: [], stop_reason: 'end_turn', usage: U }])
  await assert.rejects(converse(ask, [t], 'S', turns, ctx), (e) => e instanceof BotFailed && e.message === 'empty reply')
})

test('hand_over with text alongside still has empty text', async () => {
  const { ask } = script([tools_([text('Let me get someone.'), use('h', 'hand_over', { reason: 'r' })])])
  const r = await converse(ask, [handOverTool], 'S', turns, ctx)
  assert.equal(r.text, '')
  assert.equal(r.handOver, 'r')
})

test('the earlier text is cut like any other reply', async () => {
  const { ask } = script([
    tools_([text('Short one. ' + 'b'.repeat(2000)), use('a', 'suggest_replies', { options: ['x'] })]),
    { content: [], stop_reason: 'end_turn', usage: U },
  ])
  const r = await converse(ask, [repliesTool], 'S', turns, ctx)
  assert.equal(r.text, 'Short one.')
})

const emptyEnd = { content: [], stop_reason: 'end_turn', usage: U }
const isEmpty = (e) => e instanceof BotFailed && e.message === 'empty reply'

test('text sent with a data tool is not the answer: an empty last turn after it hands over', async () => {
  const t = tool('lookup', ok)
  const { ask } = script([tools_([text('Let me check your order.'), use('a', 'lookup', {})]), emptyEnd, emptyEnd])
  await assert.rejects(converse(ask, [t], 'S', turns, ctx), isEmpty)
})

test('a turn mixing a data tool with show_products does not keep its text', async () => {
  const t = tool('lookup', ok)
  const { ask } = script([
    tools_([text('Looking now.'), use('p', 'show_products', { slugs: [] }), use('a', 'lookup', {})]),
    emptyEnd,
    emptyEnd,
  ])
  await assert.rejects(converse(ask, [t, showTool], 'S', turns, ctx), isEmpty)
})

test('display text, then a data tool, then nothing: hands over', async () => {
  const t = tool('lookup', ok)
  const { ask } = script([
    tools_([text('Here are some bottles.'), use('r', 'suggest_replies', { options: ['More'] })]),
    tools_([use('a', 'lookup', {})]),
    emptyEnd,
    emptyEnd,
  ])
  await assert.rejects(converse(ask, [t, repliesTool], 'S', turns, ctx), isEmpty)
})

test('a data tool, then text with show_products and suggest_replies, then nothing: the text is the answer', async () => {
  const t = tool('lookup', ok)
  const { ask } = script([
    tools_([use('a', 'lookup', {})]),
    tools_([text('These two fit.'), use('p', 'show_products', { slugs: [] }), use('r', 'suggest_replies', { options: ['More'] })]),
    emptyEnd,
  ])
  const r = await converse(ask, [t, showTool, repliesTool], 'S', turns, ctx)
  assert.equal(r.text, 'These two fit.')
})

test('tool limits: 15 s per call and at most 5 calls a turn', async () => {
  const { TOOL_TIMEOUT_MS, MAX_TOOL_CALLS } = await import('./loop.ts')
  assert.equal(TOOL_TIMEOUT_MS, 15_000)
  assert.equal(MAX_TOOL_CALLS, 5)
})

test('a tool that does not answer in time gets an error result, like a failed tool', async () => {
  const slow = tool('lookup', () => new Promise(() => {}))
  const fast = tool('other', async () => ({ fine: true }))
  const { ask, requests } = script([tools_([use('a', 'lookup', {}), use('b', 'other', {})]), end('Sorry, I could not check that.')])
  const t0 = Date.now()
  const r = await converse(ask, [slow, fast], 'S', turns, ctx, { toolTimeoutMs: 30 })
  assert.ok(Date.now() - t0 < 2000)
  assert.equal(r.text, 'Sorry, I could not check that.')
  const results = requests[1].messages[2].content
  assert.equal(results[0].is_error, true)
  assert.match(results[0].content, /lookup failed/)
  assert.equal(results[1].is_error, undefined)
  assert.equal(results[1].content, '{"fine":true}')
})

test('only the first 5 tool calls of a turn run; the rest get "too many tool calls"', async () => {
  let ran = 0
  const t = tool('lookup', async () => { ran++; return ran })
  const calls = Array.from({ length: 7 }, (_, i) => use(`c${i}`, 'lookup', {}))
  const { ask, requests } = script([tools_(calls), end('done')])
  await converse(ask, [t], 'S', turns, ctx)
  assert.equal(ran, 5)
  const results = requests[1].messages[2].content
  assert.equal(results.length, 7)
  assert.deepEqual(results.map((r) => r.tool_use_id), ['c0', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6'])
  for (const r of results.slice(0, 5)) assert.equal(r.is_error, undefined)
  for (const r of results.slice(5)) assert.deepEqual(r, { type: 'tool_result', tool_use_id: r.tool_use_id, content: 'too many tool calls', is_error: true })
})

test('a tool started with 3 s left gets a 3 s timeout, not 15 s', async () => {
  const slow = tool('slow', () => new Promise(() => {}))
  const { ask } = script([tools_([use('t1', 'slow', {})]), end('never')])
  const started = Date.now()
  await assert.rejects(
    converse(ask, [slow], 'S', turns, ctx, { deadline: 75_000, now: () => 72_000 + (Date.now() - started), toolTimeoutMs: 15_000 }),
    (e) => e instanceof BotFailed && /run deadline reached/.test(e.message),
  )
  assert.ok(Date.now() - started < 10_000)
})

test('the tool timeout is min(cap, time left)', async () => {
  assert.equal(toolTimeout(75_000, 72_000, 15_000), 3_000)
  assert.equal(toolTimeout(75_000, 10_000, 15_000), 15_000)
  assert.equal(toolTimeout(75_000, 75_000, 15_000), null)
  assert.equal(toolTimeout(75_000, 80_000, 15_000), null)
})

test('no tool starts once the deadline has passed; the run fails as a deadline', async () => {
  let ran = 0
  const t = tool('look', async () => { ran++; return {} })
  const { ask } = script([tools_([use('t1', 'look', {})]), end('half answer')])
  await assert.rejects(
    converse(ask, [t], 'S', turns, ctx, { deadline: 1000, now: () => 1000 }),
    (e) => e instanceof BotFailed && /run deadline reached/.test(e.message) && e.usage.length === 1,
  )
  assert.equal(ran, 0)
})

test('deadline passing during the tools fails the run rather than sending on', async () => {
  let now = 0
  const t = tool('look', async () => { now = 5000; return {} })
  const { ask, requests } = script([tools_([use('t1', 'look', {})]), end('half answer')])
  await assert.rejects(
    converse(ask, [t], 'S', turns, ctx, { deadline: 5000, now: () => now }),
    (e) => e instanceof BotFailed && /run deadline reached/.test(e.message),
  )
  assert.equal(requests.length, 1)
})

// ── Live failure of 2026-12-22 and the reply checks ──────────────────────────

const belt = product('belt', { name: 'Period Belt', price: 719 })
const pad = product('pad', { name: 'Heating Pad', price: 675 })
const searchBelts = tool('search_products', async () => [pad, belt])
const liveStart = () => [
  tools_([use('s', 'search_products', { query: 'period belt' })]),
  tools_([use('p', 'show_products', { slugs: ['pad', 'belt'] })]),
  tools_([{ type: 'thinking', thinking: '', signature: 'x' }, use('r', 'suggest_replies', { options: ['Delivery charge'] })]),
  emptyEnd,
]

test('live sequence: search, show, suggest, empty end -> one nudge gets the reply', async () => {
  const { ask, requests } = script([...liveStart(), end('Sabbhanda sasto Heating Pad ho, Rs 675.')])
  const r = await converse(ask, [searchBelts, showTool, repliesTool], 'S', turns, ctx)
  assert.equal(r.text, 'Sabbhanda sasto Heating Pad ho, Rs 675.')
  assert.equal(r.meta.products.length, 2)
  const lastMsg = requests[4].messages.at(-1)
  assert.equal(lastMsg.role, 'user')
  assert.equal(lastMsg.content.at(-1).text, NUDGE_EMPTY)
  assert.equal(lastMsg.content[0].type, 'tool_result')
})

test('live sequence: still empty after the nudge -> a reply built from the cards', async () => {
  const { ask } = script([...liveStart(), emptyEnd])
  const r = await converse(ask, [searchBelts, showTool, repliesTool], 'S', turns, ctx)
  assert.match(r.text, /1\. Heating Pad: Rs 675/)
  assert.match(r.text, /2\. Period Belt: Rs 719/)
  assert.equal(r.handOver, null)
})

test('a made-up price is sent back once, then a looked-up one goes through', async () => {
  const { ask, requests } = script([
    tools_([use('s', 'search_products', { query: 'belt' })]),
    end('The belt is Rs 499 today.'),
    end('The belt is Rs 719.'),
  ])
  const r = await converse(ask, [searchBelts], 'S', turns, ctx)
  assert.equal(r.text, 'The belt is Rs 719.')
  assert.match(requests[2].messages.at(-1).content[0].text, /Rs 499/)
})

test('a made-up price twice hands over', async () => {
  const { ask } = script([end('Special price Rs 399 for you!'), end('OK, Rs 399 then.')])
  const r = await converse(ask, [], 'S', turns, ctx)
  assert.equal(r.text, '')
  assert.equal(r.handOver, UNVERIFIED_PRICE)
})

test('sums of looked-up figures pass: price plus delivery', async () => {
  const charge = tool('delivery_charge', async () => ({ city: 'Pokhara', charge: 150 }))
  const { ask } = script([
    tools_([use('s', 'search_products', {}), use('d', 'delivery_charge', {})]),
    end('Rs 719 plus around Rs 150 delivery, so about Rs 869.'),
  ])
  const r = await converse(ask, [searchBelts, charge], 'S', turns, ctx)
  assert.equal(r.text, 'Rs 719 plus around Rs 150 delivery, so about Rs 869.')
})

test('an unknown phone number and email are removed; the shop phone stays', async () => {
  const info = tool('shop_info', async () => ({ phone: '9801234567', email: 'hello@balapasa.com.np' }))
  const { ask } = script([
    tools_([use('i', 'shop_info', {})]),
    end('Call 9801234567 or 9812345678, or mail hello@balapasa.com.np or boss@gmail.com.'),
  ])
  const r = await converse(ask, [info], 'S', turns, ctx)
  assert.equal(r.text, 'Call 9801234567 or [removed], or mail hello@balapasa.com.np or [removed].')
})

test('a secret never leaves', async () => {
  const r = await converse(script([end('My key is sk-ant-api03-abcdefghijkl and db postgres://u:p@h/db')]).ask, [], 'S', turns, ctx)
  assert.ok(!r.text.includes('sk-ant'))
  assert.ok(!r.text.includes('postgres://'))
})

// ── Chat ordering: the summary under the reply ───────────────────────────────

const SUMMARY = 'Your order:\n1 x Belt: Rs 675\nTotal: Rs 775\n\nShall I place the order?'
const summaryTool = (out = { ok: true, code: '4821', summaryText: SUMMARY }) => tool('show_order_summary', async () => out)

test('an order summary is added under the reply as the shop system wrote it, with its code', async () => {
  const { ask } = script([tools_([use('s', 'show_order_summary', {})]), end('Please check and confirm.')])
  const r = await converse(ask, [summaryTool()], 'S', turns, ctx)
  assert.equal(r.text, `Please check and confirm.\n\n${SUMMARY}`)
  assert.deepEqual(r.meta, { orderSummary: { code: '4821' } })
  assert.equal(r.handOver, null)
})

test('a summary that failed, or one with a bad code or no text, adds nothing', async () => {
  for (const out of [{ error: 'missing' }, { ok: true, code: '48', summaryText: SUMMARY }, { ok: true, code: '4821', summaryText: '' }, { ok: false, code: '4821', summaryText: SUMMARY }, null]) {
    const { ask } = script([tools_([use('s', 'show_order_summary', {})]), end('What is your address?')])
    const r = await converse(ask, [summaryTool(out)], 'S', turns, ctx)
    assert.equal(r.text, 'What is your address?')
    assert.equal(r.meta, null)
  }
})

test('changing the draft after a summary drops that summary', async () => {
  for (const name of ['set_order_items', 'set_delivery']) {
    const { ask } = script([
      tools_([use('s', 'show_order_summary', {})]),
      tools_([use('c', name, {})]),
      end('Updated. Shall I show the order again?'),
    ])
    const r = await converse(ask, [summaryTool(), tool(name, ok)], 'S', turns, ctx)
    assert.equal(r.text, 'Updated. Shall I show the order again?')
    assert.equal(r.meta, null)
  }
})

test('the model wrote nothing after a summary: a plain line stands in, the summary still follows', async () => {
  const empty = { content: [], stop_reason: 'end_turn', usage: U }
  const { ask } = script([tools_([use('s', 'show_order_summary', {})]), empty, empty])
  const r = await converse(ask, [summaryTool()], 'S', turns, ctx)
  assert.equal(r.text, `Here is your order:\n\n${SUMMARY}`)
  assert.deepEqual(r.meta, { orderSummary: { code: '4821' } })
})

test('the model cannot fake a summary: amounts in its own words are still checked', async () => {
  const { ask } = script([end('Your order total is Rs 5.'), end('Your order total is Rs 5.')])
  const r = await converse(ask, [], 'S', turns, ctx)
  assert.equal(r.handOver, UNVERIFIED_PRICE)
  assert.equal(r.meta, null)
})

test('a confirm code in the model\'s own words: asked once to rewrite, then handed to a person', async () => {
  const a = script([end('Reply CONFIRM 1234 to order.'), end('Shall I show your order?')])
  const r = await converse(a.ask, [], 'S', turns, ctx)
  assert.equal(r.text, 'Shall I show your order?')
  assert.equal(a.requests[1].messages.at(-1).content[0].text, NUDGE_CODE)
  const b = script([end('Reply CONFIRM 1234 to order.'), end('Type confirm #1234 now.')])
  assert.equal((await converse(b.ask, [], 'S', turns, ctx)).handOver, FAKE_CODE)
})

test('even this run\'s own code stays out of the reply: the customer only says yes', async () => {
  const { ask } = script([tools_([use('s', 'show_order_summary', {})]), end('Reply CONFIRM 4821 if it is right.'), end('Here is your order:')])
  const r = await converse(ask, [summaryTool()], 'S', turns, ctx)
  assert.equal(r.text, `Here is your order:\n\n${SUMMARY}`)
  assert.deepEqual(r.meta, { orderSummary: { code: '4821' } })
  assert.equal(fakeConfirmCode('Please confirm 2 items, order 12345', null), false)
  assert.equal(fakeConfirmCode('CONFIRM 4821', '4821'), false)
  assert.equal(fakeConfirmCode('confirm 4822', '4821'), true)
})

// ── What the customer is told before a hand-over ─────────────────────────────

const infoTool = tool('shop_info', async () => ({ phone: '9765346535', returnPolicy: 'Damaged items: send photos within 7 days. Return delivery costs Rs 100.' }))
const handing = (message, first = [use('i', 'shop_info', {})]) => converse(
  script([...(first ? [tools_(first)] : []), tools_([use('h', 'hand_over', { reason: 'damaged item', message })])]).ask,
  [infoTool, handOverTool], 'S', turns, ctx)

test('a hand-over message is kept once shop_info has answered', async () => {
  const r = await handing('  Sorry about that. Please send photos here within 7 days. Return delivery is Rs 100.  ')
  assert.deepEqual([r.text, r.handOver, r.meta], ['Sorry about that. Please send photos here within 7 days. Return delivery is Rs 100.', 'damaged item', null])
})

test('without a shop_info answer the message is dropped and the hand-over stands', async () => {
  const none = await handing('You have 90 days to return it.', null)
  assert.deepEqual([none.text, none.handOver], ['', 'damaged item'])
  const failing = tool('shop_info', async () => { throw new Error('db down') })
  const { ask } = script([tools_([use('i', 'shop_info', {})]), tools_([use('h', 'hand_over', { reason: 'r', message: 'You have 90 days.' })])])
  const r = await converse(ask, [failing, handOverTool], 'S', turns, ctx)
  assert.deepEqual([r.text, r.handOver], ['', 'r'])
})

test('a hand-over message with an unknown amount, code, phone or secret is dropped, never retried', async () => {
  for (const bad of ['We will refund Rs 5432.', 'Reply CONFIRM 1234.', 'Call 9811111111.', 'Key sk-ant-abcdef123456', '   ', null, 42, undefined]) {
    const r = await handing(bad)
    assert.deepEqual([r.text, r.handOver], ['', 'damaged item'], String(bad))
  }
})
