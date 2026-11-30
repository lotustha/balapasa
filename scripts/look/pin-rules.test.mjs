import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeHtml, firstDifference } from './pin-rules.mjs'

const page = (body, head = '<title>Shop</title>') => `<!DOCTYPE html><html lang="en"><head>${head}</head><body>${body}</body></html>`
const differ = (a, b) => firstDifference(normalizeHtml(a), normalizeHtml(b))
const same = (a, b) => assert.equal(differ(a, b), null)
const different = (a, b) => assert.notEqual(differ(a, b), null)

test('executable scripts, flight data, comments and build hashes are removed', () => {
  const a = page(
    '<div class="a"><!--$-->Hello<!-- --> there<!--/$--></div>'
    + '<img src="/_next/static/media/logo.1a2b3c4d.png" alt="Logo">'
    + '<script src="/_next/static/chunks/main-app-0123456789abcdef.js" async=""></script>'
    + '<script>self.__next_f.push([1,"3:I[1234,[],\\"Navbar\\"]\\n"])</script>'
    + '<script id="x" type="text/javascript">var a = "<b>"</script>'
    + '<script nonce="r4nd0m">(self.__next_f=self.__next_f||[]).push([0])</script>',
    '<title>Shop</title><style nonce="r4nd0m">.a{color:red}</style>',
  )
  const b = page(
    '<div class="a">Hello there</div>'
    + '<img src="/_next/static/media/logo.99ffee00.png" alt="Logo">'
    + '<script src="/_next/static/chunks/main-app-fedcba9876543210.js" async=""></script>'
    + '<script>self.__next_f.push([1,"7:I[999,[],\\"Other\\"]\\n"])</script>',
    '<title>Shop</title><style nonce="0th3r">.a{color:red}</style>',
  )
  same(a, b)
  const out = normalizeHtml(a)
  assert.ok(!out.includes('__next_f') && !out.includes('<script') && !out.includes('<!--'), out)
  assert.ok(!out.includes('1a2b3c4d') && !out.includes('r4nd0m'), out)
  assert.ok(out.includes('Hello there') && out.includes('.a{color:red}') && out.includes('alt="Logo"'), out)
  // The name of the file is kept: only its hash goes.
  different(a, a.replace('logo.1a2b3c4d.png', 'mark.1a2b3c4d.png'))
  // A development stylesheet's cache stamp and a deployment id are build noise too.
  same(page('<img src="/_next/static/media/a.png?v=1764500000000">'), page('<img src="/_next/static/media/a.png?v=1764500099999">'))
  same(page('<img src="/_next/image?url=%2Fa.png&amp;w=640&amp;q=75&amp;dpl=dpl_abc">'), page('<img src="/_next/image?url=%2Fa.png&amp;w=640&amp;q=75&amp;dpl=dpl_xyz">'))
  different(page('<img src="/_next/image?url=%2Fa.png&amp;w=640&amp;q=75">'), page('<img src="/_next/image?url=%2Fb.png&amp;w=640&amp;q=75">'))
  // An address that is not under /_next/ keeps everything.
  different(page('<img src="/uploads/a.1a2b3c4d.png">'), page('<img src="/uploads/a.99ffee00.png">'))
})

test('a JSON-LD block is kept, and a changed or missing one is a difference', () => {
  const ld = json => `<script type="application/ld+json">${json}</script>`
  const a = page(`${ld('{"@context":"https://schema.org","@type":"Product","name":"Lamp","offers":{"price":"1450","priceCurrency":"NPR"}}')}<p>Lamp</p>`)
  const out = normalizeHtml(a)
  assert.ok(out.includes('application/ld+json') && out.includes('"priceCurrency":"NPR"') && out.includes('"name":"Lamp"'), out)
  different(a, page('<p>Lamp</p>'))
  different(a, a.replace('"1450"', '"1400"'))
  different(a, a.replace('"@type":"Product"', '"@type":"Thing"'))
  // Moved below the paragraph.
  different(a, page(`<p>Lamp</p>${ld('{"@context":"https://schema.org","@type":"Product","name":"Lamp","offers":{"price":"1450","priceCurrency":"NPR"}}')}`))
  // One block where there were two.
  different(page(ld('{"a":1}') + ld('{"b":2}')), page(ld('{"a":1}')))
  // A block that is not valid JSON is kept as it is written, not dropped.
  assert.ok(normalizeHtml(page(ld('{not json'))).includes('{not json'))
  different(page(ld('{not json')), page(ld('{not json either')))
  // Single quotes and an attribute before the type are still JSON-LD.
  assert.ok(normalizeHtml(page(`<script id="ld" type='application/ld+json'>{"a":1}</script>`)).includes('{"a":1}'))
})

