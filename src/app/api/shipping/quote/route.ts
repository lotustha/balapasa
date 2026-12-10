import { prisma } from '@/lib/prisma'
import { blockedFor, recordAttempt, clientIp, tooManyAttempts } from '@/lib/rate-limit'
import { priceOrderLines } from '@/lib/order-pricing'
import { getShopScope } from '@/lib/catalog/scope'
import { planSplit } from '@/lib/vendor-orders/split'
import { computeAutoDiscounts } from '@/lib/discounts'
import { getRules as getDiscountRules } from '@/app/api/discount-rules/route'
import { getPathaoConfig } from '@/lib/logistics-config'
import { expressEligibility } from '@/lib/delivery-zone'
import { getSiteSettings } from '@/lib/site-settings'
import { effectiveSiteMode } from '@/lib/site-mode'
import { providers, quoteAll } from '@/lib/delivery/registry'
import { aggregatePackage, buildParcel } from '@/lib/delivery/parcel'
import { normaliseNepalMobile } from '@/lib/delivery/phone'
import { resolveAddress } from '@/lib/delivery/resolve-address-server'
import { applyDeliveryRules } from '@/lib/delivery/rules'
import { hashItems, signQuote } from '@/lib/delivery/quote-token'
import { quoteSecret } from '@/lib/delivery/quote-secret'
import { buildQuote, cityChoicesOf } from '@/lib/delivery/quote'
import {
  SHIPPING_LOOKUPS_PER_WINDOW, SHIPPING_LOOKUP_WINDOW_MS, shippingLookupBucket, usablePin,
} from '@/lib/delivery/quick-form'

// POST /api/shipping/quote (spec section 6): the delivery options for a mobile number, a free-text
// address and the cart, each with what the customer pays and a signed token for /api/orders.
//
//   in  { phone, name, address, lat?, lng?, items: [{ productId, variantId?, quantity }], pick? }
//   out { resolved, city, needsArea, options: (DeliveryOption & { finalCharge, free, freeReason, token })[], errors, unresolved }
//
// The parcel (weight and sides, summed the way aggregateOrderPackage does) and the subtotal come
// from the database, for the house package only: seller packages are priced by
// /api/checkout/quote from each shop's own terms.

// The form asks again after every pause in typing, and customers behind one mobile-carrier
// address share a bucket, so the limit is generous: it is there to stop a script, not a shopper.
// The bucket and its size are shared with /api/shipping/city (shippingLookupBucket).
const MIN_ADDRESS = 6

const bad = (error: string) => Response.json({ error }, { status: 400 })

