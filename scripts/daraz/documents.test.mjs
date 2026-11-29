import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DOC_TYPE, CHUNK_ITEMS, WEB_DELAYS, BUSY_COOL_OFF_MS, MAX_CALLS, MAX_NOTES, SEPARATOR,
  chunkOrders, decodeDocument, tidy, needsDarazScript, containsToken, found, failureKind, newBudget,
  fetchDocument, fetchDocuments, fetchWithToken, fetchJob,
} from './documents.mjs'

// Every fragment here is invented. Real labels carry a customer's details and never come into the repository.
const ok = html => ({ data: { document: { file: Buffer.from(html).toString('base64'), mime_type: 'text/html' } } })
const frag = id => `<div class="cn-html-body">Tracking Number:TRK-${id}</div>`

/** Orders o1..oN (or o<from>..), one item each: order oI has item id 100 + I and must contain TRK-oI. */
const orders = (n, from = 1) => Array.from({ length: n }, (_, i) => {
  const k = from + i
  return { orderId: `o${k}`, itemIds: [String(100 + k)], mustContain: [`TRK-o${k}`] }
})
const orderOfItem = itemId => `o${Number(itemId) - 100}`

/** A fake `get` that records (path, params, opts) and answers through answer(orderIds, callNumber). */
function fakeGet(answer = ids => ok(ids.map(frag).join(SEPARATOR))) {
  const calls = []
  const get = async (path, params, opts) => {
    calls.push({ path, params, opts })
    const itemIds = params.order_item_ids.slice(1, -1).split(',')
    return answer(itemIds.map(orderOfItem), calls.length)
  }
  return { get, calls }
}
const asked = call => call.params.order_item_ids.slice(1, -1).split(',').map(orderOfItem)

function fakeSleep() {
  const sleeps = []
  return { sleeps, sleep: async ms => { sleeps.push(ms) } }
}

const daraz = text => new Error(`Daraz /order/document/get: ${text}`)
const ids = list => list.map(o => o.orderId)

test('the constants are the ones the plan names', () => {
  assert.deepEqual(DOC_TYPE, { label: 'shippingLabel', invoice: 'invoice' })
  assert.equal(CHUNK_ITEMS, 20)
  assert.deepEqual(WEB_DELAYS, [1500, 3000])
  assert.equal(BUSY_COOL_OFF_MS, 5000)
  assert.equal(MAX_CALLS, 40)
  assert.equal(SEPARATOR, "\n<hr style='page-break-after: always;border-top: 3px dashed;'/>\n")
})

test('chunkOrders keeps whole orders together', () => {
  assert.deepEqual(chunkOrders(orders(45)).map(g => g.length), [20, 20, 5])
  assert.deepEqual(ids(chunkOrders(orders(45)).flat()), ids(orders(45)))

  const many = (orderId, n) => ({ orderId, itemIds: Array.from({ length: n }, (_, i) => String(i + 1)), mustContain: ['x'] })
  assert.deepEqual(chunkOrders([many('a', 15), many('b', 10)]).map(ids), [['a'], ['b']])
  assert.deepEqual(chunkOrders([many('a', 5), many('big', 30), many('c', 5)]).map(ids), [['a'], ['big'], ['c']])
  assert.deepEqual(chunkOrders([]), [])
})

test('fetchDocument asks for exactly the given ids, as text', async () => {
  const { get, calls } = fakeGet(() => ok('<div>x</div>'))
  const controller = new AbortController()
  await fetchDocument('T', 'label', ['11', '9007199254740993123'], { get, signal: controller.signal })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/order/document/get')
  assert.deepEqual(calls[0].params, { doc_type: 'shippingLabel', order_item_ids: '[11,9007199254740993123]' })
  assert.equal(calls[0].opts.accessToken, 'T')
  assert.equal(calls[0].opts.signal, controller.signal)
  assert.deepEqual(calls[0].opts.delays, WEB_DELAYS)

  await fetchDocument('T', 'invoice', ['11'], { get })
  assert.equal(calls[1].params.doc_type, 'invoice')
})

test('fetchDocument hands back the document decoded and tidied', async () => {
  const { get } = fakeGet(() => ok('<meta charset="utf-8"><script src="https://x/a.js"></script><div>x</div>'))
  assert.equal(await fetchDocument('T', 'label', ['11'], { get }), '<div>x</div>')
})

