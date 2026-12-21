import type { NextRequest } from 'next/server'
import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/prisma'
import { getCurrentUser, requireRole } from '@/lib/auth'
import { hasRole } from '@/lib/admin-access'
import { hasDeliveredPurchase } from '@/lib/review-eligibility'
import { refreshRanksQuietly } from '@/lib/catalog/admin'
import { callerCanOpen, getShopScope, listShopWhere, platformProductWhere } from '@/lib/catalog/scope'
import { blockFor, isPlatformProduct, sellerProductPatch, SELLER_PRODUCT_READ_ONLY } from '@/lib/catalog/shop-state'
import {
  PUBLIC_DETAIL_SELECT, PUBLIC_REVIEWS_SELECT, STAFF_ONLY_SELECT, toPublicDetail, type DetailRow,
} from '@/lib/catalog/public-product'
import { planVariantWrites } from '@/lib/admin/variant-edit'
import { removeIfUnused, videoColumnsFor, VIDEO_ROW_SELECT } from '@/lib/video/store'
import { allowedVideoAddress, BAD_VIDEO_ADDRESS } from '@/lib/video/rules.mjs'
import { staffPatchMaster } from '@/lib/catalog/staff-sku'

/** A variant as the admin form sends it. `id` is the saved row's, when it has one. */
type VariantBody = {
  id?: string | null; title: string; sku?: string | null; price?: number | null
  stock?: number; image?: string | null; options: Record<string, string>
}

export async function GET(_req: NextRequest, ctx: RouteContext<'/api/products/[id]'>) {
  const { id } = await ctx.params
  try {
    // The app opens products from links (banner slides, notifications) that carry the slug the
    // website uses, so a value that is no product's id is tried as a slug. Same gate either way.
    const product = await prisma.product.findUnique({
      where: { id },
      select: { ...PUBLIC_DETAIL_SELECT, reviews: PUBLIC_REVIEWS_SELECT, blockedAt: true, reviewState: true },
    }) ?? await prisma.product.findUnique({
      where: { slug: id },
      select: { ...PUBLIC_DETAIL_SELECT, reviews: PUBLIC_REVIEWS_SELECT, blockedAt: true, reviewState: true },
    })
    if (!product) return Response.json({ error: 'Not found' }, { status: 404 })
    // One load for the whole answer: a route handler has no per-request cache.
    const scope = await getShopScope()
    // A product of a shop the public cannot see is answered like a missing one. Staff get it.
    if (!(await callerCanOpen(product, scope))) return Response.json({ error: 'Product not found' }, { status: 404 })
    // blockedAt is for the gate only: everything below answers from `shown`, which has no such key.
    const { blockedAt: _blocked, reviewState: _review, ...shown } = product
    // canReview: logged-in (bearer/cookie) customer who has had an order for this
    // product delivered. Lets the mobile app gate the rating UI from one call.
    const me = await getCurrentUser().catch(() => null)
    const canReview = me ? await hasDeliveredPurchase(me.sub, shown.id) : false

    // Bundle components — BundleItem has no Prisma relation to Product (scalar
    // FK only), so resolve names/images/prices with a manual join. Lets the
    // admin edit form prefill the "Bundle contents" picker in one call.
    let bundleComponents: {
      componentProductId: string; quantity: number
      name: string; image: string | null; price: number
    }[] = []
    if (shown.kind === 'BUNDLE') {
      const items = await prisma.bundleItem.findMany({
        where: { bundleProductId: shown.id },
        orderBy: { sortOrder: 'asc' },
      })
      if (items.length) {
        // Staff see every part (the edit form fills its picker from this); a customer sees
        // the parts that are in a shop open for browsing.
        const everyPart = hasRole(me?.role, 'STAFF')
        const comps = await prisma.product.findMany({
          where: {
            id: { in: items.map(i => i.componentProductId) },
            ...(everyPart ? {} : { AND: listShopWhere(scope) }),
          },
          select: { id: true, name: true, images: true, price: true, salePrice: true },
        })
        const byId = new Map(comps.map(c => [c.id, c]))
        bundleComponents = items
          .filter(i => byId.has(i.componentProductId))
          .map(i => {
            const c = byId.get(i.componentProductId)!
            return {
              componentProductId: i.componentProductId,
              quantity: i.quantity,
              name:  c.name,
              image: c.images?.[0] ?? null,
              price: c.salePrice ?? c.price,
            }
          })
      }
    }

    // The cost price, the supplier and the other private columns are for staff only (the admin
    // edit form reads them from here): a second read that a customer's request never makes.
    const staff = hasRole(me?.role, 'STAFF')
    const staffOnly = staff
      // videoPending, videoStatus: a video still being converted, which the edit form shows and keeps.
      ? await prisma.product.findUnique({ where: { id: shown.id }, select: { ...STAFF_ONLY_SELECT, supplier: true, videoPending: true, videoStatus: true } })
      : null
    const row: DetailRow = { ...shown, ...staffOnly }
    const takingOrders = blockFor(scope, shown.shopId) === null
    return Response.json(toPublicDetail(row, { takingOrders, staff, canReview, bundleComponents, route: 'id', marketplace: scope.marketplace }))
  } catch {
    return Response.json({ error: 'Failed to fetch product' }, { status: 500 })
  }
}

