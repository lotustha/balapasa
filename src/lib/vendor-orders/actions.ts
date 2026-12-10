import 'server-only'
import { revalidatePath } from 'next/cache'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { txDb } from '@/lib/pg-adapter'
import { recordShopOrder, releaseShopOrder } from '@/lib/catalog/shop-day'
import { getSellingSettings, getSellingTexts, getWorkingHolidays } from './settings'
import {
  transition, statusFor, due, handOverBy, needsCourierCancel, checkShipment, TIMELINE_TEXT, WITH_COURIER, REASON_TEXT,
  type Action, type Actor, type Stage,
} from './lifecycle'
import { sendVendorOrderNotices, sendAcceptReminders, type VendorChange } from './notices'
import { parseTerms, packageDelivery } from './delivery-terms'
import { partnerName } from '@/lib/print/label-partner'
import { moveCredit as moveCreditJs } from '../../../scripts/vendor/credit-sql.mjs'
import { addWorkingHours, addWorkingDays, workingHoursBetween } from '../../../scripts/vendor/working-time.mjs'

// Every stage change of a vendor order, one transaction each. transition() (lifecycle.ts) decides;
// this file applies it: the two rows, the ledger, the stock, the timeline row, then the day count,
// the storefront rebuild and the notices. It branches on the order alone: no switch is read here,
// so an order that exists keeps moving with "Vendor checkout" off and in legacy mode.
//
// Never for a vendor order: the house helpers that alert staff or mail the admin (a test reads
// this file for their names). A timeline comment comes from TIMELINE_TEXT only: anyone holding
// the order code reads it. Notes go to cancel_note and admin_note.

const wt = { addWorkingHours, addWorkingDays, workingHoursBetween }
/** A checkout may hold the same credit account row for up to 20 s; Prisma's 5 s default would fail behind it. */
const TX_OPTIONS = { timeout: 20_000, maxWait: 10_000 }
const ENDED: Stage[] = ['DELIVERED', 'RETURNED', 'CANCELLED']
const OPEN: Stage[] = ['NEW', 'ACCEPTED', 'PACKED', 'HANDED_OVER']

const NOT_FOUND = 'Order not found'
const UNREACHABLE_TEXT = 'The courier could not be reached. Please try again in a few minutes.'
const LEDGER_TEXT = 'This change could not be recorded in the credit ledger. It is listed for Bala Pasa to check.'

type Db = { query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> }
type MoveResult = { ok: false; reason: string } | { ok: true; crossed: 'closed' | 'reopened' | null }
const moveCredit = moveCreditJs as unknown as (db: Db, m: {
  vendorId: string; shopId: string | null; kind: 'COMMISSION_CHARGE' | 'HOLD_RELEASE' | 'LATE_CHARGE'; amountPaisa: number
  floorPaisa: number; refType: string; refId: string; actorId: string | null
}) => Promise<MoveResult>

export type ActBy = {
  actor: Actor; profileId: string | null; shopIds?: string[]; reason?: string; note?: string; at?: Date
  fault?: string; evidence?: 'COURIER' | 'MANUAL'
}
export type ActResult = { ok: true; stage: Stage; changed: boolean } | { ok: false; status: 400 | 404 | 409 | 503; error: string }

type CourierCancel = (orderId: string) => Promise<'cancelled' | 'collected' | 'unreachable' | 'none'>
// Phase A has no courier bookings, so no order can need one cancelled. Task 22 registers the real one.
let courierCanceller: CourierCancel = async () => 'none'

/** Registers the function that asks a booked courier to cancel, outside any transaction. */
export function setCourierCanceller(fn: CourierCancel): void {
  courierCanceller = fn
}

class Refused extends Error {
  constructor(public status: 400 | 404 | 409, message: string) { super(message) }
}
class LedgerRefused extends Error {
  constructor(public reason: string) { super(`ledger refused: ${reason}`) }
}

const SOURCE: Record<Actor, string> = {
  customer: 'SYSTEM', owner: 'SELLER', manager: 'SELLER', packer: 'SELLER', courier: 'SYSTEM', system: 'SYSTEM', admin: 'ADMIN',
}

