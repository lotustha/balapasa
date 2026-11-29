'use client'

import { use, useEffect, useState } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, ExternalLink, Search } from 'lucide-react'
import { formatPrice } from '@/lib/utils'
import { ago, card, ErrorNote, inputClass, Loading, OrderStatus, PageHeader, useLoad, when } from '@/components/vendor/ui'
import PrintBar, { type Ticks } from '@/components/vendor/PrintBar'
import PrintedMarks from '@/components/vendor/PrintedMarks'
import { listView } from '@/lib/vendor/print-choices'

interface Item { id: string; name: string; sku: string; variation: string; image: string | null; paidPrice: number; status: string; trackingCode: string; cancelReason: string; productUrl: string | null }
interface Order {
  id: string; shopId: string | null; externalId: string; status: string; total: number; shippingFee: number; paymentMethod: string
  customerName: string; phone: string; city: string; address: string; placedAt: string; items: Item[]
  labelPrintedAt: string | null; invoicePrintedAt: string | null; pickListPrintedAt: string | null
  print: { label: PrintState; invoice: PrintState; pickList: PrintState }
}
type PrintState = 'due' | 'printed' | 'waiting' | 'none'
interface Shop { id: string; name: string; status: string; lastSyncAt: string | null }
interface Page { orders: Order[]; total: number; page: number; totalPages: number; shops: Shop[] }

const STATES: [string, string][] = [['open', 'Open'], ['', 'All'], ['closed', 'Closed']]
// The "Not printed" to-do lists, one paper at a time; the values are the server's print kinds.
const UNPRINTED: [string, string, string][] = [
  ['label', 'Labels', 'No orders are waiting for a label. Orders appear here once Daraz gives them a tracking number.'],
  ['invoice', 'Invoices', 'No orders are waiting for an invoice.'],
  ['pick-list', 'Pick list', 'No orders are waiting for a pick list.'],
]
const chipOff = 'shrink-0 min-h-11 px-4 rounded-xl text-sm font-bold bg-white text-slate-400 border border-slate-200 cursor-not-allowed'
const RELOAD_EVERY_MS = 60_000
const INTRO = 'Orders placed in your Daraz shops, copied every 15 minutes. Print labels, invoices and pick lists here; pack and mark them ready in Daraz Seller Center.'
/** "TrendWave copied 9 min ago" */
function copied(shop: Shop): string {
  const age = ago(shop.lastSyncAt)
  return age === 'Never' ? `${shop.name} never copied` : `${shop.name} copied ${age === 'Just now' ? 'just now' : age}`
}
const chip = (active: boolean) =>
  `shrink-0 min-h-11 px-4 rounded-xl text-sm font-bold cursor-pointer transition-colors duration-200 ${active ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 border border-slate-200 hover:border-slate-300'}`

