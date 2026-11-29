/**
 * Records what the public storefront answers, as a customer with no login sees it, and compares
 * two such records. It is how every task of the vendor catalog work proves that nothing a
 * customer sees has changed while the marketplace switch is off.
 *
 *   npx next dev --webpack                              (in another terminal)
 *   node scripts/vendor/storefront-snapshot.mjs --base http://localhost:3000 --out before.json
 *   node scripts/vendor/storefront-snapshot.mjs --base http://localhost:3000 --out after.json --like before.json
 *   node scripts/vendor/storefront-snapshot.mjs --compare before.json after.json
 *
 * The first run picks what to look at (a category, a search word, five products, one product with
 * variants, one with reviews, one inactive DZ- product) and stores the picks in the file; --like
 * makes a later run look at the same things.
 *
 * It only reads: GET requests, one POST to /api/products/cart-flags (a lookup), and four SELECTs.
 * It keeps ids, slugs, prices, counts and key names; never a name, a review text or a person.
 * It refuses to run anywhere but a developer machine with a local database (local-only.mjs) and
 * a local server. --compare reads two files and nothing else.
 */
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { assertLocalOnly, databaseUrl } from './local-only.mjs'

// ── What is kept of one answer (pure) ───────────────────────────────────────

const TEXTS = ['Sold by', 'Featured shops', 'shops you follow']
const INACTIVE = 'the inactive product'
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const isRows = v => Array.isArray(v) && v.length > 0 && v.every(isObject)
const keysOf = o => Object.keys(o).sort()
const unique = list => [...new Set(list)]

function listInto(out, label, rows) {
  out.order[label] = rows.map(r => r.id ?? r.slug ?? null)
  out.keys[`${label}[0]`] = keysOf(rows[0])
  const priced = rows.filter(r => 'price' in r && r.id != null)
  if (priced.length) out.prices[label] = Object.fromEntries(priced.map(r => [r.id, [r.price ?? null, r.salePrice ?? null]]))
}

function detailInto(out, body) {
  out.keys.$ = keysOf(body)
  out.prices.$ = { [body.id]: [body.price ?? null, body.salePrice ?? null] }
  for (const name of ['variants', 'options', 'reviews']) {
    if (!Array.isArray(body[name])) continue
    out.numbers[name] = body[name].length
    if (isObject(body[name][0])) out.keys[`${name}[0]`] = keysOf(body[name][0])
  }
  for (const name of ['category', 'plan']) if (isObject(body[name])) out.keys[name] = keysOf(body[name])
  if (isObject(body.reviews?.[0]?.user)) out.keys['reviews[0].user'] = keysOf(body.reviews[0].user)
}

function jsonInto(out, body) {
  if (Array.isArray(body)) { if (isRows(body)) listInto(out, '$', body); return }
  if (!isObject(body)) return
  if (typeof body.id === 'string' && 'price' in body) { detailInto(out, body); return }
  out.keys.$ = keysOf(body)
  for (const name of ['total', 'totalPages']) if (typeof body[name] === 'number') out.numbers[name] = body[name]
  for (const [key, value] of Object.entries(body)) {
    if (isRows(value)) listInto(out, key, value)
    else if (Array.isArray(value)) out.order[key] = []
    else if (isObject(value)) {
      // One object ({ deal }), or a map by product id ({ flags, taxable, validity }).
      out.keys[key] = keysOf(value)
      if (value.id != null && 'price' in value) out.prices[key] = { [value.id]: [value.price ?? null, value.salePrice ?? null] }
      const first = Object.values(value)[0]
      if (value.id == null && isObject(first)) out.keys[`${key}.*`] = keysOf(first)
    }
  }
}

