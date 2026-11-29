'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ChevronRight, Store } from 'lucide-react'
import { ago, card, ConnectionPill, ErrorNote, Loading, PageHeader, useLoad, VendorStatusPill, type ConnectionView } from '@/components/vendor/ui'

interface ShopRow { id: string; name: string; status: string; connection: ConnectionView | null }
interface VendorRow {
  id: string; name: string; contactName: string; phone: string; email: string; status: string; isPlatform: boolean
  submittedAt: string | null; createdAt: string; shops: ShopRow[]; _count: { members: number }
}
interface Listing { vendors: VendorRow[]; pendingCount: number; counts: Record<string, number> }

const FILTERS: [string, string][] = [['', 'All'], ['PENDING', 'Waiting for review'], ['ACTIVE', 'Active'], ['SUSPENDED', 'Suspended'], ['REJECTED', 'Rejected']]

export default function VendorsBoard() {
  const [status, setStatus] = useState('')
  const { data, error, reload } = useLoad<Listing>(`/api/admin/vendors${status ? `?status=${status}` : ''}`)

  return (
    <div className="p-4 md:p-8 max-w-5xl space-y-6">
      <PageHeader title="Vendors"
        sub="Sellers on the platform, their shops, and whether each shop's Daraz orders are syncing." />

      {data && data.pendingCount > 0 && status !== 'PENDING' && (
        <button type="button" onClick={() => setStatus('PENDING')}
          className="w-full text-left px-4 py-3 rounded-xl bg-amber-50 text-amber-900 text-sm font-bold cursor-pointer hover:bg-amber-100 transition-colors duration-200">
          {data.pendingCount} application{data.pendingCount === 1 ? '' : 's'} waiting for your review
        </button>
      )}

      <div role="group" aria-label="Filter by status" className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4 md:mx-0 md:px-0">
        {FILTERS.map(([value, label]) => {
          const active = status === value
          const n = value ? data?.counts[value] : undefined
          return (
            <button key={value} type="button" aria-pressed={active} onClick={() => setStatus(value)}
              className={`shrink-0 min-h-11 px-4 rounded-xl text-sm font-bold cursor-pointer transition-colors duration-200 ${active ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 border border-slate-200 hover:border-slate-300'}`}>
              {label}{n ? ` (${n})` : ''}
            </button>
          )
        })}
      </div>

      {error && <ErrorNote onRetry={reload}>{error}</ErrorNote>}
      {!data && !error && <Loading />}

      {data && (data.vendors.length === 0 ? (
        <div className={`${card} px-5 py-12 text-center`}>
          <Store size={28} className="mx-auto text-slate-300" aria-hidden="true" />
          <p className="mt-3 text-sm text-slate-600">
            {status ? 'No vendors with this status.' : 'No vendors yet. Sellers apply from the Sell with us page.'}
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {data.vendors.map(v => (
            <li key={v.id}>
              <Link href={`/admin/vendors/${v.id}`}
                className={`${card} block p-4 md:p-5 cursor-pointer hover:border-primary/40 transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-primary`}>
                <div className="flex items-start gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-heading font-bold text-slate-900 truncate">{v.name}</h2>
                      <VendorStatusPill status={v.status} />
                      {v.isPlatform && <span className="text-xs font-bold text-slate-500">Your own shops</span>}
                    </div>
                    <p className="mt-1 text-sm text-slate-600 truncate">
                      {[v.contactName, v.phone].filter(Boolean).join(', ') || v.email || 'No contact details'}
                    </p>
                    {v.status === 'PENDING' && <p className="mt-1 text-sm text-slate-500">Applied {ago(v.submittedAt)}</p>}
                  </div>
                  <ChevronRight size={18} className="shrink-0 mt-1 text-slate-400" aria-hidden="true" />
                </div>
                {v.shops.length > 0 && (
                  <ul className="mt-4 pt-4 border-t border-slate-100 grid gap-2 sm:grid-cols-2">
                    {v.shops.map(s => (
                      <li key={s.id} className="flex items-center justify-between gap-2 text-sm">
                        <span className="min-w-0">
                          <span className="block font-semibold text-slate-800 truncate">{s.name}</span>
                          <span className="block text-slate-500">Last sync {ago(s.connection?.lastSyncAt).toLowerCase()}</span>
                        </span>
                        <ConnectionPill shopStatus={s.status} connection={s.connection} />
                      </li>
                    ))}
                  </ul>
                )}
              </Link>
            </li>
          ))}
        </ul>
      ))}
    </div>
  )
}
