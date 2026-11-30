import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { loadShopScope } from '@/lib/catalog/scope'
import { PREVIEW_BASE, mayPreview, previewLoginHref, previewStoreHref } from '@/lib/catalog/preview'
import { ShopView } from '@/components/shop/ShopView'
import { PreviewUnavailable } from '@/components/shop/PreviewBand'

// A shop's store page as it would be with vendor listings on, listed or not. Admins only.

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Store preview', robots: { index: false, follow: false } }

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }

export default async function PreviewShopPage({ params, searchParams }: Props) {
  const [{ slug }, query] = await Promise.all([params, searchParams])
  // The middleware turns others away too; the page does not rely on it.
  const user = await getCurrentUser()
  if (!mayPreview(user?.role)) redirect(previewLoginHref(previewStoreHref(slug)))

  // Looked up first, so that a shop that is not listed can be counted as visible here.
  const shop = await prisma.shop.findUnique({ where: { slug }, select: { id: true } })
  if (!shop) notFound()

  // This page's own scope: the switch taken as on, and this one shop visible. Never the
  // public, request-cached scope.
  const scope = await loadShopScope({ forceLive: true, alsoVisible: [shop.id] })
  if (scope.legacy) return <PreviewUnavailable />

  // One value per key: a repeated key in the address counts once.
  const one: Record<string, string | undefined> = {}
  for (const [key, value] of Object.entries(query)) one[key] = Array.isArray(value) ? value[0] : value
  return <ShopView scope={scope} slug={slug} searchParams={one} linkBase={PREVIEW_BASE} preview />
}
