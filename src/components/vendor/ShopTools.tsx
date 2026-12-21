import Link from 'next/link'
import { Check, ChevronRight, Lock } from 'lucide-react'
import { card, Pill } from '@/components/vendor/ui'
import { LOCKED_SENTENCE, toolRows, type FeatureKey } from '@/lib/vendor/features'

/**
 * The seller's list of the tools Bala Pasa can switch on for a shop: each one on, or locked with
 * the one sentence that says who to ask. Read only. It renders nothing while no tool is built
 * (toolRows leaves those out) or before the shop's features are known, so the page is unchanged.
 * A row that is on links to its page for this shop; a locked row links nowhere.
 */
export default function ShopTools({ shopId, features }: { shopId: string; features: Partial<Record<FeatureKey, boolean>> | null | undefined }) {
  const rows = features ? toolRows(features) : []
  if (rows.length === 0) return null
  return (
    <section className={`${card} p-5`} aria-labelledby="tools-h">
      <h2 id="tools-h" className="font-heading font-bold text-slate-900">Tools for this shop</h2>
      <ul className="mt-2 divide-y divide-slate-100">
        {rows.map(row => (
          <li key={row.key} className="py-3 last:pb-0 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
            <div className="min-w-0 flex-1 basis-60">
              <p className="font-semibold text-slate-900">{row.label}</p>
              <p className="mt-0.5 text-sm text-slate-600">{row.forSeller}</p>
              {row.state === 'locked' && <p className="mt-1 text-sm text-slate-600">{LOCKED_SENTENCE}</p>}
              {row.state === 'on' && row.href && (
                <Link href={`${row.href}?shopId=${encodeURIComponent(shopId)}`}
                  className="mt-1 inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
                  Open products<ChevronRight size={14} aria-hidden="true" />
                </Link>
              )}
            </div>
            {row.state === 'on'
              ? <Pill tone="ok" icon={Check}>On</Pill>
              : <Pill tone="muted" icon={Lock}>Locked</Pill>}
          </li>
        ))}
      </ul>
    </section>
  )
}
