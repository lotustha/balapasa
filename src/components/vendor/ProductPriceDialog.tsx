'use client'

import { useState } from 'react'
import { api, Button, Dialog, ErrorNote, inputClass, Loading, useLoad, when } from '@/components/vendor/ui'
import RuleControl, { type RuleDraft } from '@/components/vendor/RuleControl'
import type { SellerPriceState } from '@/lib/vendor/product-price'
import { draftOfState, priceChoices, readDraft, savedNote } from '@/lib/vendor/product-price-view.mjs'
import { NEW_OPTION_NOTE } from '@/lib/vendor/manual-price.mjs'
import { figuresAgeNote } from '@/lib/vendor/catalog-view'

// One product's price against Daraz, for the owner of its shop: follow the shop's rule, a rule of its own, or
// "I set this price myself". The state comes from /api/vendor/products/[id]/price; a save may reprice the
// product at once, and `onSaved` gets the sentence that says what happened.

type Draft = RuleDraft & { price: string; options: Record<string, string> }
type Read = { error: string } | { body: Record<string, unknown>; line: string | null; note: string }

const rs = (n: number | null) => (n == null ? 'Not copied yet' : `Rs ${Number(n).toLocaleString('en-IN')}`)

export default function ProductPriceDialog({ productId, onClose, onSaved }: {
  productId: string; onClose: () => void; onSaved: (message: string) => void
}) {
  const { data: state, error: loadError, reload } = useLoad<SellerPriceState>(`/api/vendor/products/${productId}/price`)
  return (
    <Dialog title="Price on Bala Pasa" open onClose={onClose}>
      {loadError && <ErrorNote onRetry={reload}>{loadError === 'Not found' ? 'Only an owner of this account can change a price.' : loadError}</ErrorNote>}
      {!state && !loadError && <Loading rows={2} />}
      {state && <PriceForm key={state.id} state={state} onClose={onClose} onSaved={onSaved} />}
    </Dialog>
  )
}

function PriceForm({ state, onClose, onSaved }: { state: SellerPriceState; onClose: () => void; onSaved: (message: string) => void }) {
  const [draft, setDraft] = useState<Draft>(() => draftOfState(state) as Draft)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const edit = (patch: Partial<Draft>) => { setDraft(d => ({ ...d, ...patch })); setError(null) }

  const read = readDraft(draft, state) as Read
  const needsNumber = draft.choice === 'PERCENT' || draft.choice === 'AMOUNT'
  const manual = draft.choice === 'MANUAL'
  const age = figuresAgeNote(state.daraz.checkedAt)

  async function save() {
    if ('error' in read) return setError(read.error)
    setBusy(true); setError(null)
    try {
      const next = await api<SellerPriceState & { applied: boolean }>(`/api/vendor/products/${state.id}/price`, { method: 'PUT', body: read.body })
      onSaved(savedNote(next.name, next, next.applied) as string)
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <p className="font-semibold text-slate-900 break-words">{state.name}</p>
      {state.newOptions > 0 && (
        <p className="rounded-xl bg-amber-50 px-3.5 py-2.5 text-sm font-semibold text-amber-900">
          {NEW_OPTION_NOTE}. It was given {state.options.length ? 'the highest of your option prices' : 'the price you set for this product'}. Saving here marks it as checked.
        </p>
      )}

      <dl className="grid grid-cols-2 gap-3 rounded-xl bg-slate-50 px-4 py-3 text-sm">
        <div>
          <dt className="text-slate-600">On Daraz</dt>
          <dd className="mt-0.5 font-bold text-slate-900 tabular-nums">{rs(state.daraz.visible)}</dd>
          {state.daraz.checkedAt && <dd className="text-xs text-slate-500">copied {when(state.daraz.checkedAt)}</dd>}
          {age && <dd className="text-xs font-semibold text-amber-800">{age}</dd>}
        </div>
        <div>
          <dt className="text-slate-600">Here now</dt>
          <dd className="mt-0.5 font-bold text-slate-900 tabular-nums">{rs(state.site.visible)}</dd>
        </div>
      </dl>

      <fieldset disabled={busy}>
        <legend className="text-sm font-bold text-slate-800">How this product is priced here</legend>
        <div className="mt-1.5">
          {priceChoices(state.shopRule).map((c: { id: string; label: string }) => (
            <label key={c.id} className="flex items-center gap-3 min-h-11 py-1 cursor-pointer">
              <input type="radio" name="product-price-rule" value={c.id} checked={draft.choice === c.id} onChange={() => edit({ choice: c.id })}
                className="w-5 h-5 shrink-0 accent-primary cursor-pointer" />
              <span className="text-sm font-semibold text-slate-800">{c.label}</span>
            </label>
          ))}
        </div>

        {needsNumber && <div className="mt-2"><RuleControl id="product-price" draft={draft} onChange={edit} disabled={busy} /></div>}

        {manual && state.options.length === 0 && (
          <div className="mt-2">
            <label htmlFor="product-price-own" className="block text-sm font-bold text-slate-800 mb-1.5">Your price here</label>
            <div className="relative w-40">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-500 pointer-events-none" aria-hidden="true">Rs</span>
              <input id="product-price-own" type="text" inputMode="numeric" autoComplete="off" maxLength={8} value={draft.price}
                onChange={e => edit({ price: e.target.value })} className={`${inputClass} pl-11 font-bold tabular-nums`} />
            </div>
          </div>
        )}
        {manual && state.options.length > 0 && (
          <div className="mt-2">
            <p className="text-sm font-bold text-slate-800">Your price for each option</p>
            <ul className="mt-1.5 divide-y divide-slate-100 rounded-xl border border-slate-100">
              {state.options.map(o => (
                <li key={o.id} className="flex items-center justify-between gap-3 px-3 py-2">
                  <label htmlFor={`product-price-${o.id}`} className="min-w-0 text-sm text-slate-800">
                    <span className="block font-semibold break-words">{o.title}{o.isNew && <span className="ml-2 rounded-md bg-amber-100 px-1.5 py-0.5 text-xs font-bold text-amber-900">New from Daraz</span>}</span>
                    <span className="block text-xs text-slate-500 tabular-nums">On Daraz {rs(o.darazPrice)}</span>
                  </label>
                  <div className="relative w-32 shrink-0">
                    <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-500 pointer-events-none" aria-hidden="true">Rs</span>
                    <input id={`product-price-${o.id}`} type="text" inputMode="numeric" autoComplete="off" maxLength={8} value={draft.options[o.id] ?? ''}
                      onChange={e => edit({ options: { ...draft.options, [o.id]: e.target.value } })} className={`${inputClass} pl-11 font-bold tabular-nums`} />
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </fieldset>

      <div aria-live="polite" className="space-y-1">
        {'error' in read ? (
          <p className="text-sm font-semibold text-red-600">{read.error}</p>
        ) : (
          <>
            {read.line && <p className="text-sm font-bold text-slate-900 tabular-nums">{read.line}</p>}
            <p className="text-sm text-slate-600">{read.note}</p>
          </>
        )}
      </div>

      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="quiet" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button busy={busy} disabled={'error' in read} onClick={save}>Save price</Button>
      </div>
    </div>
  )
}
