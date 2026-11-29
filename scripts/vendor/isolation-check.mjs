/**
 * Proves, over HTTP against a running dev server, that one vendor's login cannot reach another
 * vendor's data, that each role is held to its abilities, and that suspending a vendor or removing
 * a member takes effect on the very next request. The same for printing: labels, invoices, pick
 * lists, the printed marks and the "Not printed" list.
 *
 *   npm run dev                                   (in another terminal)
 *   node scripts/vendor/isolation-check.mjs [--base http://localhost:3000] [--keep]
 *
 * It seeds two throwaway vendors (ISO Alpha, ISO Beta) with *.invalid email addresses, which the
 * app never sends mail to, and removes them at the end (--keep leaves them for inspection).
 * It refuses to run against anything but a local database.
 *
 * It never reaches Daraz. ISO Alpha's shops have no Daraz connection and ISO Beta's holds a marker
 * that cannot be opened, so every label or invoice request here ends before a Daraz call; no
 * check sends "ask", and no label or invoice is ever requested for a shop the check did not seed.
 */
import { createHash, randomBytes } from 'node:crypto'
import { config } from 'dotenv'
import pg from 'pg'
import { SignJWT } from 'jose'
import { createId } from '@paralleldrive/cuid2'
import { useUtc } from '../daraz/utc.mjs'

config({ path: '.env.local', quiet: true })

const arg = name => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null)
const BASE = (arg('--base') ?? 'http://localhost:3000').replace(/\/+$/, '')
const KEEP = process.argv.includes('--keep')

const url = (process.env.DIRECT_URL ?? process.env.DATABASE_URL ?? '').replace(/\?.*$/, '')
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(url)) { console.error('refusing: this check only runs against a local database'); process.exit(2) }
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) { console.error('refusing: --base must be a local server'); process.exit(2) }

const db = new pg.Client({ connectionString: url })
await db.connect()
await useUtc(db)
const q = async (sql, params = []) => (await db.query(sql, params)).rows
const one = async (sql, params = []) => (await q(sql, params))[0] ?? null

// ── Results ─────────────────────────────────────────────────────────────────
const failures = []
let passed = 0
const bodies = [] // every response body, for the token-leak scan
function check(name, ok, detail = '') {
  if (ok) passed++
  else failures.push(`${name}${detail ? `: ${detail}` : ''}`)
}
const refused = r => r.status === 403 || r.status === 404

// ── Callers ─────────────────────────────────────────────────────────────────
const secret = new TextEncoder().encode(process.env.JWT_SECRET ?? 'development-only-secret-not-for-production')
const tokens = new Map()
async function tokenFor(profile) {
  if (!tokens.has(profile.id)) {
    tokens.set(profile.id, await new SignJWT({ sub: profile.id, email: profile.email, role: profile.role, name: profile.name ?? undefined })
      .setProtectedHeader({ alg: 'HS256' }).setExpirationTime('1h').setIssuedAt().sign(secret))
  }
  return tokens.get(profile.id)
}
async function send(profile, method, path, headers, body) {
  if (profile) headers.Authorization = `Bearer ${await tokenFor(profile)}`
  const res = await fetch(`${BASE}${path}`, { method, headers, body, redirect: 'manual' })
  const text = await res.text()
  bodies.push({ path: `${method} ${path}`, text })
  let json = null
  try { json = JSON.parse(text) } catch { /* not JSON */ }
  return { status: res.status, json, text, headers: res.headers }
}
async function call(profile, method, path, body, extraHeaders = {}) {
  const headers = { ...extraHeaders }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  return send(profile, method, path, headers, body === undefined ? undefined : JSON.stringify(body))
}
/** A POST as the panel's hidden form sends it. */
async function callForm(profile, path, fields, extraHeaders = {}) {
  const headers = { ...extraHeaders, 'Content-Type': 'application/x-www-form-urlencoded' }
  return send(profile, 'POST', path, headers, new URLSearchParams(fields).toString())
}

// ── Printing ────────────────────────────────────────────────────────────────
const PRINT = '/api/vendor/orders/print', MARKS = '/api/vendor/orders/print-marks', TICKED = '/api/vendor/orders/ticked'
const KINDS = ['label', 'invoice', 'pick-list']
const header = (r, name) => r.headers.get(name) ?? ''
/** An HTML page under the print headers, as every answer of the print route must be. */
const isPage = r => header(r, 'content-type').startsWith('text/html') && header(r, 'content-security-policy').startsWith('sandbox')
const print = (profile, kind, ids, more = {}) => call(profile, 'POST', PRINT, { kind, ids, ...more })
const mark = (profile, orderIds, kind, printed) => call(profile, 'POST', MARKS, { orderIds, kind, printed })
const marks = orderId => one('SELECT label_printed_at, invoice_printed_at, pick_list_printed_at FROM marketplace_orders WHERE id = $1', [orderId])
const itemMarks = async orderId => (await q('SELECT label_printed_at FROM marketplace_order_items WHERE order_id = $1 ORDER BY external_item_id', [orderId])).map(i => i.label_printed_at)
const unmarked = m => m !== null && m.label_printed_at === null && m.invoice_printed_at === null && m.pick_list_printed_at === null
async function clearMarks(shopId) {
  await db.query('UPDATE marketplace_orders SET label_printed_at = NULL, invoice_printed_at = NULL, pick_list_printed_at = NULL WHERE shop_id = $1', [shopId])
  await db.query('UPDATE marketplace_order_items SET label_printed_at = NULL WHERE order_id IN (SELECT id FROM marketplace_orders WHERE shop_id = $1)', [shopId])
}
/** The Daraz order numbers on the "Not printed" list (or any orders list), sorted. */
const numbers = r => (r.json?.orders ?? []).map(o => o.externalId).sort().join(' ')

// ── Seed ────────────────────────────────────────────────────────────────────
const TAG = 'isocheck'
const mail = name => `${TAG}-${name}@example.invalid`

