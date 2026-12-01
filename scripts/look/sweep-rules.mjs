/**
 * The pure parts of sweep.mjs (every route x state x preset x width, one picture and one
 * manifest line per cell) and sheets.mjs (the results table, written from the manifest).
 *
 * No imports but relative ones; no database, no browser.
 */
import { NOT_FOUND_PATH } from './routes.mjs'

const isAccount = route => route.needs === 'customer' || route.path === '/account' || route.path.startsWith('/account/')

/** A state that is about the visitor being signed in is taken as the seed customer. */
const SIGNED_IN_STATES = new Set(['signed-in'])

/**
 * Every cell of a route: → [{ state, session }], one per state, in the route's order. An account
 * page is the seed customer's; any other page is taken signed out, except a state that is about
 * being signed in. A page that looks the same signed in and out is therefore taken once.
 */
export function cellsFor(route) {
  return route.states.map(state => ({
    state,
    session: isAccount(route) || SIGNED_IN_STATES.has(state) ? 'customer' : 'signed-out',
  }))
}

/** The sessions a route is opened in, in order of first use. */
export function sessionsFor(route) {
  return [...new Set(cellsFor(route).map(c => c.session))]
}

/** The HTTP status a cell must answer with. */
export function expectedStatus(route, state) {
  if (route.path === NOT_FOUND_PATH) return 404
  if (state === 'unknown-order') return 404
  return 200
}

/**
 * The verdict on one cell: → { status: 'pass' | 'findings' | 'failed', reason }.
 * Failed whenever the page was not the Marketplace layout, did not answer as expected, or left
 * no picture, whatever the page check said: a picture of Classic is never counted.
 */
export function cellVerdict({ shell, status, expected, picture, pictureExists, findings, sessionFailure = null }) {
  if (sessionFailure) return { status: 'failed', reason: sessionFailure }
  if (shell !== 'marketplace') return { status: 'failed', reason: shell ? `data-shell is ${shell}` : 'no data-shell on the page' }
  if (status !== expected) return { status: 'failed', reason: `answered ${status ?? 'nothing'}, expected ${expected}` }
  if (!picture || !pictureExists) return { status: 'failed', reason: 'no picture' }
  if (findings && findings.length) return { status: 'findings', reason: `${findings.length} finding${findings.length === 1 ? '' : 's'}` }
  return { status: 'pass', reason: '' }
}

/**
 * What a state needs before it is opened:
 *   { ready: true, query?, params?, pick?, localStorage? }   open it so
 *   { ready: false, note }                                    nobody prepares it yet: the sweep records the cell as not prepared
 * `query` is added to the address ({category} and {word} come from the snapshot's picks);
 * `params` names [param] values; `pick` names a product of the look seed's picks file
 * (seed-look.mjs writes it), `localStorage` is set on the site before the page is opened.
 * The first state of a route is the page as it opens and needs nothing.
 */
const PREPARED = {
  '/': {
    'signed-out': {}, 'signed-in': {},
    'no-deal': { note: 'needs every deal of the day turned off on the local database' },
    'no-sale': { note: 'needs no product on sale on the local database' },
    'switch-off': { note: 'taken by a sweep run with the switch off' },
    'welcome-hidden': { note: 'needs the welcome section hidden in the Marketplace home list (Task 12)' },
  },
  '/products': {
    all: {}, category: { query: '?category={category}' }, search: { query: '?search={word}' },
    filtered: { query: '?onSale=true&minPrice=300' }, sorted: { query: '?sort=price-asc' }, 'page-2': { query: '?page=2' },
    'no-results': { query: '?search=zzqx-no-such-thing' },
    'no-results-shop-matches': { note: 'needs the shops-by-name search of Task 9' },
  },
  '/products/[slug]': {
    plain: { pick: 'plain' }, variants: { pick: 'variants' }, 'on-sale': { pick: 'onSale' }, 'sold-out': { pick: 'soldOut' },
    'closed-shop': { note: 'needs a closed seed shop (Task 15 prepares it)' },
  },
  '/deals': { filled: {}, empty: { note: 'needs no product on sale on the local database' } },
  '/shops': {
    all: {}, 'signed-out': {},
    search: { note: 'needs the shops-by-name search of Task 9' }, 'no-match': { note: 'needs the shops-by-name search of Task 9' },
  },
  '/shop/[slug]': Object.fromEntries(['front', 'catalogue', 'collections', 'deals', 'closed', 'empty']
    .map(s => [s, { note: 'needs the seed shops\' templates and states (Tasks 6 and 15)' }])),
  // The payment return address draws nothing: every request ends in a redirect (to the orders
  // page, the subscriptions page or /checkout/failed), so the browser's page is another route's.
  // /checkout/failed and the account pages are swept under their own names.
  '/checkout/verify': Object.fromEntries(['waiting', 'notice']
    .map(s => [s, { note: 'draws nothing: it only redirects (to /checkout/failed without a payment answer), so it is opened as that route' }])),
  '/cart': { empty: { localStorage: { balapasa_cart: '[]' } }, filled: { pick: 'plain', cart: true } },
  '/account/orders/[id]': {
    placed: { params: { id: 'seed-look-order-1' } }, shipped: { params: { id: 'seed-look-order-2' } },
    delivered: { params: { id: 'seed-look-order-3' } },
    // An unknown order is any id no order has.
    'unknown-order': { params: { id: 'seed-look-no-such-order' } },
  },
}

