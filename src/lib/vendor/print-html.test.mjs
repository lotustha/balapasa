import test from 'node:test'
import assert from 'node:assert/strict'
import { esc, httpsUrl, printHeaders, darazPage, pickListPage, messagePage, siteLabelPage, vendorInvoicePage, DARAZ_DOCTYPE } from './print-html.ts'

const SEPARATOR = "\n<hr style='page-break-after: always;border-top: 3px dashed;'/>\n"
const PARTS = ['<div id="p1">one</div>', '<div id="p2">two</div>']

function daraz(over = {}) {
  return darazPage({
    kind: 'label', paper: 'printer', nonce: 'abc', title: 'Shipping labels', summary: '2 orders ready',
    copyLines: ['Shop One: Daraz orders as copied at 10:02 (9 min ago)'], parts: PARTS, notices: [], ...over,
  })
}

function pick(over = {}) {
  return pickListPage({
    nonce: 'abc', vendorName: 'Vendor One', shopNames: ['Shop One'], printedAt: '29 Nov 2026, 10:12',
    copyLines: ['Shop One: Daraz orders as copied at 10:02 (10 min ago)'],
    lines: [{ sku: 'SKU-1', name: 'Steel bottle', variation: 'Blue', image: null, quantity: 4 }],
    orders: [{ externalId: '900000000000001', shopName: 'Shop One', customerName: 'A Buyer', city: 'Sometown', trackingCodes: ['TRK-0001'], items: [{ name: 'Steel bottle', variation: 'Blue', quantity: 4 }] }],
    notices: [], ...over,
  })
}

/** The text of our own style block (the first one on the page). */
function styleOf(out) {
  const m = /<style>([\s\S]*?)<\/style>/.exec(out)
  assert.ok(m, 'the page has a style block')
  return m[1]
}

function count(text, needle) {
  return text.split(needle).length - 1
}

test('esc turns the five characters into entities', () => {
  assert.equal(esc(`&<>"'`), '&amp;&lt;&gt;&quot;&#39;')
  assert.equal(esc('a & b < c'), 'a &amp; b &lt; c')
  // an entity already written is escaped again, never trusted
  assert.equal(esc('&lt;'), '&amp;lt;')
  assert.equal(esc(null), '')
  assert.equal(esc(undefined), '')
  assert.equal(esc(42), '42')
})

test('httpsUrl keeps https and drops everything else', () => {
  assert.equal(httpsUrl('https://x/a.png'), 'https://x/a.png')
  assert.equal(httpsUrl('  https://x/a.png  '), 'https://x/a.png')
  for (const bad of ['http://x/a.png', 'javascript:alert(1)', 'data:text/html,x', '//x/a.png', '', null, undefined, 'https://', 'https:x/a.png', ' javascript:alert(1)', 'x https://x/a.png']) {
    assert.equal(httpsUrl(bad), null, String(bad))
  }
})

test('the print headers lock the page down', () => {
  const headers = printHeaders('abc')
  const csp = headers['Content-Security-Policy']
  assert.ok(csp.startsWith('sandbox allow-scripts allow-modals;'))
  for (const word of ['allow-same-origin', 'allow-forms', 'allow-popups', 'allow-top-navigation']) {
    assert.ok(!csp.includes(word), word)
  }
  const directives = csp.split(';').map(d => d.trim())
  assert.deepEqual(directives.filter(d => d.startsWith('script-src')), [`script-src 'nonce-abc'`])
  for (const d of [`default-src 'none'`, `connect-src 'none'`, `form-action 'none'`, `base-uri 'none'`, `frame-ancestors 'none'`]) {
    assert.ok(directives.includes(d), d)
  }
  assert.equal(headers['Cache-Control'], 'no-store')
  assert.equal(headers['Referrer-Policy'], 'no-referrer')
})

test('the print headers are exactly the six in the plan', () => {
  assert.deepEqual(printHeaders('abc'), {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': "sandbox allow-scripts allow-modals; default-src 'none'; script-src 'nonce-abc'; style-src 'unsafe-inline'; img-src data: https:; font-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex',
  })
})

