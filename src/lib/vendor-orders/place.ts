import 'server-only'
import { createHash, randomBytes } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { prismaDb, txDb } from '@/lib/pg-adapter'
import { buyerKeyOf, type ShopScope } from '@/lib/catalog/shop-state'
import type { PricedLine } from '@/lib/order-pricing'
import { getEnabledPaymentMethods } from '@/lib/payment-methods-server'
import { getSellingSettings, getWorkingHolidays, loadRates } from './settings'
import { orderCommission, type CommissionDetail } from './commission'
import {
  planSplit, numbered, samePackages, validCheckoutKey, vendorOrderPrefix, vendorOrderCode, vendorOrderId,
  cartHash, phoneDigits, replayOf, type Split, type PlacedPackage, type ReplayRow,
} from './split'
import { parseTerms, packageDelivery, noDeliveryLine } from './delivery-terms'
import { saveGuestAccount } from './guest-account'
import { sendPackagesPlacedMail, notifyShopsOfNewOrders } from './notices'
import { moveCredit as moveCreditJs, assertOpen } from '../../../scripts/vendor/credit-sql.mjs'
import { addWorkingHours } from '../../../scripts/vendor/working-time.mjs'

// Placing a checkout's seller packages. POST /api/orders calls in here only when a seller line
// exists: a house-only cart never reaches this file. Seller-only checkouts are placed here end to
// end (placeVendorOnly); in a mixed checkout the house handler runs as it always has and calls
// lockCheckout as its transaction's first statement, writeVendorPackages after the house order,
// and afterVendorPackages after the transaction.
//
// A repeat is refused by the database, in three layers: findReplay before pricing; under the
// transaction's advisory lock on the key, findReplay again (lockCheckout); and order ids derived
// from the key, so the primary key and the hold's ledger key collide as a backstop.

export type { PlacedPackage } from './split'

/** One buyer may have at most this many unaccepted orders with one shop. */
export const BUYER_OPEN_CAP = 2
/** A seller order's code prefix starts with this, then 'S' and the shop's slug (vendorOrderPrefix). */
const CODE_BASE = 'BP'
const TX_OPTIONS = { timeout: 20_000, maxWait: 5_000 }

export const CHECKOUT_KEY_REUSED_TEXT = 'This checkout was already placed. Reload the page to start again.'
const PACKAGES_CHANGED_TEXT = 'The delivery or totals of your order have changed. Please review your order and place it again.'
const RELOAD_TEXT = 'This checkout needs to be reloaded. Please refresh the page and try again.'

export class ShopRefusal extends Error {
  constructor(public code: 'SHOP_NOT_TAKING_ORDERS' | 'BUYER_OPEN_ORDERS' | 'STOCK', public shopName: string, message: string) {
    super(message)
  }
}

/** Thrown inside the transaction: roll everything back and answer with the first request's orders. */
export class CheckoutReplay extends Error {
  constructor(public checkoutId: string, public digits = '', public hash = '') {
    super('checkout already placed')
  }
}

/** Thrown inside the transaction when the key was used by another phone or another cart. */
export class CheckoutKeyReused extends Error {
  constructor() { super(CHECKOUT_KEY_REUSED_TEXT) }
}

const notTaking = (shop: string) => `${shop} is not taking orders right now. Please remove its items and try again.`
const buyerOpen = (shop: string) => `You already have two orders waiting with ${shop}. You can order again once it accepts them.`

export interface OrderContact {
  name: string
  phone: string
  email: string | null
  address: string
  house: string | null
  road: string | null
  city: string
  lat: number | null
  lng: number | null
  deliveryNote: string | null
  province: string | null
  district: string | null
  municipality: string | null
  ward: string | null
  street: string | null
  tole: string | null
  landmark: string | null
}

export interface PlannedPackage {
  orderId: string
  shopId: string
  shopName: string
  shopSlug: string
  vendorId: string
  dailyOrderLimit: number | null
  packageNo: number
  packageCount: number
  lines: PricedLine[]
  subtotal: number
  deliveryCharge: number
  total: number
  commission: { basePaisa: number; commissionPaisa: number; detail: CommissionDetail[] }
}

export interface VendorPlan {
  checkoutId: string
  cartHash: string
  packageCount: number
  packages: PlannedPackage[]
  buyerKey: string | null
  buyerNew: boolean
  userId: string | null
  contact: OrderContact
  floorPaisa: number
  acceptBy: Date
}