export function prepareState(route, state) {
  const known = PREPARED[route.path]?.[state]
  if (known) return known.note ? { ready: false, note: known.note } : { ready: true, ...known }
  if (state === route.states[0]) return { ready: true }
  return { ready: false, note: `no preparation is defined for the state "${state}" of ${route.path} yet` }
}

/**
 * The address of a cell: the route's path and its state's query with {name} filled from the
 * snapshot's picks. Null when a pick is missing, so the cell is recorded as not prepared instead
 * of being opened as some other page.
 */
export function fillAddress(pagePath, query, picks) {
  if (!query) return pagePath
  let missing = false
  const filled = query.replace(/\{(\w+)\}/g, (_, key) => {
    const value = picks?.[key]
    if (value == null || value === '') { missing = true; return '' }
    return encodeURIComponent(String(value))
  })
  return missing ? null : pagePath + filled
}

/** The [slug] of a product state from the look seed's picks: → { slug } or { note } when it is not there. */
export function productPick(name, lookPicks) {
  const slug = lookPicks?.[name]
  if (typeof slug === 'string' && slug !== '') return { slug }
  return { note: `no "${name}" product in the look picks: run scripts/look/seed-look.mjs` }
}

/** One line of the manifest. Its keys are fixed: sheets.mjs and the reader rely on them. */
export function manifestLine({ route, state, preset, width, session, shot, pictureExists, expected, at }) {
  const verdict = cellVerdict({
    shell: shot?.shell ?? null, status: shot?.status ?? null, expected, picture: shot?.picture ?? null, pictureExists, findings: shot?.findings ?? [],
    sessionFailure: shot?.sessionFailure ?? null,
  })
  return {
    route, state, preset, width, session,
    status: verdict.status, httpStatus: shot?.status ?? null, shell: shot?.shell ?? null, picture: shot?.picture ?? null,
    findings: shot?.findings ?? [], reason: [verdict.reason, shot?.error].filter(Boolean).join('; '), at,
  }
}

const cellText = line => {
  const say = text => String(text).replace(/\|/g, '\\|').replace(/\s+/g, ' ')
  let what
  if (line.status === 'pass') what = 'pass'
  else if (line.status === 'findings') what = line.findings.map(f => `${f.rule}: ${f.where} ${f.detail}`).slice(0, 5).join('; ') + (line.findings.length > 5 ? `; and ${line.findings.length - 5} more` : '')
  else what = `${line.status}: ${line.reason}`
  return say(`${what} · ${line.session}${line.picture ? ` · ${line.picture}` : ''}`)
}

/**
 * The results table, from manifest lines: one row per route and state (in the order first
 * taken), one column per preset and width (presets in the order first taken, widths ascending).
 * A cell taken twice shows its last run; a cell never taken says so.
 */
export function resultsTable(lines, { title = 'Marketplace look: results' } = {}) {
  const presets = [...new Set(lines.map(l => l.preset))]
  const widths = [...new Set(lines.map(l => Number(l.width)))].sort((a, b) => a - b)
  const columns = presets.flatMap(p => widths.map(w => ({ preset: p, width: w })))
  const rows = new Map()
  for (const line of lines) {
    const key = `${line.route}\u0000${line.state}`
    if (!rows.has(key)) rows.set(key, { route: line.route, state: line.state, cells: new Map() })
    rows.get(key).cells.set(`${line.preset}\u0000${Number(line.width)}`, line)
  }
  const tally = { pass: 0, findings: 0, failed: 0, 'not-prepared': 0 }
  for (const row of rows.values()) for (const line of row.cells.values()) tally[line.status] = (tally[line.status] ?? 0) + 1
  const out = [
    `# ${title}`,
    '',
    'Generated by `scripts/look/sheets.mjs --table` from the sweep\'s manifest. Do not edit by hand.',
    '',
    `Cells: ${Object.entries(tally).map(([k, v]) => `${v} ${k}`).join(', ')}.`,
    '',
    `| Route | State | ${columns.map(c => `${c.preset} ${c.width}`).join(' | ')} |`,
    `| --- | --- | ${columns.map(() => '---').join(' | ')} |`,
  ]
  for (const row of rows.values()) {
    const cells = columns.map(c => {
      const line = row.cells.get(`${c.preset}\u0000${c.width}`)
      return line ? cellText(line) : 'not taken'
    })
    out.push(`| ${row.route.replace(/\|/g, '\\|')} | ${row.state} | ${cells.join(' | ')} |`)
  }
  return out.join('\n') + '\n'
}
