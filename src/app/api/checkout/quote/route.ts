import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getShopScope } from '@/lib/catalog/scope'
import { priceOrderLines } from '@/lib/order-pricing'
import { getSellingSettings } from '@/lib/vendor-orders/settings'
import { planSplit, numbered, returnsLine } from '@/lib/vendor-orders/split'
import { parseTerms, packageDelivery, noDeliveryLine } from '@/lib/vendor-orders/delivery-terms'
import { sellerLineKey } from '@/lib/vendor-orders/checkout-view'

// The checkout's packages, before anything is placed: who sells each, its lines, its subtotal
// and, for a seller's package, its delivery charge from the shop's own terms. The checkout page
// is built from this answer. It writes nothing, asks no courier, and never says a pickup
// address, a rate or a credit figure.
//
// The house package's charge and total are null: the customer still picks a delivery option
// quoted from the platform's couriers, and the page computes the house total from this
// package's own items and subtotal, never from the whole cart.

export const dynamic = 'force-dynamic'

type ShopRef = { id: string; name: string; slug: string }

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 100) : null)

export async function POST(req: NextRequest) {
  let body: { items?: unknown; district?: unknown; city?: unknown; split?: unknown }
  try {
    body = await req.json()
  } catch {
    return Response.json({ error: 'Send the cart as JSON.' }, { status: 400 })
  }
  if (!body || typeof body !== 'object' || body.split !== 1) {
    return Response.json({ error: 'This checkout needs to be reloaded.' }, { status: 400 })
  }

  try {
    const scope = await getShopScope()
    const priced = await priceOrderLines(body.items, new Date(), scope, { tolerateBlocks: true })
    if (!priced.ok) return Response.json({ error: priced.error }, { status: priced.status })

    const district = text(body.district)
    const city = text(body.city)
    const place = district ?? city
    const dest = { district, city }

    // Every shop named by a line, priced or blocked, in one read. Only what the answer may carry
    // and what the charge needs: no pickup address, no rate, no credit.
    const shopIds = [...new Set([...priced.lines, ...(priced.blocked ?? [])].map(l => l.shopId).filter((x): x is string => !!x))]
    const shops = shopIds.length === 0 ? [] : await prisma.shop.findMany({
      where:  { id: { in: shopIds } },
      select: {
        id: true, name: true, slug: true, pickupDistrict: true,
        deliveryLocal: true, deliveryElsewhere: true, freeDeliveryOver: true, deliversTo: true, deliveryExcluded: true,
      },
    })
    const byId = new Map(shops.map(s => [s.id, s]))
    const names: Record<string, string> = {}
    for (const s of shops) names[s.id] = s.name

    // A line whose shop may not be ordered from. A hidden shop is not named.
    // A line bought from a store offer whose shop is closed carries its offerId, so the page takes
    // out that line and not the product bought from its own shop.
    const blocked: { id: string; shopName: string | null; message: string; offerId?: string }[] = (priced.blocked ?? []).map(b => ({
      id: b.id,
      shopName: b.block !== 'hidden' && b.shopId ? names[b.shopId] ?? null : null,
      message: b.message,
      ...(b.offerId ? { offerId: b.offerId } : {}),
    }))

    const split = planSplit(priced.lines, scope.platformShopIds, names)
    const { deliveryMaxRs } = await getSellingSettings()

    // A seller package's charge, once a place is given. A shop that does not deliver there has
    // all its items moved to `blocked` with the sentence, and the other packages stand.
    const charged = new Map<string, { charge: number | null; freeOver: number | null }>()
    const kept = split.vendor.filter(pkg => {
      const shop = byId.get(pkg.shopId as string)
      const parsed = shop ? parseTerms({
        deliveryLocal: shop.deliveryLocal, deliveryElsewhere: shop.deliveryElsewhere, freeDeliveryOver: shop.freeDeliveryOver,
        deliversTo: shop.deliversTo, excluded: shop.deliveryExcluded,
      }, deliveryMaxRs) : null
      const terms = parsed && 'terms' in parsed ? parsed.terms : null
      if (!place) {
        charged.set(pkg.key, { charge: null, freeOver: terms?.freeDeliveryOver ?? null })
        return true
      }
      const d = terms && shop?.pickupDistrict ? packageDelivery(terms, shop.pickupDistrict, dest, pkg.subtotal) : { refused: true as const }
      if (d.refused) {
        const sentence = noDeliveryLine(pkg.shopName ?? 'This shop', place)
        for (const l of pkg.lines) blocked.push({ id: l.id, shopName: pkg.shopName, message: sentence, ...(l.offerId ? { offerId: l.offerId } : {}) })
        return false
      }
      charged.set(pkg.key, { charge: d.charge, freeOver: terms?.freeDeliveryOver ?? null })
      return true
    })

    const cashOnly = kept.length > 0
    const packages = numbered({ house: split.house, vendor: kept }).map(({ pkg, packageNo, packageCount }) => {
      const itemIds = [...new Set(pkg.lines.map(l => l.id))]
      // itemIds cannot tell a product bought from its own shop from the same product bought from
      // another store's offer; the page matches its lines on lineKeys (itemIds stays for old pages).
      const lineKeys = [...new Set(pkg.lines.map(sellerLineKey))]
      if (pkg.shopId === null) {
        return {
          key: pkg.key, packageNo, packageCount, shop: null, itemIds, lineKeys, subtotal: pkg.subtotal,
          deliveryCharge: null, freeDeliveryOver: null, total: null, cashOnDelivery: cashOnly, returnsLine: null,
        }
      }
      const s = byId.get(pkg.shopId)!
      const shop: ShopRef = { id: s.id, name: s.name, slug: s.slug }
      const c = charged.get(pkg.key)!
      return {
        key: pkg.key, packageNo, packageCount, shop, itemIds, lineKeys, subtotal: pkg.subtotal,
        deliveryCharge: c.charge,
        freeDeliveryOver: c.freeOver,
        total: c.charge === null ? null : pkg.subtotal + c.charge,
        cashOnDelivery: true,
        returnsLine: returnsLine(s.name),
      }
    })

    return Response.json({ packages, blocked, cashOnly })
  } catch (err) {
    console.error('[checkout/quote]', err)
    return Response.json({ error: 'Could not work out your delivery. Please try again.' }, { status: 500 })
  }
}