test('fetchDocument refuses an id that is not digits, without calling Daraz', async () => {
  const { get, calls } = fakeGet()
  for (const bad of [['11', '12]&x=['], ['1e3'], [' 11'], ['11\n'], [''], [11.5], []]) {
    await assert.rejects(fetchDocument('T', 'label', bad, { get }), /Not a Daraz item id/)
  }
  await assert.rejects(fetchDocument('T', 'receipt', ['11'], { get }), /Not a Daraz document/)
  assert.equal(calls.length, 0)
})

test('decodeDocument rejects an empty or non-HTML answer', () => {
  assert.equal(decodeDocument(ok('<div>ü</div>')), '<div>ü</div>')
  for (const empty of [undefined, {}, { data: {} }, { data: { document: {} } }, ok(''), ok('  \n ')]) {
    assert.throws(() => decodeDocument(empty), /no document/)
  }
  const pdf = { data: { document: { file: Buffer.from('%PDF-1.4').toString('base64'), mime_type: 'application/pdf' } } }
  assert.throws(() => decodeDocument(pdf), /not HTML/)
  assert.throws(() => decodeDocument({ data: { document: { file: 'PGI+' } } }), /not HTML/)
})

const BODY = '<div class="cn-html-body" style="width:115mm">Tracking Number:TRK-o1 <img src="https://x/b.png"></div>'

test('tidy removes scripts and base and leaves the rest byte for byte', () => {
  const out = tidy('<script src="https://x/a.js"></script><script defer src="https://x/b.js"></script><base href="//x">' + BODY)
  assert.equal(out, BODY)
  assert.ok(!/<script/i.test(out))

  assert.equal(tidy('<SCRIPT>\nvar a = "</div>" < 1\n</SCRIPT >' + BODY + '<BASE target=_blank />'), BODY)
  assert.equal(tidy(BODY), BODY)
  // Only the three tags by name: a longer name is another element.
  assert.equal(tidy('<basefont size=2><scripted>x</scripted>'), '<basefont size=2><scripted>x</scripted>')
})

const METAS = [
  '<meta http-equiv="refresh" content="0;url=//x">',
  '<meta http-equiv=refresh content=0;url=//x>',
  "<meta http-equiv='refresh' content='0;url=//x'>",
  '<META HTTP-EQUIV=Refresh CONTENT="0; URL=//x">',
  '<meta content="0;url=//x" http-equiv="refresh">',
  '<meta\nhttp-equiv="refresh"\ncontent="0;url=//x">',
  '<meta/http-equiv=refresh content=0;url=//x>',
  '<meta http-equiv="Content-Type" content="text/html; charset=utf-8" />',
]

test('tidy removes every meta tag, however it is written', () => {
  const [head, tail] = ['<div class="cn-html-body">Tracking ', 'Number:TRK-o1</div>']
  for (const meta of METAS) {
    const before = tidy(meta + head + tail)
    assert.ok(!/<meta/i.test(before), meta)
    assert.equal(before, head + tail, meta)

    const inside = tidy(head + meta + tail)
    assert.ok(!/<meta/i.test(inside), meta)
    assert.equal(inside, head + tail, meta)
  }
})

test('a meta tag left open at the end of a part is removed too', () => {
  assert.equal(tidy('<div>a</div><meta http-equiv=refresh content="0;url=//x"'), '<div>a</div>')
  assert.equal(tidy('<div>a</div><meta'), '<div>a</div>')
  assert.equal(tidy('<div>a</div><base href="//x"'), '<div>a</div>')

  const a = '<div>a</div><meta http-equiv=refresh content="0;url=//x"'
  const joined = tidy(a) + SEPARATOR + tidy('<div>b</div><META')
  assert.ok(!/<meta/i.test(joined))
  assert.equal(joined, '<div>a</div>' + SEPARATOR + '<div>b</div>')
})

test('taking one tag out never puts another together', () => {
  for (const html of [
    '<me<meta x>ta http-equiv=refresh content="0;url=//x"><div>a</div>',
    '<me<script></script>ta http-equiv=refresh content="0;url=//x"><div>a</div>',
    '<ba<meta>se href="//x"><div>a</div>',
    '<scr<base>ipt src="//x/a.js"></scr<meta>ipt><div>a</div>',
  ]) {
    const out = tidy(html)
    assert.ok(!/<(meta|base|script)/i.test(out), html)
    assert.equal(out, '<div>a</div>', html)
  }
})

test('a script that is never closed does not swallow what follows it', () => {
  const out = tidy('<div>a</div><script src="//x/a.js"><div>Tracking Number:TRK-o1</div>')
  assert.equal(out, '<div>a</div><div>Tracking Number:TRK-o1</div>')
  assert.equal(tidy('<div>a</div><script src="//x/a.js"'), '<div>a</div>')
})

