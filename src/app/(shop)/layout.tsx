import Navbar from '@/components/layout/Navbar'
import type { ChromeCategory } from '@/components/market/CategoryBar'
import Footer from '@/components/layout/Footer'
import BottomNav from '@/components/layout/BottomNav'
import ScrollReset from '@/components/layout/ScrollReset'
import ToastFrame from '@/components/layout/ToastFrame'
import ThemeProvider from '@/components/theme/ThemeProvider'
import { getActiveTheme } from '@/lib/theme/server'
import PreviewLookBand from '@/components/market/PreviewLookBand'
import FacebookPixel from '@/components/layout/FacebookPixel'
import GoogleAnalytics from '@/components/layout/GoogleAnalytics'
import CustomHeadCode from '@/components/layout/CustomHeadCode'
import PageViewTracker from '@/components/layout/PageViewTracker'
import WhatsAppButton from '@/components/layout/WhatsAppButton'
import StoreBanner from '@/components/layout/StoreBanner'
import StorePopup from '@/components/layout/StorePopup'
import { ProductContextProvider } from '@/context/ProductContext'
import { getSiteSettings } from '@/lib/site-settings'
import { prisma } from '@/lib/prisma'
import { getEnabledPaymentMethods } from '@/lib/payment-methods-server'
import MaintenanceGate from '@/components/layout/MaintenanceGate'
import { getCurrentUser } from '@/lib/auth'
import { getShopScope, listWhere } from '@/lib/catalog/scope'
import { hasRole } from '@/lib/admin-access'
import {
  ordersBlocked, MAINTENANCE_FALLBACK_TITLE, MAINTENANCE_FALLBACK_MESSAGE, ORDERS_PAUSED_FALLBACK_MESSAGE,
} from '@/lib/site-settings-shared'

// Every category with products a shopper can list, most products first, and whether the
// marketplace is on. Classic's footer takes the first four; the Marketplace chrome takes them all.
async function getShopCategories(): Promise<{ categories: ChromeCategory[]; marketplace: boolean }> {
  try {
    // Counted over the products a shopper can browse to.
    const scope = await getShopScope()
    const rows = await prisma.category.findMany({
      where:   { products: { some: { isActive: true, AND: listWhere(scope) } } },
      select:  { slug: true, name: true, _count: { select: { products: { where: { isActive: true, AND: listWhere(scope) } } } } },
    })
    const categories = rows
      .sort((a, b) => b._count.products - a._count.products)
      .map(({ slug, name, _count }) => ({ slug, name, count: _count.products }))
    return { categories, marketplace: scope.marketplace }
  } catch {
    return { categories: [], marketplace: false }
  }
}

