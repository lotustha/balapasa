import test from 'node:test'
import assert from 'node:assert/strict'
import { MAX_PRINT_ORDERS } from './print-rules.ts'
import { MAX_SEND, TOO_MANY, PAPERS, DEFAULT_PAPER, choices, markOf, stateOf, outcome, resultLine, paperOf, listView } from './print-choices.ts'

// Invented fixtures only.
let next = 1
function order(states = {}, marks = {}) {
  const n = next++
  return {
    id: `o${n}`, shopId: 's1', externalId: `9000${n}`,
    labelPrintedAt: null, invoicePrintedAt: null, pickListPrintedAt: null, ...marks,
    print: { label: 'due', invoice: 'due', pickList: 'due', ...states },
  }
}
const many = (count, states, marks) => Array.from({ length: count }, () => order(states, marks))
const shop = (more = {}) => ({ id: 's1', name: 'TrendWave', copy: 'TrendWave: Daraz orders as copied at 10:02 (9 min ago)', age: '9 min ago', warning: null, ...more })
const ids = list => list.map(o => o.id)

test('the ceiling is the server\'s own', () => {
  assert.equal(MAX_SEND, MAX_PRINT_ORDERS)
  assert.equal(TOO_MANY, 'Print up to 200 orders at a time.')
})

test('the four papers are the server\'s exact strings, A4 first and the one chosen when nothing is remembered', () => {
  assert.deepEqual(PAPERS.map(p => p.value), ['a4', 'a4x2', '115x160', 'printer'])
  assert.equal(PAPERS[0].label, 'A4, one label a sheet')
  assert.equal(PAPERS[1].label, 'A4, two labels a sheet')
  assert.equal(DEFAULT_PAPER, 'a4')
  assert.equal(paperOf('a4'), 'a4')
  assert.equal(paperOf('a4x2'), 'a4x2')
  assert.equal(paperOf('115x160'), '115x160')
  assert.equal(paperOf('printer'), 'printer')
  assert.equal(paperOf('letter'), 'a4')
  assert.equal(paperOf(null), 'a4')
})

test('stateOf and markOf read the column of the paper asked for', () => {
  const o = order({ label: 'printed', invoice: 'none', pickList: 'due' }, { labelPrintedAt: 'L', invoicePrintedAt: 'I', pickListPrintedAt: null })
  assert.deepEqual(['label', 'invoice', 'pick-list'].map(k => stateOf(k, o)), ['printed', 'none', 'due'])
  assert.deepEqual(['label', 'invoice', 'pick-list'].map(k => markOf(k, o)), ['L', 'I', null])
})

test('labels: the line counts new, already printed and nothing to print, and only the named orders are sent', () => {
  const due = many(3, { label: 'due' }), printed = many(9, { label: 'printed' }), none = many(2, { label: 'none' })
  const c = choices('label', [...none, ...due, ...printed], [shop()])
  assert.equal(c.line, '14 ticked: 3 new, 9 already printed, 2 with nothing to print (shipped or cancelled)')
  assert.equal(c.fresh.text, 'Print the 3 new ones')
  assert.deepEqual(c.fresh.ids, ids(due))
  assert.equal(c.fresh.reprint, false)
  assert.equal(c.fresh.ask, false)
  assert.equal(c.fresh.blocked, null)
  assert.equal(c.again.text, 'Print all 12 again')
  assert.deepEqual(c.again.ids.sort(), ids([...due, ...printed]).sort())
  assert.equal(c.again.reprint, true)
  assert.equal(c.again.ask, false)
  assert.equal(c.waitingLine, null)
  assert.equal(c.ask, null)
  for (const o of none) for (const choice of [c.fresh, c.again]) assert.ok(!choice.ids.includes(o.id))
})

test('labels: orders without a tracking number get their own line and "Ask Daraz anyway"', () => {
  const due = many(3, { label: 'due' }), printed = many(5, { label: 'printed' }), waiting = many(4, { label: 'waiting' }), none = many(1, { label: 'none' })
  const c = choices('label', [...due, ...printed, ...waiting, ...none], [shop()])
  assert.equal(c.waitingLine, '8 of 12 have a label in our copy (copied from Daraz 9 min ago)')
  assert.equal(c.ask.text, 'Ask Daraz for the other 4 anyway')
  assert.deepEqual(c.ask.ids.sort(), ids([...due, ...waiting]).sort())
  assert.equal(c.ask.ask, true)
  assert.equal(c.ask.reprint, false)
  assert.ok(!c.fresh.ids.some(id => ids(waiting).includes(id)))
  assert.ok(!c.again.ids.some(id => ids(waiting).includes(id)))
})

test('labels: nothing in our copy still leaves asking Daraz open', () => {
  const waiting = many(5, { label: 'waiting' })
  const c = choices('label', waiting, [shop({ age: '3 h ago' })])
  assert.equal(c.waitingLine, '0 of 5 have a label in our copy (copied from Daraz 3 h ago)')
  assert.equal(c.ask.text, 'Ask Daraz for the other 5 anyway')
  assert.equal(c.ask.blocked, null)
  assert.equal(c.ask.ids.length, 5)
  assert.deepEqual(c.fresh.ids, [])
  assert.equal(c.again, null)
})

test('labels: the age is left out with more than one shop, and worded for a copy that never ran', () => {
  const waiting = many(2, { label: 'waiting' })
  assert.equal(choices('label', waiting, [shop(), shop({ id: 's2' })]).waitingLine, '0 of 2 have a label in our copy')
  assert.equal(choices('label', waiting, [shop({ age: 'Never' })]).waitingLine, '0 of 2 have a label in our copy (never copied from Daraz)')
  assert.equal(choices('label', waiting, [shop({ age: 'Just now' })]).waitingLine, '0 of 2 have a label in our copy (copied from Daraz just now)')
  assert.equal(choices('label', waiting, []).waitingLine, '0 of 2 have a label in our copy')
})