test('a nonce that could add to the policy or the markup is refused', () => {
  for (const bad of ["abc'; script-src *", 'a b', 'a"b', 'a\nb', '', 'a;b']) {
    assert.throws(() => printHeaders(bad), /nonce/i, JSON.stringify(bad))
    assert.throws(() => daraz({ nonce: bad }), /nonce/i, JSON.stringify(bad))
    assert.throws(() => pick({ nonce: bad }), /nonce/i, JSON.stringify(bad))
  }
  // what crypto.randomUUID() gives is fine
  assert.ok(printHeaders('3f2b8c1e-7a4d-4e0b-9c55-0a1b2c3d4e5f')['Content-Security-Policy'].includes("'nonce-3f2b8c1e-7a4d-4e0b-9c55-0a1b2c3d4e5f'"))
})

test('our script comes before anything Daraz wrote, and only ours has the nonce', () => {
  const out = daraz()
  assert.ok(out.indexOf('nonce="abc"') > -1)
  assert.ok(out.indexOf('nonce="abc"') < out.indexOf('id="p1"'))
  assert.equal(count(out, 'nonce='), 1)
  assert.equal(count(out.toLowerCase(), '<script'), 1)
  // and it does nothing but print
  const script = /<script[^>]*>([\s\S]*?)<\/script>/.exec(out)[1]
  assert.ok(script.includes('window.print()'))
  for (const word of ['fetch', 'location', 'cookie', 'document.write', 'eval', 'innerHTML', 'open(']) {
    assert.ok(!script.includes(word), word)
  }
})

test('the page has exactly two meta tags, both ours, and neither can send the tab elsewhere', () => {
  // The charset, and the viewport: without it a phone lays the page out some 980px wide and shrinks
  // it, and the bar a seller must read before pressing Print is too small to read.
  const OURS = ['<meta charset="utf-8">', '<meta name="viewport" content="width=device-width, initial-scale=1">']
  for (const out of [daraz(), daraz({ notices: [{ order: '2145', text: 'x' }] }), daraz({ kind: 'invoice', paper: 'a4' })]) {
    assert.deepEqual(out.match(/<meta[^>]*>/gi), OURS)
    assert.ok(!/http-equiv/i.test(out))
    // both before anything Daraz wrote
    assert.ok(out.indexOf(OURS[1]) < out.indexOf('id="p1"'))
  }
})

test('the bar scrolls away with the page, so it can never sit on top of the documents', () => {
  // A bar pinned to the top of the window covers every label once its list of left-out orders is
  // taller than the window, and on a phone a few lines are enough for that.
  const many = Array.from({ length: 30 }, (_, i) => ({ order: String(2100 + i), text: 'Daraz did not return a document for this order.' }))
  for (const out of [daraz(), daraz({ notices: many }), pick(), pick({ notices: many })]) {
    const style = styleOf(out)
    assert.ok(!/position:\s*(sticky|fixed)/i.test(style), 'nothing on the page is pinned to the window')
    const rules = [...style.matchAll(/\.bp-bar\s*\{([^}]*)\}/g)].map(m => m[1])
    const bar = rules.find(rule => /z-index/.test(rule))
    assert.ok(bar, 'the bar has its own rule')
    // still above anything Daraz positions over it, and opaque
    assert.match(bar, /position:\s*relative/)
    assert.match(bar, /z-index:\s*2147483647/)
    assert.match(bar, /background:\s*#[0-9a-f]{6}/i)
  }
})

test("Daraz parts are passed through untouched and joined with Daraz's separator", () => {
  const out = daraz()
  assert.ok(out.includes('<div id="p1">one</div>\n<hr style=\'page-break-after: always;border-top: 3px dashed;\'/>\n<div id="p2">two</div>'))
  // not escaped and not altered, whatever is in them
  const odd = `<DIV style='position:absolute;left:3mm'>A &amp; B <b>"q"</b>\r\n\t$& $1 $$</DIV>`
  const withOdd = daraz({ parts: [odd, PARTS[1]] })
  assert.ok(withOdd.includes(odd + SEPARATOR + PARTS[1]))
  // one part: no separator at all
  assert.ok(!daraz({ parts: [PARTS[0]] }).includes('<hr'))
})

test('the separator is the one the fetcher knows', async () => {
  const documents = await import('../../../scripts/daraz/documents.mjs')
  assert.equal(documents.SEPARATOR, SEPARATOR)
  assert.ok(daraz().includes(PARTS[0] + documents.SEPARATOR + PARTS[1]))
})