test('needsDarazScript looks at the class token, not the substring', () => {
  assert.equal(needsDarazScript('<div class="cn-print-barcode" data-code="1"></div>'), true)
  assert.equal(needsDarazScript('<div class="a cn-print-barcode b"></div>'), true)
  assert.equal(needsDarazScript("<div class='a\ncn-print-barcode'></div>"), true)
  assert.equal(needsDarazScript('<div class=cn-print-barcode></div>'), true)
  assert.equal(needsDarazScript('<DIV CLASS = "cn-print-barcode"></DIV>'), true)
  assert.equal(needsDarazScript('<img class="cn-print-imgbarcode" src="data:image/png;base64,AA==">'), false)
  assert.equal(needsDarazScript('<div class="x-cn-print-barcode cn-print-barcode-2"></div>'), false)
  assert.equal(needsDarazScript('<div>cn-print-barcode</div>'), false)
})

test('containsToken matches whole tokens only', () => {
  assert.equal(containsToken('<p>Tracking Number:AB123</p>', 'AB123'), true)
  assert.equal(containsToken('<p>Tracking Number:AB123</p>', 'AB12'), false)
  assert.equal(containsToken('XAB123', 'AB123'), false)
  assert.equal(containsToken('AB1234', 'AB123'), false)
  assert.equal(containsToken('<p>AB123</p>', ''), false)
  assert.equal(containsToken('AB123', 'AB123'), true)
  // A later whole occurrence counts even when an earlier one is part of a longer word.
  assert.equal(containsToken('AB1234 AB123', 'AB123'), true)
  // The token is text, not a pattern.
  assert.equal(containsToken('<p>AXB</p>', 'A.B'), false)
  assert.equal(containsToken('<p>100200300400500</p>', 100200300400500), true)
})

test('an order with nothing to look for is never found', () => {
  const html = '<p>Tracking Number:AB123</p><p>CD456</p>'
  assert.equal(found(html, { mustContain: [] }), false)
  assert.equal(found(html, {}), false)
  assert.equal(found(html, { mustContain: ['AB123'] }), true)
  assert.equal(found(html, { mustContain: ['AB123', 'CD456'] }), true)
  assert.equal(found(html, { mustContain: ['AB123', 'EF789'] }), false)
})

test('failureKind sorts Daraz errors', () => {
  assert.equal(failureKind(new Error('Daraz /order/document/get: IllegalAccessToken x')), 'token')
  assert.equal(failureKind(new Error('Daraz /order/document/get: ApiCallLimit')), 'busy')
  assert.equal(failureKind(new Error('Daraz /x: HTTP 502')), 'busy')
  assert.equal(failureKind(new Error('Daraz /order/document/get: E0001 no such item')), 'other')
  assert.equal(failureKind(new Error('Daraz /x: HTTP 404')), 'other')
  assert.equal(failureKind(new Error('Daraz returned no document')), 'other')
  assert.equal(failureKind(new Error('Daraz returned a document that is not HTML')), 'other')
  assert.equal(failureKind(new DOMException('This operation was aborted', 'AbortError')), 'busy')
  assert.equal(failureKind(new DOMException('The operation timed out', 'TimeoutError')), 'busy')
  assert.equal(failureKind(undefined), 'other')
})

test('newBudget starts empty and takes the job\'s clock', () => {
  const b = newBudget()
  assert.deepEqual({ ...b, now: undefined }, { deadline: Infinity, maxCalls: MAX_CALLS, now: undefined, calls: 0, busy: 0, stopped: false })
  assert.equal(b.now, Date.now)
  const now = () => 5
  assert.deepEqual(newBudget({ deadline: 9, maxCalls: 3, now }), { deadline: 9, maxCalls: 3, now, calls: 0, busy: 0, stopped: false })
})

test('one group, one call, one part', async () => {
  const { get, calls } = fakeGet()
  const r = await fetchDocuments('T', 'label', orders(3), { get, pause: 0 })
  assert.equal(r.parts.length, 1)
  assert.deepEqual(r.done, ['o1', 'o2', 'o3'])
  assert.deepEqual(r.unchecked, [])
  assert.deepEqual(r.skipped, [])
  assert.equal(calls.length, 1)
  assert.equal(calls[0].params.order_item_ids, '[101,102,103]')
  assert.equal(calls[0].opts.accessToken, 'T')
})

