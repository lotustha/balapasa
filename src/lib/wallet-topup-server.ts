import 'server-only'
import { prisma } from '@/lib/prisma'
import { TOPUP_KEY, parseTopUpConfig, topUpPaidMatches, topUpCreditable, type TopUpConfig } from '@/lib/wallet-topup'

export async function getTopUpConfig(): Promise<TopUpConfig> {
  const row = await prisma.appSetting.findUnique({ where: { key: TOPUP_KEY }, select: { value: true } }).catch(() => null)
  return parseTopUpConfig(row?.value)
}

/**
 * Credits a confirmed top-up exactly once. The caller has already verified the gateway's
 * answer (eSewa signature + status API COMPLETE, or Khalti lookup Completed); this checks the
 * paid amount matches, then in one transaction flips the row from PENDING to PAID and adds the
 * credit. A replayed callback finds the row no longer PENDING and changes nothing.
 */
export async function creditTopUp(opts: {
  topUpId: string
  method: 'ESEWA' | 'KHALTI'
  paidAmount: unknown
  transactionId: string
  pidx?: string
}): Promise<{ ok: boolean; reason?: string; balance?: number }> {
  const topUp = await prisma.walletTopUp.findUnique({ where: { id: opts.topUpId } })
  if (!topUp) return { ok: false, reason: 'not_found' }
  if (topUp.method !== opts.method) return { ok: false, reason: 'method_mismatch' }
  if (opts.method === 'KHALTI' && (!opts.pidx || topUp.pidx !== opts.pidx)) return { ok: false, reason: 'pidx_mismatch' }
  if (!topUpCreditable(topUp.status)) return { ok: true, reason: 'already_credited' }
  if (!topUpPaidMatches(topUp.amount, opts.paidAmount)) {
    console.error(`[wallet] top-up ${topUp.id}: paid ${String(opts.paidAmount)} for ${topUp.amount}, not credited`)
    return { ok: false, reason: 'amount_mismatch' }
  }
  return prisma.$transaction(async tx => {
    const flipped = await tx.walletTopUp.updateMany({
      // PENDING, or FAILED by the 48-hour re-check and paid after all: the money arrived, so it
      // is credited (topUpCreditable). PAID never matches, so a top-up is credited once.
      where: { id: topUp.id, status: { in: ['PENDING', 'FAILED'] } },
      data: { status: 'PAID', transactionId: opts.transactionId, creditedAt: new Date() },
    })
    if (flipped.count !== 1) return { ok: true, reason: 'already_credited' }
    const credit = await tx.storeCredit.upsert({
      where: { userId: topUp.userId }, update: {}, create: { userId: topUp.userId, balance: 0 },
    })
    // An increment, so a checkout spending credit at the same moment is never overwritten.
    const { balance } = await tx.storeCredit.update({
      where: { id: credit.id }, data: { balance: { increment: topUp.amount } }, select: { balance: true },
    })
    await tx.storeCreditTransaction.create({
      data: {
        creditId: credit.id, amount: topUp.amount, balanceAfter: balance, type: 'GRANT',
        reason: `Wallet top-up via ${opts.method === 'ESEWA' ? 'eSewa' : 'Khalti'} (${opts.transactionId})`,
      },
    })
    return { ok: true, balance }
  })
}

/**
 * Asks the gateways again about top-ups still PENDING (a customer who closed the browser before
 * the return, or a gateway that said "Pending" at first), and credits the ones now confirmed,
 * through creditTopUp, so a top-up is never credited by hand and then again by a reloaded page.
 * Ones still unpaid after 48 hours are marked FAILED. Run by /api/cron/wallet-topups and by the
 * admin's "Re-check" button.
 */
export async function recheckPendingTopUps(now: Date = new Date()): Promise<{ checked: number; credited: number; failed: number }> {
  const { esewaStatusCheck, khaltiLookup } = await import('@/lib/payment')
  const pending = await prisma.walletTopUp.findMany({
    where: { status: 'PENDING', createdAt: { lte: new Date(now.getTime() - 2 * 60_000) } },
    orderBy: { createdAt: 'asc' }, take: 100,
  })
  let credited = 0, failed = 0
  for (const t of pending) {
    try {
      if (t.method === 'ESEWA') {
        const s = await esewaStatusCheck(t.id, Math.round(t.amount))
        // The status API is asked for this id and this amount: COMPLETE means exactly it was paid.
        if (s.status === 'COMPLETE') {
          const r = await creditTopUp({ topUpId: t.id, method: 'ESEWA', paidAmount: t.amount, transactionId: s.ref_id ?? t.id })
          if (r.ok) credited++
          continue
        }
      } else if (t.method === 'KHALTI' && t.pidx) {
        const l = await khaltiLookup(t.pidx)
        if (l.status === 'Completed') {
          const r = await creditTopUp({ topUpId: t.id, method: 'KHALTI', pidx: t.pidx, paidAmount: l.total_amount / 100, transactionId: l.transaction_id ?? t.pidx })
          if (r.ok) credited++
          continue
        }
      }
    } catch (e) {
      console.warn(`[wallet] re-check of top-up ${t.id} failed (will retry):`, e)
      continue
    }
    if (now.getTime() - t.createdAt.getTime() > 48 * 3_600_000) {
      const r = await prisma.walletTopUp.updateMany({ where: { id: t.id, status: 'PENDING' }, data: { status: 'FAILED' } })
      failed += r.count
    }
  }
  return { checked: pending.length, credited, failed }
}