test('two JSON-LD blocks that differ only in key order are the same', () => {
  const ld = json => page(`<script type="application/ld+json">${json}</script>`)
  same(
    ld('{"@type":"Product","name":"Lamp","offers":{"price":"1450","priceCurrency":"NPR"},"image":["a","b"]}'),
    ld('{ "offers": {"priceCurrency":"NPR","price":"1450"}, "image":["a","b"], "name":"Lamp", "@type":"Product" }'),
  )
  // The order of a list is content.
  different(ld('{"image":["a","b"]}'), ld('{"image":["b","a"]}'))
  same(ld('[{"b":1,"a":2}]'), ld('[{"a":2,"b":1}]'))
})

test('a link to a /_next/ file is removed and a canonical link stays', () => {
  const head = links => page('<p>x</p>', `<title>Shop</title>${links}`)
  const canonical = '<link rel="canonical" href="https://example.invalid/products/lamp"/>'
  same(
    head(`<link rel="stylesheet" href="/_next/static/css/app/layout.css?v=1" data-precedence="next"/>${canonical}`),
    head(`${canonical}<link rel="stylesheet" href="/_next/static/css/app/layout.css?v=2" data-precedence="next"/><link rel="stylesheet" href="/_next/static/css/market.css"/><link rel="preload" as="script" href="/_next/static/chunks/market-abc.js"/>`),
  )
  assert.ok(normalizeHtml(head(canonical)).includes('rel="canonical" href="https://example.invalid/products/lamp"'))
  different(head(canonical), head(''))
  different(head(canonical), head(canonical.replace('lamp', 'desk')))
  // A link to anything else stays: an icon, a font from another host.
  different(head('<link rel="icon" href="/favicon.ico"/>'), head(''))
  different(head('<link rel="preconnect" href="https://fonts.example.invalid"/>'), head(''))
})

test('an mk: class and data-shell are removed and every other class stays', () => {
  same(
    page('<div class="flex gap-2 text-slate-900"><a class="btn" href="/x">Go</a></div>'),
    page('<div data-shell="marketplace" class="flex mk:grid gap-2 mk:gap-3 text-slate-900 mk:text-(--mk-ink)" data-mk-part="row"><a class="btn mk:rounded-[4px]" href="/x" data-mk-x>Go</a></div>'),
  )
  // The page's main element may gain the one class the new layout hangs its offsets on.
  same(page('<main class="min-h-screen">x</main>'), page('<main class="min-h-screen shop-main">x</main>'))
  // An element with no class before may carry only mk: classes after.
  same(page('<p>x</p>'), page('<p class="mk:hidden">x</p>'))
  same(page('<p class="">x</p>'), page('<p class="">x</p>'))
  different(page('<p>x</p>'), page('<p class="">x</p>'))
  // Everything else about a class is kept: a dropped one, an added one, a reordered pair.
  different(page('<div class="flex gap-2">x</div>'), page('<div class="flex mk:grid">x</div>'))
  different(page('<div class="flex">x</div>'), page('<div class="flex hidden mk:block">x</div>'))
  different(page('<div class="flex gap-2">x</div>'), page('<div class="gap-2 flex">x</div>'))
  different(page('<div class="shop">x</div>'), page('<div class="shop-main-x">x</div>'))
  // Another data attribute is not one of the two.
  different(page('<div>x</div>'), page('<div data-shop="1">x</div>'))
  different(page('<div>x</div>'), page('<div data-shellfish="1">x</div>'))
  different(page('<div>x</div>'), page('<div data-theme="aurora">x</div>'))
  // The words "data-shell" in a text are text.
  different(page('<p>a</p>'), page('<p>a data-shell="x"</p>'))
})

