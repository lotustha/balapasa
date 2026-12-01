'use client'

import { useEffect, useRef, useState } from 'react'

// The seller's preview frame: nothing in it navigates. Every link the store page draws points at
// an address the seller cannot open (the admin's preview, or the live store page, which is a
// 404 while vendor listings are off), so a click on a link and any form submit are cancelled
// before anything else sees them (so is the sort's change), and a short note says why.

export const LINKS_OFF = 'Links are off in this preview.'

export default function PreviewFrameGuard() {
  const [shown, setShown] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const say = () => {
      setShown(true)
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => setShown(false), 2000)
    }
    const onClick = (e: MouseEvent) => {
      const target = e.target instanceof Element ? e.target : null
      if (!target?.closest('a[href]')) return
      e.preventDefault()
      e.stopPropagation()
      say()
    }
    const onSubmit = (e: SubmitEvent) => {
      e.preventDefault()
      e.stopPropagation()
      say()
    }
    // The in-shop sort navigates from its select's change: stopped here, before React's root
    // listener sees it (this listener is on the document, in the capture phase).
    const onChange = (e: Event) => {
      if (!(e.target instanceof HTMLSelectElement)) return
      e.stopPropagation()
      say()
    }
    document.addEventListener('click', onClick, true)
    document.addEventListener('submit', onSubmit, true)
    document.addEventListener('change', onChange, true)
    return () => {
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('submit', onSubmit, true)
      document.removeEventListener('change', onChange, true)
      if (timer.current) clearTimeout(timer.current)
    }
  }, [])

  return (
    <p role="status" aria-live="polite" data-links-off
      className={`pointer-events-none fixed inset-x-0 bottom-4 z-50 mx-auto w-fit max-w-[calc(100%-32px)] rounded-mk-md bg-mk-ink px-4 py-3 text-center text-sm font-semibold text-mk-surface ${shown ? '' : 'sr-only'}`}>
      {shown ? LINKS_OFF : ''}
    </p>
  )
}