interface LockedOrder {
  order_id: string; shop_id: string; vendor_id: string; stage: Stage; settlement: string; commission_paisa: number
  late: boolean; review_reason: string | null; buyer_key: string | null; handed_over_at: Date | null; closed_at: Date | null
  admin_note: string | null
}
interface LiveShipment { provider: string; evidence: string; carrier_key: string | null; tracking_id: string }

async function liveShipment(db: Prisma.TransactionClient | typeof prisma, orderId: string): Promise<LiveShipment | null> {
  const rows = await db.$queryRaw<LiveShipment[]>`
    SELECT provider, evidence, carrier_key, tracking_id FROM shipments
     WHERE order_id = ${orderId} AND cancelled_at IS NULL
     ORDER BY booked_at DESC LIMIT 1`
  return rows[0] ?? null
}

/** Puts an order's units back: product and variant, with RETURN inventory rows. */
async function restock(tx: Prisma.TransactionClient, orderId: string, code: string): Promise<void> {
  const items = await tx.orderItem.findMany({ where: { orderId }, select: { productId: true, variantId: true, quantity: true } })
  for (const it of items) {
    const rows = await tx.$queryRaw<{ stock: number; track_inventory: boolean }[]>`
      UPDATE products SET stock = CASE WHEN track_inventory THEN stock + ${it.quantity} ELSE stock END, updated_at = NOW()
       WHERE id = ${it.productId}
      RETURNING stock, track_inventory`
    if (it.variantId) {
      await tx.$executeRaw`UPDATE product_variants SET stock = stock + ${it.quantity} WHERE id = ${it.variantId} AND product_id = ${it.productId}`
    }
    if (rows[0]?.track_inventory) {
      await tx.inventoryLog.create({
        data: { productId: it.productId, type: 'RETURN', quantity: it.quantity, stockAfter: rows[0].stock, referenceId: orderId, note: `Website order ${code} back in stock` },
      })
    }
  }
}

/** Takes an order's units down again (a late delivery the admin confirmed), skipped where stock is short. */
async function unstock(tx: Prisma.TransactionClient, orderId: string, code: string): Promise<void> {
  const items = await tx.orderItem.findMany({ where: { orderId }, select: { productId: true, variantId: true, quantity: true } })
  for (const it of items) {
    const rows = await tx.$queryRaw<{ stock: number; track_inventory: boolean }[]>`
      UPDATE products SET stock = CASE WHEN track_inventory THEN stock - ${it.quantity} ELSE stock END, updated_at = NOW()
       WHERE id = ${it.productId} AND (track_inventory = false OR stock >= ${it.quantity})
      RETURNING stock, track_inventory`
    if (it.variantId) {
      await tx.$executeRaw`UPDATE product_variants SET stock = stock - ${it.quantity}
        WHERE id = ${it.variantId} AND product_id = ${it.productId} AND stock >= ${it.quantity}`
    }
    if (rows[0]?.track_inventory) {
      await tx.inventoryLog.create({
        data: { productId: it.productId, type: 'SALE', quantity: -it.quantity, stockAfter: rows[0].stock, referenceId: orderId, note: `Website order ${code} delivered late` },
      })
    }
  }
}

function changeOf(stage: Stage, cancelledBy: string | null): VendorChange | null {
  switch (stage) {
    case 'ACCEPTED': return 'accepted'
    case 'HANDED_OVER': return 'handed-over'
    case 'DELIVERED': return 'delivered'
    case 'RETURNED': return 'returned'
    case 'CANCELLED':
      return cancelledBy === 'CUSTOMER' ? 'cancelled-by-customer' : cancelledBy === 'SELLER' ? 'cancelled-by-seller'
        : cancelledBy === 'ADMIN' ? 'cancelled-by-admin' : 'cancelled-by-system'
    default: return null
  }
}

const rebuild = () => { try { revalidatePath('/', 'layout') } catch { /* outside a request */ } }

