import type { Metadata } from 'next'
import { getCurrentUser } from '@/lib/auth'
import { getShopScope } from '@/lib/catalog/scope'
import type { ShopScope } from '@/lib/catalog/shop-state'
import { ProductsListing, titleFromSlug, type ListingParams } from '@/components/shop/ProductsListing'
import { usesRanking } from '../../../../scripts/catalog/listing-rules.mjs'

type Params = ListingParams

export async function generateMetadata({ searchParams }: { searchParams: Promise<Params> }): Promise<Metadata> {
  const params = await searchParams
  const title = params.search
    ? `Results for "${params.search}"`
    : params.category
    ? titleFromSlug(params.category)
    : 'All Products'

  const description = params.search
    ? `Shop ${params.search} products in Nepal — best prices, fast delivery.`
    : params.category
    ? `Buy ${title} online in Nepal. Best prices & fast delivery across Kathmandu.`
    : 'Browse all electronics, gadgets, skincare & beauty products. Best prices in Nepal with fast delivery.'

  const canonical = params.category ? `/products?category=${params.category}` : '/products'

  // Resolve the live store identity so OG titles match whichever brand the
  // admin saved most recently (multi-tenant safe).
  const { getSiteSettings } = await import('@/lib/site-settings')
  const s = await getSiteSettings()
  const brand    = s.siteName
  const ogImage  = s.logoUrl || '/logo.png'

  return {
    title,
    description,
    alternates: { canonical },
    openGraph: {
      title: `${title} | ${brand}`,
      description,
      url: canonical,
      siteName: brand,
      type: 'website',
      images: [{ url: ogImage, width: 512, height: 512, alt: `${brand} Products` }],
    },
    twitter: { card: 'summary', title: `${title} | ${brand}`, description },
  }
}

// What the page shows when the shops cannot be read: no shop at all. The listing then finds
// nothing (or, with no database, its built-in sample), never another seller's products.
const NO_SHOPS: ShopScope = {
  legacy: false, marketplace: false, houseShopId: null,
  pageShopIds: [], listShopIds: [], orderShopIds: [], platformShopIds: [],
  checkout: false, sellingShopIds: [], vendorOrderShopIds: [],
  noShop: { visible: false, listable: false, orderable: false },
  closed: {}, facts: {},
}

// ISR: cache for 1 hour. Listing filters use searchParams so each variant
// generates its own static segment; admin product edits propagate on the
// next revalidation cycle. On-demand revalidation can be added later via
// revalidatePath('/products') in the product write APIs if needed.
export const revalidate = 3600

// ── Page ─────────────────────────────────────────────────────────────────────
// A shell: the request's scope and, only when the follower lift can apply (a ranked search),
// the signed-in viewer. The listing itself is ProductsListing.
export default async function ProductsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams
  const scope = await getShopScope().catch(() => NO_SHOPS)
  const lift = !!params.search && usesRanking({ marketplace: scope.marketplace, sort: params.sort })
  const viewerId = lift ? (await getCurrentUser().catch(() => null))?.sub ?? null : null
  return <ProductsListing scope={scope} searchParams={{ ...params }} viewerId={viewerId} />
}
