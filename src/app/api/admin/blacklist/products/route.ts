import { revalidatePath } from 'next/cache'
import { requireRole } from '@/lib/auth'
import { body } from '@/lib/vendor/http'
import { validateBlockInput } from '@/lib/catalog/blacklist'
import { blockProducts, productNotices } from '@/lib/catalog/blacklist-store'
import { sendBlacklistEmail } from '@/lib/vendor/emails'
import { cancelOrdersHolding } from '@/lib/vendor-orders/admin'
import { cancelBookingsFor } from '@/lib/vendor-orders/sponsored'

export const dynamic = 'force-dynamic'

// POST { productIds, reason, note, vendorNote?, cancelOpenOrders? } → { blocked, skipped }.
// Blocks up to 200 products, house or seller. Each product's key (its sku, or its id) gets one
// active block; one already blocked is skipped and named. The storefront drops them at once:
// products.blocked_at is set in the same transaction. One email per seller; house products email
// no one. With cancelOpenOrders, each open seller order (not yet with a courier) holding one of
// them is cancelled as an admin cancellation; house orders are left to the staff. Their running and
// future sponsored bookings are cancelled with the unused whole days refunded (`bookings`, when any).
export async function POST(req: Request) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const checked = validateBlockInput(await body(req), 'product')
  if ('error' in checked) return Response.json({ error: checked.error }, { status: 400 })

  const { blocked, skipped } = await blockProducts(checked.value, guard.user.sub)
  revalidatePath('/', 'layout')
  const orders = checked.value.cancelOpenOrders ? await cancelOrdersHolding(blocked.map(b => b.productId), guard.user.sub) : null

  let bookings = 0
  for (const b of blocked) bookings += (await cancelBookingsFor({ productId: b.productId }, guard.user.sub)).cancelled

  const notices = await productNotices(blocked.map(b => b.id))
  for (const n of notices) {
    await sendBlacklistEmail(n.to, { kind: 'product', names: n.names, reason: n.reason, vendorNote: n.vendorNote, lifted: false })
  }
  return Response.json({ blocked: blocked.length, skipped, ...(orders ? { orders } : {}), ...(bookings ? { bookings } : {}) })
}
