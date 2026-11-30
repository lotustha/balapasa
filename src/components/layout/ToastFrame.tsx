'use client'

import type { ReactNode } from 'react'
import dynamic from 'next/dynamic'
import { useTheme } from '@/components/theme/ThemeProvider'

// The Marketplace layout's notes ("Added to cart", "Saved to your wishlist") need one provider
// around the page. It is mounted only in that layout, from here, because a client component is
// where the choice can be code-split: Classic visitors download this file and not the provider,
// and in Classic it renders its children and nothing else.
const ToastProvider = dynamic(() => import('@/components/market/Toast').then(m => m.ToastProvider))

export default function ToastFrame({ children }: { children: ReactNode }) {
  const shell = useTheme().shell
  if (shell === 'marketplace') return <ToastProvider>{children}</ToastProvider>
  return <>{children}</>
}
