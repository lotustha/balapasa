/**
 * Copies Daraz orders of every connected shop into marketplace_orders, read-only. Runs every 15
 * minutes from cron on the VPS. New orders in the platform's own shops also send a WhatsApp message.
 *
 *   node scripts/daraz/orders-sync.mjs [--dry-run] [--manual] [--days <n>]
 *
 * A shop is synced when its Daraz connection is CONNECTED, the shop is ACTIVE and its vendor is
 * ACTIVE. Each run asks Daraz for orders changed since the shop's previous run (with an hour of
 * overlap); the very first run for a shop goes back --days (default 30) and sends no alerts.
 * One shop failing never stops the others.
 */
import { useUtc } from './utc.mjs'
import { config } from 'dotenv'
import pg from 'pg'
import { createId } from '@paralleldrive/cuid2'
import { darazGet } from './api.mjs'
import { getAccessToken, getAccessTokenForShop } from './tokens.mjs'
import { loadConnection, listSyncableShops, listReauthShops, saveOrdersCursor } from './connections.mjs'
import { notify } from './notify.mjs'
import { loadControls } from './controls.mjs'
import { recordRun } from './runs.mjs'
import { darazTimeParam, mapOrder, mapItem, ordersToAlert, alertText, afterFloor, legacyTargets, reauthReport } from './orders-lib.mjs'

config({ path: '.env.local', quiet: true })

const DRY_RUN = process.argv.includes('--dry-run')
const DAYS = process.argv.includes('--days') ? Number(process.argv[process.argv.indexOf('--days') + 1]) || 30 : 30
const PAGE = 100
const ITEM_BATCH = 40
const OVERLAP_MS = 60 * 60 * 1000
const legacyCursorKey = slug => `daraz.orders.cursor.${slug}`

const url = (process.env.DIRECT_URL ?? process.env.DATABASE_URL ?? '').replace(/\?.*$/, '')
if (!url) { console.error('DIRECT_URL / DATABASE_URL not set'); process.exit(2) }
const db = new pg.Client({ connectionString: url })
await db.connect()
await useUtc(db)

const startedAt = new Date()
const stamp = () => new Date().toISOString().slice(0, 16).replace('T', ' ')
const controls = await loadControls(db)
if (!controls.ordersSync && !DRY_RUN) {
  console.log(`Daraz orders ${stamp()} UTC: skipped, switched off in Settings → Daraz`)
  await db.end()
  process.exit(0)
}

// Two runs at once would fetch the same orders twice and race on the cursors. The lock is held by
// this connection and released when it closes.
const locked = (await db.query(`SELECT pg_try_advisory_lock(hashtext('daraz-orders-sync')) AS ok`)).rows[0].ok
if (!locked) {
  console.log(`Daraz orders ${stamp()} UTC: another run is in progress`)
  await db.end()
  process.exit(0)
}

async function fetchOrders(accessToken, since) {
  const out = []
  for (let offset = 0; ; offset += PAGE) {
    const res = await darazGet('/orders/get',
      { update_after: darazTimeParam(since), limit: PAGE, offset, sort_by: 'updated_at', sort_direction: 'ASC' }, { accessToken })
    const orders = (res.data ?? res).orders ?? []
    out.push(...orders)
    if (orders.length < PAGE) return out
  }
}

async function fetchItems(accessToken, orderIds) {
  const out = []
  for (let i = 0; i < orderIds.length; i += ITEM_BATCH) {
    const res = await darazGet('/orders/items/get', { order_ids: JSON.stringify(orderIds.slice(i, i + ITEM_BATCH).map(Number)) }, { accessToken })
    for (const entry of res.data ?? []) out.push(...(entry.order_items ?? []))
  }
  return out
}

/** Shops to work on: every syncable shop, plus the platform's two the old way until they have rows. */
async function targets() {
  let shops = []
  let existing = []
  try {
    shops = await listSyncableShops(db)
    existing = (await db.query(`SELECT slug FROM shops WHERE slug IN ('balapasa', 'trendwave')`)).rows.map(r => r.slug)
  } catch (err) {
    if (err.code !== '42P01') throw err // the vendor tables do not exist yet: everything is legacy
  }
  return [...shops.map(s => ({ ...s, legacy: false })), ...legacyTargets(existing, controls)]
}

