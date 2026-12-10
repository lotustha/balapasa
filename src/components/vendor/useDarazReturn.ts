'use client'

import { useEffect, useState } from 'react'
import { darazErrorText } from '@/lib/vendor/connect-rules'

/**
 * What the Daraz callback sent the seller back with (?connected=1, ?created=1, ?daraz_error=code),
 * read once and then taken out of the address bar, so a reload does not say it again. Read from
 * window.location in an effect rather than useSearchParams, which would need a Suspense boundary
 * around these client pages.
 */
export function useDarazReturn(): { connected: boolean; created: boolean; error: string | null; clear: () => void } {
  const [found, setFound] = useState({ connected: false, created: false, error: null as string | null })
  useEffect(() => {
    const url = new URL(window.location.href)
    const q = url.searchParams
    if (!q.has('connected') && !q.has('daraz_error') && !q.has('created')) return
    // Reading the address bar once, after hydration, is the point of this effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setFound({ connected: q.get('connected') === '1', created: q.get('created') === '1', error: darazErrorText(q.get('daraz_error')) })
    for (const k of ['connected', 'created', 'daraz_error']) q.delete(k)
    window.history.replaceState(window.history.state, '', `${url.pathname}${q.size ? `?${q}` : ''}${url.hash}`)
  }, [])
  return { ...found, clear: () => setFound({ connected: false, created: false, error: null }) }
}
