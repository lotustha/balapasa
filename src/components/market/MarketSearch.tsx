'use client'

import { useEffect, useRef, useState } from 'react'
import type { FocusEvent, KeyboardEvent } from 'react'
import SearchModal from '@/components/ui/SearchModal'
import { SearchForm, SuggestList, useSearchBox } from '@/components/market/SearchBox'

// The header's search. From 1024px the suggestions open under the field. Under 1024px focusing
// the field opens the full-screen search (SearchModal) with the same scope and suggestions; the
// width is read when the field is focused, never while rendering, so the server's HTML and the
// browser's first render are the same.

const PHONE = '(max-width: 1023.98px)'

export default function MarketSearch({ marketplace, siteName }: { marketplace: boolean; siteName: string }) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [full, setFull] = useState(false)
  // Set when the full-screen search hands focus back, so that focus does not open it again.
  const returning = useRef(false)
  const box = useSearchBox({ marketplace, onDone: () => { setOpen(false); inputRef.current?.blur() } })
  const expanded = open && box.options.length > 0
  // Focus goes back to the header's field once the full-screen search has gone (while it is
  // open, the rest of the page is inert and cannot take focus).
  const refocus = useRef(false)
  useEffect(() => {
    if (full || !refocus.current) return
    refocus.current = false
    returning.current = true
    inputRef.current?.focus()
    // The field may not take focus (it can be hidden); never leave the flag set for the next tap.
    if (document.activeElement !== inputRef.current) returning.current = false
  }, [full])

  function openFull(): boolean {
    if (!window.matchMedia(PHONE).matches) return false
    inputRef.current?.blur()
    setFull(true)
    return true
  }

  function onFieldFocus() {
    if (returning.current) { returning.current = false; return }
    if (openFull()) return
    box.loadRecent()
    setOpen(true)
  }

  function onFieldKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape') {
      if (open) { e.preventDefault(); setOpen(false) }
      return
    }
    if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { box.loadRecent(); setOpen(true) }
    box.move(e)
  }

  function onBlur(e: FocusEvent<HTMLDivElement>) {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false)
  }

  return (
    <div className="mk-srch" onBlur={onBlur}>
      <SearchForm
        box={{ ...box, setQuery: (q: string) => { box.setQuery(q); setOpen(true) } }}
        inputRef={inputRef}
        expanded={expanded}
        siteName={siteName}
        onFieldFocus={onFieldFocus}
        // A tap on the field that already has focus (after the full-screen search closed) opens it again.
        onFieldClick={() => { if (!full) openFull() }}
        onFieldKeyDown={onFieldKeyDown}
        className="mk-srch-form"
      />
      {expanded && <SuggestList box={box} />}
      {full && (
        <SearchModal
          isOpen
          marketplace={marketplace}
          siteName={siteName}
          scope={box.scope}
          onClose={() => {
            refocus.current = true
            setFull(false)
          }}
        />
      )}
    </div>
  )
}
