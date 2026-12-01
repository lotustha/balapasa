import type { Metadata } from 'next'
import ThemeProvider from '@/components/theme/ThemeProvider'
import ToastFrame from '@/components/layout/ToastFrame'
import PreviewFrameGuard from '@/components/shop/PreviewFrameGuard'
import { ProductContextProvider } from '@/context/ProductContext'
import { getThemeSetting } from '@/lib/theme/server'

// The seller's preview of their store page, shown in a frame on the vendor panel's Shop
// appearance screen. It wears the store's published colours in the Marketplace layout, whatever
// layout is published: the Marketplace store page is what the seller is choosing a template for
// (the one named exception of "How the layout is chosen"). No storefront header, cart or
// tracking; nothing in the frame navigates (PreviewFrameGuard).

export const metadata: Metadata = {
  title: 'Store preview',
  robots: { index: false, follow: false },
}

export default async function ShopFrameLayout({ children }: { children: React.ReactNode }) {
  const themeSetting = await getThemeSetting()
  return (
    <ThemeProvider theme={{ ...themeSetting.published, shell: 'marketplace' }}>
      <ProductContextProvider>
        <ToastFrame>
          <PreviewFrameGuard />
          <main className="flex-1 min-w-0">{children}</main>
        </ToastFrame>
      </ProductContextProvider>
    </ThemeProvider>
  )
}
