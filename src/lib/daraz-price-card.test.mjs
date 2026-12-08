import test from 'node:test'
import assert from 'node:assert/strict'
import { defaultOfDraft, defaultWords, draftOf, previewOf, ruleOfDraft } from './daraz-price-card.mjs'

const NONE = { mode: 'NONE', value: 0 }

test('draftOf: a stored rule reads back into the control, sign as Above / Below', () => {
  assert.deepEqual(draftOf({ mode: 'DEFAULT', value: 0 }), { choice: 'DEFAULT', direction: 'above', amount: '' })
  assert.deepEqual(draftOf({ mode: 'PERCENT', value: 10 }), { choice: 'PERCENT', direction: 'above', amount: '10' })
  assert.deepEqual(draftOf({ mode: 'AMOUNT', value: -50 }), { choice: 'AMOUNT', direction: 'below', amount: '50' })
})

test('ruleOfDraft: Below makes the value negative; bounds and blanks are errors', () => {
  assert.deepEqual(ruleOfDraft({ choice: 'AMOUNT', direction: 'below', amount: '50' }), { mode: 'AMOUNT', value: -50 })
  assert.deepEqual(ruleOfDraft({ choice: 'PERCENT', direction: 'above', amount: '12.5' }), { mode: 'PERCENT', value: 12.5 })
  assert.deepEqual(ruleOfDraft({ choice: 'SAME', direction: 'above', amount: '9' }), { mode: 'SAME', value: 0 })
  assert.deepEqual(ruleOfDraft({ choice: 'DEFAULT', direction: 'above', amount: '' }), { mode: 'DEFAULT', value: 0 })
  assert.ok(ruleOfDraft({ choice: 'PERCENT', direction: 'below', amount: '60' }).error)
  assert.ok(ruleOfDraft({ choice: 'PERCENT', direction: 'above', amount: '101' }).error)
  assert.ok(ruleOfDraft({ choice: 'AMOUNT', direction: 'above', amount: '10.5' }).error)
  assert.ok(ruleOfDraft({ choice: 'AMOUNT', direction: 'above', amount: '' }).error)
  assert.ok(ruleOfDraft({ choice: 'AMOUNT', direction: 'above', amount: '-5' }).error)
})

test('defaultOfDraft: the settings control → what POST /api/admin/daraz/margin takes', () => {
  assert.deepEqual(defaultOfDraft({ choice: 'NONE', direction: 'below', amount: '30' }), { mode: 'NONE', value: 0 })
  assert.deepEqual(defaultOfDraft({ choice: 'PERCENT', direction: 'below', amount: '5' }), { mode: 'PERCENT', value: -5 })
  assert.deepEqual(defaultOfDraft({ choice: 'AMOUNT', direction: 'above', amount: '100' }), { mode: 'AMOUNT', value: 100 })
  assert.ok(defaultOfDraft({ choice: 'AMOUNT', direction: 'above', amount: '200000' }).error)
  assert.ok(defaultOfDraft({ choice: 'SAME', direction: 'above', amount: '' }).error)
  // A default reads back the same way a rule does.
  assert.deepEqual(draftOf({ mode: 'NONE', value: 0 }), { choice: 'NONE', direction: 'above', amount: '' })
})

test('defaultWords:the shop default in plain words', () => {
  assert.equal(defaultWords(NONE), 'None (same as Daraz)')
  assert.equal(defaultWords({ mode: 'PERCENT', value: 10 }), '10% above Daraz')
  assert.equal(defaultWords({ mode: 'AMOUNT', value: -50 }), 'Rs 50 below Daraz')
})

test('previewOf: the price PUT would write, from the stored Daraz figures', () => {
  const daraz = { price: 1000, salePrice: null }
  assert.equal(previewOf({ mode: 'PERCENT', value: 10 }, NONE, daraz).line, 'Website price will be Rs 1,100 (Daraz Rs 1,000 plus Rs 100).')
  assert.equal(previewOf({ mode: 'AMOUNT', value: -50 }, NONE, daraz).line, 'Website price will be Rs 950 (Daraz Rs 1,000 minus Rs 50).')
  assert.equal(previewOf({ mode: 'SAME', value: 0 }, { mode: 'PERCENT', value: 10 }, daraz).line, 'Website price will be Rs 1,000, the same as Daraz.')
  // DEFAULT follows the shop default.
  assert.equal(previewOf({ mode: 'DEFAULT', value: 0 }, { mode: 'AMOUNT', value: 20 }, daraz).line, 'Website price will be Rs 1,020 (Daraz Rs 1,000 plus Rs 20).')
  assert.match(previewOf({ mode: 'PERCENT', value: 10 }, NONE, daraz).note, /rewritten from Daraz/)
})

test('previewOf: the margin is measured on what the customer pays, the sale when there is one', () => {
  const line = previewOf({ mode: 'AMOUNT', value: 100 }, NONE, { price: 1200, salePrice: 900 }).line
  assert.equal(line, 'Website price will be Rs 1,000 (Daraz Rs 900 plus Rs 100).')
})

test('previewOf: a margin that would go to 0 clamps to Rs 1', () => {
  const line = previewOf({ mode: 'AMOUNT', value: -5000 }, NONE, { price: 1000, salePrice: null }).line
  assert.equal(line, 'Website price will be Rs 1 (Daraz Rs 1,000 minus Rs 999).')
})

test('previewOf: Manual and no stored Daraz price give no line, only the note', () => {
  const manual = previewOf({ mode: 'MANUAL', value: 0 }, NONE, { price: 1000, salePrice: null })
  assert.equal(manual.line, null)
  assert.match(manual.note, /daily sync will not change/)
  const waiting = previewOf({ mode: 'PERCENT', value: 10 }, NONE, { price: null, salePrice: null })
  assert.equal(waiting.line, null)
  assert.match(waiting.note, /next daily sync or Check now/)
})
