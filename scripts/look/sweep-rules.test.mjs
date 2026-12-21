import test from 'node:test'
import assert from 'node:assert/strict'
import { ROUTES, NOT_FOUND_PATH } from './routes.mjs'
import { sessionsFor, cellsFor, expectedStatus, cellVerdict, prepareState, resultsTable, manifestLine, fillAddress, productPick } from './sweep-rules.mjs'

const route = p => ROUTES.find(r => r.path === p)

test('every route of routes.mjs gets at least one session', () => {
  for (const r of ROUTES) {
    const sessions = sessionsFor(r)
    assert.ok(sessions.length >= 1, r.path)
    for (const s of sessions) assert.ok(['signed-out', 'customer', 'admin'].includes(s), `${r.path}: ${s}`)
    // Every state is opened, each in exactly one session.
    assert.deepEqual(cellsFor(r).map(c => c.state), r.states, r.path)
  }
})

test('an account route is taken as the customer and a public one signed out', () => {
  for (const p of ['/account', '/account/orders/[id]', '/account/following', '/account/wishlist']) {
    assert.deepEqual(sessionsFor(route(p)), ['customer'], p)
  }
  for (const p of ['/about', '/deals', '/products/[slug]', '/shop/[slug]', NOT_FOUND_PATH]) {
    assert.deepEqual(sessionsFor(route(p)), ['signed-out'], p)
  }
  // A page whose states are about the visitor is taken both ways, each state in its own session.
  assert.deepEqual(sessionsFor(route('/')), ['signed-out', 'customer'])
  const home = Object.fromEntries(cellsFor(route('/')).map(c => [c.state, c.session]))
  assert.equal(home['signed-in'], 'customer')
  assert.equal(home['signed-out'], 'signed-out')
  const checkout = Object.fromEntries(cellsFor(route('/checkout')).map(c => [c.state, c.session]))
  assert.equal(checkout.guest, 'signed-out')
  assert.equal(checkout['signed-in'], 'customer')
})

test('the not-found page and an unknown order are expected to answer 404, everything else 200', () => {
  assert.equal(expectedStatus(route(NOT_FOUND_PATH), 'plain'), 404)
  assert.equal(expectedStatus(route('/account/orders/[id]'), 'unknown-order'), 404)
  assert.equal(expectedStatus(route('/shop/[slug]'), 'modern'), 200)
  assert.equal(expectedStatus(route('/'), 'plain'), 200)
})

test('a cell with the wrong shell, a wrong status or no picture is failed', () => {
  const good = { shell: 'marketplace', status: 200, expected: 200, picture: 'a.png', pictureExists: true, findings: [] }
  assert.equal(cellVerdict(good).status, 'pass')
  assert.equal(cellVerdict({ ...good, findings: [{ rule: 'contrast', where: 'p', detail: '3.1' }] }).status, 'findings')
  for (const bad of [
    { ...good, shell: 'classic' },
    { ...good, shell: null },
    { ...good, status: 500 },
    { ...good, status: 404 },
    { ...good, picture: null },
    { ...good, pictureExists: false },
  ]) {
    const verdict = cellVerdict(bad)
    assert.equal(verdict.status, 'failed', JSON.stringify(bad))
    assert.ok(verdict.reason.length > 0)
  }
  // An empty audit cannot rescue a picture of Classic.
  assert.equal(cellVerdict({ ...good, shell: 'classic', findings: [] }).status, 'failed')
})

test('a state that needs data nobody has prepared yet is said so, not opened as something else', () => {
  assert.equal(prepareState(route('/'), 'signed-out').ready, true)
  const empty = prepareState(route('/cart'), 'empty')
  assert.equal(empty.ready, true)
  assert.deepEqual(empty.localStorage, { balapasa_cart: '[]' })
  assert.equal(prepareState(route('/products'), 'sorted').query, '?sort=price-asc')
  const closed = prepareState(route('/products/[slug]'), 'closed-shop')
  assert.equal(closed.ready, false)
  assert.ok(closed.note.length > 0)
})