export default function OrdersPage({ searchParams }: { searchParams: Promise<{ shopId?: string }> }) {
  const initial = use(searchParams)
  const [shopId, setShopId] = useState(initial.shopId ?? '')
  const [state, setState] = useState('open')
  const [unprinted, setUnprinted] = useState('')
  // Ticks hold only which orders, never their marks: those always come fresh from the server.
  const [ticked, setTicked] = useState<Ticks>(() => new Map())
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
  if (unprinted) params.set('unprinted', unprinted)
  else if (state) params.set('state', state)     // the server ignores `state` on a "Not printed" list
  if (query) params.set('q', query)
  params.set('page', String(page))
  const { data, error, reload } = useLoad<Page>(`/api/vendor/orders?${params}`)
  const pick = (fn: () => void) => { fn(); setPage(1); setOpen(null) }
  const shopName = (id: string | null) => data?.shops.find(s => s.id === id)?.name ?? ''
  const manyShops = (data?.shops.length ?? 0) > 1

  // Another packer's marks show up without leaving the page: on coming back, and once a minute.
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === 'visible') reload() }
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    const every = setInterval(refresh, RELOAD_EVERY_MS)
    return () => { window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh); clearInterval(every) }
  }, [reload])

  // A print takes orders off a "Not printed" list, and so do another packer's prints: the page
  // number can end up past the end. It is pulled back to the last page the list still has, so
  // the orders that remain are shown and never mistaken for "nothing waiting".
  // (Set while rendering, the way React asks for state that follows other state: no effect, and
  // it settles at once, because the page it is set to is one the list has.)
  const view = data ? listView(page, data) : null
  if (view && view.page !== page) setPage(view.page)

  const visible = data?.orders ?? []
  const tickedHere = visible.filter(o => ticked.has(o.id)).length
  const allHere = visible.length > 0 && tickedHere === visible.length
  const tick = (o: Order, on: boolean) => setTicked(prev => {
    const next = new Map(prev)
    if (on) next.set(o.id, { externalId: o.externalId }); else next.delete(o.id)
    return next
  })
  const tickPage = (on: boolean) => setTicked(prev => {
    const next = new Map(prev)
    for (const o of visible) { if (on) next.set(o.id, { externalId: o.externalId }); else next.delete(o.id) }
    return next
  })
  const sub = data && data.shops.length > 0 ? `${INTRO} ${data.shops.map(copied).join(', ')}.` : INTRO

  return (
    <div className="p-4 md:p-8 max-w-5xl space-y-5">
      <PageHeader title="Daraz orders" sub={sub} />

      <div className="space-y-3">
        <div className="relative">
          <Search size={17} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input type="search" value={typed} onChange={e => setTyped(e.target.value)} aria-label="Search orders"
            placeholder="Order number, customer, phone or item" className={`${inputClass} pl-10`} />
        </div>
        <div className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4 md:mx-0 md:px-0">
          <div role="group" aria-label="Order state" className="flex gap-2">
            {STATES.map(([value, label]) => unprinted
              ? <button key={value} type="button" aria-pressed={false} aria-disabled="true" className={chipOff}>{label}</button>
              : <button key={value} type="button" aria-pressed={state === value} onClick={() => pick(() => setState(value))} className={chip(state === value)}>{label}</button>)}
          </div>
          <div role="group" aria-label="Not printed" className="flex items-center gap-2 pl-2 ml-1 border-l border-slate-200">
            <span className="shrink-0 pl-1 text-sm font-bold text-slate-700 whitespace-nowrap" aria-hidden="true">Not printed</span>
            {UNPRINTED.map(([value, label]) => (
              <button key={value} type="button" aria-pressed={unprinted === value} onClick={() => pick(() => setUnprinted(unprinted === value ? '' : value))} className={chip(unprinted === value)}>{label}</button>
            ))}
          </div>
          {manyShops && (
            <div role="group" aria-label="Shop" className="flex gap-2 pl-2 ml-1 border-l border-slate-200">
              <button type="button" aria-pressed={shopId === ''} onClick={() => pick(() => setShopId(''))} className={chip(shopId === '')}>All shops</button>
              {data!.shops.map(s => <button key={s.id} type="button" aria-pressed={shopId === s.id} onClick={() => pick(() => setShopId(s.id))} className={chip(shopId === s.id)}>{s.name}</button>)}
            </div>
          )}
        </div>
        {unprinted && <p className="text-sm text-slate-600">Open, All and Closed do not apply while a Not printed list is on. Press {UNPRINTED.find(u => u[0] === unprinted)?.[1]} again to leave it.</p>}
      </div>

      {error && <ErrorNote onRetry={reload}>{error}</ErrorNote>}
      {!data && !error && <Loading rows={5} />}

      {data && (
        <section className={card} aria-label="Orders">
          {data.orders.length === 0 && !view?.empty ? (
            // No rows of a list that has orders: the page is being pulled back. Never the empty sentence.
            <div className="p-4 sm:p-5"><Loading rows={3} /></div>
          ) : data.orders.length === 0 ? (
            <p className="px-5 py-12 text-center text-sm text-slate-600">
              {data.shops.length === 0 ? 'You do not have access to a shop\'s orders yet.'
                : query ? `No orders match "${query}".`
                  : unprinted ? UNPRINTED.find(u => u[0] === unprinted)?.[2]
                  : state === 'open' ? 'No open orders. New Daraz orders appear here within 15 minutes.' : 'No orders here yet.'}
            </p>
          ) : (
            <>
            <label className="flex items-center gap-3 min-h-11 px-4 sm:px-5 border-b border-slate-100 text-sm font-bold text-slate-700 cursor-pointer">
              <input type="checkbox" checked={allHere} onChange={e => tickPage(e.target.checked)}
                ref={el => { if (el) el.indeterminate = tickedHere > 0 && !allHere }} className="w-5 h-5 shrink-0 accent-primary cursor-pointer" />
              Tick all {visible.length} on this page
            </label>
            <ul className="divide-y divide-slate-100">
              {data.orders.map(o => {
                const expanded = open === o.id
                return (
                  <li key={o.id}>
                    <div className="flex items-start">
                    {/* Beside the row's button, not inside it: a button cannot hold a checkbox. */}
                    <label className="shrink-0 flex justify-center w-11 sm:w-12 min-h-11 pt-4 pl-2 sm:pl-3 cursor-pointer">
                      <input type="checkbox" checked={ticked.has(o.id)} onChange={e => tick(o, e.target.checked)} className="w-5 h-5 accent-primary cursor-pointer" />
                      <span className="sr-only">Tick order {o.externalId}</span>
                    </label>
                    <button type="button" onClick={() => setOpen(expanded ? null : o.id)} aria-expanded={expanded}
                      className="flex-1 min-w-0 flex items-start gap-3 pl-2 pr-4 sm:pr-5 py-4 text-left cursor-pointer hover:bg-slate-50 transition-colors duration-200">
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
                        <PrintedMarks label={o.labelPrintedAt} invoice={o.invoicePrintedAt} pickList={o.pickListPrintedAt} print={o.print} />
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block font-bold text-slate-900 tabular-nums whitespace-nowrap">{formatPrice(o.total)}</span>
                        <ChevronDown size={18} className={`ml-auto mt-1 text-slate-400 transition-transform duration-200 motion-reduce:transition-none ${expanded ? 'rotate-180' : ''}`} aria-hidden="true" />
                      </span>
                    </button>
                    </div>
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
            </>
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

      <PrintBar ticked={ticked} visibleIds={visible.map(o => o.id)} onTicked={setTicked} onReload={reload} />
    </div>
  )
}
