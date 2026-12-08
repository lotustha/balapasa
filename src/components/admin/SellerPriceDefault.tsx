'use client'

import { useState } from 'react'
import Link from 'next/link'
import { api, Button, card, ErrorNote, Loading, OkNote, useLoad } from '@/components/vendor/ui'
import RuleControl, { type RuleDraft } from '@/components/vendor/RuleControl'
import { draftOf, ruleOfDraft } from '@/lib/daraz-price-card.mjs'
import { EXAMPLE_PRICES, ruleWords, workedExample } from '../../../scripts/daraz/shop-rule.mjs'

// The rule a seller's new shop starts on, against its Daraz prices, and every seller shop's own rule.
// Saved through /api/admin/vendors/price-default (admins only). The setting is read when a shop is created
// and at no other time: saving it changes no existing shop and no price.

interface View {
  percent: number
  words: string
  shops: { id: string; name: string; vendorId: string; vendorName: string; catalogSync: boolean; rule: string; example: string; ownRules: number }[]
}

/** The percent as the shared control's draft; with nothing set it opens on "Below Daraz". */
function draftFor(percent: number): RuleDraft {
  const draft = draftOf({ mode: 'PERCENT', value: percent }) as RuleDraft
  return percent ? draft : { ...draft, amount: '0', direction: 'below' }
}

export default function SellerPriceDefault() {
  const { data, error, reload, setData } = useLoad<View>('/api/admin/vendors/price-default')
  if (error) return <ErrorNote onRetry={reload}>{error}</ErrorNote>
  if (!data) return <Loading rows={1} />
  return <Form key={data.percent} view={data} onSaved={setData} />
}

function Form({ view, onSaved }: { view: View; onSaved: (v: View) => void }) {
  const [draft, setDraft] = useState<RuleDraft>(() => draftFor(view.percent))
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  const read = ruleOfDraft(draft) as { mode: string; value: number } | { error: string }
  const percent = 'error' in read ? null : read.value
  const rule = percent === null ? null : { mode: percent ? 'PERCENT' : 'SAME', value: percent }
  const changed = percent !== null && percent !== view.percent

  async function save() {
    if (percent === null) return
    setBusy(true); setFailed(null); setDone(null)
    try {
      const next = await api<View>('/api/admin/vendors/price-default', { method: 'POST', body: { percent } })
      setDone(`Saved. A seller's new shop now starts at: ${next.words}. No existing shop or price was changed.`)
      onSaved(next)
    } catch (e) {
      setFailed((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className={`${card} p-5 space-y-4`} aria-labelledby="seller-price-h">
      <div>
        <h2 id="seller-price-h" className="font-heading font-bold text-lg text-slate-900">Sellers&apos; prices against Daraz</h2>
        <p className="mt-1 text-sm text-slate-600 max-w-prose">
          A seller&apos;s new shop starts with its prices this far from its own Daraz prices. The seller sees the rule in their panel and can change it,
          for the shop or for one product. Shops that already exist keep the rule they have: saving here changes no price.
        </p>
        <p className="mt-2 text-sm text-slate-700">Now, for a new shop: <span className="font-bold text-slate-900">{view.words}</span>.</p>
      </div>

      <div>
        <p className="text-sm font-bold text-slate-800 mb-1.5">A new shop starts at</p>
        <RuleControl id="seller-default" draft={draft} disabled={busy}
          onChange={patch => { setDraft(d => ({ ...d, ...patch })); setDone(null); setFailed(null) }} />
        <p className="mt-1.5 text-sm text-slate-500">Type 0 for the same price as Daraz. From 50% below to 100% above.</p>
      </div>

      <div aria-live="polite">
        {rule ? (
          <ul className="text-sm font-semibold text-slate-900 tabular-nums space-y-0.5">
            {EXAMPLE_PRICES.map(price => <li key={price}>{workedExample(rule, price, 'price here')} <span className="font-normal text-slate-600">({ruleWords(rule)})</span></li>)}
          </ul>
        ) : (
          <p className="text-sm font-semibold text-red-600">{'error' in read ? read.error : ''}</p>
        )}
      </div>

      {failed && <ErrorNote>{failed}</ErrorNote>}
      {done && <OkNote>{done}</OkNote>}
      <div className="flex justify-end">
        <Button busy={busy} disabled={!changed} onClick={save}>Save starting rule</Button>
      </div>

      <div className="pt-4 border-t border-slate-100">
        <h3 className="text-sm font-bold text-slate-900">Each seller shop&apos;s rule</h3>
        {view.shops.length === 0 ? (
          <p className="mt-1 text-sm text-slate-600">No seller has a shop yet.</p>
        ) : (
          <ul className="mt-2 divide-y divide-slate-100">
            {view.shops.map(s => (
              <li key={s.id} className="py-2.5 sm:grid sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:gap-4">
                <p className="min-w-0 text-sm">
                  <Link href={`/admin/vendors/${s.vendorId}`} className="font-semibold text-slate-900 underline-offset-2 hover:underline break-words">{s.name}</Link>
                  <span className="block text-slate-500 break-words">{s.vendorName}{s.catalogSync ? '' : ', Daraz catalog not copied'}</span>
                </p>
                <p className="mt-1 sm:mt-0 min-w-0 text-sm text-slate-700">
                  <span className="font-bold text-slate-900">{s.rule}</span>
                  <span className="block tabular-nums text-slate-600">{s.example}</span>
                  {s.ownRules > 0 && <span className="block text-slate-600">{s.ownRules} product{s.ownRules === 1 ? ' has' : 's have'} a price rule of {s.ownRules === 1 ? 'its' : 'their'} own</span>}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
