import { khaltiOrderPaid, gatewayAmount } from '@/lib/payment-match'
import { creditTopUp } from '@/lib/wallet-topup-server'
import { redirect } from 'next/navigation'
import { prisma } from '@/lib/prisma'
import { esewaVerifyCallback, esewaStatusCheck, khaltiLookup } from '@/lib/payment'
import { markInvoicePaid } from '@/lib/billing'
import { pushOrderEvent } from '@/lib/push'
import { settleOrderCount } from '@/lib/catalog/shop-day'
import { HOUSE_ORDER } from '@/lib/vendor-orders/house'

type SearchParams = Promise<Record<string, string | string[] | undefined>>

function sp(v: string | string[] | undefined): string {
  return Array.isArray(v) ? v[0] ?? '' : v ?? ''
}

// A seller's order (shopId set) is paid in cash on delivery and never online: a reference that
// is one is sent to the failed page before any gateway is asked. Subscriptions and house orders
// go on exactly as before.
async function isSellerOrder(id: unknown): Promise<boolean> {
  if (typeof id !== 'string' || !id) return false
  try {
    // any-order: reads only the shop, to refuse a seller's order
    const head = await prisma.order.findUnique({ where: { id }, select: { shopId: true } })
    return head?.shopId != null
  } catch {
    return false
  }
}