export async function POST(req: Request) {
  // No address from the proxy: every visitor would share one bucket and lock each other out of
  // the checkout, so nothing is counted.
  const ip = clientIp(req)
  if (ip !== 'unknown') {
    const key = shippingLookupBucket(ip)
    const wait = blockedFor(key, SHIPPING_LOOKUPS_PER_WINDOW)
    if (wait > 0) return tooManyAttempts(wait)
    recordAttempt(key, SHIPPING_LOOKUP_WINDOW_MS)
  }

  let body: Record<string, unknown>
  try {
    const parsed = await req.json()
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return bad('Invalid request')
    body = parsed as Record<string, unknown>
  } catch {
    return bad('Invalid request')
  }

  if (!normaliseNepalMobile(typeof body.phone === 'string' ? body.phone : '')) {
    return bad('Enter a 10-digit mobile number starting 98 or 97')
  }
  const address = typeof body.address === 'string' ? body.address.trim() : ''
  if (address.length < MIN_ADDRESS) return bad(`Enter your address (at least ${MIN_ADDRESS} characters)`)
  // A pin outside Nepal is not used (the answer says `pinIgnored`): the text alone resolves, so
  // a saved address with bad coordinates still checks out.
  const { pin, pinIgnored } = usablePin(body.lat, body.lng)

  // The cart as sent: its hash goes into every token, and /api/orders compares it.
  const items = Array.isArray(body.items) ? body.items : []
  const lines = items.map(it => {
    const o = (it ?? {}) as Record<string, unknown>
    return {
      productId: typeof o.productId === 'string' ? o.productId : '',
      variantId: typeof o.variantId === 'string' && o.variantId ? o.variantId : null,
      quantity:  Number(o.quantity),
      // A line from a store offer only, so every other cart hashes exactly as before offers.
      ...(typeof o.offerId === 'string' && o.offerId ? { offerId: o.offerId } : {}),
    }
  })

  // Prices from the database. An unknown, inactive or blocked product, a gone variant or a bad
  // quantity is refused here as it would be by /api/orders; so is an offer the till would refuse.
  const scope = await getShopScope()
  const priced = await priceOrderLines(lines.map(l => ({ id: l.productId, variantId: l.variantId, quantity: l.quantity, offerId: l.offerId })), new Date(), scope)
  if (!priced.ok) return bad(priced.error)
  const house = planSplit(priced.lines, scope.platformShopIds, {}).house

  const resolved = await resolveAddress(
    address,
    pin,
    typeof body.pick === 'string' && body.pick ? body.pick : undefined,
  )

  // A cart with only seller items: no house package to deliver, but the resolved address still
  // tells the page the district for the seller quote.
  if (!house) {
    return Response.json({ resolved: resolved.dest, city: resolved.city, needsArea: cityChoicesOf(resolved), options: [], errors: [], unresolved: false, ...(pinIgnored ? { pinIgnored } : {}) })
  }

  const products = await prisma.product.findMany({
    // priceOrderLines already refused a blocked line; the filter keeps the blacklist audit plain.
    where:  { id: { in: [...new Set(house.lines.map(l => l.id))] }, blockedAt: null },
    select: { id: true, weight: true, length: true, width: true, height: true, freeDelivery: true },
  })
  const byId = new Map(products.map(p => [p.id, p]))
  const pkg = aggregatePackage(house.lines.map(l => {
    const p = byId.get(l.id)
    return { quantity: l.quantity, weight: p?.weight, length: p?.length, width: p?.width, height: p?.height }
  }))
  const parcel = {
    ...buildParcel({
      cart: pkg, quantity: house.lines.reduce((n, l) => n + l.quantity, 0),
      subtotal: house.subtotal, codAmount: house.subtotal,
    }),
    shopId: null,
  }

  // The store's delivery rules, read the way the checkout and /api/orders read them.
  const [site, modeRow, thresholdRow, discountRules, pathaoCfg, active] = await Promise.all([
    getSiteSettings(),
    prisma.appSetting.findUnique({ where: { key: 'DELIVERY_MODE' } }).catch(() => null),
    prisma.appSetting.findUnique({ where: { key: 'FREE_DELIVERY_THRESHOLD' } }).catch(() => null),
    getDiscountRules(),
    getPathaoConfig().catch(() => ({ storeAddress: '', storeName: '' })),
    Promise.all(providers.map(p => p.isActive({ shopId: null }).catch(() => false))),
  ])
  const threshold = thresholdRow ? parseInt(thresholdRow.value, 10) : NaN

  const answer = await buildQuote({
    resolved,
    parcel,
    rules: {
      subtotal:      house.subtotal,
      deliveryMode:  modeRow?.value === 'FREE' ? 'FREE' : 'PAID',
      freeThreshold: Number.isFinite(threshold) ? threshold : null,
      items:         house.lines.map(l => ({ lineTotal: l.price * l.quantity, freeDelivery: byId.get(l.id)?.freeDelivery === true })),
      subsidy:       computeAutoDiscounts(discountRules, house.subtotal).deliverySubsidy,
    },
    // No same-day Express during a site holiday that takes orders: nothing is sent before its dispatch day.
    expressAvailable: effectiveSiteMode(site.maintenance, new Date()).dispatchFrom === null
      && resolved.dest.inValley && expressEligibility(resolved.dest.inValley).expressAvailable,
    anyPartnerActive: active.some(Boolean),
    pndBranchesUnavailable: resolved.pndBranchesUnavailable,
    storeAddress:     pathaoCfg.storeAddress || pathaoCfg.storeName || 'Balapasa Store',
    itemsHash:        hashItems(lines),
    secret:           quoteSecret(),
    now:              Date.now(),
  }, { quoteAll, applyDeliveryRules, signQuote })

  return Response.json(pinIgnored ? { ...answer, pinIgnored } : answer)
}
