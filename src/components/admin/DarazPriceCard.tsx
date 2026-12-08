'use client'

import { useEffect, useState } from 'react'
import { Loader2, RefreshCw, Save, AlertCircle, CheckCircle2 } from 'lucide-react'
import type { DarazPriceState } from '@/lib/daraz-price'
import { compare } from '../../../scripts/daraz/margin.mjs'
import { defaultWords, draftOf, previewOf, ruleOfDraft } from '@/lib/daraz-price-card.mjs'

// The edit page's Daraz price card (house shop Daraz products only): Daraz price against website price for the
// product and each active variant, Check now, and the product's rule over Daraz with a live preview. The state
// comes from /api/admin/products/[id]/daraz-price; saving a rule or Check now may reprice the product, and the
// answer is handed to the form (onApplied) so its price fields show what is stored.

type Choice = 'DEFAULT' | 'SAME' | 'AMOUNT' | 'PERCENT' | 'MANUAL'
type Direction = 'above' | 'below'
interface Draft { choice: Choice; direction: Direction; amount: string }

const CHOICES: { id: Choice; label: string }[] = [
  { id: 'DEFAULT', label: 'Shop default' },
  { id: 'SAME',    label: 'Same as Daraz' },
  { id: 'AMOUNT',  label: 'Amount' },
  { id: 'PERCENT', label: 'Percent' },
  { id: 'MANUAL',  label: 'Manual' },
]

const inputCls = 'w-full px-3 py-2.5 rounded-xl text-sm border border-slate-200 bg-white text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/10 transition-all disabled:bg-slate-50 disabled:text-slate-400'

const rs = (n: number | null | undefined) => (n == null ? 'Not checked' : `Rs ${Number(n).toLocaleString('en-IN')}`)

type Comparison = { diff: number; percent: number; status: 'same' | 'higher' | 'lower' } | null

function StatusChip({ c }: { c: Comparison }) {
  const [text, cls] = !c ? ['Not checked yet', 'bg-slate-100 text-slate-600']
    : c.status === 'same' ? ['Same', 'bg-green-100 text-green-700']
    : c.status === 'higher' ? ['Higher than Daraz', 'bg-blue-100 text-blue-700']
    : ['Lower than Daraz', 'bg-amber-100 text-amber-800']
  return <span className={`inline-block whitespace-nowrap text-[11px] font-bold px-2 py-0.5 rounded-full ${cls}`}>{text}</span>
}

function diffText(c: Comparison) {
  if (!c) return ''
  if (c.status === 'same') return 'Rs 0'
  const sign = c.diff > 0 ? '+' : '-'
  return `${sign}Rs ${Math.abs(c.diff).toLocaleString('en-IN')} (${sign}${Math.abs(c.percent)}%)`
}