/**
 * One stage change. A cancel of an order with a live courier booking asks the courier first,
 * outside any transaction; then one transaction locks the vendor order, applies transition(),
 * moves the credit (any refusal but 'duplicate' rolls back), the stock and the timeline. A repeat
 * answers changed: false and writes nothing.
 */
export async function actOnVendorOrder(orderId: string, action: Action, by: ActBy): Promise<ActResult> {
  const at = by.at ?? new Date()

  const quick = await prisma.$queryRaw<{ shop_id: string; stage: Stage; live: boolean }[]>`
    SELECT vo.shop_id, vo.stage,
           EXISTS (SELECT 1 FROM shipments s WHERE s.order_id = vo.order_id AND s.provider <> 'MANUAL' AND s.cancelled_at IS NULL) AS live
      FROM vendor_orders vo WHERE vo.order_id = ${orderId}`
  const q = quick[0]
  if (!q || (by.shopIds && !by.shopIds.includes(q.shop_id))) return { ok: false, status: 404, error: NOT_FOUND }

  if (needsCourierCancel({ stage: q.stage, hasLiveCourierShipment: q.live }, action)) {
    const answer = await courierCanceller(orderId).catch(() => 'unreachable' as const)
    if (answer === 'unreachable') return { ok: false, status: 503, error: UNREACHABLE_TEXT }
    if (answer === 'collected') {
      // The parcel is with the courier: it is handed over, never cancelled blind.
      await actOnVendorOrder(orderId, 'courier-pickup', { actor: 'courier', profileId: null, at })
      return { ok: false, status: 409, error: WITH_COURIER }
    }
  }

  const [settings, texts, holidays] = await Promise.all([getSellingSettings(), getSellingTexts(), getWorkingHolidays()])
  const floorPaisa = settings.floorRs * 100
  let adminName: string | null = null
  if (by.actor === 'admin' && by.note && by.profileId) {
    adminName = (await prisma.profile.findUnique({ where: { id: by.profileId }, select: { name: true } }).catch(() => null))?.name ?? null
  }

  let done: {
    stage: Stage; changed: boolean; count: 'record' | 'release' | null; crossed: string | null; locked: LockedOrder
    cancelledBy: string | null; cancelReason: string | null; shipment: LiveShipment | null
  }
  try {
    done = await prisma.$transaction(async tx => {
      const rows = await tx.$queryRaw<LockedOrder[]>`
        SELECT order_id, shop_id, vendor_id, stage, settlement, commission_paisa, late, review_reason, buyer_key,
               handed_over_at, closed_at, admin_note
          FROM vendor_orders WHERE order_id = ${orderId} FOR UPDATE`
      const o = rows[0]
      if (!o || (by.shopIds && !by.shopIds.includes(o.shop_id))) throw new Refused(404, NOT_FOUND)
      const shipment = await liveShipment(tx, orderId)
      const evidence = (shipment?.evidence ?? null) as 'COURIER' | 'MANUAL' | null
      const t = transition(
        { stage: o.stage, settlement: o.settlement, hasShipment: !!shipment, evidence, late: o.late, reviewReason: o.review_reason },
        action, by.actor, by.reason, by.fault,
      )
      if (!t.ok) {
        if (t.same) return { stage: o.stage, changed: false, count: null, crossed: null, locked: o, cancelledBy: null, cancelReason: null, shipment }
        throw new Refused(t.error === REASON_TEXT ? 400 : 409, t.error)
      }

      const order = await tx.order.findUnique({ where: { id: orderId }, select: { orderCode: true } })
      const code = order?.orderCode ?? orderId.slice(0, 8).toUpperCase()
      const moved = t.stage !== o.stage
      const cancelReason = t.cancelledBy === 'SYSTEM'
        ? (action === 'accept-timeout' ? 'ACCEPT_TIMEOUT' : 'HANDOVER_TIMEOUT')
        : t.cancelledBy ? (by.reason ?? null) : null

      const data: Prisma.VendorOrderUpdateInput = { stage: t.stage, settlement: t.settlement }
      if (moved) {
        if (t.stage === 'ACCEPTED') {
          data.acceptedAt = at
          data.handOverBy = handOverBy(at, { handoverDays: settings.handoverDays, holidays }, wt)
        }
        if (t.stage === 'PACKED') data.packedAt = at
        if (t.stage === 'HANDED_OVER') data.handedOverAt = at
        if ((t.stage === 'DELIVERED' || t.stage === 'RETURNED') && !o.handed_over_at && o.stage !== 'CANCELLED' && o.stage !== 'RETURNED') data.handedOverAt = at
        if (t.stage === 'DELIVERED') data.deliveredAt = at
        if (t.stage === 'RETURNED') data.returnedAt = at
        if (t.stage === 'CANCELLED') data.cancelledAt = at
        if (ENDED.includes(t.stage) && !o.closed_at) data.closedAt = at
      }
      if (t.cancelledBy) { data.cancelledBy = t.cancelledBy; data.cancelReason = cancelReason }
      if (by.note && (by.actor === 'owner' || by.actor === 'manager') && t.cancelledBy === 'SELLER') data.cancelNote = by.note.slice(0, 500)
      if (by.note && by.actor === 'admin') {
        const line = `[${at.toISOString().slice(0, 16).replace('T', ' ')} ${adminName ?? 'admin'}] ${by.note.slice(0, 1000)}`
        data.adminNote = o.admin_note ? `${o.admin_note}\n${line}` : line
      }
      if (t.fault) data.returnFault = t.fault
      if (t.reviewReason !== undefined) { data.reviewReason = t.reviewReason; data.reviewSince = t.reviewReason ? at : null }
      await tx.vendorOrder.update({ where: { orderId }, data })
      // any-order: this is the vendor order the transaction locked
      await tx.order.update({
        where: { id: orderId },
        data: { status: statusFor(t.stage), ...(t.stage === 'DELIVERED' ? { paymentStatus: 'PAID' } : {}) },
      })

      let crossed: string | null = null
      if (t.ledger && Number(o.commission_paisa) > 0) {
        const r = await moveCredit(txDb(tx), {
          vendorId: o.vendor_id, shopId: o.shop_id, kind: t.ledger, amountPaisa: Number(o.commission_paisa), floorPaisa,
          refType: 'ORDER', refId: orderId, actorId: by.profileId,
        })
        if (!r.ok && r.reason !== 'duplicate') throw new LedgerRefused(r.reason)
        if (r.ok) crossed = r.crossed
      }
      if (t.restock) await restock(tx, orderId, code)
      if (t.unstock) await unstock(tx, orderId, code)

      await tx.orderStatusLog.create({
        data: { orderId, source: by.actor === 'courier' && shipment ? shipment.provider : SOURCE[by.actor], rawStatus: t.raw, mappedStatus: statusFor(t.stage), comment: TIMELINE_TEXT[t.raw] },
      })
      return { stage: t.stage, changed: true, count: t.count, crossed, locked: o, cancelledBy: t.cancelledBy, cancelReason, shipment }
    }, TX_OPTIONS)
  } catch (e) {
    if (e instanceof Refused) return { ok: false, status: e.status, error: e.message }
    if (e instanceof LedgerRefused) {
      // After the rollback: the stage did not move. One row for the admin's order page.
      await prisma.orderStatusLog.create({
        data: { orderId, source: 'SYSTEM', rawStatus: 'ledger_refused', comment: TIMELINE_TEXT.ledger_refused, payload: { reason: e.reason, action } },
      }).catch(() => {})
      return { ok: false, status: 409, error: LEDGER_TEXT }
    }
    throw e
  }

  if (!done.changed) return { ok: true, stage: done.stage, changed: false }

  // The shop's day, then the storefront when the shop's state may have changed.
  let refresh = done.crossed !== null
  try {
    if (done.count === 'record') {
      const r = await recordShopOrder(done.locked.shop_id, orderId, { buyerKey: done.locked.buyer_key, at })
      if (r.reached) refresh = true
    } else if (done.count === 'release') {
      if (await releaseShopOrder(done.locked.shop_id, orderId, at)) refresh = true
    }
  } catch (e) {
    console.warn('[vendor-orders] day count failed (non-fatal):', e)
  }
  if (refresh) rebuild()

  const change = done.stage !== done.locked.stage ? changeOf(done.stage, done.cancelledBy) : null
  if (change) void notify(orderId, change, done.cancelReason, done.shipment, texts.couriers)
  return { ok: true, stage: done.stage, changed: true }
}

