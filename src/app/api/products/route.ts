import { after } from 'next/server'
import { settleHappyHour } from '@/lib/happy-hour-settle'
import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getCurrentUser, requireRole } from '@/lib/auth'
import { hasRole } from '@/lib/admin-access'
import type { Prisma } from '@prisma/client'
import { searchProductIds } from '@/lib/product-search'
import { FEATURED_WHERE, getShopScope, listWhere, platformProductWhere, visibleWhere } from '@/lib/catalog/scope'
import { blockFor } from '@/lib/catalog/shop-state'
import { applyBlocks } from '@/lib/catalog/blacklist-store'
import { videoColumnsFor } from '@/lib/video/store'
import { allowedVideoAddress, BAD_VIDEO_ADDRESS } from '@/lib/video/rules.mjs'
import { inOrderOf, rankedIds } from '@/lib/catalog/listing'
import { followedShopIds } from '@/lib/catalog/follows'
import { usesRanking } from '../../../../scripts/catalog/listing-rules.mjs'
import { listSlot, sponsoredTurn } from '@/lib/vendor-orders/sponsored'
import { SLOTS, placeInList } from '../../../../scripts/catalog/sponsored.mjs'
import {
  PUBLIC_PRODUCT_SELECT, PUBLIC_SHOP_SELECT, STAFF_PRODUCT_SELECT, toPublicProduct, publicShop, type ProductRow,
} from '@/lib/catalog/public-product'

