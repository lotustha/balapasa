import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_PRINT_ORDERS, STALE_AFTER_MS, DONE_WORDS, SAY,
  parsePrintRequest, cancelled, pickable, printState, inToDo, unprintedWhere,
  labelItems, askItems, invoiceItemIds, planDocuments, planPickList, settle,
  pickLines, orderLines, trackingCodes, markColumn, printKind, crossSite,
  nepalTime, ageText, copyLine, sayAlreadyPrinted, sayStale, sayForSkip, sayForTokenCode, logLines, pageWithin,
} from './print-rules.ts'

// Invented fixtures only. Item ids count up so every item has its own.
let nextItem = 1000
const AT = new Date('2026-11-29T04:17:00Z')            // 10:02 in Nepal
const NOW = new Date('2026-11-29T04:27:00Z')           // 10:12 in Nepal

function item(status, trackingCode = '', labelPrintedAt = null, more = {}) {
  return { externalItemId: String(nextItem++), name: 'Steel bottle', sku: 'TW-BTL', variation: 'Blue', image: null, status, trackingCode, labelPrintedAt, ...more }
}
let nextOrder = 1
function order(items, marks = {}) {
  const n = nextOrder++
  return {
    id: `order${String(n).padStart(4, '0')}`, shopId: 's1', shopName: 'TrendWave', externalId: `2145000000${String(n).padStart(5, '0')}`,
    customerName: 'A Buyer', city: 'Kathmandu', labelPrintedAt: null, invoicePrintedAt: null, pickListPrintedAt: null, items, ...marks,
  }
}
const ids = items => items.map(i => i.externalItemId)

// The six orders the to-do test names, built fresh each time.
const sixOrders = () => [
  order([item('ready_to_ship', 'A1')]),                                             // ready with code
  order([item('shipped', 'B1')]),                                                   // shipped with code
  order([item('canceled', 'C1'), item('ready_to_ship', 'C2')]),                     // one cancelled, one ready
  order([item('ready_to_ship', 'D1', AT), item('ready_to_ship', 'D2')], { labelPrintedAt: AT }),   // one printed parcel, one ready unprinted
  order([item('ready_to_ship', 'E1', AT), item('ready_to_ship', 'E2', AT)], { labelPrintedAt: AT }), // everything printed
  order([item('pending')]),                                                         // pending without code
]

test('a print request is read from a form or from JSON', () => {
  const form = parsePrintRequest({ kind: 'label', ids: 'ckaaaaaaaa1, ckaaaaaaaa2,ckaaaaaaaa1' })
  assert.deepEqual(form, { ok: true, data: { kind: 'label', orderIds: ['ckaaaaaaaa1', 'ckaaaaaaaa2'], paper: 'printer', reprint: false, ask: false } })

  const json = parsePrintRequest({ kind: 'pick-list', ids: ['ckaaaaaaaa1'], paper: 'a4', reprint: '1' })
  assert.equal(json.ok, true)
  assert.equal(json.data.reprint, true)
  assert.equal(json.data.paper, 'a4')
  assert.deepEqual(json.data.orderIds, ['ckaaaaaaaa1'])

  assert.equal(parsePrintRequest({ kind: 'label', ids: ['ckaaaaaaaa1'], ask: 'yes' }).data.ask, false)
  assert.equal(parsePrintRequest({ kind: 'label', ids: ['ckaaaaaaaa1'], ask: '1' }).data.ask, true)
  assert.equal(parsePrintRequest({ kind: 'label', ids: ['ckaaaaaaaa1'], ask: true, reprint: true }).data.reprint, true)
  assert.equal(parsePrintRequest({ kind: 'label', ids: ['ckaaaaaaaa1'], reprint: 'true' }).data.reprint, false)
  assert.equal(parsePrintRequest({ kind: 'label', ids: ['ckaaaaaaaa1'], reprint: 1 }).data.reprint, false)
  assert.equal(parsePrintRequest({ kind: 'label', ids: ' ckaaaaaaaa1 ,', paper: '115x160' }).data.paper, '115x160')
  assert.equal(parsePrintRequest({ kind: 'label', ids: 'ckaaaaaaaa1', paper: 'a4x2' }).data.paper, 'a4x2')
  assert.deepEqual(parsePrintRequest({ kind: 'invoice', ids: ' ckaaaaaaaa1 ,, ' }).data.orderIds, ['ckaaaaaaaa1'])
})

test('a bad print request is refused with the seller\'s sentence', () => {
  const good = ['ckaaaaaaaa1']
  for (const kind of ['manifest', '', undefined, null, 5, 'LABEL', 'picklist', ['label']]) {
    const r = parsePrintRequest({ kind, ids: good })
    assert.equal(r.ok, false, `kind ${String(kind)}`)
    assert.ok(r.error.length > 10)
  }
  for (const none of [undefined, null, '', ' , ', [], 7, {}]) {
    assert.deepEqual(parsePrintRequest({ kind: 'label', ids: none }), { ok: false, error: SAY.nothingTicked })
  }
  const many = n => Array.from({ length: n }, (_, i) => `ckaaaaaa${String(i).padStart(4, '0')}`)
  assert.equal(parsePrintRequest({ kind: 'label', ids: many(MAX_PRINT_ORDERS) }).ok, true)
  assert.deepEqual(parsePrintRequest({ kind: 'label', ids: many(MAX_PRINT_ORDERS + 1) }), { ok: false, error: SAY.tooMany })
  assert.deepEqual(parsePrintRequest({ kind: 'label', ids: many(MAX_PRINT_ORDERS + 1).join(',') }), { ok: false, error: SAY.tooMany })
  // 200 distinct ids named twice are still 200
  assert.equal(parsePrintRequest({ kind: 'label', ids: [...many(MAX_PRINT_ORDERS), ...many(MAX_PRINT_ORDERS)] }).ok, true)

  for (const bad of ["ckaaaaaaaa'1", 'ckaaaa/aaaa1', 'short', 'x'.repeat(41), 'ckaaaaaaaa 1', 'ckaaaaaaaa1\nx','../../etc/passwd', 'ckaaaaaaaa1;--']) {
    assert.equal(parsePrintRequest({ kind: 'label', ids: [bad] }).ok, false, bad)
    assert.equal(parsePrintRequest({ kind: 'label', ids: [...good, bad] }).ok, false, bad)
  }
  assert.equal(parsePrintRequest({ kind: 'label', ids: ['ckaaaaaaaa1', 12345678] }).ok, false)
  assert.equal(parsePrintRequest({ kind: 'label', ids: [['ckaaaaaaaa1']] }).ok, false)

  for (const paper of ['label', 'A4', 'letter', 5, {}]) {
    assert.equal(parsePrintRequest({ kind: 'label', ids: good, paper }).ok, false, `paper ${String(paper)}`)
  }
})

