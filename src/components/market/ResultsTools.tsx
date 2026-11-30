'use client'

import { useRouter } from 'next/navigation'
import { useCallback, useState, useTransition } from 'react'
import { ChevronDown, SlidersHorizontal } from 'lucide-react'
import Sheet from '@/components/market/Sheet'
import { Btn } from '@/components/market/ui'
import ResultsFilters, { type FilterProps } from '@/components/market/ResultsFilters'
import { resultsHref } from '@/lib/market/filters'

// The results page's tools in the Marketplace layout: under 1024px a "Filters" button with the
// number of filters in force, which opens the filters in a sheet; and the sort select, always.
// Both are in the first screen at 360px. The sheet's choices reload the list behind it; its
// button closes it and says how many products the list now holds.

export default function ResultsTools({ filters, total, count, sort, sortOptions }: {
  filters: FilterProps
  /** The products the list holds with the filters in force (the server's count). */
  total: number
  /** Filters in force. */
  count: number
  sort: string
  sortOptions: { value: string; label: string }[]
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [, startTransition] = useTransition()
  const close = useCallback(() => setOpen(false), [])
  // The ranking is the order with no sort asked for (switch on); so is Newest with it off.
  const fallback = filters.marketplace ? 'best' : 'newest'

  function sortBy(value: string) {
    startTransition(() => {
      router.push(resultsHref(filters.base, filters.params, { sort: value === fallback ? '' : value }), { scroll: false })
    })
  }

  return (
    <div className="mk-tools">
      <button type="button" className="mk-btn mk-btn-sec mk-tools-f" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <SlidersHorizontal size={18} aria-hidden="true" />
        Filters
        {count > 0 && <span className="mk-cnt"><span className="mk-sr">, </span>{count}<span className="mk-sr"> on</span></span>}
      </button>
      <div className="mk-tools-sort">
        <label htmlFor="results-sort" className="mk-sr">Sort by</label>
        <span className="mk-select">
          <select id="results-sort" className="mk-input" value={sort} onChange={e => sortBy(e.currentTarget.value)}>
            {sortOptions.map(o => <option key={o.value} value={o.value}>Sort: {o.label}</option>)}
          </select>
          <ChevronDown size={18} aria-hidden="true" />
        </span>
      </div>
      <Sheet open={open} onClose={close} title="Filters"
        footer={<Btn variant="primary" block onClick={close}>Show {total.toLocaleString('en-US')} {total === 1 ? 'product' : 'products'}</Btn>}>
        <ResultsFilters {...filters} idPrefix="sheet" />
      </Sheet>
    </div>
  )
}

// Longer than this, the intro is cut to two lines with "Read more" beside it. Decided from the
// text alone, so the server and the browser draw the same thing and nothing moves after load.
const CLAMP_FROM = 160

/** A category's intro under the results title: two lines, and "Read more" for the rest. */
export function ReadMore({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const long = text.length > CLAMP_FROM
  return (
    <div className="mk-res-intro">
      <p id="results-intro" className={long && !open ? 'mk-clamp-2' : undefined}>{text}</p>
      {long && (
        <button type="button" className="mk-more" aria-expanded={open} aria-controls="results-intro" onClick={() => setOpen(o => !o)}>
          {open ? 'Read less' : 'Read more'}
        </button>
      )}
    </div>
  )
}
