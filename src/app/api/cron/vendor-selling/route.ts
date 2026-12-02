import { NextRequest } from 'next/server'
import { runTick } from '@/lib/vendor-orders/tick'

export const dynamic = 'force-dynamic'

// POST (or GET, for easy curl) /api/cron/vendor-selling
// The selling tick (src/lib/vendor-orders/tick.ts): sellers' deadlines, credit notices, rate
// changes whose day has come, the daily reconciliation. Run every five minutes from the server's
// cron. Checkout for sellers stays live only while this job has run in the last hour.
//
// Auth, as /api/cron/billing: `Authorization: Bearer <CRON_SECRET>` or `?token=<CRON_SECRET>`.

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

async function run(): Promise<Response> {
  try {
    return Response.json({ ok: true, ...(await runTick()) })
  } catch (e) {
    console.error('[cron/vendor-selling]', e)
    return Response.json({ ok: false, error: 'The tick failed. See the server log.' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const denied = authorize(req)
  if (denied) return denied
  return run()
}

// Accept GET as well so the job can be triggered with a plain curl.
export async function GET(req: NextRequest) {
  const denied = authorize(req)
  if (denied) return denied
  return run()
}
