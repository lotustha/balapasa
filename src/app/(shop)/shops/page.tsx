import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import ShopTile from '@/components/shop/ShopTile'
import { getShopScope } from '@/lib/catalog/scope'
import { listPublicShops } from '@/lib/catalog/shops'
import { getSiteSettings } from '@/lib/site-settings'
import { countText } from '@/lib/catalog/shop-face'

// The shops directory: every shop a customer can see, as a tile. It exists only while the
// marketplace is on. The order (featured, then standing, then followers) comes from the
// public shop read; nothing about a shop's standing is printed.

export const dynamic = 'force-dynamic'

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

export default async function ShopsPage() {
  const scope = await getShopScope()
  if (!scope.marketplace) notFound()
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
