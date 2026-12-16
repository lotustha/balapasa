import { prisma } from '@/lib/prisma'
import { creditMove } from '@/lib/credit-move'
import type { Prisma, StoreCreditTxnType } from '@prisma/client'

export interface StoreCreditTxnView {
  id: string
  amount: number
  balanceAfter: number
  type: StoreCreditTxnType
  reason: string
  orderId: string | null
  createdAt: Date
}

// Current balance for a user (0 if they have no wallet row yet).
export async function getBalance(userId: string): Promise<number> {
  const row = await prisma.storeCredit.findUnique({ where: { userId }, select: { balance: true } })
  return row?.balance ?? 0
}

// Balance + recent ledger, for the account view and admin detail.
export async function getStoreCreditSummary(userId: string, take = 50): Promise<{ balance: number; transactions: StoreCreditTxnView[] }> {
  const row = await prisma.storeCredit.findUnique({
    where: { userId },
    include: { transactions: { orderBy: { createdAt: 'desc' }, take } },
  })
  if (!row) return { balance: 0, transactions: [] }
  return {
    balance: row.balance,
    transactions: row.transactions.map(t => ({
      id: t.id, amount: t.amount, balanceAfter: t.balanceAfter,
      type: t.type, reason: t.reason, orderId: t.orderId, createdAt: t.createdAt,
    })),
  }
}

// Apply a delta to a user's wallet and append a ledger row, atomically. Positive
// amount adds credit (GRANT/REFUND), negative removes it (ADJUSTMENT). The
// balance is floored at 0; the ledger records the *effective* delta applied, so
// `amount` and `balanceAfter` always stay internally consistent even when an
// adjustment is clamped. Checkout REDEMPTION does NOT use this — it runs a
// race-safe decrement inside the order transaction instead.
type CreditOpts = {
  userId: string
  amount: number
  type: StoreCreditTxnType
  reason: string
  orderId?: string | null
}

export async function adjustCredit(opts: CreditOpts): Promise<{ balance: number; applied: number }> {
  return prisma.$transaction(tx => adjustCreditTx(tx, opts))
}

// The same, inside a transaction the caller already holds (e.g. an order edit returning unused credit),
// so the wallet, its ledger row and the caller's own writes commit or roll back together.
export async function adjustCreditTx(tx: Prisma.TransactionClient, opts: CreditOpts): Promise<{ balance: number; applied: number }> {
  const { userId, amount, type, reason, orderId = null } = opts
  // The wallet row exists (created at 0 when new), then is locked until the transaction ends, so two
  // changes at once (a refund, a staff deduction, checkout's conditional decrement) run one after the
  // other and each starts from the balance the last one left. No change is lost.
  await tx.storeCredit.upsert({ where: { userId }, create: { userId, balance: 0 }, update: {} })
  const [credit] = await tx.$queryRaw<{ id: string; balance: number }[]>`
    SELECT id, balance FROM store_credits WHERE user_id = ${userId} FOR UPDATE`

  const { newBalance, applied } = creditMove(credit.balance, amount)

  await tx.storeCredit.update({ where: { id: credit.id }, data: { balance: newBalance } })
  await tx.storeCreditTransaction.create({
    data: { creditId: credit.id, amount: applied, balanceAfter: newBalance, type, reason, orderId },
  })
  return { balance: newBalance, applied }
}
