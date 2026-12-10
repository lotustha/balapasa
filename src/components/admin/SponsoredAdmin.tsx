'use client'

import { useState } from 'react'
import { api, Button, card, Dialog, ErrorNote, Field, Loading, OkNote, PageHeader, Pill, Select, Switch, useLoad } from '@/components/vendor/ui'
import { rupees } from '@/components/admin/TopUpQueue'

// The admin's sponsored positions: each slot's price, capacity and on-sale switch; every booking
// with its day records; cancel with refund; a booking for one of the website's own shops.

type SlotKey = 'HOME_PRODUCT' | 'HOME_SHOP' | 'CATEGORY_PRODUCT' | 'SEARCH_PRODUCT'
interface Slot { key: SlotKey; place: string; positions: number; exists: boolean; pricePaisaPerDay: number; capacity: number; onSale: boolean }
interface DayRow { day: string; ticks: number; shownTicks: number; platformHiddenTicks: number; outcome: string }
interface Booking {
  id: string; slotKey: SlotKey; vendorName: string; shopName: string; target: string; startDay: string; endDay: string
  days: number; pricePaisa: number; status: string; house: boolean; hours: string; refundNowPaisa: number; ended: boolean
  dayRows: DayRow[]; daysRefundedAt: string | null
}
interface Data { slots: Slot[]; bookings: Booking[]; today: string }

const OUTCOME: Record<string, string> = { shown: 'shown', 'platform-hidden': 'hidden by the limit or backlog all day', 'seller-hidden': "hidden for the seller's own reasons", 'no-data': 'no record' }