test('an added id, for, autocomplete, role or aria attribute is a difference', () => {
  const before = page('<form><label>Email</label><input type="email" name="email"><p class="err">Wrong</p><button type="button">Show</button></form>')
  for (const after of [
    before.replace('<input type="email"', '<input id="email" type="email"'),
    before.replace('<label>', '<label for="email">'),
    before.replace('name="email"', 'name="email" autocomplete="email"'),
    before.replace('<p class="err">', '<p class="err" role="alert">'),
    before.replace('<button type="button">', '<button type="button" aria-pressed="false">'),
    before.replace('<form>', '<form aria-label="Sign in">'),
    before.replace('<p class="err">', '<p class="err" aria-live="polite">'),
  ]) different(before, after)
})

test('a changed title or meta description is a difference', () => {
  const head = (title, more) => page('<p>x</p>', `<meta charSet="utf-8"/><title>${title}</title>${more}`)
  const metas = '<meta name="description" content="Lamps and hooks"/><meta name="robots" content="index, follow"/><meta property="og:title" content="Lamp"/>'
  assert.ok(normalizeHtml(head('Lamp', metas)).includes('<title>Lamp</title>'))
  assert.ok(normalizeHtml(head('Lamp', metas)).includes('content="Lamps and hooks"'))
  different(head('Lamp', metas), head('Desk lamp', metas))
  different(head('Lamp', metas), head('Lamp', metas.replace('Lamps and hooks', 'Lamps')))
  different(head('Lamp', metas), head('Lamp', metas.replace('index, follow', 'noindex')))
  different(head('Lamp', metas), head('Lamp', metas.replace('content="Lamp"', 'content="Lamps"')))
  different(head('Lamp', metas), head('Lamp', '<meta name="description" content="Lamps and hooks"/>'))
})

test('a moved element is a difference', () => {
  different(page('<h1>Lamp</h1><p>Rs. 1,450</p><button>Add</button>'), page('<p>Rs. 1,450</p><h1>Lamp</h1><button>Add</button>'))
  different(page('<div><span>a</span></div><span>b</span>'), page('<div><span>a</span><span>b</span></div>'))
  different(page('<p>a</p>'), page('<div><p>a</p></div>'))
  different(page('<input type="text" name="q">'), page('<input name="q" type="text">'))
})

test('a changed word is a difference', () => {
  const a = page('<h1>Lamp</h1><p>Only 3 left</p>')
  const d = differ(a, a.replace('Only 3 left', 'Only 2 left'))
  assert.ok(d && d.line > 0)
  assert.ok(d.before.includes('Only 3 left') && d.after.includes('Only 2 left'), JSON.stringify(d))
  different(page('<img alt="Lamp" src="/a.png">'), page('<img alt="A lamp" src="/a.png">'))
  different(page('<a href="/products/lamp">Lamp</a>'), page('<a href="/products/desk">Lamp</a>'))
  different(page('<p style="color:red">x</p>'), page('<p style="color:blue">x</p>'))
  different(page('<p>a b</p>'), page('<p>a  b</p>'))
  different(page('<p>x</p>', '<title>Shop</title><style>.a{color:red}</style>'), page('<p>x</p>', '<title>Shop</title><style>.a{color:blue}</style>'))
})

test('two identical pages have no difference', () => {
  const a = page('<main class="a b"><h1>Lamp</h1><script type="application/ld+json">{"b":1,"a":[1,2]}</script><p>Only 3 left</p></main>')
  assert.equal(differ(a, a), null)
  assert.equal(firstDifference('', ''), null)
  assert.equal(normalizeHtml(normalizeHtml(a)), normalizeHtml(a))
})

