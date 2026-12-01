'use client'

import { createContext, useContext, type ReactNode } from 'react'

// The store's name and logo setting for Marketplace client parts that are not given them as
// props (the sign-in cards are client pages). The shop layout provides it only in that layout.
export interface SiteBrand { siteName: string; logoUrl: string }

const SiteBrandContext = createContext<SiteBrand | null>(null)

export function SiteBrandProvider({ value, children }: { value: SiteBrand; children: ReactNode }) {
  return <SiteBrandContext.Provider value={value}>{children}</SiteBrandContext.Provider>
}

export function useSiteBrand(): SiteBrand | null {
  return useContext(SiteBrandContext)
}
