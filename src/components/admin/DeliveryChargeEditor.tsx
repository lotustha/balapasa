'use client'

// "Change customer's delivery charge" on the admin order page: the explicit way staff change
// what the customer pays (booking never does). Posts to /api/admin/orders/[id]/delivery-charge.
// On a COD order a partner already holds, it warns that the partner still collects the cash
// amount sent at booking. The warning never blocks the save.

import { useState } from 'react'
import { AlertCircle, Loader2 } from 'lucide-react'
import { codChargeChangeWarning } from '@/lib/delivery/hsn-order-view'

const inputCls = 'w-full px-3 py-2 text-sm border border-slate-200 rounded-xl outline-none focus:border-primary focus:ring-2 focus:ring-primary/10 transition-all bg-white'

export default function DeliveryChargeEditor({ orderId, order, onSaved }: {
  orderId: string
  order: { paymentMethod: string; deliveryCharge: number; carrierTrackingId?: string | null; pathaoOrderId?: string | null; trackingUrl?: string | null }
  onSaved: (order: unknown) => void
}) {
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState('')
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const typed = value.trim() === '' ? null : Number(value)
  const warning = codChargeChangeWarning(order, typed !== null && Number.isFinite(typed) ? typed : null)

  async function save() {
    if (typed === null || !Number.isFinite(typed)) { setError('Enter the new charge'); return }
    setSaving(true); setError('')
    try {
      const res = await fetch(`/api/admin/orders/${orderId}/delivery-charge`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deliveryCharge: typed, reason }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setError(data.error ?? 'Could not change the charge'); setSaving(false); return }
      onSaved(data.order); setOpen(false); setValue(''); setReason('')
    } catch (e) { setError(String(e)) }
    setSaving(false)
  }

  if (!open) {
    return (
      <button onClick={() => { setOpen(true); setValue(String(order.deliveryCharge)) }}
        className="text-[11px] font-bold text-primary hover:text-primary-dark cursor-pointer">
        Change customer&apos;s delivery charge
      </button>
    )
  }
  return (
    <div className="bg-white/70 rounded-xl px-3 py-2.5 space-y-2">
      <p className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">Customer&apos;s delivery charge (NPR)</p>
      <input type="number" min={0} value={value} onChange={e => setValue(e.target.value)} className={inputCls} />
      {warning && (
        <p className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 flex items-start gap-1.5">
          <AlertCircle size={12} className="mt-0.5 shrink-0" />{warning}
        </p>
      )}
      <input value={reason} onChange={e => setReason(e.target.value)} placeholder="Reason (required)" className={inputCls} />
      {error && <p className="text-xs text-red-600">{error}</p>}
      <div className="flex items-center gap-3">
        <button onClick={save} disabled={saving}
          className="flex items-center gap-1 text-xs font-bold text-white bg-primary hover:bg-primary-dark px-3 py-1.5 rounded-lg cursor-pointer disabled:opacity-60">
          {saving && <Loader2 size={11} className="animate-spin" />} Save
        </button>
        <button onClick={() => setOpen(false)} className="text-xs text-slate-400 cursor-pointer">Cancel</button>
      </div>
    </div>
  )
}
