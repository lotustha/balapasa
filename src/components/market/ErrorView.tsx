'use client'

import { useEffect } from 'react'
import { AlertTriangle, Home, RotateCcw } from 'lucide-react'
import { Btn, EmptyState } from '@/components/market/ui'

// The Marketplace error page, drawn by (shop)/error.tsx inside the shop layout, so the header,
// the navigation and the theme stay around it. Loaded with next/dynamic: Classic never draws it.

export default function ErrorView({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    // The same log line as the root error page, so server logs can be matched by digest.
    console.error('[error.tsx]', error)
  }, [error])

  return (
    <div className="mk-wrap mk-errp">
      <EmptyState
        icon={AlertTriangle}
        headingLevel={1}
        title="Something went wrong on this page"
        actions={
          <>
            <Btn variant="primary" onClick={retry} icon={<RotateCcw size={18} strokeWidth={2} />}>Try again</Btn>
            <Btn href="/" prefetch={false} icon={<Home size={18} strokeWidth={2} />}>Go home</Btn>
          </>
        }
      >
        The page did not finish loading. Try again, or go back to the home page.
      </EmptyState>
      {error.digest && <p className="mk-errp-ref">Reference for support: {error.digest}</p>}
    </div>
  )
}
