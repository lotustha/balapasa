import { cache } from 'react'
import { prisma } from '@/lib/prisma'
import { notFound } from 'next/navigation'
import ProductDetailClient from '@/app/(shop)/products/[slug]/ProductDetailClient'
import type { ClientProduct, ClientReview, ClientSlimProduct } from '@/app/(shop)/products/[slug]/types'
import { PUBLIC_CARD_SELECT, PUBLIC_DETAIL_SELECT, toCard, type CardRow } from '@/lib/catalog/public-product'
import { FEATURED_WHERE, listWhere } from '@/lib/catalog/scope'
import { blockFor, canOpen, orderingFor, type ShopScope } from '@/lib/catalog/shop-state'
import { getPublicShop } from '@/lib/catalog/shops'
import { shopSeller, soldByShop } from '@/lib/catalog/shop-face'
import { jsonLdText } from '@/lib/json-ld'
import { offersForPage, offerUnitPrice } from '@/lib/offer-line'
import { getActiveTheme } from '@/lib/theme/server'
import { cleanHtml } from '../../../scripts/daraz/clean-html.mjs'
import { HOUSE_SHOP_SLUG } from '../../../scripts/daraz/catalog-rules.mjs'

// The body of a product page: everything the page did, for the scope it is given.
// The page file beside the route keeps its metadata and its caching.

function stripHtml(html: string) {
  return html.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim()
}

/** One product by slug with the public detail columns; the page's metadata reads it too. */
export const readProduct = cache(async (slug: string) => {
  try {
    return await prisma.product.findUnique({
      where: { slug },
      // The public detail columns; as before, options in their order and only the variants on sale.
      select: {
        ...PUBLIC_DETAIL_SELECT,
        options:  { ...PUBLIC_DETAIL_SELECT.options,  orderBy: { position: 'asc' } },
        variants: { ...PUBLIC_DETAIL_SELECT.variants, where: { isActive: true } },
        // For canOpen only; getProduct takes it off before the row goes anywhere.
        blockedAt: true,
      },
    })
  } catch { return null }
})

// The product, when its page may open. `hidden` is true for a product that exists in a shop
// the public cannot see: the layout beside the page answers 404 for it before anything is
// streamed, and this says the same for safety. The public page is shared cached HTML, so
// it reads no login and has no staff exception (staff look at such a product in the admin).
// `platform` says the description was written here; a seller's is cleaned before it is shown.
// `ordering` is 'not-open' for a seller's product: a fact that does not vary by viewer or by
// the hour, so it may be written into the cached page. A shop closed for the day is not.
async function getProduct(slug: string, scope: ShopScope) {
  const product = await readProduct(slug)
  if (!product) return { product: null, hidden: false, platform: true, ordering: 'open' as const }
  if (!canOpen(scope, product)) return { product: null, hidden: true, platform: true, ordering: 'open' as const }
  // blockedAt never reaches the page's props: the row is passed on without it.
  const { blockedAt: _blocked, ...shown } = product
  const platform = shown.shopId === null || scope.platformShopIds.includes(shown.shopId)
  return { product: shown, hidden: false, platform, ordering: orderingFor(blockFor(scope, shown.shopId)) }
}

/**
 * The body of a product page for one scope. The public page hands it the request's scope;
 * the admin preview (Task 21) hands it another, with `linkBase` so that its links stay in
 * the preview and `preview` so that nothing can be bought there.
 */
