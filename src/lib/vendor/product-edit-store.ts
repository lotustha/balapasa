// A seller's own products in the database: create, change, delete and read one, for the vendor
// routes under /api/vendor/products. The rules (what may be written, what waits for review) are
// the pure functions in product-edit.ts; this file reads and writes, one transaction per write.
//
// The routes gate first (requireVendor('catalog.edit', shopId), then requireShopFeature with
// products.edit) and hand over the shop they checked. Every write here then locks that shop's row,
// finds the product under that shop only, and builds its write one named column at a time from
// what readProductInput and the plan* functions handed back: the body is never spread.
import 'server-only'
import { randomUUID } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { applyBlocks } from '@/lib/catalog/blacklist-store'
import { shopFeatures } from '@/lib/vendor/features-store'
import { isTimeout } from '@/lib/vendor/price-save.mjs'
import { planVariantWrites } from '@/lib/admin/variant-edit'
import { removeIfUnused, videoColumnsFor, VIDEO_ROW_SELECT, type VideoColumns } from '@/lib/video/store'
import { allowedVideoAddress, BAD_VIDEO_ADDRESS } from '@/lib/video/rules.mjs'
import { cleanSellerHtml } from '../../../scripts/daraz/clean-html.mjs'
import {
  PRODUCT_LIMITS, REVIEWED_FIELDS, cleanedDescription, clearsReviewNote, hasPendingEdit, newSku, planCreate, planUpdate, publishesWithoutReview,
  readPendingEdit, readProductInput, salePriceProblem, sellerProductState, slugFor, variantSku,
  type SellerOption, type SellerProductInput, type SellerVariant,
} from '@/lib/vendor/product-edit'

type Tx = Prisma.TransactionClient

// `field` names the refused field when the rules refused one (readProductInput), so the form can say it there.
export type SellerWriteResult = { ok: true; id: string; waiting: boolean } | { ok: false; status: 400; error: string; field?: string } | { ok: false; status: 404 | 409; error: string }
export type SellerDeleteResult = { ok: true } | { ok: false; status: 404 | 409; error: string }

const NOT_FOUND = 'Not found'
const DARAZ_PRODUCT = 'This product comes from your Daraz shop. Change it on Daraz.'
const HAS_ORDERS = 'This product has orders. Hide it instead.'
const BLOCKED_PRODUCT = 'Bala Pasa has hidden this product. It cannot be deleted.'
const NO_CATEGORY = 'Choose a category'
const NO_UNIQUE_CODE = 'This product could not be given a unique code. Try again.'
const SHOP_BUSY = 'This shop is being saved by someone else. Try again in a moment.'
const SALE_ENDS_FIRST = 'The sale must end after it starts'
const limitReached = (limit: number) => `This shop has ${limit.toLocaleString('en-US')} products, the most it can have. Delete one to add another.`

/** How many times a create makes a new slug and SKU after a unique clash, before it answers 409. */
const CREATE_TRIES = 3
/** How long a write waits for the shop's row and its own statements before it gives up whole. */
const WRITE_TIMEOUT_MS = 15_000

/** A refusal decided inside a transaction: thrown so the transaction rolls back, answered as is. */
class Refused extends Error {
  status: 400 | 404 | 409
  constructor(status: 400 | 404 | 409, message: string) {
    super(message)
    this.status = status
  }
}

const isUniqueClash = (e: unknown) => (e as { code?: string } | null)?.code === 'P2002'

/**
 * The shop's row, locked for the rest of the transaction, with its product limit. FOR NO KEY
 * UPDATE, as features-store.ts takes it: two saves of one shop go one after the other (so two
 * creates cannot both pass the limit), and writes that only point at the shop do not wait.
 */
async function lockShopRow(tx: Tx, shopId: string): Promise<{ productLimit: number | null } | null> {
  const found = await tx.$queryRaw<{ productLimit: number | null }[]>`
    SELECT product_limit AS "productLimit" FROM shops WHERE id = ${shopId} FOR NO KEY UPDATE`
  return found[0] ?? null
}

