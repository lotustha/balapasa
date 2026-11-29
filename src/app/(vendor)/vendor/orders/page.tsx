'use client'

import { use, useEffect, useState } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, ExternalLink, Search } from 'lucide-react'
import { formatPrice } from '@/lib/utils'
import { card, ErrorNote, inputClass, Loading, OrderStatus, PageHeader, useLoad, when } from '@/components/vendor/ui'

interface Item { id: string; name: string; sku: string; variation: string; image: string | null; paidPrice: number; status: string; trackingCode: string; cancelReason: string; productUrl: string | null }
interface Order {
  id: string; shopId: string | null; externalId: string; status: string; total: number; shippingFee: number; paymentMethod: string
  customerName: string; phone: string; city: string; address: string; placedAt: string; items: Item[]
}
interface Page { orders: Order[]; total: number; page: number; totalPages: number; shops: { id: string; name: string }[] }

const STATES: [string, string][] = [['open', 'Open'], ['', 'All'], ['closed', 'Closed']]
const chip = (active: boolean) =>
  `shrink-0 min-h-11 px-4 rounded-xl text-sm font-bold cursor-pointer transition-colors duration-200 ${active ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 border border-slate-200 hover:border-slate-300'}`

export default function OrdersPage({ searchParams }: { searchParams: Promise<{ shopId?: string }> }) {
  const initial = use(searchParams)
  const [shopId, setShopId] = useState(initial.shopId ?? '')
  const [state, setState] = useState('open')
  const [typed, setTyped] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [open, setOpen] = useState<string | null>(null)

  // Search as the person types, after a short pause.
  useEffect(() => {
    const t = setTimeout(() => { setQuery(typed.trim()); setPage(1) }, 350)
    return () => clearTimeout(t)
  }, [typed])

  const params = new URLSearchParams()
  if (shopId) params.set('shopId', shopId)
  if (state) params.set('state', state)
  if (query) params.set('q', query)
  params.set('page', String(page))
  const { data, error, reload } = useLoad<Page>(`/api/vendor/orders?${params}`)
  const pick = (fn: () => void) => { fn(); setPage(1); setOpen(null) }
  const shopName = (id: string | null) => data?.shops.find(s => s.id === id)?.name ?? ''
  const manyShops = (data?.shops.length ?? 0) > 1

  return (
    <div className="p-4 md:p-8 max-w-5xl space-y-5">
      <PageHeader title="Daraz orders" sub="Orders placed in your Daraz shops, copied every 15 minutes. You process them in Daraz Seller Center for now." />

      <div className="space-y-3">
        <div className="relative">
          <Search size={17} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input type="search" value={typed} onChange={e => setTyped(e.target.value)} aria-label="Search orders"
            placeholder="Order number, customer, phone or item" className={`${inputClass} pl-10`} />
        </div>
        <div className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4 md:mx-0 md:px-0">
          <div role="group" aria-label="Order state" className="flex gap-2">
            {STATES.map(([value, label]) => <button key={value} type="button" aria-pressed={state === value} onClick={() => pick(() => setState(value))} className={chip(state === value)}>{label}</button>)}
          </div>
          {manyShops && (
            <div role="group" aria-label="Shop" className="flex gap-2 pl-2 ml-1 border-l border-slate-200">
              <button type="button" aria-pressed={shopId === ''} onClick={() => pick(() => setShopId(''))} className={chip(shopId === '')}>All shops</button>
              {data!.shops.map(s => <button key={s.id} type="button" aria-pressed={shopId === s.id} onClick={() => pick(() => setShopId(s.id))} className={chip(shopId === s.id)}>{s.name}</button>)}
            </div>
          )}
        </div>
      </div>

      {error && <ErrorNote onRetry={reload}>{error}</ErrorNote>}
      {!data && !error && <Loading rows={5} />}

      {data && (
        <section className={card} aria-label="Orders">
          {data.orders.length === 0 ? (
            <p className="px-5 py-12 text-center text-sm text-slate-600">
              {data.shops.length === 0 ? 'You do not have access to a shop\'s orders yet.'
                : query ? `No orders match "${query}".`
                  : state === 'open' ? 'No open orders. New Daraz orders appear here within 15 minutes.' : 'No orders here yet.'}
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {data.orders.map(o => {
                const expanded = open === o.id
                return (
                  <li key={o.id}>
                    <button type="button" onClick={() => setOpen(expanded ? null : o.id)} aria-expanded={expanded}
                      className="w-full flex items-start gap-3 px-4 sm:px-5 py-4 text-left cursor-pointer hover:bg-slate-50 transition-colors duration-200">
                      <span className="flex-1 min-w-0">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="font-bold text-slate-900 tabular-nums">#{o.externalId}</span>
                          <OrderStatus status={o.status} />
                        </span>
                        <span className="mt-1 block text-sm text-slate-800 line-clamp-2 break-words">
                          {o.items[0]?.name ?? 'Items not loaded yet'}{o.items.length > 1 && <span className="text-slate-500"> and {o.items.length - 1} more</span>}
                        </span>
                        <span className="mt-0.5 block text-sm text-slate-600 truncate">
                          {[manyShops && shopName(o.shopId), o.customerName || 'No name', o.city, when(o.placedAt)].filter(Boolean).join(', ')}
                        </span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block font-bold text-slate-900 tabular-nums whitespace-nowrap">{formatPrice(o.total)}</span>
                        <ChevronDown size={18} className={`ml-auto mt-1 text-slate-400 transition-transform duration-200 motion-reduce:transition-none ${expanded ? 'rotate-180' : ''}`} aria-hidden="true" />
                      </span>
                    </button>
                    {expanded && (
                      <div className="px-4 sm:px-5 pb-5 grid gap-4 md:grid-cols-[1fr_17rem]">
                        <ul className="space-y-2">
                          {o.items.map(i => (
                            <li key={i.id} className="flex items-start gap-3 p-3 rounded-xl bg-slate-50">
                              {/* eslint-disable-next-line @next/next/no-img-element -- Daraz-hosted thumbnail, not worth optimising */}
                              {i.image && <img src={i.image} alt="" width={56} height={56} className="w-14 h-14 rounded-lg object-cover bg-white shrink-0" loading="lazy" />}
                              <div className="min-w-0 flex-1 text-sm">
                                <p className="font-semibold text-slate-900 break-words">{i.name}</p>
                                {i.variation && <p className="text-slate-700">{i.variation}</p>}
                                <p className="text-slate-600">{[i.sku && `SKU ${i.sku}`, formatPrice(i.paidPrice)].filter(Boolean).join(', ')}</p>
                                {i.trackingCode && <p className="text-slate-600">Tracking <span className="font-semibold text-slate-900 break-all">{i.trackingCode}</span></p>}
                                {i.cancelReason && <p className="text-red-700">{i.cancelReason}</p>}
                                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                                  <OrderStatus status={i.status || 'unknown'} />
                                  {i.productUrl && (
                                    <a href={i.productUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 min-h-11 text-sm font-bold text-primary underline underline-offset-2">
                                      Open on Daraz<ExternalLink size={13} aria-hidden="true" />
                                    </a>
                                  )}
                                </div>
                              </div>
                            </li>
                          ))}
                        </ul>
                        <dl className="text-sm space-y-2.5">
                          <div><dt className="text-slate-500">Customer</dt><dd className="font-semibold text-slate-900 break-words">{o.customerName || 'Not given'}</dd></div>
                          <div><dt className="text-slate-500">Phone</dt><dd className="font-semibold text-slate-900">{o.phone ? <a href={`tel:${o.phone}`} className="underline underline-offset-2">{o.phone}</a> : 'Not given'}</dd></div>
                          <div><dt className="text-slate-500">Address</dt><dd className="text-slate-900 break-words">{o.address || 'Not given'}</dd></div>
                          <div><dt className="text-slate-500">Payment</dt><dd className="text-slate-900">{o.paymentMethod || 'Not given'}</dd></div>
                          <div><dt className="text-slate-500">Total</dt><dd className="text-slate-900"><span className="font-semibold">{formatPrice(o.total)}</span> plus {formatPrice(o.shippingFee)} shipping</dd></div>
                        </dl>
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
          {data.totalPages > 1 && (
            <nav aria-label="Pages" className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3 border-t border-slate-100">
              <button type="button" disabled={page <= 1} onClick={() => { setPage(page - 1); setOpen(null) }}
                className="inline-flex items-center gap-1 min-h-11 px-3 rounded-xl text-sm font-bold text-slate-700 cursor-pointer hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed">
                <ChevronLeft size={16} aria-hidden="true" />Newer
              </button>
              <p className="text-sm text-slate-600 tabular-nums">Page {data.page} of {data.totalPages}, {data.total} orders</p>
              <button type="button" disabled={page >= data.totalPages} onClick={() => { setPage(page + 1); setOpen(null) }}
                className="inline-flex items-center gap-1 min-h-11 px-3 rounded-xl text-sm font-bold text-slate-700 cursor-pointer hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed">
                Older<ChevronRight size={16} aria-hidden="true" />
              </button>
            </nav>
          )}
        </section>
      )}
    </div>
  )
}
