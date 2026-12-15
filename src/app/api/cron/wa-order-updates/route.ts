import { NextRequest } from 'next/server'
import { sendOrderUpdates } from '@/lib/chat-bot/order-updates'

export const dynamic = 'force-dynamic'

// GET /api/cron/wa-order-updates: every minute. Messages house-order customers on WhatsApp about
// each status change (WA_ORDER_UPDATES, for orders placed from WA_ORDER_UPDATES_SINCE on).
// Auth as /api/cron/modes: `Authorization: Bearer <CRON_SECRET>` or `?token=<CRON_SECRET>`.
function authorize(req: NextRequest): Response | null {
  const secret = process.env.CRON_SECRET
  if (!secret) return Response.json({ error: 'CRON_SECRET not configured' }, { status: 500 })
  const bearer = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '')
  const token = req.nextUrl.searchParams.get('token')
  if (bearer !== secret && token !== secret) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  return null
}

export async function GET(req: NextRequest) {
  const denied = authorize(req)
  if (denied) return denied
  try {
    const counts = await sendOrderUpdates()
    return Response.json({ ok: true, ...counts }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    console.error('[cron/wa-order-updates] run failed', e instanceof Error ? e.message : e)
    return Response.json({ ok: false, error: 'run failed' }, { status: 500, headers: { 'Cache-Control': 'no-store' } })
  }
}