async function checkCategory(tx: Tx, categoryId: string): Promise<void> {
  const category = await tx.category.findUnique({ where: { id: categoryId }, select: { id: true } })
  if (!category) throw new Refused(400, NO_CATEGORY)
}

/**
 * Publishes without review: read from the shop's switches here, never from what the seller sent.
 * Off while the shop has a blocked product or the shop or its seller is banned (publishesWithoutReview).
 */
async function autopublishOf(shopId: string): Promise<boolean | null> {
  const features = await shopFeatures(shopId)
  if (!features) return null
  if (features['products.autopublish'] !== true) return false
  const [shop, activeBlocks] = await Promise.all([
    prisma.shop.findUnique({ where: { id: shopId }, select: { bannedAt: true, vendor: { select: { bannedAt: true } } } }),
    prisma.productBlock.count({ where: { shopId, liftedAt: null } }),
  ])
  if (!shop) return null
  return publishesWithoutReview({
    autopublish: true, activeBlocks, shopBanned: shop.bannedAt !== null, vendorBanned: shop.vendor.bannedAt !== null,
  })
}

/** The video columns of a save, named one by one. */
function videoData(video: VideoColumns): Prisma.ProductUncheckedUpdateInput {
  const data: Prisma.ProductUncheckedUpdateInput = {
    videoUrl: video.videoUrl, videoPending: video.videoPending, videoPoster: video.videoPoster, videoStatus: video.videoStatus,
  }
  if (video.videoSource === null) data.videoSource = null
  return data
}

/** A sent video address that is not one of ours or a YouTube / Vimeo link: refused before anything is read. */
function videoRefusal(input: Partial<SellerProductInput>): SellerWriteResult | null {
  if (input.videoUrl !== undefined && !allowedVideoAddress(input.videoUrl)) return { ok: false, status: 400, error: BAD_VIDEO_ADDRESS, field: 'videoUrl' }
  return null
}

function optionRows(productId: string, options: SellerOption[]) {
  return options.map((o, i) => ({ productId, name: o.name, values: o.values, position: i }))
}

/** A variant's columns apart from its SKU, which only the server makes. */
function variantColumns(v: SellerVariant) {
  return { title: v.title, price: v.price, stock: v.stock, image: v.image, options: v.options, isActive: v.isActive }
}

function failure(e: unknown): SellerWriteResult | null {
  if (e instanceof Refused) return { ok: false, status: e.status, error: e.message }
  if (isTimeout(e)) return { ok: false, status: 409, error: SHOP_BUSY }
  return null
}

// ── create ───────────────────────────────────────────────────────────────────────────────────

/**
 * A new product of the shop, the seller's own (master SITE). It waits for review unless the shop
 * publishes on its own. Slug and SKU are made here; on a unique clash they are made again, at
 * most CREATE_TRIES times, then 409.
 */
