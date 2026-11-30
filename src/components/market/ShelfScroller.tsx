'use client'

import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'

// The shelf's scrolling box. While its items do not fit, it can be reached with Tab and scrolled
// with the arrow keys; when they fit (from 1024px, where the shelf is a fixed row) it is not a
// tab stop. The server renders it without a tab stop and the browser adds one only after
// measuring, so nothing differs between the two renders.

export default function ShelfScroller({ label, className, children }: {
  label: string
  className?: string
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [scrolls, setScrolls] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const measure = () => setScrolls(el.scrollWidth > el.clientWidth + 1)
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  return (
    <div
      ref={ref}
      role="list"
      aria-label={label}
      tabIndex={scrolls ? 0 : undefined}
      className={className ? `mk-shelf ${className}` : 'mk-shelf'}
    >
      {children}
    </div>
  )
}