test('the pause comes between calls, never before the first', async () => {
  const { get } = fakeGet()
  const { sleep, sleeps } = fakeSleep()
  await fetchDocuments('T', 'label', orders(45), { get, pause: 300, sleep })
  assert.deepEqual(sleeps, [300, 300])
})

test('an order Daraz silently left out is not marked', async () => {
  const { get } = fakeGet(list => (list.length === 1 && list[0] === 'o2' ? ok('') : ok(list.filter(o => o !== 'o2').map(frag).join(SEPARATOR))))
  const r = await fetchDocuments('T', 'label', orders(3), { get, pause: 0 })
  assert.deepEqual(r.done, ['o1', 'o3'])
  assert.deepEqual(r.unchecked, [])
  assert.deepEqual(r.skipped, [{ orderId: 'o2', reason: 'no-document' }])
  assert.ok(r.parts.every(p => !p.includes('TRK-o2')))
  assert.equal(r.parts.length, 2)
})

test('a document that cannot be matched to its order is printed but not done', async () => {
  const unmatched = '<div class="cn-html-body">a label with no number on it</div>'
  const { get } = fakeGet(list => {
    if (list.length === 1 && list[0] === 'o2') return ok(unmatched)
    return ok(list.filter(o => o !== 'o2').map(frag).join(SEPARATOR))
  })
  const r = await fetchDocuments('T', 'label', orders(3), { get, pause: 0 })
  assert.deepEqual(r.unchecked, ['o2'])
  assert.deepEqual(r.done, ['o1', 'o3'])
  assert.deepEqual(r.skipped, [])
  assert.ok(r.parts.includes(unmatched))
})

test('an order with nothing to look for is printed alone and never done', async () => {
  const list = orders(3)
  list[1].mustContain = []
  const { get, calls } = fakeGet()
  const r = await fetchDocuments('T', 'invoice', list, { get, pause: 0 })
  assert.deepEqual(r.done, ['o1', 'o3'])
  assert.deepEqual(r.unchecked, ['o2'])
  assert.ok(calls.some(c => c.params.order_item_ids === '[102]'))
})

test('one failing order does not take the group with it', async () => {
  const { get } = fakeGet(list => {
    if (list.includes('o2')) throw daraz('E0001 no such item')
    return ok(list.map(frag).join(SEPARATOR))
  })
  const r = await fetchDocuments('T', 'label', orders(5), { get, pause: 0 })
  assert.deepEqual(r.done, ['o1', 'o3', 'o4', 'o5'])
  assert.deepEqual(r.skipped, [{ orderId: 'o2', reason: 'no-document' }])
  assert.deepEqual(r.unchecked, [])
})

test('one bad order in a group of 20 costs at most 11 calls', async () => {
  for (const bad of ['o20', 'o1', 'o11']) {
    const { get, calls } = fakeGet(list => {
      if (list.includes(bad)) throw daraz('E0001 no such item')
      return ok(list.map(frag).join(SEPARATOR))
    })
    const r = await fetchDocuments('T', 'label', orders(20), { get, pause: 0 })
    assert.ok(calls.length <= 11, `${bad}: ${calls.length} calls`)
    assert.equal(r.done.length, 19)
    assert.ok(!r.done.includes(bad))
    assert.deepEqual(r.done, ids(orders(20)).filter(o => o !== bad))
    assert.deepEqual(r.skipped, [{ orderId: bad, reason: 'no-document' }])
  }
})

test('a label that needs Daraz\'s script is left out, never printed', async () => {
  const scripted = '<div class="cn-html-body">Tracking Number:TRK-o2<div class="cn-print-barcode" data-code="TRK-o2"></div></div>'
  const { get } = fakeGet(list => ok(list.map(o => (o === 'o2' ? scripted : frag(o))).join(SEPARATOR)))
  const r = await fetchDocuments('T', 'label', orders(3), { get, pause: 0 })
  assert.deepEqual(r.skipped, [{ orderId: 'o2', reason: 'needs-daraz-page' }])
  assert.deepEqual(r.done, ['o1', 'o3'])
  assert.deepEqual(r.unchecked, [])
  assert.ok(!r.parts.join('').includes('TRK-o2'))
  assert.ok(!r.parts.join('').includes('cn-print-barcode'))
})

test('a busy Daraz gets one more try after a wait, then the job stops calling', async () => {
  const { get, calls } = fakeGet(() => { throw daraz('ApiCallLimit') })
  const { sleep, sleeps } = fakeSleep()
  const budget = newBudget()
  const r = await fetchDocuments('T', 'label', orders(21), { get, pause: 0, sleep, budget })
  assert.deepEqual(sleeps, [BUSY_COOL_OFF_MS])
  assert.equal(calls.length, 2)
  assert.deepEqual(r.skipped, ids(orders(21)).map(orderId => ({ orderId, reason: 'busy' })))
  assert.deepEqual([r.parts, r.done, r.unchecked], [[], [], []])
  assert.equal(budget.stopped, true)
  assert.equal(budget.busy, 2)
})

