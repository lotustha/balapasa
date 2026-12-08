import Link from 'next/link'

/**
 * Checkout while orders are blocked (the store is closed, ordering is paused, or a holiday pauses
 * orders). The words come from checkoutBlock in src/lib/site-mode.ts, or from the order route's
 * 503 when the block began while the customer was on the page. No hooks: the checkout page (server)
 * and CheckoutClient both draw it.
 */
export default function OrdersPausedNotice({ title, message, note, kind }: {
  title: string; message: string; note: string; kind?: string
}) {
  return (
    <div className="max-w-lg mx-auto px-4 py-16 text-center" data-maintenance="orders-paused" data-site-mode={kind}>
      <h1 className="font-heading font-extrabold text-2xl text-slate-900">{title}</h1>
      <p className="mt-3 text-sm text-slate-600 leading-relaxed whitespace-pre-line">{message}</p>
      <p className="mt-2 text-sm text-slate-500">{note}</p>
      <Link href="/products" className="mt-6 inline-flex items-center min-h-11 px-5 py-2.5 bg-primary text-white rounded-2xl text-sm font-semibold hover:bg-primary-dark transition-colors">
        Keep browsing
      </Link>
    </div>
  )
}