// Where a shop's cursor and "do not copy before" floor are kept, and how its token is fetched.
async function shopState(target) {
  if (target.legacy) {
    const row = (await db.query('SELECT value FROM app_settings WHERE key = $1', [legacyCursorKey(target.slug)])).rows[0]
    return { cursor: row ? new Date(row.value) : null, floor: null, token: () => getAccessToken(db, target.slug) }
  }
  const connection = await loadConnection(db, { shopId: target.shopId })
  return { cursor: connection?.ordersCursor ?? null, floor: connection?.ordersFrom ?? null, token: () => getAccessTokenForShop(db, target.shopId) }
}

async function saveCursor(target, date) {
  if (!target.legacy) return saveOrdersCursor(db, target.shopId, date)
  await db.query(
    `INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [legacyCursorKey(target.slug), date.toISOString()])
}

async function syncShop(target) {
  const shop = target.slug
  const { cursor, floor, token } = await shopState(target)
  const firstRun = !cursor
  const lookBack = new Date(Date.now() - DAYS * 86_400_000)
  const since = firstRun ? (floor && new Date(floor) > lookBack ? new Date(floor) : lookBack) : new Date(cursor.getTime() - OVERLAP_MS)
  const accessToken = await token()
  const fetchedAt = new Date()

  const fetched = (await fetchOrders(accessToken, since)).map(o => mapOrder(o, shop)).filter(Boolean)
  const known = new Map((await db.query(
    `SELECT external_id, id, changed_at FROM marketplace_orders WHERE shop = $1 AND external_id = ANY($2::text[])`,
    [shop, fetched.map(o => o.externalId)])).rows.map(r => [r.external_id, r]))
  const mapped = afterFloor(fetched, floor, new Set(known.keys()))

  // Only orders that are new or changed need their items fetched again.
  const changed = mapped.filter(o => !known.has(o.externalId) || new Date(known.get(o.externalId).changed_at).getTime() !== o.changedAt.getTime())
  const items = changed.length ? (await fetchItems(accessToken, changed.map(o => o.externalId))).map(mapItem).filter(Boolean) : []
  const itemsByOrder = new Map()
  for (const i of items) (itemsByOrder.get(i.externalOrderId) ?? itemsByOrder.set(i.externalOrderId, []).get(i.externalOrderId)).push(i)

  const fresh = changed.filter(o => !known.has(o.externalId))
  const alerts = ordersToAlert(mapped, new Set(known.keys()), { firstRun })

  if (!DRY_RUN) {
    for (const o of changed) {
      await db.query('BEGIN')
      try {
        // `shop` (the slug) is unique per shop, so it still identifies the row; shop_id is filled in beside it.
        const row = (await db.query(
          `INSERT INTO marketplace_orders (id, shop, shop_id, external_id, status, items_count, total, shipping_fee, payment_method,
                                           customer_name, phone, city, address, placed_at, changed_at, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,now(),now())
           ON CONFLICT (shop, external_id) DO UPDATE SET
             shop_id = COALESCE(EXCLUDED.shop_id, marketplace_orders.shop_id),
             status = EXCLUDED.status, items_count = EXCLUDED.items_count, total = EXCLUDED.total, shipping_fee = EXCLUDED.shipping_fee,
             payment_method = EXCLUDED.payment_method, customer_name = EXCLUDED.customer_name, phone = EXCLUDED.phone,
             city = EXCLUDED.city, address = EXCLUDED.address, changed_at = EXCLUDED.changed_at, updated_at = now()
           RETURNING id`,
          [createId(), o.shop, target.shopId, o.externalId, o.status, o.itemsCount, o.total, o.shippingFee, o.paymentMethod,
            o.customerName, o.phone, o.city, o.address, o.placedAt, o.changedAt])).rows[0]
        for (const i of itemsByOrder.get(o.externalId) ?? []) {
          await db.query(
            `INSERT INTO marketplace_order_items (id, order_id, external_item_id, name, sku, variation, image, item_price, paid_price,
                                                  status, tracking_code, cancel_reason, product_url)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
             ON CONFLICT (order_id, external_item_id) DO UPDATE SET
               status = EXCLUDED.status, paid_price = EXCLUDED.paid_price, tracking_code = EXCLUDED.tracking_code,
               cancel_reason = EXCLUDED.cancel_reason, variation = EXCLUDED.variation`,
            [createId(), row.id, i.externalItemId, i.name, i.sku, i.variation, i.image, i.itemPrice, i.paidPrice,
              i.status, i.trackingCode, i.cancelReason, i.productUrl])
        }
        await db.query('COMMIT')
      } catch (err) {
        await db.query('ROLLBACK')
        throw err
      }
    }
    await saveCursor(target, fetchedAt)
    // Alerts go to the platform owner's WhatsApp, so only for the platform's own shops.
    if (alerts.length && controls.ordersAlert && target.isPlatform) await notify(alertText(target.name, alerts, itemsByOrder))
  }
  return { seen: mapped.length, fresh: fresh.length, updated: changed.length - fresh.length, alerts: target.isPlatform ? alerts.length : 0, firstRun }
}

let exitCode = 0
const lines = [`Daraz orders ${DRY_RUN ? '(dry run) ' : ''}${stamp()} UTC`]
let changes = 0
let shops = []
try {
  shops = await targets()
} catch (err) {
  exitCode = 1
  lines.push(`could not list shops: ${err.message.slice(0, 200)}`)
  if (!DRY_RUN) await recordRun(db, { job: 'orders', status: 'FAILED', summary: lines.join('\n'), startedAt })
}
if (!shops.length && !exitCode) lines.push('no connected shops')

// A shop that needs re-authorizing has dropped out of the list above. Say so on every run, and
// fail the run for the platform's own shops, or it would look healthy while orders stop arriving.
try {
  const stuck = await listReauthShops(db)
  const waiting = reauthReport(stuck)
  lines.push(...waiting.lines)
  if (waiting.failed) exitCode = 1
  // Recorded each run, as a failing shop was before shops had connections: the admin Daraz page
  // must not show the orders job as healthy.
  if (!DRY_RUN) {
    for (const [i, s] of stuck.entries()) {
      if (s.isPlatform) await recordRun(db, { job: 'orders', status: 'FAILED', summary: waiting.lines[i], startedAt, shopId: s.shopId })
    }
  }
} catch (err) {
  if (err.code !== '42P01') { exitCode = 1; lines.push(`could not check for shops needing re-authorization: ${err.message.slice(0, 160)}`) }
}

for (const target of shops) {
  const shopStarted = new Date()
  let line
  let failed = false
  let shopChanges = 0
  try {
    const r = await syncShop(target)
    shopChanges = r.fresh + r.updated
    line = `${target.name}: ${r.fresh} new, ${r.updated} updated${r.firstRun ? ' (first run, no alerts)' : target.isPlatform ? `, ${r.alerts} alerted` : ''}`
  } catch (err) {
    failed = true
    exitCode = 1
    line = `${target.name}: FAILED ${err.message.slice(0, 200)}`
  }
  changes += shopChanges
  lines.push(line)
  // One row per shop, and only for runs that matter: every-15-minute quiet rows would bury them.
  if (!DRY_RUN && (failed || shopChanges)) {
    await recordRun(db, { job: 'orders', status: failed ? 'FAILED' : 'OK', changes: shopChanges, summary: line, startedAt: shopStarted, shopId: target.shopId })
  }
}
console.log(lines.join(' | '))
if (!DRY_RUN && !exitCode && !changes) {
  await db.query(
    `INSERT INTO app_settings (key, value, updated_at) VALUES ('daraz.orders.lastQuietRun', $1, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [new Date().toISOString()])
}
await db.end()
process.exit(exitCode)