test('one busy answer followed by success carries on', async () => {
  const { get, calls } = fakeGet((list, n) => {
    if (n === 1) throw daraz('ApiCallLimit')
    return ok(list.map(frag).join(SEPARATOR))
  })
  const { sleep, sleeps } = fakeSleep()
  const budget = newBudget()
  const r = await fetchDocuments('T', 'label', orders(3), { get, pause: 0, sleep, budget })
  assert.deepEqual(r.done, ['o1', 'o2', 'o3'])
  assert.deepEqual(r.skipped, [])
  assert.equal(calls.length, 2)
  assert.deepEqual(asked(calls[0]), asked(calls[1]))
  assert.deepEqual(sleeps, [BUSY_COOL_OFF_MS])
  assert.equal(budget.stopped, false)
})

test('a busy answer with no time left for the wait stops the job without waiting', async () => {
  const { get, calls } = fakeGet(() => { throw daraz('ApiCallLimit') })
  const { sleep, sleeps } = fakeSleep()
  const budget = newBudget({ deadline: 1000 + BUSY_COOL_OFF_MS, now: () => 1000 })
  const r = await fetchDocuments('T', 'label', orders(2), { get, pause: 0, sleep, budget })
  assert.deepEqual(sleeps, [])
  assert.equal(calls.length, 1)
  assert.equal(budget.stopped, true)
  assert.deepEqual(r.skipped.map(s => s.reason), ['busy', 'busy'])
})

test('past the deadline no more calls are made', async () => {
  const { get, calls } = fakeGet()
  const budget = newBudget({ deadline: 50, now: () => (calls.length >= 1 ? 100 : 0) })
  const r = await fetchDocuments('T', 'label', orders(21), { get, pause: 0, budget })
  assert.equal(calls.length, 1)
  assert.deepEqual(r.done, ids(orders(20)))
  assert.deepEqual(r.skipped, [{ orderId: 'o21', reason: 'timeout' }])
})

test('a call abandoned at the deadline is not fetched in time, not busy', async () => {
  const controller = new AbortController()
  const { get, calls } = fakeGet(() => {
    controller.abort()
    throw new DOMException('This operation was aborted', 'AbortError')
  })
  const { sleep, sleeps } = fakeSleep()
  const budget = newBudget()
  const r = await fetchDocuments('T', 'label', orders(21), { get, pause: 0, sleep, signal: controller.signal, budget })
  assert.equal(calls.length, 1)
  assert.deepEqual(sleeps, [])
  assert.deepEqual(r.skipped, ids(orders(21)).map(orderId => ({ orderId, reason: 'timeout' })))
  assert.equal(budget.stopped, false)
})

test('after the call budget is spent no more calls are made', async () => {
  const { get, calls } = fakeGet()
  const r = await fetchDocuments('T', 'label', orders(21), { get, pause: 0, budget: newBudget({ maxCalls: 1 }) })
  assert.equal(calls.length, 1)
  assert.deepEqual(r.done, ids(orders(20)))
  assert.deepEqual(r.skipped, [{ orderId: 'o21', reason: 'timeout' }])
})

test('a refused token stops everything', async () => {
  const { get, calls } = fakeGet(() => { throw daraz('IllegalAccessToken The specified access token is invalid') })
  await assert.rejects(fetchDocuments('T', 'label', orders(21), { get, pause: 0 }), err => {
    assert.equal(err.kind, 'token')
    return true
  })
  assert.equal(calls.length, 1)
})

const tokenError = () => Object.assign(new Error('Daraz /order/document/get: IllegalAccessToken'), { kind: 'token' })

test('fetchWithToken retries once, only with a different token', async () => {
  let tokens = ['T1', 'T2']
  let reads = 0
  const readToken = async () => tokens[reads++]
  let runs = []
  const run = async token => {
    runs.push(token)
    if (token === 'T1') throw tokenError()
    return `made with ${token}`
  }
  assert.equal(await fetchWithToken(readToken, run), 'made with T2')
  assert.deepEqual(runs, ['T1', 'T2'])

  tokens = ['T1', 'T1']; reads = 0; runs = []
  await assert.rejects(fetchWithToken(readToken, run), err => err.kind === 'token')
  assert.deepEqual(runs, ['T1'])
  assert.equal(reads, 2)

  tokens = ['T1', 'T2']; reads = 0; runs = []
  await assert.rejects(fetchWithToken(readToken, async token => { runs.push(token); throw new Error('something else') }), /something else/)
  assert.equal(reads, 1)
  assert.deepEqual(runs, ['T1'])
})

