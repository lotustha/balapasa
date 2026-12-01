'use client'

import dynamic from 'next/dynamic'
import type { ReactNode } from 'react'
import { useTheme } from '@/components/theme/ThemeProvider'

// The account pages' frame. In Classic it renders the page and nothing else, so today's account
// pages are unchanged. In Marketplace it draws the shopper's name, the account navigation and
// Sign out around the page; that body is loaded only by the Marketplace layout.
const MarketAccountFrame = dynamic(() => import('./MarketAccountFrame'))

export default function AccountFrame({ marketplace, children }: { marketplace: boolean; children: ReactNode }) {
  const shell = useTheme().shell
  if (shell !== 'marketplace') return <>{children}</>
  return <MarketAccountFrame marketplace={marketplace}>{children}</MarketAccountFrame>
}
