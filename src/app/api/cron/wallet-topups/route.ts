import { NextRequest } from 'next/server'
import { recheckPendingTopUps } from '@/lib/wallet-topup-server'

export const dynamic = 'force-dynamic'

// GET /api/cron/wallet-topups: re-asks eSewa/Khalti about pending wallet top-ups and credits the
// confirmed ones (run every 10 minutes once top-up is switched on).
// Auth as /api/cron/modes: `Authorization: Bearer <CRON_SECRET>` or `?token=<CRON_SECRET>`.
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret) return Response.json({ error: 'CRON_SECRET not configured' }, { status: 500 })
  const bearer = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '')
  if (bearer !== secret && req.nextUrl.searchParams.get('token') !== secret) return Response.json({ error: 'Unauthorized' }, { status: 401 })
  return Response.json({ ok: true, ...(await recheckPendingTopUps()) }, { headers: { 'Cache-Control': 'no-store' } })
}