// Found in Task 1 Step 6: a product page differed from itself on two immediate runs. React sends a
// part that is not ready as a placeholder and its content later in the same answer; whether a part
// is "ready" is a matter of milliseconds. What the browser ends with is the same page.
test('a part that arrived later in the stream is read where the browser puts it', () => {
  const content = '<h1>Lamp</h1><p>Rs. 1,450</p>'
  const inline = page(`<nav>Home</nav><!--$-->${content}<!--/$--><footer>End</footer>`)
  const late = page(
    '<nav>Home</nav><!--$?--><template id="B:0"></template><div class="skeleton"><div>Loading</div></div><!--/$--><footer>End</footer>'
    + '<script>requestAnimationFrame(function(){$RT=performance.now()});</script>'
    + `<div hidden id="S:0">${content}</div><script>$RC("B:0","S:0")</script>`,
  )
  same(inline, late)
  assert.ok(!normalizeHtml(late).includes('Loading') && !normalizeHtml(late).includes('S:0') && !normalizeHtml(late).includes('<template'))
  // The content is still pinned, wherever it arrived.
  different(inline, late.replace('Rs. 1,450', 'Rs. 1,400'))
  different(late, late.replace('Rs. 1,450', 'Rs. 1,400'))
  different(late, late.replace('<footer>End</footer>', '<footer>The end</footer>'))

  // A part inside a late part, sent later still: a placeholder template filled by $RS.
  const later = page(
    '<nav>Home</nav><!--$?--><template id="B:0"></template><p>Loading</p><!--/$--><footer>End</footer>'
    + '<div hidden id="S:0"><h1>Lamp</h1><template id="P:1"></template></div>'
    + '<div hidden id="S:1"><p>Rs. 1,450</p></div><script>$RS("S:1","P:1")</script><script>$RC("B:0","S:0")</script>',
  )
  same(inline, later)

  // The newer form of the instruction, with the styles it waits for.
  const withStyles = late.replace('$RC("B:0","S:0")', '$RR("B:0","S:0",[["/_next/static/css/a.css","next"]])')
  same(inline, withStyles)

  // A fallback that holds a finished boundary of its own ends at its own closing mark.
  const nested = page(
    '<nav>Home</nav><!--$?--><template id="B:0"></template><div><!--$--><i>Loading</i><!--/$--></div><!--/$--><footer>End</footer>'
    + `<div hidden id="S:0">${content}</div><script>$RC("B:0","S:0")</script>`,
  )
  same(inline, nested)

  // Two boundaries, the second inside the first one's content, whose ids are not the same numbers.
  const two = page(
    '<!--$?--><template id="B:0"></template><p>Loading</p><!--/$-->'
    + '<div hidden id="S:2"><div><h1>Lamp</h1><!--$?--><template id="B:1"></template><p>Loading price</p><!--/$--></div></div><script>$RC("B:0","S:2")</script>'
    + '<div hidden id="S:3"><p>Rs. 1,450</p></div><script>$RC("B:1","S:3")</script>',
  )
  same(two, page('<!--$--><div><h1>Lamp</h1><!--$--><p>Rs. 1,450</p><!--/$--></div><!--/$-->'))

  // A late part nothing claims is kept as it was sent: it is never dropped silently.
  const orphan = page('<p>a</p><div hidden id="S:7"><b>lost</b></div>')
  assert.ok(normalizeHtml(orphan).includes('<b>lost</b>'))
  different(orphan, page('<p>a</p>'))
  // An ordinary hidden element is not a stream part.
  different(page('<div hidden id="menu"><a href="/x">x</a></div>'), page(''))
})

test('a preload hint is removed wherever the stream left it', () => {
  const hint = '<link rel="preload" as="image" imageSrcSet="/_next/image?url=%2Fuploads%2Fa.jpg&amp;w=640&amp;q=75 640w" imageSizes="100vw"/>'
  same(page(`${hint}<img src="/a.jpg" alt="Lamp">`), page(`<img src="/a.jpg" alt="Lamp">${hint}`))
  same(page(`${hint}<img src="/a.jpg" alt="Lamp">`), page('<img src="/a.jpg" alt="Lamp">'))
  same(page('<p>x</p>', '<title>Shop</title><link rel="preload" as="image" href="/uploads/hero.jpg"/>'), page('<p>x</p>'))
  // What the hint is for stays pinned: the picture and how it is loaded.
  different(page('<img src="/a.jpg" alt="Lamp" fetchPriority="high">'), page('<img src="/a.jpg" alt="Lamp">'))
  different(page('<p>x</p>', '<title>Shop</title><link rel="prefetch" href="/x"/>'), page('<p>x</p>'))
})

test('a page that is longer or shorter is a difference at the first missing line', () => {
  const d = firstDifference('<p>a<b>', '<p>a')
  assert.deepEqual(d, { line: 2, before: '<b>', after: null })
  assert.deepEqual(firstDifference('<p>', '<p><i>x'), { line: 2, before: null, after: '<i>x' })
  // White space between two tags is kept, so it is a difference too.
  assert.deepEqual(firstDifference('<p>\n<b>', '<p><b>'), { line: 1, before: '<p>\n', after: '<p>' })
})
