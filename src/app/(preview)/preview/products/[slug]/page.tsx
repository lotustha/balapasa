import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { loadShopScope } from '@/lib/catalog/scope'
import { PREVIEW_BASE, mayPreview, previewLoginHref, previewProductHref } from '@/lib/catalog/preview'
import ProductView from '@/components/shop/ProductView'
import { PreviewUnavailable } from '@/components/shop/PreviewBand'

// A product's page as it would be with vendor listings on. Admins only, and nothing can be
// bought, followed or saved from it.

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Product preview', robots: { index: false, follow: false } }

export default async function PreviewProductPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  // The middleware turns others away too; the page does not rely on it.
  const user = await getCurrentUser()
  if (!mayPreview(user?.role)) redirect(previewLoginHref(previewProductHref(slug)))

  // The product's own shop is counted as visible, so that a card on the preview of a shop
  // that is not listed opens here instead of a 404.
  const product = await prisma.product.findUnique({ where: { slug }, select: { shopId: true } })
  const alsoVisible = product?.shopId ? [product.shopId] : []

  // This page's own scope, with the switch taken as on. Never the public, request-cached scope.
  const scope = await loadShopScope({ forceLive: true, alsoVisible })
  if (scope.legacy) return <PreviewUnavailable />

  return <ProductView scope={scope} slug={slug} linkBase={PREVIEW_BASE} preview />
}
