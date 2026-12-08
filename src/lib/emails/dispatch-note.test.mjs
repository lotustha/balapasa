import test from 'node:test'
import assert from 'node:assert/strict'
import { dispatchParagraph, dispatchLineFor } from './dispatch-note.ts'

const escape = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

test('no note gives an empty string', () => {
  assert.equal(dispatchParagraph(null, escape), '')
  assert.equal(dispatchParagraph(undefined, escape), '')
  assert.equal(dispatchParagraph('', escape), '')
  assert.equal(dispatchParagraph('   ', escape), '')
})

test('a note gives one escaped paragraph', () => {
  const html = dispatchParagraph('Dashain <b>& more</b>: orders placed now are sent from Sunday 17 October.', escape)
  assert.match(html, /^<p style="[^"]+">[^<]+<\/p>$/)
  assert.equal(html.split('<p').length - 1, 1)
  assert.ok(html.includes('Dashain &lt;b&gt;&amp; more&lt;/b&gt;: orders placed now are sent from Sunday 17 October.'))
  assert.ok(!html.includes('<b>'))
})

test('the paragraph has no line break and no space around it', () => {
  const html = dispatchParagraph('  A note.  ', escape)
  assert.ok(!/\s$/.test(html) && !/^\s/.test(html))
  assert.ok(!html.includes('\n'))
  assert.ok(html.endsWith('>A note.</p>'))
})

test('the line shows before the dispatch day and not on or after it', () => {
  assert.equal(dispatchLineFor('2027-10-17', '2027-10-06'), true)
  assert.equal(dispatchLineFor('2027-10-17', '2027-10-16'), true)
  assert.equal(dispatchLineFor('2027-10-17', '2027-10-17'), false)
  assert.equal(dispatchLineFor('2027-10-17', '2027-10-18'), false)
  assert.equal(dispatchLineFor('2028-01-01', '2027-12-31'), true)
})

test('no dispatch day, or one that is not a day, shows nothing', () => {
  assert.equal(dispatchLineFor(null, '2027-10-06'), false)
  assert.equal(dispatchLineFor('', '2027-10-06'), false)
  assert.equal(dispatchLineFor('soon', '2027-10-06'), false)
})