export async function createSellerProduct(shopId: string, body: unknown, actorId: string): Promise<SellerWriteResult> {
  // No column records who made a product yet; the routes pass the actor so one can be added here alone.
  void actorId
  const read = readProductInput(body, { partial: false })
  if (!read.ok) return { ok: false, status: 400, error: read.error, field: read.field }
  const input = read.input as SellerProductInput
  // Stored clean, so every reader (the page, the app's JSON, the review queue) gets safe HTML.
  // The length limit is checked on the cleaned text, which is what is stored.
  const description = cleanedDescription(input.description, cleanSellerHtml)
  if (!description.ok) return description
  input.description = description.description
  const badVideo = videoRefusal(input)
  if (badVideo) return badVideo

  const autopublish = await autopublishOf(shopId)
  if (autopublish === null) return { ok: false, status: 404, error: NOT_FOUND }
  const now = new Date()
  const { data: d } = planCreate(input, { autopublish, now })
  // Read from the disk before the transaction: playable now, or still being converted.
  const video = d.videoUrl ? await videoColumnsFor(d.videoUrl, null) : null

  for (let attempt = 1; attempt <= CREATE_TRIES; attempt++) {
    const sku = newSku(randomUUID)
    const slug = slugFor(d.name, sku.slice(3).toLowerCase())
    try {
      const created = await prisma.$transaction(async tx => {
        const shop = await lockShopRow(tx, shopId)
        if (!shop) throw new Refused(404, NOT_FOUND)
        const limit = shop.productLimit ?? PRODUCT_LIMITS.productsPerShop
        const held = await tx.product.count({ where: { shopId, master: 'SITE' } })
        if (held >= limit) throw new Refused(409, limitReached(limit))
        await checkCategory(tx, d.categoryId)

        const product = await tx.product.create({
          data: {
            shopId,
            master: 'SITE',
            reviewState: d.reviewState,
            submittedAt: d.submittedAt,
            name: d.name,
            slug,
            sku,
            description: d.description,
            images: d.images,
            categoryId: d.categoryId,
            price: d.price,
            salePrice: d.salePrice,
            salePriceStartsAt: d.salePriceStartsAt,
            salePriceExpiresAt: d.salePriceExpiresAt,
            // The "% claimed" bar's baseline, as the staff form sets it for a product made on sale.
            saleInitialStock: d.salePrice !== null ? d.stock : null,
            stock: d.stock,
            weight: d.weight,
            length: d.length,
            width: d.width,
            height: d.height,
            tags: d.tags,
            brand: d.brand,
            barcode: d.barcode,
            isActive: d.isActive,
            ...(video ? videoData(video) as Prisma.ProductUncheckedCreateInput : {}),
          },
          select: { id: true, slug: true },
        })
        if (d.options.length) await tx.productOption.createMany({ data: optionRows(product.id, d.options) })
        if (d.variants.length) {
          await tx.productVariant.createMany({
            data: d.variants.map((v, i) => {
              const n = i + 1
              return { productId: product.id, ...variantColumns(v), sku: variantSku(sku, n) }
            }),
          })
        }
        // A blocked item made again comes back blocked.
        // Not a seller's product: a block matches by product id, SKU or Daraz id, and a seller's product
        // gets a fresh SKU and has no Daraz id. That is why deleteSellerProduct refuses a blocked product.
        await applyBlocks(tx, [product.id])
        return product
      }, { timeout: WRITE_TIMEOUT_MS })

      if (!d.reviewState) revalidatePath(`/products/${created.slug}`)
      return { ok: true, id: created.id, waiting: d.reviewState !== null }
    } catch (e) {
      const known = failure(e)
      if (known) return known
      if (!isUniqueClash(e)) throw e
      // The slug or the SKU was taken meanwhile: nothing was written, make new ones.
    }
  }
  return { ok: false, status: 409, error: NO_UNIQUE_CODE }
}

// ── change ───────────────────────────────────────────────────────────────────────────────────

const EDIT_SELECT = {
  id: true, slug: true, sku: true, master: true, reviewState: true, pendingEdit: true, submittedAt: true,
  name: true, description: true, images: true, videoUrl: true, categoryId: true,
  price: true, salePrice: true, salePriceStartsAt: true, salePriceExpiresAt: true, saleInitialStock: true, stock: true,
} satisfies Prisma.ProductSelect

// The columns a plan may write directly, apart from the video, the options and the variants. Copied by name.
const COLUMN_FIELDS = [
  'name', 'description', 'images', 'categoryId', 'price', 'salePrice', 'salePriceStartsAt', 'salePriceExpiresAt',
  'stock', 'weight', 'length', 'width', 'height', 'tags', 'brand', 'barcode', 'isActive',
] as const satisfies readonly (keyof SellerProductInput)[]

/** The highest number after `<sku>-` among a product's variant SKUs, 0 when there is none. */
function lastVariantNumber(sku: string, saved: { sku: string | null }[]): number {
  let last = 0
  for (const row of saved) {
    if (!row.sku?.startsWith(`${sku}-`)) continue
    const n = Number(row.sku.slice(sku.length + 1))
    if (Number.isInteger(n) && n > last) last = n
  }
  return last
}

