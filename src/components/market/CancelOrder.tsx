'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { AlertTriangle, X } from 'lucide-react'
import Sheet from './Sheet'
import { Btn, Notice } from './ui'

// Cancel an order in the Marketplace layout, from the orders list or from the order's own page.
// The same request and the same reasons as the Classic orders list: POST
// /api/account/orders/<id>/cancel with { reason }. The confirm button is never dead: pressed
// without a reason, it says to choose one.

const REASONS = ['Changed my mind', 'Ordered by mistake', 'Found a better price', 'Delivery taking too long', 'Wrong item ordered', 'Other']

export default function CancelOrder({ orderId, code, paymentMethod, onCancelled }: {
  orderId: string
  code: string
  paymentMethod: string
  /** Called once the order is cancelled; without it the page is refreshed. */
  onCancelled?: () => void
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function start() { setReason(''); setError(null); setOpen(true) }

  async function confirm() {
    if (!reason) { setError('Choose a reason first.'); return }
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/account/orders/${orderId}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { setError(json.error ?? `Something went wrong (HTTP ${res.status}). Please try again.`); return }
      setOpen(false)
      if (onCancelled) onCancelled()
      else router.refresh()
    } catch {
      setError('Network error. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  const wallet = paymentMethod === 'ESEWA' ? 'eSewa' : paymentMethod === 'KHALTI' ? 'Khalti' : null

  return (
    <>
      <Btn type="button" onClick={start} icon={<X size={18} />}>Cancel order</Btn>
      <Sheet open={open} onClose={() => setOpen(false)} title={`Cancel order ${code}?`} closeLabel="Keep order"
        footer={
          <div className="mk-acct-sheet-act">
            <Btn type="button" onClick={() => setOpen(false)}>Keep order</Btn>
            <Btn type="button" variant="primary" onClick={confirm} busy={busy}>{busy ? 'Cancelling' : 'Yes, cancel'}</Btn>
          </div>
        }>
        <fieldset className="mk-acct-reasons">
          <legend>Why do you want to cancel?</legend>
          {REASONS.map(r => (
            <label key={r} className="mk-radio">
              <input type="radio" name={`cancel-${orderId}`} value={r} checked={reason === r} onChange={() => { setReason(r); setError(null) }} />
              <span>{r}</span>
            </label>
          ))}
        </fieldset>
        {wallet && (
          <Notice tone="info" title="Refunds are made by hand">
            You paid with {wallet}. Our team refunds it within 3 to 5 business days.
          </Notice>
        )}
        {error && (
          <p role="alert" className="mk-acct-err"><AlertTriangle size={16} aria-hidden="true" />{error}</p>
        )}
      </Sheet>
    </>
  )
}