export default async function CheckoutVerifyPage({
  searchParams,
}: {
  searchParams: SearchParams
}) {
  const params = await searchParams
  const method = sp(params.method)
  // type=subscription routes the verified payment to the Invoice/Subscription
  // pipeline instead of the Order table. Set by payment.ts when kind==='subscription'.
  const isSub  = sp(params.type) === 'subscription'
  // type=wallet: a store-credit top-up (WalletTopUp), credited once by creditTopUp.
  const isWallet = sp(params.type) === 'wallet'

  // ── eSewa ──────────────────────────────────────────────────────────────────
  if (method === 'esewa') {
    const dataB64 = sp(params.data)
    if (!dataB64) redirect('/checkout/failed?reason=missing_data')

    const { valid, decoded } = await esewaVerifyCallback(dataB64)
    if (!valid) redirect('/checkout/failed?reason=invalid_signature')

    const { transaction_uuid, total_amount, status, transaction_code } = decoded

    if (status !== 'COMPLETE') redirect(`/checkout/failed?reason=${status}`)

    // ── Wallet top-up: eSewa's status API must itself say COMPLETE (an unreachable API is a
    // failure here, not a pass), and the amount must be exactly the top-up's.
    if (isWallet) {
      let check: { status: string; ref_id?: string } = { status: 'UNKNOWN' }
      try { check = await esewaStatusCheck(transaction_uuid, gatewayAmount(total_amount)) } catch { /* stays UNKNOWN */ }
      if (check.status !== 'COMPLETE') redirect(`/account/store-credit?topup=failed&reason=${encodeURIComponent(check.status)}`)
      const done = await creditTopUp({
        topUpId: transaction_uuid, method: 'ESEWA', paidAmount: total_amount,
        transactionId: transaction_code ?? check.ref_id ?? transaction_uuid,
      })
      redirect(done.ok ? '/account/store-credit?topup=success' : `/account/store-credit?topup=failed&reason=${done.reason}`)
    }
    if (!isSub && await isSellerOrder(transaction_uuid)) redirect('/checkout/failed?reason=cod_only')

    // Double-check with eSewa status API
    let statusCheck: { status: string; ref_id?: string } = { status: 'UNKNOWN' }
    try { statusCheck = await esewaStatusCheck(transaction_uuid, gatewayAmount(total_amount)) }
    catch { /* rely on HMAC alone */ }

    if (statusCheck.status !== 'COMPLETE' && statusCheck.status !== 'UNKNOWN') {
      redirect(`/checkout/failed?reason=${statusCheck.status}`)
    }

    const txn = transaction_code ?? statusCheck.ref_id ?? transaction_uuid

    // ── Subscription invoice ──
    if (isSub) {
      try { await markInvoicePaid(transaction_uuid, { paymentMethod: 'ESEWA', transactionId: txn }) }
      catch { /* already paid or invoice gone — don't block redirect */ }
      redirect(`/account/subscriptions?payment=success&method=esewa`)
    }

    // ── Order ──
    try {
      const order = await prisma.order.update({
        where: { id: transaction_uuid, ...HOUSE_ORDER },
        data: { paymentStatus: 'PAID', transactionId: txn },
      })
      pushOrderEvent({
        userId:  order.userId,
        orderId: order.id,
        title:   '💳 eSewa Payment Confirmed',
        body:    `Rs. ${Math.round(order.total).toLocaleString('en-IN')} received for order #${order.id.slice(0, 8).toUpperCase()}`,
      }).catch(() => {})
      // A paid order counts for its shop's day. Never throws.
      await settleOrderCount(order.id)
    } catch { /* already paid or order not found — don't block redirect */ }

    redirect(`/account/orders?payment=success&method=esewa&id=${transaction_uuid}`)
  }

  // ── Khalti ─────────────────────────────────────────────────────────────────
  if (method === 'khalti') {
    const pidx            = sp(params.pidx)
    const callbackStatus  = sp(params.status)
    const purchaseOrderId = sp(params.purchase_order_id)

    if (!pidx) redirect('/checkout/failed?reason=missing_pidx')
    if (callbackStatus === 'User canceled') redirect(isWallet ? '/account/store-credit?topup=cancelled' : '/checkout/failed?reason=user_canceled')

    // ── Wallet top-up: found by Khalti's own pidx, credited only for a Completed lookup of
    // exactly the top-up's amount (Khalti reports paisa).
    if (isWallet) {
      let look: { status: string; transaction_id?: string; total_amount?: number } = { status: 'UNKNOWN' }
      try { look = await khaltiLookup(pidx) } catch { /* stays UNKNOWN */ }
      if (look.status !== 'Completed') redirect(`/account/store-credit?topup=failed&reason=${encodeURIComponent(look.status)}`)
      const topUp = await prisma.walletTopUp.findUnique({ where: { pidx }, select: { id: true } })
      const done = topUp
        ? await creditTopUp({
            topUpId: topUp.id, method: 'KHALTI', pidx,
            paidAmount: typeof look.total_amount === 'number' ? look.total_amount / 100 : null,
            transactionId: look.transaction_id ?? pidx,
          })
        : { ok: false, reason: 'not_found' }
      redirect(done.ok ? '/account/store-credit?topup=success' : `/account/store-credit?topup=failed&reason=${done.reason}`)
    }
    if (!isSub && await isSellerOrder(purchaseOrderId)) redirect('/checkout/failed?reason=cod_only')

    let lookup: { status: string; transaction_id?: string; total_amount?: number }
    try { lookup = await khaltiLookup(pidx) }
    catch { redirect('/checkout/failed?reason=lookup_failed') }

    if (lookup!.status !== 'Completed') redirect(`/checkout/failed?reason=${lookup!.status}`)

    const txn = lookup!.transaction_id ?? pidx

    // ── Subscription invoice ──
    if (isSub) {
      if (purchaseOrderId) {
        // Only this invoice's own payment (its pidx, saved when it started) of exactly its amount.
        const invoice = await prisma.invoice.findUnique({ where: { id: purchaseOrderId }, select: { transactionId: true, amount: true, status: true } })
        // Already paid (a second load of this return): its pidx was replaced by Khalti's id, so it is shown paid.
        if (invoice?.status === 'PAID') redirect(`/account/subscriptions?payment=success&method=khalti`)
        if (!invoice || !khaltiOrderPaid({ transactionId: invoice.transactionId, total: invoice.amount }, pidx, lookup!.total_amount)) {
          redirect('/checkout/failed?reason=payment_mismatch')
        }
        try { await markInvoicePaid(purchaseOrderId, { paymentMethod: 'KHALTI', transactionId: txn }) }
        catch { /* non-fatal */ }
      }
      redirect(`/account/subscriptions?payment=success&method=khalti`)
    }

    // ── Order ── only by its own payment: the pidx saved when it started, exactly its total.
    if (purchaseOrderId) {
      const head = await prisma.order.findFirst({
        where: { id: purchaseOrderId, ...HOUSE_ORDER },
        select: { transactionId: true, total: true, paymentStatus: true },
      })
      if (!head) redirect('/checkout/failed?reason=order_not_found')
      if (head.paymentStatus !== 'PAID' && !khaltiOrderPaid(head, pidx, lookup!.total_amount)) {
        console.error(`[Khalti] pidx ${pidx} does not pay order ${purchaseOrderId}`)
        redirect('/checkout/failed?reason=payment_mismatch')
      }
    }
    try {
      if (purchaseOrderId) {
        const order = await prisma.order.update({
          where: { id: purchaseOrderId, ...HOUSE_ORDER, transactionId: pidx },
          data: { paymentStatus: 'PAID', transactionId: txn },
        })
        pushOrderEvent({
          userId:  order.userId,
          orderId: order.id,
          title:   '💳 Khalti Payment Confirmed',
          body:    `Rs. ${Math.round(order.total).toLocaleString('en-IN')} received for order #${order.id.slice(0, 8).toUpperCase()}`,
        }).catch(() => {})
        await settleOrderCount(order.id)
      }
    } catch { /* non-fatal */ }

    redirect(`/account/orders?payment=success&method=khalti&id=${purchaseOrderId}`)
  }

  redirect('/checkout/failed?reason=unknown_method')
}
