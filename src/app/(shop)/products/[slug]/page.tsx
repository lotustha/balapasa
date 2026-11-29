import { cache } from 'react'
import { prisma } from '@/lib/prisma'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import ProductDetailClient from './ProductDetailClient'
import type { ClientProduct, ClientReview, ClientSlimProduct } from './types'
import { PUBLIC_CARD_SELECT, PUBLIC_DETAIL_SELECT, toCard, type CardRow } from '@/lib/catalog/public-product'
import { getShopScope, listWhere } from '@/lib/catalog/scope'
import { blockFor, canOpen, orderingFor } from '@/lib/catalog/shop-state'
import { cleanHtml } from '../../../../../scripts/daraz/clean-html.mjs'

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

const readProduct = cache(async (slug: string) => {
  try {
    return await prisma.product.findUnique({
      where: { slug },
      // The public detail columns; as before, options in their order and only the variants on sale.
      select: {
        ...PUBLIC_DETAIL_SELECT,
        options:  { ...PUBLIC_DETAIL_SELECT.options,  orderBy: { position: 'asc' } },
        variants: { ...PUBLIC_DETAIL_SELECT.variants, where: { isActive: true } },
      },
    })
  } catch { return null }
})

// The product, when its page may open. `hidden` is true for a product that exists in a shop
// the public cannot see: the layout beside this file answers 404 for it before anything is
// streamed, and the page says the same for safety. This page is shared cached HTML, so
// it reads no login and has no staff exception (staff look at such a product in the admin).
// `platform` says the description was written here; a seller's is cleaned before it is shown.
// `ordering` is 'not-open' for a seller's product: a fact that does not vary by viewer or by
// the hour, so it may be written into the cached page. A shop closed for the day is not.
const getProduct = cache(async (slug: string) => {
  const product = await readProduct(slug)
  if (!product) return { product: null, hidden: false, platform: true, ordering: 'open' as const }
  const scope = await getShopScope()
  if (!canOpen(scope, product)) return { product: null, hidden: true, platform: true, ordering: 'open' as const }
  const platform = product.shopId === null || scope.platformShopIds.includes(product.shopId)
  return { product, hidden: false, platform, ordering: orderingFor(blockFor(scope, product.shopId)) }
})

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params
  const { product } = await getProduct(slug)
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

