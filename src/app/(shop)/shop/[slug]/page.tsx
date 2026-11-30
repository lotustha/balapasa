import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getShopScope } from '@/lib/catalog/scope'
import { getSiteSettings } from '@/lib/site-settings'
import { ShopView, readShop } from '@/components/shop/ShopView'
import { countText } from '@/lib/catalog/shop-face'
import { storeTitle } from '@/lib/catalog/store-page'

// A shop's store page. It exists only while the marketplace is on; the page is rendered per
// request (it reads its query string). The body is ShopView.

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params
  const scope = await getShopScope().catch(() => null)
  const shop = scope?.marketplace ? await readShop(slug, scope).catch(() => null) : null
  // Not a store page: the page itself answers 404.
  if (!shop) return { robots: { index: false, follow: false } }

  const site = await getSiteSettings()
  const title = storeTitle(shop.name, site.siteName)
  const description = `Shop ${countText(shop.productCount, 'product')} from ${shop.name} on ${site.siteName}.`
  const canonical = `/shop/${shop.slug}`
  return {
    title: { absolute: title },
    description,
    alternates: { canonical },
    openGraph: { title, description, url: canonical, siteName: site.siteName, type: 'website' },
    twitter: { card: 'summary', title, description },
  }
}

export default async function ShopPage({ params, searchParams }: Props) {
  const [{ slug }, query] = await Promise.all([params, searchParams])
  const scope = await getShopScope()
  if (!scope.marketplace) notFound()

  // One value per key: a repeated key in the address counts once.
  const one: Record<string, string | undefined> = {}
  for (const [key, value] of Object.entries(query)) one[key] = Array.isArray(value) ? value[0] : value
  return <ShopView scope={scope} slug={slug} searchParams={one} />
}
