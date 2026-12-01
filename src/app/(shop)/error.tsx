'use client'

import dynamic from 'next/dynamic'
import { useTheme } from '@/components/theme/ThemeProvider'

// Errors under the shop layout. This boundary sits inside (shop)/layout.tsx, so in the
// Marketplace layout the error page keeps the header, the navigation and the theme around it.
// In Classic it throws the error again, and the root app/error.tsx shows today's page, as it
// did before this file existed (an error boundary that throws while rendering hands the error
// to the boundary above it).
const ErrorView = dynamic(() => import('@/components/market/ErrorView'))

export default function ShopError({ error, reset, unstable_retry }: {
  error: Error & { digest?: string }
  reset: () => void
  unstable_retry?: () => void
}) {
  const { shell } = useTheme()
  if (shell !== 'marketplace') throw error
  // unstable_retry fetches the segment again (a server render that failed can recover);
  // reset only re-renders what the browser already has.
  return <ErrorView error={error} retry={unstable_retry ?? reset} />
}
