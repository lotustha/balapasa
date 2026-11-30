import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { hasTimer, countdownView } from './time.ts'

const S = 1000
const M = 60 * S
const H = 60 * M
const D = 24 * H

test('more than a day is days and hours, ticking by the minute', () => {
  const v = countdownView(2 * D + 4 * H + 13 * M + 20 * S)
  assert.equal(v.text, '2 days 4 hours')
  assert.equal(v.nextTickMs, 20 * S)
  assert.equal(v.form, 'days')
  assert.equal(countdownView(D + 30 * M).text, '1 day')
  assert.equal(countdownView(D + H + 5 * S).text, '1 day 1 hour')
  // Exactly on a minute: the next change is a whole minute away.
  assert.equal(countdownView(3 * D).nextTickMs, M)
})

test('between an hour and a day is hours and minutes, ticking by the minute', () => {
  const v = countdownView(5 * H + 14 * M + 9 * S)
  assert.equal(v.text, '05:14')
  assert.equal(v.nextTickMs, 9 * S)
  assert.equal(v.form, 'hours')
  assert.equal(countdownView(H).text, '01:00')
  assert.equal(countdownView(D).text, '1 day')
  assert.equal(countdownView(D - 1).text, '23:59')
})

test('the last hour ticks by the second', () => {
  const v = countdownView(14 * M + 7 * S + 500)
  assert.equal(v.text, '14:07')
  assert.equal(v.nextTickMs, 500)
  assert.equal(v.form, 'minutes')
  assert.equal(countdownView(H - 1).text, '59:59')
  assert.equal(countdownView(9 * S).text, '00:09')
  assert.equal(countdownView(9 * S).nextTickMs, S)
})

test('zero and the past are nothing', () => {
  assert.equal(countdownView(0), null)
  assert.equal(countdownView(-1), null)
  assert.equal(countdownView(-5 * D), null)
  assert.equal(countdownView(Number.NaN), null)
})

test('the words for a reader say hours and minutes', () => {
  assert.equal(countdownView(5 * H + 14 * M).words, 'Ends in 5 hours 14 minutes')
  assert.equal(countdownView(H + M).words, 'Ends in 1 hour 1 minute')
  assert.equal(countdownView(3 * H).words, 'Ends in 3 hours')
  assert.equal(countdownView(14 * M + 7 * S).words, 'Ends in 14 minutes 7 seconds')
  assert.equal(countdownView(1 * S).words, 'Ends in 1 second')
  assert.equal(countdownView(2 * D + 4 * H).words, 'Ends in 2 days 4 hours')
})

test('a card has a timer line for any end time, past or future, and none without one', () => {
  assert.equal(hasTimer('2026-12-01T10:00:00.000Z'), true)
  assert.equal(hasTimer('2001-01-01T00:00:00.000Z'), true)   // ended: the line still exists
  assert.equal(hasTimer('2999-01-01'), true)
  assert.equal(hasTimer(null), false)
  assert.equal(hasTimer(undefined), false)
  assert.equal(hasTimer(''), false)
  assert.equal(hasTimer('not a date'), false)
})

// ── No clock while rendering ─────────────────────────────────────────────────

const root = new URL('../../../', import.meta.url)
const read = rel => readFileSync(new URL(rel, root), 'utf8').replace(/\r\n/g, '\n')
const CLOCK = /Date\.now\s*\(|new\s+Date\s*\(/

/** The source with the body of `function <name>(...) { ... }` cut out (braces balanced). */
function without(src, name) {
  const at = src.indexOf(`function ${name}(`)
  if (at < 0) return src
  const open = src.indexOf('{', src.indexOf(')', at))
  let depth = 0
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++
    else if (src[i] === '}' && --depth === 0) return src.slice(0, open) + src.slice(i + 1)
  }
  return src
}

test('time.ts, card.ts and Countdown\'s render path do not call Date.now or new Date()', () => {
  assert.doesNotMatch(read('src/lib/market/time.ts'), CLOCK)
  // card.ts arrives with the product card (Task 11); it is held to the same rule once it exists.
  if (existsSync(new URL('src/lib/market/card.ts', root))) assert.doesNotMatch(read('src/lib/market/card.ts'), CLOCK)
  const countdown = read('src/components/market/Countdown.tsx')
  assert.match(countdown, /function tick\(/, 'the ticker is a function named tick')
  assert.match(countdown, CLOCK, 'the ticker reads the clock')
  assert.doesNotMatch(without(countdown, 'tick'), CLOCK, 'only the ticker reads the clock')
  assert.doesNotMatch(countdown, /suppressHydrationWarning/)
})
