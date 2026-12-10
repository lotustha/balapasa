import type { Metadata } from 'next'
import HomeHero from '@/components/home/HomeHero'
import HomeSections from '@/components/home/HomeSections'

// ISR: re-generate the home shell every 5 minutes. The banner hero's products are read here,
// on the server, so they are in the first paint; the editorial hero still fetches its two
// pictures client-side.
export const revalidate = 300
import CategorySection from '@/components/home/CategorySection'
import NewlyAddedProducts, { readNewProducts } from '@/components/home/NewlyAddedProducts'
import FeaturedProducts, { readProducts as readFeaturedProducts } from '@/components/home/FeaturedProducts'
import DealsSection from '@/components/home/DealsSection'
import HeroDealOfTheDay from '@/components/home/HeroDealOfTheDay'
import Newsletter from '@/components/home/Newsletter'
import FeaturedShops, { readShops as readFeaturedShops } from '@/components/home/FeaturedShops'
import FollowedShopsRow from '@/components/home/FollowedShopsRow'
import { ShieldCheck, Truck, RefreshCcw, Headphones } from 'lucide-react'
import { getSiteSettings } from '@/lib/site-settings'
import type { SiteSettings } from '@/lib/site-settings-shared'
import { jsonLdText } from '@/lib/json-ld'
import { getShopScope } from '@/lib/catalog/scope'
import type { ShopScope } from '@/lib/catalog/shop-state'
import { getActiveTheme } from '@/lib/theme/server'
import { prisma } from '@/lib/prisma'
import { toCard, type CardRow } from '@/lib/catalog/public-product'
import { getShopCategories } from '@/lib/catalog/chrome-categories'
import { getEnabledPaymentMethods } from '@/lib/payment-methods-server'
import { readHeroPicks } from '@/lib/catalog/hero-picks'
import { categoryRows, dealOfDay, flashDeals, spotlightPicks, SPOTLIGHT_SLIDES, topCategories, trendingRows } from '@/lib/catalog/home-market'
import { liveCustomSlides, SPOTLIGHT_MAX_CUSTOM } from '@/lib/site-settings-shared'
import { categoryPicture, claimedShare, factsFor, trendingRow } from '@/lib/catalog/home-market-rules'
import type { HomeLink, MarketHomeData, SpotlightSlide } from '@/components/home/market/types'

// The Marketplace home page's rows: how many of each.
const FLASH_ROW = 12
const NEW_ARRIVALS = 10
const ROUNDS = 8
const RAIL = 9

const link = (label: string, href: string): HomeLink | null =>
  label.trim() && href.trim() ? { label: label.trim(), href: href.trim() } : null

/**
 * Everything the Marketplace home page shows, read on the server when the page is built (and
 * only in that layout: the Classic page never runs these reads). A read that fails costs its
 * row, not the page.
 */
