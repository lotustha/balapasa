// A vendor's Daraz description is somebody else's HTML. These tests pin what survives the cleaning
// that happens before it is stored.
import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanHtml } from './clean-html.mjs'

test('a script, a style block and an iframe are removed with their content', () => {
  const out = cleanHtml('<p>Before</p><script>alert(2)</script><style>p{color:red}</style><iframe src="https://x.example.invalid/">inside the frame</iframe><p>After</p>')
  assert.equal(out, '<p>Before</p><p>After</p>')
})

test('onclick and onerror attributes are removed and the element stays', () => {
  const out = cleanHtml('<p onclick="steal()">Tap me</p><img src="https://img.example.invalid/a.jpg" onerror="alert(1)">')
  assert.ok(!/onclick|onerror|steal|alert/.test(out), out)
  assert.ok(out.includes('<p>Tap me</p>'), out)
  assert.ok(out.includes('<img src="https://img.example.invalid/a.jpg"'), out)
})

test('a javascript: link loses its address', () => {
  const out = cleanHtml('<a href="javascript:alert(1)">offer</a> <a href="https://shop.example.invalid/x">real</a> <a href="mailto:hi@example.invalid">mail</a>')
  assert.ok(!out.includes('javascript'), out)
  assert.ok(out.includes('<a>offer</a>'), out)
  assert.ok(out.includes('<a href="https://shop.example.invalid/x">real</a>'), out)
  assert.ok(out.includes('<a href="mailto:hi@example.invalid">mail</a>'), out)
})

test('a data: image is dropped and an https image stays', () => {
  const out = cleanHtml('<img src="data:image/png;base64,AAAA"><img src="https://img.example.invalid/b.jpg" alt="B"><img src=x onerror=alert(1)>')
  assert.ok(!out.includes('data:'), out)
  assert.equal((out.match(/<img/g) ?? []).length, 1, out)
  assert.ok(out.includes('https://img.example.invalid/b.jpg'), out)
})

test('paragraphs, lists, tables and bold text survive', () => {
  const html = '<h2>Details</h2><p>Soft <strong>cotton</strong> and <b>thick</b>.</p><ul><li>One</li><li>Two</li></ul><table><tbody><tr><td>Size</td><td>M</td></tr></tbody></table>'
  assert.equal(cleanHtml(html), html)
})

test('plain text comes back unchanged', () => {
  assert.equal(cleanHtml('Soft cotton towel, 30 x 40 cm'), 'Soft cotton towel, 30 x 40 cm')
})

test('a form and its fields are removed, and nothing at all is an empty text', () => {
  const out = cleanHtml('<form action="https://x.example.invalid/"><input name="card"><button>Pay</button></form><p>Text</p>')
  assert.ok(!/<form|<input|<button/.test(out), out)
  assert.ok(out.includes('<p>Text</p>'), out)
  assert.equal(cleanHtml(null), '')
  assert.equal(cleanHtml(undefined), '')
})
