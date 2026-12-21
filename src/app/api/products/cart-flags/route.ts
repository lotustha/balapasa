import { NextRequest, after } from 'next/server'
import { settleModeBoundaries } from '@/lib/modes-settle'
import { settleHappyHour } from '@/lib/happy-hour-settle'
import { prisma } from '@/lib/prisma'
import { getBundleComponents, bundleAvailability } from '@/lib/bundle'
import { getCurrentUser } from '@/lib/auth'
import { hasRole } from '@/lib/admin-access'
import { blockFor, canOpen, cartFlagBlock, isPlatformProduct } from '@/lib/catalog/shop-state'
import { getShopScope, shopNameFor } from '@/lib/catalog/scope'

// Lightweight lookup used by checkout to know which cart items qualify for
// free delivery without dragging full product detail into the cart context.
//
// A caller that sends `split: 1` (the website's cart and checkout, piece 4) also gets each
// product's seller as `shop` (null for the house: no shop or a platform shop), and a seller's
// product that may be ordered is active. Any other caller, the mobile apps included, gets
// piece 3's answer whatever the switches say: a seller's product is not active, 'not-open'.
export async function POST(req: NextRequest) {
  // Cached pages catch up at a mode's start or end; after the response, never in its way.
  after(() => settleModeBoundaries(new Date()))
  after(() => settleHappyHour(new Date()))
  try {
    const body = await req.json() as { ids?: unknown; split?: unknown }
    const marked = body.split === 1
    const ids  = Array.isArray(body.ids) ? body.ids.filter((x): x is string => typeof x === 'string') : []
    if (ids.length === 0) return Response.json({ flags: {} })

    const found = await prisma.product.findMany({
      where:  { id: { in: ids } },
      select: { id: true, freeDelivery: true, isTaxable: true, isActive: true, stock: true, trackInventory: true, name: true, kind: true, shopId: true, blockedAt: true, reviewState: true },
    })
    // A product the caller could not open is left out here, so below it is reported exactly
    // like an id that does not exist: not active, and no name.
    const scope = await getShopScope()
    const hidden = found.filter(r => !canOpen(scope, r))
    const staff = hidden.length > 0 && hasRole((await getCurrentUser().catch(() => null))?.role, 'STAFF')
    const rows = staff ? found : found.filter(r => canOpen(scope, r))
    const flags: Record<string, boolean> = {}
    const taxable: Record<string, boolean> = {}
    // `reason` and `shopName` are present only for a product that is visible and cannot be
    // ordered (a shop closed for the day, a seller's shop): the four other keys never change type.
    const validity: Record<string, {
      active: boolean; stock: number; trackInventory: boolean; name: string
      reason?: 'not-open' | 'closed' | 'busy'; shopName?: string
      // Only for a shop on holiday or in maintenance: which, and a holiday's first day back.
      why?: 'holiday' | 'maintenance' | 'hold'; until?: string
      shop?: { id: string; name: string; slug: string } | null
    }> = {}
    for (const r of rows) {
      flags[r.id]    = !!r.freeDelivery
      taxable[r.id]  = !!r.isTaxable
      validity[r.id] = { active: r.isActive, stock: r.stock, trackInventory: r.trackInventory, name: r.name }
    }
    // Bundles: the row's own stock is unused — derive how many whole bundles are
    // fulfillable from current component stock and force trackInventory:true so
    // the checkout stock guard treats an exhausted bundle as out of stock with
    // zero client changes (same `validity` shape).
    for (const r of rows.filter(r => r.kind === 'BUNDLE')) {
      const avail = bundleAvailability(await getBundleComponents(r.id, scope))
      validity[r.id] = { active: r.isActive, stock: avail, trackInventory: true, name: r.name }
    }
    // The order gate, said the way the order route will say it: a product that cannot be
    // ordered is not active, with the reason when there is one to tell the customer.
    // Without the marker no seller shop is selling, exactly as in piece 3.
    const gate = marked ? scope : { ...scope, sellingShopIds: [], vendorOrderShopIds: [] }
    const names = new Map<string | null, string | null>()
    for (const r of rows) {
      const block = blockFor(gate, r.shopId)
      if (!block) continue
      validity[r.id].active = false
      if (block === 'hidden') continue
      if (!names.has(r.shopId)) names.set(r.shopId, await shopNameFor(scope, r.shopId))
      // A busy seller's shop (only while checkout is live) gets its own reason; nothing else changes.
      // A product with no shop is the house shop's: its holiday or maintenance is said the same way.
      const sid = r.shopId ?? scope.houseShopId
      const detail = sid ? { reason: scope.closed[sid], until: scope.closedUntil?.[sid], held: scope.held?.[sid] === true } : undefined
      Object.assign(validity[r.id], cartFlagBlock(block, names.get(r.shopId), detail))
    }
    // The marker: who sells each product, so the cart can group by seller. One read.
    if (marked) {
      const sellerIds = [...new Set(rows.map(r => r.shopId).filter((s): s is string => !!s && !isPlatformProduct(scope, s)))]
      const shops = sellerIds.length === 0 ? [] : await prisma.shop.findMany({
        where: { id: { in: sellerIds } }, select: { id: true, name: true, slug: true },
      })
      const byId = new Map(shops.map(s => [s.id, s]))
      for (const r of rows) validity[r.id].shop = r.shopId ? byId.get(r.shopId) ?? null : null
    }
    // ids the lookup couldn't find at all = deleted between add-to-cart and now
    for (const id of ids) {
      if (!validity[id]) validity[id] = marked ? { active: false, stock: 0, trackInventory: true, name: '', shop: null } : { active: false, stock: 0, trackInventory: true, name: '' }
    }
    return Response.json({ flags, taxable, validity })
  } catch {
    return Response.json({ flags: {}, taxable: {}, validity: {} })
  }
}
