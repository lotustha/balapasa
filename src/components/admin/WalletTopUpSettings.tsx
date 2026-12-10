'use client'

import { useEffect, useState } from 'react'
import { Loader2, Save } from 'lucide-react'
import { formatPrice } from '@/lib/utils'

// Admin → Store credit: the wallet top-up switch (off by default) and the latest top-ups.

interface Cfg { enabled: boolean; min: number; max: number }
interface Row { id: string; userId: string; amount: number; method: string; status: string; transactionId: string | null; createdAt: string }

export default function WalletTopUpSettings() {
  const [cfg, setCfg] = useState<Cfg | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  useEffect(() => {
    fetch('/api/admin/wallet-topup').then(r => r.json()).then(d => { setCfg(d.config); setRows(d.recent ?? []) }).catch(() => {})
  }, [])

  async function save() {
    if (!cfg) return
    setSaving(true); setMsg(null)
    const res = await fetch('/api/admin/wallet-topup', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cfg) })
    const d = await res.json().catch(() => ({}))
    setSaving(false)
    if (!res.ok) { setMsg(d.error ?? 'Only an admin can change this.'); return }
    setCfg(d.config); setMsg('Saved.')
  }

  async function recheck() {
    setMsg('Checking with eSewa and Khalti…')
    const res = await fetch('/api/admin/wallet-topup', { method: 'POST' })
    const d = await res.json().catch(() => ({}))
    setMsg(res.ok ? `Checked ${d.checked}: ${d.credited} credited, ${d.failed} marked failed.` : 'Could not re-check.')
    fetch('/api/admin/wallet-topup').then(r => r.json()).then(x => setRows(x.recent ?? [])).catch(() => {})
  }

  if (!cfg) return null
  const input = 'w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white outline-none focus:border-primary'
  return (
    <div className="mt-8 rounded-2xl border border-slate-200 bg-white p-5">
      <div className="flex items-start justify-between gap-4 mb-4">
        <div>
          <h2 className="font-bold text-slate-800">Wallet top-up</h2>
          <p className="text-xs text-slate-400">Customers add money to their store credit with eSewa or Khalti. Credited only after the gateway confirms the exact amount.</p>
        </div>
        <button onClick={save} disabled={saving} className="flex items-center gap-1.5 px-4 py-2 bg-primary text-white text-xs font-bold rounded-xl disabled:opacity-50 cursor-pointer shrink-0">
          {saving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />} Save
        </button>
      </div>
      <div className="grid sm:grid-cols-3 gap-3 items-end">
        <label className="flex items-center gap-2 text-sm font-semibold text-slate-700 cursor-pointer">
          <input type="checkbox" checked={cfg.enabled} onChange={e => setCfg({ ...cfg, enabled: e.target.checked })} className="w-4 h-4" /> Switched on
        </label>
        <div><p className="text-[10px] font-bold text-slate-400 uppercase mb-1">Minimum (Rs.)</p><input type="number" value={cfg.min} onChange={e => setCfg({ ...cfg, min: Number(e.target.value) })} className={input} /></div>
        <div><p className="text-[10px] font-bold text-slate-400 uppercase mb-1">Maximum (Rs.)</p><input type="number" value={cfg.max} onChange={e => setCfg({ ...cfg, max: Number(e.target.value) })} className={input} /></div>
      </div>
      {msg && <p className="text-xs text-slate-500 mt-2">{msg}</p>}
      <p className="text-[11px] text-amber-700 bg-amber-50 rounded-lg px-3 py-2 mt-3">
        A customer says they paid but nothing was added? Use <button onClick={recheck} className="underline font-bold cursor-pointer">Re-check pending top-ups</button> instead of adding credit by hand, so it can never be credited twice.
      </p>
      {rows.length > 0 && (
        <table className="w-full mt-5 text-xs">
          <thead><tr className="text-left text-slate-400"><th className="py-1">When</th><th>Amount</th><th>Method</th><th>Status</th><th>Reference</th></tr></thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.id} className="border-t border-slate-100">
                <td className="py-1.5">{new Date(r.createdAt).toLocaleString('en-GB')}</td>
                <td>{formatPrice(r.amount)}</td><td>{r.method}</td>
                <td className={r.status === 'PAID' ? 'text-emerald-600 font-bold' : 'text-slate-500'}>{r.status}</td>
                <td className="font-mono">{r.transactionId ?? '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}