/** What writeVendorPackages placed, with what the follow-up needs and the answer does not carry. */
type Written = PlacedPackage & { shopSlug: string; closedShop: boolean }

const sha256Hex = (s: string) => createHash('sha256').update(s).digest('hex')
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null)

/** The cart's lines as the client sent them, for the cart hash. Needs no pricing. */
function rawLines(items: unknown): { id: string; variantId: string | null; quantity: number; offerId?: string }[] {
  if (!Array.isArray(items)) return []
  return items.map((l: { id?: unknown; variantId?: unknown; quantity?: unknown; offerId?: unknown }) => ({
    id: String(l?.id ?? ''),
    variantId: typeof l?.variantId === 'string' && l.variantId ? l.variantId : null,
    quantity: Number(l?.quantity),
    // A store offer's line only: every other line hashes as it did before offers.
    ...(typeof l?.offerId === 'string' && l.offerId ? { offerId: l.offerId } : {}),
  }))
}

/** The hash a request would store, from its own body. */
export function requestHash(body: Record<string, unknown>): { digits: string; hash: string } {
  const digits = phoneDigits(body.phone)
  return { digits, hash: cartHash(rawLines(body.items), digits, sha256Hex) }
}

type Db = { query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> }

// credit-sql.mjs is plain JavaScript; its answer, typed for this file.
type MoveResult = { ok: false; reason: string } | { ok: true; crossed: 'closed' | 'reopened' | null }
const moveCredit = moveCreditJs as unknown as (db: Db, m: {
  vendorId: string; shopId: string | null; kind: 'COMMISSION_HOLD'; amountPaisa: number; floorPaisa: number; refType: string; refId: string
}) => Promise<MoveResult>

/**
 * What a checkout key already placed: one indexed read on checkout_id. A house-only checkout
 * never stores a checkout id, so for it this always misses.
 */
export async function findReplay(db: Db, key: string, digits: string, hash: string):
  Promise<null | { placed: PlacedPackage[] } | { reused: true }> {
  const { rows } = await db.query(
    `SELECT o.id, o.order_code, o.shop_id, s.name AS shop_name, o.package_no, o.package_count,
            o.delivery_charge, o.total, o.phone, v.cart_hash
       FROM orders o
       LEFT JOIN vendor_orders v ON v.order_id = o.id
       LEFT JOIN shops s ON s.id = o.shop_id
      WHERE o.checkout_id = $1
      ORDER BY o.package_no`, [key])
  return replayOf(rows as unknown as ReplayRow[], digits, hash)
}

const answerOrders = (placed: PlacedPackage[]) => placed.map(p => ({
  orderId: p.orderId, orderCode: p.orderCode, shopId: p.shopId, shopName: p.shopName,
  packageNo: p.packageNo, packageCount: p.packageCount, deliveryCharge: p.deliveryCharge, total: p.total,
}))

/** 201, the same shape as a first answer. */
export function replayResponse(placed: PlacedPackage[], checkoutId?: string): Response {
  const first = placed[0]
  return Response.json({
    orderId: first?.orderId ?? null,
    orderCode: first?.orderCode ?? null,
    status: 'success',
    magicLinkToken: null,
    ...(checkoutId ? { checkoutId } : {}),
    orders: answerOrders(placed),
  }, { status: 201 })
}

export const keyReusedResponse = () =>
  Response.json({ error: CHECKOUT_KEY_REUSED_TEXT, code: 'CHECKOUT_KEY_REUSED' }, { status: 409 })

/**
 * The route's first statement after the body is parsed, for a body with split: 1 and a valid
 * key: the first request's answer, a 409 for a reused key, or null to carry on.
 */
export async function replayBeforePricing(body: Record<string, unknown>): Promise<Response | null> {
  const key = body.split === 1 ? validCheckoutKey(body.checkoutKey) : null
  if (!key) return null
  const { digits, hash } = requestHash(body)
  const r = await findReplay(prismaDb, key, digits, hash)
  if (!r) return null
  return 'placed' in r ? replayResponse(r.placed, key) : keyReusedResponse()
}

/**
 * Groups the priced lines by seller (planSplit). Shop names are read only when a seller line
 * exists, so a house-only cart costs no query here.
 */
