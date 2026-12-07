'use client'

// "Request pickup (N waiting)": asks Pick & Drop to send a rider for the parcels already booked
// with it. Never done on booking, always this explicit click, after a confirm that names the
// pickup address. Shows the partner's answer, and offers "Request again anyway" when a pickup
// was asked for under 30 minutes ago.

import { useCallback, useEffect, useState } from 'react'
import { Loader2, Truck } from 'lucide-react'
import { useConfirm } from '@/components/ui/useConfirm'

interface State { waitingCount: number; lastRequestedAt: string | null; address: string | null }
interface Answer { ok: boolean; message: string; reason?: string }

export default function RequestPickupButton({ shopId }: { shopId?: string | null }) {
  const [state, setState] = useState<State | null>(null)
  const [busy, setBusy] = useState(false)
  const [answer, setAnswer] = useState<Answer | null>(null)
  const { confirm, dialog } = useConfirm()
  const query = shopId ? `?shopId=${encodeURIComponent(shopId)}` : ''

  const load = useCallback(() => {
    fetch(`/api/admin/logistics/pickup-request${query}`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (d) setState(d) })
      .catch(() => {})
  }, [query])

  useEffect(load, [load])

  async function request(force: boolean) {
    const ok = await confirm({
      title: 'Request pickup?',
      message: <>Pick & Drop will send a rider to <span className="font-bold text-slate-700">{state?.address ?? 'your pickup address'}</span> for {state?.waitingCount ?? 0} waiting parcel{state?.waitingCount === 1 ? '' : 's'}.</>,
      confirmLabel: force ? 'Request again' : 'Request pickup',
      tone: 'primary',
    })
    if (!ok) return
    setBusy(true); setAnswer(null)
    try {
      const res = await fetch('/api/admin/logistics/pickup-request', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shopId: shopId ?? undefined, force }),
      })
      const d = await res.json().catch(() => null)
      setAnswer(d && typeof d.message === 'string' ? d : { ok: false, message: d?.error ?? 'Could not reach the server' })
    } catch {
      setAnswer({ ok: false, message: 'Could not reach the server' })
    }
    setBusy(false)
    load()
  }

  const waiting = state?.waitingCount ?? 0
  return (
    <div className="flex flex-col items-end gap-1">
      <button onClick={() => request(false)} disabled={busy || waiting === 0}
        className="flex items-center gap-2 px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed">
        {busy ? <Loader2 size={14} className="animate-spin" /> : <Truck size={14} />}
        Request pickup ({waiting} waiting)
      </button>
      {answer && (
        <p className={`text-xs font-semibold max-w-xs text-right ${answer.ok ? 'text-emerald-700' : 'text-rose-600'}`}>
          {answer.message}
          {answer.reason === 'recently-requested' && (
            <button onClick={() => request(true)} disabled={busy} className="ml-2 underline cursor-pointer disabled:opacity-50">Request again anyway</button>
          )}
        </p>
      )}
      {dialog}
    </div>
  )
}
