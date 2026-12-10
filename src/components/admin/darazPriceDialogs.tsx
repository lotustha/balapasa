'use client'

import type { ConfirmOptions } from '@/components/ui/useConfirm'
import type { DarazSyncOutcome } from '@/lib/daraz-push-client'

// The two dialogs of a price push to Daraz (offerDarazPriceSync), shared by the product form and
// the products list: the question after a price change, and what happened.

type Confirm = (o: ConfirmOptions) => Promise<boolean>

/** The question, for offerDarazPriceSync's `ask`. */
export function askDarazPush(confirm: Confirm) {
  return (productName: string | undefined) => confirm({
    tone: 'primary',
    title: 'Update this price on Daraz too?',
    message: (
      <div className="space-y-2">
        {productName && <p className="font-semibold text-slate-700 line-clamp-2">{productName}</p>}
        <p>The TrendWave and Bala Pasa Daraz shops will get the new price now.</p>
        <p className="text-xs text-slate-400">If you skip, only the website changes, and the next Daraz sync brings the Daraz price back.</p>
      </div>
    ),
    confirmLabel: 'Update Daraz',
    cancelLabel: 'Website only',
  })
}

/** What happened. A full success closes by itself; anything else waits for the admin. */
export function showDarazOutcome(confirm: Confirm, outcome: DarazSyncOutcome): Promise<boolean> {
  return confirm({
    tone: outcome.ok ? 'success' : 'danger',
    title: outcome.title,
    message: outcome.lines.length > 0 && (
      <ul className="space-y-1">
        {outcome.lines.map((l, i) => <li key={i} className="font-mono text-xs text-slate-600">{l}</li>)}
      </ul>
    ),
    confirmLabel: outcome.ok ? 'Done' : 'OK',
    hideCancel: true,
    autoCloseMs: outcome.ok ? 2500 : undefined,
  })
}