async function cleanup() {
  const vendors = (await q(`SELECT id FROM vendors WHERE name LIKE 'ISO %' AND email LIKE '${TAG}-%'`)).map(v => v.id)
  const shops = (await q('SELECT id FROM shops WHERE vendor_id = ANY($1::text[])', [vendors])).map(s => s.id)
  await db.query('DELETE FROM marketplace_orders WHERE shop_id = ANY($1::text[])', [shops])
  await db.query('DELETE FROM sync_runs WHERE shop_id = ANY($1::text[])', [shops])
  await db.query('DELETE FROM vendors WHERE id = ANY($1::text[])', [vendors])
  await db.query(`DELETE FROM vendor_members WHERE profile_id IN (SELECT id FROM profiles WHERE email LIKE '${TAG}-%')`)
  await db.query(`DELETE FROM vendor_invites WHERE email LIKE '${TAG}-%'`)
  await db.query(`DELETE FROM profiles WHERE email LIKE '${TAG}-%'`)
}

async function profile(name, { verified = true } = {}) {
  return one(
    `INSERT INTO profiles (id, email, name, role, email_verified_at, created_at, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 'CUSTOMER', $3, now(), now()) RETURNING id, email, name, role`,
    [mail(name), `ISO ${name}`, verified ? new Date() : null])
}
async function vendor(name, status = 'ACTIVE') {
  return one(
    `INSERT INTO vendors (id, name, contact_name, phone, email, pan, status, submitted_at, created_at, updated_at)
     VALUES ($1, $2, 'ISO Contact', '9800000000', $3, '100000000', $4, now(), now(), now()) RETURNING id, name`,
    [createId(), `ISO ${name}`, mail(name.toLowerCase()), status])
}
async function shop(vendorId, name) {
  return one(`INSERT INTO shops (id, vendor_id, name, slug, status, created_at, updated_at) VALUES ($1, $2, $3, $4, 'ACTIVE', now(), now()) RETURNING id, name, slug`,
    [createId(), vendorId, `ISO ${name}`, `${TAG}-${name.toLowerCase()}-${randomBytes(3).toString('hex')}`])
}
async function member(vendorId, profileId, isOwner, grants = []) {
  const m = await one('INSERT INTO vendor_members (id, vendor_id, profile_id, is_owner, created_at) VALUES ($1, $2, $3, $4, now()) RETURNING id', [createId(), vendorId, profileId, isOwner])
  for (const g of grants) await db.query('INSERT INTO shop_roles (id, member_id, shop_id, role) VALUES ($1, $2, $3, $4)', [createId(), m.id, g.shopId, g.role])
  return m
}
async function order(s, externalId, { status = 'ready_to_ship', items } = {}) {
  const list = items ?? [{ status }]
  const o = await one(
    `INSERT INTO marketplace_orders (id, shop, shop_id, external_id, status, items_count, total, customer_name, phone, city, address, placed_at, changed_at, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, 500, 'ISO Customer', '9811111111', 'Kathmandu', 'ISO Street', now(), now(), now(), now()) RETURNING id`,
    [createId(), s.slug, s.id, externalId, items ? list.map(i => i.status).join(', ') : status, list.length])
  for (const [n, item] of list.entries()) {
    await db.query(
      `INSERT INTO marketplace_order_items (id, order_id, external_item_id, name, sku, variation, status, tracking_code) VALUES ($1, $2, $3, 'ISO item', 'ISO-SKU', 'Red', $4, $5)`,
      [createId(), o.id, `${externalId}-${n + 1}`, item.status, items ? `${externalId}-TRK${n + 1}` : `${externalId}-TRK`])
  }
  return o
}
async function invite(vendorId, email, grants, invitedBy) {
  const token = randomBytes(32).toString('hex')
  const row = await one(
    `INSERT INTO vendor_invites (id, vendor_id, email, grants, token_hash, expires_at, invited_by, created_at)
     VALUES ($1, $2, $3, $4::jsonb, $5, now() + interval '7 days', $6, now()) RETURNING id`,
    [createId(), vendorId, email, JSON.stringify(grants), createHash('sha256').update(token).digest('hex'), invitedBy])
  return { id: row.id, token }
}