export async function splitLines(lines: PricedLine[], scope: ShopScope): Promise<Split<PricedLine>> {
  const sellerIds = [...new Set(lines.map(l => l.shopId).filter((id): id is string => !!id && !scope.platformShopIds.includes(id)))]
  const names: Record<string, string> = {}
  if (sellerIds.length) {
    for (const s of await prisma.shop.findMany({ where: { id: { in: sellerIds } }, select: { id: true, name: true } })) names[s.id] = s.name
  }
  return planSplit(lines, scope.platformShopIds, names)
}

/**
 * Everything about the seller packages that can be known before the transaction: each shop's
 * delivery charge from its own terms, the comparison with what the page showed, each commission,
 * the cart hash and whether the buyer is new. Writes nothing.
 */
export async function prepareVendorPackages(i: {
  split: Split<PricedLine>; body: Record<string, unknown>; userId: string | null; userEmail?: string | null; scope: ShopScope; now: Date
}): Promise<{ ok: true; plan: VendorPlan } | { ok: false; status: number; body: Record<string, unknown> }> {
  const { split, body } = i
  const key = validCheckoutKey(body.checkoutKey)
  if (!key) return { ok: false, status: 400, body: { error: RELOAD_TEXT } }

  // Seller packages are cash on delivery only (splitRefusal); the admin can turn that method off.
  const enabled = await getEnabledPaymentMethods()
  if (!(enabled as readonly string[]).includes('COD')) {
    return { ok: false, status: 400, body: { error: 'Cash on delivery is temporarily unavailable, so items from other sellers cannot be ordered right now.' } }
  }

  const shopIds = split.vendor.map(p => p.shopId as string)
  const shops = await prisma.shop.findMany({
    where: { id: { in: shopIds } },
    select: {
      id: true, name: true, slug: true, vendorId: true, dailyOrderLimit: true, pickupDistrict: true,
      deliveryLocal: true, deliveryElsewhere: true, freeDeliveryOver: true, deliversTo: true, deliveryExcluded: true,
    },
  })
  const byId = new Map(shops.map(s => [s.id, s]))
  const [settings, holidays] = await Promise.all([getSellingSettings(), getWorkingHolidays()])

  const contact: OrderContact = {
    name: typeof body.name === 'string' ? body.name : '',
    phone: typeof body.phone === 'string' ? body.phone : '',
    email: str(body.email) ?? i.userEmail ?? null,
    address: typeof body.address === 'string' ? body.address : '',
    house: str(body.house),
    road: str(body.road),
    city: str(body.city) ?? 'Kathmandu',
    lat: num(body.lat),
    lng: num(body.lng),
    deliveryNote: typeof body.deliveryNote === 'string' && body.deliveryNote.trim() ? body.deliveryNote.trim().slice(0, 500) : null,
    province: str(body.province),
    district: str(body.district),
    municipality: str(body.municipality),
    ward: str(body.ward),
    street: str(body.street),
    tole: str(body.tole),
    landmark: str(body.landmark),
  }
  const dest = { district: contact.district, city: str(body.city) }
  const place = contact.district ?? str(body.city) ?? 'this address'

  const all = numbered(split)
  const packages: PlannedPackage[] = []
  for (const { pkg, packageNo, packageCount } of all) {
    if (pkg.shopId === null) continue
    const shop = byId.get(pkg.shopId)
    const name = shop?.name ?? pkg.shopName ?? 'This shop'
    const parsed = shop ? parseTerms({
      deliveryLocal: shop.deliveryLocal, deliveryElsewhere: shop.deliveryElsewhere, freeDeliveryOver: shop.freeDeliveryOver,
      deliversTo: shop.deliversTo, excluded: shop.deliveryExcluded,
    }, settings.deliveryMaxRs) : null
    const terms = parsed && 'terms' in parsed ? parsed.terms : null
    const d = terms && shop?.pickupDistrict ? packageDelivery(terms, shop.pickupDistrict, dest, pkg.subtotal) : { refused: true as const }
    if (!shop || d.refused) {
      return { ok: false, status: 409, body: { error: noDeliveryLine(name, place), code: 'SHOP_NO_DELIVERY', shopId: pkg.shopId } }
    }
    const rates = await loadRates(shop.vendorId)
    const commission = orderCommission(
      pkg.lines.map(l => ({ productId: l.id, categoryId: l.categoryId, price: l.price, quantity: l.quantity })), rates)
    packages.push({
      orderId: vendorOrderId(key, shop.id, sha256Hex),
      shopId: shop.id, shopName: shop.name, shopSlug: shop.slug, vendorId: shop.vendorId,
      dailyOrderLimit: shop.dailyOrderLimit,
      packageNo, packageCount,
      lines: pkg.lines,
      subtotal: pkg.subtotal,
      deliveryCharge: d.charge,
      // The same expression as the quote's, so the page and the server agree to the paisa.
      total: pkg.subtotal + d.charge,
      commission,
    })
  }

  // The seller packages against what the page showed. The house total is compared in the route,
  // once the coupon, the discounts and the store credit are known.
  const fresh = packages.map(p => ({ shopId: p.shopId, deliveryCharge: p.deliveryCharge, total: p.total }))
  const sent = body.packages && typeof body.packages === 'object' ? (body.packages as { houseTotal?: unknown; vendor?: unknown }) : null
  const matches = split.house
    ? samePackages({ houseTotal: null, vendor: sent?.vendor }, { houseTotal: null, vendor: fresh })
    : samePackages(sent, { houseTotal: null, vendor: fresh })
  if (!matches) {
    return { ok: false, status: 409, body: { error: PACKAGES_CHANGED_TEXT, code: 'PACKAGES_CHANGED', packages: { houseTotal: null, vendor: fresh } } }
  }

  const digits = phoneDigits(contact.phone)
  const buyerKey = buyerKeyOf(i.userId, contact.phone)
  // New buyer: no delivered order of any shop for this account, or for a guest this phone.
  const seen = i.userId
    ? await prisma.$queryRaw<{ n: number }[]>`
        SELECT COUNT(*)::int AS n FROM (SELECT 1 FROM orders WHERE user_id = ${i.userId} AND status = 'DELIVERED' LIMIT 1) x`
    : digits
      ? await prisma.$queryRaw<{ n: number }[]>`
          SELECT COUNT(*)::int AS n FROM (SELECT 1 FROM orders
           WHERE status = 'DELIVERED' AND right(regexp_replace(phone, '[^0-9]', '', 'g'), 10) = ${digits} LIMIT 1) x`
      : [{ n: 0 }]

  return {
    ok: true,
    plan: {
      checkoutId: key,
      cartHash: requestHash(body).hash,
      packageCount: all.length,
      packages,
      buyerKey,
      buyerNew: Number(seen[0]?.n ?? 0) === 0,
      userId: i.userId,
      contact,
      floorPaisa: settings.floorRs * 100,
      acceptBy: addWorkingHours(i.now, settings.acceptHours, holidays),
    },
  }
}

