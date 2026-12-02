'use client'

import { use, useEffect, useState } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, Search } from 'lucide-react'
import { formatPrice } from '@/lib/utils'
import { card, ErrorNote, inputClass, Loading, NotInPanel, PageHeader, useLoad, when } from '@/components/vendor/ui'
import { useVendor } from '@/components/vendor/VendorShell'
import PrintBar, { type Ticks } from '@/components/vendor/PrintBar'
import PrintedMarks from '@/components/vendor/PrintedMarks'
import SiteOrderCard, { StagePill, type SiteRow } from '@/components/vendor/SiteOrderCard'
import { listView } from '@/lib/vendor/print-choices'

type Tab = 'new' | 'pack' | 'ready' | 'courier' | 'closed'
interface Page {
  orders: SiteRow[]; total: number; page: number; totalPages: number; counts: Record<Tab, number>
  shops: { id: string; name: string }[]; couriers: { key: string; name: string }[]; silentDays: number
}

const TABS: [Tab, string][] = [['new', 'New'], ['pack', 'To pack'], ['ready', 'Ready'], ['courier', 'With courier'], ['closed', 'Closed']]
const EMPTY: Record<Tab, string> = {
  new: 'No new orders. New website orders appear here as soon as a customer places them.',
  pack: 'Nothing to pack. Orders you accept appear here.',
  ready: 'Nothing packed and waiting for the courier.',
  courier: 'No orders with the courier.',
  closed: 'No delivered, returned or cancelled orders yet.',
}
const RELOAD_EVERY_MS = 60_000
// One label per website order: never "more labels to print" (that is Daraz's per-item labels).
const NO_DUE = { label: 'none', invoice: 'none', pickList: 'none' } as const
const INTRO = 'Orders customers placed on the website for your shops. They are paid in cash on delivery. Accept each new order in time, pack it, enter the courier and tracking number, and hand it over.'
const chip = (active: boolean) =>
  `relative shrink-0 inline-flex items-center gap-1.5 min-h-11 px-4 rounded-xl text-sm font-bold cursor-pointer transition-colors duration-200 ${active ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 border border-slate-200 hover:border-slate-300'}`

/** "Accept within 5 h 20 min"; red under one hour. Wall-clock time to the deadline the server set. */
function acceptLeft(acceptBy: string, now: number): { text: string; urgent: boolean } {
  const mins = Math.floor((new Date(acceptBy).getTime() - now) / 60_000)
  if (mins <= 0) return { text: 'Accept time has passed', urgent: true }
  const h = Math.floor(mins / 60), m = mins % 60
  const left = h >= 24 ? `${Math.floor(h / 24)} d ${h % 24} h` : h > 0 ? `${h} h ${m} min` : `${m} min`
  return { text: `Accept within ${left}`, urgent: mins < 60 }
}

type PageProps = { searchParams: Promise<{ shopId?: string; tab?: string }> }

/** Not part of the platform vendor's panel (its website orders are in the admin), nor of a member without the ability. */
export default function SiteOrdersPage(props: PageProps) {
  const { can } = useVendor()
  return can.siteOrders ? <SiteOrdersBoard {...props} /> : <NotInPanel />
}

