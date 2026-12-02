import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { body } from '@/lib/vendor/http'
import { validateBlockInput } from '@/lib/catalog/blacklist'
import { banNotice, banSeller, matchingVendors } from '@/lib/catalog/blacklist-store'
import { stampPublicSinceQuietly } from '@/lib/catalog/admin'
import { sendBlacklistEmail } from '@/lib/vendor/emails'
import { suspendVendorOrders } from '@/lib/vendor-orders/admin'

export const dynamic = 'force-dynamic'

// GET ?vendorId=…[&ownerProfileIds=a,b] → { vendor, owners, matching }: what the seller ban
// dialog shows. `owners` are the vendor's owner profiles by name only (their email and phone are
// blocked when ticked); `matching` are other PENDING or ACTIVE sellers who share a phone, email or
// PAN with this one or with the ticked owners (all owners when the list is left out).
export async function GET(req: Request) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const params = new URL(req.url).searchParams
  const vendorId = params.get('vendorId')?.trim()
  if (!vendorId) return Response.json({ error: 'Choose a seller.' }, { status: 400 })
  const vendor = await prisma.vendor.findUnique({
    where: { id: vendorId },
    select: { id: true, name: true, status: true, isPlatform: true, bannedAt: true, members: { where: { isOwner: true }, orderBy: { createdAt: 'asc' }, select: { profileId: true } } },
  })
  if (!vendor) return Response.json({ error: 'Not found' }, { status: 404 })
  const profiles = vendor.members.length
    ? await prisma.profile.findMany({ where: { id: { in: vendor.members.map(m => m.profileId) } }, select: { id: true, name: true } })
    : []
  const nameOf = new Map(profiles.map(p => [p.id, p.name]))
  const raw = params.get('ownerProfileIds')
  const chosen = raw === null ? null : raw.split(',').map(s => s.trim()).filter(Boolean)
  const { members, ...rest } = vendor
  return Response.json({
    vendor: rest,
    owners: members.map(m => ({ profileId: m.profileId, name: nameOf.get(m.profileId) || 'Owner' })),
    matching: await matchingVendors(vendorId, chosen),
  })
}

// POST { vendorId, reason, note, vendorNote?, confirmName, ownerProfileIds? } → { banId, shops }.
// Bans a seller: every shop not banned already (archived ones too) is banned with the same reason,
// and its phone, email, PAN, Daraz seller ids and the ticked owners' email and phone are refused
// for new applications. The vendor's status is not touched, so a SUSPENDED vendor can be banned
// directly and stays SUSPENDED. The seller's name must be typed back (400); the website's own
// seller cannot be banned (409). One email, for the seller ban; none per shop. The vendor's website orders that are not with a courier yet are
// cancelled as admin cancellations, as a suspension does.
export async function POST(req: Request) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const checked = validateBlockInput(await body(req), 'seller')
  if ('error' in checked) return Response.json({ error: checked.error }, { status: 400 })
  const [vendorId] = checked.value.ids

  const out = await banSeller(vendorId, checked.value, guard.user.sub)
  if ('error' in out) return Response.json({ error: out.error }, { status: out.status })
  await stampPublicSinceQuietly()
  revalidatePath('/', 'layout')
  const orders = await suspendVendorOrders(vendorId, guard.user.sub)

  const notice = await banNotice('seller', out.banId, false)
  if (notice) await sendBlacklistEmail(notice.to, { kind: 'seller', names: notice.names, reason: notice.reason, vendorNote: notice.vendorNote, lifted: false })
  return Response.json({ banId: out.banId, shops: out.shopBanIds.length, orders })
}
