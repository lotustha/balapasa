'use client'

// Hello Service on the admin order page: the booking tab (HelloServiceTab) and the panel for an
// order already booked with it (HelloServiceBooked). Both sit inside the page's Delivery card and
// follow its look; the page owns the order and passes it in.

import { useEffect, useRef, useState } from 'react'
import { Loader2, Printer, RefreshCw, Search, Truck, X, AlertCircle } from 'lucide-react'
import { formatPrice } from '@/lib/utils'
import { hsnCharge } from '@/lib/delivery/hsn-charge'
import { chargeDifference } from '@/lib/delivery/hsn-order-view'

const inputCls = 'w-full px-3 py-2 text-sm border border-slate-200 rounded-xl outline-none focus:border-primary focus:ring-2 focus:ring-primary/10 transition-all bg-white'

/** The HELLOSERVICE entry of /api/admin/orders/[id]/providers. */
export interface HsnInfo {
  active: boolean
  hasShop: boolean
  shopMessage: string | null
  withinLimits: boolean
  reason: string | null
  city: { id: number; name: string; inValley: boolean } | null
  valleyRate: number
  outsideRate: number
  rate: number | null
  charge: number | null
  quotedCharge: number | null
  weightKg: number
  etaText: string
}

interface CityRow { id: number; name: string; nearbyLocations?: string | null; inValley: boolean }

export function HelloServiceTab({ orderId, info, onBooked, onBookFailed, onClose }: {
  orderId: string
  info: HsnInfo | null
  onBooked: (order: unknown, trackingId: string | undefined) => void
  /** A booking answer that was not OK: the page reloads the order, so staff see its real state. */
  onBookFailed?: () => void
  onClose: () => void
}) {
  const [override, setOverride] = useState<CityRow | null>(null)
  const [search, setSearch] = useState('')
  const [results, setResults] = useState<CityRow[]>([])
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState('')
  const [note, setNote] = useState('')
  const [booking, setBooking] = useState(false)
  const [error, setError] = useState('')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Searchable override: the synced city list, typed a few letters at a time.
  function onSearch(value: string) {
    setSearch(value)
    if (timer.current) clearTimeout(timer.current)
    const q = value.trim()
    if (q.length < 2) { setResults([]); setSearchError(''); return }
    timer.current = setTimeout(async () => {
      setSearching(true); setSearchError('')
      try {
        const res = await fetch(`/api/admin/logistics/hello-service/cities?search=${encodeURIComponent(q)}`)
        const data = await res.json().catch(() => ({}))
        if (!res.ok) { setSearchError(data.error ?? 'City search needs an admin sign-in'); setResults([]) }
        else setResults((data.cities ?? []).slice(0, 8))
      } catch { setSearchError('City search failed') }
      setSearching(false)
    }, 300)
  }
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])

  const city = override ?? (info?.city ? { id: info.city.id, name: info.city.name, inValley: info.city.inValley } : null)
  const rate = city && info ? (city.inValley ? info.valleyRate : info.outsideRate) : null
  const charge = rate !== null && info ? hsnCharge(rate, info.weightKg) : null
  const blocked =
    !info ? 'Loading Hello Service details…'
    : !info.active ? 'Hello Service is switched off in Settings, Delivery'
    : !info.hasShop ? (info.shopMessage ?? 'Hello Service has no pickup shop set')
    : !info.withinLimits ? (info.reason ?? 'This parcel is too heavy for Hello Service')
    : !city ? 'Choose a city'
    : charge === null ? 'This parcel is too heavy for Hello Service'
    : null

  async function book() {
    if (blocked || !city || charge === null) return
    setBooking(true); setError('')
    try {
      const res = await fetch(`/api/admin/orders/${orderId}/assign-delivery`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: 'HELLOSERVICE', optionId: 'HELLOSERVICE:door', charge,
          // Only a city staff picked here goes in `dest`; otherwise the booking uses the one saved at checkout.
          ...(override ? { dest: { text: override.name, inValley: override.inValley, hsn: { cityId: override.id, cityName: override.name } } } : {}),
          ...(note.trim() ? { notes: note.trim() } : {}),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setError(data.error ?? 'Booking failed'); onBookFailed?.(); setBooking(false); return }
      onBooked(data.order, data.booking?.trackingId)
    } catch (e) { setError(String(e)) }
    setBooking(false)
  }

  return (
    <div className="border border-emerald-100 rounded-2xl p-4 bg-emerald-50/30 space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm font-bold text-emerald-800">Hello Service Nepal</p>
        <button onClick={onClose} className="text-slate-400 hover:text-slate-600 cursor-pointer"><X size={14} /></button>
      </div>

      <div className="bg-white rounded-xl border border-slate-100 p-3 space-y-1.5">
        <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Delivery city</p>
        <p className="text-sm font-bold text-slate-800">
          {city ? city.name : <span className="text-amber-700">Not resolved from the address</span>}
          {city && <span className="ml-2 text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-500">{city.inValley ? 'In valley' : 'Outside valley'}</span>}
          {override && <span className="ml-2 text-[10px] font-bold text-emerald-700">(your choice)</span>}
        </p>
        <div className="relative">
          <Search size={12} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={search} onChange={e => onSearch(e.target.value)} placeholder="Search a different city…" className={`${inputCls} pl-8`} />
        </div>
        {searching && <p className="text-[11px] text-slate-400 flex items-center gap-1"><Loader2 size={11} className="animate-spin" /> Searching…</p>}
        {searchError && <p className="text-[11px] text-amber-700">{searchError}</p>}
        {results.length > 0 && (
          <div className="border border-slate-100 rounded-xl divide-y divide-slate-100 max-h-48 overflow-y-auto bg-white">
            {results.map(c => (
              <button key={c.id} onClick={() => { setOverride(c); setSearch(''); setResults([]) }}
                className="w-full text-left px-3 py-2 text-sm hover:bg-slate-50 cursor-pointer flex items-center justify-between">
                <span className="font-semibold text-slate-700">{c.name}</span>
                <span className="text-[10px] text-slate-400">{c.inValley ? 'In valley' : 'Outside valley'}</span>
              </button>
            ))}
          </div>
        )}
        {override && (
          <button onClick={() => setOverride(null)} className="text-[11px] font-bold text-slate-500 hover:text-slate-700 cursor-pointer">
            Use the address&apos;s city{info?.city ? ` (${info.city.name})` : ''} instead
          </button>
        )}
      </div>

      <div className="flex items-center justify-between bg-white rounded-xl border border-slate-100 p-3">
        <div>
          <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Rate</p>
          <p className="text-xs text-slate-500 mt-0.5">
            {rate !== null && info ? <>Base Rs {rate} ({city?.inValley ? 'in valley' : 'outside'}), {Math.max(1, Math.ceil(info.weightKg || 0))} kg</> : 'No city, no rate'}
            {info?.etaText ? <> · ETA {info.etaText}</> : null}
          </p>
        </div>
        <p className="font-extrabold text-xl text-slate-900">{charge !== null ? formatPrice(charge) : '—'}</p>
      </div>

      <div>
        <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Note</label>
        <input value={note} onChange={e => setNote(e.target.value)} placeholder="Call before arriving, fragile…" className={inputCls} />
      </div>

      {blocked && (
        <p className="text-xs text-amber-700 flex items-start gap-1.5"><AlertCircle size={12} className="mt-0.5 shrink-0" />{blocked}</p>
      )}
      {error && <p className="text-xs text-red-600">{error}</p>}

      <button onClick={book} disabled={!!blocked || booking}
        className="w-full flex items-center justify-center gap-2 py-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold rounded-xl cursor-pointer transition-colors">
        {booking ? <><Loader2 size={14} className="animate-spin" />Booking…</> : <><Truck size={14} />Book with Hello Service</>}
      </button>
    </div>
  )
}

