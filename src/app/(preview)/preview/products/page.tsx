import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { loadShopScope } from '@/lib/catalog/scope'
import { PREVIEW_BASE, mayPreview, previewLoginHref } from '@/lib/catalog/preview'
import { ProductsListing, type ListingParams } from '@/components/shop/ProductsListing'
import { PreviewUnavailable } from '@/components/shop/PreviewBand'

// The product listing as it would be with vendor listings on. Admins only.

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Products preview', robots: { index: false, follow: false } }

export default async function PreviewProductsPage({ searchParams }: { searchParams: Promise<ListingParams> }) {
  const params = await searchParams
  // The middleware turns others away too; the page does not rely on it.
  const user = await getCurrentUser()
  if (!mayPreview(user?.role)) redirect(previewLoginHref(`${PREVIEW_BASE}/products`))

  // This page's own scope, with the switch taken as on. Never the public, request-cached scope.
  const scope = await loadShopScope({ forceLive: true })
  if (scope.legacy) return <PreviewUnavailable />

  // No viewer: the follower lift is a customer's, and the preview shows the list as a
  // signed-out visitor would get it.
  return <ProductsListing scope={scope} searchParams={{ ...params }} linkBase={PREVIEW_BASE} />
}
