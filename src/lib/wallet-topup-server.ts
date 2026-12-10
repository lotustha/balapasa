import 'server-only'
import { prisma } from '@/lib/prisma'
import { TOPUP_KEY, parseTopUpConfig, topUpPaidMatches, type TopUpConfig } from '@/lib/wallet-topup'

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
  if (topUp.status === 'PAID') return { ok: true, reason: 'already_credited' }
  if (!topUpPaidMatches(topUp.amount, opts.paidAmount)) {
    console.error(`[wallet] top-up ${topUp.id}: paid ${String(opts.paidAmount)} for ${topUp.amount}, not credited`)
    return { ok: false, reason: 'amount_mismatch' }
  }
  return prisma.$transaction(async tx => {
    const flipped = await tx.walletTopUp.updateMany({
      where: { id: topUp.id, status: 'PENDING' },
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
