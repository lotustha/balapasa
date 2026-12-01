'use client'

import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { SHOP_TEMPLATES, type ShopTemplate } from '@/lib/catalog/shop-look'

// The seller's store page preview, full screen, in a native <dialog> opened with showModal().
// Along its top edge, always in view: Close, the template switcher (choosing one sets the form's
// template and reloads the frame) and, from 1024px, the Phone / Desktop width toggle. Escape and
// Close hand back to the form, which keeps its unsaved values.

export type PreviewWidth = 'phone' | 'desktop'

const seg = (on: boolean) =>
  `inline-flex items-center min-h-11 px-3.5 rounded-xl border text-sm font-bold cursor-pointer transition-colors duration-200
   focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary
   ${on ? 'bg-[#0F172A] border-[#0F172A] text-white' : 'bg-white border-slate-200 text-slate-700 hover:border-slate-400'}`

export function WidthToggle({ width, onWidth, className = '' }: { width: PreviewWidth; onWidth: (w: PreviewWidth) => void; className?: string }) {
  return (
    <span role="group" aria-label="Preview width" className={`inline-flex gap-1.5 ${className}`}>
      <button type="button" aria-pressed={width === 'phone'} className={seg(width === 'phone')} onClick={() => onWidth('phone')}>Phone</button>
      <button type="button" aria-pressed={width === 'desktop'} className={seg(width === 'desktop')} onClick={() => onWidth('desktop')}>Desktop</button>
    </span>
  )
}

export default function PreviewDialog({ open, onClose, src, template, onTemplate, width, onWidth }: {
  open: boolean
  onClose: () => void
  src: string
  template: ShopTemplate
  onTemplate: (t: ShopTemplate) => void
  width: PreviewWidth
  onWidth: (w: PreviewWidth) => void
}) {
  const ref = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])

  return (
    // Escape fires `cancel`, then `close`; both end in onClose, which the parent makes idempotent.
    <dialog ref={ref} aria-labelledby="preview-h" onClose={onClose}
      className="m-0 h-dvh max-h-none w-screen max-w-none bg-slate-50 p-0 text-slate-900 backdrop:bg-slate-900/60">
      {open && (
        <div className="flex h-full flex-col">
          <div className="shrink-0 border-b border-slate-200 bg-white px-4 py-2.5 space-y-2.5">
            <div className="flex items-center gap-3">
              <h2 id="preview-h" className="flex-1 min-w-0 font-heading font-extrabold text-lg">Preview</h2>
              <WidthToggle width={width} onWidth={onWidth} className="max-lg:hidden" />
              <button type="button" onClick={onClose} autoFocus
                className="inline-flex items-center gap-1.5 min-h-11 px-4 rounded-xl border border-slate-200 bg-white text-sm font-bold text-slate-700 cursor-pointer hover:border-slate-400 transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
                <X size={16} aria-hidden="true" />Close
              </button>
            </div>
            <div role="group" aria-label="Store page template" className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-0.5 [scrollbar-width:none]">
              {SHOP_TEMPLATES.map(t => (
                <button key={t.value} type="button" aria-pressed={t.value === template} onClick={() => onTemplate(t.value)}
                  className={`${seg(t.value === template)} shrink-0 whitespace-nowrap`}>
                  {t.label}
                </button>
              ))}
            </div>
            <p className="text-sm text-slate-600">Your store page with your own products. Links and buttons are off here. Nothing changes for shoppers until you save.</p>
          </div>
          <div className="min-h-0 flex-1 p-0 lg:p-4">
            <iframe key={src} src={src} title="Preview of your store page"
              className={`block h-full border-0 bg-white ${width === 'phone' ? 'mx-auto w-full lg:w-[390px] lg:rounded-2xl lg:border lg:border-slate-300' : 'w-full lg:rounded-2xl'}`} />
          </div>
        </div>
      )}
    </dialog>
  )
}
