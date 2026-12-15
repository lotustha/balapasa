'use client'

// The "Delivery" panel on the admin order page: the same partner list the customer saw at
// checkout (every active partner, quoted for the order's saved destination and real parcel), the
// customer's choice preselected, and one Book button. Staff can also correct the recipient's
// phone, name, address, pin and email ("Save corrected address"); the partner prices are then
// asked again, and the customer's own charge stays as it was (spec section 8). Per-partner
// overrides (branch, city, store rider, manual) stay on the page's tabs below this panel.
// At the top, on every order state: "Customer pays for delivery" with Change, and on a booked
// cash order the courier's cash amount against the order's (CourierCodLine). The booking form
// can set a new customer charge (with a reason) that is saved only if the booking succeeds.

import { useEffect, useState } from 'react'
import { AlertCircle, Check, Loader2, MapPin, RefreshCw, Truck } from 'lucide-react'
import DeliveryChargeEditor from '@/components/admin/DeliveryChargeEditor'
import CourierCodLine from '@/components/admin/CourierCodLine'
import { formatPrice } from '@/lib/utils'
import { canBook, quoteShift } from '@/lib/delivery/admin-panel'
import { canCorrectAddress, correctionRefusal, pinFieldsAfterAddressEdit } from '@/lib/delivery/address-correction'
import { plainChargeError } from '@/lib/delivery/hsn-order-view'
import type { Candidate } from '@/lib/delivery/resolve-address'
import type { DeliveryOption, Destination } from '@/lib/delivery/types'

export interface PanelOrder {
  id: string
  name: string; phone: string; email: string | null; address: string
  lat: number | null; lng: number | null
  status: string
  paymentMethod: string
  deliveryCharge: number
  total: number
  advancePaid: number | null
  shippingProvider: string | null
  carrierCod?: number | null
  carrierCodCheckedAt?: string | null
  quotedCharge?: number | null
  carrierTrackingId?: string | null
  pathaoOrderId: string | null
  pndOrderId: string | null
  trackingUrl: string | null
}

interface QuoteAnswer {
  resolved: Destination
  usedSaved: boolean
  needsArea: Candidate[]
  options: DeliveryOption[]
  errors: string[]
  customerChoice: string | null
}

const inputCls = 'w-full px-3 py-2 text-sm border border-slate-200 rounded-xl outline-none focus:border-primary focus:ring-2 focus:ring-primary/10 transition-all bg-white disabled:bg-slate-50 disabled:text-slate-500'
const labelCls = 'block text-[10px] text-slate-400 font-bold uppercase tracking-wider mb-1'