async function notify(orderId: string, change: VendorChange, cancelReason: string | null, shipment: LiveShipment | null, couriers: { key: string; name: string }[]): Promise<void> {
  try {
    // any-order: the vendor order that just changed, for its own customer's notice
    const o = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, orderCode: true, name: true, email: true, phone: true, shopId: true } })
    if (!o?.shopId) return
    const shop = await prisma.shop.findUnique({ where: { id: o.shopId }, select: { name: true, logo: true } })
    const courier = shipment
      ? {
          // A typed courier (OTHER) is not named: carrier_name is the seller's free text and is
          // never shown to a customer (schema), so only the admin's courier list names one.
          name: shipment.provider === 'MANUAL'
            ? couriers.find(c => c.key === shipment.carrier_key)?.name ?? "the seller's courier"
            : partnerName(shipment.provider) ?? "the seller's courier",
          trackingId: shipment.tracking_id,
        }
      : null
    await sendVendorOrderNotices(change, { ...o, shopId: o.shopId, shopName: shop?.name ?? 'The seller', shopLogo: shop?.logo ?? null, cancelReason, courier })
  } catch (e) {
    console.warn('[vendor-orders] notices failed (non-fatal):', e)
  }
}

/**
 * What the clock says for one order, applied: the reminder (once), the late flag, or a stage
 * change. Used lazily by the package route and the vendor's list, and by the tick, so an order
 * whose deadline passed reads as it now is even when the cron has stalled. Answers what it did, or
 * null when nothing changed (nothing due, a repeat, a courier that could not be reached), so the
 * tick can count.
 */