export async function PATCH(req: NextRequest, ctx: RouteContext<'/api/products/[id]'>) {
  const guard = await requireRole('MANAGER')
  if ('error' in guard) return guard.error

  const { id } = await ctx.params
  try {
    const body = await req.json()

    // Whose product is this. A product copied from a seller's Daraz shop is the seller's to
    // change, on Daraz: here it takes one thing only, the admin's own "featured" pick.
    const scope = await getShopScope()
    const owner = await prisma.product.findUnique({
      where: { id }, select: { shopId: true, sku: true, darazItemId: true, variants: { select: { sku: true } } },
    })
    if (!owner) return Response.json({ error: 'Product not found' }, { status: 404 })
    const isAdmin = hasRole(guard.user.role, 'ADMIN')
    if (!isPlatformProduct(scope, owner.shopId)) {
      const patch = sellerProductPatch(body, isAdmin)
      if ('error' in patch) return Response.json({ error: patch.error }, { status: patch.status })
      const updated = await prisma.product.update({ where: { id }, data: patch.data })
      // The admin's pick is ten points of the product's score.
      await refreshRanksQuietly()
      // Featuring changes home sections and lists everywhere, not this one page.
      revalidatePath('/', 'layout')
      return Response.json(updated)
    }
    if (body?.featuredByAdmin !== undefined && (!isAdmin || typeof body.featuredByAdmin !== 'boolean')) {
      return Response.json(
        isAdmin ? { error: 'featuredByAdmin must be true or false' } : { error: 'Only an admin can feature a product' },
        { status: isAdmin ? 400 : 403 },
      )
    }

    const {
      name, slug, description, price, salePrice,
      salePriceStartsAt, salePriceExpiresAt, maxPerCustomerOnSale, isDealOfTheDay,
      costPrice,
      stock, lowStockThreshold, images, categoryId, supplierId,
      tags, isActive, isFeatured, isNew, isTaxable, trackInventory, freeDelivery,
      brand, sku, barcode, weight, length, width, height, boughtTogetherIds,
      kind, planId,
      variantOptions, variants, bundleComponents, faqs,
    } = body as Record<string, unknown> & {
      variantOptions?: { name: string; values: string[] }[]
      variants?: VariantBody[]
      bundleComponents?: { componentProductId: string; quantity: number }[]
      faqs?: { q: string; a: string }[]
    }

    const data: Record<string, unknown> = {}
    if (name              !== undefined) data.name              = name
    if (slug              !== undefined) data.slug              = slug
    if (description       !== undefined) data.description       = description
    if (price             !== undefined) data.price             = Number(price)
    if (salePrice         !== undefined) data.salePrice         = salePrice  ? Number(salePrice)  : null
    if (salePriceStartsAt  !== undefined) data.salePriceStartsAt  = salePriceStartsAt  ? new Date(salePriceStartsAt as string)  : null
    if (salePriceExpiresAt !== undefined) data.salePriceExpiresAt = salePriceExpiresAt ? new Date(salePriceExpiresAt as string) : null
    if (maxPerCustomerOnSale !== undefined) data.maxPerCustomerOnSale = maxPerCustomerOnSale ? Number(maxPerCustomerOnSale) : null
    if (isDealOfTheDay    !== undefined) data.isDealOfTheDay    = isDealOfTheDay === true || isDealOfTheDay === 'true'
    if (costPrice         !== undefined) data.costPrice         = costPrice  ? Number(costPrice)  : null
    if (stock             !== undefined) data.stock             = Number(stock)
    if (lowStockThreshold !== undefined) data.lowStockThreshold = Number(lowStockThreshold)
    if (images            !== undefined) data.images            = images
    if (categoryId        !== undefined) data.categoryId        = categoryId
    if (supplierId        !== undefined) data.supplierId        = supplierId || null
    if (tags              !== undefined) data.tags              = tags
    if (isActive          !== undefined) data.isActive          = isActive
    if (isFeatured        !== undefined) data.isFeatured        = isFeatured
    if (isNew             !== undefined) data.isNew             = isNew
    if (isTaxable         !== undefined) data.isTaxable         = isTaxable
    if (trackInventory    !== undefined) data.trackInventory    = trackInventory
    if (freeDelivery      !== undefined) data.freeDelivery      = freeDelivery === true || freeDelivery === 'true'
    if (brand             !== undefined) data.brand             = brand   || null
    if (sku               !== undefined) data.sku               = sku     || null
    if (barcode           !== undefined) data.barcode           = barcode || null
    // Who owns the row follows its SKU, as the staff POST decides it: a SKU changed to DZ- makes it
    // the Daraz copy's, one changed away from DZ- makes it this site's (staff-sku.ts). A product made
    // here cannot hold a DZ- variant SKU.
    const owned = staffPatchMaster(
      { sku: owner.sku, darazItemId: owner.darazItemId, variantSkus: owner.variants.map(v => v.sku) },
      { sku, variantSkus: Array.isArray(variants) ? variants.map(v => v?.sku) : undefined },
    )
    if (!owned.ok) return Response.json({ error: owned.error }, { status: 400 })
    if (owned.master) data.master = owned.master
    if (weight            !== undefined) data.weight            = weight  ? Number(weight) : null
    if (length            !== undefined) data.length            = length  ? Number(length) : null
    if (width             !== undefined) data.width             = width   ? Number(width)  : null
    if (height            !== undefined) data.height            = height  ? Number(height) : null
    if (boughtTogetherIds !== undefined) data.boughtTogetherIds = Array.isArray(boughtTogetherIds) ? boughtTogetherIds : []
    if (kind   !== undefined) data.kind   = kind
    if (planId !== undefined) data.planId = planId || null
    // Editable SEO FAQ → aiFaqJson (admin form can now edit, not just AI-generate).
    if (faqs   !== undefined) data.aiFaqJson = Array.isArray(faqs) ? faqs : null
    if (body.featuredByAdmin !== undefined) data.featuredByAdmin = body.featuredByAdmin
    // The video. This route used to drop `videoUrl`, so a video added on the edit page was never
    // saved. Nothing is written when the form left it as it was: `videoUrlWas` is the address the
    // form was opened with, so a form that did not touch the video cannot clear one the Daraz
    // run attached meanwhile. A changed video is one of ours or a YouTube / Vimeo link, nothing else.
    let replacedVideo: string | null = null
    if (body.videoUrl !== undefined) {
      const current = await prisma.product.findUnique({ where: { id }, select: VIDEO_ROW_SELECT })
      const columns = await videoColumnsFor(body.videoUrl, current, body.videoUrlWas)
      if (columns) {
        if (!allowedVideoAddress(body.videoUrl)) return Response.json({ error: BAD_VIDEO_ADDRESS }, { status: 400 })
        Object.assign(data, columns)
        replacedVideo = current?.videoUrl || current?.videoPending || null
      }
    }

    // If the body includes variant fields, treat them as the full desired state. Options are
    // replaced wholesale; variant rows are updated in place (see below).
    const replaceVariants = variants !== undefined
    const replaceOptions  = variantOptions !== undefined

    const product = await prisma.$transaction(async tx => {
      // Snapshot stock when the sale transitions from inactive → active so the
      // "% claimed" bar has a baseline. Clear the snapshot when sale ends.
      const existing = await tx.product.findUnique({
        where: { id },
        select: { salePrice: true, saleInitialStock: true, stock: true, kind: true },
      })
      // A bundle's availability is derived from its components, so its own stock
      // is never tracked — force it off whenever the product is (or becomes) a bundle.
      const effectiveKind = (data.kind as string | undefined) ?? existing?.kind
      if (effectiveKind === 'BUNDLE') data.trackInventory = false
      if (existing) {
        const becomingActive = data.salePrice !== undefined && data.salePrice !== null && existing.salePrice == null
        const becomingInactive = data.salePrice !== undefined && data.salePrice === null && existing.salePrice != null
        if (becomingActive && existing.saleInitialStock == null) {
          data.saleInitialStock = (data.stock as number | undefined) ?? existing.stock
        }
        if (becomingInactive) {
          data.saleInitialStock = null
        }
      }

      const updated = await tx.product.update({ where: { id }, data })

      // Only one product can be DOTD at a time.
      if (data.isDealOfTheDay === true) {
        await tx.product.updateMany({
          where: { isDealOfTheDay: true, NOT: { id } },
          data:  { isDealOfTheDay: false },
        })
      }

      if (replaceOptions) {
        await tx.productOption.deleteMany({ where: { productId: id } })
        if (Array.isArray(variantOptions) && variantOptions.length) {
          await tx.productOption.createMany({
            data: variantOptions.map((opt, i) => ({
              productId: id, name: opt.name, values: opt.values, position: i,
            })),
          })
        }
      }

      if (replaceVariants) {
        // Rows are kept in place (matched by id, else by SKU) so a variant keeps its Daraz ids,
        // its picture and its active flag. Only active rows the admin removed are deleted;
        // a hidden row that was not sent is left alone.
        const saved = await tx.productVariant.findMany({
          where: { productId: id }, select: { id: true, sku: true, isActive: true },
        })
        const plan = planVariantWrites(saved, Array.isArray(variants) ? variants : [])
        const fields = (v: Omit<VariantBody, 'id'>) => ({
          title:   v.title,
          sku:     v.sku   || null,
          price:   v.price != null ? Number(v.price) : null,
          stock:   Number(v.stock ?? 0),
          image:   v.image || null,
          options: v.options,
        })
        // Deletes first: a SKU freed by a removed row can then be re-used.
        if (plan.deleteIds.length) {
          await tx.productVariant.deleteMany({ where: { productId: id, id: { in: plan.deleteIds } } })
        }
        for (const v of plan.update) {
          await tx.productVariant.update({ where: { id: v.id }, data: fields(v) })
        }
        if (plan.create.length) {
          await tx.productVariant.createMany({ data: plan.create.map(v => ({ productId: id, ...fields(v) })) })
        }
      }

      // Bundle components — wholesale replace (admin form sends the full list).
      // Guards: drop self-references and nested bundles so a bundle can never
      // deduct itself or another kit recursively.
      if (effectiveKind === 'BUNDLE' && bundleComponents !== undefined) {
        await tx.bundleItem.deleteMany({ where: { bundleProductId: id } })
        const wanted = (bundleComponents ?? []).filter(c => c.componentProductId && c.componentProductId !== id)
        const kinds = wanted.length
          // A part must be one of the platform's own products: nothing of a seller's is sold here.
          ? await tx.product.findMany({ where: { id: { in: wanted.map(c => c.componentProductId) }, AND: platformProductWhere(scope) }, select: { id: true, kind: true } })
          : []
        const allowed = new Set(kinds.filter(k => k.kind !== 'BUNDLE').map(k => k.id))
        const rows = wanted
          .filter(c => allowed.has(c.componentProductId))
          .map((c, i) => ({
            bundleProductId:    id,
            componentProductId: c.componentProductId,
            quantity:           Math.max(1, Math.floor(Number(c.quantity) || 1)),
            sortOrder:          i,
          }))
        if (rows.length) await tx.bundleItem.createMany({ data: rows, skipDuplicates: true })
      }

      return updated
    })

    // The product page is cached; rebuild it so the change shows immediately.
    revalidatePath(`/products/${product.slug}`)
    if (data.featuredByAdmin !== undefined) {
      await refreshRanksQuietly()
      revalidatePath('/', 'layout')
    }
    // The video the product had: deleted only when this product's own video upload made it and
    // nothing else uses it. A video from the media library stays in the library, as pictures do.
    if (replacedVideo) await removeIfUnused(replacedVideo, id)
    return Response.json(product)
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    return Response.json({ error: msg }, { status: 500 })
  }
}