test('fetchWithToken never runs a third time', async () => {
  let reads = 0
  const runs = []
  await assert.rejects(
    fetchWithToken(async () => `T${++reads}`, async token => { runs.push(token); throw tokenError() }),
    err => err.kind === 'token',
  )
  assert.deepEqual(runs, ['T1', 'T2'])
  assert.equal(reads, 2)
})

const twoShops = () => [{ shopId: 's1', orders: orders(2) }, { shopId: 's2', orders: orders(2, 3) }]

test('fetchJob joins the shops in order', async () => {
  const { get, calls } = fakeGet()
  const read = []
  const r = await fetchJob('label', twoShops(), { readToken: async shopId => { read.push(shopId); return `T-${shopId}` }, get, pause: 0 })
  assert.deepEqual(r.done, ['o1', 'o2', 'o3', 'o4'])
  assert.equal(r.parts.length, 2)
  assert.deepEqual([r.unchecked, r.skipped, r.failed], [[], [], []])
  assert.deepEqual(read, ['s1', 's2'])
  assert.deepEqual(calls.map(c => c.opts.accessToken), ['T-s1', 'T-s2'])
})

test('a second shop cannot extend the job', async () => {
  const { get, calls } = fakeGet()
  const read = []
  const signal = new AbortController().signal
  const budget = newBudget({ deadline: 50, now: () => (calls.length >= 1 ? 100 : 0) })
  const r = await fetchJob('label', twoShops(), { readToken: async shopId => { read.push(shopId); return 'T' }, get, pause: 0, signal, budget })
  assert.deepEqual(r.done, ['o1', 'o2'])
  assert.deepEqual(r.skipped, [{ orderId: 'o3', reason: 'timeout' }, { orderId: 'o4', reason: 'timeout' }])
  assert.deepEqual(read, ['s1'])
  assert.equal(calls.length, 1)
  assert.ok(calls.every(c => c.opts.signal === signal))
  assert.deepEqual(r.failed, [])
})

test('every call of every shop gets the one signal and counts against the one budget', async () => {
  const { get, calls } = fakeGet()
  const signal = new AbortController().signal
  const budget = newBudget()
  await fetchJob('invoice', twoShops(), { readToken: async () => 'T', get, pause: 0, signal, budget })
  assert.equal(calls.length, 2)
  assert.ok(calls.every(c => c.opts.signal === signal))
  assert.equal(budget.calls, 2)
})

test('one shop that is not connected does not stop the other', async () => {
  const { get } = fakeGet()
  const readToken = async shopId => {
    if (shopId === 's1') throw Object.assign(new Error('This shop is not connected to Daraz'), { code: 'NOT_CONNECTED' })
    return 'T'
  }
  const r = await fetchJob('label', twoShops(), { readToken, get, pause: 0 })
  assert.deepEqual(r.failed, [{ shopId: 's1', code: 'NOT_CONNECTED' }])
  assert.deepEqual(r.done, ['o3', 'o4'])
})

test('a key problem is SETUP, a token refused twice is REFUSED', async () => {
  const { get, calls } = fakeGet()
  const broken = await fetchJob('label', twoShops().slice(0, 1), {
    readToken: async () => { throw new Error('Daraz tokens could not be decrypted') }, get, pause: 0,
  })
  assert.deepEqual(broken.failed, [{ shopId: 's1', code: 'SETUP', message: 'Daraz tokens could not be decrypted' }])
  assert.equal(calls.length, 0)

  const refusing = fakeGet(() => { throw daraz('IllegalAccessToken') })
  const refused = await fetchJob('label', twoShops().slice(0, 1), { readToken: async () => 'T', get: refusing.get, pause: 0 })
  assert.deepEqual(refused.failed, [{ shopId: 's1', code: 'REFUSED', message: 'Daraz /order/document/get: IllegalAccessToken' }])
  assert.deepEqual([refused.parts, refused.done], [[], []])
  assert.equal(refusing.calls.length, 1)
})

test('an error code that is not the token reader\'s is SETUP, not passed on as a code', async () => {
  const { get } = fakeGet()
  const r = await fetchJob('label', twoShops().slice(0, 1), {
    readToken: async () => { throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) }, get, pause: 0,
  })
  assert.deepEqual(r.failed, [{ shopId: 's1', code: 'SETUP', message: 'connect ECONNREFUSED' }])
})