/** The transaction's first statement: the lock on the key, then the lookup again under it. */
export async function lockCheckout(tx: Prisma.TransactionClient, plan: VendorPlan): Promise<void> {
  await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock(hashtext($1))', `checkout:${plan.checkoutId}`)
  const digits = phoneDigits(plan.contact.phone)
  const r = await findReplay(txDb(tx), plan.checkoutId, digits, plan.cartHash)
  if (!r) return
  if ('placed' in r) throw new CheckoutReplay(plan.checkoutId, digits, plan.cartHash)
  throw new CheckoutKeyReused()
}

const isUniqueViolation = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002'

/** Today's stock sentence for a seller's line that could not be taken. */
async function stockSentence(tx: Prisma.TransactionClient, line: PricedLine): Promise<string> {
  const p = await tx.product.findUnique({ where: { id: line.id }, select: { name: true, stock: true, isActive: true, blockedAt: true } })
  if (!p) return `Sorry — "${line.name}" is no longer available. Please remove it from your cart.`
  if (!p.isActive || p.blockedAt) return `Sorry — "${p.name}" was just taken off sale. Please remove it from your cart.`
  if (line.variantId) {
    const v = await tx.productVariant.findUnique({ where: { id: line.variantId }, select: { stock: true, isActive: true } })
    if (!v || !v.isActive) return `Sorry — "${line.name}" is no longer available. Please remove it from your cart.`
    return `Sorry — only ${Math.max(0, v.stock)} of "${line.name}" left in stock. Please update the quantity and try again.`
  }
  return `Sorry — only ${p.stock} of "${p.name}" left in stock. Please update the quantity and try again.`
}

/**
 * Writes every seller package inside the caller's transaction, in a fixed order (vendor, then
 * shop) so two checkouts cannot deadlock. Any refusal throws and rolls back the whole checkout,
 * house order included. Nothing here talks to a network.
 */
