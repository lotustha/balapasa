import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { HAPPY_HOUR_KEY, happyHourWindow, parseHappyHour } from '@/lib/happy-hour'
import { endHappyHourSales, settleHappyHour } from '@/lib/happy-hour-settle'

export const dynamic = 'force-dynamic'

async function read() {
  const row = await prisma.appSetting.findUnique({ where: { key: HAPPY_HOUR_KEY }, select: { value: true } })
  return parseHappyHour(row?.value)
}

export async function GET() {
  const auth = await requireRole('MANAGER')
  if ('error' in auth) return auth.error
  const config = await read()
  const window = happyHourWindow(config, new Date())
  return Response.json({ config, liveUntil: window?.end ?? null })
}

// PUT: saves the happy hour (cleaned by parseHappyHour, so nothing out of range is stored). Any
// happy-hour sale already running ends first, so switching it off or changing it takes effect at
// once; then, when the new window is open now, it starts again with the new settings.
export async function PUT(req: NextRequest) {
  const auth = await requireRole('MANAGER')
  if ('error' in auth) return auth.error
  const body = await req.json().catch(() => null)
  const config = parseHappyHour(JSON.stringify(body ?? {}))
  const value = JSON.stringify(config)
  await prisma.appSetting.upsert({ where: { key: HAPPY_HOUR_KEY }, update: { value }, create: { key: HAPPY_HOUR_KEY, value } })
  const { ended } = await endHappyHourSales(new Date())
  const { applied } = await settleHappyHour(new Date(), { force: true })
  const window = happyHourWindow(config, new Date())
  return Response.json({ config, ended, applied, liveUntil: window?.end ?? null })
}