export default function OrderDeliveryPanel({ orderId, order, onOrderChange, onBooked, onBookFailed, onMessage }: {
  orderId: string
  order: PanelOrder
  /** The order after the address or the customer's charge changed. */
  onOrderChange: (order: unknown) => void
  /** The order after a booking. */
  onBooked: (order: unknown, message: string) => void
  /** A booking answer that was not OK: the page reloads the order, so staff see its real state. */
  onBookFailed?: () => void
  onMessage: (message: string) => void
}) {
  const can = canCorrectAddress(order)
  const quotable = can.ok   // quote and book only an order that is neither booked nor finished

  const [draft, setDraft] = useState({
    phone: order.phone, name: order.name, address: order.address, email: order.email ?? '',
    lat: order.lat === null ? '' : String(order.lat), lng: order.lng === null ? '' : String(order.lng),
  })
  const [saving, setSaving] = useState(false)
  const [booking, setBooking] = useState(false)
  const [error, setError] = useState('')
  // The correction was refused because the address and the pin name two places: the two, to choose from.
  const [conflict, setConflict] = useState<Candidate[]>([])
  const [corrected, setCorrected] = useState(false)   // the address was saved in this visit
  // The booking form's "Customer pays for delivery": null until typed in, so it follows the order's
  // charge (after a Change or a cancel) until staff edit it.
  const [chargeText, setChargeText] = useState<string | null>(null)
  const [chargeReason, setChargeReason] = useState('')
  const [chargeError, setChargeError] = useState('')
  // The customer's charge was changed with Change in this visit: a booked parcel still carries the
  // old cash, so the courier line warns until the amount is known to match.
  const [changedThisVisit, setChangedThisVisit] = useState(false)

  // A quote request is "wanted" for one key; its answer is stored with the key it answered, so
  // `quoting` is simply "the stored answer is for an older key" and a stale answer is dropped.
  const [nonce, setNonce] = useState(0)
  const wantKey = quotable ? `${orderId}:${nonce}` : ''
  const [answer, setAnswer] = useState<{ key: string; data: QuoteAnswer | null; error: string } | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const quoting = quotable && answer?.key !== wantKey
  const data = answer?.key === wantKey ? answer.data : null

  useEffect(() => {
    if (!wantKey) return
    let stale = false
    fetch(`/api/admin/orders/${orderId}/assign-delivery?all=1`)
      .then(async r => {
        const body = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(body.error ?? 'Could not get delivery options')
        return body as QuoteAnswer
      })
      .then(d => {
        if (stale) return
        setAnswer({ key: wantKey, data: d, error: '' })
        setSelected(d.customerChoice)
      })
      .catch(e => { if (!stale) setAnswer({ key: wantKey, data: null, error: e instanceof Error ? e.message : String(e) }) })
    return () => { stale = true }
  }, [wantKey, orderId])

  const chosen = data?.options.find(o => o.id === selected) ?? null
  const customerOption = data?.options.find(o => o.id === data.customerChoice) ?? null
  const shift = corrected
    ? quoteShift({ newQuote: customerOption?.charge ?? null, quotedCharge: order.quotedCharge ?? null, paid: order.deliveryCharge })
    : { differs: false, text: null }

  async function saveAddress(pick?: string) {
    setSaving(true); setError(''); setConflict([])
    try {
      const lat = draft.lat.trim() === '' ? undefined : Number(draft.lat)
      const lng = draft.lng.trim() === '' ? undefined : Number(draft.lng)
      const res = await fetch(`/api/admin/orders/${orderId}/delivery-address`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: draft.name, phone: draft.phone, address: draft.address, email: draft.email, lat, lng, pick }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(body.error ?? 'Could not save the address')
        if (res.status === 409 && Array.isArray(body.needsArea)) setConflict(body.needsArea as Candidate[])
        setSaving(false); return
      }
      onOrderChange(body.order)
      const o = body.order as PanelOrder   // the saved values: the phone and email come back normalised
      setDraft({ phone: o.phone, name: o.name, address: o.address, email: o.email ?? '', lat: o.lat === null ? '' : String(o.lat), lng: o.lng === null ? '' : String(o.lng) })
      setCorrected(true)
      setNonce(n => n + 1)   // ask the partners again for the corrected destination
      onMessage('Delivery details corrected')
    } catch (e) { setError(String(e)) }
    setSaving(false)
  }

  const chargeShown = chargeText ?? String(order.deliveryCharge)
  // A blank box means "unchanged": nothing is sent. Junk or a negative number is refused.
  const chargeBlank = chargeShown.trim() === ''
  const chargeTyped = chargeBlank ? order.deliveryCharge : Number(chargeShown)
  const chargeValid = Number.isFinite(chargeTyped) && chargeTyped >= 0
  const chargeDiffers = chargeValid && chargeTyped !== order.deliveryCharge

  async function book() {
    if (!chosen || !data) return
    if (!chargeValid) { setChargeError('Enter what the customer pays (0 for free delivery)'); return }
    if (chargeDiffers && !chargeReason.trim()) { setChargeError('A reason is required'); return }
    setBooking(true); setError(''); setChargeError('')
    try {
      const res = await fetch(`/api/admin/orders/${orderId}/assign-delivery`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: chosen.provider, optionId: chosen.id, charge: chosen.charge,
          // An order from before the quick form has no saved destination: send the one just resolved.
          ...(data.usedSaved ? {} : { dest: data.resolved }),
          // Sent only when it differs: the server saves it only if the booking succeeds.
          ...(chargeDiffers ? { customerCharge: chargeTyped, reason: chargeReason.trim() } : {}),
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = body.error ?? 'Could not book the parcel'
        // Only the charge's own refusals (parseCustomerCharge) go under the box, in plain words;
        // other 400s (unknown or disabled partner) stay in the panel's error line.
        const plain = res.status === 400 ? plainChargeError(msg) : null
        if (plain) setChargeError(plain); else setError(msg)
        onBookFailed?.()
        setBooking(false); return
      }
      setChargeText(null); setChargeReason(''); setChangedThisVisit(false)
      onBooked(body.order, `${chosen.providerLabel} booked${body.booking?.displayId || body.booking?.trackingId ? ` — Tracking: ${body.booking.displayId || body.booking.trackingId}` : ''}`)
    } catch (e) { setError(String(e)) }
    setBooking(false)
  }

  // Any change to the draft makes the "Save as" places of a refused correction stale: they go.
  const set = (k: keyof typeof draft) => (e: React.ChangeEvent<HTMLInputElement>) => { setConflict([]); setDraft(d => ({ ...d, [k]: e.target.value })) }
  // The stored pin says where the OLD address is: once the text changes it would outvote the
  // correction, so it leaves the fields with the first changed character (staff may type a new one).
  const setAddressText = (e: React.ChangeEvent<HTMLInputElement>) => {
    const address = e.target.value
    setConflict([])
    setDraft(d => ({ ...d, address, ...pinFieldsAfterAddressEdit({ lat: d.lat, lng: d.lng }, order, address) }))
  }
  const pinDropped = order.lat !== null && order.lng !== null && draft.lat === '' && draft.lng === ''
    && draft.address.trim() !== order.address.trim()
  const dirty = draft.phone !== order.phone || draft.name !== order.name || draft.address !== order.address
    || draft.email !== (order.email ?? '') || draft.lat !== (order.lat === null ? '' : String(order.lat))
    || draft.lng !== (order.lng === null ? '' : String(order.lng))
  const verdict = canBook({ optionId: selected, quoting, booking })

  return (
    <div className="mb-4 rounded-2xl border border-slate-100 bg-slate-50/50 p-4 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-bold text-slate-800 text-sm flex items-center gap-2"><MapPin size={14} className="text-primary" /> Delivery</h3>
      </div>

      <div className="space-y-2">
        <DeliveryChargeEditor orderId={orderId} order={order}
          onSaved={o => { onOrderChange(o); setChangedThisVisit(true) }} />
        <CourierCodLine orderId={orderId} order={order} changedThisVisit={changedThisVisit}
          finished={can.reason === 'finished'} onOrderChange={onOrderChange}
          onCancelled={(o, warning) => {
            onOrderChange(o)
            setChargeText(null); setChargeReason(''); setChargeError(''); setChangedThisVisit(false)
            if (warning) setError(`Cancelled locally. Note: ${warning}`)
            else { setError(''); onMessage('Parcel cancelled. Choose a partner below to book it again.') }
          }} />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className={labelCls} htmlFor="dp-phone">Mobile number</label>
          <input id="dp-phone" inputMode="tel" value={draft.phone} onChange={set('phone')} disabled={!can.ok} className={inputCls} />
        </div>
        <div>
          <label className={labelCls} htmlFor="dp-name">Deliver to</label>
          <input id="dp-name" value={draft.name} onChange={set('name')} disabled={!can.ok} className={inputCls} />
        </div>
        <div className="sm:col-span-2">
          <label className={labelCls} htmlFor="dp-address">Address</label>
          <input id="dp-address" value={draft.address} onChange={setAddressText} disabled={!can.ok} className={inputCls} />
          {pinDropped && (
            <p className="mt-1 text-[11px] text-slate-500" role="status">
              The map pin belonged to the old address, so it was removed. Enter new coordinates if you have them.
            </p>
          )}
        </div>
        <div>
          <label className={labelCls} htmlFor="dp-lat">Pin latitude</label>
          <input id="dp-lat" inputMode="decimal" value={draft.lat} onChange={set('lat')} disabled={!can.ok} placeholder="27.7172" className={inputCls} />
        </div>
        <div>
          <label className={labelCls} htmlFor="dp-lng">Pin longitude</label>
          <input id="dp-lng" inputMode="decimal" value={draft.lng} onChange={set('lng')} disabled={!can.ok} placeholder="85.3240" className={inputCls} />
        </div>
        <div className="sm:col-span-2">
          <label className={labelCls} htmlFor="dp-email">Customer email</label>
          <input id="dp-email" type="email" value={draft.email} onChange={set('email')} disabled={!can.ok} className={inputCls} />
        </div>
      </div>

      {!can.ok ? (
        <p className="text-[11px] font-semibold text-slate-600 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 flex items-start gap-1.5">
          <AlertCircle size={12} className="mt-0.5 shrink-0 text-slate-400" />{correctionRefusal(can.reason)}
        </p>
      ) : (
        <div className="flex items-center gap-3">
          <button onClick={() => saveAddress()} disabled={saving || !dirty}
            className="flex items-center gap-1.5 text-xs font-bold text-white bg-primary hover:bg-primary-dark px-3.5 py-2 rounded-xl cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-colors">
            {saving ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />} Save corrected address
          </button>
          {dirty && !saving && <span className="text-[11px] text-slate-400">Unsaved changes. Prices below are for the saved address.</span>}
        </div>
      )}

      {quotable && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <div>
              <p className={labelCls + ' mb-0'}>Delivery partner</p>
              <p className="text-[11px] text-slate-500">Prices are what the courier charges the shop.</p>
            </div>
            <button onClick={() => setNonce(n => n + 1)} disabled={quoting}
              className="flex items-center gap-1 text-[11px] font-bold text-primary hover:text-primary-dark cursor-pointer disabled:opacity-50">
              <RefreshCw size={10} className={quoting ? 'animate-spin' : ''} /> Get prices again
            </button>
          </div>

          {quoting && (
            <div className="flex items-center gap-2 py-5 justify-center text-slate-400 text-sm" role="status">
              <Loader2 size={16} className="animate-spin text-primary" /> Getting delivery options…
            </div>
          )}

          {!quoting && answer?.error && (
            <p className="text-xs text-red-600" role="alert">{answer.error}</p>
          )}

          {!quoting && data && data.options.length === 0 && (
            <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2">
              No partner quoted this address. Correct the address above, or use a different partner below.
            </p>
          )}

          {!quoting && data && data.needsArea.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] text-slate-500">We could not tell the area for certain. Which is closest?</p>
              <div className="flex flex-wrap gap-1.5">
                {data.needsArea.map(c => (
                  <button key={c.id} onClick={() => saveAddress(c.id)} disabled={saving}
                    className="text-[11px] font-semibold px-2.5 py-1 rounded-full border border-slate-200 bg-white hover:border-primary text-slate-700 cursor-pointer disabled:opacity-50">
                    {c.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {!quoting && data && data.options.length > 0 && (
            <div role="radiogroup" aria-label="Delivery partner" className="space-y-1.5">
              {data.options.map(o => {
                const on = o.id === selected
                return (
                  <button key={o.id} role="radio" aria-checked={on} onClick={() => setSelected(o.id)}
                    className={`w-full flex items-center justify-between gap-3 px-3.5 py-3 rounded-xl border-2 text-left cursor-pointer transition-colors ${on ? 'border-primary bg-primary-bg' : 'border-slate-100 bg-white hover:border-slate-300'}`}>
                    <div className="min-w-0">
                      <p className="font-bold text-sm text-slate-800 flex items-center gap-2 flex-wrap">
                        {o.name}
                        {o.id === data.customerChoice && (
                          <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded-md">customer chose</span>
                        )}
                      </p>
                      {o.eta && <p className="text-[11px] text-slate-500 mt-0.5">{o.eta}</p>}
                    </div>
                    <p className="font-extrabold text-slate-900 shrink-0">
                      {formatPrice(o.charge)}{o.estimated && <span className="ml-1 text-[10px] font-semibold text-slate-400">approx.</span>}
                    </p>
                  </button>
                )
              })}
            </div>
          )}

          {!quoting && data && data.errors.length > 0 && (
            <ul className="text-[11px] text-slate-500 space-y-0.5">
              {data.errors.map(e => <li key={e} className="flex items-start gap-1"><AlertCircle size={10} className="mt-0.5 text-amber-400 shrink-0" />{e}</li>)}
            </ul>
          )}

          {shift.text && (
            <p className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 flex items-start gap-1.5">
              <AlertCircle size={12} className="mt-0.5 shrink-0" />{shift.text}
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelCls} htmlFor="dp-customer-charge">Customer pays for delivery</label>
              <input id="dp-customer-charge" type="number" min={0} inputMode="decimal" value={chargeShown}
                onChange={e => { setChargeText(e.target.value); setChargeError('') }}
                aria-invalid={chargeError ? true : undefined} aria-describedby={chargeError ? 'dp-charge-error' : undefined}
                className={inputCls} />
            </div>
            {chargeDiffers && (
              <div>
                <label className={labelCls} htmlFor="dp-charge-reason">Reason for the new charge</label>
                <input id="dp-charge-reason" value={chargeReason}
                  onChange={e => { setChargeReason(e.target.value); setChargeError('') }}
                  placeholder="Why the charge changed" className={inputCls} />
              </div>
            )}
            {chargeError && <p id="dp-charge-error" className="sm:col-span-2 text-xs text-red-600" role="alert">{chargeError}</p>}
          </div>

          <button onClick={book} disabled={!verdict.ok}
            className="w-full flex items-center justify-center gap-2 py-3 bg-primary hover:bg-primary-dark disabled:opacity-60 disabled:cursor-not-allowed text-white font-extrabold text-sm rounded-2xl cursor-pointer transition-colors shadow-md shadow-primary/20">
            {booking ? <><Loader2 size={15} className="animate-spin" /> Booking…</>
              : chosen ? <><Truck size={15} /> Book {chosen.providerLabel} — {formatPrice(chosen.charge)}</>
              : <><Truck size={15} /> {verdict.reason ?? 'Book'}</>}
          </button>
        </div>
      )}

      {error && <p className="text-xs text-red-600" role="alert">{error}</p>}
      {conflict.length > 0 && (
        <div className="space-y-1.5" role="group" aria-label="Choose the place to save">
          <p className="text-[11px] text-slate-500">Or choose the right place. The map pin is only kept when it is in that place.</p>
          <div className="flex flex-wrap gap-1.5">
            {conflict.map(c => (
              <button key={c.id} type="button" onClick={() => saveAddress(c.id)} disabled={saving}
                className="text-[11px] font-semibold px-2.5 py-1 rounded-full border border-slate-200 bg-white hover:border-primary text-slate-700 cursor-pointer disabled:opacity-50">
                Save as {c.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