test('the constants are the ones the spec names', () => {
  assert.equal(MAX_PRINT_ORDERS, 200)
  assert.equal(STALE_AFTER_MS, 30 * 60_000)
  assert.deepEqual([...DONE_WORDS], ['cancel', 'return', 'fail', 'lost', 'damage', 'shipped', 'deliver'])
})

test('cancelled and pickable read Daraz statuses', () => {
  for (const s of ['pending', 'ready_to_ship', '', 'packed', 'unpaid', 'Ready_To_Ship']) assert.equal(pickable(s), true, s)
  for (const s of ['canceled', 'returned', 'shipped', 'shipped_back_success', 'delivered', 'failed', 'Canceled', 'DELIVERED',
    'lost_by_3pl', 'damaged_by_3pl', 'failed_delivery', 'cancelled', 'ready_to_ship, canceled']) assert.equal(pickable(s), false, s)
  assert.equal(cancelled('Canceled'), true)
  assert.equal(cancelled('cancelled'), true)
  assert.equal(cancelled('shipped'), false)
  assert.equal(cancelled(''), false)
})

test('a label is asked for items that are still to go, have a tracking code and are not printed yet', () => {
  const items = [item('ready_to_ship', 'TRK-A'), item('pending', ''), item('canceled', 'TRK-C')]
  const got = labelItems(order(items))
  assert.deepEqual(got.itemIds, [items[0].externalItemId])
  assert.deepEqual(got.codes, ['TRK-A'])
  assert.deepEqual(got.markItemIds, [items[0].externalItemId])
})

test('a shipped item of a partly shipped order is not asked for again', () => {
  const items = [item('shipped', 'A'), item('ready_to_ship', 'B')]
  const got = labelItems(order(items))
  assert.deepEqual(got.itemIds, [items[1].externalItemId])
  assert.deepEqual(got.codes, ['B'])
  assert.deepEqual(got.markItemIds, [items[1].externalItemId])
  // also on a reprint
  assert.deepEqual(labelItems(order(items), { reprint: true }).itemIds, [items[1].externalItemId])

  const gone = order([item('shipped', 'A'), item('delivered', 'B')])
  assert.deepEqual(labelItems(gone), { itemIds: [], codes: [], markItemIds: [] })
  assert.deepEqual(labelItems(gone, { reprint: true }), { itemIds: [], codes: [], markItemIds: [] })
  assert.equal(printState('label', gone), 'none')
})

test('a shipped or cancelled item is never marked, even when it shares a tracking code with one that is sent', () => {
  const items = [item('shipped', 'A'), item('ready_to_ship', 'A'), item('canceled', 'A'), item('returned', 'A')]
  const got = labelItems(order(items), { perTrackingCode: true })
  assert.deepEqual(got.itemIds, [items[1].externalItemId])
  assert.deepEqual(got.markItemIds, [items[1].externalItemId])
})

test('an item whose label was printed is left out unless this is a reprint', () => {
  const items = [item('ready_to_ship', 'A', AT), item('ready_to_ship', 'B')]
  const o = order(items, { labelPrintedAt: AT })
  assert.deepEqual(labelItems(o).itemIds, [items[1].externalItemId])
  assert.deepEqual(labelItems(o).codes, ['B'])
  assert.deepEqual(labelItems(o).markItemIds, [items[1].externalItemId])
  assert.deepEqual(labelItems(o, { reprint: true }).itemIds, ids(items))
  assert.deepEqual(labelItems(o, { reprint: true }).codes, ['A', 'B'])
})

test('with the per-package switch, one id per tracking code, and every item of that code is marked', () => {
  const items = [item('ready_to_ship', 'A'), item('ready_to_ship', 'A'), item('ready_to_ship', 'B')]
  const got = labelItems(order(items), { perTrackingCode: true })
  assert.deepEqual(got.itemIds, [items[0].externalItemId, items[2].externalItemId])
  assert.deepEqual(got.codes, ['A', 'B'])
  assert.deepEqual(got.markItemIds, ids(items))
  // without the switch every item id is sent
  assert.deepEqual(labelItems(order(items), { perTrackingCode: false }).itemIds, ids(items))
})

test('an invoice is asked for every item that is not cancelled', () => {
  const items = [item('ready_to_ship', 'A'), item('canceled', 'B'), item('shipped', 'C'), item('pending'), item('delivered', 'D')]
  assert.deepEqual(invoiceItemIds(order(items)), [items[0], items[2], items[3], items[4]].map(i => i.externalItemId))
  assert.deepEqual(invoiceItemIds(order([item('canceled')])), [])
})

test('askItems are the items still to go that have no tracking code', () => {
  const items = [item('pending'), item('ready_to_ship', 'A'), item('canceled'), item('packed')]
  assert.deepEqual(askItems(order(items)), [items[0].externalItemId, items[3].externalItemId])
})