interface HsnComment { remarks: string; createdAt: string | null }

export function HelloServiceBooked({ orderId, trackingId, carrierCharge, quotedCharge }: {
  orderId: string
  trackingId: string
  carrierCharge: number | null
  quotedCharge: number | null
}) {
  const [comments, setComments] = useState<HsnComment[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  async function fetchComments(): Promise<{ comments?: HsnComment[]; error?: string }> {
    try {
      const res = await fetch(`/api/admin/orders/${orderId}/hello-comments`)
      const data = await res.json().catch(() => ({}))
      return res.ok ? { comments: data.comments ?? [] } : { error: data.error ?? 'Could not load comments' }
    } catch { return { error: 'Could not load comments' } }
  }
  function show(r: { comments?: HsnComment[]; error?: string }) {
    if (r.error) setError(r.error)
    else { setError(''); setComments(r.comments ?? []) }
  }
  async function load() {
    setLoading(true)
    show(await fetchComments())
    setLoading(false)
  }
  useEffect(() => {
    let live = true
    fetchComments().then(r => { if (live) show(r) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId, trackingId])

  const diff = chargeDifference(carrierCharge, quotedCharge)

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between bg-white/70 rounded-xl px-3 py-2.5">
        <div>
          <p className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">Hello Service charge</p>
          <p className={`text-sm font-extrabold ${diff.differs ? 'text-amber-700' : 'text-slate-800'}`}>
            {carrierCharge !== null ? formatPrice(carrierCharge) : 'Not returned'}
            {quotedCharge !== null && <span className="ml-2 text-[11px] font-semibold text-slate-400">quoted {formatPrice(quotedCharge)}</span>}
          </p>
        </div>
        <a href={`/api/admin/logistics/hello-service/label/${encodeURIComponent(trackingId)}`} target="_blank" rel="noreferrer"
          className="flex items-center gap-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 px-3 py-2 rounded-lg cursor-pointer transition-colors">
          <Printer size={12} /> Print label
        </a>
      </div>
      {diff.differs && (
        <p className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 flex items-start gap-1.5">
          <AlertCircle size={12} className="mt-0.5 shrink-0" />{diff.text}
        </p>
      )}

      <div className="bg-white/70 rounded-xl px-3 py-2.5">
        <div className="flex items-center justify-between mb-1">
          <p className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">Hello Service comments</p>
          <button onClick={load} disabled={loading} className="text-slate-400 hover:text-slate-600 cursor-pointer" title="Refresh">
            <RefreshCw size={11} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
        {error ? <p className="text-[11px] text-amber-700">{error}</p>
          : comments === null ? <p className="text-[11px] text-slate-400">Loading…</p>
          : comments.length === 0 ? <p className="text-[11px] text-slate-400 italic">No comments from Hello Service yet</p>
          : (
            <ul className="space-y-1.5">
              {comments.map((c, i) => (
                <li key={i} className="text-xs text-slate-700">
                  {c.remarks}
                  {c.createdAt && <span className="ml-2 text-[10px] text-slate-400">{new Date(c.createdAt).toLocaleString()}</span>}
                </li>
              ))}
            </ul>
          )}
      </div>
    </div>
  )
}