test('the title, the summary, the copy lines and the notices are text, never markup', () => {
  const bad = n => `<img src=x onerror=alert(${n})>`
  const good = n => `&lt;img src=x onerror=alert(${n})&gt;`
  const out = daraz({
    title: bad(1), summary: bad(2), copyLines: [bad(3)],
    notices: [{ order: bad(4), text: bad(5) }, { order: '', text: bad(6) }],
  })
  assert.ok(!out.includes('<img'))
  for (let n = 1; n <= 6; n++) assert.ok(out.includes(good(n)), `field ${n}`)
  // the title cannot close its own tag either
  const closing = daraz({ title: '</title><script>alert(1)</script>' })
  assert.equal(count(closing.toLowerCase(), '<script'), 1)
  assert.ok(closing.includes('&lt;/title&gt;&lt;script&gt;'))
})

test('a page with nothing to say prints by itself; a page with a notice waits', () => {
  const quiet = daraz()
  assert.ok(quiet.includes('data-auto="1"'))
  assert.ok(!quiet.includes('data-auto="0"'))
  assert.ok(!quiet.includes('bp-leftout'))
  const loud = daraz({ notices: [{ order: '2145', text: 'x' }] })
  assert.ok(loud.includes('data-auto="0"'))
  assert.ok(!loud.includes('data-auto="1"'))
  // a general line (a stale copy) holds the dialog back as well
  assert.ok(daraz({ notices: [{ order: '', text: 'Orders for Shop One were last copied 3 h ago.' }] }).includes('data-auto="0"'))
  // the script itself prints on load only for "1"
  const script = /<script[^>]*>([\s\S]*?)<\/script>/.exec(quiet)[1]
  assert.ok(script.includes('data-auto'))
  assert.ok(script.includes(`'1'`))
})

test('the bar has the print button, the Ctrl+P line and the paper line', () => {
  const out = daraz()
  const bar = out.slice(out.indexOf('<div class="bp-bar"'), out.indexOf('id="p1"'))
  assert.ok(bar.includes('id="bp-print"'))
  assert.ok(bar.includes('If nothing happens, press Ctrl+P'))
  assert.ok(bar.includes('Shipping labels'))
  assert.ok(bar.includes('2 orders ready'))
  assert.ok(bar.includes('Shop One: Daraz orders as copied at 10:02 (9 min ago)'))
  assert.ok(bar.includes('Choose your label size in the print dialog.'))
  assert.ok(daraz({ paper: '115x160' }).includes('Page size is set to 115 by 160 mm.'))
  assert.ok(daraz({ paper: 'a4' }).includes('Prints on A4.'))
  assert.ok(daraz({ kind: 'invoice', paper: 'printer' }).includes('Prints on A4.'))
  // a notice is in the bar, with its order number, before any Daraz part
  const loud = daraz({ notices: [{ order: '2145', text: 'This order has already been shipped.' }] })
  const loudBar = loud.slice(loud.indexOf('<div class="bp-bar"'), loud.indexOf('id="p1"'))
  assert.ok(loudBar.includes('2145'))
  assert.ok(loudBar.includes('This order has already been shipped.'))
})

test('what was left out is also on the last printed page', () => {
  const out = daraz({ notices: [{ order: '2145', text: 'x' }] })
  const at = out.indexOf('class="bp-leftout"')
  assert.ok(at > out.lastIndexOf('id="p2"'))
  const tail = out.slice(at)
  assert.ok(tail.includes('Not in this print'))
  assert.ok(tail.includes('2145'))
  // on paper only, on a page of its own; the bar is the other way round
  const style = styleOf(out)
  assert.match(style, /\.bp-leftout\s*\{[^}]*display:\s*none/)
  const print = style.slice(style.indexOf('@media print'))
  assert.match(print, /\.bp-leftout\s*\{[^}]*display:\s*block[^}]*break-before:\s*page/)
  assert.match(print, /\.bp-bar\s*\{[^}]*display:\s*none/)
})

test('in print the separator is invisible and still breaks the page', () => {
  const style = styleOf(daraz())
  const print = style.slice(style.indexOf('@media print'))
  const hr = /\bhr\s*\{([^}]*)\}/.exec(print)
  assert.ok(hr, 'a print rule for hr')
  assert.match(hr[1], /visibility:\s*hidden/)
  assert.match(hr[1], /height:\s*0/)
  assert.match(hr[1], /border:\s*0\s*!important/)
  assert.match(hr[1], /page-break-after:\s*always/)
  assert.ok(!/display:\s*none/.test(hr[1]), 'display: none would lose the page break')
  assert.match(print, /body\s*\{[^}]*margin:\s*0/)
})

