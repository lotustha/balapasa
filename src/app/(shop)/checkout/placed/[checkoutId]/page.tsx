import Link from 'next/link'
import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import { ArrowRight, CheckCircle, KeyRound, Package, Truck } from 'lucide-react'
import { prisma } from '@/lib/prisma'
import { formatPrice } from '@/lib/utils'
import { verifyMagicToken } from '@/lib/magic-link'
import { returnsLine, validCheckoutKey } from '@/lib/vendor-orders/split'
import { customerStage, type Stage } from '@/lib/vendor-orders/lifecycle'
import {
  EACH_PACKAGE, HOUSE_NAME, KEEP_CODES, SELLER_RETURNS_NOTE,
} from '@/lib/vendor-orders/checkout-view'

// The orders of one checkout (spec, "Confirmation"): reached by the checkout id, the browser's
// own random key, which no public answer returns. It shows each package's order code, seller
// and cash, and never a name, a phone, an address, an email or an order id. With a valid claim
// token (checked against the email of the checkout's orders, as the success page does) it shows
// the same "save your account" card, without the email.

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Orders placed',
  robots: { index: false, follow: false },
}

interface PageProps {
  params:       Promise<{ checkoutId: string }>
  searchParams: Promise<{ claim?: string }>
}

export default async function PlacedPage({ params, searchParams }: PageProps) {
  const { checkoutId: raw } = await params
  const sp = await searchParams
  const checkoutId = validCheckoutKey(decodeURIComponent(raw))
  if (!checkoutId) notFound()

  // any-order: the orders of one checkout, by the browser's own key; only codes, totals and sellers are shown
  const orders = await prisma.order.findMany({
    where:   { checkoutId },
    orderBy: { packageNo: 'asc' },
    select: {
      orderCode: true, packageNo: true, packageCount: true, total: true, shopId: true, email: true,
      vendorOrder: { select: { stage: true } },
    },
  }).catch(() => [])
  if (orders.length === 0) notFound()

  const shopIds = [...new Set(orders.map(o => o.shopId).filter((x): x is string => !!x))]
  const shops = shopIds.length
    ? await prisma.shop.findMany({ where: { id: { in: shopIds } }, select: { id: true, name: true } }).catch(() => [])
    : []
  const nameOf = new Map(shops.map(s => [s.id, s.name]))

  // The claim card: the token must name the email the checkout was placed with. The email is
  // read here and never printed.
  let claimToken: string | null = null
  if (sp.claim) {
    const payload = await verifyMagicToken(sp.claim)
    const emails = new Set(orders.map(o => o.email?.toLowerCase()).filter(Boolean))
    if (payload && emails.has(payload.email.toLowerCase())) claimToken = sp.claim
  }

  const count = orders.length
  const anySeller = shopIds.length > 0

  return (
    <div className="min-h-screen pt-6 pb-16 relative"
      style={{ background: 'linear-gradient(135deg, var(--th-wash-1) 0%, var(--th-wash-4) 50%, var(--th-wash-2) 100%)' }}>
      <div className="relative z-10 max-w-2xl mx-auto px-4 sm:px-6">

        <header className="text-center mb-7 animate-fade-in-up">
          <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-primary text-white shadow-lg shadow-primary/30 mb-4">
            <CheckCircle size={34} strokeWidth={2.5} aria-hidden="true" />
          </div>
          <h1 className="font-heading font-extrabold text-2xl sm:text-3xl text-slate-900">
            Thank you. {count === 1 ? '1 order placed.' : `${count} orders placed.`}
          </h1>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">{EACH_PACKAGE}</p>
        </header>

        {claimToken && (
          <section aria-labelledby="claim-h" className="glass-card p-5 sm:p-6 mb-6 animate-fade-in-up">
            <h2 id="claim-h" className="font-heading font-extrabold text-lg text-slate-900 flex items-center gap-2">
              <KeyRound size={17} className="text-primary shrink-0" aria-hidden="true" />
              Claim your account and 10% off your next order
            </h2>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              Your details are saved for next time. Set a password to get a one-time 10% off coupon, order tracking
              and a faster checkout. After that, My orders lists every package of this checkout.
            </p>
            <Link href={`/account/setup?token=${encodeURIComponent(claimToken)}`}
              className="mt-4 inline-flex items-center gap-2 min-h-11 px-5 bg-primary hover:bg-primary-dark text-white text-sm font-bold rounded-2xl transition-colors cursor-pointer">
              Claim my account <ArrowRight size={14} aria-hidden="true" />
            </Link>
            <p className="mt-2 text-[11px] text-slate-500">The link works for 7 days. It is also sent to your email.</p>
          </section>
        )}

        <section aria-labelledby="pk-h" className="glass-card p-5 sm:p-6 mb-6 animate-fade-in-up">
          <h2 id="pk-h" className="sr-only">Your orders</h2>
          <ol className="divide-y divide-dashed divide-slate-200">
            {orders.map((o, i) => {
              const seller = o.shopId ? nameOf.get(o.shopId) ?? 'The seller' : null
              const stage = o.vendorOrder?.stage as Stage | undefined
              const no = o.packageNo ?? i + 1
              const of = o.packageCount ?? count
              return (
                <li key={o.orderCode ?? `p${no}`} className="py-4 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                    <p className="text-sm font-bold text-slate-900 min-w-0 break-words">
                      Package {no} of {of} · {seller ?? HOUSE_NAME}
                    </p>
                    <p className="text-sm text-slate-700 shrink-0">
                      <span className="font-extrabold text-slate-900">{formatPrice(o.total)}</span> on delivery
                    </p>
                  </div>
                  {o.orderCode && (
                    <p className="mt-1 text-sm">
                      <span className="text-slate-500">Order code </span>
                      <span className="font-mono font-bold text-primary tracking-wide break-all">{o.orderCode}</span>
                    </p>
                  )}
                  {stage === 'NEW' && (
                    <p className="mt-1 text-xs text-slate-500">{customerStage('NEW')} (usually within a working day)</p>
                  )}
                  {seller && <p className="mt-1.5 text-xs text-slate-500 leading-relaxed">{returnsLine(seller)}</p>}
                  {o.orderCode && (
                    <Link href={`/track-order?code=${encodeURIComponent(o.orderCode)}`} prefetch={false}
                      className="mt-1.5 inline-flex items-center gap-1 min-h-11 sm:min-h-0 text-xs font-bold text-primary hover:text-primary-dark">
                      <Truck size={13} aria-hidden="true" /> Track this order
                    </Link>
                  )}
                </li>
              )
            })}
          </ol>
        </section>

        <div className="glass-panel p-4 mb-7 text-sm text-slate-700 space-y-2 leading-relaxed">
          <p className="flex items-start gap-2">
            <Package size={15} className="text-primary shrink-0 mt-0.5" aria-hidden="true" />
            <span>{KEEP_CODES}</span>
          </p>
          {anySeller && <p className="pl-6 text-slate-600">{SELLER_RETURNS_NOTE}</p>}
        </div>

        <div className="flex flex-col sm:flex-row gap-3 items-center justify-center">
          <Link href="/account/orders"
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-11 px-6 bg-primary hover:bg-primary-dark text-white font-bold rounded-2xl transition-colors cursor-pointer">
            <Package size={15} aria-hidden="true" /> My orders
          </Link>
          <Link href="/"
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-11 px-6 bg-surface border border-slate-200 text-slate-700 hover:text-primary font-bold rounded-2xl transition-colors cursor-pointer">
            Continue shopping <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </div>
      </div>
    </div>
  )
}
