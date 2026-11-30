'use client'

import { useState } from 'react'
import { Eye } from 'lucide-react'

/**
 * Shown to an admin while their browser previews the draft look (Draft Mode). It is never in a
 * shopper's page: the shop layout renders it only for a draft-preview request, which Next does
 * not cache. Drawn from the theme's own ink and surface, so it reads in either layout and in
 * every colour theme, light or dark.
 */
export default function PreviewLookBand() {
  const [state, setState] = useState<'idle' | 'leaving' | 'failed'>('idle')

  async function exit() {
    setState('leaving')
    try {
      const res = await fetch('/api/admin/theme/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ on: false }),
      })
      if (!res.ok) throw new Error(String(res.status))
      window.location.reload()
    } catch {
      setState('failed')
    }
  }

  return (
    <aside
      aria-label="Draft preview"
      data-preview-band=""
      className="relative z-40 bg-ink text-surface"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-1.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <p className="flex items-center gap-2 text-sm font-semibold leading-snug py-2">
          <Eye aria-hidden="true" className="w-4 h-4 shrink-0" strokeWidth={2.25} />
          <span>
            Preview of your draft look. Shoppers do not see this.
            {state === 'failed' && <span role="alert" className="font-normal"> Could not leave the preview. Try again.</span>}
          </span>
        </p>
        <button
          type="button"
          onClick={exit}
          aria-busy={state === 'leaving'}
          className="min-h-11 px-4 text-sm font-bold border-2 border-current rounded-lg cursor-pointer transition-colors duration-150 hover:bg-surface hover:text-ink focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-surface"
        >
          {state === 'leaving' ? 'Leaving preview…' : 'Exit preview'}
        </button>
      </div>
    </aside>
  )
}