export type DueAction = NonNullable<ReturnType<typeof due>>

export async function applyDue(orderId: string, now: Date = new Date()): Promise<DueAction | null> {
  const rows = await prisma.$queryRaw<{
    stage: Stage; settlement: string; review_reason: string | null; accept_by: Date; reminded_at: Date | null; created_at: Date
    accepted_at: Date | null; hand_over_by: Date | null; handed_over_at: Date | null; late: boolean; evidence: string | null
    last_event_at: Date | null; shop_id: string; order_code: string | null; shop_name: string | null
  }[]>`
    SELECT vo.stage, vo.settlement, vo.review_reason, vo.accept_by, vo.reminded_at, vo.created_at, vo.accepted_at,
           vo.hand_over_by, vo.handed_over_at, vo.late, vo.shop_id, o.order_code, s.name AS shop_name,
           (SELECT sh.evidence FROM shipments sh WHERE sh.order_id = vo.order_id AND sh.cancelled_at IS NULL ORDER BY sh.booked_at DESC LIMIT 1) AS evidence,
           (SELECT max(sh.last_event_at) FROM shipments sh WHERE sh.order_id = vo.order_id) AS last_event_at
      FROM vendor_orders vo
      JOIN orders o ON o.id = vo.order_id
      LEFT JOIN shops s ON s.id = vo.shop_id
     WHERE vo.order_id = ${orderId}`
  const r = rows[0]
  if (!r || !OPEN.includes(r.stage)) return null
  const [settings, holidays] = await Promise.all([getSellingSettings(), getWorkingHolidays()])
  const what = due({
    stage: r.stage, settlement: r.settlement, reviewReason: r.review_reason, acceptBy: r.accept_by, remindedAt: r.reminded_at,
    placedAt: r.created_at, acceptedAt: r.accepted_at, handOverBy: r.hand_over_by, handedOverAt: r.handed_over_at,
    lastCourierEventAt: r.last_event_at, evidence: r.evidence, late: r.late,
  }, now, { ...settings, holidays }, wt)
  if (!what) return null
  if (what === 'remind') {
    const n = await prisma.$executeRaw`
      UPDATE vendor_orders SET reminded_at = ${now}, updated_at = ${now}
       WHERE order_id = ${orderId} AND stage = 'NEW' AND reminded_at IS NULL`
    if (n > 0) void sendAcceptReminders({ shopId: r.shop_id, shopName: r.shop_name ?? 'Your shop', orderCode: r.order_code, acceptBy: r.accept_by })
    return n > 0 ? what : null
  }
  if (what === 'late') {
    const n = await prisma.$executeRaw`
      UPDATE vendor_orders SET late = TRUE, updated_at = ${now}
       WHERE order_id = ${orderId} AND stage IN ('ACCEPTED', 'PACKED') AND NOT late`
    return n > 0 ? what : null
  }
  const done = await actOnVendorOrder(orderId, what, { actor: 'system', profileId: null, at: now })
  return done.ok && done.changed ? what : null
}

