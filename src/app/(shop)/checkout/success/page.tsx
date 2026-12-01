import Link from 'next/link'
import { CheckCircle, ArrowRight } from 'lucide-react'
import { getActiveTheme } from '@/lib/theme/server'
import { Btn, OutcomeCard } from '@/components/market/ui'

// Fallback success page when no orderId is in the URL (rare — only if the
// redirect from checkout lost the order ID for some reason).
export default async function CheckoutSuccessFallback() {
  const { theme } = await getActiveTheme()
  if (theme.shell === 'marketplace') {
    return (
      <div className="mk-wrap mk-after">
        <OutcomeCard icon={CheckCircle} title="Order placed"
          actions={<><Btn variant="primary" href="/account/orders">See your orders</Btn><Btn href="/">Continue shopping</Btn></>}>
          <p>Thank you. We will confirm your order shortly.</p>
        </OutcomeCard>
      </div>
    )
  }
  return (
    <div className="min-h-[70vh] flex items-center justify-center p-4"
      style={{ background:'linear-gradient(135deg, var(--th-wash-1) 0%, var(--th-wash-4) 100%)' }}>
      <div className="text-center max-w-md w-full glass-card p-12">
        <div className="w-20 h-20 bg-primary-bg rounded-full flex items-center justify-center mx-auto mb-6">
          <CheckCircle size={40} className="text-primary" />
        </div>
        <h2 className="font-heading font-extrabold text-3xl text-slate-900 mb-3">Order Placed!</h2>
        <p className="text-slate-500 mb-8">Thank you! We&apos;ll confirm your order shortly.</p>
        <Link href="/"
          className="inline-flex items-center gap-2 px-8 py-4 bg-primary text-white font-bold rounded-2xl hover:bg-primary-dark transition-colors cursor-pointer">
          Continue Shopping <ArrowRight size={16} />
        </Link>
      </div>
    </div>
  )
}