test('printState follows the table in the spec', () => {
  // label: the four fixtures
  assert.equal(printState('label', order([item('ready_to_ship', 'A'), item('pending'), item('canceled', 'C')])), 'due')
  assert.equal(printState('label', order([item('ready_to_ship', 'A', AT)], { labelPrintedAt: AT })), 'printed')
  assert.equal(printState('label', order([item('pending'), item('canceled', 'C')])), 'waiting')
  assert.equal(printState('label', order([item('shipped', 'A'), item('delivered', 'B')])), 'none')
  assert.equal(printState('label', order([item('canceled', 'A')])), 'none')
  assert.equal(printState('label', order([])), 'none')

  // one parcel printed, the second item still without a code: printed, and due once the code arrives
  const second = item('pending')
  const twoParcels = order([item('ready_to_ship', 'A', AT), second], { labelPrintedAt: AT })
  assert.equal(printState('label', twoParcels), 'printed')
  second.trackingCode = 'B'
  assert.equal(printState('label', twoParcels), 'due')

  // the item's own time decides, not the order's
  assert.equal(printState('label', order([item('ready_to_ship', 'A')], { labelPrintedAt: AT })), 'due')
  assert.equal(printState('label', order([item('ready_to_ship', 'A', AT)])), 'printed')
  // a printed label of a shipped item does not make a waiting order "printed"
  assert.equal(printState('label', order([item('shipped', 'A', AT), item('pending')], { labelPrintedAt: AT })), 'waiting')

  // invoice
  assert.equal(printState('invoice', order([item('canceled'), item('Canceled', 'A')])), 'none')
  assert.equal(printState('invoice', order([])), 'none')
  assert.equal(printState('invoice', order([item('canceled')], { invoicePrintedAt: AT })), 'none')
  assert.equal(printState('invoice', order([item('shipped', 'A')])), 'due')
  assert.equal(printState('invoice', order([item('canceled'), item('pending')])), 'due')
  assert.equal(printState('invoice', order([item('shipped', 'A')], { invoicePrintedAt: AT })), 'printed')

  // pick list
  assert.equal(printState('pick-list', order([item('shipped', 'A')])), 'none')
  assert.equal(printState('pick-list', order([item('shipped', 'A')], { pickListPrintedAt: AT })), 'none')
  assert.equal(printState('pick-list', order([item('pending')])), 'due')
  assert.equal(printState('pick-list', order([item('pending')], { pickListPrintedAt: AT })), 'printed')
})

test('the to-do filter and the rule agree', () => {
  const stillToGo = { NOT: ['cancel', 'return', 'fail', 'lost', 'damage', 'shipped', 'deliver'].map(w => ({ status: { contains: w, mode: 'insensitive' } })) }
  assert.deepEqual(unprintedWhere('label'), { items: { some: { trackingCode: { not: '' }, labelPrintedAt: null, ...stillToGo } } })
  assert.deepEqual(unprintedWhere('invoice'), { invoicePrintedAt: null, items: { some: stillToGo } })
  assert.deepEqual(unprintedWhere('pick-list'), { pickListPrintedAt: null, items: { some: stillToGo } })

  assert.deepEqual(sixOrders().map(o => inToDo('label', o)), [true, false, true, true, false, false])
  assert.deepEqual(sixOrders().map(o => inToDo('pick-list', o)), [true, false, true, true, true, true])
  assert.deepEqual(sixOrders().map(o => inToDo('invoice', o)), [true, false, true, true, true, true])

  // a mark takes an order off the list for that paper only
  const marked = sixOrders().map(o => ({ ...o, invoicePrintedAt: AT }))
  assert.deepEqual(marked.map(o => inToDo('invoice', o)), [false, false, false, false, false, false])
  assert.deepEqual(marked.map(o => inToDo('pick-list', o)), [true, false, true, true, true, true])
})

// A small reading of the Prisma where, so the filter object itself is held to the rule and not
// only its spelling. It knows exactly the operators unprintedWhere uses and throws on any other.
function matchesField(value, cond) {
  if (cond === null) return value === null
  if (typeof cond !== 'object') return value === cond
  const keys = Object.keys(cond).sort().join(',')
  if (keys === 'not') return value !== cond.not
  if (keys === 'contains,mode' && cond.mode === 'insensitive') return String(value).toLowerCase().includes(cond.contains.toLowerCase())
  throw new Error(`operator not known to the test: ${keys}`)
}
function matchesRow(row, where) {
  return Object.entries(where).every(([key, cond]) => {
    if (key === 'NOT') return cond.every(c => !matchesRow(row, c))
    if (key === 'items') {
      assert.deepEqual(Object.keys(cond), ['some'])
      return row.items.some(i => matchesRow(i, cond.some))
    }
    assert.ok(key in row, `no such column in the fixture: ${key}`)
    return matchesField(row[key], cond)
  })
}

test('the to-do filter, read as a database would, picks the same orders as the rule', () => {
  const statuses = ['pending', 'ready_to_ship', 'Shipped', 'canceled', 'delivered', 'returned', 'failed_delivery', 'lost_by_3pl', '']
  const orders = [...sixOrders(), order([])]
  // every pair of items over status, code and item mark, under every combination of order marks
  const shapes = []
  for (const status of statuses) for (const code of ['', 'T1']) for (const at of [null, AT]) shapes.push([status, code, at])
  for (const a of shapes) {
    orders.push(order([item(...a)]))
    for (const b of shapes) {
      orders.push(order([item(...a), item(b[0], b[1] && 'T2', b[2])]))
    }
  }
  let checked = 0
  for (const base of orders) {
    for (const marks of [{}, { labelPrintedAt: AT }, { invoicePrintedAt: AT }, { pickListPrintedAt: AT }]) {
      const o = { ...base, ...marks }
      for (const kind of ['label', 'invoice', 'pick-list']) {
        assert.equal(matchesRow(o, unprintedWhere(kind)), inToDo(kind, o),
          `${kind}: ${JSON.stringify(o.items.map(i => [i.status, i.trackingCode, !!i.labelPrintedAt]))} ${JSON.stringify(marks)}`)
        checked++
      }
    }
  }
  assert.ok(checked > 10000)
})

