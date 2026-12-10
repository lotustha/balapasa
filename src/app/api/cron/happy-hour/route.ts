import { NextRequest } from 'next/server'
import { settleHappyHour } from '@/lib/happy-hour-settle'

export const dynamic = 'force-dynamic'

// GET /api/cron/happy-hour: optional. Happy hour also opens from the busy routes; run every
// few minutes, this opens it on time in a quiet store too.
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
  const result = await settleHappyHour(new Date(), { force: true })
  return Response.json({ ok: true, ...result }, { headers: { 'Cache-Control': 'no-store' } })
}
