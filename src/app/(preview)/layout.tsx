import type { Metadata } from 'next'
import ThemeProvider from '@/components/theme/ThemeProvider'
import PreviewBand from '@/components/shop/PreviewBand'
import { ProductContextProvider } from '@/context/ProductContext'
import { getThemeSetting } from '@/lib/theme/server'

// The admin's preview of what is not public yet. It wears the store's published theme so a
// page looks as customers would see it, under a band that says it is a preview. There is no
// store header, cart or tracking here: nothing can be bought, and nobody but an admin gets in
// (the middleware and each page both check).

export const metadata: Metadata = {
  title: 'Preview',
  robots: { index: false, follow: false },
}

export default async function PreviewLayout({ children }: { children: React.ReactNode }) {
  const themeSetting = await getThemeSetting()
  return (
    <ThemeProvider theme={themeSetting.published}>
      <ProductContextProvider>
        <PreviewBand />
        <main className="flex-1 min-w-0">{children}</main>
      </ProductContextProvider>
    </ThemeProvider>
  )
}
