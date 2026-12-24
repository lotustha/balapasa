import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseDraft, confirmCode, newCode, canConfirm, totalMoved, pickOption, summaryText, refusalText, nepalDayStart,
  emptyDraft, MAX_LINES, SUMMARY_TTL_MS, plainYes, agreedCode, placedText, againText, LANGS, justPlaced, READ_MS, JUST_PLACED_MS,
} from './order-draft.ts'

const NOW = new Date('2026-12-22T10:00:00Z')
const LIMITS = { maxTotal: 10000, maxPerDay: 2 }
const line = (n = 1) => ({ productId: `p${n}`, variantId: null, slug: `s${n}`, name: `Item ${n}`, quantity: 1 })
const shown = (over = {}) => ({ code: '4821', total: 775, subtotal: 675, delivery: 100, discount: 0, deliveryLabel: 'Pick & Drop', at: NOW.toISOString(), ...over })
const draft = (over = {}) => ({ ...emptyDraft(), lines: [line()], name: 'Ram', phone: '9800000000', address: 'Sitapaila, Kathmandu', shown: shown(), ...over })

test('confirmCode: only a message that is exactly CONFIRM and four digits', () => {
  assert.equal(confirmCode('confirm 4821'), '4821')
  assert.equal(confirmCode('  CONFIRM #4821 '), '4821')
  assert.equal(confirmCode('Confirm\t4821'), '4821')
  for (const t of ['confirm 48211', 'confirm 482', 'please confirm 4821', 'confirm', 'confirm 4821 now', 'confirm४८२१', '', 'CONFIRM4821']) {
    assert.equal(confirmCode(t), null, t)
  }
  assert.equal(confirmCode(undefined), null)
})

test('newCode: always four digits', () => {
  assert.equal(newCode(() => 0), '1000')
  assert.equal(newCode(() => 0.999999), '9999')
  assert.equal(newCode(() => 1), '9999')
  assert.match(newCode(), /^\d{4}$/)
})

test('canConfirm: every refusal, then ok', () => {
  const why = (d, code = '4821', today = 0, now = NOW) => { const r = canConfirm(d, code, now, LIMITS, today); return r.ok ? 'ok' : r.why }
  assert.equal(why(draft({ shown: null })), 'none')
  assert.equal(why(draft({ lines: [] })), 'none')
  assert.equal(why(draft(), '1111'), 'code')
  assert.equal(why(draft(), '4821', 0, new Date(NOW.getTime() + SUMMARY_TTL_MS + 1000)), 'expired')
  assert.equal(why(draft({ shown: shown({ at: 'nonsense' }) })), 'expired')
  assert.equal(why(draft({ claimedAt: NOW.toISOString() })), 'claimed')
  assert.equal(why(draft({ placedOrderId: 'o1' })), 'placed')
  assert.equal(why(draft({ placedOrderId: 'o1' }), '0000'), 'placed')
  assert.equal(why(draft({ shown: shown({ total: 10001 }) })), 'max_total')
  assert.equal(why(draft({ shown: shown({ total: 10000 }) })), 'ok')
  assert.equal(why(draft(), '4821', 2), 'max_day')
  assert.equal(why(draft(), '4821', 1), 'ok')
  assert.equal(why(draft(), '4821', 0, new Date(NOW.getTime() + SUMMARY_TTL_MS - 1000)), 'ok')
})

test('totalMoved: under a rupee is rounding', () => {
  assert.equal(totalMoved(775, 775), false)
  assert.equal(totalMoved(775, 775.4), false)
  assert.equal(totalMoved(775, 776), true)
  assert.equal(totalMoved(775, 774), true)
  assert.equal(totalMoved(775, NaN), true)
})

test('pickOption: cheapest that is not Express or store pickup', () => {
  const opts = [
    { id: 'pnd-express', provider: 'PICKNDROP', finalCharge: 0 },
    { id: 'store-pickup', provider: 'STORE_PICKUP', finalCharge: 50 },
    { id: 'pathao', provider: 'PATHAO', finalCharge: 120 },
    { id: 'pnd', provider: 'PICKNDROP', finalCharge: 100 },
  ]
  assert.equal(pickOption(opts).id, 'pnd')
  assert.equal(pickOption(opts.slice(0, 2)), null)
  assert.equal(pickOption([]), null)
  assert.equal(pickOption([{ id: 'x', provider: 'COURIER', finalCharge: NaN }]), null)
})

