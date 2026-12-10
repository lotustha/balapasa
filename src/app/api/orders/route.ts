import { NextRequest, after } from 'next/server'
import { settleModeBoundaries } from '@/lib/modes-settle'
import { prisma } from '@/lib/prisma'
import { esewaFormData, getEsewaPaymentUrl, khaltiInitiate } from '@/lib/payment'
import { getCurrentUser } from '@/lib/auth'
import { pushOrderEvent, pushToStaff } from '@/lib/push'
import { sendOrderAlert } from '@/lib/wa-bot'
import { priceOrderLines } from '@/lib/order-pricing'
import { computeAutoDiscounts } from '@/lib/discounts'
import { minimumDeliveryCharge } from '@/lib/delivery-floor'
import { getRules as getDiscountRules } from '@/app/api/discount-rules/route'
import { hasRole } from '@/lib/admin-access'
import { effectiveSiteMode, ordersRefusal } from '@/lib/site-mode'
import { validateCoupon } from '@/lib/coupons'
import { validateGiftCard } from '@/lib/gift-cards'
import { getEnabledPaymentMethods } from '@/lib/payment-methods-server'
import { createMagicToken, magicLinkUrl } from '@/lib/magic-link'
import { sendEmailLogged } from '@/lib/email'
import { render as renderEmail } from '@/lib/emails/registry'
import { getSiteSettings } from '@/lib/site-settings'
import { resolveOrderCodePrefix, assignOrderCode } from '@/lib/order-code'
import { getBundleItemRows } from '@/lib/bundle'
import { isKtmValley, expressEligibility, EXPRESS_FEE } from '@/lib/delivery-zone'
import { verifyQuote, hashItems } from '@/lib/delivery/quote-token'
import { quoteSecret } from '@/lib/delivery/quote-secret'
import { hasQuoteToken, readOrderQuote, REQUOTE_ERROR } from '@/lib/delivery/order-quote'
import { normaliseEmail } from '@/lib/normalise-email'
import { subscribeToNews } from '@/lib/newsletter'
import { getShopScope, platformSql } from '@/lib/catalog/scope'
import { settleOrderCount } from '@/lib/catalog/shop-day'
import { splitRefusal, houseTotalChanged } from '@/lib/vendor-orders/split'
import {
  replayBeforePricing, splitLines, prepareVendorPackages, placeVendorOnly, lockCheckout, writeVendorPackages,
  afterVendorPackages, placedOrders, vendorErrorResponse, VENDOR_TX_OPTIONS, type VendorPlan, type PlacedPackage,
} from '@/lib/vendor-orders/place'

// Tag used to distinguish coupon-race aborts from generic Prisma errors so we
// can surface a 409 to the client instead of a 500.
class CouponRaceError extends Error {
  readonly _coupon = true
}

class GiftCardRaceError extends Error {
  readonly _giftCard = true
}

class StockRaceError extends Error {
  readonly _stock = true
}

class StoreCreditRaceError extends Error {
  readonly _storeCredit = true
}