export default function SponsoredAdmin() {
  const { data, error, reload } = useLoad<Data>('/api/admin/vendors/sponsored')
  const [note, setNote] = useState<string | null>(null)
  const [cancelling, setCancelling] = useState<Booking | null>(null)
  const [house, setHouse] = useState(false)

  if (error) return <div className="p-4 md:p-8"><ErrorNote onRetry={reload}>{error}</ErrorNote></div>
  if (!data) return <div className="p-4 md:p-8"><Loading /></div>

  return (
    <div className="p-4 md:p-8 space-y-6 max-w-5xl">
      <PageHeader title="Sponsored positions"
        sub="Fixed-price positions sellers pay for from their credit. Nothing is on sale, and nothing is shown, until a slot is switched on here."
        action={<Button variant="quiet" onClick={() => setHouse(true)}>Book for a house shop</Button>} />
      {note && <OkNote>{note}</OkNote>}

      <section aria-labelledby="slots-h" className="space-y-3">
        <h2 id="slots-h" className="font-heading font-bold text-lg text-slate-900">Slots</h2>
        <ul className="grid gap-3 md:grid-cols-2">
          {data.slots.map(s => <SlotCard key={s.key} slot={s} onSaved={text => { setNote(text); reload() }} />)}
        </ul>
      </section>

      <section aria-labelledby="bookings-h" className="space-y-3">
        <h2 id="bookings-h" className="font-heading font-bold text-lg text-slate-900">Bookings</h2>
        {data.bookings.length === 0 ? <p className={`${card} p-5 text-sm text-slate-600`}>No bookings yet.</p> : (
          <ul className="space-y-3">
            {data.bookings.map(b => {
              const live = b.status === 'BOOKED' && !b.ended
              return (
                <li key={b.id} className={`${card} p-4 space-y-2`}>
                  <div className="flex flex-wrap items-start gap-3">
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Pill tone={b.status === 'CANCELLED' ? 'muted' : b.ended ? 'muted' : 'ok'}>{b.status === 'CANCELLED' ? 'Cancelled' : b.ended ? 'Ended' : 'Booked'}</Pill>
                        {b.house && <Pill tone="info">House</Pill>}
                        <span className="font-bold text-slate-900 break-words">{b.target}</span>
                      </div>
                      <p className="text-sm text-slate-600 break-words">{data.slots.find(s => s.key === b.slotKey)?.place ?? b.slotKey} · {b.vendorName} / {b.shopName} · {b.startDay} to {b.endDay} ({b.days} d) · {rupees(b.pricePaisa)} · {b.hours}</p>
                      {b.daysRefundedAt && !b.house && <p className="text-xs text-slate-500">Days settled {new Date(b.daysRefundedAt).toLocaleString('en-GB')}</p>}
                    </div>
                    {live && <Button variant="danger" onClick={() => setCancelling(b)}>Cancel</Button>}
                  </div>
                  {b.dayRows.length > 0 && (
                    <details className="text-sm">
                      <summary className="cursor-pointer font-semibold text-slate-700 min-h-11 flex items-center">Day records ({b.dayRows.length})</summary>
                      <ul className="mt-1 space-y-0.5 text-slate-600">
                        {b.dayRows.map(d => (
                          <li key={d.day} className="tabular-nums">{d.day}: {d.ticks} ticks, {d.shownTicks} shown, {d.platformHiddenTicks} limit or backlog: {OUTCOME[d.outcome] ?? d.outcome}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {cancelling && <CancelDialog booking={cancelling} onClose={() => setCancelling(null)} onDone={text => { setCancelling(null); setNote(text); reload() }} />}
      {house && <HouseDialog slots={data.slots} today={data.today} onClose={() => setHouse(false)} onDone={text => { setHouse(false); setNote(text); reload() }} />}
    </div>
  )
}

function SlotCard({ slot, onSaved }: { slot: Slot; onSaved: (text: string) => void }) {
  const [price, setPrice] = useState(String(slot.pricePaisaPerDay / 100))
  const [capacity, setCapacity] = useState(String(slot.capacity))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  async function save(extra: Record<string, unknown> = {}) {
    setBusy(true); setErr(null)
    try {
      await api('/api/admin/vendors/sponsored', { method: 'PATCH', body: { key: slot.key, priceRs: price, capacity, ...extra } })
      onSaved(`${slot.place}: saved.`)
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  const cap = /^\d+$/.test(capacity) ? Number(capacity) : 0
  return (
    <li className={`${card} p-4 space-y-3`}>
      <div>
        <p className="font-bold text-slate-900">{slot.place}</p>
        <p className="text-sm text-slate-600">{slot.positions} {slot.positions === 1 ? 'position' : 'positions'}{slot.exists ? '' : ' · not set up yet'}</p>
      </div>
      <Switch label="On sale" checked={slot.onSale} busy={busy} onChange={next => save({ onSale: next })}
        hint={slot.onSale ? 'Sellers can buy it.' : 'Sellers cannot buy it. Running bookings still show.'} />
      <div className="grid grid-cols-2 gap-3">
        <Field id={`price-${slot.key}`} label="Rs a day" inputMode="numeric" value={price} onChange={e => setPrice(e.target.value.replace(/\D/g, ''))} />
        <Field id={`cap-${slot.key}`} label="Capacity" inputMode="numeric" value={capacity} onChange={e => setCapacity(e.target.value.replace(/\D/g, ''))}
          hint={cap > slot.positions ? 'Above the positions: bookings will share.' : undefined} />
      </div>
      {err && <ErrorNote>{err}</ErrorNote>}
      <Button variant="quiet" busy={busy} onClick={() => save()}>Save price and capacity</Button>
    </li>
  )
}

function CancelDialog({ booking, onClose, onDone }: { booking: Booking; onClose: () => void; onDone: (text: string) => void }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  async function go() {
    setBusy(true); setErr(null)
    try {
      const r = await api<{ refundedPaisa: number; daysRefundedPaisa: number }>(`/api/admin/vendors/sponsored/${encodeURIComponent(booking.id)}`, { method: 'DELETE' })
      onDone(`Cancelled; ${rupees(r.refundedPaisa + r.daysRefundedPaisa)} given back.`)
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <Dialog title="Cancel this booking?" open onClose={onClose}>
      <div className="space-y-4">
        <p className="text-sm text-slate-700">{booking.target} ({booking.vendorName}), {booking.startDay} to {booking.endDay}.</p>
        <p className="text-sm font-bold text-slate-900">{booking.house ? 'A house booking: no money moves.' : booking.refundNowPaisa > 0 ? `${rupees(booking.refundNowPaisa)} goes back to the seller's credit for the unused days.` : 'Its last day: nothing goes back.'}</p>
        {err && <ErrorNote>{err}</ErrorNote>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="quiet" onClick={onClose}>Keep it</Button>
          <Button variant="danger" busy={busy} onClick={go}>Cancel booking</Button>
        </div>
      </div>
    </Dialog>
  )
}

function HouseDialog({ slots, today, onClose, onDone }: { slots: Slot[]; today: string; onClose: () => void; onDone: (text: string) => void }) {
  const usable = slots.filter(s => s.exists)
  const [slot, setSlot] = useState<SlotKey>(usable[0]?.key ?? 'HOME_PRODUCT')
  const [target, setTarget] = useState('')
  const [startDay, setStartDay] = useState(today)
  const [days, setDays] = useState('7')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const forShop = slot === 'HOME_SHOP'
  async function go() {
    setBusy(true); setErr(null)
    try {
      await api('/api/admin/vendors/sponsored', { method: 'POST', body: { slot, ...(forShop ? { shopId: target.trim() } : { productId: target.trim() }), startDay, days: Number(days) } })
      onDone('House booking made.')
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <Dialog title="Book for a house shop" open onClose={onClose}>
      <div className="space-y-4">
        {usable.length === 0 ? <p className="text-sm text-slate-600">Save a slot first.</p> : (
          <>
            <Select id="house-slot" label="Slot" value={slot} onChange={e => setSlot(e.target.value as SlotKey)} options={usable.map(s => ({ value: s.key, label: s.place }))} />
            <Field id="house-target" label={forShop ? 'Shop id' : 'Product id'} value={target} onChange={e => setTarget(e.target.value)}
              hint={forShop ? "One of the website's own shops." : "A product of the website's own shops."} />
            <div className="grid grid-cols-2 gap-3">
              <Field id="house-start" label="First day" type="date" min={today} value={startDay} onChange={e => setStartDay(e.target.value)} />
              <Field id="house-days" label="Days" inputMode="numeric" value={days} onChange={e => setDays(e.target.value.replace(/\D/g, '').slice(0, 2))} />
            </div>
            <p className="text-sm text-slate-600">No charge and no ledger entry; it takes a position like any booking.</p>
          </>
        )}
        {err && <ErrorNote>{err}</ErrorNote>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="quiet" onClick={onClose}>Close</Button>
          <Button busy={busy} disabled={usable.length === 0 || !target.trim()} onClick={go}>Book</Button>
        </div>
      </div>
    </Dialog>
  )
}