test('a token renewed while the print runs is read again and used', async () => {
  const { get, calls } = fakeGet((list, n) => {
    if (calls[n - 1].opts.accessToken === 'OLD') throw daraz('IllegalAccessToken')
    return ok(list.map(frag).join(SEPARATOR))
  })
  let reads = 0
  const r = await fetchJob('label', twoShops().slice(0, 1), { readToken: async () => (reads++ === 0 ? 'OLD' : 'NEW'), get, pause: 0 })
  assert.deepEqual(r.done, ['o1', 'o2'])
  assert.deepEqual(r.failed, [])
  assert.deepEqual(calls.map(c => c.opts.accessToken), ['OLD', 'NEW'])
})

test('after Daraz was busy twice the next shop is not called', async () => {
  const { get, calls } = fakeGet(() => { throw daraz('ApiCallLimit') })
  const { sleep } = fakeSleep()
  const read = []
  const budget = newBudget()
  const r = await fetchJob('label', twoShops(), { readToken: async shopId => { read.push(shopId); return 'T' }, get, pause: 0, sleep, budget })
  assert.equal(budget.stopped, true)
  assert.deepEqual(read, ['s1'])
  assert.equal(calls.length, 2)
  assert.deepEqual(r.skipped, ['o1', 'o2', 'o3', 'o4'].map(orderId => ({ orderId, reason: 'busy' })))
  assert.deepEqual(r.failed, [])
})

// ── The causes, for the server log ──────────────────────────────────────────

const CAUSE = 'Daraz /order/document/get: E0001 no such item'

test('the cause of every failed call is kept, in Daraz\'s own words', async () => {
  const { get } = fakeGet(list => {
    if (list.includes('o2')) throw daraz('E0001 no such item')
    return ok(list.map(frag).join(SEPARATOR))
  })
  const r = await fetchDocuments('T', 'label', orders(3), { get, pause: 0 })
  assert.deepEqual(r.skipped, [{ orderId: 'o2', reason: 'no-document' }])
  assert.deepEqual(r.notes, [
    { orderIds: ['o1', 'o2', 'o3'], reason: 'group-failed', message: CAUSE },
    { orderIds: ['o1', 'o2'], reason: 'group-failed', message: CAUSE },
    { orderIds: ['o2'], reason: 'no-document', message: CAUSE },
  ])
  assert.equal(r.notesLeftOut, 0)
})

test('a job with nothing wrong has no notes', async () => {
  const { get } = fakeGet()
  const r = await fetchDocuments('T', 'label', orders(3), { get, pause: 0 })
  assert.deepEqual([r.notes, r.notesLeftOut], [[], 0])
  const job = await fetchJob('label', twoShops(), { readToken: async () => 'T', get, pause: 0 })
  assert.deepEqual([job.notes, job.notesLeftOut], [[], 0])
})

test('an answer that left an order out is noted as that, not as a failed call', async () => {
  const { get } = fakeGet(list => (list.length === 1 && list[0] === 'o2' ? ok('') : ok(list.filter(o => o !== 'o2').map(frag).join(SEPARATOR))))
  const r = await fetchDocuments('T', 'label', orders(3), { get, pause: 0 })
  assert.deepEqual(r.skipped, [{ orderId: 'o2', reason: 'no-document' }])
  assert.deepEqual(r.notes, [
    { orderIds: ['o2'], reason: 'not-in-answer', message: 'Daraz answered without 1 of the 3 orders asked for' },
    { orderIds: ['o2'], reason: 'not-in-answer', message: 'Daraz answered without 1 of the 2 orders asked for' },
    { orderIds: ['o2'], reason: 'no-document', message: 'Daraz returned no document' },
  ])
})

test('too many calls and a server error are told apart in the notes', async () => {
  const { get } = fakeGet((list, n) => { throw daraz(n === 1 ? 'ApiCallLimit' : 'HTTP 502') })
  const { sleep } = fakeSleep()
  const r = await fetchDocuments('T', 'label', orders(2), { get, pause: 0, sleep })
  assert.deepEqual(r.skipped.map(s => s.reason), ['busy', 'busy'])
  assert.deepEqual(r.notes, [
    { orderIds: ['o1', 'o2'], reason: 'busy', message: 'Daraz /order/document/get: ApiCallLimit' },
    { orderIds: ['o1', 'o2'], reason: 'busy', message: 'Daraz /order/document/get: HTTP 502' },
  ])
})

