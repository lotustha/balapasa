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

test('a seller description keeps only pictures uploaded here', async () => {
  const { cleanSellerHtml } = await import('./clean-html.mjs')
  const out = cleanSellerHtml('<p>Great phone</p><img src="https://evil.example.invalid/ad.png"><img src="//evil.example.invalid/x.png">'
    + '<img src="/uploads/images/a.webp" onerror="alert(1)"><img src="/uploads/../secret.png"><img src="/uploads//evil.example.invalid/x.png">'
    + '<img src=x onerror=alert(1)><script>steal()</script><a href="https://shop.example.invalid/x">Details</a><a href="javascript:alert(1)">j</a>')
  assert.equal(out, '<p>Great phone</p><img src="/uploads/images/a.webp" /><a href="https://shop.example.invalid/x">Details</a><a>j</a>')
  // Cleaning what was stored changes nothing, so a save of an unchanged description is no change.
  assert.equal(cleanSellerHtml(out), out)
  assert.equal(cleanSellerHtml(null), '')
})

test('a seller picture whose address holds a % is dropped: an encoded .. or / is no own upload', async () => {
  const { cleanSellerHtml } = await import('./clean-html.mjs')
  const out = cleanSellerHtml('<img src="/uploads/%2e%2e/secret.png"><img src="/uploads/images/a%2fb.webp"><img src="/uploads/images/a.webp">')
  assert.equal(out, '<img src="/uploads/images/a.webp" />')
})

test('a seller description keeps the editor\'s text-align and nothing else of a style', async () => {
  const { cleanSellerHtml } = await import('./clean-html.mjs')
  const out = cleanSellerHtml('<p style="text-align: center; position: fixed; color: red">Mid</p><h2 style="text-align: right">Head</h2>'
    + '<p style="text-align: expression(alert(1))">Bad</p><li style="text-align: left">Item</li><p style="background:url(x)">Plain</p>')
  assert.equal(out, '<p style="text-align:center">Mid</p><h2 style="text-align:right">Head</h2><p>Bad</p><li>Item</li><p>Plain</p>')
  assert.equal(cleanSellerHtml(out), out, 'cleaning it again changes nothing')
})

test('a seller picture\'s width and height are kept up to 2000, and dropped past it or when not a number', async () => {
  const { cleanSellerHtml } = await import('./clean-html.mjs')
  const out = cleanSellerHtml('<img src="/uploads/a.webp" width="2000" height="2001"><img src="/uploads/b.webp" width="99999999" height="300">'
    + '<img src="/uploads/c.webp" width="50%" height="0"><img src="/uploads/d.webp" width=" 640 ">')
  assert.equal(out, '<img src="/uploads/a.webp" width="2000" /><img src="/uploads/b.webp" height="300" /><img src="/uploads/c.webp" /><img src="/uploads/d.webp" width="640" />')
  assert.equal(cleanSellerHtml(out), out, 'cleaning it again changes nothing')
})

test('pageDescription: a product made here keeps its own pictures; a Daraz one is cleaned by the Daraz rules', async () => {
  const { pageDescription } = await import('./clean-html.mjs')
  const html = '<p style="text-align:center">Soft</p><img src="/uploads/images/a.webp" /><img src="https://img.example.invalid/b.jpg" /><script>x()</script>'
  assert.equal(pageDescription(html, { platform: false, master: 'SITE' }),
    '<p style="text-align:center">Soft</p><img src="/uploads/images/a.webp" />')
  assert.equal(pageDescription(html, { platform: false, master: 'DARAZ' }),
    '<p>Soft</p><img src="https://img.example.invalid/b.jpg" />')
  // The platform's own description is shown as written.
  assert.equal(pageDescription(html, { platform: true, master: 'SITE' }), html)
})
