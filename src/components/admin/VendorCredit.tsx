'use client'

import { useState } from 'react'
import { api, Button, card, ErrorNote, Field, inputClass, Loading, OkNote, useLoad, when } from '@/components/vendor/ui'
import { rupees } from '@/components/admin/TopUpQueue'
import { parseBps } from '@/lib/vendor-orders/commission'
import { defaultEffectiveDay } from '@/lib/vendor-orders/report-rules'

// One seller's prepaid credit on the admin's vendor page: the figures, the ledger, an adjustment
// with a note, and the seller's own commission rate. Money sent back to a seller is a withdrawal
// (Top-ups and withdrawals), never a negative adjustment here.

interface Entry { id: string; kind: string; amountPaisa: number; heldDeltaPaisa: number; balanceAfterPaisa: number; heldAfterPaisa: number; refType: string; orderCode: string | null; note: string | null; actor: string | null; createdAt: string }
interface Credit {
  account: { balancePaisa: number; heldPaisa: number; availablePaisa: number } | null
  floorPaisa: number; warnPaisa: number; entries: Entry[]; total: number; page: number; totalPages: number
}
export interface RateInfo { commissionBps: number | null; defaultBps: number; pendingRate: { bps: number | null; effectiveAt: string } | null; today: string }

const KIND: Record<string, string> = {
  TOPUP: 'Top-up', COMMISSION_HOLD: 'Held for an order', COMMISSION_CHARGE: 'Commission charged', HOLD_RELEASE: 'Hold released',
  REFUND: 'Commission given back', ADJUSTMENT: 'Adjustment', SPONSORED_CHARGE: 'Advertising', SPONSORED_REFUND: 'Advertising refund',
  WITHDRAWAL: 'Paid back', LATE_CHARGE: 'Late delivery charge',
}
const pct = (bps: number) => `${Number((bps / 100).toFixed(2))}`
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'Asia/Kathmandu' })
const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`)

export default function VendorCredit({ vendorId, rate, onRate }: { vendorId: string; rate: RateInfo; onRate: (body: Record<string, unknown>, message: string) => Promise<boolean> }) {
  const [page, setPage] = useState(1)
  const { data, error, reload, setData } = useLoad<Credit>(`/api/admin/vendors/${vendorId}/credit?page=${page}`)
  const [rupeesText, setRupeesText] = useState('')
  const [note, setNote] = useState('')
  const [key, setKey] = useState(newKey)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  async function adjust() {
    setBusy(true); setFailed(null); setDone(null)
    try {
      setData(await api<Credit>(`/api/admin/vendors/${vendorId}/credit`, { method: 'POST', body: { rupees: rupeesText.trim(), note, key } }))
      setPage(1)
      setDone(`Adjusted by Rs ${rupeesText.trim()}.`)
      setRupeesText(''); setNote(''); setKey(newKey())
    } catch (e) {
      setFailed((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const a = data?.account
  const level = a ? (a.availablePaisa <= data!.floorPaisa ? 'stopped' : a.availablePaisa < data!.warnPaisa ? 'low' : 'ok') : 'stopped'

  return (
    <section className={`${card} p-5 space-y-5`} aria-labelledby="credit-h">
      <div>
        <h2 id="credit-h" className="font-heading font-bold text-slate-900">Credit</h2>
        <p className="mt-1 text-sm text-slate-600">Prepaid by the seller to pay the commission on website orders. At or below the floor, {data ? rupees(data.floorPaisa) : 'the floor'}, its selling shops stop taking orders.</p>
      </div>
      {error && <ErrorNote onRetry={reload}>{error}</ErrorNote>}
      {!data && !error && <Loading rows={1} />}
      {data && (
        <>
          <dl className="grid gap-3 grid-cols-3">
            <div><dt className="text-sm text-slate-500">Balance</dt><dd className="text-lg font-extrabold text-slate-900 tabular-nums">{rupees(a?.balancePaisa ?? 0)}</dd></div>
            <div><dt className="text-sm text-slate-500">Held</dt><dd className="text-lg font-extrabold text-slate-900 tabular-nums">{rupees(a?.heldPaisa ?? 0)}</dd></div>
            <div>
              <dt className="text-sm text-slate-500">Available</dt>
              <dd className={`text-lg font-extrabold tabular-nums ${level === 'stopped' ? 'text-red-700' : level === 'low' ? 'text-amber-700' : 'text-slate-900'}`}>{rupees(a?.availablePaisa ?? 0)}</dd>
              <dd className="text-sm text-slate-500">{!a ? 'No account yet' : level === 'stopped' ? 'At the floor' : level === 'low' ? 'Low' : 'Above the warning level'}</dd>
            </div>
          </dl>

          <form className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3" onSubmit={e => { e.preventDefault(); void adjust() }}>
            <p className="text-sm font-bold text-slate-900">Adjust</p>
            <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
              <Field id="adj-rs" label="Rupees" inputMode="decimal" value={rupeesText} onChange={e => setRupeesText(e.target.value)} placeholder="-100" hint="Minus to take credit away." />
              <div>
                <label htmlFor="adj-note" className="block text-sm font-bold text-slate-800 mb-1.5">Why</label>
                <textarea id="adj-note" rows={2} value={note} onChange={e => setNote(e.target.value)} className={`${inputClass} py-3`} />
              </div>
            </div>
            <p className="text-sm text-slate-500">Paying a seller&apos;s money back is a withdrawal, not an adjustment.</p>
            {failed && <ErrorNote>{failed}</ErrorNote>}
            {done && <OkNote>{done}</OkNote>}
            <div className="flex justify-end"><Button type="submit" busy={busy} disabled={!rupeesText.trim() || !note.trim()}>Save adjustment</Button></div>
          </form>

          <RateForm rate={rate} onRate={onRate} />

          <div>
            <p className="text-sm font-bold text-slate-900">Ledger</p>
            {data.entries.length === 0 ? <p className="mt-1 text-sm text-slate-600">No entries yet.</p> : (
              <ul className="mt-2 divide-y divide-slate-100 text-sm">
                {data.entries.map(e => (
                  <li key={e.id} className="py-2 flex flex-wrap justify-between gap-x-4 gap-y-0.5">
                    <span className="min-w-0">
                      <span className="font-semibold text-slate-900">{KIND[e.kind] ?? e.kind}</span>
                      {e.orderCode && <span className="text-slate-600">, order {e.orderCode}</span>}
                      <span className="block text-slate-500">{when(e.createdAt)}{e.actor ? `, ${e.actor}` : ''}{e.note ? `. ${e.note}` : ''}</span>
                    </span>
                    <span className="text-right tabular-nums">
                      <span className="block font-semibold text-slate-900">{e.amountPaisa !== 0 ? rupees(e.amountPaisa) : `${e.heldDeltaPaisa > 0 ? '+' : ''}${rupees(e.heldDeltaPaisa)} held`}</span>
                      <span className="block text-slate-500">Balance {rupees(e.balanceAfterPaisa)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {data.totalPages > 1 && (
              <div className="mt-3 flex items-center justify-between gap-3">
                <Button variant="quiet" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Newer</Button>
                <span className="text-sm text-slate-600">Page {data.page} of {data.totalPages}</span>
                <Button variant="quiet" disabled={page >= data.totalPages} onClick={() => setPage(p => p + 1)}>Older</Button>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  )
}

/** The seller's own rate. Empty means the standard rates (category, then default) apply. */
function RateForm({ rate, onRate }: { rate: RateInfo; onRate: (body: Record<string, unknown>, message: string) => Promise<boolean> }) {
  const [text, setText] = useState(rate.commissionBps === null ? '' : pct(rate.commissionBps))
  const [effective, setEffective] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const parsed = text.trim() === '' ? { bps: null } : parseBps(text)
  const newBps = 'bps' in parsed ? parsed.bps : undefined
  const changed = newBps !== undefined && newBps !== rate.commissionBps
  const proposed = defaultEffectiveDay({ oldValue: rate.commissionBps ?? rate.defaultBps, newValue: newBps ?? rate.defaultBps, kind: 'rate' }, rate.today)
  const effectiveDay = effective ?? proposed

  async function save() {
    setBusy(true)
    const later = effectiveDay !== rate.today
    const what = newBps === null ? 'The standard rates apply' : `The seller's rate is ${pct(newBps!)}%`
    await onRate({ commissionBps: newBps === null ? null : pct(newBps!), effectiveOn: effectiveDay }, later ? `${what} from ${day(`${effectiveDay}T06:00:00Z`)}. The seller has been emailed.` : `${what} now. The seller has been emailed.`)
    setEffective(null)
    setBusy(false)
  }

  return (
    <form className="space-y-3" onSubmit={e => { e.preventDefault(); void save() }}>
      <p className="text-sm font-bold text-slate-900">Commission rate</p>
      <p className="text-sm text-slate-600">
        {rate.commissionBps === null ? `Standard: category rates, else the default ${pct(rate.defaultBps)}%.` : `Its own rate, ${pct(rate.commissionBps)}%, on every line.`}
        {rate.pendingRate && ` Becomes ${rate.pendingRate.bps === null ? 'the standard rates' : `${pct(rate.pendingRate.bps)}%`} on ${day(rate.pendingRate.effectiveAt)}.`}
      </p>
      {rate.pendingRate && (
        // The rate in force sent again, and the server refuses anything but a withdrawal.
        <Button variant="quiet" busy={busy} aria-label="Withdraw the rate change"
          onClick={async () => {
            setBusy(true)
            await onRate({ commissionBps: rate.commissionBps === null ? null : pct(rate.commissionBps), withdrawOnly: true }, 'The rate change is withdrawn. The seller has been emailed.')
            setBusy(false)
          }}>Withdraw</Button>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="own-rate" label="Its own rate (%)" inputMode="decimal" value={text} onChange={e => setText(e.target.value)} placeholder="Standard rates"
          error={newBps === undefined ? 'A percent from 0 to 50, with at most one decimal.' : null} hint="Leave it empty for the standard rates." />
        {changed && <Field id="own-rate-day" label="Takes effect on" type="date" min={rate.today} value={effectiveDay} onChange={e => setEffective(e.target.value)} />}
      </div>
      <div className="flex justify-end"><Button type="submit" variant="quiet" busy={busy} disabled={!changed}>Save rate</Button></div>
    </form>
  )
}
