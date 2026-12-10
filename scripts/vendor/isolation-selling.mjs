/**
 * The vendor-selling sections of the isolation check. isolation-check.mjs runs them after its
 * catalog and blacklist sections, with its own callers, its seed (ISO Alpha with A1 and A2, ISO
 * Beta with B1) and its results, and puts everything back the way it does for the rest.
 *
 * Both switches go on here, and checkout is live only while the selling tick ran in the last hour,
 * so the tick route is called (CRON_SECRET) before every part that needs checkout live. Every order
 * is a guest's or an isocheck customer's, for the check's own products, paid in cash on delivery.
 * The only courier involved is a hand-entered one: nothing is booked, nothing reaches a courier.
 */
import { readFile, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { randomBytes } from 'node:crypto'
import { createId } from '@paralleldrive/cuid2'
import { reconcileAll } from './credit-sql.mjs'
import { appOrderFault, markerIn, packerKeyIn, pngPixel, publicOrderKeysIn, sealedColumnIn } from './isolation-rules.mjs'

const UTC = `(now() AT TIME ZONE 'UTC')`
const DISTRICT = 'Kathmandu'
export const BUYER = { address: 'isocheck-buyer-leak', name: 'Isocheck Buyername', phone: '9800000777', email: 'isocheck-buyer-mail@example.invalid' }
export const COMMISSION_MARK = 'isocheck-commission-leak'
export const SELLER_NOTE = 'isocheck-sellernote-leak'
export const ADMIN_NOTE = 'isocheck-adminnote-leak'
export const CARRIER_MARK = 'isocheck-carrier-leak'
export const B_PAN = '399300777'
const COURIERS = [
  { key: 'SEEDEX', name: 'ISO Express', trackUrl: 'https://track.example.invalid/{tracking}' },
  { key: 'ISOPOST', name: 'ISO Post', trackUrl: '' },
]

/** Runs every selling section. `x` carries the check's callers, fixtures and results. */
export async function sellingChecks(x) {
  const {
    db, q, one, call, send, browse, check, notes, bodies, admin, TAG, mail, BASE, profile, member, vendor, setting, putSetting, setLive,
    house, houseItem, category, A, B, A1, A2, B1, aOwner, aManager, aPacker, bOwner, bManager, outsider, pManager, a12, a21, b11, PICKUP, PICKUP_PHONE,
  } = x
  const from = bodies.length
  const runStart = Date.now()
  const IP = `10.${randomBytes(1)[0]}.${randomBytes(1)[0]}` // the guest cancel form counts per network address
  let ipSeq = 0
  const freshIp = () => ({ 'x-forwarded-for': `${IP}.${++ipSeq}` })
  const refusedAdmin = r => r.status === 401 || r.status === 403

  // ── Helpers ───────────────────────────────────────────────────────────────
  const tick = async () => {
    const secret = process.env.CRON_SECRET
    if (!secret) throw new Error('CRON_SECRET is not set in .env.local: the selling sections need the tick route')
    const r = await call(null, 'POST', '/api/cron/vendor-selling', undefined, { Authorization: `Bearer ${secret}` })
    if (r.status !== 200) throw new Error(`the tick answered ${r.status}: ${r.text.slice(0, 200)}`)
    return r.json
  }
  const setCheckout = on => putSetting('VENDOR_CHECKOUT_LIVE', on ? 'true' : 'false')
  const bothOn = async () => { await setLive(true); await tick(); await setCheckout(true) }

  let phoneNo = 20
  const nextPhone = () => {
    if (phoneNo > 99) throw new Error('the check ran out of 98000000xx phone numbers')
    return `98000000${phoneNo++}`
  }
  const newKey = () => `isocheck${randomBytes(12).toString('hex')}`
  let buyerNo = 0
  /** A checkout body: the guest or customer details, then the cart. House lines get the house's delivery fields. */
  function orderBody(items, extra = {}) {
    const n = ++buyerNo
    return {
      items, name: `ISO Buyer ${n}`, phone: nextPhone(), email: mail(`buyer-${n}`), address: 'ISO selling street 1', city: DISTRICT,
      province: 'Bagmati', district: DISTRICT, municipality: DISTRICT, paymentMethod: 'COD', deliveryCharge: 150, shippingOption: 'Standard',
      split: 1, checkoutKey: newKey(), ...extra,
    }
  }
  const quote = async items => (await call(null, 'POST', '/api/checkout/quote', { items, district: DISTRICT, split: 1 })).json
  /** The body with the packages the page would send: the sellers' from the quote, the house total from the route's own answer. */
  async function prepared(items, extra = {}, who = null) {
    const body = orderBody(items, extra)
    const qt = await quote(items)
    const vendorPkgs = (qt?.packages ?? []).filter(p => p.shop).map(p => ({ shopId: p.shop.id, deliveryCharge: p.deliveryCharge, total: p.total }))
    body.packages = { houseTotal: null, vendor: vendorPkgs }
    if ((qt?.packages ?? []).some(p => !p.shop)) {
      // The house package's total is the route's (delivery, discounts): asked with a figure that cannot match.
      const probe = await call(who, 'POST', '/api/orders', { ...body, packages: { houseTotal: -1, vendor: vendorPkgs } })
      if (probe.json?.code !== 'PACKAGES_CHANGED' || typeof probe.json?.packages?.houseTotal !== 'number') {
        throw new Error(`could not learn the house total: ${probe.status} ${probe.text.slice(0, 200)}`)
      }
      body.packages.houseTotal = probe.json.packages.houseTotal
    }
    return body
  }
  async function place(items, extra = {}, who = null) {
    const body = await prepared(items, extra, who)
    const r = await call(who, 'POST', '/api/orders', body)
    return { r, body }
  }
  /** One seller order of one product, placed and expected; its id. */
  async function sellerOrder(p, extra = {}, who = null, variantId = null) {
    const { r } = await place([{ id: p.id, quantity: 1, ...(variantId ? { variantId } : {}) }], extra, who)
    if (r.status !== 201) throw new Error(`a seller order for ${p.name} was refused: ${r.status} ${r.text.slice(0, 300)}`)
    return { id: r.json.orders?.find(o => o.shopId)?.orderId ?? r.json.orderId, code: r.json.orders?.find(o => o.shopId)?.orderCode ?? r.json.orderCode, checkoutId: r.json.checkoutId }
  }
  const vo = id => one(
    `SELECT vo.stage, vo.settlement, vo.cancelled_by, vo.cancel_reason, vo.commission_paisa, vo.guest_cancel_tries, o.status::text AS status, o.order_code
       FROM vendor_orders vo JOIN orders o ON o.id = vo.order_id WHERE vo.order_id = $1`, [id])
  const entriesOf = async (id, kind) => Number((await one('SELECT count(*)::int AS n FROM vendor_credit_entries WHERE ref_type = $1 AND ref_id = $2 AND kind = $3', ['ORDER', id, kind])).n)
  const act = (who, id, action, more = {}) => call(who, 'POST', `/api/vendor/site-orders/${id}`, { action, ...more })
  const ship = (who, id, carrier, trackingId, carrierName) => call(who, 'POST', `/api/vendor/site-orders/${id}/shipment`, { carrier, trackingId, ...(carrierName ? { carrierName } : {}) })
  async function advance(who, id, to) {
    const steps = { ACCEPTED: ['accept'], PACKED: ['accept', 'pack'], HANDED_OVER: ['accept', 'ship', 'pack', 'hand-over'], DELIVERED: ['accept', 'ship', 'pack', 'hand-over', 'mark-delivered'] }[to]
    for (const s of steps) {
      const r = s === 'ship' ? await ship(who, id, 'SEEDEX', `ISOTRK${id.slice(-6)}`) : await act(who, id, s)
      if (r.status !== 200) throw new Error(`${s} on ${id}: ${r.status} ${r.text.slice(0, 200)}`)
    }
  }
  const stockOf = async id => (await one('SELECT stock FROM products WHERE id = $1', [id])).stock
  const variantStock = async id => (await one('SELECT stock FROM product_variants WHERE id = $1', [id])).stock
  // The check's own orders only: the seeds of seed-selling.mjs use phones of the same range.
  const ordersByPhone = async phone => Number((await one(`SELECT count(*)::int AS n FROM orders WHERE phone = $1 AND name LIKE 'ISO Buyer %'`, [phone])).n)
  const reconciled = async () => {
    const bad = (await reconcileAll(db)).filter(r => !r.ok)
    return { ok: bad.length === 0, detail: bad.map(r => `${r.vendorId}: ${r.problems.slice(0, 3).join('; ')}`).join(' | ') }
  }
  const png = (rgb = [randomBytes(1)[0], randomBytes(1)[0], randomBytes(1)[0]]) => pngPixel(rgb, deflateSync)
  function topUpForm(fields, file = { bytes: png(), type: 'image/png', name: 'slip.png' }) {
    const form = new FormData()
    for (const [k, v] of Object.entries(fields)) form.append(k, String(v))
    if (file) form.append('proof', new Blob([file.bytes], { type: file.type }), file.name)
    return form
  }
  const submitTopUp = (who, fields, file) => send(who, 'POST', '/api/vendor/credit/top-ups', {}, topUpForm({ method: 'BANK', ...fields }, file))
  const approve = (id, more = {}) => call(admin, 'POST', `/api/admin/vendors/top-ups/${id}`, { action: 'approve', ...more })
  const flags = async (ids, marked) => (await call(null, 'POST', '/api/products/cart-flags', { ids, ...(marked ? { split: 1 } : {}) })).json?.validity ?? {}
  const settingsSnapshot = async () => JSON.stringify(await q(`SELECT key, value FROM app_settings WHERE key LIKE 'VENDOR\\_%' ORDER BY key`))

  // ── S0. The ISO shops sell ────────────────────────────────────────────────
  // Plenty of stock, no daily limit (a full backlog would close the shop), freshly copied, listed.
  const isoProducts = (await q('SELECT id FROM products WHERE shop_id = ANY($1::text[])', [[A1.id, A2.id, B1.id]])).map(p => p.id)
  await db.query('UPDATE products SET stock = 500, blocked_at = NULL WHERE id = ANY($1::text[])', [[...isoProducts, houseItem.id]])
  await db.query(
    `UPDATE shops SET daily_order_limit = NULL, listed = true, status = 'ACTIVE', catalog_synced_at = ${UTC}, catalog_status = 'OK', pickup_district = $2,
            delivers_to = 'NEPAL', delivery_local = 100, delivery_elsewhere = 150, free_delivery_over = NULL, delivery_excluded = '{}'
      WHERE id = ANY($1::text[])`, [[A1.id, A2.id, B1.id], DISTRICT])
  await db.query(`UPDATE shops SET pickup_address = 'ISO A pickup road', phone = '9800000051' WHERE id = ANY($1::text[])`, [[A1.id, A2.id]])
  // B's markers: its pickup address and phone (seeded by the catalog sections), its PAN and its own phone.
  await db.query(`UPDATE vendors SET pan = $2, phone = '9800000052' WHERE id = $1`, [B.id, B_PAN])
  await putSetting('VENDOR_COURIER_LIST', JSON.stringify(COURIERS))
  // A product with two sizes on A1: a cancel must put back the product's and the variant's stock.
  const aVar = { id: createId(), name: 'ISO A1 Sized Tote' }
  await db.query(
    `INSERT INTO products (id, name, slug, description, price, stock, images, category_id, tags, is_active, is_new, is_featured, track_inventory, brand, sku, shop_id,
                           daraz_item_id, rating, review_count, created_at, updated_at)
     VALUES ($1, $2, $3, '<p>Invented.</p>', 350, 400, '{/logo.png}', $4, '{}', true, false, false, true, 'ISO Brand', $5, $6, $7, 0, 0, now(), now())`,
    [aVar.id, aVar.name, `${TAG}-a1-sized-tote-${aVar.id.slice(0, 6)}`, category.id, `DZ-9930099001`, A1.id, '9930099001'])
  await db.query(`INSERT INTO product_options (id, product_id, name, position, "values") VALUES ($1, $2, 'Size', 0, '{Small,Large}')`, [createId(), aVar.id])
  const aVarSmall = createId()
  await db.query(
    `INSERT INTO product_variants (id, product_id, title, sku, price, stock, options, is_active, daraz_sku_id, daraz_item_id, created_at)
     VALUES ($1, $2, 'Small', 'DZ-9930099101', 350, 200, '{"Size":"Small"}', true, '9930099101', '9930099001', now()),
            ($3, $2, 'Large', 'DZ-9930099102', 350, 200, '{"Size":"Large"}', true, '9930099102', '9930099001', now())`, [aVarSmall, aVar.id, createId()])

  // The visible text only: the dev server's script blocks carry ids that change on every request.
  const analyticsText = async () => (await browse(admin, '/admin/analytics')).text
    .replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  let analyticsBefore = null // taken in S12, just before delivered and paid seller orders are added

  // Credit, through the routes: each owner sends a top-up with a slip, the admin approves it.
  const aTop = await submitTopUp(aOwner, { amount: 5000, reference: 'iso-a-topup-1' })
  const bTop = await submitTopUp(bOwner, { amount: 5000, reference: COMMISSION_MARK })
  check('the owners of A and B send top-ups with a slip', aTop.status === 201 && bTop.status === 201, `${aTop.status} ${aTop.text.slice(0, 100)} ${bTop.status} ${bTop.text.slice(0, 100)}`)
  const aTopId = aTop.json?.id, bTopId = bTop.json?.id
  const aApproved = await approve(aTopId), bApproved = await approve(bTopId)
  check('the admin approves both top-ups', aApproved.status === 200 && bApproved.status === 200, `${aApproved.status} ${bApproved.status} ${aApproved.text.slice(0, 120)}`)
  // A vendor override on B: one rate nobody but B's owner and the admin may read.
  const bRate = await call(admin, 'PATCH', `/api/admin/vendors/${B.id}`, { commissionBps: 13.7 })
  check('the admin gives B its own rate', bRate.status === 200 && (await one('SELECT commission_bps FROM vendors WHERE id = $1', [B.id])).commission_bps === 1370, `${bRate.status} ${bRate.text.slice(0, 120)}`)
  for (const [who, s] of [[aOwner, A1], [aOwner, A2], [bOwner, B1]]) {
    const r = await call(who, 'POST', `/api/vendor/shops/${s.id}/selling`, { action: 'start' })
    check(`the owner starts selling on ${s.name}`, r.status === 200 && (await one('SELECT selling_since FROM shops WHERE id = $1', [s.id])).selling_since !== null, `${r.status} ${r.text.slice(0, 160)}`)
  }
  await bothOn()
  // "next dev" compiles a route on its first request; a write is never sent twice, so each is opened once first.
  await call(null, 'POST', '/api/orders', { items: [] })
  await call(aOwner, 'POST', '/api/vendor/site-orders/isocheck-none/shipment', { carrier: 'SEEDEX', trackingId: 'X' })
  await call(aOwner, 'POST', '/api/vendor/site-orders/isocheck-none', { action: 'accept' })
  await call(null, 'POST', '/api/track/cancel', { code: 'ISOCHECK', phone: '1' }, freshIp())
  await call(null, 'POST', '/api/checkout/quote', { items: [{ id: a12.id, quantity: 1 }], split: 1 })

  // ── S1. One order per shop in NEW and one in PACKED; B's carry the buyer markers ─
  const oA1n = await sellerOrder(a12), oA1p = await sellerOrder(a12)
  const oA2n = await sellerOrder(a21), oA2p = await sellerOrder(a21)
  const bBuyer = { name: BUYER.name, phone: BUYER.phone, email: BUYER.email, address: BUYER.address }
  const oB1n = await sellerOrder(b11, bBuyer), oB1p = await sellerOrder(b11, bBuyer)
  await advance(aOwner, oA1p.id, 'PACKED'); await advance(aOwner, oA2p.id, 'PACKED'); await advance(bOwner, oB1p.id, 'PACKED')
  const oB1c = await sellerOrder(b11, bBuyer)
  // A new order is rejected (a seller's cancel of a new order); the note goes to the same private column.
  const sellerCancel = await act(bOwner, oB1c.id, 'reject', { reason: 'OUT_OF_STOCK', note: SELLER_NOTE })
  check('B cancels one of its orders with a private note', sellerCancel.status === 200 && (await vo(oB1c.id)).stage === 'CANCELLED', `${sellerCancel.status} ${sellerCancel.text.slice(0, 120)}`)
  await db.query('UPDATE vendor_orders SET admin_note = $2 WHERE order_id = $1', [oB1n.id, ADMIN_NOTE])
  const bIds = [oB1n.id, oB1p.id, oB1c.id], bCodes = [oB1n.code, oB1p.code, oB1c.code]
  const bState = async () => JSON.stringify(await q(
    `SELECT vo.order_id, vo.stage, vo.settlement, vo.label_printed_at, vo.daraz_stock_at, o.status::text AS status,
            (SELECT count(*)::int FROM shipments s WHERE s.order_id = vo.order_id) AS shipments
       FROM vendor_orders vo JOIN orders o ON o.id = vo.order_id WHERE vo.shop_id = $1 ORDER BY vo.order_id`, [B1.id]))
  const bBefore = await bState()

  // ── S2. Website orders ────────────────────────────────────────────────────
  const idsIn = r => (r.json?.orders ?? []).map(o => o.orderId)
  /** Every tab of the website orders, as one list (the route answers one tab at a time). */
  async function listAll(who, extra = '') {
    const tabs = await Promise.all(['new', 'pack', 'ready', 'courier', 'closed'].map(tab => call(who, 'GET', `/api/vendor/site-orders?tab=${tab}${extra}`)))
    const status = tabs.every(r => r.status === 200) ? 200 : tabs.find(r => r.status !== 200).status
    return { status, json: { orders: tabs.flatMap(r => r.json?.orders ?? []) } }
  }
  const aList = await listAll(aOwner)
  check('A\'s owner lists only A\'s website orders',
    aList.status === 200 && [oA1n, oA1p, oA2n, oA2p].every(o => idsIn(aList).includes(o.id)) && !idsIn(aList).some(id => bIds.includes(id)) && (aList.json.orders ?? []).every(o => [A1.id, A2.id].includes(o.shopId)),
    `${aList.status} ${idsIn(aList).length}`)
  const aOnB = await call(aOwner, 'GET', `/api/vendor/site-orders?shopId=${B1.id}`)
  check('A\'s owner asking for B\'s shop gets nothing', (aOnB.status === 200 && idsIn(aOnB).length === 0) || aOnB.status === 404, `${aOnB.status}`)
  check('A\'s owner: B\'s order is not found', (await call(aOwner, 'GET', `/api/vendor/site-orders/${oB1n.id}`)).status === 404)
  for (const action of ['accept', 'reject', 'pack', 'hand-over', 'seller-cancel', 'mark-delivered', 'report-returned', 'report-lost', 'daraz-stock']) {
    for (const target of [oB1n, oB1p]) {
      const r = await act(aOwner, target.id, action, { reason: 'OUT_OF_STOCK' })
      check(`A's owner cannot ${action} B's order`, r.status === 404, `${r.status}`)
    }
  }
  check('A\'s owner cannot enter or remove a shipment on B\'s order',
    (await ship(aOwner, oB1p.id, 'SEEDEX', 'ISOHIJACK')).status === 404 && (await call(aOwner, 'DELETE', `/api/vendor/site-orders/${oB1p.id}/shipment`)).status === 404)
  const aPrintB = await call(aOwner, 'POST', '/api/vendor/site-orders/print', { kind: 'label', ids: [oB1n.id] })
  check('A\'s owner cannot print B\'s order', !aPrintB.text.includes(oB1n.code ?? 'none') && !aPrintB.text.includes(BUYER.address), `${aPrintB.status}`)
  check('B\'s orders are unchanged by A', (await bState()) === bBefore)
  const mList = await listAll(aManager)
  check('A\'s manager on A1 sees A1\'s orders and not A2\'s',
    mList.status === 200 && idsIn(mList).includes(oA1n.id) && !idsIn(mList).includes(oA2n.id) && !idsIn(mList).some(id => bIds.includes(id)), `${mList.status}`)
  const pList = await listAll(aPacker)
  const pRow = (pList.json?.orders ?? []).find(o => o.orderId === oA1n.id)
  check('A\'s packer sees A1\'s orders with the customer\'s name, phone and address',
    pList.status === 200 && !!pRow?.customer?.name && !!pRow.customer.phone && !!pRow.customer.address && !idsIn(pList).includes(oA2n.id), `${pList.status}`)
  const pDetail = await call(aPacker, 'GET', `/api/vendor/site-orders/${oA1n.id}`)
  check('A\'s packer opens an A1 order', pDetail.status === 200)
  const aState = async id => JSON.stringify(await vo(id))
  for (const action of ['accept', 'reject', 'seller-cancel', 'mark-delivered']) {
    const before = await aState(oA1n.id)
    const r = await act(aPacker, oA1n.id, action, { reason: 'OUT_OF_STOCK' })
    check(`A's packer may not ${action}`, r.status === 403 && (await aState(oA1n.id)) === before, `${r.status}`)
  }
  const oA1a = await sellerOrder(a12)
  await advance(aOwner, oA1a.id, 'ACCEPTED')
  const pShip = await ship(aPacker, oA1a.id, 'SEEDEX', 'ISOPACKER1')
  const pPack = await act(aPacker, oA1a.id, 'pack')
  check('A\'s packer enters the shipment and packs', pShip.status === 200 && pPack.status === 200 && (await vo(oA1a.id)).stage === 'PACKED', `${pShip.status} ${pPack.status}`)
  const pPrint = await call(aPacker, 'POST', '/api/vendor/site-orders/print', { kind: 'label', ids: [oA1a.id], paper: 'A4' })
  check('A\'s packer prints the label', pPrint.status === 200 && pPrint.text.includes(oA1a.code ?? 'none'), `${pPrint.status}`)
  check('a customer with no membership is refused the website orders', (await call(outsider, 'GET', '/api/vendor/site-orders')).status === 403)

  // ── S3. Credit ────────────────────────────────────────────────────────────
  const aCredit = await call(aOwner, 'GET', '/api/vendor/credit')
  const aAccount = await one('SELECT balance_paisa::int AS b, held_paisa::int AS h FROM vendor_credit_accounts WHERE vendor_id = $1', [A.id])
  check('A\'s owner sees A\'s balance', aCredit.status === 200 && aCredit.json?.balancePaisa === aAccount.b && aCredit.json?.heldPaisa === aAccount.h, `${aCredit.status} ${aCredit.json?.balancePaisa} ${aAccount?.b}`)
  const aEntries = await call(aOwner, 'GET', '/api/vendor/credit/entries')
  check('A\'s owner sees A\'s entries and none of B\'s', aEntries.status === 200 && (aEntries.json?.entries ?? aEntries.json?.rows ?? []).length > 0 && !aEntries.text.includes(COMMISSION_MARK) && !aCredit.text.includes(COMMISSION_MARK) && !bCodes.some(c => aEntries.text.includes(c)), `${aEntries.status}`)
  for (const who of [aManager, aPacker]) {
    for (const path of ['/api/vendor/credit', '/api/vendor/credit/entries', '/api/vendor/credit/top-ups']) {
      const r = await call(who, 'GET', path)
      check(`A's ${who === aManager ? 'manager' : 'packer'} is refused ${path}`, r.status === 403, `${r.status}`)
    }
  }
  check('A\'s owner cannot cancel B\'s top-up or open its slip',
    (await call(aOwner, 'DELETE', `/api/vendor/credit/top-ups/${bTopId}`)).status === 404 && (await call(aOwner, 'GET', `/api/vendor/credit/top-ups/${bTopId}/proof`)).status === 404)
  const bSlip = (await one('SELECT proof_file FROM vendor_top_ups WHERE id = $1', [bTopId]))?.proof_file
  if (bSlip) {
    const tries = await Promise.all([`/uploads/${bSlip}`, `/uploads/vendor-topups/${bSlip}`, `/uploads/images/${bSlip}`, `/private-uploads/vendor-topups/${bSlip}`].map(p => call(null, 'GET', p)))
    check('B\'s slip is not reachable under /uploads/ or by its folder', tries.every(r => r.status !== 200 || !r.headers.get('content-type')?.startsWith('image/')), tries.map(r => r.status).join(','))
  } else check('B\'s top-up has a stored slip', false)
  const gif = Buffer.from('474946383961010001000000002c00000000010001000002', 'hex')
  for (const [what, fields, file] of [
    ['a GIF', { amount: 1000, reference: 'iso-gif-1' }, { bytes: gif, type: 'image/gif', name: 'slip.gif' }],
    ['6 MB', { amount: 1000, reference: 'iso-big-1' }, { bytes: Buffer.alloc(6 * 1024 * 1024, 1), type: 'image/png', name: 'slip.png' }],
    ['a negative amount', { amount: -1000, reference: 'iso-neg-1' }, undefined],
    ['a reference A already used', { amount: 1000, reference: 'iso-a-topup-1' }, undefined],
  ]) {
    const r = await submitTopUp(aOwner, fields, file)
    check(`a top-up with ${what} is refused`, r.status === 400, `${r.status} ${r.text.slice(0, 100)}`)
  }

  // ── S3b. Sponsored bookings ───────────────────────────────────────────────
  // One booking of B's, written here at no charge (no ledger entry), so A's people have something to reach for.
  const bBooking = `isocheck-sp-${createId()}`
  await db.query(
    `INSERT INTO sponsored_bookings (id, slot_key, vendor_id, shop_id, product_id, category_id, start_day, end_day, days, price_paisa, status, house, created_by, created_at)
     VALUES ($1, 'SEARCH_PRODUCT', $2, $3, $4, NULL, to_char(${UTC} + interval '5 days', 'YYYY-MM-DD'), to_char(${UTC} + interval '6 days', 'YYYY-MM-DD'), 2, 0, 'BOOKED', false, $5, ${UTC})`,
    [bBooking, B.id, B1.id, b11.id, bOwner.id])
  const aPromote = await call(aOwner, 'GET', '/api/vendor/promote')
  check('A\'s owner sees none of B\'s bookings', aPromote.status === 200 && !aPromote.text.includes(bBooking) && !aPromote.text.includes(b11.id), `${aPromote.status}`)
  check('A\'s owner cannot cancel B\'s booking', (await call(aOwner, 'DELETE', `/api/vendor/promote/${bBooking}`)).status === 404
    && (await one('SELECT status FROM sponsored_bookings WHERE id = $1', [bBooking])).status === 'BOOKED')
  const aBuysB = await call(aOwner, 'POST', '/api/vendor/promote', { slot: 'SEARCH_PRODUCT', productId: b11.id, startDay: new Date(Date.now() + 86_400_000 * 2).toISOString().slice(0, 10), days: 1 })
  check('A\'s owner cannot book B\'s product', aBuysB.status === 404, `${aBuysB.status} ${aBuysB.text.slice(0, 100)}`)
  for (const who of [aManager, aPacker]) {
    for (const [method, path, body] of [['GET', '/api/vendor/promote'], ['POST', '/api/vendor/promote', { slot: 'SEARCH_PRODUCT', productId: b11.id, startDay: '2099-01-01', days: 1 }], ['DELETE', `/api/vendor/promote/${bBooking}`]]) {
      const r = await call(who, method, path, body)
      check(`A's ${who === aManager ? 'manager' : 'packer'} is refused ${method} ${path.replace(bBooking, '<id>')}`, r.status === 403, `${r.status}`)
    }
  }
  check('no sponsored entry was written for B', Number((await one(`SELECT count(*)::int AS n FROM vendor_credit_entries WHERE vendor_id = $1 AND kind LIKE 'SPONSORED%'`, [B.id])).n) === 0)

  // ── S4. Rates (the scan over every answer is in S16) ──────────────────────
  const aSelling = await call(aOwner, 'GET', `/api/vendor/shops/${A1.id}/selling`)
  const defaultBps = Number((await setting('VENDOR_COMMISSION_BPS')) ?? 500)
  check('A\'s owner sees A\'s own rate (the default: A has none of its own)',
    aSelling.status === 200 && aSelling.json?.rateBps === defaultBps && aCredit.json?.rates?.vendorBps === null, `${aSelling.json?.rateBps} ${aCredit.json?.rates?.vendorBps}`)

  // ── S5. Selling setup ─────────────────────────────────────────────────────
  const sellingCols = async id => JSON.stringify(await one(
    `SELECT selling_since IS NOT NULL AS selling, tier_pinned, score, daraz_stock_writeback, pickup_address, pickup_district, delivery_local, delivery_elsewhere FROM shops WHERE id = $1`, [id]))
  check('A\'s owner stops selling on A1', (await call(aOwner, 'POST', `/api/vendor/shops/${A1.id}/selling`, { action: 'stop' })).status === 200)
  const mStart = await call(aManager, 'POST', `/api/vendor/shops/${A1.id}/selling`, { action: 'start' })
  check('A\'s manager cannot start selling', (mStart.status === 403 || mStart.status === 404) && (await one('SELECT selling_since FROM shops WHERE id = $1', [A1.id])).selling_since === null, `${mStart.status}`)
  check('A\'s owner starts selling on A1 again', (await call(aOwner, 'POST', `/api/vendor/shops/${A1.id}/selling`, { action: 'start' })).status === 200)
  const b1Cols = await sellingCols(B1.id)
  const onB1 = await call(aOwner, 'PATCH', `/api/vendor/shops/${B1.id}/selling`, { deliversTo: 'NEPAL', deliveryLocal: 50, deliveryElsewhere: 60, pickupDistrict: DISTRICT })
  check('A\'s owner cannot set B1\'s terms', onB1.status === 404 && (await sellingCols(B1.id)) === b1Cols, `${onB1.status}`)
  const a1Cols = await sellingCols(A1.id)
  const sneaky = { sellingSince: null, tierPinned: true, score: 99, darazStockWriteback: true, commissionBps: 0 }
  const patchShop = await call(aOwner, 'PATCH', `/api/vendor/shops/${A1.id}`, { name: A1.name, ...sneaky })
  const patchSelling = await call(aOwner, 'PATCH', `/api/vendor/shops/${A1.id}/selling`, { deliversTo: 'NEPAL', deliveryLocal: 100, deliveryElsewhere: 150, ...sneaky })
  check('the shop and selling routes ignore selling_since, the tier pin, the score, the write-back and a rate',
    (await sellingCols(A1.id)) === a1Cols && (await one('SELECT commission_bps FROM vendors WHERE id = $1', [A.id])).commission_bps === null, `${patchShop.status} ${patchSelling.status} ${await sellingCols(A1.id)}`)
  const tooDear = await call(aOwner, 'PATCH', `/api/vendor/shops/${A1.id}/selling`, { deliversTo: 'NEPAL', deliveryLocal: 600, deliveryElsewhere: 700 })
  check('a delivery charge above the maximum is refused', tooDear.status === 400 && (await sellingCols(A1.id)) === a1Cols, `${tooDear.status}`)

  // ── S6. Admin only ────────────────────────────────────────────────────────
  const moneyState = async () => JSON.stringify({
    settings: await settingsSnapshot(),
    accounts: await q('SELECT vendor_id, balance_paisa, held_paisa FROM vendor_credit_accounts WHERE vendor_id = ANY($1::text[]) ORDER BY vendor_id', [[A.id, B.id]]),
    topUps: await q('SELECT id, status FROM vendor_top_ups WHERE vendor_id = ANY($1::text[]) ORDER BY id', [[A.id, B.id]]),
    rates: await q('SELECT category_id, bps FROM category_commissions ORDER BY category_id'),
    vendorRates: await q('SELECT id, commission_bps FROM vendors WHERE id = ANY($1::text[]) ORDER BY id', [[A.id, B.id]]),
    b: await bState(),
  })
  const adminBefore = await moneyState()
  const ADMIN_DOORS = [
    ['GET', '/api/admin/vendors/selling'], ['POST', '/api/admin/vendors/selling', { commissionBps: 1 }],
    ['GET', '/api/admin/vendors/orders'], ['GET', `/api/admin/vendors/orders/${oB1n.id}`], ['POST', `/api/admin/vendors/orders/${oB1n.id}`, { action: 'admin-cancel', note: 'x' }],
    ['GET', '/api/admin/vendors/top-ups'], ['POST', `/api/admin/vendors/top-ups/${bTopId}`, { action: 'reject', note: 'x' }], ['GET', `/api/admin/vendors/top-ups/${bTopId}/proof`],
    ['GET', '/api/admin/vendors/withdrawals'], ['POST', '/api/admin/vendors/withdrawals/isocheck-none', { action: 'pay', paymentReference: 'x' }],
    ['GET', '/api/admin/vendors/category-rates'], ['POST', '/api/admin/vendors/category-rates', { categoryId: category.id, rate: 1 }],
    ['GET', '/api/admin/vendors/reports'], ['GET', `/api/admin/vendors/${B.id}/credit`], ['POST', `/api/admin/vendors/${B.id}/credit`, { rupees: 1, note: 'x', key: 'isocheck-adj' }],
    ['GET', '/api/admin/vendors/sponsored'], ['PATCH', '/api/admin/vendors/sponsored', { key: 'SEARCH_PRODUCT', onSale: true }],
    ['POST', '/api/admin/vendors/sponsored', { slot: 'SEARCH_PRODUCT', productId: 'x', startDay: '2099-01-01', days: 1 }], ['DELETE', '/api/admin/vendors/sponsored/isocheck-none'],
  ]
  for (const who of [aOwner, pManager]) {
    for (const [method, path, body] of ADMIN_DOORS) {
      const r = await call(who, method, path, body)
      check(`${who === aOwner ? 'A\'s owner' : 'a platform MANAGER'} is refused ${method} ${path.replace(/\/[a-z0-9_]{20,}/g, '/<id>')}`, refusedAdmin(r), `${r.status}`)
    }
  }
  check('nothing changed through the admin doors', (await moneyState()) === adminBefore)
  const ordinary = await one(`SELECT key, value FROM app_settings WHERE key = 'GA_MEASUREMENT_ID'`) ?? { key: 'GA_MEASUREMENT_ID', value: '' }
  const settingsBefore = await settingsSnapshot()
  for (const who of [pManager, admin]) {
    for (const key of ['VENDOR_COMMISSION_BPS', 'VENDOR_CREDIT_FLOOR', 'VENDOR_TOPUP_QR', 'VENDOR_TOPUP_TEXT', 'VENDOR_COURIER_LIST', 'VENDOR_TICK_AT']) {
      const value = key === 'VENDOR_TOPUP_QR' ? 'https://example.invalid/qr.png' : key === 'VENDOR_COURIER_LIST' ? '[]' : key === 'VENDOR_TICK_AT' ? new Date(0).toISOString() : '1'
      const alone = await call(who, 'POST', '/api/admin/settings', { [key]: value })
      const mixed = await call(who, 'POST', '/api/admin/settings', { [ordinary.key]: ordinary.value, [key]: value })
      check(`${who === admin ? 'the ADMIN' : 'a platform MANAGER'} cannot post ${key} to the generic settings route, alone or mixed`, alone.status === 400 && mixed.status === 400, `${alone.status} ${mixed.status}`)
    }
  }
  check('every stored selling value is unchanged', (await settingsSnapshot()) === settingsBefore)
  for (const key of ['VENDOR_LISTINGS_LIVE', 'VENDOR_CHECKOUT_LIVE']) {
    const r = await call(pManager, 'POST', '/api/admin/settings', { [key]: 'false' })
    check(`a platform MANAGER posting ${key} gets 403`, r.status === 403 && (await setting(key)) === 'true', `${r.status}`)
  }

  // ── S7. Top-ups and withdrawals hold together ─────────────────────────────
  const C = await vendor('Gamma'), cOwner = await profile('c-owner')
  await member(C.id, cOwner.id, true)
  check('a vendor made after the setup has no account row', (await one('SELECT 1 AS x FROM vendor_credit_accounts WHERE vendor_id = $1', [C.id])) === null)
  const cTop = await submitTopUp(cOwner, { amount: 1000, reference: 'iso-c-ref-1' })
  const cApproved = await approve(cTop.json?.id)
  const cTopups = await one(`SELECT count(*)::int AS n FROM vendor_credit_entries WHERE vendor_id = $1 AND kind = 'TOPUP'`, [C.id])
  check('a vendor with no account row is credited: one TOPUP entry, an account, the request APPROVED',
    cTop.status === 201 && cApproved.status === 200 && cTopups.n === 1 && (await one('SELECT 1 AS x FROM vendor_credit_accounts WHERE vendor_id = $1', [C.id])) !== null
      && (await one('SELECT status FROM vendor_top_ups WHERE id = $1', [cTop.json?.id]))?.status === 'APPROVED', `${cTop.status} ${cApproved.status} ${cTopups.n}`)
  const cZero = await submitTopUp(cOwner, { amount: 1000, reference: 'iso-c-ref-zero' })
  const zero = await approve(cZero.json?.id, { approvedRs: 0 })
  check('an approval of 0 is refused, the request still PENDING, no entry',
    zero.status === 400 && (await one('SELECT status FROM vendor_top_ups WHERE id = $1', [cZero.json?.id]))?.status === 'PENDING'
      && Number((await one(`SELECT count(*)::int AS n FROM vendor_credit_entries WHERE ref_type = 'TOPUP' AND ref_id = $1`, [cZero.json?.id])).n) === 0, `${zero.status}`)
  await call(cOwner, 'DELETE', `/api/vendor/credit/top-ups/${cZero.json?.id}`)
  const race = []
  for (let i = 1; i <= 10; i++) race.push((await submitTopUp(cOwner, { amount: 1000, reference: `iso-race-${String(i).padStart(2, '0')}` })).json?.id)
  check('ten top-ups are waiting', race.every(Boolean), race.join(','))
  await Promise.all(race.flatMap(id => [approve(id), call(cOwner, 'DELETE', `/api/vendor/credit/top-ups/${id}`)]))
  const outcome = await q(
    `SELECT t.id, t.status, (SELECT count(*)::int FROM vendor_credit_entries e WHERE e.ref_type = 'TOPUP' AND e.ref_id = t.id AND e.kind = 'TOPUP') AS n
       FROM vendor_top_ups t WHERE t.id = ANY($1::text[])`, [race])
  check('approve and cancel at once: each request has one outcome, a TOPUP entry exactly when APPROVED',
    outcome.length === 10 && outcome.every(t => (t.status === 'APPROVED' && t.n === 1) || (t.status === 'CANCELLED' && t.n === 0)),
    outcome.map(t => `${t.status}:${t.n}`).join(' '))
  const ref1 = await submitTopUp(cOwner, { amount: 1000, reference: 'iso-ref-01' })
  const ref2 = await submitTopUp(cOwner, { amount: 1000, reference: 'ISO-REF 01' })
  check('the reference "ISO-REF 01" after "iso-ref-01" is refused', ref1.status === 201 && ref2.status === 400, `${ref1.status} ${ref2.status}`)
  const bW = createId()
  await db.query(`INSERT INTO vendor_withdrawals (id, vendor_id, amount_paisa, pay_to, status, requested_by, created_at) VALUES ($1, $2, 10000, 'ISO bank 1', 'PENDING', $3, ${UTC})`, [bW, B.id, bOwner.id])
  const aWs = await call(aOwner, 'GET', '/api/vendor/credit/withdrawals')
  check('A\'s owner cannot see, cancel or pay B\'s withdrawal',
    aWs.status === 200 && !aWs.text.includes(bW) && (await call(aOwner, 'DELETE', `/api/vendor/credit/withdrawals/${bW}`)).status === 404
      && refusedAdmin(await call(aOwner, 'POST', `/api/admin/vendors/withdrawals/${bW}`, { action: 'pay', paymentReference: 'ISO' }))
      && (await one('SELECT status FROM vendor_withdrawals WHERE id = $1', [bW])).status === 'PENDING', `${aWs.status}`)
  check('A\'s manager cannot ask for credit back', (await call(aManager, 'POST', '/api/vendor/credit/withdrawals', { amount: 100, payTo: 'ISO bank' })).status === 403)
  const withOpen = await call(aOwner, 'POST', '/api/vendor/credit/withdrawals', { amount: 100, payTo: 'ISO bank' })
  check('a withdrawal with an order open is refused', withOpen.status === 400 && /open (website )?order/i.test(withOpen.json?.error ?? ''), `${withOpen.status} ${withOpen.text.slice(0, 100)}`)

  // ── S8. The platform vendor's panel ───────────────────────────────────────
  const pMember = await profile('p-member')
  await member(house.vendor_id, pMember.id, false, [{ shopId: house.id, role: 'MANAGER' }])
  const houseSelling = async () => (await one('SELECT selling_since FROM shops WHERE id = $1', [house.id])).selling_since
  for (const [method, path, body] of [
    ['GET', '/api/vendor/site-orders'], ['GET', `/api/vendor/site-orders/${oA1n.id}`], ['POST', `/api/vendor/site-orders/${oA1n.id}`, { action: 'accept' }],
    ['POST', `/api/vendor/site-orders/${oA1n.id}/shipment`, { carrier: 'SEEDEX', trackingId: 'X' }], ['POST', '/api/vendor/site-orders/print', { kind: 'label', ids: [oA1n.id] }],
    ['GET', '/api/vendor/credit'], ['GET', '/api/vendor/credit/entries'], ['GET', '/api/vendor/credit/top-ups'], ['GET', '/api/vendor/credit/withdrawals'],
    ['GET', `/api/vendor/shops/${house.id}/selling`], ['POST', `/api/vendor/shops/${house.id}/selling`, { action: 'start' }],
  ]) {
    const r = await call(pMember, method, path, body)
    check(`a member of the platform vendor gets 404 from ${method} ${path.replace(/\/[a-z0-9_]{20,}/g, '/<id>')}`, r.status === 404, `${r.status}`)
  }
  for (const path of ['/api/vendor/promote', `/api/vendor/shops/${house.id}/courier`]) {
    const r = await call(pMember, 'GET', path)
    check(`${path.replace(house.id, '<house>')} does not exist for the platform vendor`, r.status === 404, `${r.status}`)
  }
  const pMe = await call(pMember, 'GET', '/api/vendor/me')
  check('the house shop does not start selling, and the platform vendor has no credit banner', (await houseSelling()) === null && pMe.status === 200 && !pMe.json?.creditBanner, `${pMe.status} ${JSON.stringify(pMe.json?.creditBanner ?? null)}`)

  // ── S9. Checkout turned off with orders open ──────────────────────────────
  const buyerK = await profile('buyer-k'), buyerS = [await profile('buyer-s1'), await profile('buyer-s2'), await profile('buyer-s3')]
  const k = []
  for (const to of [null, 'ACCEPTED', 'PACKED', 'HANDED_OVER']) {
    const o = await sellerOrder(a12, {}, buyerK)
    if (to) await advance(aOwner, o.id, to)
    k.push(o)
  }
  const perState = []
  for (let s = 0; s < 3; s++) {
    perState.push({
      own: await sellerOrder(aVar, {}, buyerS[s], aVarSmall), guestBody: null, guest: null, flow: await sellerOrder(a12), late: await sellerOrder(a12),
    })
    const gPhone = nextPhone()
    perState[s].guest = { ...(await sellerOrder(a12, { phone: gPhone })), phone: gPhone }
  }
  const houseDayRows = async () => Number((await one('SELECT count(*)::int AS n FROM shop_day_orders WHERE shop_id = $1', [house.id])).n)
  const STATES = [
    ['checkout off', async () => { await setLive(true); await setCheckout(false) }],
    ['listings off', async () => { await setLive(false); await setCheckout(true) }],
    ['the tick two hours late', async () => { await setLive(true); await setCheckout(true); await putSetting('VENDOR_TICK_AT', new Date(Date.now() - 2 * 3_600_000).toISOString()) }],
  ]
  for (const [s, [name, enter]] of STATES.entries()) {
    await enter()
    const ps = perState[s]
    // A new seller order first: in the third state the tick below would freshen the stamp.
    const newPhone = nextPhone()
    const fresh = await call(null, 'POST', '/api/orders', { ...orderBody([{ id: a12.id, quantity: 1 }], { phone: newPhone }), packages: { houseTotal: null, vendor: [] } })
    check(`${name}: a new seller order is refused and nothing is written`, fresh.status === 409 && (await ordersByPhone(newPhone)) === 0, `${fresh.status} ${fresh.text.slice(0, 120)}`)
    let details = 0
    for (const o of k) if ((await call(buyerK, 'GET', `/api/account/orders/${o.id}/package`)).status === 200) details++
    check(`${name}: the customer's package route still answers every open order`, details === k.length, `${details} of ${k.length}`)
    const pBefore = await stockOf(aVar.id), vBefore = await variantStock(aVarSmall), dayBefore = await houseDayRows()
    const cancel = await call(buyerS[s], 'POST', `/api/account/orders/${ps.own.id}/cancel`)
    const after = await vo(ps.own.id)
    check(`${name}: the customer's cancel is the vendor cancel (hold released, product and variant stock back, no house day row)`,
      cancel.status === 200 && after?.stage === 'CANCELLED' && (after.settlement === 'NONE' || (await entriesOf(ps.own.id, 'HOLD_RELEASE')) === 1)
        && (await stockOf(aVar.id)) === pBefore + 1 && (await variantStock(aVarSmall)) === vBefore + 1 && (await houseDayRows()) === dayBefore,
      `${cancel.status} ${after?.stage} ${await stockOf(aVar.id)}/${pBefore + 1} ${await variantStock(aVarSmall)}/${vBefore + 1}`)
    const guestCancel = await call(null, 'POST', '/api/track/cancel', { code: ps.guest.code, phone: ps.guest.phone }, freshIp())
    check(`${name}: the guest cancel form works`, guestCancel.status === 200 && (await vo(ps.guest.id))?.stage === 'CANCELLED', `${guestCancel.status} ${guestCancel.text.slice(0, 100)}`)
    let flowOk = true
    try { await advance(aOwner, ps.flow.id, 'DELIVERED') } catch (e) { flowOk = false; notes.push(`${name}: ${e.message}`) }
    check(`${name}: the vendor accepts, packs, enters tracking, hands over and marks delivered: one COMMISSION_CHARGE`,
      flowOk && (await vo(ps.flow.id))?.stage === 'DELIVERED' && (await entriesOf(ps.flow.id, 'COMMISSION_CHARGE')) === 1)
    await db.query(`UPDATE vendor_orders SET accept_by = ${UTC} - interval '1 hour' WHERE order_id = $1`, [ps.late.id])
    await tick()
    if (s === 2) await putSetting('VENDOR_TICK_AT', new Date(Date.now() - 2 * 3_600_000).toISOString())
    const late = await vo(ps.late.id)
    check(`${name}: the tick times out an order whose accept_by is past`, late?.stage === 'CANCELLED' && late.cancelled_by === 'SYSTEM' && late.cancel_reason === 'ACCEPT_TIMEOUT', JSON.stringify(late))
    const rec = await reconciled()
    check(`${name}: reconcileAll is ok`, rec.ok, rec.detail)
  }
  await bothOn()

  // ── S10. Both switches off, or checkout off: nothing changes ──────────────
  for (const [name, live, checkout] of [['both switches off', false, false], ['listings on, checkout off', true, false]]) {
    await setLive(live); await setCheckout(checkout)
    const page = await call(null, 'GET', `/products/${houseItem.slug}`), detail = await call(null, 'GET', `/api/products/${houseItem.id}`)
    const hf = (await flags([houseItem.id], false))[houseItem.id]
    check(`${name}: a platform product opens, is taking orders and can go in the cart`, page.status === 200 && detail.status === 200 && detail.json?.takingOrders !== false && hf?.active === true, `${page.status} ${detail.status} ${JSON.stringify(hf ?? null).slice(0, 80)}`)
    const answers = []
    for (const marked of [false, true]) {
      const phone = nextPhone()
      const body = { ...orderBody([{ id: a12.id, quantity: 1 }], { phone }), packages: { houseTotal: null, vendor: [] } }
      if (!marked) { delete body.split; delete body.checkoutKey; delete body.packages }
      const r = await call(null, 'POST', '/api/orders', body)
      answers.push(r)
      check(`${name}: an ISO product ${marked ? 'with' : 'without'} the marker cannot be ordered`, r.status === 409 && (await ordersByPhone(phone)) === 0, `${r.status} ${r.text.slice(0, 100)}`)
      const f = (await flags([a12.id], marked))[a12.id]
      check(`${name}: cart-flags ${marked ? 'with' : 'without'} the marker reports it not active`, f?.active === false, JSON.stringify(f ?? null).slice(0, 100))
    }
    check(`${name}: the refusal is today's sentence, marked or not`, answers[0].json?.error === answers[1].json?.error && typeof answers[0].json?.error === 'string', `${answers[0].json?.error} | ${answers[1].json?.error}`)
    const qt = await quote([{ id: a12.id, quantity: 1 }])
    check(`${name}: the quote lists it under blocked`, (qt?.blocked ?? []).some(b => b.id === a12.id), JSON.stringify(qt?.blocked ?? qt).slice(0, 120))
    const houseAnswers = []
    for (const marked of [false, true]) {
      const body = orderBody([{ id: houseItem.id, quantity: 1 }])
      if (!marked) { delete body.split; delete body.checkoutKey }
      const r = await call(null, 'POST', '/api/orders', body)
      const row = r.json?.orderId ? await one('SELECT shop_id, checkout_id FROM orders WHERE id = $1', [r.json.orderId]) : null
      houseAnswers.push(r)
      check(`${name}: a house-only order ${marked ? 'with' : 'without'} the marker is one order with no shop and no checkout id`,
        r.status === 201 && row?.shop_id === null && row?.checkout_id === null && (await ordersByPhone(body.phone)) === 1, `${r.status} ${r.text.slice(0, 100)}`)
    }
    check(`${name}: marked and unmarked house orders answer with the same keys`, JSON.stringify(Object.keys(houseAnswers[0].json ?? {}).sort()) === JSON.stringify(Object.keys(houseAnswers[1].json ?? {}).sort()),
      `${Object.keys(houseAnswers[0].json ?? {})} | ${Object.keys(houseAnswers[1].json ?? {})}`)
  }
  await bothOn()

  // ── S11. An old app ───────────────────────────────────────────────────────
  {
    const phone = nextPhone()
    const entriesBefore = Number((await one('SELECT count(*)::int AS n FROM vendor_credit_entries')).n)
    const stockBefore = [await stockOf(a12.id), await stockOf(houseItem.id)]
    const app = orderBody([{ id: houseItem.id, quantity: 1 }, { id: a12.id, quantity: 1 }], { phone })
    delete app.split; delete app.checkoutKey
    const r = await call(null, 'POST', '/api/orders', app)
    check('an old app\'s mixed cart is refused with VENDOR_ITEMS_NEED_UPDATE: no row, no hold, stock unchanged',
      r.status === 409 && r.json?.code === 'VENDOR_ITEMS_NEED_UPDATE' && typeof r.json?.error === 'string' && (await ordersByPhone(phone)) === 0
        && Number((await one('SELECT count(*)::int AS n FROM vendor_credit_entries')).n) === entriesBefore
        && (await stockOf(a12.id)) === stockBefore[0] && (await stockOf(houseItem.id)) === stockBefore[1], `${r.status} ${r.text.slice(0, 120)}`)
    const f = await flags([a12.id, houseItem.id], false)
    check('without the marker, cart-flags says the ISO product is not active and the house one is', f[a12.id]?.active === false && f[houseItem.id]?.active === true, JSON.stringify(f).slice(0, 160))
    const buyerOld = await profile('buyer-old')
    const mixed = await place([{ id: houseItem.id, quantity: 1 }, { id: a12.id, quantity: 1 }], {}, buyerOld)
    check('with the marker, the mixed cart places two orders', mixed.r.status === 201 && (mixed.r.json?.orders ?? []).length === 2, `${mixed.r.status} ${mixed.r.text.slice(0, 160)}`)
    const mine = await call(buyerOld, 'GET', '/api/orders')
    const listed = (mine.json?.orders ?? []).filter(o => o.checkoutId === mixed.r.json?.checkoutId)
    const faults = listed.map(appOrderFault).filter(Boolean)
    check('the customer\'s order list has both, in the shape the apps parse, with nothing of the seller\'s business', mine.status === 200 && listed.length === 2 && faults.length === 0, faults.join('; ') || `${listed.length}`)
  }

  // ── S12. The staff side ───────────────────────────────────────────────────
  const staff = await profile('staff', { role: 'STAFF' })
  const isoVendorOrders = (await q('SELECT order_id, (SELECT order_code FROM orders WHERE id = order_id) AS code FROM vendor_orders WHERE shop_id = ANY($1::text[])', [[A1.id, A2.id, B1.id]]))
  const namesIso = r => isoVendorOrders.some(o => r.text.includes(o.order_id) || (o.code && r.text.includes(o.code)))
  const buyerMarks = [BUYER.address, BUYER.name, BUYER.phone, BUYER.email]
  const orderRow = async id => JSON.stringify(await one(`SELECT o.status::text AS status, o.payment_status::text AS ps, o.shipping_provider, o.pnd_attempts, (SELECT count(*)::int FROM order_status_logs l WHERE l.order_id = o.id) AS logs, (SELECT count(*)::int FROM order_items i WHERE i.order_id = o.id) AS items, vo.stage FROM orders o JOIN vendor_orders vo ON vo.order_id = o.id WHERE o.id = $1`, [id]))
  for (const [who, label] of [[admin, 'the admin'], [staff, 'a STAFF token']]) {
    const list = await call(who, 'GET', '/api/admin/orders?limit=200')
    check(`${label}: the admin orders list holds no ISO vendor order`, (list.status === 200 || refusedAdmin(list)) && !namesIso(list), `${list.status}`)
    const dash = await call(who, 'GET', '/api/admin/dashboard')
    check(`${label}: the dashboard holds no ISO vendor order`, (dash.status === 200 || refusedAdmin(dash)) && !namesIso(dash), `${dash.status}`)
    const one1 = await call(who, 'GET', `/api/admin/orders/${oB1n.id}`)
    check(`${label}: a vendor order through the staff order door is 409 and names none of the buyer markers`, (one1.status === 409 || refusedAdmin(one1)) && !markerIn(one1.text, buyerMarks), `${one1.status}`)
    const before = await orderRow(oB1n.id)
    for (const [method, path, body] of [
      ['PATCH', `/api/admin/orders/${oB1n.id}`, { status: 'CONFIRMED' }], ['GET', `/api/admin/orders/${oB1n.id}/assign-delivery`], ['POST', `/api/admin/orders/${oB1n.id}/assign-delivery`, { provider: 'PICKNDROP' }],
      ['POST', `/api/admin/orders/${oB1n.id}/cancel-delivery`, {}], ['POST', `/api/admin/orders/${oB1n.id}/items`, { action: 'remove', itemId: 'x' }], ['DELETE', `/api/admin/orders/${oB1n.id}`],
    ]) {
      const r = await call(who, method, path, body)
      check(`${label}: ${method} ${path.replace(oB1n.id, '<vendor order>')} is refused and changes nothing`, (r.status === 409 || refusedAdmin(r)) && !markerIn(r.text, buyerMarks), `${r.status}`)
    }
    check(`${label}: the vendor order is unchanged`, (await orderRow(oB1n.id)) === before)
  }
  const shippedId = oB1p.id
  await ship(bOwner, shippedId, 'SEEDEX', 'ISOPND1')
  for (const tracking of [shippedId, 'ISOPND1']) {
    const before = await orderRow(shippedId)
    const r = await call(null, 'POST', '/api/webhooks/pickndrop', { tracking_number: tracking, status: 'Delivered', timestamp: new Date().toISOString() })
    check(`a Pick & Drop post naming a vendor order's ${tracking === shippedId ? 'id' : 'tracking number'} changes nothing`, r.status === 200 && (await orderRow(shippedId)) === before, `${r.status} ${r.text.slice(0, 100)}`)
  }
  const esewa = await call(null, 'GET', `/api/mobile/esewa-redirect?orderId=${oB1n.id}`)
  check('the eSewa redirect refuses a vendor order', esewa.status === 400, `${esewa.status}`)
  // Delivered and paid seller orders would count in the analytics if the page read them: the page, two more, the page again.
  analyticsBefore = await analyticsText()
  for (let i = 0; i < 2; i++) {
    const o = await sellerOrder(b11)
    await advance(bOwner, o.id, 'DELIVERED')
    await db.query(`UPDATE orders SET payment_status = 'PAID' WHERE id = $1`, [o.id])
  }
  const analyticsAfter = await analyticsText()
  check('the analytics page is the same with and without the ISO vendor orders', analyticsAfter === analyticsBefore && !/ISO (A1|A2|B1) /.test(analyticsAfter), analyticsAfter === analyticsBefore ? 'ISO product named' : 'the page changed')

  // ── S13. Customer details stay with the shop ──────────────────────────────
  const buyerB = await profile('buyer-b')
  const oB1s = await sellerOrder(b11, {}, buyerB)
  const pubFrom = bodies.length
  const bCode = oB1n.code, bPhone7 = BUYER.phone.slice(-7)
  const trackCode = await call(null, 'GET', `/api/track?code=${bCode}`)
  const trackPath = await call(null, 'GET', `/api/track/${bCode}`)
  for (const [what, r, body] of [['/api/track?code=', trackCode, trackCode.json?.order], ['/api/track/<code>', trackPath, trackPath.json]]) {
    const keys = publicOrderKeysIn({ ...(body ?? {}), logs: undefined })
    check(`${what} answers a vendor order without its id or its customer`, r.status === 200 && keys.length === 0 && !r.text.includes(oB1n.id), `${r.status} ${keys.join(',')}`)
  }
  check('a prefix of a vendor order\'s id finds nothing', (await call(null, 'GET', `/api/track/${oB1n.id.slice(0, 8)}`)).status === 404)
  for (const [path, label] of [
    [`/api/track?phone=${bPhone7}`, 'part of the phone'], [`/api/orders/track?id=${oB1n.id}&phone=${bPhone7}`, 'the id and part of the phone'],
    [`/api/orders/track?id=${bCode}&phone=${bPhone7}`, 'the code and part of the phone'], [`/api/orders/track?phone=${BUYER.phone}`, 'the whole phone alone'],
  ]) {
    const r = await call(null, 'GET', path)
    check(`a lookup by ${label} does not return a vendor order`, !(r.status === 200 && (bCodes.some(c => r.text.includes(c)) || r.text.includes(BUYER.address))), `${r.status}`)
  }
  const exact = await call(null, 'GET', `/api/orders/track?id=${bCode}&phone=${BUYER.phone}`)
  check('the exact code with the whole phone finds the vendor order', exact.status === 200 && exact.text.includes(bCode), `${exact.status}`)
  await browse(null, `/checkout/success/${oB1n.id}`)
  await browse(null, `/checkout/placed/${oB1n.checkoutId}`)
  const pubLeaks = bodies.slice(pubFrom).filter(b => b.who === null && markerIn(b.text, [...buyerMarks, SELLER_NOTE, ADMIN_NOTE]))
  check('no signed-out answer about B\'s orders holds a buyer marker or a note', pubLeaks.length === 0, pubLeaks.map(b => `${b.path.slice(0, 50)}: ${markerIn(b.text, [...buyerMarks, SELLER_NOTE, ADMIN_NOTE])}`).join(', '))
  const ALPHA = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
  const nextCode = c => c.slice(0, -1) + ALPHA[(ALPHA.indexOf(c.at(-1)) + 1) % ALPHA.length]
  check('B\'s order codes do not differ by one', bCodes.every(a => bCodes.every(b => a === b || nextCode(a) !== b)), bCodes.join(' '))
  check('the code after B\'s latest is not found', (await call(null, 'GET', `/api/track?code=${nextCode(bCodes.at(-1))}`)).status === 404)
  const lockIp = freshIp()
  const wrong = []
  for (let i = 0; i < 5; i++) wrong.push((await call(null, 'POST', '/api/track/cancel', { code: bCode, phone: `980000099${i}` }, lockIp)).status)
  const right = await call(null, 'POST', '/api/track/cancel', { code: bCode, phone: BUYER.phone }, lockIp)
  check('five wrong phones lock the guest cancel form; the right phone then gets 423, the order still open',
    wrong.every(s => s === 404) && right.status === 423 && (await vo(oB1n.id)).stage === 'NEW', `${wrong.join(',')} ${right.status}`)
  const more = []
  for (let i = 0; i < 5; i++) more.push((await call(null, 'POST', '/api/track/cancel', { code: 'ISOCHECKNONE', phone: '9800000999' }, lockIp)).status)
  check('the eleventh request from one address in ten minutes gets 429', more.slice(0, 4).every(s => s !== 429) && more[4] === 429, more.join(','))
  // The invoice: refused before delivery, with nothing of B1's; the customer's once delivered.
  const b1Marks = [PICKUP, PICKUP_PHONE, B_PAN]
  const early = await call(buyerB, 'GET', `/api/account/orders/${oB1s.id}/invoice`)
  check('the customer\'s invoice before delivery is 409 and holds nothing of B1\'s', early.status === 409 && !markerIn(early.text, b1Marks), `${early.status}`)
  await advance(bOwner, oB1s.id, 'ACCEPTED')
  await ship(bOwner, oB1s.id, 'OTHER', 'ISOOTHER1', CARRIER_MARK)
  const pkgOther = await call(buyerB, 'GET', `/api/account/orders/${oB1s.id}/package`)
  check('a hand-entered OTHER courier: the package route has no tracking link and does not name it', pkgOther.status === 200 && pkgOther.json?.trackingUrl === null && !pkgOther.text.includes(CARRIER_MARK), `${pkgOther.status} ${pkgOther.json?.trackingUrl}`)
  await ship(bOwner, oB1s.id, 'SEEDEX', 'ISOSEEDEX1')
  const pkgListed = await call(buyerB, 'GET', `/api/account/orders/${oB1s.id}/package`)
  check('a listed courier: the tracking link is the admin\'s pattern', pkgListed.json?.trackingUrl === 'https://track.example.invalid/ISOSEEDEX1', `${pkgListed.json?.trackingUrl}`)
  for (const s of ['pack', 'hand-over', 'mark-delivered']) await act(bOwner, oB1s.id, s)
  const late = await call(buyerB, 'GET', `/api/account/orders/${oB1s.id}/invoice`)
  check('the customer\'s invoice once delivered is 200', late.status === 200, `${late.status}`)
  const carrierShown = bodies.slice(pubFrom).filter(b => [buyerB.id, null].includes(b.who) && b.text.includes(CARRIER_MARK))
  check('the name a seller typed for its courier is in no customer answer', carrierShown.length === 0, carrierShown.map(b => b.path.slice(0, 60)).join(', '))
  // The mails: captured, the customer's own only to the customer, nothing to the admin about a vendor order.
  await new Promise(resolve => setTimeout(resolve, 2500))
  const dir = process.env.EMAIL_CAPTURE_DIR
  if (!dir) notes.push('EMAIL_CAPTURE_DIR is not set: the mail checks were not run')
  else {
    const mails = []
    for (const f of await readdir(dir).catch(() => [])) {
      if (!f.endsWith('.json') || (await stat(join(dir, f))).mtimeMs < runStart - 1000) continue
      try { mails.push(JSON.parse(await readFile(join(dir, f), 'utf8'))) } catch { /* half written */ }
    }
    const to = m => [].concat(m.to ?? []).map(String)
    const text = m => `${m.subject ?? ''} ${m.html ?? ''}`
    const aboutB = mails.filter(m => bCodes.some(c => text(m).includes(c)) || text(m).includes(BUYER.address))
    const leaked = mails.filter(m => markerIn(text(m), [...buyerMarks, SELLER_NOTE, ADMIN_NOTE]) && !to(m).includes(BUYER.email))
    check('no captured mail holds a buyer marker or a note, except the customer\'s own', aboutB.length > 0 && leaked.length === 0, leaked.map(m => `${to(m)} ${m.subject}`).join(' | ') || `${aboutB.length} about B`)
    const shopPeople = [bOwner.email, bManager.email, mail('beta')]
    const shopMail = mails.filter(m => to(m).some(a => shopPeople.includes(a)) && bCodes.some(c => text(m).includes(c)))
    check('the shop\'s notice mail is captured and names no buyer marker', shopMail.length > 0 && shopMail.every(m => !markerIn(text(m), buyerMarks)), `${shopMail.length}`)
    const parked = await one(`SELECT value FROM app_settings WHERE key = 'isocheck-parked:ORDER_NOTIFICATION_EMAIL'`)
    const adminAddresses = [admin.email, parked?.value, await setting('STORE_EMAIL')].filter(Boolean).map(a => a.toLowerCase())
    const toAdmin = aboutB.filter(m => to(m).some(a => adminAddresses.some(x => a.toLowerCase().includes(x))))
    check('no captured mail about a vendor order went to the admin', toAdmin.length === 0, toAdmin.map(m => m.subject).join(' | '))
    const carrierMail = mails.filter(m => text(m).includes(CARRIER_MARK))
    check('the name a seller typed for its courier is in no mail', carrierMail.length === 0, carrierMail.map(m => m.subject).join(' | '))
  }

  // ── S14. No overdraw ──────────────────────────────────────────────────────
  {
    const hold = (await vo(oA1n.id)).commission_paisa
    const floor = Number((await setting('VENDOR_CREDIT_FLOOR')) ?? 500) * 100
    const acc = await one('SELECT balance_paisa::int AS b, held_paisa::int AS h FROM vendor_credit_accounts WHERE vendor_id = $1', [A.id])
    let delta = floor + 5 * hold - (acc.b - acc.h)
    if (delta % 100 !== 0) delta += 100 - (((delta % 100) + 100) % 100)
    const adj = await call(admin, 'POST', `/api/admin/vendors/${A.id}/credit`, { rupees: delta / 100, note: 'ISO check: credit for five', key: `isocheck-five-${randomBytes(4).toString('hex')}` })
    check('the admin sets A\'s credit to five holds above the floor', hold > 0 && adj.status === 200, `${hold} ${adj.status} ${adj.text.slice(0, 120)}`)
    const burst = []
    for (let i = 0; i < 12; i++) burst.push(await prepared([{ id: a12.id, quantity: 1 }]))
    const answers = await Promise.all(burst.map(b => call(null, 'POST', '/api/orders', b)))
    const placed = answers.filter(r => r.status === 201).length, refused = answers.filter(r => r.status === 409).length
    const after = await one('SELECT balance_paisa::int AS b, held_paisa::int AS h FROM vendor_credit_accounts WHERE vendor_id = $1', [A.id])
    const ids = answers.filter(r => r.status === 201).map(r => r.json?.orderId)
    const holds = ids.length ? Number((await one(`SELECT count(*)::int AS n FROM vendor_credit_entries WHERE kind = 'COMMISSION_HOLD' AND ref_id = ANY($1::text[])`, [ids])).n) : 0
    const rec = await reconciled()
    check('twelve checkouts at once against credit for five: five placed, seven 409, never under the floor, one hold each, the ledger reconciles',
      placed === 5 && refused === 7 && after.b - after.h >= floor && holds === 5 && rec.ok, `${answers.map(r => r.status).join(',')} available ${after.b - after.h} floor ${floor} holds ${holds} ${rec.detail}`)
    await call(admin, 'POST', `/api/admin/vendors/${A.id}/credit`, { rupees: 3000, note: 'ISO check: credit again', key: `isocheck-again-${randomBytes(4).toString('hex')}` })
  }

  // ── S15. A repeat ─────────────────────────────────────────────────────────
  for (const [label, items] of [['seller-only', [{ id: a12.id, quantity: 1 }]], ['mixed', [{ id: houseItem.id, quantity: 1 }, { id: a12.id, quantity: 1 }]]]) {
    const body = await prepared(items)
    const stock = [await stockOf(a12.id), await stockOf(houseItem.id)]
    const answers = await Promise.all(Array.from({ length: 20 }, () => call(null, 'POST', '/api/orders', body)))
    const idSets = new Set(answers.map(r => JSON.stringify((r.json?.orders ?? []).map(o => o.orderId).sort())))
    const rows = await q('SELECT id, shop_id FROM orders WHERE checkout_id = $1', [body.checkoutKey])
    const vendorIds = rows.filter(r => r.shop_id).map(r => r.id)
    const holds = vendorIds.length ? Number((await one(`SELECT count(*)::int AS n FROM vendor_credit_entries WHERE kind = 'COMMISSION_HOLD' AND ref_id = ANY($1::text[])`, [vendorIds])).n) : 0
    const houseRows = rows.filter(r => !r.shop_id).length
    check(`a ${label} checkout sent twenty times at once: every answer 201 with the same orders, one set of rows, stock down once`,
      answers.every(r => r.status === 201) && idSets.size === 1 && vendorIds.length === 1 && holds === 1 && houseRows === (label === 'mixed' ? 1 : 0)
        && (await stockOf(a12.id)) === stock[0] - 1 && (await stockOf(houseItem.id)) === stock[1] - (label === 'mixed' ? 1 : 0),
      `${[...new Set(answers.map(r => r.status))].join(',')} sets ${idSets.size} rows ${rows.length} holds ${holds} ${answers.find(r => r.status !== 201)?.text.slice(0, 160) ?? ''}`)
    const other = await call(null, 'POST', '/api/orders', { ...body, items: [{ id: a12.id, quantity: 2 }] })
    check(`the same key with another cart (${label}) is 409 CHECKOUT_KEY_REUSED`, other.status === 409 && other.json?.code === 'CHECKOUT_KEY_REUSED', `${other.status} ${other.text.slice(0, 120)}`)
  }

  // ── S16. A buyer with only a phone, and a guest who saves their info ──────
  {
    const { r } = await place([{ id: a12.id, quantity: 1 }], { email: undefined })
    const id = r.json?.orders?.find(o => o.shopId)?.orderId
    await new Promise(resolve => setTimeout(resolve, 1500))
    const logs = id ? Number((await one('SELECT count(*)::int AS n FROM notification_logs WHERE order_id = $1', [id])).n) : -1
    check('a phone-only guest\'s seller order: one notification-log row for its confirmation', r.status === 201 && logs === 1, `${r.status} ${logs}`)
    for (const [label, items] of [['mixed', [{ id: houseItem.id, quantity: 1 }, { id: a12.id, quantity: 1 }]], ['seller-only', [{ id: a21.id, quantity: 1 }]]]) {
      const email = mail(`saver-${label}`)
      const placed = await place(items, { email, createAccount: true })
      const token = placed.r.json?.magicLinkToken
      let listed = 0
      if (token) {
        // The claim page sets a password with the token and signs the guest in (and makes a welcome coupon, deleted at once).
        const signIn = await fetch(`${BASE}/api/auth/setup-password`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, password: `Iso-${randomBytes(6).toString('hex')}` }) })
        const claimed = await signIn.json().catch(() => null)
        if (claimed?.couponCode) await db.query('DELETE FROM coupons WHERE code = $1', [claimed.couponCode])
        const cookie = (signIn.headers.getSetCookie?.() ?? []).find(c => c.startsWith('auth-token='))?.split(';')[0]
        if (cookie) {
          const res = await fetch(`${BASE}/api/orders`, { headers: { Cookie: cookie } })
          const text = await res.text()
          bodies.push({ path: 'GET /api/orders (saved guest)', url: '/api/orders', text, who: 'saved-guest' })
          const ids = (placed.r.json?.orders ?? []).map(o => o.orderId)
          listed = ids.filter(i => text.includes(i)).length
          check(`a ${label} guest who saved their info sees every package in GET /api/orders`, listed === ids.length && ids.length === items.length, `${listed} of ${ids.length}`)
        } else check(`a ${label} guest who saved their info can sign in with the token`, false, `${signIn.status}`)
      } else check(`a ${label} guest who saved their info gets a sign-in token`, false, `${placed.r.status} ${placed.r.text.slice(0, 120)}`)
    }
  }

  // ── S17. A suspended vendor, and revocation ───────────────────────────────
  {
    const open = await q(`SELECT order_id, stage FROM vendor_orders WHERE vendor_id = $1 AND stage IN ('NEW', 'ACCEPTED', 'PACKED')`, [A.id])
    const handed = await q(`SELECT order_id FROM vendor_orders WHERE vendor_id = $1 AND stage = 'HANDED_OVER'`, [A.id])
    const sus = await call(admin, 'PATCH', `/api/admin/vendors/${A.id}`, { action: 'suspend' })
    check('the admin suspends A', sus.status === 200 && sus.json?.status === 'SUSPENDED', `${sus.status}`)
    const VENDOR_DOORS = [
      ['GET', '/api/vendor/site-orders'], ['GET', `/api/vendor/site-orders/${k[0].id}`], ['POST', `/api/vendor/site-orders/${k[0].id}`, { action: 'accept' }],
      ['POST', `/api/vendor/site-orders/${k[1].id}/shipment`, { carrier: 'SEEDEX', trackingId: 'X' }], ['POST', '/api/vendor/site-orders/print', { kind: 'label', ids: [k[0].id] }],
      ['GET', '/api/vendor/credit/top-ups'], ['GET', `/api/vendor/shops/${A1.id}/selling`], ['POST', `/api/vendor/shops/${A1.id}/selling`, { action: 'stop' }],
      ['PUT', `/api/vendor/products/${a12.id}/sold-out`, { soldOut: true }],
    ]
    for (const who of [aOwner, aManager, aPacker]) {
      for (const [method, path, body] of VENDOR_DOORS) {
        const r = await call(who, method, path, body)
        check(`suspended: ${method} ${path.replace(/\/[a-z0-9_]{20,}/g, '/<id>')} is 403`, r.status === 403, `${r.status}`)
      }
      for (const path of ['/api/vendor/credit', '/api/vendor/credit/entries', '/api/vendor/credit/withdrawals']) {
        const r = await call(who, 'GET', path)
        check(`suspended: ${path} is ${who === aOwner ? 'open to the owner' : '403 for the others'}`, who === aOwner ? r.status === 200 : r.status === 403, `${r.status}`)
      }
    }
    const after = await q('SELECT order_id, stage FROM vendor_orders WHERE order_id = ANY($1::text[])', [open.map(o => o.order_id)])
    let releasedAll = true
    for (const o of open) {
      const settled = (await vo(o.order_id)).settlement
      if (settled !== 'NONE' && (await entriesOf(o.order_id, 'HOLD_RELEASE')) !== 1) releasedAll = false
    }
    check('suspending A cancelled its orders in NEW, ACCEPTED and PACKED and released their holds, and left the handed-over ones',
      open.length > 0 && after.every(o => o.stage === 'CANCELLED') && releasedAll
        && (await q(`SELECT 1 FROM vendor_orders WHERE order_id = ANY($1::text[]) AND stage = 'HANDED_OVER'`, [handed.map(h => h.order_id)])).length === handed.length,
      `${open.length} open, ${after.filter(o => o.stage !== 'CANCELLED').length} not cancelled`)
    check('the admin reinstates A', (await call(admin, 'PATCH', `/api/admin/vendors/${A.id}`, { action: 'reinstate' })).json?.status === 'ACTIVE')
    check('after reinstating, A\'s packer is let in again', (await call(aPacker, 'GET', '/api/vendor/site-orders')).status === 200)
    const seat = await one('SELECT id FROM vendor_members WHERE vendor_id = $1 AND profile_id = $2', [A.id, aPacker.id])
    check('the owner removes the packer', (await call(aOwner, 'DELETE', `/api/vendor/team/members/${seat.id}`)).status === 200)
    for (const path of ['/api/vendor/site-orders', `/api/vendor/site-orders/${k[3].id}`]) {
      check(`a removed member is refused ${path.replace(/\/[a-z0-9_]{20,}/g, '/<id>')} at once`, (await call(aPacker, 'GET', path)).status === 403)
    }
    const rec = await reconciled()
    check('after everything, reconcileAll is ok', rec.ok, rec.detail)
  }

  // ── S18. Nothing private ──────────────────────────────────────────────────
  const since = bodies.slice(from)
  const aPeople = [aOwner.id, aManager.id, aPacker.id]
  const strangers = b => aPeople.includes(b.who) || b.who === outsider.id || b.who === null || b.who === pMember.id || b.who === cOwner.id
  const bMarks = [...buyerMarks, SELLER_NOTE, ADMIN_NOTE, COMMISSION_MARK, B_PAN]
  const told = since.filter(b => strangers(b) && markerIn(b.text, bMarks))
  check('no answer to A\'s people, a customer, another vendor or the public holds B\'s buyer, notes, top-up reference or PAN', told.length === 0, told.map(b => `${b.path.slice(0, 60)} (${markerIn(b.text, bMarks)})`).join(', '))
  const pickupTold = since.filter(b => strangers(b) && b.who !== buyerB.id && markerIn(b.text, [PICKUP, PICKUP_PHONE]))
  check('no answer to A\'s people or the public holds B1\'s pickup address or phone', pickupTold.length === 0, pickupTold.map(b => b.path.slice(0, 60)).join(', '))
  const packerLeak = since.filter(b => b.who === aPacker.id).map(b => { try { return [b, packerKeyIn(JSON.parse(b.text))] } catch { return [b, null] } }).filter(([, key]) => key)
  check('no answer to A\'s packer carries commission, a subtotal, a settlement or credit', packerLeak.length === 0, packerLeak.map(([b, key]) => `${b.path.slice(0, 50)} ${key}`).join(', '))
  const rateRe = /13\.7\s*%|"(vendorBps|rateBps|bps|commissionBps)"\s*:\s*1370\b/
  const rateLeak = since.filter(b => strangers(b) && (b.text.includes('commissionBps') || rateRe.test(b.text)))
  check('no answer to A\'s people, a customer or the public holds B\'s rate or the word commissionBps', rateLeak.length === 0, rateLeak.map(b => b.path.slice(0, 60)).join(', '))
  const sealed = bodies.filter(b => sealedColumnIn(b.text))
  check('no answer names a sealed courier column', sealed.length === 0, sealed.map(b => `${b.path.slice(0, 50)} ${sealedColumnIn(b.text)}`).join(', '))
  const owners = new Map([[A.id, aOwner.id], [B.id, bOwner.id], [C.id, cOwner.id]])
  const proofLeak = since.filter(b => b.who !== admin.id && /proofFile/.test(b.text) && ![...owners.values()].includes(b.who))
  check('no answer outside its own vendor and the admin names a slip file', proofLeak.length === 0, proofLeak.map(b => b.path.slice(0, 60)).join(', '))
  const files = (await readdir(join(process.cwd(), 'private-uploads', 'vendor-topups')).catch(() => []))
  const slipNames = (await q('SELECT proof_file FROM vendor_top_ups WHERE vendor_id = ANY($1::text[]) AND proof_file IS NOT NULL', [[A.id, B.id, C.id]])).map(r => r.proof_file)
  // The check's own probes for a slip by its address are left out: a 404 page repeats the address asked for.
  const slipShown = since.filter(b => b.who !== admin.id && !/^\/(private-)?uploads\//.test(b.url) && slipNames.some(n => b.text.includes(n)))
  check('no answer but the admin\'s carries a slip\'s stored name', slipShown.length === 0 && files.length >= slipNames.length, slipShown.map(b => b.path.slice(0, 60)).join(', '))
  return [buyerB.id]
}