export default async function ProductView({ scope, slug, linkBase = '', preview = false }: {
  scope: ShopScope
  slug: string
  linkBase?: string
  preview?: boolean
}) {
  const { product, hidden, platform, ordering } = await getProduct(slug, scope)
  if (hidden) notFound()
  const { STORE_URL: appUrl, STORE_NAME } = await import('@/lib/config')

  // Bundle products derive their availability + contents from their components.
  const { getBundleComponents, bundleAvailability } = await import('@/lib/bundle')
  const bundleComps = product?.kind === 'BUNDLE' ? await getBundleComponents(product.id) : []
  const bundleStock = product?.kind === 'BUNDLE' ? bundleAvailability(bundleComps) : 0

  // The arrangement the layout asks for. Read here only to know whether the Marketplace extras
  // are wanted; the JSON-LD and metadata below do not depend on it.
  const market = (await getActiveTheme()).theme.shell === 'marketplace'
  const card = (row: CardRow) => toCard(row, { marketplace: scope.marketplace, tracked: true, platformShopIds: scope.platformShopIds, orderableShopIds: scope.sellingShopIds })

  // The three related rows are read with the card select and sent as the slim product they
  // always were (no stock, no flags): the same nine fields.
  const slim = (rows: CardRow[]): ClientSlimProduct[] => rows.map(row => {
    const c = toCard(row, { marketplace: scope.marketplace, tracked: false, platformShopIds: scope.platformShopIds, orderableShopIds: scope.sellingShopIds })
    return {
      id: c.id, name: c.name, slug: c.slug, price: c.price, salePrice: c.salePrice ?? null,
      rating: c.rating, reviewCount: c.reviewCount, images: c.images, brand: c.brand,
      // With the marketplace on: the shop line, and no Quick Add on a seller's product.
      ...(c.shop !== undefined ? { shop: c.shop ? { name: c.shop.name, slug: c.shop.slug } : null } : {}),
      ...(c.canOrder === false ? { canOrder: false as const } : {}),
    }
  })

  // The "Sold by" box, with the marketplace on. A product with no shop is the house shop's.
  const soldBy = product && scope.marketplace
    ? soldByShop(await getPublicShop(product.shop?.slug ?? HOUSE_SHOP_SLUG, scope).catch(() => null))
    : null

  // The three related rows are browsing lists: active products of shops that are open.
  const listScope = Promise.resolve(listWhere(scope))

  const [similarRows, shopsChoice, boughtTogether, rawReviews, moreRows, offerRows] = await Promise.all([
    product ? listScope.then(list => prisma.product.findMany({
      where: { categoryId: product.categoryId, id: { not: product.id }, isActive: true, AND: list },
      select: PUBLIC_CARD_SELECT,
      orderBy: { reviewCount: 'desc' }, take: 6,
    })).catch((): CardRow[] => []) : Promise.resolve([] as CardRow[]),

    listScope.then(list => prisma.product.findMany({
      where: { isActive: true, AND: [FEATURED_WHERE, list] },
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

    // "More from <shop>": only in the Marketplace layout with the switch on, for a product of a
    // shop. Up to six of the shop's other products, in the store's ranked order, from the same
    // browsing list as the rows above.
    market && scope.marketplace && product?.shopId
      ? listScope.then(list => prisma.product.findMany({
          where: { shopId: product.shopId, id: { not: product.id }, isActive: true, AND: list },
          select: PUBLIC_CARD_SELECT,
          orderBy: [{ rankScore: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }], take: 6,
        })).catch((): CardRow[] => [])
      : Promise.resolve(null),

    // "Other stores selling this": other platform shops' offers of this product (product_offers).
    // Nothing for a bundle or in the admin preview; an error (the table not pushed yet) is no offers.
    product && product.kind !== 'BUNDLE' && !preview
      ? prisma.productOffer.findMany({
          where:  { productId: product.id, isActive: true, stock: { gt: 0 } },
          select: {
            id: true, productId: true, variantId: true, shopId: true, price: true, salePrice: true, stock: true, isActive: true,
            shop: { select: { name: true, slug: true, logo: true } },
          },
          take: 20,
        }).catch(() => [])
      : Promise.resolve([]),
  ])
  // Only offers the checkout would sell now: switched on, in stock, of an open platform shop that is
  // not the product's own (a product with no shop is the house shop's). The page is cached for 300
  // seconds, so the till checks again.
  const offers = product ? offersForPage(offerRows, product.shopId ?? scope.houseShopId, scope) : []
  const similar = slim(similarRows)
  // The Marketplace extras travel only in that layout, so Classic's page is what it was.
  const marketProps = market ? {
    similarCards: similarRows.map(card),
    ...(moreRows ? { moreFromShop: moreRows.map(card) } : {}),
  } : {}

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
    videoUrl: product.videoUrl, videoPoster: product.videoPoster, weight: product.weight,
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
    // Nothing of the marketplace travels to the browser while it is off.
    ...(scope.marketplace ? { marketplace: true, ...(soldBy ? { shop: soldBy } : {}) } : {}),
    ...(offers.length ? { offers } : {}),
  } : null

  // The product's own offer as it always was; with other stores' offers, an AggregateOffer over all
  // of them (lowest and highest price, how many), so search results can say "from Rs …".
  const ownOffer = product ? {
    '@type': 'Offer', priceCurrency: 'NPR',
    price: product.salePrice ?? product.price,
    highPrice: product.price, lowPrice: product.salePrice ?? product.price,
    availability: (!product.trackInventory || product.stock > 0) ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
    url: `${appUrl}/products/${slug}`,
    // The shop, once the marketplace shows it; the store itself until then.
    seller: shopSeller(soldBy, appUrl, STORE_NAME),
  } : null
  const offerPrices = product ? [product.salePrice ?? product.price, ...offers.map(o => offerUnitPrice(o))] : []
  const offersLd = !ownOffer ? undefined : offers.length === 0 ? ownOffer : {
    '@type': 'AggregateOffer', priceCurrency: 'NPR',
    lowPrice: Math.min(...offerPrices), highPrice: Math.max(...offerPrices),
    offerCount: offers.length + 1,
    offers: [
      ownOffer,
      ...offers.map(o => ({
        '@type': 'Offer', priceCurrency: 'NPR', price: offerUnitPrice(o),
        availability: 'https://schema.org/InStock', url: `${appUrl}/products/${slug}`,
        seller: { '@type': 'Organization', name: o.shop.name, url: `${appUrl}/shop/${o.shop.slug}` },
      })),
    ],
  }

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
    offers: offersLd,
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
      {jsonLd       && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdText(jsonLd) }} />}
      {breadcrumbLd && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdText(breadcrumbLd) }} />}
      {faqLd        && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdText(faqLd) }} />}
      <ProductDetailClient
        initialProduct={clientProduct}
        similar={similar}
        shopsChoice={shopsChoice}
        boughtTogether={boughtTogether}
        reviews={reviews}
        ordering={ordering}
        {...(linkBase ? { linkBase } : {})}
        {...(preview ? { preview: true } : {})}
        {...marketProps}
      />
    </>
  )
}