function SiteOrdersBoard({ searchParams }: PageProps) {
  const initial = use(searchParams)
  const [shopId, setShopId] = useState(initial.shopId ?? '')
  const [tab, setTab] = useState<Tab>(TABS.some(t => t[0] === initial.tab) ? initial.tab as Tab : 'new')
  const [ticked, setTicked] = useState<Ticks>(() => new Map())
  const [typed, setTyped] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [open, setOpen] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const t = setTimeout(() => { setQuery(typed.trim()); setPage(1) }, 350)
    return () => clearTimeout(t)
  }, [typed])

  // The countdowns move once a minute.
  useEffect(() => {
    const every = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(every)
  }, [])

  const params = new URLSearchParams()
  if (shopId) params.set('shopId', shopId)
  params.set('tab', tab)
  if (query) params.set('q', query)
  params.set('page', String(page))
  const { data, error, reload } = useLoad<Page>(`/api/vendor/site-orders?${params}`)
  const pick = (fn: () => void) => { fn(); setPage(1); setOpen(null) }
  const manyShops = (data?.shops.length ?? 0) > 1

  // A new order shows up without leaving the page: on coming back, and once a minute.
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === 'visible') { reload(); setNow(Date.now()) } }
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    const every = setInterval(refresh, RELOAD_EVERY_MS)
    return () => { window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh); clearInterval(every) }
  }, [reload])

  // An action moves an order to another chip, which can leave the page number past the end.
  const view = data ? listView(page, data) : null
  if (view && view.page !== page) setPage(view.page)

  const visible = data?.orders ?? []
  const tickedHere = visible.filter(o => ticked.has(o.orderId)).length
  const allHere = visible.length > 0 && tickedHere === visible.length
  const tick = (o: SiteRow, on: boolean) => setTicked(prev => {
    const next = new Map(prev)
    if (on) next.set(o.orderId, { externalId: o.orderCode ?? o.orderId }); else next.delete(o.orderId)
    return next
  })
  const tickPage = (on: boolean) => setTicked(prev => {
    const next = new Map(prev)
    for (const o of visible) { if (on) next.set(o.orderId, { externalId: o.orderCode ?? o.orderId }); else next.delete(o.orderId) }
    return next
  })

  return (
    <div className="p-4 md:p-8 max-w-5xl space-y-5">
      <PageHeader title="Website orders" sub={INTRO} />

      <div className="space-y-3">
        <div className="relative">
          <Search size={17} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input type="search" value={typed} onChange={e => setTyped(e.target.value)} aria-label="Search website orders"
            placeholder="Order number, customer or phone" className={`${inputClass} pl-10`} />
        </div>
        <div className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4 md:mx-0 md:px-0">
          <div role="group" aria-label="Order stage" className="shrink-0 flex gap-2">
            {TABS.map(([value, label]) => {
              const count = data?.counts[value] ?? 0
              return (
                <button key={value} type="button" aria-pressed={tab === value} onClick={() => pick(() => setTab(value))} className={chip(tab === value)}>
                  {label}
                  {data && value !== 'closed' && (
                    <span className={`min-w-6 px-1.5 rounded-md text-xs tabular-nums ${tab === value ? 'bg-white/20' : count > 0 && value === 'new' ? 'bg-amber-100 text-amber-900' : 'bg-slate-100 text-slate-600'}`}>
                      {count}<span className="sr-only"> {count === 1 ? 'order' : 'orders'}</span>
                    </span>
                  )}
                </button>
              )
            })}
          </div>
          {manyShops && (
            <div role="group" aria-label="Shop" className="shrink-0 flex gap-2 pl-2 ml-1 border-l border-slate-200">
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
          {data.orders.length === 0 && !view?.empty ? (
            <div className="p-4 sm:p-5"><Loading rows={3} /></div>
          ) : data.orders.length === 0 ? (
            <p className="px-5 py-12 text-center text-sm text-slate-600">
              {data.shops.length === 0 ? 'You do not have access to a shop\'s website orders yet.' : query ? `No orders match "${query}".` : EMPTY[tab]}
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
                  const expanded = open === o.orderId
                  const left = o.stage === 'NEW' ? acceptLeft(o.acceptBy, now) : null
                  return (
                    <li key={o.orderId}>
                      <div className="flex items-start">
                        <label className="shrink-0 flex justify-center w-11 sm:w-12 min-h-11 pt-4 pl-2 sm:pl-3 cursor-pointer">
                          <input type="checkbox" checked={ticked.has(o.orderId)} onChange={e => tick(o, e.target.checked)} className="w-5 h-5 accent-primary cursor-pointer" />
                          <span className="sr-only">Tick order {o.orderCode}</span>
                        </label>
                        <button type="button" onClick={() => setOpen(expanded ? null : o.orderId)} aria-expanded={expanded}
                          className="flex-1 min-w-0 flex items-start gap-3 pl-2 pr-4 sm:pr-5 py-4 text-left cursor-pointer hover:bg-slate-50 transition-colors duration-200">
                          <span className="flex-1 min-w-0">
                            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <span className="font-bold text-slate-900 tabular-nums break-all">{o.orderCode}</span>
                              <StagePill stage={o.stage} />
                              {left && (
                                <span className={`text-sm font-bold tabular-nums ${left.urgent ? 'text-red-700' : 'text-slate-700'}`}>{left.text}</span>
                              )}
                            </span>
                            <span className="mt-1 block text-sm text-slate-800 line-clamp-2 break-words">
                              {o.items[0] ? `${o.items[0].quantity} × ${o.items[0].name}` : 'No items'}{o.items.length > 1 && <span className="text-slate-500"> and {o.items.length - 1} more</span>}
                            </span>
                            <span className="mt-0.5 block text-sm text-slate-600 truncate">
                              {[manyShops && o.shopName, o.customer.name, o.customer.city, when(o.placedAt)].filter(Boolean).join(', ')}
                            </span>
                            <PrintedMarks label={o.printed.label} invoice={o.printed.invoice} pickList={o.printed.pickList} print={NO_DUE} />
                          </span>
                          <span className="shrink-0 text-right">
                            <span className="block font-bold text-slate-900 tabular-nums whitespace-nowrap">{formatPrice(o.codAmount)}</span>
                            <span className="block text-xs text-slate-500">cash</span>
                            <ChevronDown size={18} className={`ml-auto mt-1 text-slate-400 transition-transform duration-200 motion-reduce:transition-none ${expanded ? 'rotate-180' : ''}`} aria-hidden="true" />
                          </span>
                        </button>
                      </div>
                      {expanded && <SiteOrderCard row={o} couriers={data.couriers} silentDays={data.silentDays} onChanged={reload} />}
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
                <ChevronLeft size={16} aria-hidden="true" />Previous
              </button>
              <p className="text-sm text-slate-600 tabular-nums">Page {data.page} of {data.totalPages}, {data.total} orders</p>
              <button type="button" disabled={page >= data.totalPages} onClick={() => { setPage(page + 1); setOpen(null) }}
                className="inline-flex items-center gap-1 min-h-11 px-3 rounded-xl text-sm font-bold text-slate-700 cursor-pointer hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed">
                Next<ChevronRight size={16} aria-hidden="true" />
              </button>
            </nav>
          )}
        </section>
      )}

      <PrintBar source="site" ticked={ticked} visibleIds={visible.map(o => o.orderId)} onTicked={setTicked} onReload={reload} />
    </div>
  )
}