test('planDocuments leaves out what should not be printed and says why', () => {
  const shipped = order([item('shipped', 'A'), item('delivered', 'B')])
  const allCancelled = order([item('canceled', 'A'), item('canceled')])
  const mixedGone = order([item('canceled', 'A'), item('shipped', 'B')])
  const printed = order([item('ready_to_ship', 'A', AT)], { labelPrintedAt: AT })
  const waiting = order([item('pending')])
  const { send, notices } = planDocuments('label', [shipped, allCancelled, mixedGone, printed, waiting], { reprint: false, ask: false })
  assert.deepEqual(send, [])
  assert.deepEqual(notices.map(n => n.orderId), [shipped.id, allCancelled.id, mixedGone.id, printed.id, waiting.id])
  assert.equal(notices[0].text, SAY.alreadyShipped)
  assert.equal(notices[1].text, SAY.allCancelled)
  assert.equal(notices[2].text, SAY.alreadyShipped)
  assert.ok(notices[3].text.startsWith('Already printed at 10:02'))
  assert.equal(notices[4].text, SAY.noLabelYet)

  // a reprint and "ask anyway" never bring back an order with nothing to go
  const again = planDocuments('label', [shipped, allCancelled], { reprint: true, ask: true })
  assert.deepEqual(again.send, [])
  assert.deepEqual(again.notices.map(n => n.text), [SAY.alreadyShipped, SAY.allCancelled])

  // invoices
  const inv = planDocuments('invoice', [allCancelled, order([item('shipped', 'A')], { invoicePrintedAt: AT })], { reprint: false, ask: false })
  assert.deepEqual(inv.send, [])
  assert.equal(inv.notices[0].text, SAY.allCancelled)
  assert.ok(inv.notices[1].text.startsWith('Already printed at 10:02'))
})

test('an order that is due is sent with its tracking codes to look for', () => {
  const items = [item('ready_to_ship', 'A'), item('ready_to_ship', 'B'), item('canceled', 'C')]
  const o = order(items)
  const { send, notices } = planDocuments('label', [o], { reprint: false, ask: false })
  assert.deepEqual(notices, [])
  assert.deepEqual(send, [{
    orderId: o.id, shopId: 's1', externalId: o.externalId, itemIds: [items[0].externalItemId, items[1].externalItemId],
    mustContain: ['A', 'B'], markItemIds: [items[0].externalItemId, items[1].externalItemId], asked: false,
  }])
})

test('a printed order is sent again only on a reprint, with every label of it', () => {
  const items = [item('ready_to_ship', 'A', AT), item('ready_to_ship', 'B', AT)]
  const o = order(items, { labelPrintedAt: AT })
  assert.deepEqual(planDocuments('label', [o], { reprint: false, ask: false }).send, [])
  const { send, notices } = planDocuments('label', [o], { reprint: true, ask: false })
  assert.deepEqual(notices, [])
  assert.deepEqual(send[0].itemIds, ids(items))
  assert.deepEqual(send[0].mustContain, ['A', 'B'])
  assert.equal(send[0].asked, false)

  // a due order on a reprint brings its printed parcel along too
  const due = order([item('ready_to_ship', 'A', AT), item('ready_to_ship', 'B')], { labelPrintedAt: AT })
  assert.equal(planDocuments('label', [due], { reprint: false, ask: false }).send[0].itemIds.length, 1)
  assert.equal(planDocuments('label', [due], { reprint: true, ask: false }).send[0].itemIds.length, 2)

  const inv = order([item('shipped', 'A')], { invoicePrintedAt: AT })
  assert.equal(planDocuments('invoice', [inv], { reprint: true, ask: false }).send.length, 1)
})

test('the per-package switch reaches planDocuments', () => {
  const items = [item('ready_to_ship', 'A'), item('ready_to_ship', 'A')]
  const { send } = planDocuments('label', [order(items)], { reprint: false, ask: false, perTrackingCode: true })
  assert.deepEqual(send[0].itemIds, [items[0].externalItemId])
  assert.deepEqual(send[0].markItemIds, ids(items))
})

test('with "ask anyway" a waiting order is sent with its order number to look for', () => {
  const one = order([item('pending'), item('canceled')])
  const two = order([item('pending'), item('packed')])
  const { send, notices } = planDocuments('label', [one, two], { reprint: false, ask: true })
  assert.deepEqual(notices, [])
  assert.equal(send[0].asked, true)
  assert.deepEqual(send[0].mustContain, [one.externalId])
  assert.deepEqual(send[0].itemIds, [one.items[0].externalItemId])
  assert.deepEqual(send[0].markItemIds, [one.items[0].externalItemId])
  assert.equal(send[1].asked, true)
  assert.deepEqual(send[1].itemIds, ids(two.items))
  assert.deepEqual(send[1].mustContain, [two.externalId])
  assert.deepEqual(send[1].markItemIds, [])
})

