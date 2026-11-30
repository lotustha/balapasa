'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import Link from 'next/link'
import { X } from 'lucide-react'
import { IconBtn } from '@/components/market/ui'

// A note that something happened ("Added to cart", "Saved to your wishlist", "Sign in to follow
// shops"). One role="status" region, in the page from the start and empty, so a reader announces
// what is written into it. It sits at the bottom above whichever bar the page has (market.css,
// .mk-toast-region). It never holds an error that needs action and is never the only way to
// reach anything. Mounted only by the Marketplace layout (and the look kit), never in Classic.

export interface ToastAction {
  label: string
  href?: string
  onClick?: () => void
}

interface Note {
  id: number
  message: string
  action?: ToastAction
}

interface ToastApi {
  show: (message: string, action?: ToastAction) => void
  hide: () => void
}

const NOOP: ToastApi = { show: () => {}, hide: () => {} }
const ToastContext = createContext<ToastApi>(NOOP)

/** Shows a note. Outside a ToastProvider it does nothing. */
export function useToast(): ToastApi {
  return useContext(ToastContext)
}

/** How long a note stays: six seconds. */
export const TOAST_MS = 6000

export function ToastProvider({ children }: { children: ReactNode }) {
  const [note, setNote] = useState<Note | null>(null)

  const show = useCallback((message: string, action?: ToastAction) => {
    setNote(prev => ({ id: (prev?.id ?? 0) + 1, message, action }))
  }, [])
  const hide = useCallback(() => setNote(null), [])
  const api = useMemo(() => ({ show, hide }), [show, hide])

  useEffect(() => {
    if (!note) return
    const t = setTimeout(() => setNote(current => (current?.id === note.id ? null : current)), TOAST_MS)
    return () => clearTimeout(t)
  }, [note])

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div role="status" aria-live="polite" className="mk-toast-region">
        {note && (
          <div key={note.id} className="mk-toast">
            <span className="mk-toast-text">{note.message}</span>
            {note.action && (note.action.href ? (
              <Link href={note.action.href} prefetch={false} className="mk-btn" onClick={() => { note.action?.onClick?.(); hide() }}>
                {note.action.label}
              </Link>
            ) : (
              <button type="button" className="mk-btn" onClick={() => { note.action?.onClick?.(); hide() }}>
                {note.action.label}
              </button>
            ))}
            <IconBtn label="Dismiss" icon={X} onClick={hide} />
          </div>
        )}
      </div>
    </ToastContext.Provider>
  )
}