/** What the snapshot keeps of one answer. `type` is its Content-Type, `text` its body. */
export function summarize({ type, text, picks }) {
  const out = { kind: 'other', order: {}, keys: {}, numbers: {}, prices: {}, forbidden: {} }
  const inactive = picks?.inactive
  if (/json/i.test(type)) {
    out.kind = 'json'
    let body
    try { body = JSON.parse(text) } catch { out.kind = 'unreadable json'; return out }
    jsonInto(out, body)
  } else if (/html/i.test(type)) {
    out.kind = 'html'
    out.order.links = unique([...text.matchAll(/href="\/products\/([^"?#/]+)/g)].map(m => m[1]))
    for (const t of TEXTS) out.forbidden[`the text "${t}"`] = text.includes(t)
    out.forbidden[INACTIVE] = !!inactive && out.order.links.includes(inactive.slug)
  } else if (/xml/i.test(type)) {
    out.kind = 'xml'
    out.order.links = unique([...text.matchAll(/\/products\/([^<"?#/\s]+)/g)].map(m => m[1]))
    const ids = [...text.matchAll(/<g:id>([^<]*)<\/g:id>/g)].map(m => m[1])
    if (ids.length) out.order.ids = ids
    out.forbidden[INACTIVE] = !!inactive && (out.order.links.includes(inactive.slug) || ids.includes(inactive.id))
  }
  return out
}

// ── Comparing two snapshots (pure) ──────────────────────────────────────────

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const brief = list => (list.length > 12 ? `${list.slice(0, 12).join(', ')}, ... (${list.length})` : list.join(', '))

/** → { differences: string[], information: string[] }. Differences fail the comparison. */
export function compareSnapshots(before, after) {
  const differences = []
  const information = []
  const later = new Map(after.entries.map(e => [e.name, e]))
  for (const b of before.entries) {
    const a = later.get(b.name)
    if (!a) { differences.push(`${b.name}: missing from the later snapshot`); continue }
    const say = text => differences.push(`${b.name}: ${text}`)
    if (a.status !== b.status) say(`status was ${b.status}, is ${a.status}`)

    const asSet = b.unordered || a.unordered
    for (const [label, was] of Object.entries(b.order ?? {})) {
      const is = a.order?.[label] ?? []
      const [x, y] = asSet ? [[...was].sort(), [...is].sort()] : [was, is]
      if (same(x, y)) continue
      const at = x.findIndex((v, i) => v !== y[i])
      const gone = was.filter(v => !is.includes(v))
      const come = is.filter(v => !was.includes(v))
      say(`the order of ${label} differs (${was.length} before, ${is.length} after; first difference at position ${at < 0 ? x.length : at}`
        + `${gone.length ? `; gone: ${brief(gone)}` : ''}${come.length ? `; new: ${brief(come)}` : ''})`)
    }

    for (const [label, was] of Object.entries(b.keys ?? {})) {
      const is = a.keys?.[label]
      if (!is) { say(`key gone: ${label} is no longer an object in the answer`); continue }
      const gone = was.filter(k => !is.includes(k))
      const added = is.filter(k => !was.includes(k))
      if (gone.length) say(`key gone from ${label}: ${brief(gone)}`)
      if (added.length) information.push(`${b.name}: key added to ${label}: ${brief(added)}`)
    }
    for (const label of Object.keys(a.keys ?? {})) {
      if (!(label in (b.keys ?? {}))) information.push(`${b.name}: ${label} is new in the answer`)
    }

    for (const [label, was] of Object.entries(b.numbers ?? {})) {
      const is = a.numbers?.[label]
      if (is !== was) say(`${label} was ${was}, is ${is ?? 'absent'}`)
    }

    for (const [label, was] of Object.entries(b.prices ?? {})) {
      const is = a.prices?.[label] ?? {}
      for (const [id, pair] of Object.entries(was)) {
        if (id in is && !same(pair, is[id])) say(`price of ${id} in ${label} was ${pair[0]} (sale ${pair[1]}), is ${is[id][0]} (sale ${is[id][1]})`)
      }
    }

    for (const [label, present] of Object.entries(a.forbidden ?? {})) {
      if (present) say(`${label} appears`)
    }
  }
  for (const a of after.entries) {
    if (!before.entries.some(b => b.name === a.name)) information.push(`${a.name}: not in the earlier snapshot`)
  }
  return { differences, information }
}

export const isLocalBase = base => /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)

// ── Recording ───────────────────────────────────────────────────────────────

// Addresses whose order moves between two runs of unchanged code: their ids are compared as a
// set. None today. /api/products/trending is the candidate: its score reads view counts and the
// age of each product, so opening product pages in a browser between two snapshots can move it
// (this script's own requests do not count as views). Two runs in a row agree, so it is kept in
// order; add 'GET /api/products/trending' here only if unchanged code is seen to differ.
const UNORDERED = new Set()

function addresses(picks) {
  const q = encodeURIComponent
  const five = picks.products
  const details = [...five, picks.variant, picks.review]
  return [
    ['GET', '/'],
    ['GET', '/products'],
    ['GET', '/products?sort=price-asc'],
    ['GET', `/products?category=${q(picks.category)}`],
    ['GET', `/products?search=${q(picks.word)}`],
    ['GET', '/deals'],
    ...five.map(p => ['GET', `/products/${q(p.slug)}`]),
    ['GET', '/sitemap.xml'],
    ['GET', '/api/products?limit=20&sort=newest&slim=1'],
    ['GET', `/api/products?search=${q(picks.word)}&limit=6`],
    ['GET', '/api/products?featured=true&limit=6&sort=newest&slim=1'],
    ['GET', '/api/products?flash=true&limit=50&slim=1'],
    ['GET', `/api/products?slugs=${five.map(p => q(p.slug)).join(',')}&slim=1`],
    ...details.map(p => ['GET', `/api/products/${q(p.id)}`]),
    ...details.map(p => ['GET', `/api/products/slug/${q(p.slug)}`]),
    ['GET', '/api/products/trending'],
    ['GET', '/api/categories'],
    ['GET', '/api/categories?sort=sales&limit=8'],
    ['GET', '/api/deals'],
    ['GET', '/api/promotions?limit=10'],
    ['GET', '/api/facebook/catalog'],
    ['GET', '/api/store-config'],
    ['POST', '/api/products/cart-flags', { ids: [...five.map(p => p.id), picks.variant.id] }],
  ]
}

async function ask(base, method, path, body) {
  const res = await fetch(base + path, {
    method,
    redirect: 'manual',
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(300_000), // the dev server compiles a route the first time it is asked
  })
  return { status: res.status, type: res.headers.get('content-type') ?? '', text: await res.text() }
}

async function choose(base) {
  const stop = message => { console.error(`stopping: ${message}`); process.exit(2) }
  const { default: pg } = await import('pg')
  const db = new pg.Client({ connectionString: databaseUrl() })
  await db.connect()
  const one = async sql => (await db.query(sql)).rows[0] ?? null
  const active = Number((await one(`SELECT count(*)::int AS n FROM products WHERE is_active`)).n)
  const variant = await one(`
    SELECT p.id, p.slug FROM products p
    WHERE p.is_active AND EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = p.id)
    ORDER BY p.created_at, p.id LIMIT 1`)
  const review = await one(`
    SELECT p.id, p.slug FROM products p
    WHERE p.is_active AND EXISTS (SELECT 1 FROM reviews r WHERE r.product_id = p.id)
    ORDER BY p.created_at, p.id LIMIT 1`)
  const inactive = await one(`
    SELECT id, slug FROM products WHERE NOT is_active AND sku LIKE 'DZ-%' ORDER BY created_at, id LIMIT 1`)
  await db.end()
  if (active < 20) stop(`the local database has ${active} active products; the snapshot needs at least 20`)
  if (!variant) stop('the local database has no active product with variants')
  if (!review) stop('the local database has no active product with reviews')
  if (!inactive) stop('the local database has no inactive DZ- product')

  const cats = JSON.parse((await ask(base, 'GET', '/api/categories')).text).categories ?? []
  const list = JSON.parse((await ask(base, 'GET', '/api/products?limit=20&sort=newest&slim=1')).text).products ?? []
  const category = cats.find(c => (c._count?.products ?? 1) > 0)?.slug
  const word = list.flatMap(p => String(p.name).split(/[^A-Za-z]+/)).find(w => w.length >= 4)?.toLowerCase()
  if (!category) stop('/api/categories returned no category')
  if (list.length < 5 || !word) stop('/api/products returned fewer than five products, or no searchable word')
  return { category, word, products: list.slice(0, 5).map(p => ({ id: p.id, slug: p.slug })), variant, review, inactive }
}

async function record({ base, out, like }) {
  const picks = like ? JSON.parse(fs.readFileSync(like, 'utf8')).picks : await choose(base)
  const entries = []
  for (const [method, path, body] of addresses(picks)) {
    const name = `${method} ${path}`
    let entry
    try {
      const res = await ask(base, method, path, body)
      entry = { name, status: res.status, ...summarize({ ...res, picks }) }
    } catch (err) {
      entry = { name, status: 0, kind: `no answer: ${err?.cause?.code ?? err?.name ?? 'error'}`, order: {}, keys: {}, numbers: {}, prices: {}, forbidden: {} }
    }
    if (UNORDERED.has(name)) entry.unordered = true
    entries.push(entry)
    const size = Object.values(entry.order).reduce((n, l) => n + l.length, 0)
    console.log(`${String(entry.status).padStart(3)}  ${name}  (${entry.kind}, ${size} recorded${entry.unordered ? ', kept as a set: its order moves with page views' : ''})`)
  }
  fs.writeFileSync(out, JSON.stringify({ takenAt: new Date().toISOString(), base, picks, entries }, null, 1))
  const odd = entries.filter(e => e.status !== 200)
  console.log(`\n${entries.length} addresses recorded in ${out}${odd.length ? `; ${odd.length} did not answer 200` : ''}`)
}

function compare(beforeFile, afterFile) {
  const before = JSON.parse(fs.readFileSync(beforeFile, 'utf8'))
  const after = JSON.parse(fs.readFileSync(afterFile, 'utf8'))
  const { differences, information } = compareSnapshots(before, after)
  for (const line of information) console.log(`info  ${line}`)
  for (const line of differences) console.log(`DIFF  ${line}`)
  console.log(differences.length ? `\n${differences.length} differences` : `\nno differences (${before.entries.length} addresses)`)
  process.exit(differences.length ? 1 : 0)
}

async function main() {
  const argv = process.argv.slice(2)
  const arg = name => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null)
  if (argv.includes('--compare')) {
    const at = argv.indexOf('--compare')
    if (!argv[at + 1] || !argv[at + 2]) { console.error('usage: --compare <before.json> <after.json>'); process.exit(2) }
    compare(argv[at + 1], argv[at + 2])
  }
  const base = (arg('--base') ?? 'http://localhost:3000').replace(/\/+$/, '')
  const out = arg('--out')
  if (!out) { console.error('usage: --base http://localhost:3000 --out <file.json> [--like <before.json>] | --compare <before.json> <after.json>'); process.exit(2) }

  const { config } = await import('dotenv')
  config({ path: '.env.local', quiet: true })
  assertLocalOnly('the storefront snapshot')
  if (!isLocalBase(base)) { console.error('refusing: --base must be a local server'); process.exit(2) }
  await record({ base, out, like: arg('--like') })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