test('paper sets the page rule', () => {
  const printer = styleOf(daraz({ paper: 'printer' }))
  assert.match(printer, /@page\s*\{\s*margin:\s*0;?\s*\}/)
  assert.ok(!printer.includes('size:'))
  const box = styleOf(daraz({ paper: '115x160' }))
  assert.match(box, /@page\s*\{\s*size:\s*115mm 160mm;\s*margin:\s*0;?\s*\}/)
  const a4 = styleOf(daraz({ paper: 'a4' }))
  assert.ok(a4.includes('size: A4'))
  assert.ok(!a4.includes('115mm'))
  const invoice = styleOf(daraz({ kind: 'invoice', paper: 'printer' }))
  assert.ok(invoice.includes('size: A4'))
  assert.ok(!invoice.includes('115mm'))
  assert.ok(styleOf(daraz({ kind: 'invoice', paper: '115x160' })).includes('size: A4'))
  // every page has exactly one page rule
  for (const s of [printer, box, a4, invoice]) assert.equal(count(s, '@page'), 1)
})

test('two labels a sheet: A4 on its side, labels side by side, a new sheet after every second one', () => {
  const two = styleOf(daraz({ paper: 'a4x2' }))
  assert.match(two, /@page\s*\{\s*size:\s*A4 landscape;/)
  assert.equal(count(two, '@page'), 1)
  const print = two.slice(two.indexOf('@media print'))
  assert.match(print, /\.cn-html-body\s*\{[^}]*display:\s*inline-block/)
  // the separator after the first, third, ... label is taken out, so its neighbour stays on the sheet
  assert.match(print, /hr:nth-of-type\(odd\)\s*\{[^}]*display:\s*none/)
  // the others still break the page
  assert.match(print, /\bhr\s*\{[^}]*page-break-after:\s*always/)
  assert.ok(daraz({ paper: 'a4x2' }).includes('Prints two labels on each A4 sheet, turned on its side.'))
  // none of it on the other papers, nor on invoices
  for (const s of [styleOf(daraz({ paper: 'a4' })), styleOf(daraz({ paper: 'printer' })), styleOf(daraz({ kind: 'invoice', paper: 'a4x2' }))]) {
    assert.ok(!s.includes('nth-of-type'))
    assert.ok(!s.includes('landscape'))
  }
})

test('the Daraz page starts with whatever DARAZ_DOCTYPE says', () => {
  assert.ok(daraz().startsWith(DARAZ_DOCTYPE + '<meta'))
  assert.ok(DARAZ_DOCTYPE === '' || DARAZ_DOCTYPE === '<!DOCTYPE html>')
})

test('the pick list shows hostile names as text', () => {
  const out = pick({
    vendorName: '<i>v</i>', shopNames: ['<u>s</u>'], printedAt: '<p>t', copyLines: ['<em>c</em>'],
    lines: [{ sku: '<s>k</s>', name: '<script>alert(1)</script>', variation: '<a href=x>v</a>', image: null, quantity: 1 }],
    orders: [{ externalId: '<h1>9</h1>', shopName: '<u>s</u>', customerName: '"><b>x', city: '<q>c</q>', trackingCodes: ['<tt>t</tt>'], items: [{ name: '<script>alert(2)</script>', variation: '<a href=y>w</a>', quantity: 1 }] }],
    notices: [{ order: '<h2>n</h2>', text: '<h3>t</h3>' }],
  })
  assert.ok(!out.includes('<script>alert'))
  assert.ok(out.includes('&lt;script&gt;'))
  assert.ok(!out.includes('<b>x'))
  for (const tag of ['<i>', '<u>', '<p>t', '<em>', '<s>', '<a href', '<h1>', '<q>', '<tt>', '<h2>', '<h3>']) {
    assert.ok(!out.includes(tag), tag)
  }
  assert.equal(count(out.toLowerCase(), '<script'), 1)
  assert.equal(count(out, 'nonce='), 1)
})

test('the pick list only loads https thumbnails', () => {
  const bad = pick({ lines: [{ sku: 'A', name: 'n', variation: '', image: 'javascript:alert(1)', quantity: 1 }] })
  assert.ok(!bad.includes('<img'))
  assert.ok(!bad.includes('javascript:'))
  assert.ok(!pick({ lines: [{ sku: 'A', name: 'n', variation: '', image: 'http://x/a.png', quantity: 1 }] }).includes('<img'))
  const good = pick({ lines: [{ sku: 'A', name: 'n', variation: '', image: 'https://x/a.png', quantity: 1 }] })
  assert.ok(good.includes('<img src="https://x/a.png"'))
  // an address cannot leave its attribute
  const sly = pick({ lines: [{ sku: 'A', name: 'n', variation: '', image: 'https://x/a.png" onerror="alert(1)', quantity: 1 }] })
  assert.ok(!sly.includes('" onerror="'))
})

test('the pick list carries quantities, order numbers, a box per row and the age of the copy', () => {
  const out = pick({
    lines: [
      { sku: 'SKU-1', name: 'Steel bottle', variation: 'Blue', image: null, quantity: 4 },
      { sku: '', name: 'Phone stand', variation: '', image: null, quantity: 1 },
    ],
    orders: [
      { externalId: '900000000000001', shopName: 'Shop One', customerName: 'A Buyer', city: 'Sometown', trackingCodes: ['TRK-0001', 'TRK-0002'], items: [{ name: 'Steel bottle', variation: 'Blue', quantity: 3 }, { name: 'Phone stand', variation: '', quantity: 1 }] },
      { externalId: '900000000000002', shopName: 'Shop One', customerName: 'B Buyer', city: 'Othertown', trackingCodes: [], items: [{ name: 'Steel bottle', variation: 'Blue', quantity: 1 }] },
    ],
  })
  assert.ok(out.startsWith('<!DOCTYPE html>'))
  assert.match(out, /<td class="bp-qty">4<\/td>/)
  assert.ok(out.includes('900000000000001'))
  assert.ok(out.includes('900000000000002'))
  assert.ok(out.includes('Shop One: Daraz orders as copied at 10:02 (10 min ago)'))
  assert.ok(out.includes('Vendor One'))
  assert.ok(out.includes('29 Nov 2026, 10:12'))
  assert.ok(out.includes('2 orders'))
  assert.ok(out.includes('5 items'))
  assert.ok(out.includes('TRK-0001'))
  assert.ok(out.includes('TRK-0002'))
  assert.ok(out.includes('A Buyer'))
  assert.ok(out.includes('Othertown'))
  assert.ok(out.includes('Steel bottle · Blue'))
  assert.ok(out.includes('3 ×'))
  // two pick lines, three order items and a "Packed" box per order: seven boxes
  assert.equal(count(out, 'class="bp-box"'), 7)
  assert.equal(count(out, 'Packed'), 2)
  // rows and order blocks never split across pages; colours are printed
  const style = styleOf(out)
  assert.match(style, /\.bp-order\s*\{[^}]*break-inside:\s*avoid/)
  assert.match(style, /\btr\s*\{[^}]*break-inside:\s*avoid/)
  assert.ok(style.includes('print-color-adjust: exact'))
  assert.ok(style.includes('size: A4'))
  assert.ok(style.includes('#16A34A'))
})

test('the pick list prints by itself only when nothing was left out, and repeats what was', () => {
  const quiet = pick()
  assert.ok(quiet.includes('data-auto="1"'))
  assert.ok(!quiet.includes('bp-leftout'))
  assert.ok(quiet.includes('id="bp-print"'))
  const loud = pick({ notices: [{ order: '2145', text: 'Nothing in this order is waiting to be picked.' }] })
  assert.ok(loud.includes('data-auto="0"'))
  const bar = loud.slice(loud.indexOf('<div class="bp-bar"'), loud.indexOf('<div class="bp-sheet"'))
  assert.ok(bar.includes('2145'))
  assert.ok(bar.includes('Nothing in this order is waiting to be picked.'))
  const tail = loud.slice(loud.indexOf('class="bp-leftout"'))
  assert.ok(loud.indexOf('class="bp-leftout"') > loud.lastIndexOf('class="bp-order"'))
  assert.ok(tail.includes('Not in this print'))
  assert.ok(tail.includes('2145'))
  const style = styleOf(loud)
  const print = style.slice(style.indexOf('@media print'))
  assert.match(print, /\.bp-bar\s*\{[^}]*display:\s*none/)
  assert.match(print, /\.bp-leftout\s*\{[^}]*display:\s*block[^}]*break-before:\s*page/)
})