async function marketHomeData(settings: SiteSettings): Promise<MarketHomeData> {
  const scope: ShopScope | null = await getShopScope().catch(() => null)
  // The time the page is built: sales whose dates are not live then are left out of the cards.
  const now = new Date()
  const marketplace = scope?.marketplace === true
  const card = (row: CardRow) => toCard(row, {
    marketplace, tracked: true, platformShopIds: scope?.platformShopIds, orderableShopIds: scope?.sellingShopIds, saleWindow: true, now,
  })
  const none = <T,>(fallback: T) => () => fallback
  const [top, chrome, deal, shops, flash, featured, trend, fresh, methods, freeRow] = await Promise.all([
    scope ? topCategories(scope, ROUNDS).catch(none([])) : [],
    getShopCategories(),
    scope ? dealOfDay(scope).catch(none(null)) : null,
    readFeaturedShops(),
    scope ? flashDeals(scope, FLASH_ROW).catch(none([])) : [],
    scope ? readFeaturedProducts(scope).catch(none([])) : [],
    scope ? trendingRows(scope).then(t => t.rows).catch(none([])) : [],
    scope ? readNewProducts(scope, NEW_ARRIVALS).catch(none([])) : [],
    getEnabledPaymentMethods().catch(none(['COD'])),
    // The setting as stored: unset is no free-delivery line (the cart's 5000 default is not a promise made here).
    prisma.appSetting.findUnique({ where: { key: 'FREE_DELIVERY_THRESHOLD' } }).catch(none(null)),
  ])
  const rows = scope ? await categoryRows(scope, top).catch(none([])) : []
  // The banner: the admin's picture slides first, then products (not the deal of the day shown beside it).
  const shownDeal = deal && deal.salePrice !== null ? deal : null
  const custom: SpotlightSlide[] = liveCustomSlides(settings.spotlight).slice(0, SPOTLIGHT_MAX_CUSTOM)
    .map(s => ({ kind: 'custom', image: s.image, href: s.href, alt: s.alt.trim() }))
  const picks = scope && settings.spotlight.auto
    ? await spotlightPicks(scope, { take: SPOTLIGHT_SLIDES - custom.length, excludeId: shownDeal?.id ?? null, now }).catch(none([]))
    : []
  const spotlight: SpotlightSlide[] = [
    ...custom,
    ...picks.map((p): SpotlightSlide => ({ kind: 'product', label: p.label, product: card(p.product) })),
  ]
  const hero = settings.hero
  const headline = `${hero.headline1} ${hero.headline2} ${hero.accentWord}`.replace(/\s+/g, ' ').trim() || settings.siteName

  return {
    siteName: settings.siteName,
    marketplace,
    platformShopIds: scope?.platformShopIds ?? [],
    hero: {
      headline,
      subhead: hero.subhead.trim(),
      primary: link(hero.ctaPrimaryLabel, hero.ctaPrimaryUrl),
      secondary: link(hero.ctaSecondaryLabel, hero.ctaSecondaryUrl),
    },
    rounds: top.map(c => ({ slug: c.slug, name: c.name, picture: categoryPicture(c) })),
    rail: chrome.categories.slice(0, RAIL),
    deal: deal && deal.salePrice !== null ? {
      id: deal.id, name: deal.name, slug: deal.slug, price: deal.price, salePrice: deal.salePrice,
      saleEndsAt: deal.salePriceExpiresAt ? deal.salePriceExpiresAt.toISOString() : null,
      image: deal.images[0] ?? null,
      stock: deal.stock,
      claimed: claimedShare(deal),
      limit: deal.maxPerCustomerOnSale && deal.maxPerCustomerOnSale > 0 ? deal.maxPerCustomerOnSale : null,
      shop: marketplace ? deal.shop ?? null : null,
    } : null,
    shops: marketplace && shops ? shops.map(s => ({
      name: s.name, slug: s.slug, logo: s.logo, accent: s.accent ?? null,
      productCount: s.productCount, ratingAvg: s.ratingAvg, ratingCount: s.ratingCount,
    })) : [],
    flash: flash.map(card),
    featured: featured.map(card),
    trending: trendingRow(trend).map(card),
    newArrivals: fresh.map(card),
    categoryRows: rows.map(r => ({ name: r.category.name, slug: r.category.slug, products: r.products.map(card) })),
    facts: factsFor({ methods, freeOver: freeRow?.value ?? null }),
    spotlight,
  }
}

// Dynamic — title + OG content come from the DB so a freshly-renamed
// store (or a multi-tenant deploy) gets the right SEO immediately.
//
// `title.absolute` bypasses the root layout's `%s | ${siteName}` template so
// the homepage shows its own crafted SEO title once (e.g. "Balapasa — Tech &
// Beauty Hub Nepal") rather than "Balapasa — Tech & Beauty Hub Nepal | Balapasa".
export async function generateMetadata(): Promise<Metadata> {
  const s = await getSiteSettings()
  const title    = s.seo.title       || `${s.siteName} — Online Shopping`
  const desc     = s.seo.description || `Shop online with ${s.siteName} — fast delivery, authentic products, easy returns.`
  const keywords = s.seo.keywords    || `${s.siteName}, online shopping`
  const ogImage  = s.logoUrl         || '/logo.png'

  return {
    title: { absolute: title },
    description: desc,
    keywords,
    alternates: { canonical: '/' },
    openGraph: {
      title,
      description: desc,
      url:         '/',
      siteName:    s.siteName,
      type:        'website',
      images: [{ url: ogImage, width: 512, height: 512, alt: s.siteName }],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description: desc,
      images: [ogImage],
    },
  }
}

