import { revalidatePath } from 'next/cache'
import { requireRole } from '@/lib/auth'
import { body } from '@/lib/vendor/http'
import { validateBlockInput } from '@/lib/catalog/blacklist'
import { banNotice, banShop } from '@/lib/catalog/blacklist-store'
import { stampPublicSinceQuietly } from '@/lib/catalog/admin'
import { sendBlacklistEmail } from '@/lib/vendor/emails'
import { cancelShopOrders } from '@/lib/vendor-orders/admin'
import { cancelBookingsFor } from '@/lib/vendor-orders/sponsored'

export const dynamic = 'force-dynamic'

// POST { shopId, reason, note, vendorNote?, confirmName } → { banId }. Bans one seller shop: it is
// hidden at once (shops.banned_at), its connection's Daraz seller id is blacklisted, and its vendor
// can look at it but change nothing. The shop's name must be typed back (400), and the website's
// own shops cannot be banned (409). Its Daraz connection is left exactly as it is. Its website
// orders that are not with a courier yet are cancelled as admin cancellations (holds released,
// stock back, customers told); handed-over ones finish. Its running and future sponsored bookings
// are cancelled with their unused whole days refunded.
export async function POST(req: Request) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const checked = validateBlockInput(await body(req), 'shop')
  if ('error' in checked) return Response.json({ error: checked.error }, { status: 400 })
  const [shopId] = checked.value.ids

  const out = await banShop(shopId, checked.value, guard.user.sub)
  if ('error' in out) return Response.json({ error: out.error }, { status: out.status })
  await stampPublicSinceQuietly()
  revalidatePath('/', 'layout')
  const orders = await cancelShopOrders(shopId, guard.user.sub)
  const bookings = await cancelBookingsFor({ shopId }, guard.user.sub)

  const notice = await banNotice('shop', out.banId, false)
  if (notice) await sendBlacklistEmail(notice.to, { kind: 'shop', names: notice.names, reason: notice.reason, vendorNote: notice.vendorNote, lifted: false })
  return Response.json({ banId: out.banId, orders, bookings })
}