/**
 * A change to one of the shop's own products. Anything but reviewed content is written now; on an
 * approved product, a change to reviewed content waits in pending_edit while the approved version
 * stays on sale (planUpdate). A product of another shop and a missing one are 404, a Daraz copy 409.
 */
export async function updateSellerProduct(shopId: string, productId: string, body: unknown, actorId: string): Promise<SellerWriteResult> {
  // No column records who changed a product yet; the routes pass the actor so one can be added here alone.
  void actorId
  const read = readProductInput(body, { partial: true })
  if (!read.ok) return { ok: false, status: 400, error: read.error, field: read.field }
  const input = read.input
  // Cleaned before planning, so the comparison with the stored (clean) description is like for like.
  // The length limit is checked on the cleaned text, so a stored description is never refused when sent again.
  if (input.description !== undefined) {
    const description = cleanedDescription(input.description, cleanSellerHtml)
    if (!description.ok) return description
    input.description = description.description
  }
  const badVideo = videoRefusal(input)
  if (badVideo) return badVideo

  const autopublish = await autopublishOf(shopId)
  if (autopublish === null) return { ok: false, status: 404, error: NOT_FOUND }

  // The video's columns are read from the disk before the transaction; they are written only when
  // the plan writes the video directly (a product not yet approved, or a shop that publishes on its own).
  let video: VideoColumns | null = null
  let videoBefore: string | null = null
  if (input.videoUrl !== undefined) {
    const current = await prisma.product.findFirst({ where: { id: productId, shopId }, select: VIDEO_ROW_SELECT })
    if (!current) return { ok: false, status: 404, error: NOT_FOUND }
    video = await videoColumnsFor(input.videoUrl ?? '', current)
    videoBefore = current.videoUrl || current.videoPending || null
  }

  const now = new Date()
  let outcome: { slug: string; waiting: boolean; liveBefore: boolean; liveAfter: boolean; videoReplaced: boolean }
  try {
    outcome = await prisma.$transaction(async tx => {
      if (!(await lockShopRow(tx, shopId))) throw new Refused(404, NOT_FOUND)
      const fresh = await tx.product.findFirst({ where: { id: productId, shopId }, select: EDIT_SELECT })
      if (!fresh) throw new Refused(404, NOT_FOUND)
      if (fresh.master !== 'SITE') throw new Refused(409, DARAZ_PRODUCT)
      if (input.categoryId !== undefined) await checkCategory(tx, input.categoryId)

      // A partial save is checked against the saved values it did not send.
      if (input.price !== undefined || input.salePrice !== undefined) {
        const problem = salePriceProblem(input.price ?? fresh.price, input.salePrice !== undefined ? input.salePrice : fresh.salePrice)
        if (problem) throw new Refused(400, problem)
      }
      if (input.salePriceStartsAt !== undefined || input.salePriceExpiresAt !== undefined) {
        const starts = input.salePriceStartsAt !== undefined ? input.salePriceStartsAt : fresh.salePriceStartsAt
        const ends = input.salePriceExpiresAt !== undefined ? input.salePriceExpiresAt : fresh.salePriceExpiresAt
        if (starts && ends && ends.getTime() <= starts.getTime()) throw new Refused(400, SALE_ENDS_FIRST)
      }

      const plan = planUpdate({
        reviewState: fresh.reviewState, pendingEdit: fresh.pendingEdit, submittedAt: fresh.submittedAt,
        name: fresh.name, description: fresh.description, images: fresh.images, videoUrl: fresh.videoUrl, categoryId: fresh.categoryId,
      }, input, { autopublish, now })
      const direct = plan.direct

      const data: Prisma.ProductUncheckedUpdateInput = {
        reviewState: plan.reviewState,
        submittedAt: plan.submittedAt,
        pendingEdit: plan.pendingEdit === null ? Prisma.DbNull : plan.pendingEdit as Prisma.InputJsonObject,
      }
      // The note of an earlier refusal stays on the seller's screens until something replaces what was refused.
      if (clearsReviewNote(plan, now)) data.reviewNote = null
      const columns = data as Record<string, unknown>
      for (const field of COLUMN_FIELDS) {
        if (direct[field] !== undefined) columns[field] = direct[field]
      }
      const videoReplaced = direct.videoUrl !== undefined && video !== null
      if (videoReplaced && video) Object.assign(data, videoData(video))
      // The "% claimed" bar: a baseline when a sale starts, none once it ends (as the staff PATCH does).
      if (direct.salePrice !== undefined) {
        if (direct.salePrice !== null && fresh.salePrice === null && fresh.saleInitialStock === null) {
          data.saleInitialStock = direct.stock ?? fresh.stock
        }
        if (direct.salePrice === null && fresh.salePrice !== null) data.saleInitialStock = null
      }

      await tx.product.update({ where: { id: fresh.id }, data })

      if (direct.options !== undefined) {
        await tx.productOption.deleteMany({ where: { productId: fresh.id } })
        if (direct.options.length) await tx.productOption.createMany({ data: optionRows(fresh.id, direct.options) })
      }

      if (direct.variants !== undefined) {
        // Rows are kept in place, matched by the id the form sent back (the seller sends no SKU), so a
        // variant keeps its id. Active rows the seller removed are deleted; a hidden row not sent stays.
        const saved = await tx.productVariant.findMany({ where: { productId: fresh.id }, select: { id: true, sku: true, isActive: true } })
        const writes = planVariantWrites(saved, direct.variants)
        if (writes.deleteIds.length) {
          await tx.productVariant.deleteMany({ where: { productId: fresh.id, id: { in: writes.deleteIds } } })
        }
        for (const v of writes.update) {
          await tx.productVariant.update({ where: { id: v.id }, data: variantColumns(v) })
        }
        if (writes.create.length) {
          const sku = fresh.sku
          let last = sku ? lastVariantNumber(sku, saved) : 0
          await tx.productVariant.createMany({
            data: writes.create.map(v => {
              const n = ++last
              return { productId: fresh.id, ...variantColumns(v), sku: sku ? variantSku(sku, n) : null }
            }),
          })
        }
      }

      return {
        slug: fresh.slug,
        waiting: plan.waiting,
        liveBefore: fresh.reviewState === null,
        liveAfter: plan.reviewState === null,
        videoReplaced,
      }
    }, { timeout: WRITE_TIMEOUT_MS })
  } catch (e) {
    const known = failure(e)
    if (known) return known
    if (isUniqueClash(e)) return { ok: false, status: 409, error: NO_UNIQUE_CODE }
    throw e
  }

  // The product page is cached; rebuild it when customers saw it before or see it now.
  if (outcome.liveBefore || outcome.liveAfter) revalidatePath(`/products/${outcome.slug}`)
  if (outcome.videoReplaced && videoBefore) await removeIfUnused(videoBefore, productId)
  return { ok: true, id: productId, waiting: outcome.waiting }
}

