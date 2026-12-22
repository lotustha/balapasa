import { test } from 'node:test'
import assert from 'node:assert/strict'
import { moneyAmounts, numbersIn, grounded, unverifiedAmounts, scrub, asciiDigits } from './loop.ts'

test('money amounts in English, Nepali script and romanised Nepali', () => {
  assert.deepEqual(moneyAmounts('Rs 1,250 and Rs.150 and NPR 99'), [1250, 150, 99])
  assert.deepEqual(moneyAmounts('यसको मूल्य रु १५० हो'), [150])
  assert.deepEqual(moneyAmounts('675 rupaiya parxa'), [675])
  assert.deepEqual(moneyAmounts('Order BLP-AIRP-0001, call 9801234567, year 2026'), [])
})

test('Devanagari digits read as ASCII', () => assert.equal(asciiDigits('१२३'), '123'))

test('numbers in tool JSON are known figures', () => {
  assert.deepEqual(numbersIn('{"price":675,"salePrice":null,"charge":1,250}'), [675, 1250])
})

test('grounded: exact, sum, difference and small multiples', () => {
  const k = [719, 150, 675]
  assert.ok(grounded(719, k))
  assert.ok(grounded(869, k))
  assert.ok(grounded(44, k))
  assert.ok(grounded(1438, k))
  assert.ok(!grounded(499, k))
})

test('unverified amounts are the ones nothing supports', () => {
  assert.deepEqual(unverifiedAmounts('Rs 719 now, was Rs 999', [719]), [999])
})

test('scrub keeps seen contacts and removes others', () => {
  const r = scrub('+977-9801234567 / 9812345678 / a@b.com', 'phone 9801234567 a@b.com')
  assert.equal(r.text, '+977-9801234567 / [removed] / a@b.com')
  assert.deepEqual(r.removed, ['phone'])
})

test('scrub removes keys, tokens and connection strings', () => {
  const r = scrub('sk-ant-api03-XXXXXXXXXXXX Bearer abcdefghijklmnop DATABASE_URL=x mysql://a', '')
  assert.ok(!/sk-ant|abcdefghijklmnop|mysql:/.test(r.text))
})
