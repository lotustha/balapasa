'use client'

// "Customer pays for delivery" on the admin order page: the amount (or Free) and a Change button.
// Change posts to /api/admin/orders/[id]/delivery-charge; a reason is asked for only when the
// amount differs. The answer's order (which carries the courier's amount when the parcel is
// booked) updates the panel in place. Whether the courier still collects the right cash is the
// CourierCodLine below this row.

import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { formatPrice } from '@/lib/utils'
import { smallBtnCls } from '@/components/admin/delivery-panel-styles'
import { plainChargeError } from '@/lib/delivery/hsn-order-view'

const inputCls = 'w-full px-3 py-2 text-sm border border-slate-200 rounded-xl outline-none focus:border-primary focus:ring-2 focus:ring-primary/10 transition-all bg-white'
const labelCls = 'block text-[10px] text-slate-400 font-bold uppercase tracking-wider mb-1'

export default function DeliveryChargeEditor({ orderId, order, onSaved }: {
  orderId: string
  order: { deliveryCharge: number }
  onSaved: (order: unknown) => void
}) {
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState('')
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const typed = value.trim() === '' ? null : Number(value)
  const valid = typed !== null && Number.isFinite(typed) && typed >= 0
  const differs = valid && typed !== order.deliveryCharge

  async function save() {
    if (!valid) { setError('Enter what the customer pays (0 for free delivery)'); return }
    if (!reason.trim()) { setError('A reason is required'); return }
    setSaving(true); setError('')
    try {
      const res = await fetch(`/api/admin/orders/${orderId}/delivery-charge`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deliveryCharge: typed, reason }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setError(plainChargeError(data.error) ?? data.error ?? 'Could not change the charge'); setSaving(false); return }
      onSaved(data.order); setOpen(false); setValue(''); setReason('')
    } catch (e) { setError(String(e)) }
    setSaving(false)
  }

  if (!open) {
    return (
      <div className="flex items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl px-3 py-2.5">
        <div className="min-w-0">
          <p className={labelCls + ' mb-0'}>Customer pays for delivery</p>
          <p className="font-extrabold text-slate-900 text-sm">{order.deliveryCharge > 0 ? formatPrice(order.deliveryCharge) : 'Free'}</p>
        </div>
        <button type="button" onClick={() => { setOpen(true); setValue(String(order.deliveryCharge)); setError('') }} className={smallBtnCls}>
          Change
        </button>
      </div>
    )
  }
  return (
    <div className="bg-white border border-slate-200 rounded-xl px-3 py-2.5 space-y-2">
      <div>
        <label className={labelCls} htmlFor="dc-charge">Customer pays for delivery (NPR)</label>
        <input id="dc-charge" type="number" min={0} inputMode="decimal" value={value} onChange={e => setValue(e.target.value)} className={inputCls} />
      </div>
      {differs && (
        <div>
          <label className={labelCls} htmlFor="dc-reason">Reason</label>
          <input id="dc-reason" value={reason} onChange={e => setReason(e.target.value)} placeholder="Why the charge changed" className={inputCls} />
        </div>
      )}
      {error && <p className="text-xs text-red-600" role="alert">{error}</p>}
      <div className="flex items-center gap-3">
        <button type="button" onClick={save} disabled={saving || !differs}
          className="flex items-center gap-1 text-xs font-bold text-white bg-primary hover:bg-primary-dark px-3 py-1.5 rounded-lg cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed">
          {saving && <Loader2 size={11} className="animate-spin" />} Save
        </button>
        <button type="button" onClick={() => { setOpen(false); setError('') }} className="text-xs text-slate-400 hover:text-slate-600 cursor-pointer">Cancel</button>
      </div>
    </div>
  )
}