// ── delete ───────────────────────────────────────────────────────────────────────────────────

/**
 * Deletes one of the shop's own products, with what the staff DELETE removes, in one transaction.
 * A product any order names is refused: order history keeps pointing at it, so it is hidden instead.
 */
export async function deleteSellerProduct(shopId: string, productId: string): Promise<SellerDeleteResult> {
  let gone: { slug: string; video: string | null }
  try {
    gone = await prisma.$transaction(async tx => {
      if (!(await lockShopRow(tx, shopId))) throw new Refused(404, NOT_FOUND)
      const product = await tx.product.findFirst({
        where: { id: productId, shopId }, select: { id: true, slug: true, master: true, blockedAt: true, videoUrl: true, videoPending: true },
      })
      if (!product) throw new Refused(404, NOT_FOUND)
      if (product.master !== 'SITE') throw new Refused(409, DARAZ_PRODUCT)
      // A block matches a product by its id or its SKU, and a seller's product made again gets a new
      // SKU: deleting a blocked product and making it again would bring it back unblocked.
      if (product.blockedAt) throw new Refused(409, BLOCKED_PRODUCT)
      if ((await tx.orderItem.count({ where: { productId } })) > 0) throw new Refused(409, HAS_ORDERS)

      await tx.review.deleteMany({ where: { productId } })
      await tx.wishlistItem.deleteMany({ where: { productId } })
      await tx.inventoryLog.deleteMany({ where: { productId } })
      await tx.productVariant.deleteMany({ where: { productId } })
      await tx.productOption.deleteMany({ where: { productId } })
      // Both as a bundle and as a part of other bundles.
      await tx.bundleItem.deleteMany({ where: { OR: [{ bundleProductId: productId }, { componentProductId: productId }] } })
      await tx.product.delete({ where: { id: productId } })
      return { slug: product.slug, video: product.videoUrl || product.videoPending || null }
    }, { timeout: WRITE_TIMEOUT_MS })
  } catch (e) {
    if (e instanceof Refused) return { ok: false, status: e.status === 400 ? 409 : e.status, error: e.message }
    if (isTimeout(e)) return { ok: false, status: 409, error: SHOP_BUSY }
    throw e
  }
  revalidatePath(`/products/${gone.slug}`)
  // The product's own uploaded video, when nothing else uses it. Pictures stay, as the staff DELETE keeps them.
  if (gone.video) await removeIfUnused(gone.video, productId)
  return { ok: true }
}

