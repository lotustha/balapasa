'use client'

import { useState, type FormEvent } from 'react'
import { api, Button, ErrorNote, inputClass, OkNote } from '@/components/vendor/ui'
import { readPercent, RULE_APPLIES, RULE_ERROR, ruleExample } from '@/lib/vendor/catalog-view'

/**
 * The owner's price rule: one percentage over the shop's Daraz prices. The example line follows
 * what is typed, with the same arithmetic the catalog job uses. Calls `onSaved` with the server's
 * copy of the shop.
 */
export default function PriceRuleForm<T extends { id: string; pricePercent: number }>({ shop, onSaved }: { shop: T; onSaved: (shop: T) => void }) {
  const [typed, setTyped] = useState(String(shop.pricePercent))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const percent = readPercent(typed)
  const changed = percent !== null && percent !== shop.pricePercent

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (percent === null) return setError(RULE_ERROR)
    setBusy(true); setError(null); setSaved(false)
    try {
      const next = await api<T>(`/api/vendor/shops/${shop.id}/price-rule`, { method: 'PATCH', body: { percent } })
      setTyped(String(next.pricePercent))
      setSaved(true)
      onSaved(next)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <label htmlFor="price-rule" className="block text-sm font-bold text-slate-800">Price rule</label>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="text-sm text-slate-700">Daraz price</span>
        <span className="flex items-center gap-2 [&>input]:w-24">
          {/* No numeric keypad: the ones on phones have no minus sign. */}
          <input id="price-rule" type="text" autoComplete="off" spellCheck={false} maxLength={6} value={typed}
            onChange={e => { setTyped(e.target.value); setSaved(false); setError(null) }}
            aria-invalid={percent === null ? true : undefined} aria-describedby="price-rule-example price-rule-hint"
            className={`${inputClass} text-center font-bold tabular-nums`} />
          <span className="text-base font-bold text-slate-700" aria-hidden="true">%</span>
        </span>
        <Button type="submit" busy={busy} disabled={!changed}>Save</Button>
      </div>
      <p id="price-rule-example" aria-live="polite" className={`mt-2.5 text-sm font-semibold ${percent === null ? 'text-red-600' : 'text-slate-900'}`}>
        {percent === null ? RULE_ERROR : ruleExample(percent)}
      </p>
      <p id="price-rule-hint" className="mt-1 text-sm text-slate-600">
        {RULE_APPLIES}. Type a minus sign to price below Daraz, for example -5.
      </p>
      {error && <div className="mt-3"><ErrorNote>{error}</ErrorNote></div>}
      {saved && <div className="mt-3"><OkNote>Saved. Prices change the next time your catalog is copied.</OkNote></div>}
    </form>
  )
}
