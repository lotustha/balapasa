import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getCurrentUser } from '@/lib/auth'
import { publicEmail } from '@/lib/phone-auth'
import { esewaFormData, getEsewaPaymentUrl, khaltiInitiate } from '@/lib/payment'
import { topUpAmountError } from '@/lib/wallet-topup'
import { getTopUpConfig } from '@/lib/wallet-topup-server'

export const dynamic = 'force-dynamic'
const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000'

// GET: whether top-up is open, and its limits. Public: the app and the store-credit page
// decide from it whether to show the button.
export async function GET() {
  const { enabled, min, max } = await getTopUpConfig()
  return Response.json({ enabled, min, max }, { headers: { 'Cache-Control': 'no-store' } })
}

// POST { amount, method: 'esewa' | 'khalti' }: starts a top-up for the signed-in customer.
// Returns what the gateway needs: eSewa's form (action + fields), or Khalti's payment_url. Both
// also get payUrl, one link the app can open in the browser (for eSewa, a page on this site that
// posts the form; for Khalti, Khalti's own page).
export async function POST(req: NextRequest) {
  const user = await getCurrentUser()
  if (!user) return Response.json({ error: 'Please sign in' }, { status: 401 })
  const body = await req.json().catch(() => ({})) as { amount?: unknown; method?: unknown }
  const cfg = await getTopUpConfig()
  const error = topUpAmountError(cfg, body.amount)
  if (error) return Response.json({ error }, { status: cfg.enabled ? 400 : 404 })
  const amount = body.amount as number
  const method = body.method === 'khalti' ? 'KHALTI' : body.method === 'esewa' ? 'ESEWA' : null
  if (!method) return Response.json({ error: 'Choose eSewa or Khalti' }, { status: 400 })

  // At most 10 top-ups started an hour per customer, whatever became of them.
  const recent = await prisma.walletTopUp.count({
    where: { userId: user.sub, createdAt: { gte: new Date(Date.now() - 3_600_000) } },
  })
  if (recent >= 10) return Response.json({ error: 'Too many top-ups started. Please try again later.' }, { status: 429 })

  const topUp = await prisma.walletTopUp.create({ data: { userId: user.sub, amount, method } })

  if (method === 'ESEWA') {
    const payUrl = `${APP_URL}/wallet/pay/${topUp.id}`
    const [fields, action] = await Promise.all([esewaFormData(topUp.id, amount, 0, 'wallet'), getEsewaPaymentUrl()])
    return Response.json({ id: topUp.id, method: 'esewa', action, fields, payUrl })
  }
  const profile = await prisma.profile.findUnique({ where: { id: user.sub } })
  const khalti = await khaltiInitiate({
    orderId: topUp.id, orderName: 'Bala Pasa wallet top-up', amount,
    customerName: profile?.name ?? user.name ?? 'Customer',
    // A phone-only account's placeholder email never goes to Khalti ('' as for a missing email).
    customerEmail: publicEmail(user.email ?? profile?.email ?? '') ?? '', customerPhone: profile?.phone ?? '',
    kind: 'wallet',
  })
  if (khalti.error || !khalti.payment_url || !khalti.pidx) {
    await prisma.walletTopUp.update({ where: { id: topUp.id }, data: { status: 'FAILED' } })
    return Response.json({ error: 'Could not start Khalti payment. Please try again.' }, { status: 502 })
  }
  await prisma.walletTopUp.update({ where: { id: topUp.id }, data: { pidx: khalti.pidx } })
  return Response.json({ id: topUp.id, method: 'khalti', payment_url: khalti.payment_url, payUrl: khalti.payment_url })
}