test('asked orders go after the others of their shop, and the rest keep their order', () => {
  const w1 = order([item('pending')])
  const d1 = order([item('ready_to_ship', 'A')])
  const w2 = order([item('pending')])
  const d2 = order([item('ready_to_ship', 'B')])
  const other = { shopId: 's2', shopName: 'Second' }
  const w3 = order([item('pending')], other)
  const d3 = order([item('ready_to_ship', 'C')], other)
  const { send } = planDocuments('label', [w1, d1, w2, d2, w3, d3], { reprint: false, ask: true })
  assert.deepEqual(send.map(s => s.orderId), [d1.id, d2.id, w1.id, w2.id, d3.id, w3.id])
  assert.deepEqual(send.map(s => s.shopId), ['s1', 's1', 's1', 's1', 's2', 's2'])
  assert.deepEqual(send.map(s => s.asked), [false, false, true, true, false, true])
})

test('a partly labelled order is sent and says so', () => {
  const items = [item('ready_to_ship', 'A'), item('pending')]
  const o = order(items)
  for (const ask of [false, true]) {
    const { send, notices } = planDocuments('label', [o], { reprint: false, ask })
    assert.equal(send.length, 1)
    assert.deepEqual(send[0].itemIds, [items[0].externalItemId])
    assert.deepEqual(send[0].markItemIds, [items[0].externalItemId])
    assert.equal(send[0].asked, false)
    assert.deepEqual(notices, [{ orderId: o.id, text: SAY.partial }])
  }
})

test('an invoice looks for the Daraz order number', () => {
  const items = [item('pending'), item('canceled'), item('shipped', 'A')]
  const o = order(items)
  const { send, notices } = planDocuments('invoice', [o], { reprint: false, ask: true })
  assert.deepEqual(notices, [])
  assert.deepEqual(send, [{
    orderId: o.id, shopId: 's1', externalId: o.externalId, itemIds: [items[0].externalItemId, items[2].externalItemId],
    mustContain: [o.externalId], markItemIds: [], asked: false,
  }])
})

test('settle marks only what was found', () => {
  const sent = (orderId, shopId, markItemIds, asked = false) => ({ orderId, shopId, externalId: `9${orderId}`, itemIds: ['1'], mustContain: ['x'], markItemIds, asked })
  const send = [
    sent('a', 's1', ['11', '12']), sent('b', 's1', ['21']), sent('c', 's1', ['31']),
    sent('d', 's1', [], true), sent('e', 's1', ['51'], true),
    sent('f', 's2', ['61']), sent('g', 's3', ['71']), sent('h', 's1', ['81']), sent('i', 's1', [], true), sent('j', 's1', ['91']),
  ]
  const result = {
    done: ['a', 'd', 'e'], unchecked: ['b', 'i'],
    skipped: [{ orderId: 'c', reason: 'busy' }, { orderId: 'h', reason: 'no-document' }],
    failed: [{ shopId: 's2', code: 'EXPIRED' }],
  }
  const got = settle('label', send, result, ['s3'])
  assert.deepEqual(got.markOrderIds, ['a', 'e'])
  assert.deepEqual(got.markItems, [{ orderId: 'a', externalItemIds: ['11', '12'] }, { orderId: 'e', externalItemIds: ['51'] }])
  const said = Object.fromEntries(got.notices.map(n => [n.orderId, n.text]))
  assert.deepEqual(said, {
    b: SAY.unchecked, c: SAY.busy, d: SAY.askedNotMarked, f: SAY.reconnect, g: SAY.alreadyRunning,
    h: SAY.noDocument, i: SAY.askedNotMarked, j: SAY.slow,   // j was in no list at all: never marked, and said so
  })
  assert.equal(got.notices.length, 8)

  // invoices: orders only, no items
  const inv = settle('invoice', send.slice(0, 3), result, [])
  assert.deepEqual(inv.markOrderIds, ['a'])
  assert.deepEqual(inv.markItems, [])
  assert.deepEqual(inv.notices.map(n => n.orderId), ['b', 'c'])
})

test('settle never marks an order that was not sent, nor one that is also listed as left out', () => {
  const send = [{ orderId: 'a', shopId: 's1', externalId: '9a', itemIds: ['1'], mustContain: ['x'], markItemIds: ['1'], asked: false }]
  const stray = settle('label', send, { done: ['zzz', 'a'], unchecked: [], skipped: [], failed: [] }, [])
  assert.deepEqual(stray.markOrderIds, ['a'])
  const both = settle('label', send, { done: ['a'], unchecked: ['a'], skipped: [], failed: [] }, [])
  assert.deepEqual(both.markOrderIds, [])
  assert.deepEqual(both.notices, [{ orderId: 'a', text: SAY.unchecked }])
  const skippedToo = settle('label', send, { done: ['a'], unchecked: [], skipped: [{ orderId: 'a', reason: 'timeout' }], failed: [] }, [])
  assert.deepEqual(skippedToo.markOrderIds, [])
  assert.deepEqual(skippedToo.notices, [{ orderId: 'a', text: SAY.slow }])
})

test('planPickList leaves out orders with nothing to pick and orders already listed', () => {
  const ready = order([item('ready_to_ship', 'A')])
  const pending = order([item('pending')])
  const shipped = order([item('shipped', 'A'), item('canceled')])
  const listed = order([item('pending')], { pickListPrintedAt: AT })
  const first = planPickList([ready, shipped, pending, listed], { reprint: false })
  assert.deepEqual(first.list.map(o => o.id), [ready.id, pending.id])
  assert.deepEqual(first.notices.map(n => n.orderId), [shipped.id, listed.id])
  assert.equal(first.notices[0].text, SAY.nothingToPick)
  assert.ok(first.notices[1].text.startsWith('Already printed at 10:02'))

  const again = planPickList([ready, shipped, pending, listed], { reprint: true })
  assert.deepEqual(again.list.map(o => o.id), [ready.id, pending.id, listed.id])
  assert.deepEqual(again.notices, [{ orderId: shipped.id, text: SAY.nothingToPick }])
})