test('parseDraft: malformed input is dropped, never thrown on', () => {
  assert.deepEqual(parseDraft(null), emptyDraft())
  assert.deepEqual(parseDraft('x'), emptyDraft())
  assert.deepEqual(parseDraft([]), emptyDraft())
  const many = Array.from({ length: 8 }, (_, i) => line(i))
  const d = parseDraft({ lines: [{ ...line(), quantity: 0 }, { ...line(), quantity: 6 }, { ...line(), productId: '' }, ...many], shown: { code: '48a1', total: 1 }, phone: 9 })
  assert.equal(d.lines.length, MAX_LINES)
  assert.equal(d.shown, null)
  assert.equal(d.phone, '')
  const ok = parseDraft(JSON.parse(JSON.stringify(draft())))
  assert.deepEqual(ok, draft())
  assert.equal(parseDraft({ lang: 'nepali' }).lang, 'nepali')
  assert.equal(parseDraft({ lang: 'klingon' }).lang, 'english')
})

test('summaryText: server-written, reads like a person, ends with the question, never a code', () => {
  const view = {
    lines: [{ name: 'Period Belt | Menstrual Cramp Relief Heating Belt for Women | Electric Warming Pad', quantity: 1, lineTotal: 675 }],
    subtotal: 675, delivery: 100, deliveryLabel: 'Pick & Drop', discount: 0, total: 775,
    name: 'Ram', phone: '9800000000', address: 'Sitapaila, Kathmandu', code: '4821', lang: 'romanised_nepali',
  }
  assert.equal(summaryText(view), [
    '1 x Period Belt: Rs 675', 'Delivery: Rs 100', 'Jamma: Rs 775 (cash on delivery)',
    'Pathaune thau: Ram, 9800000000, Sitapaila, Kathmandu', '', 'Order garnu hunxa?',
  ].join('\n'))
  for (const lang of LANGS) {
    const t = summaryText({ ...view, lang })
    assert.ok(!/confirm/i.test(t) && !t.includes('4821') && t.endsWith('?') && t.includes('Rs 775'), lang)
  }
  const free = summaryText({ ...view, lang: 'english', delivery: 0, discount: 200, total: 5800 })
  assert.ok(free.includes('Delivery: free') && free.includes('Discount: - Rs 200') && free.endsWith('Shall I place the order?'))
  const variant = summaryText({ ...view, lines: [{ name: 'Desk Lamp | LED | USB (White)', quantity: 2, lineTotal: 10 }] })
  assert.ok(variant.startsWith('2 x Desk Lamp (White): Rs 10'))
  const named = (name) => summaryText({ ...view, lines: [{ name, quantity: 1, lineTotal: 10 }] }).split('\n')[0]
  assert.equal(named('Shoes | Running (Black (42))'), '1 x Shoes (Black (42)): Rs 10')
  assert.ok(named(`${'Long words here '.repeat(6)}(Black / XL)`).endsWith('... (Black / XL): Rs 10'))
  assert.equal(named('Belt (odd'), '1 x Belt (odd: Rs 10')
})

test('placedText and againText: every language, with the amount and the link', () => {
  for (const lang of LANGS) {
    const t = placedText(lang, { code: 'DZ-1', total: 1775, link: 'https://x/track' })
    assert.ok(t.includes('DZ-1') && t.includes('Rs 1,775') && t.includes('https://x/track'), lang)
    assert.ok(!placedText(lang, { code: '', total: 5, link: 'L' }).includes('L'), lang)
    assert.ok(againText(lang, 'old') !== againText(lang, 'price'))
  }
})

const YESES = [
  'hunxa', 'Huncha', 'hunxa confirm gardunus'.replace('gardunus', 'gardinus'), 'yes hunxa confirm gardinus', 'yes', 'Yes!', 'ok', 'OK confirm', 'yes, confirm my order',
  'hajur ho', 'ho', 'hajur, pathaidinus', 'correct', 'sahi xa', 'go ahead', 'place order', 'Place the order please'.slice(0, 15), 'yes i confirm', 'ok thanks', 'hunxa dhanyabad', 'hunxa ji', 'okk', 'garxu', 'गर्छु', 'गर्दिनुहोस्', 'hunxa 🙏', 'la hunxa', 'thik xa', 'order gardinus na', 'gardinu na', 'pathaidinu hai', '👍', 'ok 👍🏽', 'हुन्छ', 'हुन्छ, पठाइदिनुस्', 'अर्डर गर्नुहोस्', 'yes please', 'garnus',
  'hunxa confirm gardunus',
]
const NOT_YES = [
  '', '   ', 'no', 'hudaina', 'hunna', 'xaina', 'na gardinus', 'nagarnus', 'order na garnus', 'cancel', 'hunxa?', 'confirm huncha?', 'yes but change address', 'ok 2 ota pathaidinus',
  'hunxa tara address Kalanki ho', 'not ok', 'do not order', 'wait', 'pachi garxu', 'bholi pathaidinus', 'la', 'order', 'please', 'na', '👎', 'yes 👎', '🙏', 'yes or no', 'correct my order', 'please correct the order', 'correct it', 'correct the place', 'confirm ho', 'yo sahi ho', 'order confirmed', 'hajur', 'thanks', 'ok ⛔', '🛑 ok', 'yes 🙅', 'yes and', '😡 ok',
  'price ali ghataunu', 'पठाउनु पर्दैन', 'हुँदैन', 'confirm 4821', 'yes '.repeat(30), undefined, null, 5,
]
test('plainYes: a clear yes in any script, nothing more', () => {
  for (const t of YESES) assert.equal(plainYes(t), true, t)
  for (const t of NOT_YES) assert.equal(plainYes(t), false, String(t))
})