export async function writeVendorPackages(tx: Prisma.TransactionClient, plan: VendorPlan): Promise<PlacedPackage[]> {
  const db = txDb(tx)
  const replay = () => new CheckoutReplay(plan.checkoutId, phoneDigits(plan.contact.phone), plan.cartHash)
  const ordered = [...plan.packages].sort((a, b) =>
    a.vendorId < b.vendorId ? -1 : a.vendorId > b.vendorId ? 1 : a.shopId < b.shopId ? -1 : a.shopId > b.shopId ? 1 : 0)
  const written: Written[] = []

  for (const pkg of ordered) {
    let closedShop = false
    const commissionPaisa = pkg.commission.commissionPaisa

    // Credit: hold the commission under the account's lock, or for a rate of 0 hold nothing but
    // still require the shop's credit to be above the floor.
    if (commissionPaisa > 0) {
      const r = await moveCredit(db, {
        vendorId: pkg.vendorId, shopId: pkg.shopId, kind: 'COMMISSION_HOLD', amountPaisa: commissionPaisa,
        floorPaisa: plan.floorPaisa, refType: 'ORDER', refId: pkg.orderId,
      })
      if (!r.ok) {
        if (r.reason === 'duplicate') throw replay()
        throw new ShopRefusal('SHOP_NOT_TAKING_ORDERS', pkg.shopName, notTaking(pkg.shopName))
      }
      if (r.crossed === 'closed') closedShop = true
    } else {
      const open = await assertOpen(db, pkg.vendorId, plan.floorPaisa)
      if (!open.ok) throw new ShopRefusal('SHOP_NOT_TAKING_ORDERS', pkg.shopName, notTaking(pkg.shopName))
    }

    // Backlog: a shop with a daily limit takes no more while its unaccepted orders reach it.
    if (pkg.dailyOrderLimit != null) {
      const [{ n }] = await tx.$queryRaw<{ n: number }[]>`
        SELECT COUNT(*)::int AS n FROM orders WHERE shop_id = ${pkg.shopId} AND status = 'PENDING'`
      if (Number(n) >= pkg.dailyOrderLimit) throw new ShopRefusal('SHOP_NOT_TAKING_ORDERS', pkg.shopName, notTaking(pkg.shopName))
      if (Number(n) + 1 >= pkg.dailyOrderLimit) closedShop = true
    }

    // One buyer: at most two unaccepted orders with one shop.
    if (plan.buyerKey) {
      const [{ n }] = await tx.$queryRaw<{ n: number }[]>`
        SELECT COUNT(*)::int AS n FROM vendor_orders
         WHERE shop_id = ${pkg.shopId} AND buyer_key = ${plan.buyerKey} AND stage = 'NEW'`
      if (Number(n) >= BUYER_OPEN_CAP) throw new ShopRefusal('BUYER_OPEN_ORDERS', pkg.shopName, buyerOpen(pkg.shopName))
    }

    // Stock: the product (only this shop's, on sale) and, for a variant line, the variant.
    const stockUpdates: { id: string; stock: number; trackInventory: boolean; deducted: number }[] = []
    for (const line of pkg.lines) {
      const rows = await tx.$queryRaw<{ id: string; stock: number; track_inventory: boolean }[]>`
        UPDATE products
           SET stock = CASE WHEN track_inventory THEN stock - ${line.quantity} ELSE stock END,
               updated_at = NOW()
         WHERE id = ${line.id}
           AND shop_id = ${pkg.shopId}
           AND is_active = true
           AND blocked_at IS NULL
           AND (track_inventory = false OR stock >= ${line.quantity})
        RETURNING id, stock, track_inventory`
      if (rows.length === 0) throw new ShopRefusal('STOCK', pkg.shopName, await stockSentence(tx, line))
      if (line.variantId) {
        const v = await tx.$queryRaw<{ id: string }[]>`
          UPDATE product_variants
             SET stock = stock - ${line.quantity}
           WHERE id = ${line.variantId} AND product_id = ${line.id} AND is_active = true AND stock >= ${line.quantity}
          RETURNING id`
        if (v.length === 0) throw new ShopRefusal('STOCK', pkg.shopName, await stockSentence(tx, line))
      }
      stockUpdates.push({ id: rows[0].id, stock: rows[0].stock, trackInventory: rows[0].track_inventory, deducted: line.quantity })
    }

    const c = plan.contact
    try {
      await tx.order.create({
        data: {
          id:              pkg.orderId,
          userId:          plan.userId,
          status:          'PENDING',
          paymentMethod:   'COD',
          paymentStatus:   'UNPAID',
          shopId:          pkg.shopId,
          checkoutId:      plan.checkoutId,
          packageNo:       pkg.packageNo,
          packageCount:    pkg.packageCount,
          subtotal:        pkg.subtotal,
          deliveryCharge:  pkg.deliveryCharge,
          total:           pkg.total,
          codAmount:       pkg.total,
          shippingOption:  'Seller delivery',
          name:            c.name,
          phone:           c.phone,
          email:           c.email,
          address:         c.address,
          house:           c.house,
          road:            c.road,
          city:            c.city,
          lat:             c.lat,
          lng:             c.lng,
          deliveryNote:    c.deliveryNote,
          items: {
            create: pkg.lines.map(l => ({
              productId: l.id, variantId: l.variantId, variantTitle: l.variantTitle, name: l.name,
              price: l.price, quantity: l.quantity, image: l.image,
            })),
          },
        },
      })
    } catch (e) {
      // The derived id is taken: the same checkout got here first.
      if (isUniqueViolation(e)) throw replay()
      throw e
    }

    await tx.vendorOrder.create({
      data: {
        orderId:             pkg.orderId,
        shopId:              pkg.shopId,
        vendorId:            pkg.vendorId,
        stage:               'NEW',
        commissionBasePaisa: pkg.commission.basePaisa,
        commissionPaisa,
        commissionDetail:    pkg.commission.detail as unknown as Prisma.InputJsonValue,
        settlement:          commissionPaisa > 0 ? 'HELD' : 'NONE',
        acceptBy:            plan.acceptBy,
        buyerKey:            plan.buyerKey,
        buyerNew:            plan.buyerNew,
        cartHash:            plan.cartHash,
      },
    })

    for (const u of stockUpdates) {
      if (!u.trackInventory) continue
      await tx.inventoryLog.create({
        data: {
          productId:   u.id,
          type:        'SALE',
          quantity:    -u.deducted,
          stockAfter:  u.stock,
          referenceId: pkg.orderId,
          note:        `Website order of ${pkg.shopName}`,
        },
      })
    }

    // The first timeline row: fixed wording only.
    await tx.orderStatusLog.create({
      data: { orderId: pkg.orderId, source: 'SYSTEM', rawStatus: 'placed', mappedStatus: 'PENDING', comment: 'Order placed.' },
    })

    written.push({
      orderId: pkg.orderId, orderCode: null, shopId: pkg.shopId, shopName: pkg.shopName,
      packageNo: pkg.packageNo, packageCount: pkg.packageCount, deliveryCharge: pkg.deliveryCharge, total: pkg.total,
      shopSlug: pkg.shopSlug, closedShop,
    })
  }

  return written.sort((a, b) => a.packageNo - b.packageNo)
}