const TRUST = [
  { icon: Truck,       title: 'Fast Delivery',  desc: 'Same-day delivery via Pathao in Kathmandu' },
  { icon: ShieldCheck, title: '100% Authentic', desc: 'All products are verified and genuine' },
  { icon: RefreshCcw,  title: 'Easy Returns',   desc: '7-day hassle-free return policy' },
  { icon: Headphones,  title: '24/7 Support',   desc: "We're here whenever you need us" },
]

export default async function HomePage() {
  const settings = await getSiteSettings()
  // The followed row asks the server for its products from the browser. With the marketplace
  // off there is nothing to ask for, so the row is not placed at all.
  const marketplace = await getShopScope().then(scope => scope.marketplace, () => false)
  const logoAbsolute = settings.logoUrl.startsWith('http') ? settings.logoUrl : `${settings.storeUrl}${settings.logoUrl}`
  // The layout in force (the same read the shop layout made for this request). The Marketplace
  // home's reads run only in that layout; the Classic page reads what it always read.
  const { theme } = await getActiveTheme()
  const market = theme.shell === 'marketplace' ? await marketHomeData(settings) : null
  // The products under the banner hero's headline. Read for the Classic page whichever hero the
  // theme names, so the admin's live preview can switch to the banner and still show them.
  const heroPicks = market ? [] : await readHeroPicks().catch(() => [])
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdText({
        '@context': 'https://schema.org',
        '@type': 'OnlineStore',
        name: settings.siteName,
        description: settings.seo.description,
        url: settings.storeUrl,
        logo: logoAbsolute,
        areaServed: { '@type': 'Country', name: 'Nepal' },
        priceRange: '$$',
        currenciesAccepted: 'NPR',
        paymentAccepted: 'Cash, Esewa, Khalti',
        hasOfferCatalog: {
          '@type': 'OfferCatalog',
          name: 'Electronics, Gadgets & Beauty',
        },
      }) }} />
      {/* Which sections show, and in what order, is part of the theme (Admin, Appearance). The
          structured data above is the same in both layouts; each layout renders only its own
          sections. */}
      {market ? <HomeSections market={market} /> : <HomeSections sections={{
        hero:        <HomeHero hero={settings.hero} picks={heroPicks} />,
        dealOfDay:   <HeroDealOfTheDay />,
        categories:  <CategorySection />,
        newArrivals: <NewlyAddedProducts />,
        featured:    <FeaturedProducts />,
        deals:       <DealsSection />,
        newsletter:  <Newsletter />,
        featuredShops: <FeaturedShops />,
        followedShops: marketplace ? <FollowedShopsRow /> : null,
        trust: (
          <section
            className="relative py-14 overflow-hidden glass-section"
            style={{ background:'rgba(var(--th-surface-rgb),0.55)' }}
          >
            {/* Soft blob */}
            <div className="absolute top-0 left-1/2 -translate-x-1/2 w-96 h-32 rounded-full blur-3xl opacity-15 pointer-events-none th-decor" style={{ background:'#10B981' }} />
            <div className="max-w-7xl mx-auto px-4 sm:px-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-8">
                {TRUST.map(({ icon: Icon, title, desc }) => (
                  <div key={title} className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
                    <div className="w-12 h-12 glass-md rounded-2xl flex items-center justify-center shrink-0 shadow-sm">
                      <Icon size={20} className="text-primary" />
                    </div>
                    <div>
                      <h4 className="font-heading font-bold text-slate-800 text-sm">{title}</h4>
                      <p className="text-slate-500 text-xs mt-0.5 leading-relaxed">{desc}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        ),
      }} />}
    </>
  )
}
