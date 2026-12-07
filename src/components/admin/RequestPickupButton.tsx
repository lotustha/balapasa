'use client'

// "Request pickup (N waiting)": opens a small panel with one row per active delivery partner:
// parcels waiting, when a pickup was last requested, and either a "Request" action or how the
// partner collects on its own. Pick & Drop takes a real pickup request (confirmed first, naming
// the pickup address); Hello Service gets a "Ready for pickup" note on each waiting parcel;
// Pathao sends a rider at booking, so it has no action. "Request all" runs every partner that
// takes a request. Never done on booking, always this explicit click. ADMIN only.

import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronDown, Loader2, Truck } from 'lucide-react'
import { useConfirm } from '@/components/ui/useConfirm'

type Provider = 'PATHAO' | 'PICKNDROP' | 'HELLOSERVICE'
interface Partner {
  provider: Provider
  label: string
  waitingCount: number
  lastRequestedAt: string | null
  automatic: boolean
  sendsRequest: boolean
  address?: string | null
}
interface Result { provider: Provider; ok: boolean; message: string; skipped?: string }

const HOW_IT_COLLECTS: Partial<Record<Provider, string>> = {
  HELLOSERVICE: 'Hello Service collects booked parcels on its own. Request adds a "Ready for pickup" note to each waiting parcel.',
  PATHAO: 'Pathao sends a rider when you book.',
}

const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const parcels = (n: number) => `${n} parcel${n === 1 ? '' : 's'}`

export default function RequestPickupButton({ shopId }: { shopId?: string | null }) {
  const [partners, setPartners] = useState<Partner[] | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState<Provider | 'ALL' | null>(null)
  const [results, setResults] = useState<Partial<Record<Provider, Result>>>({})
  const [error, setError] = useState<string | null>(null)
  const { confirm, dialog } = useConfirm()
  const box = useRef<HTMLDivElement>(null)
  const confirming = useRef(false)
  const query = shopId ? `?shopId=${encodeURIComponent(shopId)}` : ''

  const load = useCallback(() => {
    fetch(`/api/admin/logistics/pickup-request${query}`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (d && Array.isArray(d.partners)) setPartners(d.partners) })
      .catch(() => {})
  }, [query])

  useEffect(load, [load])

  // Close on a click outside the panel or Escape. The confirm dialog renders inside the panel's
  // box, so its clicks are inside; while it is up, Escape belongs to it.
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !confirming.current) setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  const list = partners ?? []
  const total = list.reduce((n, p) => n + p.waitingCount, 0)
  const requestable = list.filter(p => p.sendsRequest && p.waitingCount > 0)
  const pnd = list.find(p => p.provider === 'PICKNDROP')

  async function request(provider: Provider | null, force: boolean) {
    // Pick & Drop sends a rider: confirm first, naming the address it goes to.
    if (pnd && pnd.waitingCount > 0 && (provider === 'PICKNDROP' || provider === null)) {
      confirming.current = true
      const ok = await confirm({
        title: provider ? 'Request a Pick & Drop pickup?' : 'Request pickup from every partner?',
        message: <>Pick & Drop will send a rider to <span className="font-bold text-slate-700">{pnd.address ?? 'your pickup address'}</span> for {parcels(pnd.waitingCount)}.</>,
        confirmLabel: force ? 'Request again' : provider ? 'Request pickup' : 'Request all',
        tone: 'primary',
      })
      // Released after this keypress has reached the panel's listener.
      setTimeout(() => { confirming.current = false }, 0)
      if (!ok) return
    }
    setBusy(provider ?? 'ALL'); setError(null)
    try {
      const res = await fetch('/api/admin/logistics/pickup-request', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: provider ?? undefined, shopId: shopId ?? undefined, force }),
      })
      const d = await res.json().catch(() => null)
      if (d && Array.isArray(d.results)) {
        setResults(prev => ({ ...prev, ...Object.fromEntries((d.results as Result[]).map(r => [r.provider, r])) }))
      } else {
        setError(d?.error ?? 'Could not reach the server')
      }
    } catch {
      setError('Could not reach the server')
    }
    setBusy(null)
    load()
  }

  return (
    <div className="relative" ref={box}>
      <button onClick={() => setOpen(o => !o)} aria-expanded={open} aria-haspopup="dialog"
        className="flex items-center gap-2 px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer transition-colors">
        {busy ? <Loader2 size={14} className="animate-spin" /> : <Truck size={14} />}
        Request pickup ({total} waiting)
        <ChevronDown size={13} />
      </button>

      {open && (
        <div role="dialog" aria-label="Request pickup"
          className="absolute top-full right-0 mt-1 z-30 w-80 bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden">
          {partners === null ? (
            <p className="px-4 py-3 text-sm text-slate-500">Loading delivery partners…</p>
          ) : list.length === 0 ? (
            <p className="px-4 py-3 text-sm text-slate-500">No delivery partner is on for this account. Turn one on in Settings, Logistics.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {list.map(p => {
                const result = results[p.provider]
                return (
                  <li key={p.provider} className="px-4 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-800">{p.label}</p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {parcels(p.waitingCount)} waiting
                          {p.sendsRequest && <> · {p.lastRequestedAt ? `last requested ${when(p.lastRequestedAt)}` : 'never requested'}</>}
                        </p>
                      </div>
                      {p.sendsRequest && (
                        <button onClick={() => request(p.provider, false)} disabled={busy !== null || p.waitingCount === 0}
                          className="shrink-0 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed">
                          {busy === p.provider ? <Loader2 size={12} className="animate-spin" /> : 'Request'}
                        </button>
                      )}
                    </div>
                    {HOW_IT_COLLECTS[p.provider] && <p className="text-xs text-slate-500 mt-1.5">{HOW_IT_COLLECTS[p.provider]}</p>}
                    {result && (
                      <p className={`text-xs font-semibold mt-1.5 ${result.ok ? 'text-emerald-700' : result.skipped ? 'text-slate-600' : 'text-rose-600'}`}>
                        {result.message}
                        {result.skipped === 'recently-requested' && (
                          <button onClick={() => request(p.provider, true)} disabled={busy !== null} className="ml-2 underline cursor-pointer disabled:opacity-50">Request again anyway</button>
                        )}
                      </p>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
          {error && <p className="px-4 py-2 text-xs font-semibold text-rose-600 border-t border-slate-100">{error}</p>}
          {requestable.length > 0 && (
            <div className="px-4 py-3 border-t border-slate-100 bg-slate-50">
              <button onClick={() => request(null, false)} disabled={busy !== null}
                className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-primary text-white text-xs font-bold hover:opacity-90 cursor-pointer transition-opacity disabled:opacity-50 disabled:cursor-not-allowed">
                {busy === 'ALL' && <Loader2 size={12} className="animate-spin" />}
                Request all
              </button>
            </div>
          )}
        </div>
      )}
      {dialog}
    </div>
  )
}