let exitCode = 0
try {
  const up = await fetch(`${BASE}/api/vendor/me`).catch(() => null)
  if (!up) throw new Error(`no server at ${BASE}: start it with "npm run dev" first`)

  await cleanup()
  const admin = await one(`SELECT id, email, name, role FROM profiles WHERE role = 'ADMIN' ORDER BY created_at LIMIT 1`)
  if (!admin) throw new Error('the database has no ADMIN profile to act as')

  const aOwner = await profile('a-owner'), aPacker = await profile('a-packer')
  const bOwner = await profile('b-owner'), bManager = await profile('b-manager')
  const outsider = await profile('outsider')
  const A = await vendor('Alpha'), B = await vendor('Beta')
  const A1 = await shop(A.id, 'A1'), A2 = await shop(A.id, 'A2'), B1 = await shop(B.id, 'B1')
  const aOwnerSeat = await member(A.id, aOwner.id, true)
  const aPackerSeat = await member(A.id, aPacker.id, false, [{ shopId: A1.id, role: 'PACKER' }])
  await member(B.id, bOwner.id, true)
  const bManagerSeat = await member(B.id, bManager.id, false, [{ shopId: B1.id, role: 'MANAGER' }])
  const oA1 = await order(A1, 'ISO-A1-1'), oA2 = await order(A2, 'ISO-A2-1'), oB1 = await order(B1, 'ISO-B1-1')
  const bInvite = await invite(B.id, mail('b-invitee'), [{ shopId: B1.id, role: 'PACKER' }], bOwner.id)
  // A sealed-looking token on B's shop: if any response ever carries it, that is a leak.
  const SECRET_MARK = `v1.${TAG}leak.${randomBytes(6).toString('hex')}`
  await db.query(`INSERT INTO daraz_connections (id, shop_id, seller_id, account_name, tokens_enc, status, connected_at, updated_at) VALUES ($1, $2, $3, 'ISO Daraz', $4, 'CONNECTED', now(), now())`,
    [createId(), B1.id, `${TAG}-${randomBytes(4).toString('hex')}`, SECRET_MARK])
  for (const s of [A1, B1]) await db.query(`INSERT INTO sync_runs (id, job, status, trigger, changes, summary, started_at, finished_at, shop_id) VALUES ($1, 'orders', 'OK', 'schedule', 1, $2, now(), now(), $3)`, [createId(), `${s.name}: 1 new`, s.id])

  const snapshotB = async () => JSON.stringify({
    shop: await one('SELECT name, status, phone, pickup_address FROM shops WHERE id = $1', [B1.id]),
    members: await q('SELECT id, is_owner FROM vendor_members WHERE vendor_id = $1 ORDER BY id', [B.id]),
    roles: await q('SELECT r.shop_id, r.role FROM shop_roles r JOIN vendor_members m ON m.id = r.member_id WHERE m.vendor_id = $1 ORDER BY r.id', [B.id]),
    invites: await q('SELECT id, accepted_at FROM vendor_invites WHERE vendor_id = $1 ORDER BY id', [B.id]),
    orders: await q('SELECT id, status, label_printed_at, invoice_printed_at, pick_list_printed_at FROM marketplace_orders WHERE shop_id = $1', [B1.id]),
    items: await q('SELECT i.id, i.label_printed_at FROM marketplace_order_items i JOIN marketplace_orders o ON o.id = i.order_id WHERE o.shop_id = $1 ORDER BY i.id', [B1.id]),
  })
  const beforeB = await snapshotB()

  // ── 1. Signed out, and people with no vendor ──────────────────────────────
  check('signed-out caller gets 401', (await call(null, 'GET', '/api/vendor/shops')).status === 401)
  // A print opens in its own tab, so its refusal is a page a seller can read; the other two answer JSON.
  for (const [how, r] of [['JSON', await print(null, 'pick-list', [oB1.id])], ['form', await callForm(null, PRINT, { kind: 'pick-list', ids: oB1.id })]]) {
    check('signed-out print gets a readable page, not JSON', r.status === 401 && isPage(r) && r.json === null && r.text.includes('signed out'), `${how}: ${r.status} ${header(r, 'content-type')}`)
  }
  for (const [path, body] of [[MARKS, { orderIds: [oB1.id], kind: 'label', printed: true }], [TICKED, { orderIds: [oB1.id] }]]) {
    const r = await call(null, 'POST', path, body)
    check('signed-out caller gets 401', r.status === 401 && typeof r.json?.error === 'string', `POST ${path}: ${r.status}`)
  }
  for (const [method, path, body] of [
    ['GET', '/api/vendor/shops'], ['POST', '/api/vendor/shops', { name: 'Nope' }], ['GET', '/api/vendor/orders'], ['GET', `/api/vendor/orders/${oB1.id}`],
    ['GET', '/api/vendor/sync-log'], ['GET', '/api/vendor/team'], ['POST', '/api/vendor/team/invites', { email: mail('x'), grants: [{ shopId: null, role: 'PACKER' }] }],
    ['GET', '/api/vendor/account'], ['PATCH', '/api/vendor/account', { phone: '9800000001' }], ['GET', `/api/vendor/shops/${B1.id}`],
    ['PATCH', `/api/vendor/shops/${B1.id}`, { name: 'Hijack' }], ['DELETE', `/api/vendor/shops/${B1.id}`], ['DELETE', `/api/vendor/team/members/${bManagerSeat.id}`],
    ...KINDS.map(kind => ['POST', PRINT, { kind, ids: [oB1.id] }]),
    ['POST', MARKS, { orderIds: [oB1.id], kind: 'label', printed: true }], ['POST', TICKED, { orderIds: [oB1.id] }],
  ]) {
    const r = await call(outsider, method, path, body)
    // The print route's refusal is a page, as every answer of it is.
    check(`a customer with no vendor is refused ${method} ${path}`, r.status === 403 && (path !== PRINT || (isPage(r) && !r.text.includes('ISO-B1-1'))), `${body?.kind ?? ''} ${r.status}`)
  }
  const outsiderMe = await call(outsider, 'GET', '/api/vendor/me')
  check('a customer with no vendor sees no vendor in /me', outsiderMe.status === 200 && outsiderMe.json?.vendor === null)
  check('a customer cannot switch into a vendor', (await call(outsider, 'POST', '/api/vendor/switch', { vendorId: B.id })).status === 403)
  check('a customer cannot open the admin vendors API', refused(await call(aOwner, 'GET', '/api/admin/vendors')))
  check('a customer cannot change a vendor through the admin API', refused(await call(aOwner, 'PATCH', `/api/admin/vendors/${B.id}`, { action: 'suspend' })))

  // ── 2. Owner of A reaching for B ──────────────────────────────────────────
  const aShops = await call(aOwner, 'GET', '/api/vendor/shops')
  check('owner of A lists exactly A\'s shops', aShops.status === 200 && aShops.json.shops.length === 2 && aShops.json.shops.every(s => [A1.id, A2.id].includes(s.id)))
  const aOrders = await call(aOwner, 'GET', '/api/vendor/orders?state=')
  check('owner of A lists exactly A\'s orders', aOrders.status === 200 && aOrders.json.total === 2 && aOrders.json.orders.every(o => o.shopId !== B1.id))
  check('owner of A: B\'s shop is not found', refused(await call(aOwner, 'GET', `/api/vendor/shops/${B1.id}`)))
  check('owner of A cannot edit B\'s shop', refused(await call(aOwner, 'PATCH', `/api/vendor/shops/${B1.id}`, { name: 'Hijacked' })))
  check('owner of A cannot pause B\'s shop', refused(await call(aOwner, 'PATCH', `/api/vendor/shops/${B1.id}`, { status: 'PAUSED' })))
  check('owner of A cannot remove B\'s shop', refused(await call(aOwner, 'DELETE', `/api/vendor/shops/${B1.id}`)))
  check('owner of A: B\'s order is not found', refused(await call(aOwner, 'GET', `/api/vendor/orders/${oB1.id}`)))
  const viaFilter = await call(aOwner, 'GET', `/api/vendor/orders?state=&shopId=${B1.id}`)
  check('owner of A filtering by B\'s shop gets nothing', viaFilter.status === 200 && viaFilter.json.total === 0)
  const viaSearch = await call(aOwner, 'GET', '/api/vendor/orders?state=&q=ISO-B1')
  check('owner of A searching for B\'s order number gets nothing', viaSearch.status === 200 && viaSearch.json.total === 0)
  const logB = await call(aOwner, 'GET', `/api/vendor/sync-log?shopId=${B1.id}`)
  check('owner of A sees no runs of B\'s shop', logB.status === 200 && logB.json.runs.length === 0)
  const logAll = await call(aOwner, 'GET', '/api/vendor/sync-log')
  check('owner of A: the sync log holds only A\'s runs', logAll.status === 200 && logAll.json.runs.length === 1 && logAll.json.runs[0].shopId === A1.id)
  check('owner of A cannot change B\'s member', refused(await call(aOwner, 'PATCH', `/api/vendor/team/members/${bManagerSeat.id}`, { isOwner: true })))
  check('owner of A cannot remove B\'s member', refused(await call(aOwner, 'DELETE', `/api/vendor/team/members/${bManagerSeat.id}`)))
  check('owner of A cannot cancel B\'s invite', refused(await call(aOwner, 'DELETE', `/api/vendor/team/invites/${bInvite.id}`)))
  check('owner of A cannot invite someone onto B\'s shop', (await call(aOwner, 'POST', '/api/vendor/team/invites', { email: mail('a-new'), grants: [{ shopId: B1.id, role: 'MANAGER' }] })).status === 400)
  check('owner of A cannot give a member a role on B\'s shop', (await call(aOwner, 'PATCH', `/api/vendor/team/members/${aPackerSeat.id}`, { grants: [{ shopId: B1.id, role: 'MANAGER' }] })).status === 400)
  check('owner of A cannot switch into B', (await call(aOwner, 'POST', '/api/vendor/switch', { vendorId: B.id })).status === 403)
  const aTeam = await call(aOwner, 'GET', '/api/vendor/team')
  check('owner of A: the team list holds only A\'s people', aTeam.status === 200 && aTeam.json.members.length === 2 && !aTeam.text.includes(mail('b-')))

  // Printing. None of this reaches Daraz: A's shops are not connected, and B's tokens cannot be opened.
  for (const kind of KINDS) {
    const r = await print(aOwner, kind, [oB1.id])
    check('owner of A cannot print B\'s order', r.status === 404 && isPage(r) && !r.text.includes('ISO-B1-1'), `${kind}: ${r.status}`)
  }
  const mixedIds = [oA1.id, oA2.id, oB1.id]
  const onlyA = r => r.status === 200 && r.text.includes('ISO-A1-1') && r.text.includes('ISO-A2-1') && !r.text.includes('ISO-B1-1') && !r.text.includes(B1.name) && !r.text.includes('ISO Street')
  const pick = await print(aOwner, 'pick-list', mixedIds)
  check('owner of A printing a mixed pick list gets only A\'s orders', onlyA(pick), `${pick.status}`)
  const csp = header(pick, 'content-security-policy')
  // Our pick list carries two <meta> tags of its own, the character set and the viewport: those two and no other.
  const metas = pick.text.match(/<meta[^>]*>/gi) ?? []
  check('a pick list is served locked down',
    csp.startsWith('sandbox') && !csp.includes('allow-same-origin') && csp.includes('script-src \'nonce-') && header(pick, 'cache-control') === 'no-store'
    && pick.text.split(/<meta/i).length - 1 === 2 && metas.join('') === '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' && !/http-equiv/i.test(pick.text),
    `${csp.slice(0, 40)} | ${header(pick, 'cache-control')} | ${metas.join('')}`)
  check('printing marks only the caller\'s orders',
    (await marks(oA1.id)).pick_list_printed_at !== null && (await marks(oA2.id)).pick_list_printed_at !== null && unmarked(await marks(oB1.id)) && (await itemMarks(oB1.id)).every(m => m === null))
  const repeat = await print(aOwner, 'pick-list', [oA1.id])
  const reprinted = await print(aOwner, 'pick-list', [oA1.id], { reprint: '1' })
  check('an order already printed is left out unless "print again" is chosen',
    repeat.status === 409 && isPage(repeat) && repeat.text.includes('Already printed at') && reprinted.status === 200 && reprinted.text.includes('ISO-A1-1'), `${repeat.status} then ${reprinted.status}`)
  const byForm = await callForm(aOwner, PRINT, { kind: 'pick-list', ids: mixedIds.join(','), paper: '', reprint: '1', ask: '' })
  check('a pick list by form post works the same', onlyA(byForm) && isPage(byForm), `${byForm.status}`)

  const markB = await mark(aOwner, [oB1.id], 'label', true)
  const markMixed = await mark(aOwner, [oA2.id, oB1.id], 'label', true)
  const a2Items = await itemMarks(oA2.id)
  check('owner of A cannot mark B\'s order',
    markB.status === 404 && markMixed.status === 200 && markMixed.json?.updated === 1 && a2Items.length === 1 && a2Items.every(m => m !== null) && (await marks(oA2.id)).label_printed_at !== null
    && unmarked(await marks(oB1.id)) && (await itemMarks(oB1.id)).every(m => m === null), `${markB.status} then ${markMixed.status} ${markMixed.text.slice(0, 60)}`)
  for (const kind of ['invoice', 'pick-list']) {
    check('owner of A cannot mark B\'s order', (await mark(aOwner, [oB1.id], kind, true)).status === 404 && (await mark(aOwner, [oB1.id], kind, false)).status === 404, kind)
  }
  const ticked = await call(aOwner, 'POST', TICKED, { orderIds: [oA1.id, oB1.id] })
  check('owner of A asking about ticked orders sees only their own',
    ticked.status === 200 && ticked.json?.orders?.length === 1 && ticked.json.orders[0].id === oA1.id && ticked.json.shops.every(sh => sh.id === A1.id)
    && !ticked.text.includes('ISO-B1-1') && !ticked.text.includes(B1.name) && !ticked.text.includes(B1.id), `${ticked.status}`)
  for (const kind of KINDS) {
    const r = await call(aOwner, 'GET', `/api/vendor/orders?unprinted=${kind}&shopId=${B1.id}`)
    check('owner of A filtering "not printed" by B\'s shop gets nothing', r.status === 200 && r.json.total === 0 && r.json.orders.length === 0, `${kind}: ${r.status}`)
  }

  // Two more orders in A1, seeded only now so the counts above are untouched; removed again below.
  await clearMarks(A1.id)
  const oA1s = await order(A1, 'ISO-A1-SHIPPED', { status: 'shipped' })
  const oA1m = await order(A1, 'ISO-A1-MIXED', { items: [{ status: 'ready_to_ship' }, { status: 'canceled' }] })
  const todo = kind => call(aOwner, 'GET', `/api/vendor/orders?unprinted=${kind}&shopId=${A1.id}`)
  const TODO = 'ISO-A1-1 ISO-A1-MIXED'
  const todoLabel = await todo('label')
  check('"not printed" is a to-do list', todoLabel.status === 200 && todoLabel.json.total === 2 && numbers(todoLabel) === TODO, `label: ${numbers(todoLabel)}`)
  // Printing takes orders off this list, which can leave its reader on a page that is no longer there.
  const pastEnd = await call(aOwner, 'GET', `/api/vendor/orders?unprinted=label&shopId=${A1.id}&page=3`)
  check('a page past the end of "not printed" answers with the last page, not an empty one',
    pastEnd.status === 200 && pastEnd.json.total === 2 && pastEnd.json.page === 1 && pastEnd.json.totalPages === 1 && numbers(pastEnd) === TODO,
    `${pastEnd.status}, page ${pastEnd.json?.page} of ${pastEnd.json?.totalPages}: ${numbers(pastEnd)}`)
  // The mixed order's status contains "cancel", so Open alone would hide it: while "Not printed" is on, Open is ignored.
  const todoOpen = await call(aOwner, 'GET', `/api/vendor/orders?unprinted=label&shopId=${A1.id}&state=open`)
  const openOnly = await call(aOwner, 'GET', `/api/vendor/orders?shopId=${A1.id}&state=open`)
  check('"not printed" is a to-do list', todoOpen.status === 200 && numbers(todoOpen) === TODO && !numbers(openOnly).includes('ISO-A1-MIXED'), `label with state=open: ${numbers(todoOpen)} | open alone: ${numbers(openOnly)}`)
  for (const kind of ['pick-list', 'invoice']) {
    const r = await todo(kind)
    check('"not printed" is a to-do list', r.status === 200 && numbers(r) === TODO, `${kind}: ${numbers(r)}`)
  }
  const handOn = await mark(aOwner, [oA1.id], 'label', true)
  const afterOn = await todo('label')
  const handOff = await mark(aOwner, [oA1.id], 'label', false)
  const afterOff = await todo('label')
  check('marking a label by hand takes the order off the to-do list and unmarking brings it back',
    handOn.status === 200 && numbers(afterOn) === 'ISO-A1-MIXED' && handOff.status === 200 && numbers(afterOff) === TODO
    && (await itemMarks(oA1.id)).every(m => m === null) && (await marks(oA1.id)).label_printed_at === null, `${handOn.status} "${numbers(afterOn)}" then ${handOff.status} "${numbers(afterOff)}"`)

  for (const kind of ['label', 'invoice']) {
    const r = await print(aOwner, kind, [oA1.id])
    check(`a${kind === 'label' ? '' : 'n'} ${kind} for a shop that is not connected ends before Daraz`,
      r.status === 409 && isPage(r) && r.text.includes('not connected to Daraz') && unmarked(await marks(oA1.id)) && (await itemMarks(oA1.id)).every(m => m === null), `${r.status}`)
  }
  const shippedLabel = await print(aOwner, 'label', [oA1s.id])
  check('a label for an order that already shipped is not asked for', shippedLabel.status === 409 && shippedLabel.text.includes('already been shipped') && unmarked(await marks(oA1s.id)), `${shippedLabel.status}`)
  for (const kind of ['label', 'invoice']) {
    const r = await print(bOwner, kind, [oB1.id])
    check(`a shop whose tokens cannot be opened fails closed${kind === 'label' ? '' : ' (invoice)'}`,
      r.status === 503 && isPage(r) && r.text.includes('not set up on this server') && !r.text.includes(SECRET_MARK) && unmarked(await marks(oB1.id)) && (await itemMarks(oB1.id)).every(m => m === null), `${r.status}`)
  }
  const fromElsewhere = await call(aOwner, 'POST', PRINT, { kind: 'pick-list', ids: [oA1.id] }, { 'Sec-Fetch-Site': 'cross-site' })
  check('a print request from another site is refused',
    fromElsewhere.status === 403 && isPage(fromElsewhere) && fromElsewhere.text.includes('not started from the orders list') && (await marks(oA1.id)).pick_list_printed_at === null, `${fromElsewhere.status}`)
  await db.query('DELETE FROM marketplace_orders WHERE id = ANY($1::text[])', [[oA1s.id, oA1m.id]])
  await clearMarks(A1.id)
  // Also proves that no printed mark reached B's orders or items.
  check('nothing of B changed', (await snapshotB()) === beforeB)

  // ── 3. A packer held to "orders of my shop" ───────────────────────────────
  const pShops = await call(aPacker, 'GET', '/api/vendor/shops')
  check('packer sees only their shop', pShops.status === 200 && pShops.json.shops.length === 1 && pShops.json.shops[0].id === A1.id && pShops.json.canAdd === false)
  const pOrders = await call(aPacker, 'GET', '/api/vendor/orders?state=')
  check('packer sees only their shop\'s orders', pOrders.status === 200 && pOrders.json.total === 1 && pOrders.json.orders[0].shopId === A1.id)
  const pOther = await call(aPacker, 'GET', `/api/vendor/orders?state=&shopId=${A2.id}`)
  check('packer filtering by the other shop gets nothing', pOther.status === 200 && pOther.json.total === 0)
  check('packer: an order of the other shop is not found', refused(await call(aPacker, 'GET', `/api/vendor/orders/${oA2.id}`)))
  check('packer: the other shop is not found', refused(await call(aPacker, 'GET', `/api/vendor/shops/${A2.id}`)))
  check('packer cannot edit shop details', refused(await call(aPacker, 'PATCH', `/api/vendor/shops/${A1.id}`, { name: 'Packed' })))
  check('packer cannot pause a shop', refused(await call(aPacker, 'PATCH', `/api/vendor/shops/${A1.id}`, { status: 'PAUSED' })))
  check('packer cannot remove a shop', refused(await call(aPacker, 'DELETE', `/api/vendor/shops/${A1.id}`)))
  check('packer cannot add a shop', (await call(aPacker, 'POST', '/api/vendor/shops', { name: 'Side shop' })).status === 403)
  check('packer cannot read the sync log', (await call(aPacker, 'GET', '/api/vendor/sync-log')).status === 403)
  check('packer cannot read the team', (await call(aPacker, 'GET', '/api/vendor/team')).status === 403)
  check('packer cannot invite', (await call(aPacker, 'POST', '/api/vendor/team/invites', { email: mail('p-new'), grants: [{ shopId: A1.id, role: 'PACKER' }] })).status === 403)
  check('packer cannot promote themselves', (await call(aPacker, 'PATCH', `/api/vendor/team/members/${aPackerSeat.id}`, { isOwner: true })).status === 403)
  check('packer cannot read the account', (await call(aPacker, 'GET', '/api/vendor/account')).status === 403)
  check('packer cannot change the account', (await call(aPacker, 'PATCH', '/api/vendor/account', { phone: '9800000002' })).status === 403)
  const a2Marks = async () => JSON.stringify([await marks(oA2.id), await itemMarks(oA2.id)])
  const a2Before = await a2Marks()
  const packerPick = await print(aPacker, 'pick-list', [oA1.id])
  check('packer can print a pick list for their shop', packerPick.status === 200 && packerPick.text.includes('ISO-A1-1') && (await marks(oA1.id)).pick_list_printed_at !== null, `${packerPick.status}`)
  const packerMark = await mark(aPacker, [oA1.id], 'invoice', true)
  check('packer can mark their shop\'s order', packerMark.status === 200 && packerMark.json?.updated === 1 && (await marks(oA1.id)).invoice_printed_at !== null, `${packerMark.status}`)
  for (const kind of KINDS) {
    const r = await print(aPacker, kind, [oA2.id])
    check('packer cannot print an order of the other shop', r.status === 404 && isPage(r) && !r.text.includes('ISO-A2-1'), `${kind}: ${r.status}`)
  }
  const packerMixed = await print(aPacker, 'pick-list', [oA1.id, oA2.id], { reprint: '1' })
  check('packer printing a mixed pick list gets only their shop', packerMixed.status === 200 && packerMixed.text.includes('ISO-A1-1') && !packerMixed.text.includes('ISO-A2-1') && !packerMixed.text.includes(A2.name), `${packerMixed.status}`)
  for (const kind of KINDS) {
    const r = await mark(aPacker, [oA2.id], kind, true)
    check('packer cannot mark an order of the other shop', r.status === 404 && (await a2Marks()) === a2Before, `${kind}: ${r.status}`)
  }
  const packerBoth = await mark(aPacker, [oA1.id, oA2.id], 'label', true)
  check('packer cannot mark an order of the other shop', packerBoth.status === 200 && packerBoth.json?.updated === 1 && (await a2Marks()) === a2Before, `mixed: ${packerBoth.status} ${packerBoth.text.slice(0, 60)}`)
  const packerTicked = await call(aPacker, 'POST', TICKED, { orderIds: [oA2.id] })
  check('packer asking about a ticked order of the other shop gets nothing',
    packerTicked.status === 200 && packerTicked.json?.orders?.length === 0 && packerTicked.json.shops.length === 0 && !packerTicked.text.includes('ISO-A2-1') && !packerTicked.text.includes(A2.name), `${packerTicked.status}`)
  const packerTodo = await call(aPacker, 'GET', `/api/vendor/orders?unprinted=pick-list&shopId=${A2.id}`)
  check('packer filtering "not printed" by the other shop gets nothing', packerTodo.status === 200 && packerTodo.json.total === 0, `${packerTodo.status}`)
  const a1Now = await one('SELECT name, status FROM shops WHERE id = $1', [A1.id])
  check('the packer\'s attempts changed nothing', a1Now.name === 'ISO A1' && a1Now.status === 'ACTIVE' && (await q('SELECT 1 FROM shops WHERE vendor_id = $1', [A.id])).length === 2)

  // ── 4. A manager: shop details and the log, not the team ──────────────────
  check('manager can edit their shop\'s details', (await call(bManager, 'PATCH', `/api/vendor/shops/${B1.id}`, { phone: '9822222222' })).status === 200)
  await db.query('UPDATE shops SET phone = NULL WHERE id = $1', [B1.id])
  check('manager can read the sync log', (await call(bManager, 'GET', '/api/vendor/sync-log')).status === 200)
  check('manager cannot pause a shop', refused(await call(bManager, 'PATCH', `/api/vendor/shops/${B1.id}`, { status: 'PAUSED' })))
  check('manager cannot read the team', (await call(bManager, 'GET', '/api/vendor/team')).status === 403)
  check('manager cannot add a shop', (await call(bManager, 'POST', '/api/vendor/shops', { name: 'Side shop' })).status === 403)

  // ── 5. Owners and invites ─────────────────────────────────────────────────
  const demote = await call(aOwner, 'PATCH', `/api/vendor/team/members/${aOwnerSeat.id}`, { isOwner: false })
  check('the only owner cannot give up ownership', demote.status === 409 && demote.json?.error === 'A vendor needs at least one owner', `${demote.status} ${demote.text.slice(0, 80)}`)
  const leave = await call(aOwner, 'DELETE', `/api/vendor/team/members/${aOwnerSeat.id}`)
  check('the only owner cannot be removed', leave.status === 409 && leave.json?.error === 'A vendor needs at least one owner')
  check('ownership cannot be handed out through grants', (await call(aOwner, 'PATCH', `/api/vendor/team/members/${aPackerSeat.id}`, { grants: [{ shopId: A1.id, role: 'OWNER' }] })).status === 400)

  const wrongPerson = await call(outsider, 'POST', '/api/vendor/invites/accept', { token: bInvite.token })
  check('an invite cannot be accepted by a different email address', wrongPerson.status === 409 && wrongPerson.json?.error === 'This invite was sent to a different email address', `${wrongPerson.status} ${wrongPerson.text.slice(0, 80)}`)
  check('the failed accept created no membership', !(await one('SELECT 1 AS x FROM vendor_members WHERE vendor_id = $1 AND profile_id = $2', [B.id, outsider.id])))
  check('a made-up invite token is refused', (await call(outsider, 'POST', '/api/vendor/invites/accept', { token: 'f'.repeat(64) })).status === 404)

  // ── 6. The whole way in: apply, approve, add a shop, invite, accept ───────
  const applicant = await profile('applicant', { verified: false })
  const application = { name: 'ISO Gamma', contactName: 'ISO Applicant', phone: '9833333333', email: mail('gamma'), pan: '200000000' }
  check('an incomplete application is refused', (await call(applicant, 'POST', '/api/vendor/apply', { ...application, pan: '' })).status === 400)
  const applied = await call(applicant, 'POST', '/api/vendor/apply', application)
  check('an unverified applicant\'s application is saved but not submitted', applied.status === 201 && applied.json?.submitted === false, `${applied.status} ${applied.text.slice(0, 80)}`)
  check('a second application while one is open is refused', (await call(applicant, 'POST', '/api/vendor/apply', application)).status === 409)
  const pendingMe = await call(applicant, 'GET', '/api/vendor/me')
  check('the applicant sees a pending, unsubmitted vendor', pendingMe.json?.vendor?.status === 'PENDING' && pendingMe.json.vendor.submitted === false)
  check('a pending vendor cannot use the panel', (await call(applicant, 'GET', '/api/vendor/shops')).status === 403)
  const G = applied.json.vendorId
  const hidden = await call(admin, 'GET', '/api/admin/vendors?status=PENDING')
  check('an unsubmitted application is not shown to the admin as pending', hidden.status === 200 && !hidden.json.vendors.some(v => v.id === G))
  // Confirming the email is what submits it; done here in the database, as the link would.
  await db.query('UPDATE profiles SET email_verified_at = now() WHERE id = $1', [applicant.id])
  await db.query('UPDATE vendors SET submitted_at = now() WHERE id = $1', [G])
  const shown = await call(admin, 'GET', '/api/admin/vendors?status=PENDING')
  check('a submitted application is shown to the admin as pending', shown.json.vendors.some(v => v.id === G))
  check('an admin cannot suspend a vendor that is only pending', (await call(admin, 'PATCH', `/api/admin/vendors/${G}`, { action: 'suspend' })).status === 409)
  const approved = await call(admin, 'PATCH', `/api/admin/vendors/${G}`, { action: 'approve', note: 'Welcome' })
  check('the admin approves the application', approved.status === 200 && approved.json?.status === 'ACTIVE')
  const newShop = await call(applicant, 'POST', '/api/vendor/shops', { name: 'ISO Gamma Shop' })
  check('the approved owner adds a shop', newShop.status === 201 && /^iso-gamma-shop/.test(newShop.json?.slug ?? ''), `${newShop.status} ${newShop.text.slice(0, 80)}`)
  check('a shop with no name is refused', (await call(applicant, 'POST', '/api/vendor/shops', { name: ' ' })).status === 400)
  const G1 = newShop.json.id
  const invitee = await profile('g-packer')
  const sent = await call(applicant, 'POST', '/api/vendor/team/invites', { email: invitee.email, grants: [{ shopId: G1, role: 'PACKER' }] })
  check('the owner invites a packer', sent.status === 201)
  const listed = await call(applicant, 'GET', '/api/vendor/team')
  check('the invite is listed as waiting', listed.json?.invites?.some(i => i.email === invitee.email))
  // The emailed token is only stored hashed, so the accept step uses an invite seeded with a known one.
  await db.query('DELETE FROM vendor_invites WHERE vendor_id = $1', [G])
  const gInvite = await invite(G, invitee.email, [{ shopId: G1, role: 'PACKER' }], applicant.id)
  const joined = await call(invitee, 'POST', '/api/vendor/invites/accept', { token: gInvite.token })
  check('the invited address accepts the invite', joined.status === 200 && joined.json?.vendorId === G, `${joined.status} ${joined.text.slice(0, 80)}`)
  const again = await call(invitee, 'POST', '/api/vendor/invites/accept', { token: gInvite.token })
  check('an invite works once', again.status === 409 && again.json?.error === 'This invite has already been used')
  const packerMe = await call(invitee, 'GET', '/api/vendor/me')
  check('the new packer may see orders and nothing else', packerMe.json?.can?.orders === true && !packerMe.json.can.team && !packerMe.json.can.syncLog && !packerMe.json.can.account && !packerMe.json.can.shops)
  check('the new packer cannot open the team', (await call(invitee, 'GET', '/api/vendor/team')).status === 403)
  const removed = await call(applicant, 'DELETE', `/api/vendor/shops/${G1}`)
  check('a shop with no orders is deleted outright', removed.status === 200 && removed.json?.removed === 'deleted')

  // Inviting the same address again replaces the older invite and must never delete the new one.
  let survived = 0
  for (let n = 0; n < 8; n++) {
    const re = await call(applicant, 'POST', '/api/vendor/team/invites', { email: mail('g-repeat'), grants: [{ shopId: null, role: 'PACKER' }] })
    const rows = await q('SELECT id FROM vendor_invites WHERE vendor_id = $1 AND email = $2 AND accepted_at IS NULL', [G, mail('g-repeat')])
    if (re.status === 201 && rows.length === 1 && rows[0].id === re.json?.id) survived++
  }
  check('re-inviting an address always leaves exactly the newest invite', survived === 8, `${survived} of 8`)

  // ── 7. A shop with history is archived, never deleted ─────────────────────
  const archived = await call(bOwner, 'DELETE', `/api/vendor/shops/${B1.id}`)
  const b1After = await one('SELECT s.status, c.tokens_enc, c.status AS conn FROM shops s JOIN daraz_connections c ON c.shop_id = s.id WHERE s.id = $1', [B1.id])
  check('removing a shop that has orders archives it', archived.status === 200 && archived.json?.removed === 'archived' && b1After?.status === 'ARCHIVED')
  check('archiving deletes the Daraz tokens and disconnects', b1After?.tokens_enc === null && b1After?.conn === 'DISCONNECTED')
  check('the archived shop\'s orders are kept', (await q('SELECT 1 FROM marketplace_orders WHERE shop_id = $1', [B1.id])).length === 1)
  check('an archived shop leaves the owner\'s list', (await call(bOwner, 'GET', '/api/vendor/shops')).json?.shops?.length === 0)
  await db.query(`UPDATE shops SET status = 'ACTIVE' WHERE id = $1`, [B1.id])
  await db.query(`UPDATE daraz_connections SET status = 'CONNECTED', tokens_enc = $2 WHERE shop_id = $1`, [B1.id, SECRET_MARK])

  // ── 8. Taking access away works on the next request, with the same token ──
  check('before suspension the owner of A is let in', (await call(aOwner, 'GET', '/api/vendor/shops')).status === 200)
  const suspended = await call(admin, 'PATCH', `/api/admin/vendors/${A.id}`, { action: 'suspend' })
  check('the admin suspends A', suspended.status === 200 && suspended.json?.status === 'SUSPENDED')
  const locked = await call(aOwner, 'GET', '/api/vendor/shops')
  check('a suspended vendor\'s owner is refused at once', locked.status === 403 && locked.json?.status === 'SUSPENDED')
  check('a suspended vendor\'s packer is refused at once', (await call(aPacker, 'GET', '/api/vendor/orders')).status === 403)
  check('a suspended vendor\'s owner cannot add a shop', (await call(aOwner, 'POST', '/api/vendor/shops', { name: 'While suspended' })).status === 403)
  await clearMarks(A1.id)
  for (const kind of KINDS) {
    const r = await print(aPacker, kind, [oA1.id], { reprint: '1' })
    check('a suspended vendor\'s packer cannot print', r.status === 403 && isPage(r) && !r.text.includes('ISO-A1-1'), `${kind}: ${r.status}`)
  }
  check('a suspended vendor\'s packer cannot mark', (await mark(aPacker, [oA1.id], 'pick-list', true)).status === 403)
  check('a suspended vendor\'s packer cannot ask about ticked orders', (await call(aPacker, 'POST', TICKED, { orderIds: [oA1.id] })).status === 403)
  check('nothing was marked while A was suspended', unmarked(await marks(oA1.id)) && (await itemMarks(oA1.id)).every(m => m === null))
  const syncable = await q(
    `SELECT s.id FROM shops s JOIN vendors v ON v.id = s.vendor_id JOIN daraz_connections c ON c.shop_id = s.id
      WHERE c.status = 'CONNECTED' AND s.status = 'ACTIVE' AND v.status = 'ACTIVE' AND v.id = ANY($1::text[])`, [[A.id, B.id]])
  check('the orders job would sync B\'s connected shop and none of suspended A', syncable.length === 1 && syncable[0].id === B1.id)
  check('the admin reinstates A', (await call(admin, 'PATCH', `/api/admin/vendors/${A.id}`, { action: 'reinstate' })).json?.status === 'ACTIVE')
  check('after reinstating, the owner is let in again', (await call(aOwner, 'GET', '/api/vendor/shops')).status === 200)

  check('before removal the packer is let in', (await call(aPacker, 'GET', '/api/vendor/orders')).status === 200)
  check('the owner removes the packer', (await call(aOwner, 'DELETE', `/api/vendor/team/members/${aPackerSeat.id}`)).status === 200)
  check('a removed member is refused at once', (await call(aPacker, 'GET', '/api/vendor/orders')).status === 403)
  for (const kind of KINDS) {
    const r = await print(aPacker, kind, [oA1.id], { reprint: '1' })
    check('a removed member cannot print', r.status === 403 && isPage(r) && !r.text.includes('ISO-A1-1'), `${kind}: ${r.status}`)
  }
  check('a removed member cannot mark or ask about ticked orders',
    (await mark(aPacker, [oA1.id], 'pick-list', true)).status === 403 && (await call(aPacker, 'POST', TICKED, { orderIds: [oA1.id] })).status === 403 && unmarked(await marks(oA1.id)))

  // ── 9. The admin API shows vendors but never their tokens ─────────────────
  const adminView = await call(admin, 'GET', `/api/admin/vendors/${B.id}`)
  check('the admin can open any vendor', adminView.status === 200 && adminView.json?.shops?.length === 1)
  check('the admin cannot pause a shop through another vendor\'s page', (await call(admin, 'PATCH', `/api/admin/vendors/${A.id}`, { shopId: B1.id, shopStatus: 'PAUSED' })).status === 404)

  // ── 10. No response anywhere carried a token ──────────────────────────────
  const leaks = bodies.filter(b => /tokensEnc|tokens_enc|accessToken|refreshToken/.test(b.text) || b.text.includes(SECRET_MARK))
  check('no response contains Daraz tokens', leaks.length === 0, leaks.map(l => l.path).join(', '))
} catch (err) {
  failures.push(`the check itself failed: ${err.stack ?? err.message}`)
} finally {
  if (!KEEP) await cleanup().catch(err => failures.push(`cleanup failed: ${err.message}`))
  await db.end()
}

if (failures.length) {
  exitCode = 1
  console.error(`FAILED ${failures.length} of ${passed + failures.length} checks:`)
  for (const f of failures) console.error(`  - ${f}`)
} else {
  console.log(`all ${passed} checks passed`)
}
process.exit(exitCode)
