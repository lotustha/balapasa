'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, Search } from 'lucide-react'
import { api, Button, card, ErrorNote, inputClass, Loading, OkNote, PageHeader, useLoad, when } from '@/components/vendor/ui'
import { parseBps } from '@/lib/vendor-orders/commission'
import { defaultEffectiveDay } from '@/lib/vendor-orders/report-rules'

// A commission rate per category. A seller's own rate replaces it; with neither, the default
// applies. A raise is proposed seven days ahead so sellers are told before it bites.

interface Category { id: string; name: string; bps: number | null; pending: { bps: number | null; effectiveAt: string } | null }
interface Change { id: string; label: string; oldText: string | null; newText: string | null; effectiveAt: string; appliedAt: string | null; actor: string | null; createdAt: string }
interface View { defaultBps: number; today: string; categories: Category[]; history: Change[] }

const pct = (bps: number) => `${Number((bps / 100).toFixed(2))}`
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'Asia/Kathmandu' })

export default function RatesBoard() {
  const { data, error, reload, setData } = useLoad<View>('/api/admin/vendors/category-rates')
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const shown = data?.categories.filter(c => c.name.toLowerCase().includes(q.trim().toLowerCase())) ?? []
  const [withdrawing, setWithdrawing] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)

  // Takes a waiting change back: the rate in force is sent again, and the server refuses anything
  // but a withdrawal.
  async function withdraw(c: Category) {
    setWithdrawing(c.id); setDone(null); setFailed(null)
    try {
      const r = await api<{ view: View }>('/api/admin/vendors/category-rates', {
        method: 'POST', body: { categoryId: c.id, rate: c.bps === null ? null : pct(c.bps), withdrawOnly: true },
      })
      setData(r.view)
      setDone(`${c.name}: the change is withdrawn. Sellers in it have been told.`)
    } catch (e) {
      setFailed((e as Error).message)
    } finally {
      setWithdrawing(null)
    }
  }

  return (
    <div className="p-4 md:p-8 max-w-4xl space-y-6">
      <Link href="/admin/vendors" className="inline-flex items-center gap-1.5 min-h-11 text-sm font-bold text-slate-600 hover:text-slate-900 cursor-pointer">
        <ArrowLeft size={16} aria-hidden="true" />Vendors
      </Link>
      <PageHeader title="Category rates"
        sub={data ? `Categories without their own rate use the default, ${pct(data.defaultBps)}%. A seller's own rate replaces both. Orders already placed keep their commission.` : undefined} />
      {error && <ErrorNote onRetry={reload}>{error}</ErrorNote>}
      {!data && !error && <Loading />}
      {done && <OkNote>{done}</OkNote>}
      {failed && <ErrorNote>{failed}</ErrorNote>}
      {data && (
        <>
          <div className="relative">
            <Search size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <label htmlFor="rate-q" className="sr-only">Find a category</label>
            <input id="rate-q" value={q} onChange={e => setQ(e.target.value)} placeholder="Find a category" className={`${inputClass} pl-10`} />
          </div>
          <ul className={`${card} divide-y divide-slate-100`}>
            {shown.map(c => (
              <li key={c.id} className="px-4 py-3">
                {editing === c.id ? (
                  <RateForm category={c} view={data} onCancel={() => setEditing(null)}
                    onSaved={(v, message) => { setData(v); setEditing(null); setDone(message) }} />
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 break-words">{c.name}</p>
                      <p className="text-sm text-slate-600">
                        {c.bps === null ? `Default, ${pct(data.defaultBps)}%` : `${pct(c.bps)}%`}
                        {c.pending && <span className="text-amber-800">{`. Becomes ${c.pending.bps === null ? 'the default' : `${pct(c.pending.bps)}%`} on ${day(c.pending.effectiveAt)}`}</span>}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {c.pending && (
                        <Button variant="quiet" busy={withdrawing === c.id} aria-label={`Withdraw the change for ${c.name}`}
                          onClick={() => void withdraw(c)}>Withdraw</Button>
                      )}
                      <Button variant="quiet" onClick={() => { setEditing(c.id); setDone(null) }}>Change</Button>
                    </div>
                  </div>
                )}
              </li>
            ))}
            {shown.length === 0 && <li className="px-4 py-8 text-center text-sm text-slate-600">No category matches.</li>}
          </ul>

          <section className={`${card} p-5`} aria-labelledby="rate-history-h">
            <h2 id="rate-history-h" className="font-heading font-bold text-slate-900">Changes</h2>
            {data.history.length === 0 ? <p className="mt-2 text-sm text-slate-600">No category has had its own rate yet.</p> : (
              <ul className="mt-2 divide-y divide-slate-100 text-sm">
                {data.history.map(h => (
                  <li key={h.id} className="py-2.5">
                    <p className="text-slate-900"><span className="font-bold">{h.label}</span>: {h.oldText} to {h.newText}</p>
                    <p className="text-slate-500">{h.actor ?? 'An admin'}, {when(h.createdAt)}. {h.appliedAt ? '' : `Takes effect on ${day(h.effectiveAt)}.`}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  )
}

function RateForm({ category, view, onCancel, onSaved }: { category: Category; view: View; onCancel: () => void; onSaved: (v: View, message: string) => void }) {
  const [rate, setRate] = useState(category.bps === null ? '' : pct(category.bps))
  const [effective, setEffective] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const parsed = rate.trim() === '' ? { bps: null } : parseBps(rate)
  const newBps = 'bps' in parsed ? parsed.bps : undefined
  const oldEffective = category.bps ?? view.defaultBps
  const proposed = defaultEffectiveDay({ oldValue: oldEffective, newValue: newBps ?? view.defaultBps, kind: 'rate' }, view.today)
  const effectiveDay = effective ?? proposed
  const id = `rate-${category.id}`

  async function save() {
    setBusy(true); setFailed(null)
    try {
      const r = await api<{ view: View }>('/api/admin/vendors/category-rates', { method: 'POST', body: { categoryId: category.id, rate: rate.trim() === '' ? null : rate.trim(), effectiveOn: effectiveDay } })
      onSaved(r.view, effectiveDay === view.today ? `${category.name}: saved. Sellers in it have been told.` : `${category.name}: the change takes effect on ${day(`${effectiveDay}T06:00:00Z`)}. Sellers in it have been told.`)
    } catch (e) {
      setFailed((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="space-y-3" onSubmit={e => { e.preventDefault(); void save() }}>
      <p className="font-bold text-slate-900">{category.name}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={id} className="block text-sm font-bold text-slate-800 mb-1.5">Rate (%)</label>
          <input id={id} inputMode="decimal" value={rate} onChange={e => setRate(e.target.value)} placeholder={`Default, ${pct(view.defaultBps)}`}
            aria-describedby={`${id}-hint`} className={inputClass} />
          <p id={`${id}-hint`} className={`mt-1.5 text-sm ${newBps === undefined ? 'text-red-600' : 'text-slate-500'}`}>
            {newBps === undefined ? 'A percent from 0 to 50, with at most one decimal.' : 'Leave it empty to use the default.'}
          </p>
        </div>
        <div>
          <label htmlFor={`${id}-day`} className="block text-sm font-bold text-slate-800 mb-1.5">Takes effect on</label>
          <input id={`${id}-day`} type="date" min={view.today} value={effectiveDay} onChange={e => setEffective(e.target.value)} className={`${inputClass} tabular-nums`} />
        </div>
      </div>
      {failed && <ErrorNote>{failed}</ErrorNote>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="quiet" onClick={onCancel}>Cancel</Button>
        <Button type="submit" busy={busy} disabled={newBps === undefined}>Save rate</Button>
      </div>
    </form>
  )
}
