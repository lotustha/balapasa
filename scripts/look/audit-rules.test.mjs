import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import {
  relativeLuminance, contrastOf, parseColor, tooSmall, needsLabel, needsName, hasEmoji, composite,
} from './audit-rules.mjs'

test('white on black is 21 to 1 and equal colours are 1', () => {
  assert.equal(Math.round(contrastOf('#ffffff', '#000000') * 100) / 100, 21)
  assert.equal(contrastOf('#777777', '#777777'), 1)
  assert.equal(contrastOf('rgb(0, 0, 0)', 'rgb(255, 255, 255)'), contrastOf('#fff', '#000'))
  assert.equal(relativeLuminance({ r: 255, g: 255, b: 255 }), 1)
  assert.equal(relativeLuminance({ r: 0, g: 0, b: 0 }), 0)
  // The slate-400 on white the Classic store uses: under 4.5.
  assert.ok(contrastOf('#94a3b8', '#ffffff') < 4.5)
})

test('rgb, rgba and hex are read', () => {
  assert.deepEqual(parseColor('#fff'), { r: 255, g: 255, b: 255, a: 1 })
  assert.deepEqual(parseColor('#15803D'), { r: 21, g: 128, b: 61, a: 1 })
  assert.deepEqual(parseColor('#00000080'), { r: 0, g: 0, b: 0, a: 128 / 255 })
  assert.deepEqual(parseColor('rgb(1, 2, 3)'), { r: 1, g: 2, b: 3, a: 1 })
  assert.deepEqual(parseColor('rgba(1, 2, 3, 0.5)'), { r: 1, g: 2, b: 3, a: 0.5 })
  assert.deepEqual(parseColor('rgb(1 2 3 / 0.25)'), { r: 1, g: 2, b: 3, a: 0.25 })
  assert.deepEqual(parseColor('transparent'), { r: 0, g: 0, b: 0, a: 0 })
  assert.equal(parseColor('linear-gradient(red, blue)'), null)
  assert.equal(parseColor(''), null)
  assert.equal(parseColor('oklch(0.5 0.1 120)'), null)
})

test('a half-transparent colour is laid on what is under it', () => {
  assert.deepEqual(composite({ r: 0, g: 0, b: 0, a: 0.5 }, { r: 255, g: 255, b: 255, a: 1 }), { r: 127.5, g: 127.5, b: 127.5, a: 1 })
  // Text at half strength on white reads lower than the same text at full strength.
  assert.ok(contrastOf('rgba(0, 0, 0, 0.5)', '#fff') < contrastOf('#000', '#fff'))
})

test('a 40 by 44 button is too small and a 44 by 44 one is not', () => {
  assert.equal(tooSmall({ width: 40, height: 44, inText: false }), true)
  assert.equal(tooSmall({ width: 44, height: 40, inText: false }), true)
  assert.equal(tooSmall({ width: 44, height: 44, inText: false }), false)
  assert.equal(tooSmall({ width: 120, height: 48, inText: false }), false)
})

test('a link inside a sentence is not held to 44px', () => {
  assert.equal(tooSmall({ width: 30, height: 18, inText: true }), false)
})

test('an input with a label for it, an aria-label or a wrapping label needs nothing', () => {
  const bare = { tag: 'input', type: 'text' }
  assert.equal(needsLabel(bare), true)
  assert.equal(needsLabel({ ...bare, labelFor: true }), false)
  assert.equal(needsLabel({ ...bare, ariaLabel: 'Search' }), false)
  assert.equal(needsLabel({ ...bare, ariaLabelledby: true }), false)
  assert.equal(needsLabel({ ...bare, wrapped: true }), false)
  assert.equal(needsLabel({ ...bare, ariaLabel: '   ' }), true)
  // A placeholder is not a label.
  assert.equal(needsLabel({ ...bare, placeholder: 'Search' }), true)
  // Nothing to label: hidden fields and buttons.
  for (const type of ['hidden', 'submit', 'button', 'reset', 'image']) assert.equal(needsLabel({ tag: 'input', type }), false)
  assert.equal(needsLabel({ tag: 'select' }), true)
  assert.equal(needsLabel({ tag: 'textarea', title: 'Message' }), false)
})

test('an icon-only button needs a name; text, aria-label or a picture with alt gives one', () => {
  assert.equal(needsName({ text: '' }), true)
  assert.equal(needsName({ text: '  ' }), true)
  assert.equal(needsName({ text: 'Add to cart' }), false)
  assert.equal(needsName({ text: '', ariaLabel: 'Close' }), false)
  assert.equal(needsName({ text: '', ariaLabelledby: true }), false)
  assert.equal(needsName({ text: '', title: 'Close' }), false)
  assert.equal(needsName({ text: '', imgAlt: 'Bala Pasa' }), false)
})

test('an emoji is found and the copyright and trade mark signs are not', () => {
  assert.equal(hasEmoji('Fresh deals \u{1F525}'), true)
  assert.equal(hasEmoji('Shipped \u{1F69A}'), true)
  assert.equal(hasEmoji('❤️'), true)
  assert.equal(hasEmoji('© 2026 Bala Pasa™ ®'), false)
  assert.equal(hasEmoji('Rs. 1,450 - 20% off'), false)
  assert.equal(hasEmoji('→ ✓ ★'), false)
})

// page-audit.js runs inside the page and cannot import, so it carries its own copy of these
// rules. Evaluated with no document it hands its copy back, and the copy must agree.
test('the copy inside page-audit.js agrees with these rules', () => {
  const source = fs.readFileSync(new URL('./page-audit.js', import.meta.url), 'utf8')
  const copy = vm.runInNewContext(source, {})
  const colours = ['#fff', '#000', '#94a3b8', 'rgb(21, 128, 61)', 'rgba(0, 0, 0, 0.6)', 'rgb(1 2 3 / 0.25)', 'transparent', '#F85606', 'nonsense']
  // Objects made in the other context have its prototype: compare them as plain data.
  const plain = v => JSON.parse(JSON.stringify(v))
  for (const c of colours) assert.deepEqual(plain(copy.parseColor(c)), parseColor(c), c)
  for (const a of colours.slice(0, 8)) for (const b of ['#fff', '#000', '#F85606', '#111827']) {
    assert.equal(copy.contrastOf(a, b), contrastOf(a, b), `${a} on ${b}`)
  }
  for (const box of [{ width: 40, height: 44, inText: false }, { width: 44, height: 44, inText: false }, { width: 10, height: 10, inText: true }]) {
    assert.equal(copy.tooSmall(box), tooSmall(box))
  }
  for (const el of [{ tag: 'input', type: 'text' }, { tag: 'input', type: 'text', wrapped: true }, { tag: 'input', type: 'hidden' }, { tag: 'select', ariaLabel: 'x' }]) {
    assert.equal(copy.needsLabel(el), needsLabel(el))
  }
  for (const b of [{ text: '' }, { text: 'Go' }, { text: '', imgAlt: 'x' }]) assert.equal(copy.needsName(b), needsName(b))
  for (const t of ['a \u{1F525}', '© ™', '❤️', 'plain']) assert.equal(copy.hasEmoji(t), hasEmoji(t))
})
