'use client'

import { useEffect, useState } from 'react'
import { Megaphone, Search, X } from 'lucide-react'
import { api, Button, card, Dialog, ErrorNote, Field, inputClass, Loading, NotInPanel, OkNote, PageHeader, Pill, Select, useLoad } from '@/components/vendor/ui'
import { bookingPrice, whatIsBought, addDays, MAX_DAYS } from '../../../scripts/catalog/sponsored.mjs'

// The Promote page: the sponsored positions on sale with their price per day, Buy with the sentence
// of what is bought and the total, and the vendor's bookings with their dates, the hours they were
// shown, why one cannot show right now, and Cancel with the refund stated before confirming.

type SlotKey = 'HOME_PRODUCT' | 'HOME_SHOP' | 'CATEGORY_PRODUCT' | 'SEARCH_PRODUCT'
interface Slot { key: SlotKey; place: string; positions: number; pricePaisaPerDay: number; capacity: number }
interface Booking {
  id: string; slotKey: SlotKey; place: string; target: string; startDay: string; endDay: string; days: number; pricePaisa: number
  status: 'upcoming' | 'running' | 'ended' | 'cancelled'; hours: string; why: string | null; refundNowPaisa: number; daysRefunded: boolean
}
interface Page {
  slots: Slot[]; shops: { id: string; name: string; dailyOrderLimit: number | null }[]; bookings: Booking[]
  today: string; availablePaisa: number; warnPaisa: number; withdrawalNote: string
}
interface ProductHit { id: string; name: string; shopId: string; categoryName: string | null }

const STATUS: Record<Booking['status'], { tone: 'ok' | 'info' | 'muted' | 'bad'; word: string }> = {
  running: { tone: 'ok', word: 'Running' }, upcoming: { tone: 'info', word: 'Booked' }, ended: { tone: 'muted', word: 'Ended' }, cancelled: { tone: 'muted', word: 'Cancelled' },
}
const rupees = (paisa: number) => {
  const rest = Math.abs(paisa) % 100
  return `${paisa < 0 ? '-' : ''}Rs ${Math.floor(Math.abs(paisa) / 100).toLocaleString('en-IN')}${rest ? '.' + String(rest).padStart(2, '0') : ''}`
}
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })

export default function PromoteBoard() {
  const { data, error, reload } = useLoad<Page>('/api/vendor/promote')
  const [buying, setBuying] = useState<Slot | null>(null)
  const [cancelling, setCancelling] = useState<Booking | null>(null)
  const [done, setDone] = useState<string | null>(null)

  if (error === 'Forbidden' || error === 'Not found') return <NotInPanel />
  if (error) return <div className="p-4 md:p-8"><ErrorNote onRetry={reload}>{error}</ErrorNote></div>
  if (!data) return <div className="p-4 md:p-8"><Loading /></div>

  return (
    <div className="p-4 md:p-8 space-y-6 max-w-4xl">
      <PageHeader title="Promote"
        sub="Pay from your credit for a labelled Sponsored position on the website. Fixed prices per day; you can cancel any time and get the unused whole days back." />
      {done && <OkNote>{done}</OkNote>}

      <section aria-labelledby="slots-h" className="space-y-3">
        <h2 id="slots-h" className="font-heading font-bold text-lg text-slate-900">Positions on sale</h2>
        {data.slots.length === 0 ? (
          <p className={`${card} p-5 text-sm text-slate-600`}>No sponsored position is on sale right now.</p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {data.slots.map(s => (
              <li key={s.key} className={`${card} p-4 flex flex-col gap-3`}>
                <div className="min-w-0">
                  <p className="font-bold text-slate-900">{s.place}</p>
                  <p className="text-sm text-slate-600">{rupees(s.pricePaisaPerDay)} a day</p>
                </div>
                <Button icon={Megaphone} onClick={() => { setDone(null); setBuying(s) }} className="self-start">Buy</Button>
              </li>
            ))}
          </ul>
        )}
        <p className="text-sm text-slate-600">Available credit: <span className="font-bold tabular-nums">{rupees(data.availablePaisa)}</span>. {data.withdrawalNote}</p>
      </section>

      <section aria-labelledby="bookings-h" className="space-y-3">
        <h2 id="bookings-h" className="font-heading font-bold text-lg text-slate-900">Your bookings</h2>
        {data.bookings.length === 0 ? (
          <p className={`${card} p-5 text-sm text-slate-600`}>No bookings yet.</p>
        ) : (
          <ul className="space-y-3">
            {data.bookings.map(b => (
              <li key={b.id} className={`${card} p-4 flex flex-wrap items-start gap-3`}>
                <div className="flex-1 min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Pill tone={STATUS[b.status].tone}>{STATUS[b.status].word}</Pill>
                    <span className="font-bold text-slate-900 break-words">{b.target}</span>
                  </div>
                  <p className="text-sm text-slate-600">{b.place}, {day(b.startDay)} to {day(b.endDay)} ({b.days} {b.days === 1 ? 'day' : 'days'}), {rupees(b.pricePaisa)}</p>
                  <p className="text-sm text-slate-600">{b.hours[0].toUpperCase() + b.hours.slice(1)}{b.daysRefunded ? '. Hidden days given back.' : ''}</p>
                  {b.why && <p className="text-sm font-semibold text-amber-800">Not showing now: {b.why}</p>}
                </div>
                {(b.status === 'running' || b.status === 'upcoming') && (
                  <Button variant="danger" onClick={() => { setDone(null); setCancelling(b) }}>Cancel</Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {buying && (
        <BuyDialog slot={buying} page={data} onClose={() => setBuying(null)}
          onBought={text => { setBuying(null); setDone(text); reload() }} />
      )}
      {cancelling && (
        <CancelDialog booking={cancelling} onClose={() => setCancelling(null)}
          onCancelled={text => { setCancelling(null); setDone(text); reload() }} />
      )}
    </div>
  )
}

function BuyDialog({ slot, page, onClose, onBought }: { slot: Slot; page: Page; onClose: () => void; onBought: (text: string) => void }) {
  const forShop = slot.key === 'HOME_SHOP'
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<ProductHit[]>([])
  const [product, setProduct] = useState<ProductHit | null>(null)
  const [shopId, setShopId] = useState(page.shops[0]?.id ?? '')
  const [startDay, setStartDay] = useState(page.today)
  const [days, setDays] = useState('3')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    if (forShop || product) return
    let alive = true
    const t = setTimeout(() => {
      api<{ products: ProductHit[] }>(`/api/vendor/promote?q=${encodeURIComponent(q)}`)
        .then(r => { if (alive) setHits(r.products) })
        .catch(() => { if (alive) setHits([]) })
    }, 250)
    return () => { alive = false; clearTimeout(t) }
  }, [q, forShop, product])

  const n = /^\d+$/.test(days) ? Number(days) : 0
  const validDays = n >= 1 && n <= MAX_DAYS
  const validStart = /^\d{4}-\d{2}-\d{2}$/.test(startDay) && startDay >= page.today
  const targetShop = forShop ? shopId : product?.shopId ?? null
  const limit = page.shops.find(s => s.id === targetShop)?.dailyOrderLimit ?? null
  const total = validDays ? bookingPrice(slot.pricePaisaPerDay, n) : 0
  const ready = validDays && validStart && (forShop ? Boolean(shopId) : Boolean(product))
  const sentence = ready
    ? whatIsBought(slot.key, { place: product?.categoryName ?? undefined, startDay, endDay: addDays(startDay, n - 1), capacity: slot.capacity, dailyLimit: limit })
    : null
  const short = total > 0 && page.availablePaisa - total < page.warnPaisa

  async function buy() {
    setBusy(true); setErr(null)
    try {
      await api('/api/vendor/promote', { method: 'POST', body: { slot: slot.key, ...(forShop ? { shopId } : { productId: product?.id }), startDay, days: n, expectedPricePaisa: total } })
      onBought(`Booked: ${slot.place} from ${day(startDay)}, ${rupees(total)} charged to your credit.`)
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog title={`Buy: ${slot.place}`} open onClose={onClose}>
      <div className="space-y-4">
        {forShop ? (
          <Select id="promote-shop" label="Shop" value={shopId} onChange={e => setShopId(e.target.value)}
            options={page.shops.map(s => ({ value: s.id, label: s.name }))} />
        ) : product ? (
          <div>
            <p className="block text-sm font-bold text-slate-800 mb-1.5">Product</p>
            <div className="flex items-center gap-2 min-h-11 px-3.5 rounded-xl border border-slate-200">
              <span className="flex-1 min-w-0 break-words text-slate-900">{product.name}</span>
              <button type="button" onClick={() => setProduct(null)} aria-label="Choose another product"
                className="inline-flex w-11 h-11 -mr-3 items-center justify-center text-slate-500 hover:text-slate-800 cursor-pointer"><X size={16} /></button>
            </div>
          </div>
        ) : (
          <div>
            <label htmlFor="promote-q" className="block text-sm font-bold text-slate-800 mb-1.5">Product</label>
            <div className="relative">
              <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <input id="promote-q" value={q} onChange={e => setQ(e.target.value)} placeholder="Search your products" className={`${inputClass} pl-10`} />
            </div>
            <ul className="mt-2 max-h-56 overflow-y-auto divide-y divide-slate-100 rounded-xl border border-slate-100">
              {hits.length === 0 && <li className="px-3.5 py-3 text-sm text-slate-500">No active product matches.</li>}
              {hits.map(h => (
                <li key={h.id}>
                  <button type="button" onClick={() => setProduct(h)} className="w-full min-h-11 px-3.5 py-2 text-left text-sm text-slate-800 hover:bg-slate-50 cursor-pointer break-words">
                    {h.name}{h.categoryName ? <span className="text-slate-500"> · {h.categoryName}</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field id="promote-start" label="First day" type="date" min={page.today} value={startDay} onChange={e => setStartDay(e.target.value)}
            error={startDay && !validStart ? 'Today or later.' : null} />
          <Field id="promote-days" label="Days" inputMode="numeric" value={days} onChange={e => setDays(e.target.value.replace(/\D/g, '').slice(0, 2))}
            error={days && !validDays ? `1 to ${MAX_DAYS}.` : null} />
        </div>
        {sentence && <p className="text-sm leading-relaxed text-slate-700">{sentence}</p>}
        {ready && (
          <p className="text-base font-bold text-slate-900">Total: {rupees(total)} <span className="text-sm font-normal text-slate-600">({rupees(slot.pricePaisaPerDay)} a day × {n})</span></p>
        )}
        {short && <p className="text-sm font-semibold text-amber-800">This would leave your credit under {rupees(page.warnPaisa)}: top up first.</p>}
        {err && <ErrorNote>{err}</ErrorNote>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="quiet" onClick={onClose}>Close</Button>
          <Button busy={busy} disabled={!ready} onClick={buy}>Buy for {rupees(total)}</Button>
        </div>
      </div>
    </Dialog>
  )
}

function CancelDialog({ booking, onClose, onCancelled }: { booking: Booking; onClose: () => void; onCancelled: (text: string) => void }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const refund = booking.refundNowPaisa
  async function cancel() {
    setBusy(true); setErr(null)
    try {
      const r = await api<{ refundedPaisa: number; daysRefundedPaisa: number }>(`/api/vendor/promote/${encodeURIComponent(booking.id)}`, { method: 'DELETE' })
      const back = r.refundedPaisa + r.daysRefundedPaisa
      onCancelled(back > 0 ? `Cancelled. ${rupees(back)} is back in your credit.` : 'Cancelled. Nothing was left to give back.')
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog title="Cancel this booking?" open onClose={onClose}>
      <div className="space-y-4">
        <p className="text-sm text-slate-700">{booking.place}: {booking.target}, {day(booking.startDay)} to {day(booking.endDay)}.</p>
        <p className="text-sm font-bold text-slate-900">
          {refund > 0
            ? `${rupees(refund)} comes back to your credit${booking.status === 'running' ? ' for the unused whole days after today' : ''}.`
            : 'Today is its last day: nothing comes back.'}
        </p>
        {err && <ErrorNote>{err}</ErrorNote>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="quiet" onClick={onClose}>Keep it</Button>
          <Button variant="danger" busy={busy} onClick={cancel}>Cancel booking</Button>
        </div>
      </div>
    </Dialog>
  )
}