function checkedText(iso: string | null) {
  if (!iso) return 'Not checked yet'
  return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export default function DarazPriceCard({ productId, role, onState, onApplied }: {
  productId: string
  role?: string
  /** Every state the card shows (the form reads `effective` from it to skip "also update Daraz?"). */
  onState?: (s: DarazPriceState) => void
  /** The server repriced the product: the form takes `state.form` into its price fields. */
  onApplied?: (s: DarazPriceState) => void
}) {
  const isAdmin = role === 'ADMIN'
  const [state, setState] = useState<DarazPriceState | null>(null)
  const [draft, setDraft] = useState<Draft>({ choice: 'DEFAULT', direction: 'above', amount: '' })
  const [busy, setBusy] = useState<'save' | 'check' | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  function show(s: DarazPriceState) {
    setState(s)
    setDraft(draftOf(s.rule) as Draft)
    onState?.(s)
  }

  useEffect(() => {
    let cancelled = false
    fetch(`/api/admin/products/${productId}/daraz-price`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (!cancelled && d && typeof d.eligible === 'boolean') show(d) })
      .catch(() => {})
    return () => { cancelled = true }
  // show only sets state and calls the parent's callback, which the first answer needs once.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId])

  if (!state || !state.eligible) return null

  const rule = ruleOfDraft(draft) as { mode: Choice; value: number } | { error: string }
  const preview = 'error' in rule ? null : previewOf(rule, state.shopDefault, state.daraz)
  const dirty = !('error' in rule) && (rule.mode !== state.rule.mode || rule.value !== state.rule.value)
  const activeVariants = state.variants.filter(v => v.isActive)

  async function send(kind: 'save' | 'check') {
    if (kind === 'save' && 'error' in rule) { setError(rule.error); return }
    setBusy(kind); setError(''); setNotice('')
    try {
      const res = await fetch(
        kind === 'save' ? `/api/admin/products/${productId}/daraz-price` : `/api/admin/products/${productId}/daraz-price/check`,
        kind === 'save'
          ? { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(rule) }
          : { method: 'POST' },
      )
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setError(data.error ?? `Failed (HTTP ${res.status})`); return }
      const { applied, ...next } = data as DarazPriceState & { applied: boolean }
      show(next)
      if (applied) onApplied?.(next)
      if (kind === 'check') {
        setNotice(next.listed === false ? 'Not listed on Daraz. The stored Daraz price was left as it was.'
          : applied ? 'Daraz price checked and the rule applied. The price fields above show the new prices.'
          : 'Daraz price checked.')
      } else {
        setNotice(applied ? 'Rule saved and applied. The price fields above show the new prices.'
          : next.effective.mode === 'MANUAL' ? "Rule saved. The daily sync leaves this product's prices alone."
          : 'Rule saved. It is applied after the next daily sync or Check now.')
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }

  const productCompare = state.comparison
  const needsNumber = draft.choice === 'AMOUNT' || draft.choice === 'PERCENT'

  return (
    <div className="bg-white rounded-2xl border border-slate-100 p-6 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-heading font-bold text-slate-800 text-sm">Daraz price</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Last checked: {checkedText(state.daraz.checkedAt)}
            {state.listed === false && <span className="ml-2 font-bold text-amber-700">Not listed on Daraz</span>}
          </p>
        </div>
        {isAdmin && (
          <button type="button" onClick={() => send('check')} disabled={busy !== null}
            className="flex items-center gap-1.5 min-h-11 px-4 rounded-xl border border-slate-200 bg-white text-sm font-bold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed">
            {busy === 'check' ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
            Check now
          </button>
        )}
      </div>

      <div className="rounded-2xl border border-slate-100 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-100">
              <th scope="col" className="text-left px-4 py-3 text-[11px] font-extrabold text-slate-500 uppercase tracking-wider">Item</th>
              <th scope="col" className="text-right px-3 py-3 text-[11px] font-extrabold text-slate-500 uppercase tracking-wider">Daraz</th>
              <th scope="col" className="text-right px-3 py-3 text-[11px] font-extrabold text-slate-500 uppercase tracking-wider">Website</th>
              <th scope="col" className="text-right px-3 py-3 text-[11px] font-extrabold text-slate-500 uppercase tracking-wider">Difference</th>
              <th scope="col" className="text-left px-3 py-3 text-[11px] font-extrabold text-slate-500 uppercase tracking-wider">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-50">
            <tr>
              <th scope="row" className="text-left px-4 py-3 font-semibold text-slate-800">This product</th>
              <td className="px-3 py-3 text-right text-slate-700 whitespace-nowrap">{rs(state.daraz.visible)}</td>
              <td className="px-3 py-3 text-right text-slate-700 whitespace-nowrap">{rs(state.site.visible)}</td>
              <td className="px-3 py-3 text-right text-slate-700 whitespace-nowrap">{diffText(productCompare)}</td>
              <td className="px-3 py-3"><StatusChip c={productCompare} /></td>
            </tr>
            {activeVariants.map(v => {
              const c = compare(v.darazPrice, v.sitePrice) as Comparison
              return (
                <tr key={v.id}>
                  <th scope="row" className="text-left px-4 py-3 font-normal text-slate-700">
                    {v.title}
                    {v.sku && <span className="block text-[10px] font-mono text-slate-400">{v.sku}</span>}
                  </th>
                  <td className="px-3 py-3 text-right text-slate-700 whitespace-nowrap">{rs(v.darazPrice)}</td>
                  <td className="px-3 py-3 text-right text-slate-700 whitespace-nowrap">{rs(v.sitePrice)}</td>
                  <td className="px-3 py-3 text-right text-slate-700 whitespace-nowrap">{diffText(c)}</td>
                  <td className="px-3 py-3"><StatusChip c={c} /></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <fieldset disabled={!isAdmin || busy !== null} className="space-y-3 pt-4 border-t border-slate-100">
        <legend className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Website price rule</legend>
        <div role="radiogroup" aria-label="Website price rule" className="flex flex-wrap gap-2">
          {CHOICES.map(ch => {
            const on = draft.choice === ch.id
            return (
              <button key={ch.id} type="button" role="radio" aria-checked={on}
                onClick={() => setDraft(d => ({ ...d, choice: ch.id }))}
                className={`min-h-11 px-3.5 rounded-xl text-sm font-semibold border transition-colors cursor-pointer disabled:cursor-not-allowed ${on ? 'bg-primary text-white border-primary' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}>
                {ch.label}
              </button>
            )
          })}
        </div>
        {draft.choice === 'DEFAULT' && (
          <p className="text-xs text-slate-500">Shop default: <span className="font-semibold text-slate-700">{defaultWords(state.shopDefault)}</span>. Change it in Settings, Daraz.</p>
        )}
        {needsNumber && (
          <div className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="daraz-rule-amount">{draft.choice === 'PERCENT' ? 'Percent' : 'Rupees'}</label>
            <div className="relative w-32">
              {draft.choice === 'AMOUNT' && <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400 pointer-events-none">Rs</span>}
              <input id="daraz-rule-amount" type="number" inputMode="decimal" min={0} step={draft.choice === 'PERCENT' ? 0.1 : 1}
                value={draft.amount} onChange={e => setDraft(d => ({ ...d, amount: e.target.value }))}
                className={`${inputCls} ${draft.choice === 'AMOUNT' ? 'pl-9' : 'pr-8'}`} />
              {draft.choice === 'PERCENT' && <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400 pointer-events-none">%</span>}
            </div>
            <label className="sr-only" htmlFor="daraz-rule-direction">Above or below Daraz</label>
            <select id="daraz-rule-direction" value={draft.direction}
              onChange={e => setDraft(d => ({ ...d, direction: e.target.value as Direction }))}
              className={`${inputCls} w-auto cursor-pointer`}>
              <option value="above">Above Daraz</option>
              <option value="below">Below Daraz</option>
            </select>
          </div>
        )}

        <div aria-live="polite" className="space-y-1">
          {'error' in rule ? (
            <p className="text-xs text-red-600">{rule.error}</p>
          ) : preview && (
            <>
              {preview.line && <p className="text-sm font-semibold text-slate-800">{preview.line}</p>}
              <p className="text-xs text-slate-500">{preview.note}</p>
            </>
          )}
        </div>

        {isAdmin ? (
          <div className="flex justify-end">
            <button type="button" onClick={() => send('save')} disabled={busy !== null || !dirty}
              className="flex items-center gap-1.5 min-h-11 px-5 rounded-xl bg-primary text-white text-sm font-bold hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed">
              {busy === 'save' ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
              Save rule
            </button>
          </div>
        ) : (
          <p className="text-xs text-slate-500">Only an admin can change the rule or check Daraz.</p>
        )}
      </fieldset>

      {error && (
        <div role="alert" className="flex items-start gap-2 px-3 py-2 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700">
          <AlertCircle size={13} className="shrink-0 mt-0.5" /> {error}
        </div>
      )}
      {notice && !error && (
        <div role="status" className="flex items-start gap-2 px-3 py-2 bg-green-50 border border-green-200 rounded-xl text-xs text-green-800">
          <CheckCircle2 size={13} className="shrink-0 mt-0.5" /> {notice}
        </div>
      )}
    </div>
  )
}
