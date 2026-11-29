'use client'

import { AlertTriangle, CheckCircle2 } from 'lucide-react'
import { ago, card, ErrorNote, Loading, PageHeader, Pill, useLoad, when } from '@/components/vendor/ui'

interface Run { id: string; shopId: string | null; status: string; trigger: string; changes: number; summary: string; startedAt: string }
interface Log { runs: Run[]; shops: { id: string; name: string; status: string; lastSyncAt: string | null }[] }

export default function SyncLogPage() {
  const { data, error, reload } = useLoad<Log>('/api/vendor/sync-log')
  const shopName = (id: string | null) => data?.shops.find(s => s.id === id)?.name ?? 'Shop'

  return (
    <div className="p-4 md:p-8 max-w-4xl space-y-6">
      <PageHeader title="Sync log" sub="When your Daraz orders were last copied, and any run that failed. Quiet runs that found nothing new are not listed." />
      {error && <ErrorNote onRetry={reload}>{error}</ErrorNote>}
      {!data && !error && <Loading rows={3} />}

      {data && (
        <>
          <ul className="grid gap-3 sm:grid-cols-2">
            {data.shops.map(s => (
              <li key={s.id} className={`${card} p-4`}>
                <p className="font-bold text-slate-900 break-words">{s.name}</p>
                <p className="mt-0.5 text-sm text-slate-600">
                  {s.status === 'PAUSED' ? 'Paused. Orders are not being copied.' : `Last checked ${ago(s.lastSyncAt).toLowerCase()}`}
                </p>
              </li>
            ))}
          </ul>

          <section className={card} aria-labelledby="runs-h">
            <h2 id="runs-h" className="px-5 pt-5 font-heading font-bold text-slate-900">Recent runs</h2>
            {data.runs.length === 0 ? (
              <p className="px-5 py-8 text-sm text-slate-600">Nothing yet. A run is listed when it brings in new or changed orders, or when it fails.</p>
            ) : (
              <ul className="mt-3 divide-y divide-slate-100">
                {data.runs.map(r => {
                  const failed = r.status === 'FAILED'
                  return (
                    <li key={r.id} className="px-5 py-3.5">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <Pill tone={failed ? 'bad' : 'ok'} icon={failed ? AlertTriangle : CheckCircle2}>{failed ? 'Failed' : 'Done'}</Pill>
                        <span className="font-semibold text-slate-900">{shopName(r.shopId)}</span>
                        <span className="text-sm text-slate-600">{when(r.startedAt)}{r.trigger === 'manual' ? ', run by hand' : ''}</span>
                      </div>
                      <p className={`mt-1.5 text-sm break-words ${failed ? 'text-red-700' : 'text-slate-700'}`}>{r.summary.replace(/^[^:]+:\s*/, '')}</p>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  )
}