test('the pick list adds up rows by SKU and variation', () => {
  const row = (status, sku, variation, more = {}) => item(status, '', null, { sku, variation, name: 'Steel bottle 750ml', ...more })
  const o1 = order([row('pending', 'TW-BTL-75', 'Blue'), row('pending', 'TW-BTL-75', 'Blue', { image: 'https://img.invalid/a.png' }), row('canceled', 'TW-BTL-75', 'Blue')])
  const o2 = order([row('ready_to_ship', 'TW-BTL-75', 'Blue', { image: 'https://img.invalid/b.png' }), row('ready_to_ship', 'TW-BTL-75', 'Red'), row('shipped', 'TW-BTL-75', 'Red')])
  const lines = pickLines([o1, o2])
  assert.equal(lines.length, 2)
  assert.deepEqual(lines.map(l => [l.sku, l.variation, l.quantity]), [['TW-BTL-75', 'Blue', 3], ['TW-BTL-75', 'Red', 1]])
  assert.deepEqual(lines[0].orders, [o1.externalId, o2.externalId])
  assert.deepEqual(lines[1].orders, [o2.externalId])
  assert.equal(lines[0].image, 'https://img.invalid/a.png')
  assert.equal(lines[1].image, null)
  assert.equal(lines[0].name, 'Steel bottle 750ml')
  assert.notEqual(lines[0].key, lines[1].key)
  assert.equal(lines.reduce((n, l) => n + l.quantity, 0), 4)
})

test('pick lines are sorted by SKU, then variation', () => {
  const row = (sku, variation, name = 'Thing') => item('pending', '', null, { sku, variation, name })
  const lines = pickLines([order([row('b-2', 'Red'), row('A-1', 'Red'), row('', '', 'Zebra mug'), row('b-2', 'Blue'), row('', '', 'Apple mug')])])
  assert.deepEqual(lines.map(l => `${l.sku}|${l.variation}|${l.name}`), ['A-1|Red|Thing', 'b-2|Blue|Thing', 'b-2|Red|Thing', '||Apple mug', '||Zebra mug'])
})

test('items without a SKU are grouped by name', () => {
  const row = (name, variation, sku = '') => item('pending', '', null, { sku, variation, name })
  const lines = pickLines([order([row('Phone stand', 'Black'), row('phone stand ', 'Black'), row('Phone stand', 'White'), row('Desk lamp', 'Black')])])
  assert.deepEqual(lines.map(l => [l.name, l.variation, l.quantity]), [['Desk lamp', 'Black', 1], ['Phone stand', 'Black', 2], ['Phone stand', 'White', 1]])
  // a SKU that happens to read like another item's name is not the same line
  const mixed = pickLines([order([row('Phone stand', 'Black'), row('Other', 'Black', 'Phone stand')])])
  assert.equal(mixed.length, 2)
})

test('SKU matching ignores case and spaces', () => {
  const row = (sku, variation) => item('pending', '', null, { sku, variation, name: 'Steel bottle' })
  const lines = pickLines([order([row('TW-BTL', 'Blue'), row(' tw-btl ', 'Blue'), row('Tw-Btl', ' blue')])])
  assert.equal(lines.length, 1)
  assert.equal(lines[0].quantity, 3)
  assert.equal(lines[0].sku, 'TW-BTL')
})

test('an order\'s own lines and tracking codes', () => {
  const row = (status, name, code, sku = name) => item(status, code, null, { sku, variation: '', name })
  const o = order([row('ready_to_ship', 'Bottle', 'TRK-1'), row('ready_to_ship', 'Stand', 'TRK-1'), row('pending', 'Bottle', ''), row('canceled', 'Lamp', 'TRK-9'), row('ready_to_ship', 'Mug', 'TRK-2')])
  assert.deepEqual(orderLines(o), [
    { name: 'Bottle', variation: '', quantity: 2 }, { name: 'Stand', variation: '', quantity: 1 }, { name: 'Mug', variation: '', quantity: 1 },
  ])
  assert.deepEqual(trackingCodes(o), ['TRK-1', 'TRK-2'])
  assert.deepEqual(trackingCodes(order([row('pending', 'Bottle', '')])), [])
  assert.deepEqual(orderLines(order([row('shipped', 'Bottle', 'T')])), [])
})

test('markColumn names the right column', () => {
  assert.equal(markColumn('label'), 'labelPrintedAt')
  assert.equal(markColumn('invoice'), 'invoicePrintedAt')
  assert.equal(markColumn('pick-list'), 'pickListPrintedAt')
})

test('printKind accepts only the three kinds', () => {
  for (const k of ['label', 'invoice', 'pick-list']) assert.equal(printKind(k), k)
  for (const k of ['Label', 'picklist', 'pick_list', '', null, undefined, 1, ['label'], 'manifest', 'toString', '__proto__']) assert.equal(printKind(k), null)
})

test('crossSite is true only for a browser\'s cross-site mark', () => {
  assert.equal(crossSite('cross-site'), true)
  for (const v of ['same-origin', 'same-site', 'none', null, '']) assert.equal(crossSite(v), false)
})

test('times are written in Nepal time', () => {
  assert.equal(nepalTime(new Date('2026-11-29T04:27:00Z')), '29 Nov 2026, 10:12')
  assert.ok(sayAlreadyPrinted(new Date('2026-11-29T04:27:00Z')).includes('10:12'))
  assert.equal(sayAlreadyPrinted(AT), 'Already printed at 10:02. Choose "Print again" to reprint it.')
  // the day turns over at 18:15 UTC, and single digits are padded
  assert.equal(nepalTime(new Date('2026-12-31T18:15:00Z')), '1 Jan 2027, 00:00')
  assert.equal(nepalTime(new Date('2026-03-05T18:14:59Z')), '5 Mar 2026, 23:59')
  assert.equal(nepalTime(new Date('2026-06-09T03:20:00Z')), '9 Jun 2026, 09:05')
})