export default async function ProductDetailPage({ params }: PageProps) {
  const { slug } = await params
  const { product, hidden, platform, ordering } = await getProduct(slug)
  if (hidden) notFound()
  const { STORE_URL: appUrl, STORE_NAME } = await import('@/lib/config')

  // Bundle products derive their availability + contents from their components.
  const { getBundleComponents, bundleAvailability } = await import('@/lib/bundle')
  const bundleComps = product?.kind === 'BUNDLE' ? await getBundleComponents(product.id) : []
  const bundleStock = product?.kind === 'BUNDLE' ? bundleAvailability(bundleComps) : 0

  // The three related rows are read with the card select and sent as the slim product they
  // always were (no stock, no flags): the same nine fields.
  const slim = (rows: CardRow[]): ClientSlimProduct[] => rows.map(row => {
    const c = toCard(row, { marketplace: false, tracked: false })
    return {
      id: c.id, name: c.name, slug: c.slug, price: c.price, salePrice: c.salePrice ?? null,
      rating: c.rating, reviewCount: c.reviewCount, images: c.images, brand: c.brand,
    }
  })

  // The three related rows are browsing lists: active products of shops that are open.
  const listScope = getShopScope().then(listWhere)

  const [similar, shopsChoice, boughtTogether, rawReviews] = await Promise.all([
    product ? listScope.then(list => prisma.product.findMany({
      where: { categoryId: product.categoryId, id: { not: product.id }, isActive: true, AND: list },
      select: PUBLIC_CARD_SELECT,
      orderBy: { reviewCount: 'desc' }, take: 6,
    })).then(slim).catch(() => []) : Promise.resolve([]),

    listScope.then(list => prisma.product.findMany({
      where: { isFeatured: true, isActive: true, AND: list },
      select: PUBLIC_CARD_SELECT,
      take: 2,
    })).then(slim).catch(() => []),

    product?.boughtTogetherIds?.length
      ? listScope.then(list => prisma.product.findMany({
          where: { id: { in: product.boughtTogetherIds }, isActive: true, AND: list },
          select: PUBLIC_CARD_SELECT,
        })).then(slim).catch(() => [])
      : Promise.resolve([]),

    product ? prisma.review.findMany({
      where: { productId: product.id },
      include: { user: { select: { name: true, avatar: true } } },
      orderBy: { createdAt: 'desc' }, take: 30,
    }).catch(() => []) : Promise.resolve([]),
  ])

  // Serialize — no Date objects to client components
  const clientProduct: ClientProduct | null = product ? {
    id: product.id, name: product.name, slug: product.slug,
    // A seller's description came from their Daraz shop: it is cleaned here, on the server,
    // before it can reach dangerouslySetInnerHTML. The platform's own is passed as written.
    description: platform ? product.description : cleanHtml(product.description), price: product.price,
    // For a bundle, `stock` is the derived availability so the existing
    // out-of-stock / add-to-cart gating works unchanged.
    salePrice: product.salePrice, stock: product.kind === 'BUNDLE' ? bundleStock : product.stock,
    // A bundle's availability is derived from its parts, so it always counts as tracked.
    trackInventory: product.kind === 'BUNDLE' ? true : product.trackInventory,
    images: product.images, brand: product.brand, sku: product.sku,
    rating: product.rating, reviewCount: product.reviewCount,
    isNew: product.isNew, isTaxable: product.isTaxable,
    videoUrl: product.videoUrl, weight: product.weight,
    length: product.length, width: product.width, height: product.height,
    faqs: Array.isArray(product.aiFaqJson)
      ? (product.aiFaqJson as unknown as Array<{ q: string; a: string }>)
          .filter(f => f && typeof f.q === 'string' && typeof f.a === 'string')
      : null,
    salePriceStartsAt:  product.salePriceStartsAt  ? product.salePriceStartsAt.toISOString()  : null,
    salePriceExpiresAt: product.salePriceExpiresAt ? product.salePriceExpiresAt.toISOString() : null,
    saleInitialStock:     product.saleInitialStock,
    maxPerCustomerOnSale: product.maxPerCustomerOnSale,
    isDealOfTheDay:       product.isDealOfTheDay,
    // Internal tags (prefixed with "_", e.g. the import-provenance marker) are
    // for ops/rollback only — never expose them to the client or SEO.
    tags: product.tags.filter(t => !t.startsWith('_')),
    kind:   product.kind,
    planId: product.planId,
    plan: product.plan ? {
      id: product.plan.id, name: product.plan.name, description: product.plan.description,
      image: product.plan.image, amount: product.plan.amount, interval: product.plan.interval,
      intervalCount: product.plan.intervalCount, trialDays: product.plan.trialDays,
    } : null,
    category: { id: product.category.id, name: product.category.name, slug: product.category.slug, color: product.category.color, icon: product.category.icon, image: product.category.image },
    options: product.options.map(o => ({ id: o.id, name: o.name, values: o.values, position: o.position })),
    variants: product.variants.map(v => ({ id: v.id, title: v.title, price: v.price, stock: v.stock, image: v.image, options: v.options as Record<string, string>, sku: v.sku })),
    bundleComponents: product.kind === 'BUNDLE'
      ? bundleComps.map(c => ({
          id: c.componentProductId, name: c.name, slug: c.slug,
          price: c.price, salePrice: c.salePrice, image: c.image, quantity: c.quantity,
          inStock: !c.missing && c.isActive && (!c.trackInventory || c.stock >= c.quantity),
        }))
      : null,
  } : null

  const reviews: ClientReview[] = rawReviews.map(r => ({
    id: r.id, rating: r.rating, comment: r.comment,
    createdAt: r.createdAt.toISOString(),
    user: { name: r.user?.name ?? r.authorName, avatar: r.user?.avatar ?? null },
    source: r.source, variant: r.variant, images: r.images,
  }))

  const jsonLd = product ? {
    '@context': 'https://schema.org/', '@type': 'Product',
    name: product.name, description: stripHtml(product.description),
    image: product.images, sku: product.sku ?? undefined,
    brand: product.brand ? { '@type': 'Brand', name: product.brand } : undefined,
    category: product.category.name, url: `${appUrl}/products/${slug}`,
    offers: {
      '@type': 'Offer', priceCurrency: 'NPR',
      price: product.salePrice ?? product.price,
      highPrice: product.price, lowPrice: product.salePrice ?? product.price,
      availability: (!product.trackInventory || product.stock > 0) ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
      url: `${appUrl}/products/${slug}`,
      seller: { '@type': 'Organization', name: STORE_NAME, url: appUrl },
    },
    ...(product.reviewCount > 0 && { aggregateRating: { '@type': 'AggregateRating', ratingValue: product.rating, reviewCount: product.reviewCount, bestRating: 5, worstRating: 1 } }),
    // Written reviews, so search results can show them under the product.
    ...(reviews.some(r => r.comment) && { review: reviews.filter(r => r.comment).slice(0, 5).map(r => ({
      '@type': 'Review', datePublished: r.createdAt.slice(0, 10), reviewBody: r.comment,
      author: { '@type': 'Person', name: r.user.name ?? 'Customer' },
      reviewRating: { '@type': 'Rating', ratingValue: r.rating, bestRating: 5, worstRating: 1 },
    })) }),
  } : null

  // FAQPage JSON-LD — eligible for Google rich snippets if 2+ Q&A pairs exist.
  const faqs = Array.isArray(product?.aiFaqJson)
    ? (product.aiFaqJson as unknown as Array<{ q: string; a: string }>)
        .filter(f => f && typeof f.q === 'string' && typeof f.a === 'string')
    : []
  const faqLd = faqs.length >= 2 ? {
    '@context': 'https://schema.org',
    '@type':    'FAQPage',
    mainEntity: faqs.map(f => ({
      '@type':          'Question',
      name:             f.q,
      acceptedAnswer:   { '@type': 'Answer', text: f.a },
    })),
  } : null

  // BreadcrumbList helps Google show breadcrumb trails directly in search
  // results instead of the raw URL.
  const breadcrumbLd = product ? {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home',     item: appUrl },
      { '@type': 'ListItem', position: 2, name: 'Products', item: `${appUrl}/products` },
      { '@type': 'ListItem', position: 3, name: product.category.name, item: `${appUrl}/products?category=${product.category.slug}` },
      { '@type': 'ListItem', position: 4, name: product.name, item: `${appUrl}/products/${slug}` },
    ],
  } : null

  return (
    <>
      {jsonLd       && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />}
      {breadcrumbLd && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbLd) }} />}
      {faqLd        && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqLd) }} />}
      <ProductDetailClient
        initialProduct={clientProduct}
        similar={similar}
        shopsChoice={shopsChoice}
        boughtTogether={boughtTogether}
        reviews={reviews}
        ordering={ordering}
      />
    </>
  )
}