// ── read ─────────────────────────────────────────────────────────────────────────────────────

export interface SellerProductView {
  id: string; slug: string; sku: string | null; master: string
  state: ReturnType<typeof sellerProductState>
  reviewNote: string | null
  hasPendingEdit: boolean
  name: string; description: string; images: string[]; videoUrl: string | null; categoryId: string
  price: number; salePrice: number | null; salePriceStartsAt: Date | null; salePriceExpiresAt: Date | null
  stock: number; weight: number | null; length: number | null; width: number | null; height: number | null
  tags: string[]; brand: string | null; barcode: string | null; isActive: boolean
  options: SellerOption[]
  variants: { id: string; sku: string | null; title: string; price: number | null; stock: number; image: string | null; options: Record<string, string>; isActive: boolean }[]
  /** The reviewed content as the seller last saved it: the waiting change over the approved values. */
  draft: Pick<SellerProductInput, typeof REVIEWED_FIELDS[number]>
}

function optionsOf(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (typeof v === 'string') out[k] = v
  return out
}

/** One product of the shop as its editor opens it, or null when the shop holds no such product. */
export async function getSellerProduct(shopId: string, productId: string): Promise<SellerProductView | null> {
  const p = await prisma.product.findFirst({
    where: { id: productId, shopId },
    select: {
      id: true, slug: true, sku: true, master: true, reviewState: true, reviewNote: true, pendingEdit: true, blockedAt: true,
      name: true, description: true, images: true, videoUrl: true, categoryId: true,
      price: true, salePrice: true, salePriceStartsAt: true, salePriceExpiresAt: true,
      stock: true, weight: true, length: true, width: true, height: true, tags: true, brand: true, barcode: true, isActive: true,
      options: { select: { name: true, values: true }, orderBy: { position: 'asc' } },
      variants: {
        select: { id: true, sku: true, title: true, price: true, stock: true, image: true, options: true, isActive: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      },
    },
  })
  if (!p) return null
  const approved = { name: p.name, description: p.description, images: p.images, videoUrl: p.videoUrl, categoryId: p.categoryId }
  return {
    id: p.id, slug: p.slug, sku: p.sku, master: p.master,
    state: sellerProductState(p),
    reviewNote: p.reviewNote,
    hasPendingEdit: hasPendingEdit(p),
    ...approved,
    price: p.price, salePrice: p.salePrice, salePriceStartsAt: p.salePriceStartsAt, salePriceExpiresAt: p.salePriceExpiresAt,
    stock: p.stock, weight: p.weight, length: p.length, width: p.width, height: p.height,
    tags: p.tags, brand: p.brand, barcode: p.barcode, isActive: p.isActive,
    options: p.options.map(o => ({ name: o.name, values: o.values })),
    variants: p.variants.map(v => ({ ...v, options: optionsOf(v.options) })),
    draft: { ...approved, ...readPendingEdit(p.pendingEdit) },
  }
}
