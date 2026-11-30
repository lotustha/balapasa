'use client'

import { Fragment } from 'react'
import dynamic from 'next/dynamic'
import { useTheme } from '@/components/theme/ThemeProvider'
import type { HomeSection } from '@/lib/theme/presets'
import type { MarketHomeData } from '@/components/home/market/types'

// The Marketplace home page, loaded only when the server sends its data (the Marketplace layout),
// so a Classic visitor's JavaScript does not carry it.
const MarketHome = dynamic(() => import('@/components/home/market/MarketHome'))

/**
 * Lays the homepage sections out in the order the theme asks for. Every section arrives already
 * rendered by the server; a section the theme leaves out is simply not placed. In the Marketplace
 * layout the server sends `market` (and no Classic section) and the Marketplace home is drawn.
 */
export default function HomeSections({ sections, market }: {
  sections?: Record<HomeSection, React.ReactNode>
  market?: MarketHomeData
}) {
  const { home } = useTheme()
  if (market) return <MarketHome data={market} />
  return <>{home.map(id => <Fragment key={id}>{sections?.[id]}</Fragment>)}</>
}
