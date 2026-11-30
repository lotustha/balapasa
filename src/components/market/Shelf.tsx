import { Children } from 'react'
import type { ReactNode } from 'react'
import ShelfScroller from '@/components/market/ShelfScroller'

// A shelf: a row of cards that scrolls sideways inside itself under 1024px (the page never does)
// and is a fixed row of the first 5, or 6 when wide, from 1024px (market.css, .mk-shelf). It is a
// list, each child an item. No 'use client': the items are wrapped here, on whichever side
// renders it, and only the scrolling box is a client part.

export default function Shelf({ label, children, className }: {
  /** The list's name for readers, usually the section's heading. */
  label: string
  children: ReactNode
  className?: string
}) {
  return (
    <ShelfScroller label={label} className={className}>
      {Children.toArray(children).map((child, i) => (
        <div role="listitem" key={i} className="min-w-0">{child}</div>
      ))}
    </ShelfScroller>
  )
}
