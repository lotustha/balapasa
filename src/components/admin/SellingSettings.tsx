'use client'

import { useMemo, useRef, useState } from 'react'
import { Plus, Trash2, Upload } from 'lucide-react'
import { api, Button, card, ErrorNote, Field, inputClass, Loading, OkNote, useLoad, when } from '@/components/vendor/ui'
import { parseBps } from '@/lib/vendor-orders/commission'
import { defaultEffectiveDay } from '@/lib/vendor-orders/report-rules'

// The selling settings, saved through the admin-only selling route (the generic settings route
// refuses them). A change of the default rate or the floor carries the day it takes effect; the
// form proposes today for a decrease and seven days ahead for an increase.

type Numbers = { commissionBps: number; floorRs: number; warnRs: number; acceptHours: number; handoverDays: number; manualCloseDays: number; courierSilentDays: number; deliveryMaxRs: number; topupMinRs: number }
interface Courier { key: string; name: string; trackUrl: string | null }
interface Change { id: string; label: string; oldText: string | null; newText: string | null; effectiveAt: string; appliedAt: string | null; actor: string | null; createdAt: string }
interface View {
  numbers: Numbers
  texts: { topupText: string; topupQr: string; courierHelp: string; couriers: Courier[]; holidays: string[] }
  pending: { field: string; value: number | string | null; effectiveAt: string }[]
  today: string
  history: Change[]
}

const NUMBER_FIELDS: { field: Exclude<keyof Numbers, 'commissionBps'>; label: string; unit: string }[] = [
  { field: 'floorRs', label: 'Credit floor', unit: 'Rs' },
  { field: 'warnRs', label: 'Low-credit warning', unit: 'Rs' },
  { field: 'acceptHours', label: 'Accept window', unit: 'working hours' },
  { field: 'handoverDays', label: 'Hand-over', unit: 'working days' },
  { field: 'manualCloseDays', label: 'Close a hand-entered parcel after', unit: 'days' },
  { field: 'courierSilentDays', label: 'Courier silent for', unit: 'days' },
  { field: 'deliveryMaxRs', label: 'Delivery charge maximum', unit: 'Rs' },
  { field: 'topupMinRs', label: 'Smallest top-up', unit: 'Rs' },
]

const pct = (bps: number) => `${Number((bps / 100).toFixed(2))}`
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kathmandu' })

export default function SellingSettings() {
  const { data, error, reload, setData } = useLoad<View>('/api/admin/vendors/selling')
  // The note of the last save: the form remounts when the history changes, so it is kept here.
  const [saved, setSaved] = useState<string | null>(null)
  if (error) return <ErrorNote onRetry={reload}>{error}</ErrorNote>
  if (!data) return <Loading rows={2} />
  return <Form key={data.history[0]?.id ?? 'none'} view={data} saved={saved} onSaved={(v, message) => { setSaved(message); setData(v) }} />
}