/** A random code per package, retried on a collision. Never a counter. */
async function assignVendorCode(p: Written): Promise<void> {
  const prefix = vendorOrderPrefix(CODE_BASE, p.shopSlug)
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = vendorOrderCode(prefix, n => randomBytes(n))
    try {
      const r = await prisma.order.updateMany({ where: { id: p.orderId, orderCode: null }, data: { orderCode: code } })
      if (r.count === 1) p.orderCode = code
      return
    } catch (e) {
      if (!isUniqueViolation(e)) throw e
    }
  }
}

/**
 * After the transaction, each part best-effort: order codes, the customer's mail and phone
 * messages, the shops' notices, the buyer's account across every package, and a storefront
 * rebuild when a shop just closed. Never throws. `placed` must be what writeVendorPackages
 * returned; its seller entries gain their order codes.
 */
export async function afterVendorPackages(
  placed: PlacedPackage[], plan: VendorPlan, house?: { orderId: string; userId: string | null }, magicLinkToken?: string | null,
): Promise<void> {
  const sellers = placed.filter((p): p is Written => p.shopId !== null && 'shopSlug' in p)

  for (const p of sellers) {
    try { await assignVendorCode(p) } catch (e) { console.warn('[vendor-orders] order code failed (non-fatal):', e) }
  }

  // The new account (a guest's "Save my info" in the house handler) owns every package.
  if (house && !plan.userId) {
    try {
      const owner = (await prisma.order.findUnique({ where: { id: house.orderId }, select: { userId: true } }))?.userId ?? null
      if (owner) await prisma.order.updateMany({ where: { checkoutId: plan.checkoutId, userId: null }, data: { userId: owner } })
    } catch (e) {
      console.warn('[vendor-orders] account copy failed (non-fatal):', e)
    }
  }

  if (sellers.some(p => p.closedShop)) {
    try { revalidatePath('/', 'layout') } catch { /* outside a request */ }
  }

  // The messages go out without holding the answer, as the house order's do.
  const byId = new Map(plan.packages.map(p => [p.orderId, p]))
  void (async () => {
    if (plan.contact.email) {
      await sendPackagesPlacedMail({
        to: plan.contact.email,
        name: plan.contact.name,
        magicLinkToken: magicLinkToken ?? null,
        packages: sellers.map(p => {
          const pkg = byId.get(p.orderId)!
          return {
            orderId: p.orderId, orderCode: p.orderCode, shopId: pkg.shopId, shopName: pkg.shopName,
            packageNo: p.packageNo, packageCount: p.packageCount,
            items: pkg.lines.map(l => ({ name: l.name, quantity: l.quantity, price: l.price })),
            subtotal: pkg.subtotal, deliveryCharge: pkg.deliveryCharge, total: pkg.total,
          }
        }),
      })
    }

    // The customer's phone: the approved "order confirmed" message, once per seller package. Silent
    // when no WhatsApp token is configured. This is a message to the customer, not the staff alert.
    for (const p of sellers) {
      try {
        const { sendOrderConfirmation } = await import('@/lib/notifications')
        await sendOrderConfirmation(p.orderId, plan.contact.phone, plan.contact.name, p.total)
      } catch { /* non-fatal */ }
    }

    await notifyShopsOfNewOrders(sellers.map(p => ({ shopId: p.shopId as string, shopName: p.shopName ?? '', orderCode: p.orderCode })))
  })().catch(e => console.warn('[vendor-orders] follow-up failed (non-fatal):', e))
}

