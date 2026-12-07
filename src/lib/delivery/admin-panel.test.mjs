import { test } from 'node:test'
import assert from 'node:assert/strict'
import { customerChoiceId, quoteShift, canBook } from './admin-panel.ts'

const opt = (id, provider, name, charge) => ({ id, provider, providerLabel: name, name, charge, eta: null, estimated: false })
const list = [
  opt('HELLOSERVICE:door', 'HELLOSERVICE', 'Hello Service', 75),
  opt('pnd-standard', 'PICKNDROP', 'Pick & Drop', 135),
  opt('pnd-express', 'PICKNDROP', 'Pick & Drop Express', 250),
  opt('pathao-1', 'PATHAO', 'Pathao Bike', 160),
  opt('pathao-2', 'PATHAO', 'Pathao Car', 210),
]

test('customerChoiceId: the option of the partner the customer chose', () => {
  assert.equal(customerChoiceId(list, { shippingProvider: 'HELLOSERVICE', shippingOption: 'Hello Service', quotedCharge: 75, expressDelivery: false }), 'HELLOSERVICE:door')
  assert.equal(customerChoiceId(list, { shippingProvider: 'PICKNDROP', shippingOption: 'Pick & Drop - Kalanki', quotedCharge: 135, expressDelivery: false }), 'pnd-standard')
})

test('customerChoiceId: several options of one partner: express flag, then the quoted charge, then the name', () => {
  assert.equal(customerChoiceId(list, { shippingProvider: 'PICKNDROP', shippingOption: 'Pick & Drop', quotedCharge: null, expressDelivery: true }), 'pnd-express')
  assert.equal(customerChoiceId(list, { shippingProvider: 'PATHAO', shippingOption: 'Pathao', quotedCharge: 210, expressDelivery: false }), 'pathao-2')
  assert.equal(customerChoiceId(list, { shippingProvider: 'PATHAO', shippingOption: 'Pathao Car', quotedCharge: 999, expressDelivery: false }), 'pathao-2')
  assert.equal(customerChoiceId(list, { shippingProvider: 'PATHAO', shippingOption: 'Pathao', quotedCharge: null, expressDelivery: false }), 'pathao-1')   // cheapest first
})

test('customerChoiceId: older orders name the partner only in shippingOption; unknown gives null', () => {
  assert.equal(customerChoiceId(list, { shippingProvider: null, shippingOption: 'Pathao Bike', quotedCharge: null, expressDelivery: false }), 'pathao-1')
  assert.equal(customerChoiceId(list, { shippingProvider: null, shippingOption: 'Hello Service - Pokhara', quotedCharge: null, expressDelivery: false }), 'HELLOSERVICE:door')
  assert.equal(customerChoiceId(list, { shippingProvider: null, shippingOption: 'Standard Courier', quotedCharge: null, expressDelivery: false }), null)
  assert.equal(customerChoiceId([], { shippingProvider: 'PATHAO', shippingOption: 'Pathao', quotedCharge: null, expressDelivery: false }), null)
  assert.equal(customerChoiceId(list, { shippingProvider: 'PATHAO', shippingOption: null, quotedCharge: null, expressDelivery: false }), 'pathao-1')
})

test('quoteShift: points at the charge action only when the new quote differs from the old one', () => {
  const same = quoteShift({ newQuote: 135, quotedCharge: 135, paid: 135 })
  assert.deepEqual(same, { differs: false, text: null })
  const more = quoteShift({ newQuote: 160, quotedCharge: 135, paid: 135 })
  assert.equal(more.differs, true)
  assert.match(more.text, /Rs 160/)
  assert.match(more.text, /Rs 135/)
  assert.match(more.text, /Rs 25 more/)
  assert.match(more.text, /Change customer's delivery charge/)
  assert.match(quoteShift({ newQuote: 100, quotedCharge: 135, paid: 0 }).text, /Rs 35 less/)
})

test('quoteShift: without a saved quote it compares with what the customer paid; with neither it says nothing', () => {
  assert.equal(quoteShift({ newQuote: 160, quotedCharge: null, paid: 135 }).differs, true)
  assert.deepEqual(quoteShift({ newQuote: 160, quotedCharge: null, paid: 0 }), { differs: false, text: null })   // free delivery: nothing to compare
  assert.deepEqual(quoteShift({ newQuote: null, quotedCharge: 135, paid: 135 }), { differs: false, text: null })
  assert.equal(quoteShift({ newQuote: 135.4, quotedCharge: 135, paid: 135 }).differs, false)                       // under a rupee is rounding
})

test('canBook: needs a chosen option, and not while quoting or booking', () => {
  assert.deepEqual(canBook({ optionId: null, quoting: false, booking: false }), { ok: false, reason: 'Choose a delivery partner' })
  assert.deepEqual(canBook({ optionId: 'pnd-standard', quoting: true, booking: false }), { ok: false, reason: 'Getting delivery options' })
  assert.deepEqual(canBook({ optionId: 'pnd-standard', quoting: false, booking: true }), { ok: false, reason: 'Booking' })
  assert.deepEqual(canBook({ optionId: 'pnd-standard', quoting: false, booking: false }), { ok: true })
})
