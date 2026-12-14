'use client'

// The line under "Customer pays for delivery" on a booked cash order: does the cash the courier
// will collect still equal what the order needs collected? The expected cash is always
// codToCollect(order, order.total), compared with the stored carrierCod through codMatch. Re-check
// and Check ask the courier again (courier-cod); "Cancel and re-book" cancels the parcel (the
// existing cancel-delivery route) and leaves the panel at its booking form. Nothing is re-booked
// automatically. Prepaid and unbooked orders show nothing.

import { useState } from 'react'
import { AlertCircle, Check, Loader2, RefreshCw } from 'lucide-react'
import { formatPrice } from '@/lib/utils'
import { codToCollect } from '@/lib/delivery/booking-rules'
import { codMatch } from '@/lib/delivery/cod-match'
import { courierCodLine, courierReportsCod, recheckNote } from '@/lib/delivery/hsn-order-view'

export interface CodLineOrder {
  status: string
  paymentMethod: string
  total: number
  advancePaid: number | null
  shippingProvider: string | null
  carrierCod?: number | null
  carrierCodCheckedAt?: string | null
  carrierTrackingId?: string | null
  pathaoOrderId: string | null
  pndOrderId: string | null
  trackingUrl: string | null
}

const TONE = {
  red:   'text-red-700 bg-red-50 border-red-200',
  green: 'text-emerald-700 bg-emerald-50 border-emerald-200',
  grey:  'text-slate-600 bg-white border-slate-200',
} as const

export const smallBtnCls = 'inline-flex items-center gap-1 text-xs font-bold px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:border-primary text-slate-700 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-colors'

export default function CourierCodLine({ orderId, order, onOrderChange, onCancelled }: {
  orderId: string
  order: CodLineOrder
  /** Fields that changed (a Re-check brings back the courier's amount and when it was read). */
  onOrderChange: (order: unknown) => void
  /** The order after the parcel was cancelled, and the courier's warning if it gave one. */
  onCancelled: (order: unknown, warning: string | null) => void
}) {
  const [busy, setBusy] = useState<'check' | 'rebook' | null>(null)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')

  const expected = codToCollect(order, order.total)
  const canReport = courierReportsCod(order.shippingProvider)
  const view = courierCodLine({
    state: codMatch(order, expected, order.carrierCod),
    carrierCod: order.carrierCod,
    expected,
    canReport,
    checkedAt: order.carrierCodCheckedAt,
    finished: order.status === 'DELIVERED' || order.status === 'CANCELLED',
  }, formatPrice)
  if (!view) return null

  async function check() {
    setBusy('check'); setNote(''); setError('')
    try {
      const res = await fetch(`/api/admin/orders/${orderId}/courier-cod`, { method: 'POST' })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setError(d.error ?? 'Could not ask the courier'); setBusy(null); return }
      onOrderChange({ carrierCod: d.carrierCod ?? null, carrierCodCheckedAt: d.checkedAt ?? null })
      setNote(recheckNote(d.state, canReport) ?? '')
    } catch (e) { setError(String(e)) }
    setBusy(null)
  }

  async function cancelParcel() {
    if (!confirm('Cancel this parcel with the courier? You can book it again straight after.')) return
    setBusy('rebook'); setNote(''); setError('')
    try {
      const res = await fetch(`/api/admin/orders/${orderId}/cancel-delivery`, { method: 'POST' })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setError(d.error ?? 'Could not cancel the parcel'); setBusy(null); return }
      onCancelled(d.order, Array.isArray(d.warnings) && d.warnings.length ? d.warnings.join('. ') : null)
    } catch (e) { setError(String(e)) }
    setBusy(null)
  }

  return (
    <div className={`rounded-xl border px-3 py-2.5 space-y-2 ${TONE[view.tone]}`} role="status">
      <p className="text-xs font-bold flex items-start gap-1.5">
        {view.tone === 'green' ? <Check size={13} className="mt-0.5 shrink-0" /> : <AlertCircle size={13} className="mt-0.5 shrink-0" />}
        <span>
          {view.text}
          {view.checked && <span className="ml-1.5 font-semibold text-slate-500">{view.checked}</span>}
        </span>
      </p>
      {view.hint && <p className="text-[11px] font-semibold">{view.hint}</p>}
      {view.actions.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {view.actions.includes('recheck') && (
            <button type="button" onClick={check} disabled={busy !== null} className={smallBtnCls}>
              {busy === 'check' ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />} Re-check
            </button>
          )}
          {view.actions.includes('check') && (
            <button type="button" onClick={check} disabled={busy !== null} className={smallBtnCls}>
              {busy === 'check' ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />} Check
            </button>
          )}
          {view.actions.includes('rebook') && (
            <button type="button" onClick={cancelParcel} disabled={busy !== null} className={smallBtnCls}>
              {busy === 'rebook' && <Loader2 size={11} className="animate-spin" />} Cancel and re-book
            </button>
          )}
        </div>
      )}
      {note && <p className="text-[11px] text-slate-600">{note}</p>}
      {error && <p className="text-xs text-red-600" role="alert">{error}</p>}
    </div>
  )
}
