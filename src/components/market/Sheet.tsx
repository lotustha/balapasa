'use client'

import { useEffect, useId, useRef } from 'react'
import type { ReactNode } from 'react'
import { X } from 'lucide-react'
import { IconBtn } from '@/components/market/ui'

// A sheet: a native <dialog> opened with showModal(), so the browser holds focus inside it and
// Escape closes it. It also closes on a press outside its panel and with its named close button,
// and focus goes back to whatever opened it. A panel from the bottom on a phone, centred from
// 640px (market.css, .mk-sheet). Used by the filter sheet and the category sheet.

export default function Sheet({ open, onClose, title, children, footer, closeLabel = 'Close' }: {
  open: boolean
  /** Called however it was closed: the button, Escape, or a press outside. */
  onClose: () => void
  title: string
  children: ReactNode
  /** The sheet's own actions, kept in view under a long list ("Show 24 results"). */
  footer?: ReactNode
  closeLabel?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const titleId = useId()

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      dialog.showModal()
    } else if (!open && dialog.open) {
      dialog.close()
    }
  }, [open])

  // Escape and close() both end in the dialog's close event: tell the parent, give focus back.
  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    const closed = () => {
      onClose()
      const back = opener.current
      opener.current = null
      if (back && back.isConnected) back.focus()
    }
    dialog.addEventListener('close', closed)
    return () => dialog.removeEventListener('close', closed)
  }, [onClose])

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className="mk-sheet"
      // The panel fills the dialog's box, so a press that lands on the dialog itself is outside it.
      onClick={e => { if (e.target === e.currentTarget) e.currentTarget.close() }}
    >
      <div className="mk-sheet-head">
        <h2 id={titleId} className="mk-sheet-title">{title}</h2>
        <IconBtn label={closeLabel} icon={X} onClick={() => ref.current?.close()} />
      </div>
      <div className="mk-sheet-body">{children}</div>
      {footer && <div className="mk-sheet-foot">{footer}</div>}
    </dialog>
  )
}
