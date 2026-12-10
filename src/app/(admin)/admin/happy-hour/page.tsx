'use client'

import { useEffect, useState } from 'react'
import { Clock, Loader2, Save, CheckCircle2, Info } from 'lucide-react'

// Happy hour: a daily window, in Nepal time, when Bala Pasa's own products are a percentage
// off. While it is on, each eligible product gets an ordinary sale price that ends with the
// window, so the store, the app and checkout all show and charge it with nothing else to know.

interface HappyHour { enabled: boolean; start: string; end: string; percent: number; days: number[]; categoryIds: string[] }
interface Cat { id: string; name: string }

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const inputCls = 'w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl bg-white text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/10'
const labelCls = 'block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5'

export default function HappyHourPage() {
  const [cfg, setCfg] = useState<HappyHour | null>(null)
  const [cats, setCats] = useState<Cat[]>([])
  const [liveUntil, setLiveUntil] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  useEffect(() => {
    fetch('/api/admin/happy-hour').then(r => r.json()).then(d => { setCfg(d.config); setLiveUntil(d.liveUntil) }).catch(() => {})
    fetch('/api/admin/categories').then(r => r.json()).then(d => setCats(Array.isArray(d) ? d : (d.categories ?? []))).catch(() => {})
  }, [])

  async function save() {
    if (!cfg) return
    setSaving(true); setNote(null)
    const res = await fetch('/api/admin/happy-hour', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cfg) })
    const d = await res.json().catch(() => ({}))
    setSaving(false)
    if (!res.ok) { setNote(d.error ?? 'Could not save.'); return }
    setCfg(d.config); setLiveUntil(d.liveUntil)
    setNote(d.applied > 0 ? `Saved. Happy hour is on now for ${d.applied} product${d.applied === 1 ? '' : 's'}.` : 'Saved.')
  }

  if (!cfg) return <div className="flex items-center justify-center h-64"><Loader2 size={24} className="animate-spin text-primary" /></div>

  const set = (p: Partial<HappyHour>) => setCfg({ ...cfg, ...p })
  const toggleDay = (d: number) => set({ days: cfg.days.includes(d) ? cfg.days.filter(x => x !== d) : [...cfg.days, d].sort() })
  const toggleCat = (id: string) => set({ categoryIds: cfg.categoryIds.includes(id) ? cfg.categoryIds.filter(x => x !== id) : [...cfg.categoryIds, id] })

  return (
    <div className="p-8 max-w-3xl">
      <div className="flex items-start justify-between mb-8">
        <div>
          <div className="flex items-center gap-2.5 mb-1">
            <div className="w-9 h-9 rounded-2xl bg-orange-100 flex items-center justify-center"><Clock size={17} className="text-orange-600" /></div>
            <h1 className="font-heading font-extrabold text-2xl text-slate-900">Happy hour</h1>
          </div>
          <p className="text-slate-500 text-sm">A daily time window when Bala Pasa&apos;s own products are cheaper</p>
        </div>
        <button onClick={save} disabled={saving}
          className="flex items-center gap-2 px-5 py-2.5 bg-primary hover:bg-primary-dark disabled:opacity-50 text-white font-bold text-sm rounded-xl cursor-pointer shrink-0">
          {saving ? <><Loader2 size={14} className="animate-spin" /> Saving…</> : <><Save size={14} /> Save</>}
        </button>
      </div>

      {note && <div className="flex items-center gap-2 px-4 py-3 mb-6 bg-green-50 border border-green-100 text-green-700 text-sm rounded-xl"><CheckCircle2 size={15} /> {note}</div>}
      {liveUntil && <div className="px-4 py-3 mb-6 bg-orange-50 border border-orange-100 text-orange-700 text-sm rounded-xl font-semibold">On now, until {new Date(liveUntil).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kathmandu' })} (Nepal time).</div>}

      <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-6">
        <label className="flex items-center justify-between gap-4 cursor-pointer">
          <div>
            <p className="font-bold text-slate-800 text-sm">Happy hour switched on</p>
            <p className="text-xs text-slate-400">Off by default. Nothing changes price until this is on.</p>
          </div>
          <input type="checkbox" checked={cfg.enabled} onChange={e => set({ enabled: e.target.checked })} className="w-5 h-5 accent-[var(--color-primary)]" />
        </label>

        <div className="grid sm:grid-cols-3 gap-4">
          <div><label className={labelCls}>Starts (Nepal time)</label><input type="time" value={cfg.start} onChange={e => set({ start: e.target.value })} className={inputCls} /></div>
          <div><label className={labelCls}>Ends</label><input type="time" value={cfg.end} onChange={e => set({ end: e.target.value })} className={inputCls} /></div>
          <div><label className={labelCls}>Discount % (1–50)</label><input type="number" min={1} max={50} value={cfg.percent} onChange={e => set({ percent: Number(e.target.value) })} className={inputCls} /></div>
        </div>

        <div>
          <label className={labelCls}>Days</label>
          <div className="flex flex-wrap gap-2">
            {DAYS.map((d, i) => (
              <button key={d} onClick={() => toggleDay(i)}
                className={`px-3.5 py-2 text-xs font-bold rounded-xl cursor-pointer ${cfg.days.includes(i) ? 'bg-primary text-white' : 'bg-slate-100 text-slate-500'}`}>{d}</button>
            ))}
          </div>
        </div>

        <div>
          <label className={labelCls}>Categories (none chosen = all)</label>
          <div className="flex flex-wrap gap-2 max-h-48 overflow-auto">
            {cats.map(c => (
              <button key={c.id} onClick={() => toggleCat(c.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-full cursor-pointer ${cfg.categoryIds.includes(c.id) ? 'bg-orange-500 text-white' : 'bg-slate-100 text-slate-600'}`}>{c.name}</button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex items-start gap-3 px-5 py-4 mt-6 bg-blue-50 border border-blue-100 rounded-2xl text-xs text-blue-700 leading-relaxed">
        <Info size={15} className="shrink-0 mt-0.5" />
        <p>
          When the window opens, each of Bala Pasa&apos;s active products in the chosen categories gets a sale price that ends when the window closes.
          Products with variants, products that already have a sale running or booked, and sellers&apos; products are left alone.
          An end time earlier than the start runs past midnight. To open it on time in a quiet store, run
          <code className="mx-1 px-1 bg-white rounded">/api/cron/happy-hour</code> every 5 minutes with the cron secret.
        </p>
      </div>
    </div>
  )
}