test('ageText reads like the panel\'s own "ago"', () => {
  const back = ms => new Date(NOW.getTime() - ms)
  assert.equal(ageText(null, NOW), 'Never')
  assert.equal(ageText(back(20_000), NOW), 'Just now')
  assert.equal(ageText(back(9 * 60_000), NOW), '9 min ago')
  assert.equal(ageText(back(59 * 60_000), NOW), '59 min ago')
  assert.equal(ageText(back(3 * 3_600_000), NOW), '3 h ago')
  assert.equal(ageText(back(24 * 3_600_000), NOW), '1 day ago')
  assert.equal(ageText(back(48 * 3_600_000), NOW), '2 days ago')
  assert.equal(ageText(new Date(NOW.getTime() + 60_000), NOW), 'Just now')
})

test('a copy line says how old the copy is and when it is stale', () => {
  const shop = (more = {}) => ({ id: 's1', name: 'TrendWave', status: 'ACTIVE', connectionStatus: 'CONNECTED', lastSyncAt: new Date(NOW.getTime() - 9 * 60_000), ...more })
  const fresh = copyLine(shop(), NOW)
  assert.equal(fresh.text, 'TrendWave: Daraz orders as copied at 10:03 (9 min ago)')
  assert.equal(fresh.stale, false)

  assert.equal(copyLine(shop({ lastSyncAt: new Date(NOW.getTime() - STALE_AFTER_MS) }), NOW).stale, false)
  assert.equal(copyLine(shop({ lastSyncAt: new Date(NOW.getTime() - STALE_AFTER_MS - 1) }), NOW).stale, true)
  const old = copyLine(shop({ lastSyncAt: new Date(NOW.getTime() - 31 * 60_000) }), NOW)
  assert.equal(old.stale, true)
  assert.ok(old.text.includes('(31 min ago)'))

  assert.equal(copyLine(shop({ status: 'PAUSED' }), NOW).stale, true)
  assert.equal(copyLine(shop({ connectionStatus: 'REAUTH_NEEDED' }), NOW).stale, true)
  assert.equal(copyLine(shop({ connectionStatus: null }), NOW).stale, true)

  const never = copyLine(shop({ lastSyncAt: null }), NOW)
  assert.equal(never.stale, true)
  assert.equal(never.text, 'TrendWave: Daraz orders have never been copied here')
})

test('the stale warning reads as a sentence for every age', () => {
  assert.equal(sayStale('TrendWave', '3 h ago'),
    'Orders for TrendWave were last copied from Daraz 3 h ago. Cancellations since then are not shown here. Check Seller Center before you pack.')
  assert.ok(!sayStale('TrendWave', ageText(null, NOW)).includes('Never'))
  assert.ok(sayStale('TrendWave', ageText(null, NOW)).startsWith('Orders for TrendWave have never been copied from Daraz'))
  assert.ok(sayStale('TrendWave', 'Just now').includes('Daraz just now.'))
})

test('every skip reason and token code has a sentence', () => {
  assert.equal(sayForSkip('needs-daraz-page'), SAY.needsDarazPage)
  assert.equal(sayForSkip('timeout'), SAY.slow)
  assert.equal(sayForSkip('busy'), SAY.busy)
  assert.equal(sayForSkip('no-document'), SAY.noDocument)
  assert.equal(sayForTokenCode('NOT_CONNECTED'), SAY.notConnected)
  assert.equal(sayForTokenCode('REAUTH_NEEDED'), SAY.reconnect)
  assert.equal(sayForTokenCode('EXPIRED'), SAY.reconnect)
  assert.equal(sayForTokenCode('REFUSED'), SAY.reconnect)
  assert.equal(sayForTokenCode('SETUP'), SAY.setup)
  assert.equal(sayForTokenCode('whatever'), SAY.setup)
  for (const key of ['signedOut', 'forbidden', 'crossSite', 'alreadyRunning', 'serverBusy']) assert.ok(SAY[key].length > 0, key)
})

test('the sentences are the ones in the spec\'s table', () => {
  assert.deepEqual({ ...SAY }, {
    nothingTicked: 'Tick at least one order first.',
    tooMany: 'Print up to 200 orders at a time.',
    notFound: 'These orders could not be found. Go back to the orders list and tick them again.',
    noLabelYet: 'Our copy of this order has no tracking number yet. If you packed it in the last 15 minutes, wait for the next copy or use "Ask Daraz anyway". Otherwise mark it ready to ship in Daraz Seller Center first.',
    alreadyShipped: 'This order has already been shipped.',
    allCancelled: 'Every item in this order is cancelled.',
    partial: 'Only some of this order\'s items have a tracking number yet. Those labels are printed. The order comes back under "Not printed" when the rest get theirs.',
    askedNotMarked: 'This label was asked from Daraz directly and is not marked as printed. Mark it by hand once you have the paper.',
    unchecked: 'Daraz\'s document for this order could not be matched to the order. Check the paper. It is not marked as printed.',
    notConnected: 'This shop is not connected to Daraz, so its labels and invoices cannot be fetched here.',
    reconnect: 'The Daraz connection for this shop has expired. The shop owner needs to reconnect Daraz.',
    busy: 'Daraz is busy right now. Wait a minute, keep this order ticked and print again.',
    slow: 'This order was not fetched in time. Keep it ticked and print again.',
    noDocument: 'Daraz did not return a document for this order.',
    needsDarazPage: 'This courier\'s label can only be printed from Daraz Seller Center.',
    setup: 'Printing Daraz documents is not set up on this server. Tell the platform admin.',
    nothingToPick: 'Nothing in this order is waiting to be picked.',
    alreadyRunning: 'A print for this shop is already running. Wait for it to open, then try again.',
    serverBusy: 'Other prints are being fetched right now. Try again in a minute.',
    signedOut: 'You are signed out. Sign in again in the other tab, then print again.',
    forbidden: 'You cannot print these orders. Ask the shop owner for access.',
    crossSite: 'This print was not started from the orders list. Go back to the orders list and print from there.',
  })
  assert.throws(() => { SAY.busy = 'x' })
})

