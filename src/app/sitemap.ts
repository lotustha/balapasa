import type { MetadataRoute } from 'next'
import { prisma } from '@/lib/prisma'
import { getSiteSettings } from '@/lib/site-settings'
import { getShopScope, pageWhere } from '@/lib/catalog/scope'
import { listPublicShops } from '@/lib/catalog/shops'
import { shopSitemapPaths } from '@/lib/catalog/store-page'

// Force fresh resolution every request — sitemap must reflect the current
// public URL from app_settings, not a build-time captured value.
export const dynamic  = 'force-dynamic'
export const revalidate = 0

// Resolve the public site URL with hard guards:
// - read from app_settings.STORE_URL (DB) via getSiteSettings
// - fall back to env, then a hard production default
// - reject localhost so a stale dev env on the VPS doesn't poison the sitemap
//   (Google rejects sitemaps where URLs don't match the hosting domain).
async function getBaseUrl(): Promise<string> {
  let url: string
  try {
    const settings = await getSiteSettings()
    url = settings.storeUrl
  } catch {
    url = process.env.NEXT_PUBLIC_APP_URL ?? 'https://balapasa.com.np'
  }
  if (!url || !/^https?:\/\//i.test(url) || /localhost|127\.0\.0\.1/i.test(url)) {
    url = 'https://balapasa.com.np'
  }
  return url.replace(/\/+$/, '')
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const BASE = await getBaseUrl()

  // Active products of shops whose pages open. A category is left out only when it has
  // products and none of them is in such a shop (one made by a seller's catalog copy while
  // sellers' listings are not public); an empty category stays, as before.
  const [products, categories] = await Promise.all([
    getShopScope().then(scope => prisma.product.findMany({
      where: { isActive: true, AND: pageWhere(scope) },
      select: { slug: true, updatedAt: true },
      orderBy: { updatedAt: 'desc' },
    })).catch(() => []),
    getShopScope().then(scope => prisma.category.findMany({
      where: { OR: [{ products: { none: {} } }, { products: { some: pageWhere(scope) } }] },
      select: { slug: true },
    })).catch(() => []),
  ])

  // With the marketplace on: the shops directory and the store page of every visible shop.
  // With it off there are no such pages, the shops are not read and nothing is added.
  const shopPaths = await getShopScope()
    .then(async scope => shopSitemapPaths(scope.marketplace, scope.marketplace ? (await listPublicShops(scope)).map(s => s.slug) : []))
    .catch(() => [] as string[])
  const shopRoutes: MetadataRoute.Sitemap = shopPaths.map(path => ({
    url: `${BASE}${path}`,
    changeFrequency: 'daily' as const,
    priority: path === '/shops' ? 0.6 : 0.7,
  }))

  // /track-order is disallowed in robots.txt — emitting it from the sitemap
  // is contradictory and Google logs it as a coverage warning. Keep only
  // routes meant to be indexed.
  const staticRoutes: MetadataRoute.Sitemap = [
    { url: BASE,                       lastModified: new Date(), changeFrequency: 'weekly',  priority: 1.0 },
    { url: `${BASE}/products`,         lastModified: new Date(), changeFrequency: 'daily',   priority: 0.9 },
    { url: `${BASE}/deals`,            lastModified: new Date(), changeFrequency: 'daily',   priority: 0.8 },
    { url: `${BASE}/about`,            lastModified: new Date(), changeFrequency: 'monthly', priority: 0.6 },
    { url: `${BASE}/contact`,          lastModified: new Date(), changeFrequency: 'monthly', priority: 0.6 },
    { url: `${BASE}/faq`,              lastModified: new Date(), changeFrequency: 'monthly', priority: 0.6 },
    { url: `${BASE}/privacy`,          lastModified: new Date(), changeFrequency: 'yearly',  priority: 0.3 },
    { url: `${BASE}/terms`,            lastModified: new Date(), changeFrequency: 'yearly',  priority: 0.3 },
    { url: `${BASE}/refund-policy`,    lastModified: new Date(), changeFrequency: 'yearly',  priority: 0.3 },
    { url: `${BASE}/shipping-policy`,    lastModified: new Date(), changeFrequency: 'yearly', priority: 0.3 },
    { url: `${BASE}/cancellation-policy`, lastModified: new Date(), changeFrequency: 'yearly', priority: 0.3 },
  ]

  const categoryRoutes: MetadataRoute.Sitemap = categories.map(c => ({
    url: `${BASE}/products?category=${c.slug}`,
    changeFrequency: 'weekly' as const,
    priority: 0.7,
  }))

  const productRoutes: MetadataRoute.Sitemap = products.map(p => ({
    url: `${BASE}/products/${p.slug}`,
    lastModified: p.updatedAt,
    changeFrequency: 'monthly' as const,
    priority: 0.8,
  }))

  return [...staticRoutes, ...shopRoutes, ...categoryRoutes, ...productRoutes]
}
