import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { Search, Store } from 'lucide-react'
import ShopTile from '@/components/shop/ShopTile'
import { Btn, EmptyState } from '@/components/market/ui'
import { getShopScope } from '@/lib/catalog/scope'
import { followerCounts, listPublicShops, searchPublicShops } from '@/lib/catalog/shops'
import { shopTaking, type ShopScope } from '@/lib/catalog/shop-state'
import { getSiteSettings } from '@/lib/site-settings'
import { countText, modeTag } from '@/lib/catalog/shop-face'
import { noShopCalled, shopQuery, shopsCountLine } from '@/lib/catalog/store-page'
import { getActiveTheme } from '@/lib/theme/server'

// The shops directory: every shop a customer can see, as a tile. It exists only while the
// marketplace is on. The order (featured, then standing, then followers) comes from the
// public shop read; nothing about a shop's standing is printed.

export const dynamic = 'force-dynamic'

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }

export async function generateMetadata(): Promise<Metadata> {
  const site = await getSiteSettings()
  const description = `Every shop that sells on ${site.siteName}: see what each one sells and follow the ones you like.`
  return {
    title: 'Shops',
    description,
    alternates: { canonical: '/shops' },
    openGraph: { title: `Shops | ${site.siteName}`, description, url: '/shops', siteName: site.siteName, type: 'website' },
  }
}

export default async function ShopsPage({ searchParams }: Props) {
  const scope = await getShopScope()
  if (!scope.marketplace) notFound()
  const { theme } = await getActiveTheme()
  if (theme.shell === 'marketplace') {
    const raw = (await searchParams).q
    return <MarketShops scope={scope} words={shopQuery(Array.isArray(raw) ? raw[0] : raw)} />
  }
  const shops = await listPublicShops(scope)

  return (
    <div
      className="min-h-screen pb-16"
      style={{ background: 'linear-gradient(135deg, var(--th-wash-1) 0%, var(--th-wash-2) 40%, var(--th-wash-3) 70%, var(--th-wash-4) 100%)', overflowX: 'clip' }}
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-6 sm:pt-10">
        <header className="mb-6 sm:mb-8">
          <h1 className="font-heading text-2xl font-extrabold leading-tight text-slate-900 sm:text-3xl">Shops</h1>
          <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-slate-600">
            {countText(shops.length, 'shop')} on this store. Open one to see everything it sells, or follow it to find it again.
          </p>
        </header>

        {shops.length === 0 ? (
          <p className="rounded-3xl border border-slate-200 bg-surface/70 px-6 py-16 text-center text-sm text-slate-600">
            No shop is open to customers right now.
          </p>
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-5" data-shops-directory>
            {shops.map(shop => (
              <li key={shop.id}>
                <ShopTile shop={{
                  name: shop.name, slug: shop.slug, logo: shop.logo,
                  productCount: shop.productCount, ratingAvg: shop.ratingAvg, ratingCount: shop.ratingCount,
                }} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

/**
 * The Marketplace shops list: the title, how many shops sell here, "Find a shop by name"
 * (`?q=`), and a grid of full tiles (2, 3, 4 and 5 across at 360, 640, 1024 and 1280px).
 */
async function MarketShops({ scope, words }: { scope: ShopScope; words: string }) {
  const [site, all] = await Promise.all([getSiteSettings(), listPublicShops(scope)])
  const shops = words ? await searchPublicShops(scope, words) : all
  const followers = await followerCounts(shops.map(s => s.id))

  return (
    <div className="mk-wrap mk-shops">
      <h1 className="mk-shops-title">Shops</h1>
      <p className="mk-shops-count">{all.length === 0 ? 'No shop is open to customers right now.' : shopsCountLine(all.length, site.siteName)}</p>
      <form role="search" action="/shops" method="get" className="mk-sf-find mk-shops-find">
        <label htmlFor="shops-q" className="mk-sr">Find a shop by name</label>
        <input id="shops-q" name="q" type="search" className="mk-input" defaultValue={words}
          placeholder="Find a shop by name" maxLength={60} autoComplete="off" enterKeyHint="search" />
        <button type="submit" className="mk-btn mk-btn-sec mk-sf-go" aria-label="Find shop">
          <Search size={18} aria-hidden="true" />
        </button>
      </form>
      {words && shops.length === 0 ? (
        <EmptyState icon={Store} title={noShopCalled(words)} actions={<Btn href="/shops" variant="secondary">Show all shops</Btn>}>
          Check the spelling, or look through every shop.
        </EmptyState>
      ) : (
        <ul className="mk-shops-grid" data-shops-directory>
          {shops.map(shop => {
            const taking = shopTaking(scope, shop.id)
            return (
              <li key={shop.id}>
                <ShopTile
                  shop={{
                    name: shop.name, slug: shop.slug, logo: shop.logo, accent: shop.accent,
                    productCount: shop.productCount, ratingAvg: shop.ratingAvg, ratingCount: shop.ratingCount,
                  }}
                  full={{
                    followers: followers[shop.id] ?? 0, featured: shop.featured, closed: !!taking && !taking.takingOrders,
                    // Only a holiday changes the chip's words; every other closed shop keeps today's.
                    ...(taking?.reason === 'holiday' ? { closedTag: modeTag('holiday', taking.until, new Date()) } : {}),
                  }}
                />
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
