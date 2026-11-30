'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useOptimistic, useTransition } from 'react'
import type { FormEvent } from 'react'
import { Btn } from '@/components/market/ui'
import { SHOW_ONLY, priceParams, priceValue, resultsHref, type ResultsParams } from '@/lib/market/filters'

// The results page's filters in the Marketplace layout: Category (links with counts), Price (two
// fields and "Apply price", no ceiling), Show only (On sale, Flash deals, New arrivals, In stock),
// and "Clear all filters". The same controls sit in the column from 1024px and in the Filters
// sheet below it. Every choice is an address (src/lib/market/filters.ts) and reloads the list at
// once, so the sheet's "Show N products" button always carries the server's own count.

/** Categories in view before "More categories". */
const CATEGORIES_SHOWN = 8

export interface FilterProps {
  params: ResultsParams
  /** The listing's address: /products, or the admin preview's. */
  base: string
  marketplace: boolean
  categories: { slug: string; name: string; count: number }[]
  /** Products in every category together. */
  allCount: number
  /** Null when no filter is on: there is nothing to clear. */
  clearHref: string | null
}

export default function ResultsFilters({ params, base, categories, allCount, clearHref, idPrefix }: FilterProps & {
  /** Keeps the ids of the column and of the sheet apart. */
  idPrefix: string
}) {
  const router = useRouter()
  const [, startTransition] = useTransition()
  // A ticked box shows ticked at once; it settles on the page's own parameters when they arrive.
  const [shown, setShown] = useOptimistic(params, (cur: ResultsParams, change: Record<string, string>) => ({ ...cur, ...change }))

  function go(change: Record<string, string>) {
    startTransition(() => {
      setShown(change)
      router.push(resultsHref(base, params, change), { scroll: false })
    })
  }

  function applyPrice(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const p = priceParams(String(form.get('minPrice') ?? ''), String(form.get('maxPrice') ?? ''))
    go({ minPrice: p.minPrice ?? '', maxPrice: p.maxPrice ?? '' })
  }

  const sorted = [...categories].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
  const current = params.category ?? ''
  // The largest categories, and the chosen one, are in view; the rest fold away, so the price and
  // the toggles are near the top of the sheet on a phone.
  const first = sorted.filter((c, i) => i < CATEGORIES_SHOWN || c.slug === current)
  const rest = sorted.filter(c => !first.includes(c))
  const link = (c: { slug: string; name: string; count: number }) => (
    <li key={c.slug}>
      <Link href={resultsHref(base, params, { category: c.slug })} scroll={false} prefetch={false}
        aria-current={current === c.slug ? 'true' : undefined}>
        <span>{c.name}</span><span className="mk-filters-n">{c.count.toLocaleString('en-US')}</span>
      </Link>
    </li>
  )
  const min = priceValue(params.minPrice)
  const max = priceValue(params.maxPrice)
  // Without script the price form still works: it sends the other filters along as they are.
  const keep = Object.entries(params).filter(([k, v]) => v && k !== 'minPrice' && k !== 'maxPrice' && k !== 'page')

  return (
    <div className="mk-filters">
      <fieldset>
        <legend>Category</legend>
        <ul className="mk-filters-cats">
          <li>
            <Link href={resultsHref(base, params, { category: '' })} scroll={false} prefetch={false}
              aria-current={current === '' ? 'true' : undefined}>
              <span>All categories</span><span className="mk-filters-n">{allCount.toLocaleString('en-US')}</span>
            </Link>
          </li>
          {first.map(link)}
        </ul>
        {rest.length > 0 && (
          <details className="mk-filters-more">
            <summary>More categories ({rest.length})</summary>
            <ul className="mk-filters-cats">
              {rest.map(link)}
            </ul>
          </details>
        )}
      </fieldset>

      <fieldset>
        <legend>Price (NPR)</legend>
        <form action={base} method="get" onSubmit={applyPrice} className="mk-filters-price">
          {keep.map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
          {/* Keyed by the prices in force, so removing the price chip empties the fields too. */}
          <div className="mk-filters-range" key={`${min ?? ''}-${max ?? ''}`}>
            <div className="mk-field">
              <label htmlFor={`${idPrefix}-pmin`} className="mk-label">Lowest</label>
              <input id={`${idPrefix}-pmin`} name="minPrice" className="mk-input" inputMode="numeric"
                autoComplete="off" placeholder="Any" defaultValue={min ?? ''} />
            </div>
            <div className="mk-field">
              <label htmlFor={`${idPrefix}-pmax`} className="mk-label">Highest</label>
              <input id={`${idPrefix}-pmax`} name="maxPrice" className="mk-input" inputMode="numeric"
                autoComplete="off" placeholder="Any" defaultValue={max ?? ''} />
            </div>
          </div>
          <Btn type="submit" variant="secondary" block>Apply price</Btn>
        </form>
      </fieldset>

      <fieldset>
        <legend>Show only</legend>
        {SHOW_ONLY.map(t => (
          <label key={t.key} className="mk-check">
            <input type="checkbox" checked={shown[t.key] === 'true'}
              onChange={e => go({ [t.key]: e.currentTarget.checked ? 'true' : '' })} />
            {t.label}
          </label>
        ))}
      </fieldset>

      {clearHref && (
        <Link href={clearHref} scroll={false} prefetch={false} className="mk-filters-clear">Clear all filters</Link>
      )}
    </div>
  )
}