// ── The server log ──────────────────────────────────────────────────────────

const names = {
  slugOf: shopId => ({ s1: 'shop-one', s2: 'shop-two' })[shopId],
  numberOf: orderId => ({ o1: '900000000000001', o2: '900000000000002', o3: '900000000000003' })[orderId],
}
const DARAZ_SAID = 'Daraz /order/document/get: E0001 no such item'

test('the log names the shop and says what Daraz said about each order left out', () => {
  const lines = logLines({
    failed: [],
    notes: [
      { shopId: 's1', orderIds: ['o1', 'o2', 'o3'], reason: 'group-failed', message: DARAZ_SAID },
      { shopId: 's1', orderIds: ['o2'], reason: 'no-document', message: DARAZ_SAID },
      { shopId: 's2', orderIds: ['o3'], reason: 'not-in-answer', message: 'Daraz answered without 1 of the 3 orders asked for' },
      { shopId: 's2', orderIds: ['o1', 'o3'], reason: 'busy', message: 'Daraz /order/document/get: ApiCallLimit' },
    ],
    notesLeftOut: 0,
  }, names)
  assert.deepEqual(lines, [
    `[daraz print] shop-one: group-failed, 3 orders: ${DARAZ_SAID}`,
    `[daraz print] shop-one: no-document, order 900000000000002: ${DARAZ_SAID}`,
    '[daraz print] shop-two: not-in-answer, order 900000000000003: Daraz answered without 1 of the 3 orders asked for',
    '[daraz print] shop-two: busy, 2 orders: Daraz /order/document/get: ApiCallLimit',
  ])
})

test('the log says why a shop could not be read, a refused token included', () => {
  const lines = logLines({
    failed: [
      { shopId: 's1', code: 'NOT_CONNECTED' },
      { shopId: 's2', code: 'REFUSED', message: 'Daraz /order/document/get: IllegalAccessToken The specified access token is invalid' },
      { shopId: 's1', code: 'SETUP', message: 'Daraz tokens could not be decrypted' },
      { shopId: 'gone', code: 'EXPIRED' },
    ],
  }, names)
  assert.deepEqual(lines, [
    '[daraz print] shop-one: NOT_CONNECTED',
    '[daraz print] shop-two: REFUSED: Daraz /order/document/get: IllegalAccessToken The specified access token is invalid',
    '[daraz print] shop-one: SETUP: Daraz tokens could not be decrypted',
    '[daraz print] shop: EXPIRED',
  ])
})

test('a log line never quotes what a parse error read, is one line, and is short', () => {
  // A parse error quotes the text it could not read, and for a shop's set-up that text is the opened token record.
  const parse = logLines({ failed: [{ shopId: 's1', code: 'SETUP', message: 'Unexpected token \'x\', "{"access_token":"SECRET"... is not valid JSON' }] }, names)
  assert.deepEqual(parse, ['[daraz print] shop-one: SETUP: the stored Daraz tokens could not be read'])

  const [long] = logLines({ failed: [], notes: [{ shopId: 's1', orderIds: ['o1'], reason: 'no-document', message: 'x'.repeat(900) }] }, names)
  assert.ok(long.endsWith('x'.repeat(300)))
  assert.ok(!long.endsWith('x'.repeat(301)))

  const [split] = logLines({ failed: [], notes: [{ shopId: 's1', orderIds: ['o1'], reason: 'no-document', message: 'first\n[daraz print] second' }] }, names)
  assert.equal(split, '[daraz print] shop-one: no-document, order 900000000000001: first [daraz print] second')
})

test('the log says how many causes were not kept, and nothing when there is nothing to say', () => {
  assert.deepEqual(logLines({ failed: [], notes: [], notesLeftOut: 0 }, names), [])
  assert.deepEqual(logLines({ failed: [] }, names), [])
  const lines = logLines({ failed: [], notes: [{ shopId: 's1', orderIds: ['o1'], reason: 'no-document', message: DARAZ_SAID }], notesLeftOut: 29 }, names)
  assert.equal(lines.length, 2)
  assert.equal(lines[1], '[daraz print] 29 more causes not shown')
})

// ── A list that got shorter ─────────────────────────────────────────────────

test('a page past the end of a list is its last page, never an empty one', () => {
  // 40 orders not printed, the packer on page 2 prints the 15 there: 25 are left, on one page.
  assert.deepEqual(pageWithin(2, 25, 25), { page: 1, totalPages: 1 })
  // 75, two pages printed from page 2.
  assert.deepEqual(pageWithin(3, 50, 25), { page: 2, totalPages: 2 })
  assert.deepEqual(pageWithin(99, 26, 25), { page: 2, totalPages: 2 })
  // A page that exists is the page asked for.
  assert.deepEqual(pageWithin(1, 75, 25), { page: 1, totalPages: 3 })
  assert.deepEqual(pageWithin(3, 75, 25), { page: 3, totalPages: 3 })
  // An empty list has one page, the first.
  assert.deepEqual(pageWithin(1, 0, 25), { page: 1, totalPages: 1 })
  assert.deepEqual(pageWithin(7, 0, 25), { page: 1, totalPages: 1 })
  // Whatever is asked for, the answer is a whole page number from 1 up.
  for (const odd of [0, -3, NaN, undefined, null, 1.9, '2x']) assert.deepEqual(pageWithin(odd, 75, 25), { page: 1, totalPages: 3 }, String(odd))
  assert.deepEqual(pageWithin(2.9, 75, 25), { page: 2, totalPages: 3 })
})