export async function POST(req: NextRequest) {
  // Cached pages catch up at a mode's start or end; after the response, never in its way.
  after(() => settleModeBoundaries(new Date()))
  // No new orders while the store is closed, ordering is paused or a holiday pauses orders: what is
  // in effect this second (effectiveSiteMode), not the raw switches. Staff may still place one, so
  // they can test the checkout before reopening.
  const { maintenance } = await getSiteSettings()
  const placedAt = new Date()
  const siteMode = effectiveSiteMode(maintenance, placedAt)
  if (siteMode.ordersBlocked) {
    const visitor = await getCurrentUser()
    if (!hasRole(visitor?.role, 'STAFF')) {
      return Response.json({ error: ordersRefusal(maintenance, siteMode, placedAt), maintenance: true }, { status: 503 })
    }
  }
  // During a holiday that takes orders nothing is sent before its dispatch day, so same-day
  // Express is refused however it is asked for.
  const expressHeld = siteMode.dispatchFrom !== null

  try {
    let userId: string | null = null
    let userEmail: string | null = null
    try {
      // Bearer (mobile) or cookie (web). Null → guest checkout, which is allowed.
      const me = await getCurrentUser()
      userId    = me?.sub   ?? null
      userEmail = me?.email ?? null
    } catch { /* guest checkout */ }

    const body = await req.json()
    // A delivery quote token from /api/shipping/quote (spec section 6): the charge, partner, option
    // and destination come from it, not from the request. No token: everything below as before.
    const quote = hasQuoteToken(body)
      ? readOrderQuote(body.quoteToken, body.items, {
          verify: token => verifyQuote(token, quoteSecret()),
          hashItems,
          expressOpen: dest => !expressHeld && dest.inValley && expressEligibility(dest.inValley).expressAvailable,
        })
      : null
    const quoted = quote?.ok ? quote : null
    const {
      items: clientItems, subtotal: clientSubtotal, deliveryCharge, paymentMethod, shippingOption, shippingProvider,
      name, phone, email, address, house, road, city, lat, lng,
      advancePaid, codAmount, advanceMethod,
      couponCode: rawCouponCode,
      giftCardCode: rawGiftCardCode,
      // Store-credit redemption (logged-in customers only; COD/Khalti only)
      storeCreditAmount: rawStoreCreditAmount,
      // Structured Nepal address (used when saving address to a new/existing Profile)
      province, district, municipality, ward, street, tole, landmark: structuredLandmark,
      // Delivery extras (landmark is also re-extracted from structured fields above)
      deliveryNote,
    } = quoted
      ? {
          ...body, deliveryCharge: quoted.payload.finalCharge, shippingProvider: quoted.payload.provider, shippingOption: quoted.payload.name,
          // The city the quote resolved; the one the page sent when the address matched nothing.
          city: quoted.city || body.city,
          // The address and pin the charge was quoted for: a request cannot pair a cheap quote
          // with another address (the form always sends the same text, so nothing changes for it).
          address: quoted.payload.dest.text || body.address, lat: quoted.payload.dest.lat, lng: quoted.payload.dest.lng,
        }
      : body
    // "Deliver to: Someone else": who ordered (name/phone above are the recipient's). Null for Myself.
    const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)
    const buyerName = text(body.buyerName, 120)
    const buyerPhone = text(body.buyerPhone, 20)
    // "Send me news and offers": recorded after the order is placed, never failing it.
    const newsOptIn = body.newsOptIn === true

    // A seller checkout sent again with its key: the first request's orders, before anything is priced.
    if (body.split === 1) { const replay = await replayBeforePricing(body); if (replay) return replay }

    // A bad or expired token, one made for another cart, or an Express quote past the cutoff.
    if (quote && !quote.ok) return Response.json({ error: REQUOTE_ERROR, code: 'REQUOTE' }, { status: 400 })

    // ── Prices come from the database, never from the request ─────────────
    // `items` and `subtotal` below are the server's own figures. The prices the client sent are only
    // compared against them, to stop an order going through at numbers the customer did not see.
    // One scope for the whole request: the gate in the pricing and the stock statement below agree.
    const scope = await getShopScope()
    const priced = await priceOrderLines(clientItems, new Date(), scope)
    if (!priced.ok) return Response.json({ error: priced.error }, { status: priced.status })
    // Grouped by seller. With no seller line, everything below is the house path exactly.
    const split = await splitLines(priced.lines, scope)
    const refusal = splitRefusal({ vendorPackages: split.vendor.length, clientSplit: body.split === 1, checkout: scope.checkout, paymentMethod })
    if (refusal) return Response.json({ error: refusal.error, ...(refusal.code ? { code: refusal.code } : {}) }, { status: refusal.status })
    let vendorPlan: VendorPlan | null = null
    if (split.vendor.length) {
      const prepared = await prepareVendorPackages({ split, body, userId, userEmail, scope, now: new Date() })
      if (!prepared.ok) return Response.json(prepared.body, { status: prepared.status })
      if (!split.house) {
        const answer = await placeVendorOnly(prepared.plan, body)
        if (newsOptIn && answer.status < 300) await subscribeToNews(email, userId, 'checkout')
        return answer
      }
      vendorPlan = prepared.plan
    }
    // The house package's lines and subtotal (in a house-only cart, priced.lines and priced.subtotal).
    const items = vendorPlan ? split.house!.lines : priced.lines
    const subtotal = vendorPlan ? split.house!.subtotal : priced.subtotal
    if (clientSubtotal != null && Math.abs(Number(clientSubtotal) - subtotal) > 1) {
      return Response.json({
        error: 'Some prices in your cart have changed. We have updated them, please review your order and place it again.',
        code:  'PRICE_CHANGED',
        // offerId only on a store offer's line, so the cart updates that line and not the product's own.
        items: items.map(i => ({ id: i.id, variantId: i.variantId, price: i.price, ...(i.offerId ? { offerId: i.offerId } : {}) })),
        subtotal,
      }, { status: 409 })
    }

    // Read DELIVERY_MODE from app_settings at order time so the value is audited
    // server-side (client can't lie about whether the store charged shipping).
    const deliveryModeRow = await prisma.$queryRaw<{ value: string }[]>`
      SELECT value FROM app_settings WHERE key = 'DELIVERY_MODE' LIMIT 1
    `.catch(() => [] as { value: string }[])
    const deliveryMode = (deliveryModeRow[0]?.value === 'FREE' ? 'FREE' : 'PAID') as 'FREE' | 'PAID'

    // ── Express same-day: re-validate server-side (authoritative) ──────────
    // The client may post `express:true`, but we re-derive eligibility from the
    // real destination + current Nepal time so a stale (post-cutoff) or
    // out-of-valley request can't buy a "today" that can't happen. Express is a
    // flat fee that overrides the client-supplied delivery charge.
    // With a token, Express is its own quoted option, already re-checked against the cutoff.
    const wantsExpress = !quoted && body.express === true && deliveryMode !== 'FREE'
    const expressInValley = isKtmValley(district) || isKtmValley(municipality) || isKtmValley(city)
    const expressOk = quoted ? quoted.express : wantsExpress
      && !expressHeld
      && shippingProvider === 'PICKNDROP'
      && expressInValley
      && expressEligibility(expressInValley).expressAvailable
    if (wantsExpress && !expressOk) {
      return Response.json(
        { error: 'Express same-day delivery is no longer available for this address or time. Please reselect a delivery option.' },
        { status: 409 },
      )
    }
    // A quote's finalCharge already has free delivery, the subsidy and Express applied.
    const effectiveDeliveryCharge = quoted ? Math.max(0, Number(quoted.payload.finalCharge) || 0)
      : expressOk ? EXPRESS_FEE
      : deliveryMode === 'FREE' ? 0
      : Math.max(0, Number(deliveryCharge) || 0)

    // The delivery charge is quoted in the browser from live courier rates, so it cannot be
    // recomputed here exactly. It is checked against the lowest charge the store ever offers, so an
    // order cannot be posted with free delivery unless a store rule really makes it free.
    if (!expressOk && deliveryMode !== 'FREE') {
      const [thresholdRow, freeRows, rules] = await Promise.all([
        prisma.appSetting.findUnique({ where: { key: 'FREE_DELIVERY_THRESHOLD' } }).catch(() => null),
        prisma.product.findMany({ where: { id: { in: items.map(i => i.id) }, freeDelivery: true }, select: { id: true } }),
        getDiscountRules(),
      ])
      const freeIds = new Set(freeRows.map(r => r.id))
      const floor = minimumDeliveryCharge({
        subtotal,
        nonFreeSubtotal: items.reduce((sum, i) => (freeIds.has(i.id) ? sum : sum + i.price * i.quantity), 0),
        freeDeliveryThreshold: parseInt(thresholdRow?.value ?? '5000', 10) || 5000,
        deliverySubsidy: computeAutoDiscounts(rules, subtotal).deliverySubsidy,
      })
      // A quoted charge was worked out on the server: a disagreement is logged, never refused.
      if (quoted && effectiveDeliveryCharge < floor - 1) {
        console.warn(`[orders] quoted delivery charge ${effectiveDeliveryCharge} is under the floor ${floor} (${quoted.payload.provider} ${quoted.payload.optionId})`)
      } else if (effectiveDeliveryCharge < floor - 1) {
        return Response.json({
          error: 'The delivery charge for this order is out of date. Please choose your delivery option again and place the order.',
          code:  'DELIVERY_CHANGED',
        }, { status: 409 })
      }
    }

    // Reject payment methods that the admin has turned off. Resolved fresh
    // from app_settings so a flip in Admin → Settings → Payments takes effect
    // immediately for the next order.
    const enabledMethods = await getEnabledPaymentMethods()
    const normalizedMethod = paymentMethod === 'PARTIAL_COD' ? 'COD' : paymentMethod
    if (!(enabledMethods as readonly string[]).includes(normalizedMethod)) {
      return Response.json(
        { error: `Payment method "${paymentMethod}" is temporarily unavailable. Please use Cash on Delivery.` },
        { status: 400 },
      )
    }

    // ── Per-customer flash-sale cap ────────────────────────────────────
    // Products on flash sale can set maxPerCustomerOnSale. Reject the order
    // if any line item exceeds the cap. v1 enforces per-order only — historical
    // orders aren't summed.
    const itemsForCap = items
    if (itemsForCap?.length) {
      const productIds = itemsForCap.map(i => i.id)
      const capped = await prisma.product.findMany({
        where:  { id: { in: productIds }, maxPerCustomerOnSale: { not: null } },
        select: { id: true, name: true, maxPerCustomerOnSale: true },
      })
      for (const p of capped) {
        const line = itemsForCap.find(i => i.id === p.id)
        if (line && p.maxPerCustomerOnSale != null && Number(line.quantity) > p.maxPerCustomerOnSale) {
          return Response.json(
            { error: `${p.name} is limited to ${p.maxPerCustomerOnSale} per customer during this sale.` },
            { status: 400 },
          )
        }
      }
    }

    // ── Server-side coupon validation ──────────────────────────────────
    // Don't trust client-supplied couponDiscount or total. Re-validate from code + cart,
    // and recompute the discount + total on the server. This prevents tampering and
    // catches state changes between the validate call and order creation (expiry, etc.)
    const couponCode = rawCouponCode ? String(rawCouponCode).toUpperCase().trim() : null
    let serverCouponDiscount: number | null = null
    if (couponCode) {
      const result = await validateCoupon({
        code:     couponCode,
        subtotal: Number(subtotal),
        items: items.map(i => ({ productId: i.id, price: i.price, quantity: i.quantity })),
      })
      if (!result.valid) {
        return Response.json({ error: result.error }, { status: result.status })
      }
      serverCouponDiscount = result.discount
    }

    // Recompute total from server values — never trust client `total`
    // The automatic order discount is derived from the store's own rules, not taken from the request.
    const safeAutoDiscount = computeAutoDiscounts(await getDiscountRules(), subtotal).orderDiscount
    const totalBeforeGiftCard = Math.max(
      0,
      Number(subtotal) + effectiveDeliveryCharge - (serverCouponDiscount ?? 0) - safeAutoDiscount,
    )

    // ── Server-side gift card validation ───────────────────────────────
    // Same defense-in-depth as coupons: re-validate from code, derive the
    // discount on the server (= min(balance, total-after-coupon)).
    const giftCardCode = rawGiftCardCode ? String(rawGiftCardCode).toUpperCase().trim() : null
    let giftCardDiscount = 0
    let giftCardId: string | null = null
    if (giftCardCode) {
      const result = await validateGiftCard(giftCardCode)
      if (!result.valid) {
        return Response.json({ error: result.error }, { status: result.status })
      }
      giftCardId       = result.id
      giftCardDiscount = Math.min(result.balance, totalBeforeGiftCard)
    }

    const totalAfterGiftCard = Math.max(0, totalBeforeGiftCard - giftCardDiscount)

    // ── Store-credit redemption ────────────────────────────────────────
    // Logged-in customers only. Works with COD, eSewa, and Khalti — all three
    // charge / collect the discounted serverTotal (which already nets out the
    // credit). Only PARTIAL_COD is rejected: its advance/COD split isn't
    // reconciled against the credit here. When credit covers the whole order
    // (serverTotal === 0) the gateway is skipped entirely (see short-circuit
    // below the tx). Server clamps the redeemed amount to [0, min(balance,
    // total)] — never trust the client figure. Race-safe decrement is in the tx.
    let storeCreditUsed = 0
    const requestedCredit = rawStoreCreditAmount ? Math.max(0, Number(rawStoreCreditAmount)) : 0
    if (requestedCredit > 0) {
      if (!userId) {
        return Response.json({ error: 'Please sign in to use store credit.' }, { status: 401 })
      }
      if (paymentMethod === 'PARTIAL_COD') {
        return Response.json(
          { error: 'Store credit can’t be combined with partial COD. Please choose Cash on Delivery, eSewa, or Khalti.' },
          { status: 400 },
        )
      }
      const wallet = await prisma.storeCredit.findUnique({ where: { userId }, select: { balance: true } })
      const available = wallet?.balance ?? 0
      storeCreditUsed = Math.round(Math.min(requestedCredit, available, totalAfterGiftCard) * 100) / 100
    }

    const serverTotal = Math.max(0, totalAfterGiftCard - storeCreditUsed)

    // Snapshot the item list once so the tx + post-tx logging can share it.
    const itemList = items

    // Resolve which cart lines are BUNDLE products and their component rows, so
    // the stock decrement below deducts each component (componentQty × line qty)
    // instead of the bundle's own (unused) stock. Component definitions are
    // static config — safe to read before the tx. A bundle with no components is
    // misconfigured and gets blocked in the loop rather than silently oversold.
    const kindRows = await prisma.product.findMany({
      where:  { id: { in: itemList.map(i => i.id) } },
      select: { id: true, kind: true },
    })
    const bundleIdSet       = new Set(kindRows.filter(k => k.kind === 'BUNDLE').map(k => k.id))
    const bundleComponentMap = await getBundleItemRows([...bundleIdSet])

    // The house package's final total against the page's copy (a checkout with seller packages only).
    if (vendorPlan && houseTotalChanged(body.packages, serverTotal)) {
      return Response.json({
        error: 'The delivery or totals of your order have changed. Please review your order and place it again.',
        code:  'PACKAGES_CHANGED',
        packages: { houseTotal: serverTotal },
      }, { status: 409 })
    }

    // ── Atomic transaction: coupon + gift-card + STOCK + order create ───────
    // Every race-prone write happens under one $transaction. The raw UPDATEs
    // use `WHERE ... AND condition >= qty` so concurrent checkouts can't
    // double-spend a coupon, drain a gift card past zero, or oversell the
    // last unit of a tracked product. Zero rows updated → throw a typed
    // race error → handler maps it to 409.
    let placed: PlacedPackage[] = []
    const { order, stockUpdates, offerSales } = await prisma.$transaction(async tx => {
      if (vendorPlan) await lockCheckout(tx, vendorPlan)
      if (couponCode) {
        const updated = await tx.$executeRaw`
          UPDATE coupons
          SET used_count = used_count + 1, updated_at = NOW()
          WHERE code = ${couponCode}
            AND is_active = true
            AND (max_uses   IS NULL OR used_count <  max_uses)
            AND (expires_at IS NULL OR expires_at >  NOW())
        `
        if (updated === 0) {
          throw new CouponRaceError('Coupon usage limit reached or coupon no longer valid. Please remove it and try again.')
        }
      }

      // Race-safe gift card decrement. The WHERE balance >= amount guarantees we
      // can't oversell across concurrent checkouts; if 0 rows are updated, the
      // card was drained by a parallel order and we abort.
      if (giftCardCode && giftCardId && giftCardDiscount > 0) {
        const updated = await tx.$executeRaw`
          UPDATE gift_cards
          SET balance = balance - ${giftCardDiscount}, updated_at = NOW()
          WHERE code = ${giftCardCode}
            AND is_active = true
            AND balance >= ${giftCardDiscount}
            AND (expires_at IS NULL OR expires_at > NOW())
        `
        if (updated === 0) {
          throw new GiftCardRaceError('Gift card balance changed during checkout. Please remove it and try again.')
        }
      }

      // Race-safe store-credit decrement. WHERE balance >= amount stops two
      // concurrent checkouts from overspending the same wallet; RETURNING gives
      // us the post-decrement balance for the ledger row written after create.
      let storeCreditId: string | null = null
      let storeCreditBalanceAfter = 0
      if (storeCreditUsed > 0 && userId) {
        const rows = await tx.$queryRaw<Array<{ id: string; balance: number }>>`
          UPDATE store_credits
          SET balance = balance - ${storeCreditUsed}, updated_at = NOW()
          WHERE user_id = ${userId} AND balance >= ${storeCreditUsed}
          RETURNING id, balance
        `
        if (rows.length === 0) {
          throw new StoreCreditRaceError('Your store credit balance changed during checkout. Please try again.')
        }
        storeCreditId = rows[0].id
        storeCreditBalanceAfter = rows[0].balance
      }

      // ── Race-safe stock decrement ───────────────────────────────────────
      // For products with track_inventory=true the UPDATE only matches when
      // current stock can satisfy the order; 0 rows → out of stock. For
      // non-tracked products the CASE leaves stock unchanged but the row
      // still matches so we get a single result row back. Errors here abort
      // the whole tx, so order/coupon/gift-card all roll back too.
      // `deducted` is the units actually removed for this row (componentQty ×
      // line qty for a bundle component) — used to write the matching SALE log.
      const stockUpdates: Array<{ id: string; stock: number; trackInventory: boolean; name: string; deducted: number }> = []

      // Deduct `qty` of one product, race-safe (0 rows → typed error → 409).
      // `label` is the customer-facing name; for a bundle component we name the
      // BUNDLE, not the internal part, so the message stays meaningful.
      const deductStock = async (productId: string, qty: number, label: string, fromBundle: boolean) => {
        const rows = await tx.$queryRaw<Array<{ id: string; stock: number; track_inventory: boolean; name: string }>>`
          UPDATE products
          SET stock = CASE WHEN track_inventory THEN stock - ${qty} ELSE stock END,
              updated_at = NOW()
          WHERE id = ${productId}
            AND is_active = true
            AND (track_inventory = false OR stock >= ${qty})
            AND ${platformSql(scope)}
            AND blocked_at IS NULL
          RETURNING id, stock, track_inventory, name
        `
        if (rows.length === 0) {
          if (fromBundle) {
            throw new StockRaceError(`Sorry — "${label}" is currently unavailable (a bundled item just went out of stock). Please remove it from your cart.`)
          }
          // Disambiguate so the client sees a useful message — missing product
          // vs. inactive vs. out of stock all get tailored copy.
          const present = await tx.product.findUnique({
            where: { id: productId },
            select: { name: true, stock: true, trackInventory: true, isActive: true, shopId: true, blockedAt: true },
          })
          if (!present) {
            throw new StockRaceError(`Sorry — "${label}" is no longer available. Please remove it from your cart.`)
          }
          // A blacklisted product is answered like one taken off sale.
          if (!present.isActive || present.blockedAt) {
            throw new StockRaceError(`Sorry — "${present.name}" was just taken off sale. Please remove it from your cart.`)
          }
          // Nothing of a seller's shop is sold here (a bundle part, or a product that changed hands mid-checkout).
          if (present.shopId !== null && !scope.platformShopIds.includes(present.shopId)) {
            throw new StockRaceError(`Sorry — "${present.name}" is no longer available. Please remove it from your cart.`)
          }
          throw new StockRaceError(`Sorry — only ${present.stock} of "${present.name}" left in stock. Please update the quantity and try again.`)
        }
        stockUpdates.push({ id: rows[0].id, stock: rows[0].stock, trackInventory: rows[0].track_inventory, name: rows[0].name, deducted: qty })
      }

      // A line bought from another store's offer takes the units from that offer's own count, never
      // from the product's: the two shops are listed apart on Daraz, and the next Daraz sync puts
      // both counts right. priceOrderLines already checked the offer belongs to the line, is on
      // and its platform shop is open; the WHERE keeps the last unit race-safe. Not a product row,
      // so it is not in stockUpdates (whose ids become inventory log product ids and low-stock mail).
      const offerSales: Array<{ productId: string; name: string; deducted: number; stockAfter: number }> = []
      const deductOffer = async (offerId: string, productId: string, qty: number, label: string) => {
        const rows = await tx.$queryRaw<Array<{ stock: number }>>`
          UPDATE product_offers
          SET stock = stock - ${qty}, updated_at = NOW()
          WHERE id = ${offerId}
            AND product_id = ${productId}
            AND is_active = true
            AND stock >= ${qty}
          RETURNING stock
        `
        if (rows.length === 0) {
          const present = await tx.productOffer.findUnique({ where: { id: offerId }, select: { stock: true, isActive: true } })
          if (!present || !present.isActive || present.stock <= 0) {
            throw new StockRaceError(`Sorry — "${label}" is no longer available from this store. Please remove it from your cart.`)
          }
          throw new StockRaceError(`Sorry — only ${present.stock} of "${label}" left in stock at this store. Please update the quantity and try again.`)
        }
        offerSales.push({ productId, name: label, deducted: qty, stockAfter: rows[0].stock })
      }

      for (const item of itemList) {
        if (item.offerId) {
          // An offer of a bundle cannot exist (offers are matched one Daraz SKU to one product);
          // refused rather than selling a kit without moving its parts.
          if (bundleIdSet.has(item.id)) {
            throw new StockRaceError(`Sorry — "${item.name}" is not available right now. Please remove it from your cart.`)
          }
          await deductOffer(item.offerId, item.id, item.quantity, item.name)
        } else if (bundleIdSet.has(item.id)) {
          // BUNDLE line → deduct each component. An empty bundle is misconfigured
          // and must never sell with zero stock movement.
          const components = bundleComponentMap.get(item.id) ?? []
          if (components.length === 0) {
            throw new StockRaceError(`Sorry — "${item.name}" is not available right now. Please remove it from your cart.`)
          }
          for (const comp of components) {
            await deductStock(comp.componentProductId, comp.quantity * item.quantity, item.name, true)
          }
        } else {
          await deductStock(item.id, item.quantity, item.name, false)
        }
      }

      const created = await tx.order.create({
        data: {
          userId,
          subtotal:        Number(subtotal),
          deliveryCharge:  effectiveDeliveryCharge,
          total:           serverTotal,
          paymentMethod,
          shippingOption,
          shippingProvider: shippingProvider ?? null,
          expressDelivery:  expressOk,
          name,
          phone,
          email: email || userEmail || null,
          address,
          house,
          road,
          city,
          lat:          lat          ? Number(lat)          : null,
          lng:          lng          ? Number(lng)          : null,
          buyerName,
          buyerPhone,
          advancePaid:    advancePaid    ? Number(advancePaid)    : null,
          codAmount:      codAmount      ? Number(codAmount)      : null,
          advanceMethod:  advanceMethod  || null,
          couponCode:     couponCode,
          couponDiscount: serverCouponDiscount,
          autoDiscount:   safeAutoDiscount > 0 ? safeAutoDiscount : null,
          storeCreditUsed: storeCreditUsed > 0 ? storeCreditUsed : null,
          deliveryNote:   typeof deliveryNote === 'string' && deliveryNote.trim() ? deliveryNote.trim().slice(0, 500) : null,
          deliveryMode,
          ...(quoted ? { quotedCharge: quoted.payload.charge, deliveryDest: quoted.payload.dest as object } : {}),
          ...(vendorPlan ? { checkoutId: vendorPlan.checkoutId, packageNo: 1, packageCount: vendorPlan.packageCount } : {}),
          items: {
            create: itemList.map(item => ({
              productId: item.id,
              variantId: item.variantId,
              variantTitle: item.variantTitle,
              name: item.name,
              price: item.price,
              quantity: item.quantity,
              image: item.image,
              // The store offer it was sold from: the admin sees the store, a cancel restores its count.
              ...(item.offerId ? { offerId: item.offerId } : {}),
            })),
          },
        },
      })

      // InventoryLog for each tracked deduction. Inside the tx so we either
      // get every row + the order, or none of it.
      for (const u of stockUpdates) {
        if (!u.trackInventory) continue
        await tx.inventoryLog.create({
          data: {
            productId:   u.id,
            type:        'SALE',
            quantity:    -u.deducted,
            stockAfter:  u.stock,
            referenceId: created.id,
            note:        `Order ${created.id.slice(0, 8).toUpperCase()}`,
          },
        })
      }

      // Store-credit ledger entry (atomic with the wallet decrement above).
      if (storeCreditId && storeCreditUsed > 0) {
        await tx.storeCreditTransaction.create({
          data: {
            creditId:     storeCreditId,
            amount:       -storeCreditUsed,
            balanceAfter: storeCreditBalanceAfter,
            type:         'REDEMPTION',
            reason:       `Order ${created.id.slice(0, 8).toUpperCase()}`,
            orderId:      created.id,
          },
        })
      }

      // Log gift card redemption (atomic with the balance decrement above)
      if (giftCardId && giftCardDiscount > 0) {
        await tx.giftCardRedemption.create({
          data: { giftCardId, orderId: created.id, amount: giftCardDiscount },
        })
      }

      if (vendorPlan) placed = await writeVendorPackages(tx, vendorPlan)

      return { order: created, stockUpdates, offerSales }
    }, vendorPlan ? VENDOR_TX_OPTIONS : undefined)

    const total = serverTotal

    // ── Human-readable order code ───────────────────────────────────────────
    // Generated post-create from the first item's product SKU + a per-prefix
    // sequence counter. Failure is non-fatal — the order still has its cuid id
    // and we can fall back to that for display.
    let orderCode: string | null = null
    try {
      const firstItem = items[0]
      const prefix = await resolveOrderCodePrefix(firstItem?.id ?? null)
      orderCode = await assignOrderCode(order.id, prefix)
    } catch (e) {
      console.warn('[orders] orderCode assignment failed (non-fatal):', e)
    }

    // ── Delivery dispatch: MANUAL ───────────────────────────────────────────
    // No carrier consignment is created at checkout. The order is stored with
    // the customer's chosen shippingProvider / shippingOption / deliveryCharge
    // (above), but an admin assigns and dispatches delivery from the order
    // detail page — "Confirm & Assign" → POST /api/admin/orders/[id]/assign-delivery,
    // which calls the Pick & Drop / Pathao API and sets pathaoOrderId + tracking.
    // The admin UI keys "assigned" on pathaoOrderId/trackingUrl, so an
    // un-dispatched order correctly shows the Assign control with the customer's
    // chosen provider pre-selected.

    // ── Guest signup nudge: create a passwordless Profile + Address + magic-link token ──
    // (A seller-only checkout has its own copy: saveGuestAccount in src/lib/vendor-orders/guest-account.ts.)
    // Fires when (1) request is guest (no auth cookie), (2) a valid email is present (no tick
    // needed any more; `createAccount` is still accepted and still drives the seller-only copy),
    // (3) no existing Profile with that email.
    // Failures are non-blocking — the order is already created.
    let magicLinkToken: string | null = null
    let guestProfileId: string | null = null
    if (!userId && normaliseEmail(email) && typeof email === 'string') {
      try {
        const trimmedEmail = email.trim().toLowerCase()
        const existing = await prisma.profile.findUnique({ where: { email: trimmedEmail } })
        if (!existing) {
          const newProfile = await prisma.profile.create({
            data: {
              email:    trimmedEmail,
              // The account is the buyer's: on an order for someone else, their own name and number.
              name:     buyerName || name || null,
              phone:    buyerPhone || phone || null,
              password: null,
              role:     'CUSTOMER',
            },
          })
          guestProfileId = newProfile.id
          // Backfill the order with the new userId so order history shows up post-claim
          await prisma.order.update({ where: { id: order.id }, data: { userId: newProfile.id } }).catch(() => {})

          // Save the address to the new profile so it shows up in their saved addresses
          if (address && (province || district || municipality)) {
            await prisma.address.create({
              data: {
                userId:       newProfile.id,
                label:        'Home',
                name:         name || newProfile.name || 'Customer',
                phone:        phone || newProfile.phone || '',
                address,
                house:        house        || null,
                road:         road         || null,
                city:         city         || 'Kathmandu',
                lat:          lat ? Number(lat) : null,
                lng:          lng ? Number(lng) : null,
                isDefault:    true,
                province:     province          ?? null,
                district:     district          ?? null,
                municipality: municipality      ?? null,
                ward:         ward              ?? null,
                street:       street            ?? null,
                tole:         tole              ?? null,
                landmark:     structuredLandmark ?? null,
              },
            }).catch(() => {})
          }

          magicLinkToken = await createMagicToken({
            email:   trimmedEmail,
            type:    'signup-claim',
            orderId: order.id,
          })
        }
      } catch (e) {
        console.warn('[orders] guest signup nudge failed (non-fatal):', e)
      }
    }

    // "Send me news and offers" (subscribeToNews logs and swallows its own failure).
    if (newsOptIn) await subscribeToNews(email || userEmail, userId ?? guestProfileId, 'checkout')

    // WhatsApp order confirmation (fire-and-forget)
    import('@/lib/notifications').then(({ sendOrderConfirmation }) =>
      sendOrderConfirmation(order.id, phone, name, total).catch(() => {})
    ).catch(() => {})

    // Email order confirmation (fire-and-forget) — also includes the magic-link
    // CTA when this was a guest order with the "save my info" flag set.
    const recipientEmail = email || userEmail
    if (recipientEmail) {
      ;(async () => {
        try {
          const settings = await getSiteSettings()
          const claimUrl = magicLinkToken
            ? magicLinkUrl(magicLinkToken, settings.storeUrl)
            : null

          const { subject, html } = await renderEmail('order-confirmed', {
            orderId:        order.id,
            recipientName:  name,
            recipientEmail,
            recipientPhone: phone,
            address,
            shippingOption,
            subtotal:       Number(subtotal),
            deliveryCharge: Number(deliveryCharge),
            couponDiscount: serverCouponDiscount,
            autoDiscount:   safeAutoDiscount > 0 ? safeAutoDiscount : null,
            total,
            paymentMethod,
            items: items.map(it => ({
              name:     it.name,
              quantity: it.quantity,
              price:    it.price,
              image:    it.image,
            })),
            magicLinkUrl: claimUrl,
            // Placed during a holiday that still takes orders: the mail says when it is sent.
            dispatchNote: siteMode.dispatchFrom ? siteMode.strip : null,
            siteUrl:      settings.storeUrl,
            siteName:     settings.siteName,
            tagline:      settings.seo.description,
          })

          await sendEmailLogged('order-confirmed', { to: recipientEmail, subject, html, context: { orderId: order.id, orderCode } })
        } catch (e) {
          console.warn('[orders] email send failed (non-fatal):', e)
        }
      })()
    }

    // FCM push notification (fire-and-forget)
    pushOrderEvent({
      userId:  userId,
      orderId: order.id,
      title:   '✅ Order Confirmed!',
      body:    `Your order of Rs. ${Math.round(total).toLocaleString('en-IN')} is confirmed. We'll notify you when it ships.`,
    }).catch(() => {})

    // Note: coupon usedCount was already incremented atomically inside the transaction above.

    // Stock decrement + inventoryLog rows were written atomically inside the
    // tx above. Build the low-stock candidate list from the per-item results
    // we returned — only tracked products contribute.
    const crossedLowStock: Array<{ id: string; name: string; stock: number }> = stockUpdates
      .filter(u => u.trackInventory)
      .map(u => ({ id: u.id, name: u.name, stock: u.stock }))

    // Admin new-order alert + low-stock alerts (both fire-and-forget).
    ;(async () => {
      try {
        const settings = await getSiteSettings()

        // WhatsApp alert to the bot's commanding numbers; independent of the email settings below.
        void sendOrderAlert({
          code:          orderCode ?? order.id,
          express:       expressOk,
          customer:      name,
          phone,
          total,
          paymentMethod,
          shipping:      shippingOption ?? null,
          address:       [address, city].filter(Boolean).join(', '),
          items:         [...stockUpdates.map(u => ({ name: u.name, quantity: u.deducted })), ...offerSales.map(s => ({ name: s.name, quantity: s.deducted }))],
          adminUrl:      `${settings.storeUrl}/admin/orders/${order.id}`,
        })

        const rows = await prisma.$queryRaw<{ key: string; value: string }[]>`
          SELECT key, value FROM app_settings
          WHERE key IN ('ORDER_NOTIFICATION_EMAIL', 'LOW_STOCK_THRESHOLD', 'LOW_STOCK_NOTIFICATION_EMAIL',
                        'SUPPLIER_AUTO_REORDER', 'STORE_PHONE', 'STORE_EMAIL')
        `
        const cfg = Object.fromEntries(rows.map(r => [r.key, r.value]))
        const adminTo  = cfg.ORDER_NOTIFICATION_EMAIL?.trim()
        const lowTo    = (cfg.LOW_STOCK_NOTIFICATION_EMAIL?.trim() || adminTo || '')
        const threshold = Math.max(0, Number(cfg.LOW_STOCK_THRESHOLD ?? 5) || 5)

        if (adminTo) {
          const rendered = await renderEmail('admin-new-order', {
            orderId:        order.id,
            customerName:   name,
            customerEmail:  email || userEmail || '',
            customerPhone:  phone,
            total,
            itemCount:      items.length,
            paymentMethod,
            shippingOption,
            adminUrl:       `${settings.storeUrl}/admin/orders/${order.id}`,
            siteUrl:        settings.storeUrl,
            siteName:       settings.siteName,
            tagline:        settings.seo.description,
          })
          // Express orders need to be dispatched to Pick & Drop immediately to
          // hit same-day — make the alert impossible to miss.
          const subject = expressOk ? `⚡ EXPRESS SAME-DAY — dispatch now · ${rendered.subject}` : rendered.subject
          await sendEmailLogged('admin-new-order', { to: adminTo, subject, html: rendered.html, context: { orderId: order.id, express: expressOk } })
        }

        // Vendor-app push: alert staff devices of the new order.
        await pushToStaff({
          title: expressOk ? '⚡ New EXPRESS order!' : '🛒 New order received',
          body:  `${name} · Rs. ${Math.round(total).toLocaleString('en-IN')} · ${items.length} item(s) · ${paymentMethod}`,
          data:  { orderId: order.id, screen: 'order', type: 'new_order' },
        }).catch(() => {})

        if (lowTo) {
          for (const p of crossedLowStock) {
            if (p.stock > threshold) continue
            const rendered = await renderEmail('low-stock', {
              productName:    p.name,
              productId:      p.id,
              currentStock:   p.stock,
              threshold,
              productUrl:     `${settings.storeUrl}/admin/products/${p.id}/edit`,
              recipientEmail: lowTo,
              siteUrl:        settings.storeUrl,
              siteName:       settings.siteName,
              tagline:        settings.seo.description,
            })
            await sendEmailLogged('low-stock', { to: lowTo, subject: rendered.subject, html: rendered.html, context: { productId: p.id, stock: p.stock } })
          }
        }

        // Auto low-stock alert to suppliers — same crossed-threshold products as
        // the admin alert, but only those with a linked supplier email. Each
        // product is judged against its OWN lowStockThreshold. Gated by
        // SUPPLIER_AUTO_REORDER (defaults on). This is a heads-up notice, not a
        // firm PO — the admin sends a quantity from the product page.
        const supplierAuto = (cfg.SUPPLIER_AUTO_REORDER ?? 'true') !== 'false'
        if (supplierAuto && crossedLowStock.length) {
          const withSuppliers = await prisma.product.findMany({
            where:  { id: { in: crossedLowStock.map(p => p.id) }, supplier: { email: { not: null } } },
            select: {
              id: true, name: true, sku: true, stock: true, lowStockThreshold: true,
              supplier: { select: { name: true, contactName: true, email: true } },
            },
          })
          for (const p of withSuppliers) {
            if (!p.supplier?.email || p.stock > p.lowStockThreshold) continue
            const rendered = await renderEmail('supplier-reorder', {
              kind:           'LOW_STOCK_ALERT',
              supplierName:   p.supplier.name,
              contactName:    p.supplier.contactName,
              productName:    p.name,
              sku:            p.sku,
              currentStock:   p.stock,
              threshold:      p.lowStockThreshold,
              quantity:       null,
              note:           null,
              storePhone:     cfg.STORE_PHONE || null,
              storeEmail:     cfg.STORE_EMAIL || null,
              recipientEmail: p.supplier.email,
              siteUrl:        settings.storeUrl,
              siteName:       settings.siteName,
              tagline:        settings.seo.description,
            })
            await sendEmailLogged('supplier-reorder', {
              to: p.supplier.email, subject: rendered.subject, html: rendered.html,
              context: { productId: p.id, auto: true },
            })
          }
        }
      } catch (e) {
        console.warn('[orders] admin/low-stock emails failed (non-fatal):', e)
      }
    })()

    // Fully covered by discounts / gift card / store credit → nothing to charge.
    // eSewa and Khalti both reject a 0 amount, which would strand an unpaid order
    // with the credit/card already spent. Skip the gateway and mark it paid.
    // (COD has no gateway and falls through to the success return below.)
    if (total <= 0 && (paymentMethod === 'ESEWA' || paymentMethod === 'KHALTI')) {
      await prisma.order.update({ where: { id: order.id }, data: { paymentStatus: 'PAID' } }).catch(() => {})
      // Paid in full from credit: this order counts for its shop's day at once.
      void settleOrderCount(order.id)
      return Response.json({ orderId: order.id, orderCode, status: 'success', magicLinkToken }, { status: 201 })
    }

    // The day count follows the order, not the click: a placed cash-on-delivery or unpaid
    // online order is not counted yet, so this records nothing for it. It never throws.
    void settleOrderCount(order.id)

    if (paymentMethod === 'ESEWA') {
      // Charge the discounted server total (coupon + gift card + autoDiscount
      // already applied), passed as the full amount with 0 delivery so the
      // signed total_amount = total. eSewa previously charged subtotal+delivery
      // and ignored every discount. Verification reconciles against the signed
      // callback amount (not order.total), so this stays self-consistent.
      const esewaData = await esewaFormData(order.id, total, 0)
      const esewaUrl  = await getEsewaPaymentUrl()
      return Response.json({ orderId: order.id, orderCode, esewaData, esewaUrl })
    }

    if (paymentMethod === 'KHALTI') {
      const khalti = await khaltiInitiate({
        orderId:       order.id,
        orderName:     `Balapasa Order ${order.id.slice(0, 8)}`,
        amount:        total,
        customerName:  name,
        customerEmail: email || userEmail || 'customer@balapasa.com',
        customerPhone: phone,
      })

      if (khalti.error || !khalti.payment_url) {
        await prisma.order.delete({ where: { id: order.id } }).catch(() => {})
        return Response.json(
          { error: `Khalti initiation failed: ${khalti.error ?? 'no payment_url'}` },
          { status: 502 },
        )
      }

      await prisma.order.update({
        where: { id: order.id },
        data: { transactionId: khalti.pidx },
      })
      // Return both paymentUrl (web redirect) and pidx (mobile SDK v3 needs this)
      return Response.json({ orderId: order.id, orderCode, paymentUrl: khalti.payment_url, pidx: khalti.pidx })
    }

    // The seller packages' follow-up, after the house order's own (its guest account included).
    if (vendorPlan) await afterVendorPackages(placed, vendorPlan, { orderId: order.id, userId })

    return Response.json(
      {
        orderId: order.id, orderCode, status: 'success', magicLinkToken,
        ...(vendorPlan ? {
          checkoutId: vendorPlan.checkoutId,
          orders: placedOrders([{ orderId: order.id, orderCode, shopId: null, shopName: null, packageNo: 1, packageCount: vendorPlan.packageCount, deliveryCharge: effectiveDeliveryCharge, total }, ...placed]),
        } : {}),
      },
      { status: 201 },
    )
  } catch (e) {
    const vendorAnswer = await vendorErrorResponse(e)
    if (vendorAnswer) return vendorAnswer
    if (e instanceof CouponRaceError || e instanceof GiftCardRaceError || e instanceof StockRaceError || e instanceof StoreCreditRaceError) {
      return Response.json({ error: e.message }, { status: 409 })
    }
    console.error('[orders] create failed:', e)
    const msg = e instanceof Error ? e.message : String(e)
    return Response.json(
      { error: process.env.NODE_ENV === 'development' ? msg : 'Failed to create order' },
      { status: 500 },
    )
  }
}

export async function GET() {
  try {
    const me = await getCurrentUser()
    if (!me) return Response.json({ error: 'Unauthorized' }, { status: 401 })

    const orders = await prisma.order.findMany({
      where: { userId: me.sub },
      include: { items: true },
      orderBy: { createdAt: 'desc' },
    })
    // A package of a checkout with seller orders (packageNo set) gains its seller's name, for the
    // list's "Package 2 of 3 · Sold by ..." line. Every other order is answered exactly as before.
    const sellerIds = [...new Set(orders.filter(o => o.packageNo != null && o.shopId).map(o => o.shopId as string))]
    if (!orders.some(o => o.packageNo != null)) return Response.json({ orders })
    const names = new Map((sellerIds.length
      ? await prisma.shop.findMany({ where: { id: { in: sellerIds } }, select: { id: true, name: true } })
      : []).map(s => [s.id, s.name]))
    return Response.json({
      orders: orders.map(o => (o.packageNo == null ? o : { ...o, shopName: o.shopId ? names.get(o.shopId) ?? null : null })),
    })
  } catch {
    return Response.json({ error: 'Failed to fetch orders' }, { status: 500 })
  }
}
