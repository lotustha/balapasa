import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { getHelloServiceConfig } from '@/lib/logistics-config'
import { hsnFetchLabelHtml } from '@/lib/helloservice'

// The printable Hello Service label for one booking, fetched with the keys of the account that
// booked it (the order's shop). ADMIN only, like the rest of /api/admin/logistics.
//
// The partner's HTML is served under a CSP sandbox: it runs in an opaque origin, so nothing in
// it can read this site's cookies or call its API.

export async function GET(_req: NextRequest, { params }: { params: Promise<{ trackingId: string }> }) {
  const auth = await requireRole('ADMIN')
  if ('error' in auth) return auth.error
  const { trackingId } = await params

  // any-order: a vendor shop's booking prints with that shop's own account.
  const order = await prisma.order.findFirst({
    where:  { carrierTrackingId: trackingId, shippingProvider: 'HELLOSERVICE' },
    select: { shopId: true },
  })
  if (!order) return Response.json({ error: 'No Hello Service booking with that tracking ID' }, { status: 404 })

  const cfg = await getHelloServiceConfig(order.shopId)
  if (!cfg.isActive) return Response.json({ error: 'Hello Service is not set up for this order\'s shop' }, { status: 400 })

  try {
    const html = await hsnFetchLabelHtml(cfg, trackingId)
    return new Response(html, {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': 'sandbox allow-scripts allow-modals allow-popups',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 })
  }
}
