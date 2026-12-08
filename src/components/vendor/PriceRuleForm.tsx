'use client'

import { useState, type FormEvent } from 'react'
import { api, Button, ErrorNote, OkNote } from '@/components/vendor/ui'
import RuleControl, { type RuleDraft } from '@/components/vendor/RuleControl'
import { draftOf, ruleOfDraft } from '@/lib/daraz-price-card.mjs'
import { EXAMPLE_PRICES, ruleWords, workedExample } from '../../../scripts/daraz/shop-rule.mjs'
import { RULE_APPLIES, RULE_WAITS, figuresAgeNote, ruleSavedNote } from '@/lib/vendor/catalog-view'

export interface ShopRule { mode: string; value: number }

const CHOICES = [
  { id: 'SAME', label: 'Same as Daraz' },
  { id: 'PERCENT', label: 'Percent' },
  { id: 'AMOUNT', label: 'Rupees' },
] as const

const chip = (on: boolean) =>
  `min-h-11 px-4 rounded-xl text-sm font-bold cursor-pointer transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed ${on ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 border border-slate-200 hover:border-slate-300'}`

/** The rule's draft. A shop with no difference yet opens on "Below Daraz": that is the side sellers price on here. */
function draftFor(rule: ShopRule): RuleDraft {
  const draft = draftOf(rule) as RuleDraft
  return rule.value ? draft : { ...draft, choice: 'SAME', direction: 'below' }
}

/**
 * The owner's price rule for a shop: the same as Daraz, or a percent or a number of rupees below or above it.
 * The example lines follow what is chosen, with the arithmetic the catalog job uses. Saving applies the rule
 * at once to the products whose Daraz price is already stored. Calls `onSaved` with the server's copy of the shop.
 * A save that fails, or whose answer never arrives, calls `onFailed`: the parent reads the shop again, so the
 * "Now:" line is the rule that is really stored and not the one that was being saved.
 */
export default function PriceRuleForm<T extends { id: string; rule: ShopRule; catalogSync?: boolean; catalogSyncedAt?: string | Date | null }>({ shop, onSaved, onFailed }: {
  shop: T; onSaved: (shop: T) => void; onFailed?: () => void
}) {
  const [draft, setDraft] = useState<RuleDraft>(() => draftFor(shop.rule))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)

  const read = ruleOfDraft(draft) as ShopRule | { error: string }
  // A percent or an amount of 0 is "Same as Daraz", here as on the server.
  const rule: ShopRule | null = 'error' in read ? null : read.value === 0 ? { mode: 'SAME', value: 0 } : read
  const changed = rule !== null && (rule.mode !== shop.rule.mode || rule.value !== shop.rule.value)
  const needsNumber = draft.choice === 'PERCENT' || draft.choice === 'AMOUNT'
  const age = figuresAgeNote(shop.catalogSyncedAt)
  const edit = (patch: Partial<RuleDraft>) => { setDraft(d => ({ ...d, ...patch })); setSaved(null); setError(null) }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!rule) return setError('error' in read ? read.error : 'Choose a price rule')
    setBusy(true); setError(null); setSaved(null)
    try {
      const next = await api<T & { repriced?: { total: number; changes: number } }>(`/api/vendor/shops/${shop.id}/price-rule`, { method: 'PATCH', body: rule })
      setDraft(draftFor(next.rule))
      setSaved(`${ruleSavedNote(next.repriced)}${age && next.repriced?.total ? ` ${age}.` : ''}`)
      onSaved(next)
    } catch (err) {
      setError((err as Error).message)
      onFailed?.()
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <h3 id={`price-rule-${shop.id}`} className="text-sm font-bold text-slate-800">Your prices here, against Daraz</h3>
      <p className="mt-1 text-sm text-slate-600">Now: <span className="font-semibold text-slate-900">{ruleWords(shop.rule)}</span>.</p>

      <div role="radiogroup" aria-labelledby={`price-rule-${shop.id}`} className="mt-3 flex flex-wrap gap-2">
        {CHOICES.map(c => (
          <button key={c.id} type="button" role="radio" aria-checked={draft.choice === c.id} disabled={busy}
            onClick={() => edit({ choice: c.id })} className={chip(draft.choice === c.id)}>{c.label}</button>
        ))}
      </div>
      {needsNumber && <div className="mt-3"><RuleControl id={`price-rule-${shop.id}`} draft={draft} onChange={edit} disabled={busy} /></div>}

      <div aria-live="polite" className="mt-3">
        {rule ? (
          <ul className="text-sm font-semibold text-slate-900 tabular-nums space-y-0.5">
            {EXAMPLE_PRICES.map(price => <li key={price}>{workedExample(rule, price)}</li>)}
          </ul>
        ) : (
          <p className="text-sm font-semibold text-red-600">{'error' in read ? read.error : ''}</p>
        )}
      </div>
      <p className="mt-2 text-sm text-slate-600">{shop.catalogSync === false ? RULE_WAITS : RULE_APPLIES}</p>
      {age && <p className="mt-2 text-sm font-semibold text-amber-800">{age}. Saving works your prices out from those until the next copy.</p>}

      {error && <div className="mt-3"><ErrorNote>{error}</ErrorNote></div>}
      {saved && <div className="mt-3"><OkNote>{saved}</OkNote></div>}
      <div className="mt-3 flex justify-end">
        <Button type="submit" busy={busy} disabled={!changed}>Save price rule</Button>
      </div>
    </form>
  )
}
