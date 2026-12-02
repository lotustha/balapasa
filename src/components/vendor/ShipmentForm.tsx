'use client'

// The courier and tracking number of a website order, typed in by the seller while the order is
// accepted or packed. A courier from the platform's list, or "Other" with its name. There is no
// link field: the customer's tracking link is built from the platform's list only.
import { useState } from 'react'
import { Truck } from 'lucide-react'
import { api, Button, ErrorNote, Field, Select } from '@/components/vendor/ui'

export interface ShipmentView { provider: string; carrierKey: string | null; carrierName: string | null; trackingId: string }

export default function ShipmentForm({ orderId, shipment, couriers, editable, onDone }: {
  orderId: string; shipment: ShipmentView | null; couriers: { key: string; name: string }[]; editable: boolean; onDone: () => void
}) {
  const manual = !shipment || shipment.provider === 'MANUAL'
  const [editing, setEditing] = useState(false)
  const [carrier, setCarrier] = useState(shipment?.carrierKey ?? couriers[0]?.key ?? 'OTHER')
  const [carrierName, setCarrierName] = useState(shipment?.carrierKey === 'OTHER' ? shipment.carrierName ?? '' : '')
  const [trackingId, setTrackingId] = useState(shipment?.trackingId ?? '')
  const [busy, setBusy] = useState<'save' | 'remove' | null>(null)
  const [error, setError] = useState<string | null>(null)

  const nameOf = (s: ShipmentView) => s.provider === 'PICKNDROP' ? 'Pick & Drop' : s.provider === 'PATHAO' ? 'Pathao'
    : s.carrierKey === 'OTHER' ? (s.carrierName ?? 'Other courier') : (couriers.find(c => c.key === s.carrierKey)?.name ?? s.carrierName ?? 'Courier')

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setBusy('save'); setError(null)
    try {
      await api(`/api/vendor/site-orders/${encodeURIComponent(orderId)}/shipment`, {
        method: 'POST', body: { carrier, carrierName: carrier === 'OTHER' ? carrierName : undefined, trackingId: trackingId.trim() },
      })
      setEditing(false)
      onDone()
    } catch (err) { setError((err as Error).message) }
    setBusy(null)
  }

  async function remove() {
    setBusy('remove'); setError(null)
    try {
      await api(`/api/vendor/site-orders/${encodeURIComponent(orderId)}/shipment`, { method: 'DELETE' })
      setTrackingId('')
      onDone()
    } catch (err) { setError((err as Error).message) }
    setBusy(null)
  }

  if (shipment && !editing) {
    return (
      <div className="space-y-2">
        <div className="flex items-start gap-3 p-3 rounded-xl bg-slate-50">
          <Truck size={18} className="mt-0.5 shrink-0 text-slate-500" aria-hidden="true" />
          <div className="min-w-0 text-sm">
            <p className="font-semibold text-slate-900">{nameOf(shipment)}</p>
            <p className="text-slate-700">Tracking <span className="font-semibold text-slate-900 break-all">{shipment.trackingId}</span></p>
          </div>
        </div>
        {editable && manual && (
          <div className="flex flex-wrap gap-2">
            <Button variant="quiet" onClick={() => setEditing(true)}>Change tracking</Button>
            <Button variant="quiet" busy={busy === 'remove'} onClick={remove}>Remove</Button>
          </div>
        )}
        {error && <ErrorNote>{error}</ErrorNote>}
      </div>
    )
  }
  if (!editable) return <p className="text-sm text-slate-600">No tracking number yet.</p>

  const options = [...couriers.map(c => ({ value: c.key, label: c.name })), { value: 'OTHER', label: 'Other courier' }]
  return (
    <form onSubmit={save} className="space-y-3">
      <Select id={`courier-${orderId}`} label="Courier" value={carrier} onChange={e => setCarrier(e.target.value)} options={options} />
      {carrier === 'OTHER' && (
        <Field id={`courier-name-${orderId}`} label="Courier's name" value={carrierName} onChange={e => setCarrierName(e.target.value)}
          maxLength={40} required hint={'Shown to you and the platform only. The customer reads "the seller\'s courier".'} />
      )}
      <Field id={`tracking-${orderId}`} label="Tracking number" value={trackingId} onChange={e => setTrackingId(e.target.value)}
        maxLength={40} required autoComplete="off" spellCheck={false} hint="4 to 40 letters, digits or dashes, as the courier wrote it." />
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" busy={busy === 'save'}>Save tracking</Button>
        {editing && <Button variant="quiet" onClick={() => { setEditing(false); setError(null) }}>Cancel</Button>}
      </div>
    </form>
  )
}
