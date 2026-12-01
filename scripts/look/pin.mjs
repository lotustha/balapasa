/**
 * The HTML pin: saves what the storefront's pages are, as a visitor with no login receives
 * them, with invisible differences removed (pin-rules.mjs), and compares two such folders.
 * It is how every task of the Marketplace look proves that the Classic layout's pages did not
 * change: one run before the task's code, one after, then --compare.
 *
 *   npx next dev --webpack                                    (in another terminal)
 *   node scripts/look/pin.mjs --base http://localhost:3000 --out <dir> [--like <snapshot.json>] [--switch-on] [--also <slug,slug>]
 *   node scripts/look/pin.mjs --compare <dirA> <dirB>
 *
 * Pages: /, /products, /products?sort=price-asc, a category, a search, /deals, two product pages,
 * /cart, /login, /register, /about, /faq, /sell, /track-order and an address that does not exist.
 * With --switch-on (the marketplace switch is on and the seed shops exist) also /shops, the seed
 * shop's page and one of its product pages. The category, the word and the two products are the
 * picks of a storefront snapshot (--like); without one they are taken from the server's own lists.
 * --also <slug,slug> adds one product page per slug (file also-<slug>.html), for a task that must
 * pin more product pages than the two picks (the product page's rarer branches).
 *
 * It only reads: GET requests, nothing else. It refuses to run anywhere but a developer machine
 * with a local database (local-only.mjs) and a local server. --compare reads two folders.
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { assertLocalOnly } from '../vendor/local-only.mjs'
import { isLocalBase } from '../vendor/storefront-snapshot.mjs'
import { normalizeHtml, firstDifference } from './pin-rules.mjs'
import { NOT_FOUND_PATH } from './routes.mjs'

export const SEED_SHOP = 'seed-gadget-house'
const INDEX = 'index.json'

/** The pages of one run: → [{ name, path }]. `name` is the file's stem. Pure. */
export function pinPages(picks, { switchOn = false, seedProduct = null, also = [] } = {}) {
  const q = encodeURIComponent
  const [first, second] = pinProducts(picks)
  const pages = [
    ['home', '/'],
    ['products', '/products'],
    ['products-price-asc', '/products?sort=price-asc'],
    ['products-category', `/products?category=${q(picks.category)}`],
    ['products-search', `/products?search=${q(picks.word)}`],
    ['deals', '/deals'],
    ['product-1', `/products/${q(first)}`],
    ['product-2', `/products/${q(second)}`],
    ['cart', '/cart'],
    ['login', '/login'],
    ['register', '/register'],
    ['about', '/about'],
    ['faq', '/faq'],
    ['sell', '/sell'],
    ['track-order', '/track-order'],
    ['not-found', NOT_FOUND_PATH],
  ]
  if (switchOn) {
    pages.push(['shops', '/shops'], ['shop-seed', `/shop/${SEED_SHOP}`])
    if (seedProduct) pages.push(['product-seed', `/products/${q(seedProduct)}`])
  }
  for (const slug of also) {
    const name = `also-${slug.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')}`
    if (pages.some(([taken]) => taken === name)) throw new Error(`--also: ${slug} would get the same file name as another page (${name})`)
    pages.push([name, `/products/${q(slug)}`])
  }
  return pages.map(([name, pagePath]) => ({ name, path: pagePath }))
}

/** The value of --also ("slug,slug"): the slugs, trimmed, empty ones and repeats left out. Pure. */
export function alsoSlugs(value) {
  return [...new Set(String(value ?? '').split(',').map(s => s.trim()).filter(Boolean))]
}

/** Two different product slugs from a snapshot's picks: a plain one and the one with variants. Pure. */
export function pinProducts(picks) {
  const slugs = [picks.products?.[0]?.slug, picks.variant?.slug, ...(picks.products ?? []).slice(1).map(p => p.slug)]
    .filter(Boolean)
  const two = [...new Set(slugs)].slice(0, 2)
  if (two.length < 2) throw new Error('the picks name fewer than two products')
  return two
}

