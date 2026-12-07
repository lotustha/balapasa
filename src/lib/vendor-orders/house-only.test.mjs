import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { HOUSE, ANY } from './house-only-files.mjs'
import { HOUSE_ORDER, houseOrderSql, vendorOrderRefusal, VENDOR_ORDER_STAFF } from './house.ts'

// Reads source, like src/lib/catalog/public-scope.test.mjs. A vendor order is an `orders` row with
// a shop. Every file that touches orders or its children is classified in house-only-files.mjs;
// a house file names the house filter on every query and in every exported handler.

const root = fileURLToPath(new URL('../../../', import.meta.url))
const src = path => readFileSync(root + path, 'utf8').replace(/\r\n/g, '\n')

const PRISMA = /\b(?:prisma|tx)\.(?:order|orderItem)\.|\borderStatusLog\.|\borderCodeCounter\./g
const SQL = /\b(?:FROM|JOIN|UPDATE|INTO)\s+(?:orders|order_items|order_status_logs|order_code_counters)\b/g
const FILTER = /HOUSE_ORDER|houseOrderSql|shop_id IS NULL/
const ANY_ORDER = /\/\/ any-order: \S/

function walk(dir, out = []) {
  for (const name of readdirSync(root + dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const rel = `${dir}/${name}`
    if (statSync(root + rel).isDirectory()) walk(rel, out)
    else if (/\.(ts|tsx|mjs|js)$/.test(name) && !/\.test\.mjs$/.test(name)) out.push(rel)
  }
  return out
}

function touchesOrders(text) {
  PRISMA.lastIndex = 0; SQL.lastIndex = 0
  return PRISMA.test(text) || SQL.test(text)
}

// The text of one matched statement: a Prisma call up to its closing parenthesis, or the SQL
// literal (template or quoted string) that holds the match.
function closeParen(text, from) {
  const open = text.indexOf('(', from)
  if (open < 0 || open - from > 40) return text.indexOf('\n', from)
  let depth = 0
  for (let i = open; i < text.length; i++) {
    const c = text[i]
    if (c === '(') depth++
    else if (c === ')' && --depth === 0) return i + 1
  }
  return text.length
}
function sqlLiteral(text, at) {
  const lineStart = text.lastIndexOf('\n', at) + 1
  const lineEnd = text.indexOf('\n', at) < 0 ? text.length : text.indexOf('\n', at)
  const back = text.lastIndexOf('`', at)
  const fwd = text.indexOf('`', at)
  if (back >= 0 && fwd >= 0) {
    const span = text.slice(back, fwd)
    // Inside a template when the backtick before opens one (an odd count of backticks up to it).
    const ticks = (text.slice(0, back + 1).match(/`/g) ?? []).length
    if (ticks % 2 === 1 && span.split('\n').length <= 80) return [back, fwd + 1]
  }
  return [lineStart, lineEnd]
}
function statements(text) {
  const out = []
  for (const m of text.matchAll(PRISMA)) out.push({ at: m.index, kind: 'prisma', range: [m.index, closeParen(text, m.index)] })
  for (const m of text.matchAll(SQL)) out.push({ at: m.index, kind: 'sql', range: sqlLiteral(text, m.index) })
  return out
}
const lineOf = (text, at) => text.slice(0, at).split('\n').length

function unfiltered(text) {
  const lines = text.split('\n')
  const bad = []
  for (const s of statements(text)) {
    const body = text.slice(s.range[0], s.range[1])
    if (FILTER.test(body) || ANY_ORDER.test(body)) continue
    // A comment `// any-order: <why>` on one of the three lines just above the statement.
    const line = lineOf(text, s.range[0])
    const above = lines.slice(Math.max(0, line - 4), line - 1).join('\n')
    if (ANY_ORDER.test(above)) continue
    bad.push(`${line}: ${lines[lineOf(text, s.at) - 1].trim()}`)
  }
  return bad
}

function handlers(text) {
  const out = []
  const re = /export\s+(?:async\s+function\s+|const\s+)(GET|POST|PATCH|PUT|DELETE)\b/g
  for (const m of text.matchAll(re)) {
    const rest = text.slice(m.index + m[0].length)
    const next = rest.search(/\nexport\s/)
    out.push({ name: m[1], body: next < 0 ? rest : rest.slice(0, next) })
  }
  return out
}

test('every file that reads or writes orders or their children is classified', () => {
  const files = [...walk('src'), ...walk('scripts')].filter(f => touchesOrders(src(f)))
  const known = new Set([...HOUSE, ...Object.keys(ANY)])
  const missing = files.filter(f => !known.has(f))
  assert.deepEqual(missing, [], `not classified in src/lib/vendor-orders/house-only-files.mjs:\n${missing.join('\n')}`)
  assert.ok(files.length > 40, 'the walk finds the order files')
})

test('in a house file every query names the house filter', () => {
  const problems = []
  for (const f of HOUSE) {
    for (const b of unfiltered(src(f))) problems.push(`${f}:${b}`)
  }
  assert.deepEqual(problems, [], `queries without the house filter or an any-order comment:\n${problems.join('\n')}`)
})

test('in a house file every exported handler names the filter or the refusal', () => {
  const problems = []
  for (const f of HOUSE) {
    for (const h of handlers(src(f))) {
      // The payment doors answer a seller's order with VENDOR_ORDER_COD_ONLY, their own refusal.
      if (!/HOUSE_ORDER|houseOrderSql|vendorOrderRefusal|VENDOR_ORDER_COD_ONLY|shop_id IS NULL/.test(h.body)) problems.push(`${f} ${h.name}`)
    }
  }
  assert.deepEqual(problems, [], `handlers with neither the house filter nor vendorOrderRefusal:\n${problems.join('\n')}`)
})

test('every staff door on one order refuses an order with a shop in each handler', () => {
  const DOORS = [
    'src/app/api/admin/orders/[id]/route.ts',
    'src/app/api/admin/orders/[id]/assign-delivery/route.ts',
    'src/app/api/admin/orders/[id]/cancel-delivery/route.ts',
    'src/app/api/admin/orders/[id]/delivery-charge/route.ts',
    'src/app/api/admin/orders/[id]/delivery-address/route.ts',
    'src/app/api/admin/orders/[id]/items/route.ts',
    'src/app/api/admin/orders/[id]/providers/route.ts',
    'src/app/api/admin/returns/[id]/route.ts',
    'src/app/api/mobile/esewa-redirect/route.ts',
    'src/app/api/payment/verify/route.ts',
  ]
  for (const f of DOORS) {
    const hs = handlers(src(f))
    assert.ok(hs.length > 0, `${f} has handlers`)
    for (const h of hs) assert.match(h.body, /vendorOrderRefusal|VENDOR_ORDER_COD_ONLY|isSellerOrder\(/, `${f} ${h.name} refuses`)
  }
  const page = src('src/app/(shop)/checkout/verify/page.tsx')
  assert.match(page, /shopId/, 'the verify page looks at the shop')
})

test('no file is in both lists', () => {
  const both = HOUSE.filter(f => f in ANY)
  assert.deepEqual(both, [])
  assert.equal(new Set(HOUSE).size, HOUSE.length, 'no file twice in HOUSE')
})

test('every listed file exists', () => {
  const gone = [...HOUSE, ...Object.keys(ANY)].filter(f => !existsSync(root + f))
  assert.deepEqual(gone, [])
  for (const [f, why] of Object.entries(ANY)) assert.ok(why.length > 10, `${f} says why`)
})

test('the public tracking routes never select by part of a phone without the house filter', () => {
  for (const f of ['src/app/api/track/route.ts', 'src/app/api/orders/track/route.ts', 'src/app/api/track/[code]/route.ts']) {
    const text = src(f)
    for (const s of statements(text).filter(s => s.kind === 'prisma')) {
      const body = text.slice(s.range[0], s.range[1])
      if (/phone\s*:\s*\{\s*contains/.test(body)) assert.match(body, /HOUSE_ORDER/, `${f}:${lineOf(text, s.at)} phone contains`)
      if (/id\s*:\s*\{\s*(contains|startsWith)/.test(body)) assert.match(body, /HOUSE_ORDER/, `${f}:${lineOf(text, s.at)} part of an id`)
    }
  }
  assert.match(src('src/app/api/track/route.ts'), /HOUSE_ORDER[\s\S]*phone:\s*\{\s*contains|phone:\s*\{\s*contains[\s\S]*HOUSE_ORDER/)
})

test('a seller order is answered to a stranger without its id, its customer or its address', () => {
  const text = src('src/app/api/track/route.ts')
  const at = text.search(/export (?:async )?function projectVendorOrderPublic/)
  assert.ok(at >= 0, 'projectVendorOrderPublic is exported beside projectOrderDetail')
  const rest = text.slice(at)
  const body = rest.slice(0, rest.search(/\n}\n/) + 2)
  // It never selects the customer's columns, and its answer has no id of the order.
  // (An item's name and the shop's name are fine; the order's own `name` is the customer's.)
  const own = body.replace(/items:\s*\{\s*select:\s*\{[^}]*\}\s*\}/g, '').replace(/prisma\.shop\.findUnique\([^)]*\)/g, '')
  for (const key of [/customerName/, /address/, /\bphone\b/, /\bemail\b/, /\bname:\s*true/, /\buserId\b/]) {
    assert.doesNotMatch(own, key, `no ${key} in the vendor projection`)
  }
  const answer = body.slice(body.lastIndexOf('return {')).replace(/\b(?:items|logs)\.map\([\s\S]*?\)\),?/g, '')
  assert.doesNotMatch(answer, /\bid\s*:/, 'the answer carries no id of the order')
  // All three public routes answer a seller order through it.
  for (const f of ['src/app/api/track/route.ts', 'src/app/api/track/[code]/route.ts', 'src/app/api/orders/track/route.ts']) {
    assert.match(src(f), /projectVendorOrderPublic\(/, `${f} uses the vendor projection`)
  }
})

test('the success page sends a stranger away from a seller order', () => {
  const text = src('src/app/(shop)/checkout/success/[orderId]/page.tsx')
  assert.match(text, /shopId/)
  assert.match(text, /notFound\(\)/)
  // An order id must never lead to the checkout key: seller staff hold order ids, and the placed
  // page trusts its key alone (review, "the success page hands out the checkout id").
  assert.doesNotMatch(text, /\bredirect\s*\(/, 'no redirect from the success page')
  assert.doesNotMatch(text, /checkout\/placed/, 'the success page never names the placed page')
  assert.doesNotMatch(text, /order\.checkoutId/, 'the success page never reads the checkout key')
})

test('the house filter, the SQL and the refusal', async () => {
  assert.deepEqual(HOUSE_ORDER, { shopId: null })
  assert.equal(houseOrderSql(), 'shop_id IS NULL')
  assert.equal(houseOrderSql('o'), 'o.shop_id IS NULL')
  assert.equal(vendorOrderRefusal(null), null)
  assert.equal(vendorOrderRefusal({ shopId: null }), null)
  const r = vendorOrderRefusal({ shopId: 'shop1' })
  assert.equal(r.status, 409)
  assert.deepEqual(await r.json(), { error: VENDOR_ORDER_STAFF })
  assert.equal(VENDOR_ORDER_STAFF, "This order belongs to a seller's shop. Open it under Vendors, Orders.")
})

test('the danger zone clears house orders only', () => {
  const text = src('src/app/api/admin/danger/route.ts')
  assert.match(text, /order\.deleteMany\(\{\s*where:\s*HOUSE_ORDER\s*\}\)/)
  assert.doesNotMatch(text, /(?:orderItem|orderStatusLog|order)\.deleteMany\(\s*\)/)
})

test('the sales rank counts house orders only until Task 29', () => {
  const text = src('scripts/catalog/rank-refresh-lib.mjs')
  const at = text.search(/\bsales\s*:/)
  assert.ok(at >= 0)
  assert.match(text.slice(at, at + 1200), /o\.shop_id IS NULL/)
})
