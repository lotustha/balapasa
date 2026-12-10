import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { TOPUP_KEY, parseTopUpConfig } from '@/lib/wallet-topup'
import { getTopUpConfig, recheckPendingTopUps } from '@/lib/wallet-topup-server'

export const dynamic = 'force-dynamic'

// GET: the wallet top-up switch and limits, plus the latest top-ups. PUT: saves them (ADMIN,
// since switching it on takes customers' money).
export async function GET() {
  const auth = await requireRole('MANAGER')
  if ('error' in auth) return auth.error
  const [config, recent] = await Promise.all([
    getTopUpConfig(),
    prisma.walletTopUp.findMany({ orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, userId: true, amount: true, method: true, status: true, transactionId: true, createdAt: true } }),
  ])
  return Response.json({ config, recent })
}

export async function PUT(req: NextRequest) {
  const auth = await requireRole('ADMIN')
  if ('error' in auth) return auth.error
  const body = await req.json().catch(() => null)
  const config = parseTopUpConfig(JSON.stringify(body ?? {}))
  const value = JSON.stringify(config)
  await prisma.appSetting.upsert({ where: { key: TOPUP_KEY }, update: { value }, create: { key: TOPUP_KEY, value } })
  return Response.json({ config })
}

// POST: re-check pending top-ups with the gateways now (credits the confirmed ones once).
export async function POST() {
  const auth = await requireRole('MANAGER')
  if ('error' in auth) return auth.error
  return Response.json(await recheckPendingTopUps())
}