export async function GET(req: NextRequest) {
  // Opens a happy hour that is due (throttled; never throws).
  after(() => settleHappyHour(new Date()))
  const { searchParams } = req.nextUrl
  const category   = searchParams.get('category')
  const search     = searchParams.get('search')
  const featured   = searchParams.get('featured')
  const flash      = searchParams.get('flash')      // 'true' = only products with active salePrice
  const status     = searchParams.get('status')     // 'active' | 'draft' | null (null = active only for shop)
  const stock      = searchParams.get('stock')      // 'low' | 'out' | null
  const supplierId = searchParams.get('supplier')
  // Admin mode (drafts, unmasked sale prices, cost price) is only honoured for signed-in staff:
  // the query flag alone must not expose unpublished products.
  const admin      = searchParams.get('admin') === 'true'
    && hasRole((await getCurrentUser().catch(() => null))?.role, 'STAFF')
  const sort       = searchParams.get('sort') ?? 'newest'
  const limit      = parseInt(searchParams.get('limit') ?? '24', 10)
  const page       = parseInt(searchParams.get('page') ?? '1', 10)
  const skip       = (page - 1) * limit
  const slugsParam = searchParams.get('slugs')
  const idsParam   = searchParams.get('ids')        // comma-separated product ids (e.g. coupon edit)

  try {
    const where: Record<string, unknown> = {}
    // Which shops this request may see. Every public branch below takes its filter from it.
    const scope = await getShopScope()

    // Slug lookup (used by Recently Viewed) — bypass other filters
    if (slugsParam) {
      const slugs = slugsParam.split(',').filter(Boolean).slice(0, 12)
      const products = await prisma.product.findMany({
        // Things already held: a shop closed for the day stays in the list.
        where: { slug: { in: slugs }, isActive: true, AND: visibleWhere(scope) },
        select: {
          id: true, name: true, slug: true,
          price: true, salePrice: true, salePriceExpiresAt: true,
          images: true, rating: true, reviewCount: true, brand: true, shopId: true,
          shop: { select: PUBLIC_SHOP_SELECT },
        },
      })
      // This branch hides a sale that has ended, and only that (not one yet to start), as before.
      const now = new Date()
      const normalized = products.map(p => {
        const ended = !!p.salePriceExpiresAt && p.salePriceExpiresAt <= now
        return {
          id: p.id, name: p.name, slug: p.slug,
          price: p.price,
          salePrice: ended ? null : p.salePrice,
          salePriceExpiresAt: ended ? null : p.salePriceExpiresAt,
          images: p.images, rating: p.rating, reviewCount: p.reviewCount, brand: p.brand,
          shop: publicShop(p.shop, scope.marketplace), takingOrders: blockFor(scope, p.shopId) === null,
        }
      })
      return Response.json({ products: normalized })
    }

    // The ranking (`sort=best`, or no sort at all) is honoured only with the marketplace on,
    // and only for a plain browsing list: never in staff mode, for a lookup by ids, or with
    // the stock filter, which keep today's query. With the marketplace off `best` is an unknown
    // sort value like any other, so it means newest. `sort=newest` always means newest.
    // A shopper's `shop=<id or slug>`: one visible shop's products (its store page in the app),
    // in the order asked for, never the ranked feed.
    const shopParam = searchParams.get('shop')
    // `video=1`: only products with a playable video (the app's reels feed), never the ranked feed.
    const videoOnly = searchParams.get('video') === '1'
    const ranked = !admin && !idsParam && !stock && !supplierId && !shopParam && !videoOnly
      && Number.isFinite(limit) && limit > 0
      && usesRanking({ marketplace: scope.marketplace, sort: searchParams.get('sort') })

    // Shop always sees only active; admin can filter by status
    if (admin) {
      if (status === 'active') where.isActive = true
      else if (status === 'draft') where.isActive = false
      else if (status === 'blocked') where.blockedAt = { not: null }
      // else: no filter — show all
    } else {
      where.isActive = true
    }

    if (idsParam)            where.id          = { in: idsParam.split(',').map(s => s.trim()).filter(Boolean).slice(0, 50) }
    if (category)            where.category    = { slug: category }
    // The supplier is private: only staff may filter by it.
    if (supplierId && admin) where.supplierId  = supplierId
    if (stock === 'out')  where.stock = 0
    if (stock === 'low')  Object.assign(where, { trackInventory: true, stock: { gt: 0, lte: 10 } })
    const and: Prisma.ProductWhereInput[] = []
    // Flagged by the sync or picked by the admin: the same rule as the `isFeatured` sent back.
    if (featured === 'true') and.push(FEATURED_WHERE)
    if (flash === 'true') {
      const now = new Date()
      where.salePrice = { not: null }
      and.push(
        { OR: [{ salePriceExpiresAt: null }, { salePriceExpiresAt: { gt: now } }] },
        { OR: [{ salePriceStartsAt:  null }, { salePriceStartsAt:  { lte: now } }] },
      )
    }
    // The shop filter, added to whatever the request asked for. A lookup by ids is of things
    // already held (the cart, a coupon's products), so a closed shop's stay; everything else
    // is a browsing list.
    if (!admin && shopParam) {
      // Open or closed, as its store page shows it; an unknown or hidden shop shows nothing.
      const shop = scope.pageShopIds.length > 0
        ? await prisma.shop.findFirst({ where: { OR: [{ id: shopParam }, { slug: shopParam }], id: { in: scope.pageShopIds } }, select: { id: true } })
        : null
      and.push(shop ? { AND: [visibleWhere(scope), { shopId: shop.id }] } : { id: { in: [] } })
    } else if (!admin) and.push(idsParam ? visibleWhere(scope) : listWhere(scope))
    // Staff mode: the platform's own products (and those with no shop), which is what every
    // admin screen lists, sells and edits. `shop=<id or slug>` shows one shop instead, a
    // seller's included; an unknown shop shows nothing.
    if (admin) {
      if (shopParam) {
        const shop = await prisma.shop.findFirst({ where: { OR: [{ id: shopParam }, { slug: shopParam }] }, select: { id: true } })
        and.push(shop ? { shopId: shop.id } : { id: { in: [] } })
      } else {
        and.push(platformProductWhere(scope))
      }
    }
    if (videoOnly) and.push({ NOT: [{ videoUrl: null }, { videoUrl: '' }] })
    if (and.length) where.AND = and

    // Shoppers get the shared ranked search. The admin product list keeps plain matching, because
    // it must also find drafts, which the storefront search leaves out.
    let matchIds: string[] | null = null
    if (ranked) {
      // The ranked branch below does its own search.
    } else if (search && admin) {
      where.OR = [
        { name:        { contains: search, mode: 'insensitive' } },
        { description: { contains: search, mode: 'insensitive' } },
        { brand:       { contains: search, mode: 'insensitive' } },
        { sku:         { contains: search, mode: 'insensitive' } },
        { tags:        { hasSome: [search] } },
      ]
    } else if (search) {
      matchIds = await searchProductIds(search, { shopIds: scope.listShopIds, noShop: scope.noShop.listable })
      where.id = idsParam
        ? { in: matchIds.filter(id => idsParam.split(',').map(s => s.trim()).includes(id)) }
        : { in: matchIds }
    }

    const orderBy: Record<string, string> =
      sort === 'price-asc'   ? { price:     'asc'  } :
      sort === 'price-desc'  ? { price:     'desc' } :
      sort === 'stock-asc'   ? { stock:     'asc'  } :
      sort === 'stock-desc'  ? { stock:     'desc' } :
      sort === 'name-asc'    ? { name:      'asc'  } :
      sort === 'name-desc'   ? { name:      'desc' } :
      sort === 'rating'      ? { rating:    'desc' } :
                               { createdAt: 'desc' }

    // Columns are named, never the whole row. Staff mode reads the private ones and the supplier on top,
    // and the blacklist: blockedAt and the active block's id and reason, never its private note.
    const select = admin
      ? { ...STAFF_PRODUCT_SELECT, supplier: { select: { id: true, name: true, email: true } }, blockedAt: true, blocks: { where: { liftedAt: null }, select: { id: true, reason: true }, take: 1 } }
      : PUBLIC_PRODUCT_SELECT

    let rawProducts: ProductRow[], total: number
    // `sponsored=1` (a caller that can label them): page 1 of a ranked category or search list also
    // answers `sponsored`, the paid cards whose turn it is, each with `position` (0-based, its place
    // in the list once inserted: 1 is the second card). `products`, `total`, `page` and `totalPages`
    // are exactly what they are without it. Read only when the caller asks.
    let sponsoredRows: { row: ProductRow; position: number }[] | null = null
    if (ranked) {
      // The marketplace's order: in stock first, then the stored score (in a search the match
      // decides before the score). Paging and the total come from the same filter.
      // A signed-in customer's search lifts the shops they follow (cookie or Bearer token);
      // a read that fails costs the lift, not the answer.
      const viewer = search ? await getCurrentUser().catch(() => null) : null
      const followed = viewer ? await followedShopIds(viewer.sub).catch(() => [] as string[]) : undefined
      const list = await rankedIds({
        category: category || undefined,
        featured: featured === 'true',
        flash:    flash === 'true',
        search:   search || undefined,
      }, { scope, page, pageSize: limit, followedShopIds: followed })
      const rows: ProductRow[] = list.ids.length
        ? await prisma.product.findMany({ where: { id: { in: list.ids }, isActive: true, AND: listWhere(scope) }, select })
        : []
      rawProducts = inOrderOf(list.ids, rows)
      total = list.total
      const slot = searchParams.get('sponsored') === '1'
        ? listSlot({ category: category || undefined, search: search || undefined, featured: featured === 'true', flash: flash === 'true', page })
        : null
      if (slot) {
        sponsoredRows = []
        const turn = await sponsoredTurn(slot, { filters: { category: category || undefined }, search: search || undefined, now: new Date(), scope })
        if (turn.length) {
          const placed = placeInList(list.ids, turn.map(t => t.productId as string), SLOTS[slot].positions)
          const ids = [...placed.sponsoredIds]
          const found: ProductRow[] = await prisma.product.findMany({ where: { id: { in: ids }, isActive: true, AND: listWhere(scope) }, select })
          sponsoredRows = inOrderOf(ids, found).map(row => ({ row, position: placed.ids.indexOf(row.id) }))
        }
      }
    } else if (matchIds && !searchParams.get('sort')) {
      // No explicit sort: keep the search's own order (best match first).
      const all: ProductRow[] = await prisma.product.findMany({ where, select })
      const rank = new Map(matchIds.map((id, i) => [id, i]))
      all.sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0))
      total = all.length
      rawProducts = all.slice(skip, skip + limit)
    } else {
      ;[rawProducts, total] = await Promise.all([
        prisma.product.findMany({ where, orderBy, select, take: limit, skip }),
        prisma.product.count({ where }),
      ])
    }

    // Shoppers get the public shape: private keys empty, internal tags dropped, and the sale
    // price hidden when the sale is not currently live (expired OR scheduled for the future).
    // slim=1: lists and cards do not show the description, which is most of the payload.
    // Admin requests with admin=true get the rows as read, so the editor can show what's saved.
    const now = new Date()
    const slim = searchParams.get('slim') === '1'
    const out = admin
      ? rawProducts
      : rawProducts.map(row => toPublicProduct(row, {
          now, slim, maskEndedSale: true, marketplace: scope.marketplace,
          takingOrders: blockFor(scope, (row as { shopId?: string | null }).shopId ?? null) === null,
        }))
    const answer = { products: out, total, page, totalPages: Math.ceil(total / limit) }
    if (sponsoredRows === null) return Response.json(answer)
    const sponsoredCards = sponsoredRows.map(({ row, position }) => ({
      ...toPublicProduct(row, {
        now, slim, maskEndedSale: true, marketplace: scope.marketplace,
        takingOrders: blockFor(scope, (row as { shopId?: string | null }).shopId ?? null) === null,
      }),
      sponsored: true as const, position,
    }))
    return Response.json({ ...answer, sponsored: sponsoredCards })
  } catch {
    return Response.json({ error: 'Failed to fetch products' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const guard = await requireRole('MANAGER')
  if ('error' in guard) return guard.error

  try {
    const body = await req.json()
    const {
      name, slug, description, price, salePrice,
      salePriceStartsAt, salePriceExpiresAt, maxPerCustomerOnSale, isDealOfTheDay,
      costPrice,
      stock, lowStockThreshold, images, categoryId, supplierId,
      tags, isActive, isFeatured, isNew, isTaxable, trackInventory, freeDelivery,
      brand, sku, barcode, weight, length, width, height, videoUrl, boughtTogetherIds,
      kind, planId, postToFacebook,
    } = body

    if (!name || !slug || !description || price == null || !categoryId) {
      return Response.json({ error: 'Missing required fields: name, slug, description, price, categoryId' }, { status: 400 })
    }

    const { variantOptions, variants, bundleComponents, faqs } = body as {
      variantOptions?: { name: string; values: string[] }[]
      variants?: { title: string; sku?: string; price?: number; stock: number; image?: string; options: Record<string, string> }[]
      bundleComponents?: { componentProductId: string; quantity: number }[]
      faqs?: { q: string; a: string }[]
    }
    const isBundle = kind === 'BUNDLE'
    // A SKU starting with DZ- is the Daraz copy's, as SITE_MASTERS_SQL decides for existing rows: the
    // copy keeps that row's price and stock in step. A product made here cannot hold a variant with such
    // a SKU, or the copy would stop updating the Daraz product that SKU belongs to.
    const fromDaraz = typeof sku === 'string' && sku.startsWith('DZ-')
    if (!fromDaraz && variants?.some(v => typeof v?.sku === 'string' && v.sku.startsWith('DZ-'))) {
      return Response.json({ error: 'A variant SKU starting with DZ- belongs to a Daraz product. Give the product a DZ- SKU too, or change the variant SKU.' }, { status: 400 })
    }

    // A product made by hand belongs to the house shop (none before that shop exists).
    const scope = await getShopScope()
    // The video the form holds: playable now, or still being converted (then video_url stays empty).
    // One of ours, or a YouTube / Vimeo link: no other address is stored.
    if (!allowedVideoAddress(videoUrl)) return Response.json({ error: BAD_VIDEO_ADDRESS }, { status: 400 })
    const video = await videoColumnsFor(videoUrl, null)

    // The insert and the blacklist in one transaction: a blocked item created again comes back blocked.
    const product = await prisma.$transaction(async tx => {
      const created = await tx.product.create({
        data: {
          shopId: scope.houseShopId,
          // Made here by staff, not by the Daraz copy: the copy leaves a SITE row alone.
          master: fromDaraz ? 'DARAZ' : 'SITE',
          name, slug, description,
          price:             Number(price),
          salePrice:         salePrice  ? Number(salePrice)  : null,
          costPrice:         costPrice  ? Number(costPrice)  : null,
          stock:             Number(stock ?? 10),
          lowStockThreshold: Number(lowStockThreshold ?? 10),
          images:            Array.isArray(images) ? images : [],
          categoryId,
          supplierId:        supplierId || null,
          tags:              Array.isArray(tags) ? tags : [],
          isActive:          isActive  ?? true,
          isFeatured:        isFeatured ?? false,
          isNew:             isNew      ?? false,
          isTaxable:         isTaxable  ?? false,
          // A bundle's stock is derived from components — never track its own.
          trackInventory:    isBundle ? false : (trackInventory ?? true),
          kind:              kind   || 'PHYSICAL',
          planId:            planId || null,
          freeDelivery:      freeDelivery === true || freeDelivery === 'true',
          brand:             brand    || null,
          sku:               sku      || null,
          barcode:           barcode  || null,
          weight:            weight   ? Number(weight) : null,
          length:            length   ? Number(length) : null,
          width:             width    ? Number(width)  : null,
          height:            height   ? Number(height) : null,
          ...(video ?? {}),
          salePriceStartsAt:    salePriceStartsAt  ? new Date(salePriceStartsAt)  : null,
          salePriceExpiresAt:   salePriceExpiresAt ? new Date(salePriceExpiresAt) : null,
          maxPerCustomerOnSale: maxPerCustomerOnSale ? Number(maxPerCustomerOnSale) : null,
          isDealOfTheDay:       isDealOfTheDay === true || isDealOfTheDay === 'true',
          // Snapshot stock when creating a product that already has a sale price.
          saleInitialStock:     salePrice ? Number(stock ?? 10) : null,
          boughtTogetherIds:    Array.isArray(boughtTogetherIds) ? boughtTogetherIds : [],
          aiFaqJson:            Array.isArray(faqs) && faqs.length ? faqs : undefined,
        },
      })
      await applyBlocks(tx, [created.id])
      return created
    })

    // Only one product can be DOTD at a time. If this one was flagged, clear
    // the flag on any other product.
    if (isDealOfTheDay === true || isDealOfTheDay === 'true') {
      await prisma.product.updateMany({
        where: { isDealOfTheDay: true, NOT: { id: product.id } },
        data:  { isDealOfTheDay: false },
      })
    }

    // Save options + variants if provided
    if (variantOptions?.length) {
      await prisma.productOption.createMany({
        data: variantOptions.map((opt, i) => ({
          productId: product.id, name: opt.name, values: opt.values, position: i,
        })),
      })
    }
    if (variants?.length) {
      await prisma.productVariant.createMany({
        data: variants.map(v => ({
          productId: product.id,
          title:     v.title,
          sku:       v.sku   || null,
          price:     v.price != null ? Number(v.price) : null,
          stock:     Number(v.stock ?? 0),
          image:     v.image || null,
          options:   v.options,
        })),
        skipDuplicates: true,
      })
    }

    // Bundle components — same guards as the PATCH route: no self-reference, no
    // nested bundles. Availability + order-time deduction derive from these.
    if (isBundle && Array.isArray(bundleComponents) && bundleComponents.length) {
      const wanted = bundleComponents.filter(c => c.componentProductId && c.componentProductId !== product.id)
      const kinds = wanted.length
        // A part must be one of the platform's own products: nothing of a seller's is sold here.
        ? await prisma.product.findMany({ where: { id: { in: wanted.map(c => c.componentProductId) }, AND: platformProductWhere(scope) }, select: { id: true, kind: true } })
        : []
      const allowed = new Set(kinds.filter(k => k.kind !== 'BUNDLE').map(k => k.id))
      const rows = wanted
        .filter(c => allowed.has(c.componentProductId))
        .map((c, i) => ({
          bundleProductId:    product.id,
          componentProductId: c.componentProductId,
          quantity:           Math.max(1, Math.floor(Number(c.quantity) || 1)),
          sortOrder:          i,
        }))
      if (rows.length) await prisma.bundleItem.createMany({ data: rows, skipDuplicates: true })
    }

    // ── Auto-post to the linked Facebook Page ───────────────────────────────
    // Fire-and-forget so the admin's "create" response is never blocked or
    // failed by Facebook. Only runs when the form's toggle was on AND the page
    // is configured (the toggle is hidden otherwise). Active products only.
    if (postToFacebook === true && product.isActive) {
      ;(async () => {
        try {
          const { postProductToFacebook } = await import('@/lib/facebook')
          const result = await postProductToFacebook({
            name: product.name, slug: product.slug, description: product.description,
            price: product.price, salePrice: product.salePrice, images: product.images,
          })
          if (!result.ok) console.warn('[products] Facebook post failed (non-fatal):', result.error)
        } catch (e) {
          console.warn('[products] Facebook post threw (non-fatal):', e instanceof Error ? e.message : String(e))
        }
      })()
    }

    return Response.json(product, { status: 201 })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    return Response.json({ error: msg }, { status: 500 })
  }
}