export async function DELETE(_req: NextRequest, ctx: RouteContext<'/api/products/[id]'>) {
  const guard = await requireRole('MANAGER')
  if ('error' in guard) return guard.error

  const { id } = await ctx.params
  try {
    // A seller's product is not deleted from here: the next copy of their Daraz shop would
    // only bring it back. (A product that does not exist falls through to today's answer.)
    const owner = await prisma.product.findUnique({ where: { id }, select: { shopId: true } })
    if (owner && !isPlatformProduct(await getShopScope(), owner.shopId)) {
      return Response.json({ error: SELLER_PRODUCT_READ_ONLY }, { status: 409 })
    }
    // Hard delete — OrderItem.productId has no FK constraint and snapshots name/image,
    // so order history survives. Cascade child rows that have RESTRICT FKs.
    await prisma.$transaction([
      prisma.review.deleteMany({         where: { productId: id } }),
      prisma.wishlistItem.deleteMany({   where: { productId: id } }),
      prisma.inventoryLog.deleteMany({   where: { productId: id } }),
      prisma.productVariant.deleteMany({ where: { productId: id } }),
      prisma.productOption.deleteMany({  where: { productId: id } }),
      // Remove this product both AS a bundle and as a component of other bundles.
      prisma.bundleItem.deleteMany({     where: { OR: [{ bundleProductId: id }, { componentProductId: id }] } }),
      prisma.product.delete({            where: { id } }),
    ])
    // Image files on disk are kept so historical order receipts continue to render.
    return Response.json({ success: true })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    return Response.json({ error: msg }, { status: 500 })
  }
}
