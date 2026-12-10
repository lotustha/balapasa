'use client'

import { useEffect, useState } from 'react'
import { Loader2, Plus } from 'lucide-react'

// "Add money" on the store-credit page: only shown when the store has wallet top-up switched
// on. Starts a top-up and sends the browser to eSewa or Khalti; the credit is added on return,
// once the gateway confirms the amount.

export default function WalletTopUp() {
  const [cfg, setCfg] = useState<{ enabled: boolean; min: number; max: number } | null>(null)
  const [amount, setAmount] = useState('')
  const [busy, setBusy] = useState<'esewa' | 'khalti' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  // The result of a top-up the gateway just sent the customer back from.
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('topup')
    setNotice(t === 'success' ? 'Money added to your wallet.'
      : t === 'failed' ? 'The top-up did not go through and nothing was added. If money left your account, contact us with the time of payment.'
      : t === 'cancelled' ? 'Top-up cancelled.' : null)
  }, [])

  useEffect(() => {
    fetch('/api/account/wallet/topup', { cache: 'no-store' }).then(r => r.json()).then(setCfg).catch(() => setCfg(null))
  }, [])

  async function start(method: 'esewa' | 'khalti') {
    setError(null)
    const n = Number(amount)
    setBusy(method)
    try {
      const res = await fetch('/api/account/wallet/topup', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ amount: n, method }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setError(d.error ?? 'Could not start the top-up.'); setBusy(null); return }
      if (d.method === 'khalti') { window.location.href = d.payment_url; return }
      const form = document.createElement('form')
      form.method = 'POST'; form.action = d.action
      for (const [k, v] of Object.entries(d.fields as Record<string, string>)) {
        const i = document.createElement('input'); i.type = 'hidden'; i.name = k; i.value = v; form.appendChild(i)
      }
      document.body.appendChild(form); form.submit()
    } catch { setError('Could not start the top-up.'); setBusy(null) }
  }

  return (
    <>
      {notice && <div className="glass-card mt-4 px-4 py-3 text-sm font-semibold text-slate-700">{notice}</div>}
      {cfg?.enabled && (
        <div className="glass-card mt-4 p-5">
          <p className="text-xs font-extrabold text-slate-500 uppercase tracking-widest mb-3 flex items-center gap-1.5"><Plus size={13} /> Add money</p>
          <div className="flex flex-col sm:flex-row gap-2">
            <input type="number" inputMode="numeric" min={cfg.min} max={cfg.max} step={1} value={amount}
              onChange={e => setAmount(e.target.value)} placeholder={`Rs. ${cfg.min} – ${cfg.max}`}
              className="flex-1 px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl bg-white outline-none focus:border-primary" />
            <button onClick={() => start('esewa')} disabled={!!busy || !amount}
              className="px-4 py-2.5 text-sm font-bold rounded-xl text-white bg-[#60BB46] disabled:opacity-50 cursor-pointer">
              {busy === 'esewa' ? <Loader2 size={14} className="animate-spin inline" /> : 'eSewa'}
            </button>
            <button onClick={() => start('khalti')} disabled={!!busy || !amount}
              className="px-4 py-2.5 text-sm font-bold rounded-xl text-white bg-[#5C2D91] disabled:opacity-50 cursor-pointer">
              {busy === 'khalti' ? <Loader2 size={14} className="animate-spin inline" /> : 'Khalti'}
            </button>
          </div>
          {error && <p className="text-xs text-rose-600 mt-2">{error}</p>}
          <p className="text-[11px] text-slate-400 mt-2">Added to your store credit after the payment is confirmed. Store credit can be used at checkout.</p>
        </div>
      )}
    </>
  )
}