/**
 * A hand-entered shipment, in ACCEPTED or PACKED: a listed courier or OTHER with its name, and the
 * tracking number. It replaces an earlier hand-entered one. There is no link field.
 */
export async function setShipment(
  orderId: string, input: { carrier: string; carrierName?: string; trackingId: string }, by: { profileId: string; shopIds: string[] },
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const texts = await getSellingTexts()
  const checked = checkShipment(input, texts.couriers)
  if ('error' in checked) return { ok: false, status: 400, error: checked.error }
  try {
    await prisma.$transaction(async tx => {
      const rows = await tx.$queryRaw<{ shop_id: string; stage: Stage }[]>`
        SELECT shop_id, stage FROM vendor_orders WHERE order_id = ${orderId} FOR UPDATE`
      const o = rows[0]
      if (!o || !by.shopIds.includes(o.shop_id)) throw new Refused(404, NOT_FOUND)
      if (o.stage !== 'ACCEPTED' && o.stage !== 'PACKED') throw new Refused(409, 'Tracking can be entered only before the order is handed over.')
      const current = await liveShipment(tx, orderId)
      if (current && current.provider !== 'MANUAL') throw new Refused(409, 'This order has a courier booking.')
      // any-order: the vendor order locked above, for its cash amount
      const order = await tx.order.findUnique({ where: { id: orderId }, select: { codAmount: true, total: true } })
      const fields = { carrierKey: checked.carrierKey, carrierName: checked.carrierName, trackingId: checked.trackingId }
      if (current) {
        await tx.shipment.updateMany({ where: { orderId, provider: 'MANUAL', cancelledAt: null }, data: { ...fields, bookedAt: new Date() } })
      } else {
        await tx.shipment.create({
          data: { orderId, shopId: o.shop_id, provider: 'MANUAL', evidence: 'MANUAL', codAmount: order?.codAmount ?? order?.total ?? 0, ...fields },
        })
      }
      await tx.vendorOrder.update({ where: { orderId }, data: { evidence: 'MANUAL' } })
      await tx.orderStatusLog.create({
        data: { orderId, source: 'SELLER', rawStatus: 'shipment_entered', comment: TIMELINE_TEXT.shipment_entered },
      })
    }, TX_OPTIONS)
  } catch (e) {
    if (e instanceof Refused) return { ok: false, status: e.status, error: e.message }
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      return { ok: false, status: 409, error: 'That tracking number is already entered for another order of this shop.' }
    }
    throw e
  }
  return { ok: true }
}

/** The seller notes that the unit sold here was taken down on Daraz too. */
export async function markDarazStock(orderId: string, by: { profileId: string; shopIds: string[] }): Promise<boolean> {
  const rows = await prisma.$queryRaw<{ order_id: string }[]>`
    UPDATE vendor_orders SET daraz_stock_at = COALESCE(daraz_stock_at, ${new Date()}), updated_at = ${new Date()}
     WHERE order_id = ${orderId} AND shop_id = ANY(${by.shopIds}::text[])
    RETURNING order_id`
  return rows.length > 0
}

