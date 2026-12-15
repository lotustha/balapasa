import Navbar from '@/components/layout/Navbar'
import Footer from '@/components/layout/Footer'
import BottomNav from '@/components/layout/BottomNav'
import ScrollReset from '@/components/layout/ScrollReset'
import ToastFrame from '@/components/layout/ToastFrame'
import ThemeProvider from '@/components/theme/ThemeProvider'
import { getActiveTheme } from '@/lib/theme/server'
import PreviewLookBand from '@/components/market/PreviewLookBand'
import { SiteBrandProvider } from '@/components/market/SiteBrand'
import FacebookPixel from '@/components/layout/FacebookPixel'
import GoogleAnalytics from '@/components/layout/GoogleAnalytics'
import CustomHeadCode from '@/components/layout/CustomHeadCode'
import PageViewTracker from '@/components/layout/PageViewTracker'
import WhatsAppButton from '@/components/layout/WhatsAppButton'
import ChatBubble from '@/components/chat/ChatBubble'
import StoreBanner from '@/components/layout/StoreBanner'
import StorePopup from '@/components/layout/StorePopup'
import { ProductContextProvider } from '@/context/ProductContext'
import { getSiteSettings } from '@/lib/site-settings'
import { getEnabledPaymentMethods } from '@/lib/payment-methods-server'
import MaintenanceGate from '@/components/layout/MaintenanceGate'
import SiteModeStrip from '@/components/layout/SiteModeStrip'
import { StaffStrip } from '@/components/layout/StaffBypass'
import ModeClock from '@/components/layout/ModeClock'
import { effectiveSiteMode } from '@/lib/site-mode'
// Every category with products a shopper can list, most products first, and whether the
// marketplace is on. Classic's footer takes the first four; the Marketplace chrome takes them all.
// Shared (one read per request) with the Marketplace home page's category list.
import { getShopCategories } from '@/lib/catalog/chrome-categories'

/**
 * The storefront around a page: the providers, the header, main, the footer and the navigation.
 * The shop layout draws every page with it, and the Marketplace 404 (outside that layout) too.
 */
export default async function StorefrontFrame({ children }: { children: React.ReactNode }) {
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
  // What the store's maintenance and holiday settings mean at this moment. This is the one place a
  // cached render reads the clock: its answer changes only at boundaries known in advance, and each
  // boundary rebuilds the storefront. Nothing here looks at who is visiting (no cookie, no header),
  // in any mode: the page is the same for everyone, and staff get past the closed screen in the
  // browser (StaffBypass, inside MaintenanceGate).
  const mode = effectiveSiteMode(settings.maintenance, new Date())
  const closed = mode.kind === 'closed'
  // Only while a start or an end lies ahead: with nothing scheduled the page carries no clock at all.
  const clock = mode.nextChangeAt ? <ModeClock nextChangeAt={mode.nextChangeAt.toISOString()} /> : null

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
        {closed && <StaffStrip />}
        <SiteModeStrip mode={mode} />
        {/* Store announcement banner — sits below the floating navbar, in flow. */}
        <StoreBanner banner={settings.banner} />
        {/* The Marketplace sign-in cards draw the store's own logo setting; Classic's tree is unchanged. */}
        {market
          ? <SiteBrandProvider value={{ siteName: settings.siteName, logoUrl: settings.logoUrl }}>{children}</SiteBrandProvider>
          : children}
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
      {/* The website chat; draws nothing unless the chat switch is on. */}
      <ChatBubble />
    </ToastFrame>
    </ProductContextProvider>
    </ThemeProvider>
  )

  if (!closed) return clock ? <>{clock}{storefront}</> : storefront
  const gate = (
    <MaintenanceGate
      title={mode.title}
      message={mode.message}
      backByLabel={mode.backByLabel}
      siteName={settings.siteName}
      logoUrl={settings.logoUrl}
    >
      {storefront}
    </MaintenanceGate>
  )
  // The closed page is drawn outside the storefront, so in the Marketplace layout it gets its own
  // ThemeProvider for the layout's colours (data-shell and the --mk-* tokens). On /login, where the
  // gate lets everyone through, the storefront inside has its own as well; both carry the same theme.
  const page = clock ? <>{clock}{gate}</> : gate
  if (!market) return page
  return <ThemeProvider theme={active.theme} serverPreview={active.preview}>{page}</ThemeProvider>
}
