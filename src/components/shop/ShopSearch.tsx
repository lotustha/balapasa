'use client'

import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { ChevronDown, Loader2, Search, X } from 'lucide-react'
import { STORE_SORTS, storeDeal, storePageHref, storeSort, storeUnder, type StoreParams } from '@/lib/catalog/store-page'

// The search box and the sort menu of a shop's store page. Both only change the page's
// address; the page itself does the search. It is a plain form, so it also works before the
// script has loaded.

export default function ShopSearch({ slug, shopName, params, linkBase, market = false, parts = 'both' }: {
  slug: string
  shopName: string
  /** What the page's address says now. */
  params: StoreParams
  /** Keeps the links inside the admin preview. */
  linkBase?: string
  /** The Marketplace store page's form. */
  market?: boolean
  /**
   * The Marketplace form only: both fields, the search box alone (the store tabs row) or the
   * sort menu alone (the body, under a tabs row that holds the search). A page draws each field
   * once, so the ids stay unique; the field left out rides along as a hidden value.
   */
  parts?: 'both' | 'search' | 'sort'
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  // The form is never remounted (a remount would drop the keyboard focus to the top of the
  // page after every search and every step through the sort menu), so it follows the address
  // from the inside: when the address changes under it, the box and the menu take its values.
  const q = params.q ?? ''
  const sort = storeSort(params.sort)
  const [text, setText] = useState(q)
  const [seenQ, setSeenQ] = useState(q)
  if (q !== seenQ) { setSeenQ(q); setText(q) }
  // What the menu shows: the customer's pick at once, the address's value when that moves.
  const [picked, setPicked] = useState(sort)
  const [seenSort, setSeenSort] = useState(sort)
  if (sort !== seenSort) { setSeenSort(sort); setPicked(sort) }

  const go = (overrides: Partial<Record<keyof StoreParams, string>>) =>
    startTransition(() => router.push(storePageHref(linkBase, slug, params, overrides), { scroll: false }))

  if (market) {
    // The Marketplace form (market.css): the field and its button on one row, the sort beside
    // them from 640px. The same address rules as the Classic form below.
    return (
      <form role={parts === 'sort' ? undefined : 'search'} aria-label={parts === 'sort' ? 'Sort the products' : undefined}
        action={storePageHref(linkBase, slug, {})} method="get"
        onSubmit={e => { e.preventDefault(); go({ q: text.trim() }) }} className={`mk-sf-form mk-sf-form-${parts}`}>
        {parts === 'sort' ? (params.q && <input type="hidden" name="q" value={params.q} />) : (
        <div className="mk-sf-find">
          <label htmlFor="shop-search" className="mk-sr">Search in {shopName}</label>
          <input id="shop-search" name="q" type="search" className="mk-input" value={text}
            onChange={e => setText(e.target.value)} placeholder="Search in this shop" maxLength={80}
            autoComplete="off" enterKeyHint="search" />
          <button type="submit" className="mk-btn mk-btn-sec mk-sf-go" aria-label={`Search in ${shopName}`} aria-busy={pending}>
            {pending
              ? <Loader2 size={18} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
              : <Search size={18} aria-hidden="true" />}
          </button>
        </div>
        )}
        {params.category && <input type="hidden" name="category" value={params.category} />}
        {/* Market's quick filters ride along, so a search or a sort keeps them. */}
        {storeDeal(params.deal) && <input type="hidden" name="deal" value={storeDeal(params.deal)!} />}
        {storeUnder(params.under) && <input type="hidden" name="under" value={String(storeUnder(params.under))} />}
        {parts === 'search' ? (storeSort(params.sort) !== 'best' && <input type="hidden" name="sort" value={storeSort(params.sort)} />) : (
        <div className="mk-sf-sort">
          <label htmlFor="shop-sort" className="mk-sr">Sort the products</label>
          <span className="mk-select">
            <select id="shop-sort" name="sort" className="mk-input" value={picked}
              onChange={e => { setPicked(storeSort(e.target.value)); go({ sort: e.target.value === 'best' ? '' : e.target.value }) }}>
              {STORE_SORTS.map(s => <option key={s.value} value={s.value}>Sort: {s.label}</option>)}
            </select>
            <ChevronDown size={18} aria-hidden="true" />
          </span>
        </div>
        )}
      </form>
    )
  }

  return (
    <form
      role="search"
      action={storePageHref(linkBase, slug, {})}
      method="get"
      onSubmit={e => { e.preventDefault(); go({ q: text.trim() }) }}
      className="flex flex-col gap-2.5 sm:flex-row sm:items-center"
    >
      <div className="relative min-w-0 flex-1">
        <label htmlFor="shop-search" className="sr-only">Search in {shopName}</label>
        <Search size={16} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden="true" />
        <input
          id="shop-search"
          name="q"
          type="search"
          value={text}
          onChange={e => setText(e.target.value)}
          placeholder="Search in this shop"
          maxLength={80}
          autoComplete="off"
          enterKeyHint="search"
          className="h-12 w-full rounded-full border border-slate-200 bg-surface pl-11 pr-24 text-base text-slate-900 placeholder:text-slate-500 transition-colors duration-200 focus:border-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 [&::-webkit-search-cancel-button]:hidden"
        />
        <div className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5">
          {text && (
            <button type="button" aria-label="Clear the search"
              onClick={() => { setText(''); if (params.q) go({ q: '' }) }}
              className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-slate-500 transition-colors duration-200 hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
              <X size={15} aria-hidden="true" />
            </button>
          )}
          <button type="submit" aria-label={`Search in ${shopName}`} aria-busy={pending}
            className="flex h-9 min-w-9 cursor-pointer items-center justify-center rounded-full bg-primary px-3 text-white transition-colors duration-200 hover:bg-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2">
            {pending
              ? <Loader2 size={15} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
              : <Search size={15} aria-hidden="true" />}
          </button>
        </div>
      </div>

      {params.category && <input type="hidden" name="category" value={params.category} />}

      <div className="relative shrink-0">
        <label htmlFor="shop-sort" className="sr-only">Sort the products</label>
        <select
          id="shop-sort"
          name="sort"
          value={picked}
          onChange={e => { setPicked(storeSort(e.target.value)); go({ sort: e.target.value === 'best' ? '' : e.target.value }) }}
          className="h-12 w-full cursor-pointer appearance-none rounded-full border border-slate-200 bg-surface pl-4 pr-10 text-sm font-semibold text-slate-800 transition-colors duration-200 focus:border-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 sm:w-auto"
        >
          {STORE_SORTS.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>
        <ChevronDown size={15} className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden="true" />
      </div>
    </form>
  )
}
