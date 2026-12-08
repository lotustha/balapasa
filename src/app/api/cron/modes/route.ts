import { NextRequest } from 'next/server'
import { settleModeBoundaries } from '@/lib/modes-settle'

export const dynamic = 'force-dynamic'

// GET /api/cron/modes: optional. Nothing depends on it: a mode starts and ends by the clock, and
// pages catch up through the busy routes and through ModeClock. Run every 5 minutes, it makes an
// idle store's cached pages follow a boundary sooner.
//
// Auth as /api/cron/billing: `Authorization: Bearer <CRON_SECRET>` or `?token=<CRON_SECRET>`.
function authorize(req: NextRequest): Response | null {
  const secret = process.env.CRON_SECRET
  // Never run unauthenticated, and never compare against an undefined secret.
  if (!secret) {
    return Response.json({ error: 'CRON_SECRET not configured' }, { status: 500 })
  }
  const bearer = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '')
  const token = req.nextUrl.searchParams.get('token')
  if (bearer !== secret && token !== secret) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }
  return null
}

export async function GET(req: NextRequest) {
  const denied = authorize(req)
  if (denied) return denied
  const { revalidated } = await settleModeBoundaries(new Date())
  return Response.json({ ok: true, revalidated }, { headers: { 'Cache-Control': 'no-store' } })
}