/** The seed shop's product the pin opens: the first by name of those its page links to. Pure. */
export function seedProductOf(shopHtml) {
  const slugs = [...String(shopHtml).matchAll(/href="\/products\/(seed-[^"?#/]+)/g)].map(m => decodeURIComponent(m[1]))
  return [...new Set(slugs)].sort()[0] ?? null
}

/**
 * Compares two runs: → { differences: string[], information: string[] }. Pure.
 * `before` and `after` are { pages: [{ name, path, status, location }], html: { name: text } }.
 */
export function comparePins(before, after) {
  const differences = []
  const information = []
  const later = new Map(after.pages.map(p => [p.name, p]))
  const short = text => (text === null ? '(the page has ended)' : text.length > 400 ? `${text.slice(0, 400)} ... (${text.length} characters)` : text)
  for (const b of before.pages) {
    const a = later.get(b.name)
    if (!a) { differences.push(`${b.name} (${b.path}): missing from the later run`); continue }
    if (a.path !== b.path) { differences.push(`${b.name}: the address was ${b.path}, is ${a.path}: the two runs did not look at the same page`); continue }
    if (a.status !== b.status) differences.push(`${b.name} (${b.path}): status was ${b.status}, is ${a.status}`)
    if ((a.location ?? null) !== (b.location ?? null)) differences.push(`${b.name} (${b.path}): it redirected to ${b.location ?? 'nowhere'}, now to ${a.location ?? 'nowhere'}`)
    const d = firstDifference(before.html[b.name] ?? '', after.html[b.name] ?? '')
    if (d) differences.push(`${b.name} (${b.path}): first difference at tag ${d.line}\n      before: ${short(d.before)}\n      after:  ${short(d.after)}`)
  }
  for (const a of after.pages) {
    if (!before.pages.some(b => b.name === a.name)) information.push(`${a.name} (${a.path}): not in the earlier run`)
  }
  return { differences, information }
}

// ── Recording ───────────────────────────────────────────────────────────────

/**
 * The pin asks as a link-preview crawler does. Next.js streams a page's <title> and <meta> to a
 * browser: they land in <head> when they are ready before the first bytes are sent and in <body>
 * when they are not, so the same page differed from itself on two immediate runs. A crawler on
 * Next's own list is always sent them in <head>, which is also where a search engine reads them.
 * Nothing is ignored for this: the metadata stays pinned, in one place. No storefront code reads
 * the user agent while rendering a page.
 */
export const PIN_HEADERS = { accept: 'text/html', 'user-agent': 'DuckDuckBot/1.1 (the storefront HTML pin, local)' }

async function get(base, pagePath) {
  const res = await fetch(base + pagePath, {
    redirect: 'manual',
    headers: PIN_HEADERS,
    signal: AbortSignal.timeout(300_000), // the dev server compiles a route the first time it is asked
  })
  return { status: res.status, location: res.headers.get('location'), text: await res.text() }
}

async function choose(base) {
  const stop = message => { console.error(`stopping: ${message}`); process.exit(2) }
  const json = async p => JSON.parse((await get(base, p)).text)
  const cats = (await json('/api/categories')).categories ?? []
  const list = (await json('/api/products?limit=20&sort=newest&slim=1')).products ?? []
  const category = cats.find(c => (c._count?.products ?? 1) > 0)?.slug
  const word = list.flatMap(p => String(p.name).split(/[^A-Za-z]+/)).find(w => w.length >= 4)?.toLowerCase()
  if (!category || !word || list.length < 2) stop('the server did not name a category, a searchable word and two products; pass --like <snapshot.json>')
  return { category, word, products: list.slice(0, 2).map(p => ({ id: p.id, slug: p.slug })) }
}

async function record({ base, out, like, switchOn, also }) {
  const picks = like ? JSON.parse(fs.readFileSync(like, 'utf8')).picks : await choose(base)
  fs.mkdirSync(out, { recursive: true })
  for (const old of fs.readdirSync(out)) if (old.endsWith('.html') || old === INDEX) fs.rmSync(path.join(out, old))

  let seedProduct = null
  if (switchOn) {
    const shop = await get(base, `/shop/${SEED_SHOP}`)
    seedProduct = shop.status === 200 ? seedProductOf(shop.text) : null
    if (!seedProduct) {
      console.error(`stopping: --switch-on needs the marketplace switch on and the seed shops in place: /shop/${SEED_SHOP} answered ${shop.status}`
        + `${shop.status === 200 ? ' and links to no seed product' : ''}. Run node scripts/vendor/seed-catalog.mjs and turn VENDOR_LISTINGS_LIVE on.`)
      process.exit(2)
    }
  }

  const pages = []
  for (const page of pinPages(picks, { switchOn, seedProduct, also })) {
    let entry
    try {
      const res = await get(base, page.path)
      const html = normalizeHtml(res.text)
      fs.writeFileSync(path.join(out, `${page.name}.html`), html)
      entry = { ...page, status: res.status, location: res.location, characters: html.length }
    } catch (err) {
      entry = { ...page, status: 0, location: null, characters: 0, error: err?.cause?.code ?? err?.name ?? 'error' }
    }
    pages.push(entry)
    console.log(`${String(entry.status).padStart(3)}  ${page.path}  (${entry.characters} characters kept)${entry.error ? `  no answer: ${entry.error}` : ''}`)
  }
  fs.writeFileSync(path.join(out, INDEX), JSON.stringify({ takenAt: new Date().toISOString(), base, switchOn, also, picks, pages }, null, 1))
  const unanswered = pages.filter(p => p.status === 0)
  console.log(`\n${pages.length} pages pinned in ${out}${unanswered.length ? `; ${unanswered.length} did not answer` : ''}`)
  if (unanswered.length) process.exit(1)
}

function read(dir) {
  const index = JSON.parse(fs.readFileSync(path.join(dir, INDEX), 'utf8'))
  const html = {}
  for (const page of index.pages) {
    const file = path.join(dir, `${page.name}.html`)
    html[page.name] = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
  }
  return { pages: index.pages, html }
}

function compare(dirA, dirB) {
  const before = read(dirA)
  const { differences, information } = comparePins(before, read(dirB))
  for (const line of information) console.log(`info  ${line}`)
  for (const line of differences) console.log(`DIFF  ${line}`)
  console.log(differences.length ? `\n${differences.length} differences` : `\nno differences (${before.pages.length} pages)`)
  process.exit(differences.length ? 1 : 0)
}

async function main() {
  const argv = process.argv.slice(2)
  const arg = name => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null)
  const usage = 'usage: --base http://localhost:3000 --out <dir> [--like <snapshot.json>] [--switch-on] [--also <slug,slug>] | --compare <dirA> <dirB>'
  if (argv.includes('--compare')) {
    const at = argv.indexOf('--compare')
    if (!argv[at + 1] || !argv[at + 2]) { console.error(usage); process.exit(2) }
    compare(argv[at + 1], argv[at + 2])
  }
  const base = (arg('--base') ?? 'http://localhost:3000').replace(/\/+$/, '')
  const out = arg('--out')
  if (!out) { console.error(usage); process.exit(2) }

  const { config } = await import('dotenv')
  config({ path: '.env.local', quiet: true })
  assertLocalOnly('the HTML pin')
  if (!isLocalBase(base)) { console.error('refusing: --base must be a local server'); process.exit(2) }
  await record({ base, out, like: arg('--like'), switchOn: argv.includes('--switch-on'), also: alsoSlugs(arg('--also')) })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