test('invoices and the pick list: the same line and two buttons, never "ask"', () => {
  for (const [kind, key] of [['invoice', 'invoice'], ['pick-list', 'pickList']]) {
    const due = many(2, { [key]: 'due', label: 'waiting' }), printed = many(1, { [key]: 'printed', label: 'waiting' }), none = many(1, { [key]: 'none' })
    const c = choices(kind, [...due, ...printed, ...none], [shop()])
    assert.equal(c.line, '4 ticked: 2 new, 1 already printed, 1 with nothing to print (shipped or cancelled)')
    assert.equal(c.fresh.text, 'Print the 2 new ones')
    assert.equal(c.again.text, 'Print all 3 again')
    assert.equal(c.ask, null)
    assert.equal(c.waitingLine, null)
  }
})

test('the words fit one order, and a line with nothing left out does not mention it', () => {
  const one = choices('pick-list', [order()], [shop()])
  assert.equal(one.line, '1 ticked: 1 new, 0 already printed')
  assert.equal(one.fresh.text, 'Print the 1 new one')
  assert.equal(one.again, null)
  const done = choices('pick-list', [order({ pickList: 'printed' })], [shop()])
  assert.equal(done.fresh.text, 'Nothing new to print')
  assert.deepEqual(done.fresh.ids, [])
  assert.equal(done.again.text, 'Print it again')
  assert.equal(choices('label', [order({ label: 'waiting' })], [shop()]).ask.text, 'Ask Daraz for the other one anyway')
})

test('more than 200 orders to send blocks that button only, with the server\'s sentence', () => {
  const due = many(150, { label: 'due' }), printed = many(60, { label: 'printed' })
  const c = choices('label', [...due, ...printed], [shop()])
  assert.equal(c.fresh.blocked, null)
  assert.equal(c.again.ids.length, 210)
  assert.equal(c.again.blocked, TOO_MANY)
  assert.equal(choices('label', many(200, { label: 'due' }), [shop()]).fresh.blocked, null)
  assert.equal(choices('label', many(201, { label: 'due' }), [shop()]).fresh.blocked, TOO_MANY)
})

test('after a print: orders whose mark changed are the marked ones, the rest are not', () => {
  const a = order(), b = order({}, { pickListPrintedAt: '2026-11-29T04:00:00.000Z' }), c = order(), gone = order()
  const sent = [a, b, c, gone].map(o => ({ id: o.id, mark: markOf('pick-list', o) }))
  const before = outcome('pick-list', sent, [a, b, c, gone])
  assert.deepEqual(before, { changed: false, marked: [], notMarked: ids([a, b, c, gone]) })
  const answer = [
    { ...a, pickListPrintedAt: '2026-11-29T04:17:00.000Z' },
    { ...b, pickListPrintedAt: '2026-11-29T04:17:00.000Z' },   // printed again: the time moved
    { ...c, invoicePrintedAt: '2026-11-29T04:17:00.000Z' },    // another paper's mark is not this print
  ]                                                             // `gone` is no longer the caller's
  assert.deepEqual(outcome('pick-list', sent, answer), { changed: true, marked: ids([a, b]), notMarked: ids([c, gone]) })
})

test('after a print: a mark that was cleared meanwhile is not counted as printed', () => {
  const a = order({}, { labelPrintedAt: '2026-11-29T04:00:00.000Z' })
  const sent = [{ id: a.id, mark: markOf('label', a) }]
  assert.deepEqual(outcome('label', sent, [{ ...a, labelPrintedAt: null }]), { changed: false, marked: [], notMarked: [a.id] })
})

test('the result line says how many were marked and what stays ticked', () => {
  assert.equal(resultLine('label', 35, 5), 'Labels: 35 marked as printed, 5 not marked. The print tab says why. The 5 are still ticked.')
  assert.equal(resultLine('invoice', 2, 1), 'Invoices: 2 marked as printed, 1 not marked. The print tab says why. It is still ticked.')
  assert.equal(resultLine('pick-list', 3, 0), 'Pick list: 3 marked as printed.')
  assert.equal(resultLine('label', 0, 4), 'No order was marked as printed. The print tab says why.')
})

test('a list that shrank under the reader is shown from its last page, never as empty', () => {
  // 40 not printed, the 15 on page 2 printed: the 25 left are on page 1.
  assert.deepEqual(listView(2, { total: 25, totalPages: 1 }), { page: 1, empty: false })
  // 75, pages 1 and 2 ticked and printed while on page 2: one page is left.
  assert.deepEqual(listView(2, { total: 25, totalPages: 1 }), { page: 1, empty: false })
  // Another packer's prints shortened the list by a page.
  assert.deepEqual(listView(3, { total: 50, totalPages: 2 }), { page: 2, empty: false })
  // A page that exists stays.
  assert.deepEqual(listView(2, { total: 50, totalPages: 2 }), { page: 2, empty: false })
  assert.deepEqual(listView(1, { total: 3, totalPages: 1 }), { page: 1, empty: false })
})

test('only a list with no orders at all gets its empty sentence', () => {
  assert.deepEqual(listView(1, { total: 0, totalPages: 1 }), { page: 1, empty: true })
  assert.deepEqual(listView(4, { total: 0, totalPages: 1 }), { page: 1, empty: true })
  assert.equal(listView(4, { total: 1, totalPages: 1 }).empty, false)
})