test('a message page is plain and has no script', () => {
  const out = messagePage({ title: 'Signed out', text: 'You are signed out. Sign in again in the other tab, then print again.' })
  assert.ok(out.startsWith('<!DOCTYPE html>'))
  assert.ok(out.includes('<title>Signed out</title>'))
  assert.ok(out.includes('You are signed out. Sign in again in the other tab, then print again.'))
  assert.ok(!out.toLowerCase().includes('<script'))
  assert.ok(!out.includes('nonce'))
  assert.ok(!out.includes('<a '))
  assert.ok(!out.includes('<form'))
  const hostile = messagePage({ title: '</title><script>alert(1)</script>', text: '<img src=x onerror=alert(1)>', notices: [{ order: '<b>2145</b>', text: '<i>why</i>' }, { order: '', text: 'general' }] })
  assert.ok(!hostile.toLowerCase().includes('<script'))
  assert.ok(!hostile.includes('<img'))
  assert.ok(!hostile.includes('<b>'))
  assert.ok(!hostile.includes('<i>'))
  assert.ok(hostile.includes('&lt;b&gt;2145&lt;/b&gt;'))
  assert.ok(hostile.includes('&lt;i&gt;why&lt;/i&gt;'))
  assert.ok(hostile.includes('general'))
})

// Website orders: the label and the vendor invoice.