test('the payment return page, which only redirects, is never opened as the page it sends to', () => {
  for (const state of route('/checkout/verify').states) {
    const prep = prepareState(route('/checkout/verify'), state)
    assert.equal(prep.ready, false, state)
    assert.match(prep.note, /redirect/)
  }
})

test('an address whose pick is missing is not opened as some other page', () => {
  assert.equal(fillAddress('/products', '?category={category}', { category: 'bags' }), '/products?category=bags')
  assert.equal(fillAddress('/products', '?search={word}', { word: 'lamp shade' }), '/products?search=lamp%20shade')
  assert.equal(fillAddress('/products', '?category={category}', {}), null)
  assert.equal(fillAddress('/products', '?category={category}', { category: '' }), null)
  assert.equal(fillAddress('/products', undefined, {}), '/products')
})

test('a product pick the look seed did not write leaves the state unprepared', () => {
  assert.deepEqual(productPick('onSale', { onSale: 'seed-look-on-sale' }), { slug: 'seed-look-on-sale' })
  assert.match(productPick('soldOut', {}).note, /seed-look/)
  assert.match(productPick('soldOut', { soldOut: null }).note, /seed-look/)
})

test('a cell taken in the wrong session is failed', () => {
  const good = { shell: 'marketplace', status: 200, expected: 200, picture: 'a.png', pictureExists: true, findings: [] }
  const verdict = cellVerdict({ ...good, sessionFailure: 'signed in as seed-look-customer@example.invalid, expected signed out' })
  assert.equal(verdict.status, 'failed')
  assert.match(verdict.reason, /signed in as/)
})

test('a manifest line carries everything the table and the reader need', () => {
  const line = manifestLine({
    route: '/', state: 'plain', preset: 'aurora', width: 360, session: 'signed-out',
    shot: { status: 200, shell: 'marketplace', picture: 'p.png', findings: [] }, pictureExists: true, expected: 200, at: '2026-11-30T00:00:00.000Z',
  })
  assert.deepEqual(Object.keys(line), ['route', 'state', 'preset', 'width', 'session', 'status', 'httpStatus', 'shell', 'picture', 'findings', 'reason', 'at'])
  assert.equal(line.status, 'pass')
  assert.equal(line.httpStatus, 200)
})

test('the table has one row per route and state and one cell per preset and width', () => {
  const lines = []
  for (const [r, state] of [['/', 'signed-out'], ['/', 'signed-in'], ['/about', 'plain']]) {
    for (const preset of ['aurora', 'bolt']) for (const width of [360, 1440]) {
      lines.push({ route: r, state, preset, width, session: state === 'signed-in' ? 'customer' : 'signed-out', status: 'pass', httpStatus: 200, shell: 'marketplace',
        picture: `shots/${preset}-${width}.png`, findings: [], reason: '', at: 'x' })
    }
  }
  lines[1] = { ...lines[1], status: 'findings', findings: [{ rule: 'contrast', where: 'p.price', detail: '3.2:1' }] }
  lines[2] = { ...lines[2], status: 'failed', shell: 'classic', reason: 'data-shell is classic' }
  const table = resultsTable(lines)
  const rows = table.split('\n').filter(l => l.startsWith('| ') && !l.startsWith('| Route') && !l.startsWith('| ---'))
  assert.equal(rows.length, 3)
  const header = table.split('\n').find(l => l.startsWith('| Route'))
  assert.equal(header, '| Route | State | aurora 360 | aurora 1440 | bolt 360 | bolt 1440 |')
  for (const row of rows) assert.equal(row.split(' | ').length, 6)
  assert.match(rows[0], /contrast/)
  assert.match(rows[0], /failed/)
  assert.match(rows[0], /signed-out/)
  assert.match(rows[0], /shots\/aurora-360\.png/)
  // A cell nobody took says so.
  const missing = resultsTable(lines.slice(0, 3))
  assert.match(missing, /not taken/)
})
