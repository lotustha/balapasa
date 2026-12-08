import type { Metadata, Viewport } from 'next'
import localFont from 'next/font/local'
import './globals.css'
import { CartProvider } from '@/context/CartContext'
import { prisma } from '@/lib/prisma'
import { getThemeCss } from '@/lib/themes'

// Fonts are bundled with the site (src/fonts, Latin subset, variable weight) instead of being
// downloaded from Google at build time: that download failed often enough to break deploys.
const jakartaSans = localFont({
  src: '../fonts/PlusJakartaSans-latin.woff2',
  variable: '--font-jakarta',
  weight: '400 800',
  display: 'swap',
})

const inter = localFont({
  src: '../fonts/Inter-latin.woff2',
  variable: '--font-inter',
  weight: '300 700',
  display: 'swap',
  preload: false,
})

const playfair = localFont({
  src: '../fonts/PlayfairDisplay-latin.woff2',
  variable: '--font-playfair',
  weight: '400 800',
  display: 'swap',
  preload: false,
})

const plex = localFont({
  src: '../fonts/IBMPlexSans-latin.woff2',
  variable: '--font-plex',
  weight: '300 700',
  display: 'swap',
  preload: false,
})

import { getSiteSettings } from '@/lib/site-settings'
import { effectiveSiteMode } from '@/lib/site-mode'
import { jsonLdText } from '@/lib/json-ld'

export const viewport: Viewport = {
  width:        'device-width',
  initialScale: 1,
  // Don't lock zoom — accessibility users need to pinch-zoom.
  maximumScale: 5,
  themeColor:   '#16A34A',
}

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getSiteSettings()
  const { siteName, storeUrl, faviconUrl, seo } = settings
  const keywordsArr = seo.keywords.split(',').map(k => k.trim()).filter(Boolean)

  // metadataBase requires a valid absolute URL. Fall back to a known-good URL
  // if admin saved something malformed.
  let metadataBase: URL
  try { metadataBase = new URL(storeUrl) }
  catch { metadataBase = new URL('https://balapasa.com') }

  return {
    metadataBase,
    title: { default: seo.title, template: `%s | ${siteName}` },
    description: seo.description,
    keywords: keywordsArr,
    authors: [{ name: siteName }],
    creator: siteName,
    // Favicon resolution:
    //   1. STORE_FAVICON_URL from app_settings (admin upload) — best.
    //   2. Brand logo at /logo.png — sensible fallback so search results
    //      never show the Next.js default chevron.
    // The Next.js convention file at src/app/favicon.ico was removed because
    // it ALWAYS overrides metadata.icons regardless of admin settings.
    icons: faviconUrl
      ? { icon: faviconUrl, shortcut: faviconUrl, apple: faviconUrl }
      : { icon: '/logo.png', shortcut: '/logo.png', apple: '/logo.png' },
    openGraph: {
      siteName,
      type: 'website',
      locale: 'en_US',
      url: storeUrl,
      title: seo.title,
      description: seo.description,
      images: [{ url: '/logo.png', width: 512, height: 512, alt: siteName }],
    },
    twitter: {
      card: 'summary_large_image',
      title: seo.title,
      description: seo.description,
      images: ['/logo.png'],
    },
    // Kept out of search only while the store is really closed, never for a pause, a holiday or
    // a closing that is only scheduled.
    robots: effectiveSiteMode(settings.maintenance, new Date()).kind === 'closed'
      ? { index: false, follow: false }
      : { index: true, follow: true, googleBot: { index: true, follow: true } },
  }
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // The legacy accent colour, for pages outside the storefront (the admin panel). The storefront
  // layout applies the full theme on top of this: see src/components/theme/ThemeProvider.tsx.
  let accentCss = ''
  try {
    const row = await prisma.appSetting.findUnique({ where: { key: 'STORE_THEME' } })
    if (row?.value) accentCss = getThemeCss(row.value)
  } catch { /* DB unavailable — defaults from globals.css apply */ }

  // Reuse cached getSiteSettings — same call from generateMetadata() returns memoized.
  const settings = await getSiteSettings()

  return (
    <html
      lang="en"
      className={`${jakartaSans.variable} ${inter.variable} ${playfair.variable} ${plex.variable}`}
      suppressHydrationWarning
    >
      <body
        className="min-h-screen flex flex-col font-body antialiased"
        suppressHydrationWarning
      >
        {accentCss && <style dangerouslySetInnerHTML={{ __html: accentCss }} />}
        {/* Organization schema feeds Google's "Site Name" + brand chip in search results.
            WebSite schema lets Google identify this as the canonical site for the brand. */}
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdText({
          '@context': 'https://schema.org',
          '@type': 'Organization',
          name: settings.siteName,
          alternateName: settings.siteName,
          url: settings.storeUrl,
          logo: `${settings.storeUrl}/logo.png`,
          description: settings.seo.description,
          areaServed: 'NP',
          sameAs: [],
        }) }} />
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdText({
          '@context': 'https://schema.org',
          '@type': 'WebSite',
          name: settings.siteName,
          url: settings.storeUrl,
          description: settings.seo.description,
          potentialAction: {
            '@type': 'SearchAction',
            target: { '@type': 'EntryPoint', urlTemplate: `${settings.storeUrl}/products?search={search_term_string}` },
            'query-input': 'required name=search_term_string',
          },
        }) }} />
        <CartProvider>
          {children}
        </CartProvider>
      </body>
    </html>
  )
}