function Form({ view, saved, onSaved }: { view: View; saved: string | null; onSaved: (v: View, message: string) => void }) {
  const [rate, setRate] = useState(pct(view.numbers.commissionBps))
  const [nums, setNums] = useState<Record<string, string>>(Object.fromEntries(NUMBER_FIELDS.map(f => [f.field, String(view.numbers[f.field])])))
  const [topupText, setTopupText] = useState(view.texts.topupText)
  const [topupQr, setTopupQr] = useState(view.texts.topupQr)
  const [courierHelp, setCourierHelp] = useState(view.texts.courierHelp)
  const [couriers, setCouriers] = useState(view.texts.couriers.map(c => ({ ...c, trackUrl: c.trackUrl ?? '' })))
  const [holidays, setHolidays] = useState(view.texts.holidays.join('\n'))
  const [effective, setEffective] = useState<string | null>(null) // null = the proposed day
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(saved)
  const file = useRef<HTMLInputElement>(null)

  const parsedRate = parseBps(rate)
  const rateBps = 'bps' in parsedRate ? parsedRate.bps : null
  const floor = Number(nums.floorRs)
  const rateChanged = rateBps !== null && rateBps !== view.numbers.commissionBps
  const floorChanged = /^\d+$/.test(nums.floorRs) && floor !== view.numbers.floorRs
  const proposed = useMemo(() => {
    const days = [
      rateChanged ? defaultEffectiveDay({ oldValue: view.numbers.commissionBps, newValue: rateBps, kind: 'rate' }, view.today) : view.today,
      floorChanged ? defaultEffectiveDay({ oldValue: view.numbers.floorRs, newValue: floor, kind: 'floor' }, view.today) : view.today,
    ]
    return days.sort().at(-1)!
  }, [rateChanged, floorChanged, rateBps, floor, view])
  const effectiveDay = effective ?? proposed

  // Only what changed is sent, so the history names exactly what this save did.
  function patch(): Record<string, unknown> | { error: string } {
    const out: Record<string, unknown> = {}
    if (rateBps === null) return { error: 'Enter the default commission as a percent from 0 to 50, with at most one decimal.' }
    if (rateChanged) out.commissionBps = rateBps
    for (const f of NUMBER_FIELDS) if (nums[f.field].trim() !== String(view.numbers[f.field])) out[f.field] = nums[f.field].trim()
    if (topupText !== view.texts.topupText) out.topupText = topupText
    if (topupQr.trim() !== view.texts.topupQr) out.topupQr = topupQr.trim()
    if (courierHelp !== view.texts.courierHelp) out.courierHelp = courierHelp
    const list = couriers.map(c => ({ key: c.key.trim().toUpperCase(), name: c.name.trim(), trackUrl: c.trackUrl.trim() }))
    if (JSON.stringify(list) !== JSON.stringify(view.texts.couriers.map(c => ({ key: c.key, name: c.name, trackUrl: c.trackUrl ?? '' })))) out.courierList = list
    const days = holidays.split(/[\s,]+/).map(s => s.trim()).filter(Boolean)
    if (JSON.stringify([...new Set(days)].sort()) !== JSON.stringify(view.texts.holidays)) out.holidays = days
    return out
  }

  async function save() {
    setFailed(null); setDone(null)
    const p = patch()
    if ('error' in p) { setFailed(String(p.error)); return }
    if (Object.keys(p).length === 0) { setDone('Nothing changed.'); return }
    if (rateChanged || floorChanged) p.effectiveOn = effectiveDay
    setBusy(true)
    try {
      const r = await api<{ changed: number; view: View }>('/api/admin/vendors/selling', { method: 'POST', body: p })
      const later = (rateChanged || floorChanged) && effectiveDay !== view.today
      const message = later ? `Saved. The ${rateChanged ? 'rate' : 'floor'} change takes effect on ${day(`${effectiveDay}T06:00:00Z`)}; sellers have been told.` : `Saved ${r.changed} change${r.changed === 1 ? '' : 's'}.`
      setDone(message)
      onSaved(r.view, message)
    } catch (e) {
      setFailed((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function upload(f: File) {
    setUploading(true); setFailed(null)
    try {
      const form = new FormData()
      form.append('file', f)
      form.append('name', 'top-up QR')
      const res = await fetch('/api/admin/upload', { method: 'POST', body: form })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error ?? 'Upload failed')
      setTopupQr(String(d.url))
    } catch (e) {
      setFailed((e as Error).message)
    } finally {
      setUploading(false)
    }
  }

  const pending = view.pending.filter(p => p.field === 'commissionBps' || p.field === 'floorRs')

  // Takes a waiting change back: that one field is sent at its value in force, and nothing else
  // from the form, so unsaved edits elsewhere are not saved with it.
  async function withdraw(p: View['pending'][number]) {
    setFailed(null); setDone(null); setBusy(true)
    try {
      const r = await api<{ changed: number; view: View }>('/api/admin/vendors/selling', {
        method: 'POST', body: { [p.field]: p.field === 'commissionBps' ? view.numbers.commissionBps : view.numbers.floorRs, withdrawOnly: true },
      })
      const message = 'Withdrawn. Sellers have been told it will not happen.'
      setDone(message)
      onSaved(r.view, message)
    } catch (e) {
      setFailed((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className={`${card} p-5 space-y-6`} aria-labelledby="selling-h">
      <div>
        <h2 id="selling-h" className="font-heading font-bold text-slate-900">Selling settings</h2>
        <p className="mt-1 text-sm text-slate-600">What sellers pay, when their shops stop taking orders, and their deadlines. Orders already placed keep the commission they were placed with.</p>
      </div>

      {pending.length > 0 && (
        <ul className="space-y-1.5">
          {pending.map(p => (
            <li key={p.field} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-1.5 rounded-xl bg-amber-50 text-sm text-amber-900">
              <span className="py-1">{p.field === 'commissionBps' ? `The default commission becomes ${pct(Number(p.value))}%` : `The credit floor becomes Rs ${Number(p.value).toLocaleString('en-IN')}`} on {day(p.effectiveAt)}.</span>
              <Button variant="quiet" busy={busy} onClick={() => void withdraw(p)}
                aria-label={p.field === 'commissionBps' ? 'Withdraw the default commission change' : 'Withdraw the credit floor change'}>Withdraw</Button>
            </li>
          ))}
        </ul>
      )}

      <fieldset className="space-y-4">
        <legend className="text-sm font-bold text-slate-900">Money</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="s-rate" label="Default commission (%)" inputMode="decimal" value={rate} onChange={e => setRate(e.target.value)}
            error={rateBps === null ? 'A percent from 0 to 50, with at most one decimal.' : null}
            hint={`Now ${pct(view.numbers.commissionBps)}%. A seller's own rate replaces it; a category rate comes next.`} />
          {NUMBER_FIELDS.slice(0, 2).map(f => (
            <Field key={f.field} id={`s-${f.field}`} label={`${f.label} (${f.unit})`} inputMode="numeric" value={nums[f.field]}
              onChange={e => setNums(n => ({ ...n, [f.field]: e.target.value }))}
              hint={f.field === 'floorRs' ? 'At or below this, a seller\'s shops stop taking orders.' : 'Below this, owners are warned to top up.'} />
          ))}
        </div>
        {(rateChanged || floorChanged) && (
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
            <Field id="s-effective" label="Takes effect on" type="date" min={view.today} value={effectiveDay} onChange={e => setEffective(e.target.value)}
              hint={effectiveDay === view.today
                ? 'Today. Sellers are emailed now.'
                : 'Sellers are emailed now and see a notice in their panel. Orders placed before this day keep the old figure.'} />
          </div>
        )}
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="text-sm font-bold text-slate-900">Deadlines and limits</legend>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {NUMBER_FIELDS.slice(2).map(f => (
            <Field key={f.field} id={`s-${f.field}`} label={`${f.label} (${f.unit})`} inputMode="numeric" value={nums[f.field]}
              onChange={e => setNums(n => ({ ...n, [f.field]: e.target.value }))} />
          ))}
        </div>
        <div>
          <label htmlFor="s-holidays" className="block text-sm font-bold text-slate-800 mb-1.5">Public holidays</label>
          <textarea id="s-holidays" rows={3} value={holidays} onChange={e => setHolidays(e.target.value)} placeholder="2026-12-25"
            aria-describedby="s-holidays-hint" className={`${inputClass} py-3 tabular-nums`} />
          <p id="s-holidays-hint" className="mt-1.5 text-sm text-slate-500">One date per line, written YYYY-MM-DD. Deadlines do not count these days.</p>
        </div>
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="text-sm font-bold text-slate-900">Top-up payment details</legend>
        <p className="text-sm text-slate-600">Every seller pays into the account written here. Each change is recorded, and sellers see when it last changed.</p>
        <div>
          <label htmlFor="s-topup" className="block text-sm font-bold text-slate-800 mb-1.5">Payment instructions</label>
          <textarea id="s-topup" rows={4} value={topupText} onChange={e => setTopupText(e.target.value)} className={`${inputClass} py-3`} />
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[14rem]">
            <Field id="s-qr" label="QR picture" value={topupQr} onChange={e => setTopupQr(e.target.value)} placeholder="Upload a picture or paste an https:// address" />
          </div>
          <input ref={file} type="file" accept="image/*" className="sr-only" tabIndex={-1} aria-hidden="true"
            onChange={e => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = '' }} />
          <Button variant="quiet" icon={Upload} busy={uploading} onClick={() => file.current?.click()}>Upload</Button>
        </div>
        {topupQr && /^(\/uploads\/|https:\/\/)/.test(topupQr) && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={topupQr} alt="The top-up QR sellers see" className="w-32 h-32 object-contain rounded-xl border border-slate-200 bg-white" />
        )}
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="text-sm font-bold text-slate-900">Couriers</legend>
        <div>
          <label htmlFor="s-courier-help" className="block text-sm font-bold text-slate-800 mb-1.5">Help text on the seller&apos;s tracking form</label>
          <textarea id="s-courier-help" rows={2} value={courierHelp} onChange={e => setCourierHelp(e.target.value)} className={`${inputClass} py-3`} />
        </div>
        <div>
          <p className="text-sm font-bold text-slate-800">Couriers a seller may name</p>
          <p className="mt-1 text-sm text-slate-500">The tracking page holds {'{tracking}'} where the number goes. Customers get this link, never one a seller typed.</p>
          <ul className="mt-3 space-y-3">
            {couriers.map((c, i) => (
              <li key={i} className="grid gap-2 sm:grid-cols-[7rem_1fr_2fr_auto] items-end p-3 rounded-xl border border-slate-200">
                <Field id={`c-key-${i}`} label="Key" value={c.key} onChange={e => setCouriers(l => l.map((x, j) => j === i ? { ...x, key: e.target.value } : x))} placeholder="NCM" />
                <Field id={`c-name-${i}`} label="Name" value={c.name} onChange={e => setCouriers(l => l.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} />
                <Field id={`c-url-${i}`} label="Tracking page" value={c.trackUrl} onChange={e => setCouriers(l => l.map((x, j) => j === i ? { ...x, trackUrl: e.target.value } : x))} placeholder="https://example.com/track/{tracking}" />
                <Button variant="quiet" icon={Trash2} aria-label={`Remove ${c.name || 'this courier'}`} onClick={() => setCouriers(l => l.filter((_, j) => j !== i))} />
              </li>
            ))}
          </ul>
          <Button variant="quiet" icon={Plus} className="mt-3" onClick={() => setCouriers(l => [...l, { key: '', name: '', trackUrl: '' }])}>Add a courier</Button>
        </div>
      </fieldset>

      {failed && <ErrorNote>{failed}</ErrorNote>}
      {done && <OkNote>{done}</OkNote>}
      <div className="flex justify-end">
        <Button busy={busy} onClick={save}>Save selling settings</Button>
      </div>

      <div className="pt-5 border-t border-slate-100">
        <h3 className="text-sm font-bold text-slate-900">Changes</h3>
        {view.history.length === 0 ? (
          <p className="mt-2 text-sm text-slate-600">No changes yet. The defaults apply.</p>
        ) : (
          <ul className="mt-2 divide-y divide-slate-100 text-sm">
            {view.history.map(h => (
              <li key={h.id} className="py-2.5">
                <p className="text-slate-900"><span className="font-bold">{h.label}</span>: {h.oldText ?? 'not set'} to {h.newText ?? 'not set'}</p>
                <p className="text-slate-500">
                  {h.actor ?? 'An admin'}, {when(h.createdAt)}.{' '}
                  {h.appliedAt ? (h.appliedAt.slice(0, 16) === h.createdAt.slice(0, 16) ? '' : `In effect since ${day(h.appliedAt)}.`) : `Takes effect on ${day(h.effectiveAt)}.`}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
