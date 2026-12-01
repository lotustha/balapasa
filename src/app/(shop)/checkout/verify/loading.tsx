import { Loader2 } from 'lucide-react'
import { getActiveTheme } from '@/lib/theme/server'
import { OutcomeCard } from '@/components/market/ui'

export default async function VerifyLoading() {
  const { theme } = await getActiveTheme()
  if (theme.shell === 'marketplace') {
    return (
      <div className="mk-wrap mk-after" role="status">
        <OutcomeCard icon={Loader2} tone="wait" title="Checking your payment" busy>
          <p>Please wait while the payment is confirmed. Do not close this window.</p>
        </OutcomeCard>
      </div>
    )
  }
  return (
    <div
      className="min-h-[70vh] flex items-center justify-center p-4"
      style={{ background:'linear-gradient(135deg,var(--th-wash-4) 0%,var(--th-wash-1) 50%,var(--th-wash-4) 100%)' }}
    >
      <div className="text-center glass-panel p-12 rounded-3xl max-w-sm w-full animate-fade-in-up">
        <div className="w-16 h-16 bg-primary/10 rounded-2xl flex items-center justify-center mx-auto mb-6">
          <Loader2 size={32} className="text-primary animate-spin" />
        </div>
        <h1 className="font-heading font-extrabold text-xl text-slate-900 mb-2">
          Verifying Payment
        </h1>
        <p className="text-slate-500 text-sm">
          Please wait while we confirm your payment…
        </p>
        <p className="text-xs text-slate-400 mt-4">Do not close this window.</p>
      </div>
    </div>
  )
}