/** The answer's packages, house order first. */
export function placedOrders(placed: PlacedPackage[]) {
  return answerOrders(placed)
}

/** A checkout of seller packages only: one transaction, the follow-up, the answer. */
export async function placeVendorOnly(plan: VendorPlan, body: Record<string, unknown>): Promise<Response> {
  const placed = await prisma.$transaction(async tx => {
    await lockCheckout(tx, plan)
    return writeVendorPackages(tx, plan)
  }, TX_OPTIONS)

  // The guest's "Save my info": the same logic as the house handler's, on package 1, then the
  // new account owns every package.
  let magicLinkToken: string | null = null
  if (!plan.userId) {
    const saved = await saveGuestAccount({
      orderId: placed[0].orderId, email: body.email, createAccount: body.createAccount,
      name: plan.contact.name, phone: plan.contact.phone, address: plan.contact,
    })
    if (saved) {
      magicLinkToken = saved.magicLinkToken
      await prisma.order.updateMany({ where: { checkoutId: plan.checkoutId, userId: null }, data: { userId: saved.userId } }).catch(() => {})
    }
  }

  await afterVendorPackages(placed, plan, undefined, magicLinkToken)

  return Response.json({
    orderId: placed[0].orderId,
    orderCode: placed[0].orderCode,
    status: 'success',
    checkoutId: plan.checkoutId,
    orders: answerOrders(placed),
    magicLinkToken,
  }, { status: 201 })
}

/** The transaction options of a checkout that writes seller packages. */
export const VENDOR_TX_OPTIONS = TX_OPTIONS

/**
 * The route's catch for the errors only a seller hook can throw: a shop's refusal (409 with its
 * code), a replay (the first request's orders, after the rollback) and a reused key. Null for
 * anything else, which the route handles as it always has.
 */
export async function vendorErrorResponse(e: unknown): Promise<Response | null> {
  if (e instanceof ShopRefusal) {
    return Response.json({ error: e.message, code: e.code === 'STOCK' ? undefined : e.code, shopName: e.shopName }, { status: 409 })
  }
  if (e instanceof CheckoutKeyReused) return keyReusedResponse()
  if (e instanceof CheckoutReplay) {
    const r = await findReplay(prismaDb, e.checkoutId, e.digits, e.hash)
    if (r && 'placed' in r) return replayResponse(r.placed, e.checkoutId)
    return keyReusedResponse()
  }
  return null
}