/** For a suspension: an admin cancel of every NEW, ACCEPTED and PACKED order of the vendor. */
export async function cancelOpenOrdersOfVendor(vendorId: string, adminId: string, note: string): Promise<{ cancelled: number; left: number }> {
  const open = await prisma.vendorOrder.findMany({
    where: { vendorId, stage: { in: ['NEW', 'ACCEPTED', 'PACKED'] } }, select: { orderId: true }, orderBy: { createdAt: 'asc' },
  })
  let cancelled = 0
  for (const { orderId } of open) {
    const r = await actOnVendorOrder(orderId, 'admin-cancel', { actor: 'admin', profileId: adminId, note }).catch(() => null)
    if (r?.ok && r.stage === 'CANCELLED') cancelled++
  }
  return { cancelled, left: open.length - cancelled }
}

/** Vendor orders of the shop in NEW, ACCEPTED, PACKED or HANDED_OVER. */
export async function openOrderCount(shopId: string): Promise<number> {
  return prisma.vendorOrder.count({ where: { shopId, stage: { in: OPEN } } })
}

export const ADDRESS_COSTS_MORE = 'Delivery to that address costs a different amount. Cancel this order and place it again.'

/**
 * The customer's new address for a vendor order: only while NEW or ACCEPTED with no shipment, and
 * only when the shop delivers there for the charge already stored. The timeline row says that the
 * address changed, never what it is.
 */
export async function updateVendorAddress(
  orderId: string,
  fields: { address: string; city: string; house: string | null; road: string | null; lat: number | null; lng: number | null },
  dest: { district: string | null; city: string | null },
): Promise<{ ok: true; order: { id: string; address: string; city: string } } | { ok: false; status: 409 | 404; error: string }> {
  const settings = await getSellingSettings()
  try {
    const order = await prisma.$transaction(async tx => {
      const rows = await tx.$queryRaw<{ stage: Stage; shop_id: string }[]>`
        SELECT stage, shop_id FROM vendor_orders WHERE order_id = ${orderId} FOR UPDATE`
      const o = rows[0]
      if (!o) throw new Refused(404, NOT_FOUND)
      if (o.stage !== 'NEW' && o.stage !== 'ACCEPTED') throw new Refused(409, 'The seller has already packed this order. Contact the seller to change the address.')
      if (await liveShipment(tx, orderId)) throw new Refused(409, 'This order already has a tracking number. Contact the seller to change the address.')
      // any-order: the vendor order locked above
      const current = await tx.order.findUnique({ where: { id: orderId }, select: { subtotal: true, deliveryCharge: true } })
      const shop = await tx.shop.findUnique({
        where: { id: o.shop_id },
        select: { pickupDistrict: true, deliveryLocal: true, deliveryElsewhere: true, freeDeliveryOver: true, deliversTo: true, deliveryExcluded: true },
      })
      const parsed = shop ? parseTerms({
        deliveryLocal: shop.deliveryLocal, deliveryElsewhere: shop.deliveryElsewhere, freeDeliveryOver: shop.freeDeliveryOver,
        deliversTo: shop.deliversTo, excluded: shop.deliveryExcluded,
      }, settings.deliveryMaxRs) : null
      const terms = parsed && 'terms' in parsed ? parsed.terms : null
      const d = terms && shop?.pickupDistrict && current ? packageDelivery(terms, shop.pickupDistrict, dest, current.subtotal) : null
      if (!d || d.refused || d.charge !== current?.deliveryCharge) throw new Refused(409, ADDRESS_COSTS_MORE)
      // any-order: the vendor order locked above
      const updated = await tx.order.update({ where: { id: orderId }, data: fields, select: { id: true, address: true, city: true } })
      await tx.orderStatusLog.create({ data: { orderId, source: 'SYSTEM', rawStatus: 'address_changed', comment: TIMELINE_TEXT.address_changed } })
      return updated
    }, TX_OPTIONS)
    return { ok: true, order }
  } catch (e) {
    if (e instanceof Refused) return { ok: false, status: e.status === 404 ? 404 : 409, error: e.message }
    throw e
  }
}
