'use client'

import { useState } from 'react'
import { api, ErrorNote, OkNote, Pill, Switch, useLoad } from '@/components/vendor/ui'
import {
  changeMessage, groupFeatures, historyLine, rowState, type FeatureChangeRow, type FeatureRow,
} from '@/lib/vendor/features-view'

interface FeaturesView { features: FeatureRow[]; history: FeatureChangeRow[] }

/**
 * One shop's feature switches on the admin's vendor page: what Bala Pasa has turned on for it,
 * who did, and the last changes. The server decides what may be switched; this card only asks.
 */
export default function ShopFeatures({ shopId, shopName }: { shopId: string; shopName: string }) {
  const path = `/api/admin/shops/${encodeURIComponent(shopId)}/features`
  const { data, error, reload, setData } = useLoad<FeaturesView>(path)
  const [busy, setBusy] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [showHistory, setShowHistory] = useState(false)

  async function change(row: FeatureRow, enabled: boolean) {
    if (!data || busy) return
    const before = data.features
    setBusy(row.key); setDone(null); setFailed(null)
    try {
      await api(path, { method: 'PATCH', body: { key: row.key, enabled } })
    } catch (e) {
      setFailed((e as Error).message)
      setBusy(null)
      reload()
      return
    }
    try {
      const next = await api<FeaturesView>(path)
      setData(next)
      setDone(changeMessage(shopName, row.key, enabled, before, next.features))
    } catch {
      setDone(`${row.label} is ${enabled ? 'on' : 'off'} for ${shopName}.`)
      reload()
    }
    setBusy(null)
  }

  return (
    <section aria-label={`Features of ${shopName}`} className="mt-4 pt-4 border-t border-slate-100">
      <h3 className="text-sm font-bold text-slate-900">Features</h3>
      <p className="mt-1 text-sm text-slate-600">What Bala Pasa has switched on for this shop.</p>

      {done && <div className="mt-3"><OkNote>{done}</OkNote></div>}
      {failed && <div className="mt-3"><ErrorNote>{failed}</ErrorNote></div>}

      {!data && error && <div className="mt-3"><ErrorNote onRetry={reload}>{error}</ErrorNote></div>}
      {!data && !error && <p aria-busy="true" className="mt-3 text-sm text-slate-500">Loading features.</p>}

      {data && (
        <>
          <div className="mt-3 grid gap-x-10 gap-y-4 lg:grid-cols-2">
            {groupFeatures(data.features).map(({ group, rows }) => (
              <div key={group} className="min-w-0">
                <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500">{group}</h4>
                <ul className="mt-1 divide-y divide-slate-100">
                  {rows.map(row => {
                    const state = rowState(row, data.features)
                    const notes = state.coming || state.needs || state.paused || state.setLine
                    return (
                      <li key={row.key} className="py-1.5">
                        <Switch label={row.label} hint={row.description} checked={row.enabled}
                          disabled={state.disabled || (busy !== null && busy !== row.key)} busy={busy === row.key}
                          onChange={next => { void change(row, next) }} />
                        {notes && (
                          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 pb-1 text-sm text-slate-500">
                            {state.coming && <Pill tone="muted">Coming</Pill>}
                            {state.paused && <Pill tone="warn">{state.paused}</Pill>}
                            {state.needs && <span>{state.needs}</span>}
                            {state.setLine && <span>{state.setLine}</span>}
                          </p>
                        )}
                      </li>
                    )
                  })}
                </ul>
              </div>
            ))}
          </div>

          <div className="mt-3">
            <button type="button" onClick={() => setShowHistory(o => !o)} aria-expanded={showHistory}
              className="inline-flex min-h-11 items-center rounded-lg text-sm font-bold text-slate-700 hover:text-slate-900 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
              {showHistory ? 'Hide history' : 'History'}
            </button>
            {showHistory && (data.history.length === 0
              ? <p className="text-sm text-slate-500">No changes yet.</p>
              : (
                <ul className="space-y-1 text-sm text-slate-600">
                  {data.history.map((h, i) => <li key={`${h.createdAt}-${h.key}-${i}`} className="break-words">{historyLine(h, data.features)}</li>)}
                </ul>
              ))}
          </div>
        </>
      )}
    </section>
  )
}
