/**
 * The reviews block on the Marketplace product page. It is shared with the Classic page, whose
 * markup is pinned byte for byte, so the Marketplace layout's fixes are attributes that only the
 * Marketplace form gets and `mk:` classes (which do nothing, and are not pinned, in Classic).
 */
import './ts-hook.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

const { pressedAttrs, radioAttrs } = await import('../../src/lib/theme/controls.ts')

const SOURCE = fs.readFileSync(fileURLToPath(new URL('../../src/app/(shop)/products/[slug]/ProductReviews.tsx', import.meta.url)), 'utf8')

test('a toggle says whether it is on, in the Marketplace layout only', () => {
  assert.deepEqual(pressedAttrs(true, true), { 'aria-pressed': true })
  assert.deepEqual(pressedAttrs(true, false), { 'aria-pressed': false })
  assert.deepEqual(pressedAttrs(false, true), {})
  assert.deepEqual(pressedAttrs(false, false), {})
})

test('a choice in a radio group is a radio that says whether it is checked, in the Marketplace layout only', () => {
  assert.deepEqual(radioAttrs(true, true), { role: 'radio', 'aria-checked': true })
  assert.deepEqual(radioAttrs(true, false), { role: 'radio', 'aria-checked': false })
  assert.deepEqual(radioAttrs(false, true), {})
})

test('the filter chips and the breakdown rows say which one is on; the rating stars say which is picked', () => {
  assert.match(SOURCE, /\{\.\.\.pressedAttrs\(mk, reviewFilter === n\)\}/, 'filter chips')
  assert.match(SOURCE, /\{\.\.\.pressedAttrs\(mk, reviewFilter === stars\)\}/, 'breakdown rows')
  assert.match(SOURCE, /\{\.\.\.radioAttrs\(mk, i === myRating\)\}/, 'rating stars')
  // A second cue that is not colour: the chosen chip carries a tick in the Marketplace layout.
  assert.match(SOURCE, /mk && reviewFilter === n && <Check\b/, 'tick on the chosen chip')
})

// Each <button> and <select> with the part of its class list that every state shares.
function controls(src) {
  const out = []
  const re = /<(button|select)\b([\s\S]*?)className=(\{`([\s\S]*?)`\}|"([^"]*)")/g
  for (const m of src.matchAll(re)) {
    const shared = m[4] !== undefined ? m[4].split('${')[0] : m[5]
    const line = src.slice(0, m.index).split('\n').length
    out.push({ tag: m[1], line, shared })
  }
  return out
}

test('the reader finds the shared part of a class list', () => {
  const found = controls('<button onClick={() => x}\n className={`a mk:min-h-11 ${on ? "mk:min-w-11" : ""}`}>x</button><select className="b">')
  assert.deepEqual(found.map(c => c.shared), ['a mk:min-h-11 ', 'b'])
})

test('every control in the reviews block is at least 44 by 44 in the Marketplace layout, whatever its state', () => {
  const found = controls(SOURCE)
  assert.ok(found.length >= 15, `found ${found.length} controls`)
  for (const c of found) {
    assert.match(c.shared, /(^|\s)mk:(min-h-11|h-11)(\s|$)/, `${c.tag} at line ${c.line} has no 44px height in every state`)
    assert.match(c.shared, /(^|\s)mk:(min-w|w)-(11|1[2-9]|[2-9]\d)(\s|$)/, `${c.tag} at line ${c.line} has no 44px width in every state`)
  }
})