export default async function ShopLayout({ children }: { children: React.ReactNode }) {
  const [settings, active, paymentMethods, chrome] = await Promise.all([
    getSiteSettings(),
    // The published theme; an admin's draft only in their own Draft Mode preview.
    getActiveTheme(),
    getEnabledPaymentMethods().catch(() => ['COD'] as string[]),
    getShopCategories(),
  ])
  const shopCategories = chrome.categories.slice(0, 4).map(({ slug, name }) => ({ slug, name }))
  // The Marketplace header's data, given only in that layout: spread in, so a Classic page's
  // props (and its payload) do not grow by a key.
  const market = active.theme.shell === 'marketplace'
  const marketChrome = market ? { categories: chrome.categories, marketplace: chrome.marketplace } : {}
  // The Marketplace footer's Shop group names the three biggest categories.
  const marketFooter = market ? { market: { categories: shopCategories.slice(0, 3), marketplace: chrome.marketplace } } : {}
  // The target of the header's "Skip to content", in the Marketplace layout only.
  const mainTarget = market ? { id: 'main', tabIndex: -1 } : {}
  const { maintenance } = settings
  // Only look at who is visiting while a switch is on: reading the login cookie makes the page
  // uncacheable, which the normal storefront must not be.
  const isStaff = ordersBlocked(maintenance) ? hasRole((await getCurrentUser())?.role, 'STAFF') : false
  const closedForVisitor = maintenance.closed && !isStaff

  const storefront = (
    <ThemeProvider theme={active.theme} serverPreview={active.preview}>
    <ProductContextProvider>
    {/* The Marketplace layout's notes; in Classic this renders its children and nothing else. */}
    <ToastFrame>
      <FacebookPixel />
      <GoogleAnalytics gaId={settings.gaMeasurementId} />
      <CustomHeadCode code={settings.customHeadCode} />
      <PageViewTracker />
      <ScrollReset />
      {/* Only in the admin's draft preview, never in a shopper's (cached) page. The Marketplace
          header is in the flow, so the band goes above it; under Classic's fixed navbar it sits
          at the top of main instead, where it can be seen. */}
      {active.preview && market && <PreviewLookBand />}
      <Navbar siteName={settings.siteName} logoUrl={settings.logoUrl} brandSplit={settings.brandSplit} {...marketChrome} />
      {/* pt-20 clears floating navbar; pb-20 clears bottom nav on mobile.
          html has overflow-x: clip so the viewport is always bounded; we keep
          this element overflow-visible so sticky descendants (product gallery)
          can pin against the viewport. */}
      <main className="flex-1 min-w-0 pt-20 pb-20 md:pb-0 shop-main" {...mainTarget}>
        {active.preview && !market && <PreviewLookBand />}
        {maintenance.closed && isStaff && (
          <p role="status" className="bg-amber-500 text-white text-xs font-bold text-center px-4 py-2 mk:bg-mk-warn mk:text-mk-warn-fg mk:text-[13px] mk:py-3 mk:border-b mk:border-mk-warn-line">
            Maintenance mode is on: customers see a closed store. You see the site because you are signed in as staff.
          </p>
        )}
        {!maintenance.closed && maintenance.ordersPaused && (
          <p role="status" data-maintenance="orders-paused" className="bg-amber-100 text-amber-900 text-xs font-semibold text-center px-4 py-2 mk:bg-mk-warn mk:text-mk-warn-fg mk:text-[13px] mk:py-3 mk:border-b mk:border-mk-warn-line">
            {maintenance.message.trim() || ORDERS_PAUSED_FALLBACK_MESSAGE}
          </p>
        )}
        {/* Store announcement banner — sits below the floating navbar, in flow. */}
        <StoreBanner banner={settings.banner} />
        {children}
      </main>
      {/* Promotional popup — fixed overlay; self-suppresses on /checkout. */}
      <StorePopup popup={settings.popup} />
      {/* Footer hidden on mobile — bottom nav replaces it. The Marketplace footer is on a phone too. */}
      <div className="hidden md:block mk:block">
        <Footer
          siteName={settings.siteName}
          brandSplit={settings.brandSplit}
          logoUrl={settings.logoUrl}
          storeEmail={settings.storeEmail}
          storePhone={settings.storePhone}
          storeAddress={settings.storeAddress}
          whatsappNumber={settings.whatsappNumber}
          facebookPageId={settings.facebookPageId}
          instagramUrl={settings.content.contact.instagram}
          xUrl={settings.content.contact.x}
          youtubeUrl={settings.content.contact.youtube}
          paymentMethods={paymentMethods}
          shopCategories={shopCategories}
          {...marketFooter}
        />
      </div>
      <BottomNav {...marketChrome} />
      <WhatsAppButton />
    </ToastFrame>
    </ProductContextProvider>
    </ThemeProvider>
  )

  if (!closedForVisitor) return storefront
  const gate = (
    <MaintenanceGate
      title={maintenance.title.trim() || MAINTENANCE_FALLBACK_TITLE}
      message={maintenance.message.trim() || MAINTENANCE_FALLBACK_MESSAGE}
      backBy={maintenance.backBy}
      siteName={settings.siteName}
      logoUrl={settings.logoUrl}
    >
      {storefront}
    </MaintenanceGate>
  )
  // The closed page is drawn outside the storefront, so in the Marketplace layout it gets its own
  // ThemeProvider for the layout's colours (data-shell and the --mk-* tokens). On /login, where the
  // gate lets staff through, the storefront inside has its own as well; both carry the same theme.
  if (!market) return gate
  return <ThemeProvider theme={active.theme} serverPreview={active.preview}>{gate}</ThemeProvider>
}
