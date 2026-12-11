import type { NextRequest } from 'next/server'
import type { Prisma, VendorStatus } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { CHECKOUT_KEY, LIVE_KEY } from '@/lib/catalog/shop-state'
import { TICK_KEY, TICK_FRESH_MINUTES, tickAge, tickFresh } from '@/lib/vendor-orders/tick-rules'

export const dynamic = 'force-dynamic'

const STATUSES: VendorStatus[] = ['PENDING', 'ACTIVE', 'REJECTED', 'SUSPENDED']

// GET /api/admin/vendors?status=: every vendor with its shops' sync health at a glance.
// An application counts as pending only once the applicant has verified their email.
// `listingsLive` is the switch that puts other sellers' listed shops on the store; `checkoutLive`
// the second one, that lets selling shops take orders (it does nothing while listings are off).
export async function GET(req: NextRequest) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error

  const status = req.nextUrl.searchParams.get('status') as VendorStatus | null
  const where: Prisma.VendorWhereInput = status && STATUSES.includes(status)
    ? { status, ...(status === 'PENDING' ? { submittedAt: { not: null } } : {}) }
    : { OR: [{ status: { not: 'PENDING' } }, { submittedAt: { not: null } }] }

  const [vendors, counts, pendingCount, live] = await Promise.all([
    prisma.vendor.findMany({
      where,
      orderBy: [{ isPlatform: 'desc' }, { createdAt: 'desc' }],
      select: {
        id: true, name: true, contactName: true, phone: true, email: true, status: true, isPlatform: true, submittedAt: true, createdAt: true,
        shops: { where: { status: { not: 'ARCHIVED' } }, select: { id: true, name: true, status: true, connection: { select: { status: true, lastSyncAt: true } } } },
        _count: { select: { members: true } },
      },
    }),
    prisma.vendor.groupBy({ by: ['status'], where: { OR: [{ status: { not: 'PENDING' } }, { submittedAt: { not: null } }] }, _count: true }),
    prisma.vendor.count({ where: { status: 'PENDING', submittedAt: { not: null } } }),
    prisma.$queryRaw<{ key: string; value: string }[]>`SELECT key, value FROM app_settings WHERE key IN (${LIVE_KEY}, ${CHECKOUT_KEY}, ${TICK_KEY}, 'DARAZ_SELLER_CONNECT')`,
  ])
  const now = new Date()
  const stamp = live.find(r => r.key === TICK_KEY)?.value
  return Response.json({
    vendors,
    pendingCount,
    listingsLive: live.some(r => r.key === LIVE_KEY && r.value === 'true'),
    checkoutLive: live.some(r => r.key === CHECKOUT_KEY && r.value === 'true'),
    // Sellers may connect Daraz themselves (staff always can). Off until the owner has tested it with a third seller.
    sellerConnect: live.some(r => r.key === 'DARAZ_SELLER_CONNECT' && r.value === 'true'),
    // The deadline job's last run. Seller checkout is live only while it is fresh.
    tick: { at: stamp ?? null, age: tickAge(stamp, now), fresh: tickFresh(stamp, now, TICK_FRESH_MINUTES) },
    counts: Object.fromEntries(STATUSES.map(s => [s, counts.find(c => c.status === s)?._count ?? 0])),
  })
}