test('agreedCode: a yes counts only as the answer to the live summary', () => {
  const ago = (ms) => new Date(NOW.getTime() - ms)
  const agreed = (t, d, rows, onSite = false) => agreedCode(t, d, rows, NOW, onSite)
  const sum = { direction: 'OUT', sender: 'BOT', content: 's', status: 'SENT', meta: { orderSummary: { code: '4821' } }, createdAt: ago(20_000) }
  const inn = (content) => ({ direction: 'IN', sender: 'CUSTOMER', content, status: 'SENT', meta: null, createdAt: ago(10_000) })
  const bot = { ...sum, meta: null }
  assert.equal(agreed('hunxa', draft(), [sum]), '4821')
  assert.equal(agreed('confirm gardinus', draft(), [inn('hunxa'), sum]), '4821', 'two quick yeses')
  assert.equal(agreed('hunxa', draft(), [inn('2 ota pathaunu'), sum]), null, 'an unanswered change in between')
  assert.equal(agreed('yes', draft(), [bot, inn('warranty xa?'), sum]), null, 'the bot said something else since')
  assert.equal(agreed('yes', draft(), [{ ...sum, sender: 'STAFF' }]), null)
  assert.equal(agreed('yes', draft(), [{ ...sum, status: 'FAILED' }]), null, 'the customer never got it')
  assert.equal(agreed('yes', draft(), [{ ...sum, meta: { orderSummary: { code: '1111' } } }]), null, 'an older summary')
  assert.equal(agreed('yes', draft({ shown: null }), [sum]), null)
  assert.equal(agreed('yes', draft({ placedOrderId: 'o1' }), [sum]), null)
  assert.equal(agreed('yes but red', draft(), [sum]), null)
  assert.equal(agreed('yes', draft(), []), null)
  assert.equal(agreed('yes', draft(), [{ ...sum, status: 'FAILED' }], true), '4821', 'on the website it is on screen')
  const fresh = { ...sum, createdAt: ago(READ_MS - 1000) }
  assert.equal(agreed('yes', draft(), [fresh, inn('hunxa')]), null, 'a changed summary the second yes has not read')
  assert.equal(agreed('yes', draft(), [{ ...sum, createdAt: ago(READ_MS + 1000) }, inn('hunxa')]), '4821')
  assert.equal(agreed('yes', draft(), [fresh, inn('Sitapaila')]), '4821', 'a quick yes to a first summary')
})

test('justPlaced: only for a short while after the order', () => {
  const at = (ms) => new Date(NOW.getTime() - ms).toISOString()
  assert.equal(justPlaced(draft({ placedOrderId: 'o', claimedAt: at(1000) }), NOW), true)
  assert.equal(justPlaced(draft({ placedOrderId: 'o', claimedAt: at(JUST_PLACED_MS + 1) }), NOW), false)
  assert.equal(justPlaced(draft({ claimedAt: at(1000) }), NOW), false)
  assert.equal(justPlaced(draft({ placedOrderId: 'o' }), NOW), false)
})

test('refusalText: every reason has plain words, limits named', () => {
  for (const w of ['none', 'code', 'expired', 'claimed', 'placed', 'max_total', 'max_day']) assert.ok(refusalText(w, LIMITS).length > 20, w)
  assert.ok(refusalText('max_total', LIMITS).includes('Rs 10,000'))
  assert.ok(refusalText('max_day', LIMITS).includes('2 chat orders'))
})

test('nepalDayStart: midnight in Nepal is 18:15 UTC the day before', () => {
  assert.equal(nepalDayStart(new Date('2026-12-22T20:00:00Z')).toISOString(), '2026-12-22T18:15:00.000Z')
  assert.equal(nepalDayStart(new Date('2026-12-22T18:14:59Z')).toISOString(), '2026-12-21T18:15:00.000Z')
})