test('a call cut short is noted as out of time', async () => {
  const controller = new AbortController()
  const { get } = fakeGet(() => {
    controller.abort()
    throw new DOMException('This operation was aborted', 'AbortError')
  })
  const r = await fetchDocuments('T', 'label', orders(2), { get, pause: 0, signal: controller.signal })
  assert.deepEqual(r.notes, [{ orderIds: ['o1', 'o2'], reason: 'timeout', message: 'This operation was aborted' }])
})

test('a note is one short line of the error\'s own message: no token, no cause, no quoted answer', async () => {
  const token = 'SECRET-TOKEN-1'
  const note = async err => {
    const { get } = fakeGet(() => { throw err })
    const r = await fetchDocuments(token, 'label', orders(1), { get, pause: 0 })
    assert.equal(r.notes.length, 1)
    assert.ok(!JSON.stringify(r).includes(token))
    return r.notes[0].message
  }
  // Daraz is not known to repeat a token, but if it ever does, the token is not written down.
  assert.equal(await note(daraz(`E0002 access_token ${token} is not allowed here`)), 'Daraz /order/document/get: E0002 access_token [token] is not allowed here')
  // Only the message: the cause of a network fault carries the address that was called, and the token is in it.
  const network = new TypeError('fetch failed', { cause: new Error(`connect ECONNREFUSED https://x/rest?access_token=${token}`) })
  assert.equal(await note(network), 'fetch failed')
  // One line, so a message cannot start a log line of its own.
  assert.equal(await note(daraz('E0003 first\r\n[daraz print] second\tline')), 'Daraz /order/document/get: E0003 first [daraz print] second line')
  assert.equal((await note(daraz('E0004 ' + 'x'.repeat(900)))).length, 300)
  // A parse error quotes the text it could not read, and here that text is a customer's document.
  const parse = new SyntaxError('Unexpected token \'A\', ..."file":"PGRpdiBjbGFzcz"... is not valid JSON')
  assert.equal(await note(parse), 'Daraz\'s answer could not be read')
  assert.equal(await note(undefined), 'undefined')
})

test('a job keeps at most MAX_NOTES notes and counts the rest', async () => {
  assert.equal(MAX_NOTES, 10)
  const { get, calls } = fakeGet(() => { throw daraz('E0001 no such item') })
  const r = await fetchDocuments('T', 'label', orders(20), { get, pause: 0 })
  assert.equal(r.skipped.length, 20)
  assert.equal(r.notes.length, MAX_NOTES)
  assert.equal(r.notes.length + r.notesLeftOut, calls.length)
  assert.deepEqual(r.notes[0], { orderIds: ids(orders(20)), reason: 'group-failed', message: CAUSE })

  // Over two shops the job as a whole keeps no more.
  const two = fakeGet(() => { throw daraz('E0001 no such item') })
  const shops = [{ shopId: 's1', orders: orders(8) }, { shopId: 's2', orders: orders(8, 9) }]
  const job = await fetchJob('label', shops, { readToken: async () => 'T', get: two.get, pause: 0 })
  assert.equal(job.notes.length, MAX_NOTES)
  assert.equal(job.notes.length + job.notesLeftOut, two.calls.length)
})

test('fetchJob passes each note on with its shop', async () => {
  const { get } = fakeGet(list => {
    if (list.includes('o3')) throw daraz('E0001 no such item')
    return ok(list.map(frag).join(SEPARATOR))
  })
  const job = await fetchJob('label', twoShops(), { readToken: async () => 'T', get, pause: 0 })
  assert.deepEqual(job.done, ['o1', 'o2', 'o4'])
  assert.deepEqual(job.notes, [
    { shopId: 's2', orderIds: ['o3', 'o4'], reason: 'group-failed', message: CAUSE },
    { shopId: 's2', orderIds: ['o3'], reason: 'no-document', message: CAUSE },
  ])
})

test('a refused token keeps what Daraz said about it, and never the token', async () => {
  const token = 'SECRET-TOKEN-2'
  const { get } = fakeGet(() => { throw daraz(`IllegalAccessToken The specified access token ${token} is invalid`) })
  const job = await fetchJob('label', twoShops().slice(0, 1), { readToken: async () => token, get, pause: 0 })
  assert.deepEqual(job.failed, [{ shopId: 's1', code: 'REFUSED', message: 'Daraz /order/document/get: IllegalAccessToken The specified access token [token] is invalid' }])
  assert.ok(!JSON.stringify(job).includes(token))
})