const BAD = '<script>alert(1)</script>'
function siteLabel(over = {}) {
  return siteLabelPage({
    nonce: 'abc', paper: 'a4', notices: [],
    labels: [{
      from: { name: 'SEED Gadget House', address: 'Pickup lane 4, Lalitpur', phone: '9800000101' },
      to: { name: BAD, phone: '9800000011', address: `${BAD} street` },
      code: 'BPSSEED-K7Q4XM', cash: 1100, tracking: 'TRK-0001', courier: BAD, barcode: 'data:image/png;base64,AAAA',
    }],
    ...over,
  })
}
function vendorInvoice() {
  return vendorInvoicePage({
    nonce: 'abc',
    invoices: [{
      seller: { name: 'SEED Vendor One', shop: 'SEED Gadget House', pan: '600000001', address: 'Pickup lane 4, Lalitpur', phone: '9800000101' },
      buyer: { name: BAD, phone: '9800000011', address: `${BAD} street` },
      code: 'BPSSEED-K7Q4XM', date: '1 Dec 2026',
      lines: [{ name: BAD, variant: '', quantity: 2, price: 250, amount: 500 }],
      subtotal: 500, delivery: 100, total: 600,
    }],
  })
}

test('a customer name with a script tag is escaped on the label and the invoice', () => {
  for (const out of [siteLabel(), vendorInvoice()]) {
    assert.ok(!out.includes(BAD), 'the raw tag never appears')
    assert.ok(out.includes('&lt;script&gt;alert(1)&lt;/script&gt;'))
    // The only script is ours, with the nonce.
    assert.equal((out.match(/<script/g) ?? []).length, 1)
    assert.match(out, /<script nonce="abc"/)
    assert.doesNotMatch(out, /<a\s/i, 'no link on either page')
  }
  const label = siteLabel()
  assert.match(label, /Cash to collect/)
  assert.match(label, /Rs 1,100/)
  assert.match(label, /<img[^>]+src="data:image\/png;base64,AAAA"/)
  const invoice = vendorInvoice()
  assert.match(invoice, /PAN 600000001/)
  assert.match(invoice, /Prices include taxes where they apply\./)
  assert.doesNotMatch(invoice, /VAT|13%/)
})

test('the two-up label page is A4 landscape', () => {
  const two = styleOf(siteLabel({ paper: 'a4x2' }))
  assert.match(two, /@page \{ size: A4 landscape; margin: 8mm; \}/)
  assert.match(two, /\.bp-site-twoup/)
  assert.doesNotMatch(two, /\.cn-html-body/)
  assert.match(siteLabel({ paper: 'a4x2' }), /class="bp-site-sheet bp-site-twoup"/)
  assert.match(styleOf(siteLabel()), /@page \{ size: A4; margin: 8mm; \}/)
  assert.match(styleOf(siteLabel({ paper: '115x160' })), /@page \{ size: 115mm 160mm; margin: 0; \}/)
  assert.match(styleOf(siteLabel({ paper: 'printer' })), /@page \{ margin: 0; \}/)
  assert.doesNotMatch(siteLabel(), /bp-site-twoup"/)
})

test('a label page with orders left out names them and does not print by itself', () => {
  const out = siteLabel({ notices: [{ order: 'BPSSEED-AAAAAA', text: 'No tracking number yet.' }] })
  assert.match(out, /data-auto="0"/)
  assert.match(out, /BPSSEED-AAAAAA/)
})
