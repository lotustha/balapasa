import Link from 'next/link'
import { RotateCcw } from 'lucide-react'

// The key return and refund terms, shown before the customer places an order (Electronic Commerce
// Act 2081 wants them shown before acceptance). The full text is the refund policy page; these lines
// must say the same as it. `returnDays` is the RETURN_WINDOW_DAYS setting the return form enforces.
export default function ReturnPolicyNote({ returnDays }: { returnDays: number }) {
  const link = 'font-semibold text-primary hover:underline'
  return (
    <section aria-labelledby="return-terms" className="mt-5 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs leading-relaxed text-slate-600">
      <h3 id="return-terms" className="mb-1.5 flex items-center gap-1.5 text-sm font-bold text-slate-800">
        <RotateCcw size={14} aria-hidden="true" /> Returns and refunds
      </h3>
      <ul className="list-disc space-y-1 pl-4">
        <li>Wrong, damaged, defective or not as described: exchange, or a full refund including VAT and delivery.</li>
        <li>Changed your mind: return it unused, in its packaging, within {returnDays} days of delivery.</li>
        <li>Refunds are paid within 7 days of approval.</li>
      </ul>
      <p className="mt-2">
        By placing this order you agree to our{' '}
        <Link href="/refund-policy" prefetch={false} target="_blank" className={link}>Refund &amp; Return</Link>,{' '}
        <Link href="/cancellation-policy" prefetch={false} target="_blank" className={link}>Cancellation</Link> and{' '}
        <Link href="/shipping-policy" prefetch={false} target="_blank" className={link}>Shipping</Link> policies.
      </p>
    </section>
  )
}
