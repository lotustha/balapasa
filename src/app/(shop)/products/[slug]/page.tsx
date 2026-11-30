import type { Metadata } from 'next'
import ProductView, { readProduct } from '@/components/shop/ProductView'
import { getShopScope } from '@/lib/catalog/scope'
import { canOpen } from '@/lib/catalog/shop-state'

// Product pages are built on first visit and reused for five minutes, so price and stock are
// never more than five minutes old. Saving a product in admin rebuilds its page at once.
export const revalidate = 300

// Without this a [slug] page is rebuilt on every single visit. An empty list means "build
// none ahead of time, cache each one when it is first asked for".
export async function generateStaticParams() { return [] }

type PageProps = { params: Promise<{ slug: string }> }

function stripHtml(html: string) {
  return html.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim()
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params
  // A product the public may not open has no metadata of its own, like one that does not exist.
  const found = await readProduct(slug)
  const product = found && canOpen(await getShopScope(), found) ? found : null
  const { getSiteSettings } = await import('@/lib/site-settings')
  const { siteName, storeUrl: appUrl } = await getSiteSettings()
  if (!product) return { title: 'Product Not Found', description: 'The product you are looking for does not exist.' }

  const desc  = stripHtml(product.description).slice(0, 160)
  const image = product.images[0] ?? null
  const url   = `${appUrl}/products/${slug}`
  // Title is just the product name — root layout template appends "| {siteName}"
  const ogTitle = `${product.name} | ${siteName}`

  return {
    title: product.name,
    description: desc,
    keywords: [...product.tags.filter(t => !t.startsWith('_')), product.brand ?? '', product.category.name, 'buy online', siteName, 'online shopping'].filter(Boolean).join(', '),
    alternates: { canonical: url },
    openGraph: { title: ogTitle, description: desc, url, siteName, type: 'website', images: image ? [{ url: image, width: 800, height: 800, alt: product.name }] : [], locale: 'en_US' },
    twitter: { card: 'summary_large_image', title: ogTitle, description: desc, images: image ? [image] : [] },
  }
}

// The body lives in ProductView, so that the admin preview can render it for another scope.
export default async function ProductDetailPage({ params }: PageProps) {
  const { slug } = await params
  const scope = await getShopScope()
  return <ProductView scope={scope} slug={slug} />
}
