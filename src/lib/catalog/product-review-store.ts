// The staff review queue in the database: the seller-made products that wait for review, and the
// decision on one. The rules of a decision are Task 4's planApprove / planReject (product-edit.ts);
// what a decision must carry is product-review.ts. Kept apart from product-edit-store.ts, which is
// the seller's side and long enough already.
//
// The routes check requireRole('MANAGER') first. A decision is about exactly the version the
// reviewer was shown: the request carries that version's submittedAt, and a product resubmitted
// since is refused with 409 rather than approved unseen.
import 'server-only'
import { revalidatePath } from 'next/cache'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { applyBlocks } from '@/lib/catalog/blacklist-store'
import { isTimeout } from '@/lib/vendor/price-save.mjs'
import { removeIfUnused, videoColumnsFor, VIDEO_ROW_SELECT, type VideoColumns } from '@/lib/video/store'
import { hasPendingEdit, planApprove, planReject, readPendingEdit } from '@/lib/vendor/product-edit'
import { STALE_REVIEW, readReviewDecision, sameSubmission, shopBlocksByShop, type ReviewKind, type ShopBlockLine } from '@/lib/catalog/product-review'
import { cleanSellerHtml } from '../../../scripts/daraz/clean-html.mjs'

export interface WaitingProduct {
  id: string
  name: string
  shop: { id: string; name: string; slug: string }
  kind: ReviewKind
  /** ISO time of the version waiting; sent back with the decision. */
  submittedAt: string | null
  /** For a change: the reviewed fields as they are on sale now. For a new product: null. */
  approved: Record<string, unknown> | null
  /** For a new product: its five reviewed fields. For a change: only the fields that changed. */
  proposed: Record<string, unknown>
  /** The name of every category either side names, by id. */
  categoryNames: Record<string, string>
  /**
   * The shop's products the platform has blocked, still active: a blocked product made again as a
   * new one is not matched by its block, so the reviewer compares it with these.
   */
  shopBlocks: ShopBlockLine[]
}

export type ReviewResult = { ok: true } | { ok: false; status: 400 | 404 | 409; error: string }

const NOT_FOUND = 'Not found'
const NO_CATEGORY = 'The category of this change no longer exists. Mark it not approved and say why.'
const BUSY = 'This product is being saved by someone else. Try again in a moment.'
/** How many waiting products the queue reads at once, oldest first. */
const QUEUE_MAX = 200
const WRITE_TIMEOUT_MS = 15_000

class Refused extends Error {
  status: 400 | 404 | 409
  constructor(status: 400 | 404 | 409, message: string) {
    super(message)
    this.status = status
  }
}

const reviewedOf = (p: { name: string; description: string; images: string[]; videoUrl: string | null; categoryId: string }) =>
  ({ name: p.name, description: p.description, images: p.images, videoUrl: p.videoUrl, categoryId: p.categoryId })

/** How many products wait for review: the tab's count. */
export async function countWaiting(): Promise<number> {
  const rows = await prisma.product.findMany({
    where: {
      master: 'SITE',
      OR: [{ reviewState: 'PENDING' }, { reviewState: null, pendingEdit: { not: Prisma.DbNull } }],
    },
    select: { reviewState: true, pendingEdit: true },
  })
  return rows.filter(r => r.reviewState === 'PENDING' || hasPendingEdit(r)).length
}

/**
 * The seller-made products that wait, oldest first: new ones (PENDING), and approved ones holding
 * a change (pending_edit). A refused product waits for its seller, not for staff, and is left out.
 */
export async function listWaiting(): Promise<WaitingProduct[]> {
  const rows = await prisma.product.findMany({
    where: {
      master: 'SITE',
      OR: [{ reviewState: 'PENDING' }, { reviewState: null, pendingEdit: { not: Prisma.DbNull } }],
    },
    orderBy: [{ submittedAt: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
    take: QUEUE_MAX,
    select: {
      id: true, name: true, description: true, images: true, videoUrl: true, categoryId: true,
      reviewState: true, pendingEdit: true, submittedAt: true,
      shop: { select: { id: true, name: true, slug: true } },
    },
  })
  // A stored {} (or a change holding nothing reviewed) is not a change.
  const waiting = rows.filter(r => r.shop && (r.reviewState === 'PENDING' || hasPendingEdit(r)))

  const categoryIds = new Set<string>()
  const items = waiting.map(r => {
    const kind: ReviewKind = r.reviewState === 'PENDING' ? 'new' : 'edit'
    const approved = kind === 'edit' ? reviewedOf(r) : null
    const proposed: Record<string, unknown> = kind === 'new' ? reviewedOf(r) : readPendingEdit(r.pendingEdit)
    for (const side of [approved, proposed]) if (typeof side?.categoryId === 'string') categoryIds.add(side.categoryId)
    return {
      id: r.id, name: r.name, shop: r.shop!, kind,
      submittedAt: r.submittedAt ? r.submittedAt.toISOString() : null,
      approved, proposed,
    }
  })
  const categories = categoryIds.size
    ? await prisma.category.findMany({ where: { id: { in: [...categoryIds] } }, select: { id: true, name: true } })
    : []
  const names = Object.fromEntries(categories.map(c => [c.id, c.name]))
  const shopIds = [...new Set(items.map(item => item.shop.id))]
  const blocks = shopIds.length
    ? await prisma.productBlock.findMany({
        where: { shopId: { in: shopIds }, liftedAt: null },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        select: { shopId: true, productName: true, reason: true },
      })
    : []
  const blocksOf = shopBlocksByShop(blocks)
  return items.map(item => {
    const categoryNames: Record<string, string> = {}
    for (const side of [item.approved, item.proposed]) {
      const id = side?.categoryId
      if (typeof id === 'string' && names[id]) categoryNames[id] = names[id]
    }
    return { ...item, categoryNames, shopBlocks: blocksOf(item.shop.id) }
  })
}

/** The video columns an approval writes, named one by one. */
function videoData(video: VideoColumns): Prisma.ProductUncheckedUpdateInput {
  const data: Prisma.ProductUncheckedUpdateInput = {
    videoUrl: video.videoUrl, videoPending: video.videoPending, videoPoster: video.videoPoster, videoStatus: video.videoStatus,
  }
  if (video.videoSource === null) data.videoSource = null
  return data
}

/**
 * Staff decide on one waiting product, in one transaction. Approving a new product puts it on sale;
 * approving a change applies exactly the pending edit the reviewer saw and clears it. Not approving
 * a new product marks it REJECTED with the note; not approving a change drops the change, keeps the
 * note for the seller, and the approved version stays on sale. Either approval runs applyBlocks: a
 * newly approved name can match a blacklist rule.
 */
export async function decideReview(
  productId: string,
  decision: { approve: boolean; note?: string | null; submittedAt: string | null },
  actorId: string,
): Promise<ReviewResult> {
  const read = readReviewDecision(decision)
  if (!read.ok) return { ok: false, status: 400, error: read.error }
  const { approve, note, submittedAt } = read.decision

  const before = await prisma.product.findUnique({ where: { id: productId }, select: { shopId: true, master: true, pendingEdit: true, reviewState: true, ...VIDEO_ROW_SELECT } })
  if (!before || before.master !== 'SITE' || !before.shopId) return { ok: false, status: 404, error: NOT_FOUND }
  const shopId = before.shopId
  // An approved change of video: its columns are read from the disk before the transaction, as the
  // seller's own save does. Used only if the change in the transaction is still this one.
  const pendingVideo = approve && before.reviewState === null ? planApprove(before, cleanSellerHtml).apply.videoUrl : undefined
  const video = pendingVideo !== undefined ? await videoColumnsFor(pendingVideo ?? '', before) : null

  const now = new Date()
  let done: { slug: string; videoBefore: string | null; videoReplaced: boolean }
  try {
    done = await prisma.$transaction(async tx => {
      // The shop first, then the product: the order the seller's writes take, so the two never deadlock.
      await tx.$queryRaw`SELECT id FROM shops WHERE id = ${shopId} FOR NO KEY UPDATE`
      const p = await tx.product.findUnique({
        where: { id: productId },
        select: { id: true, slug: true, shopId: true, master: true, reviewState: true, pendingEdit: true, submittedAt: true, videoUrl: true, videoPending: true },
      })
      if (!p || p.master !== 'SITE' || p.shopId !== shopId) throw new Refused(404, NOT_FOUND)
      const waits = p.reviewState === 'PENDING' || (p.reviewState === null && hasPendingEdit(p))
      if (!waits || !sameSubmission(p.submittedAt, submittedAt)) throw new Refused(409, STALE_REVIEW)

      const data: Prisma.ProductUncheckedUpdateInput = { reviewedAt: now, reviewedBy: actorId }
      let videoReplaced = false
      if (approve) {
        // The description is cleaned again as it goes live, as the seller's save cleans it.
        const plan = planApprove(p, cleanSellerHtml)
        const apply = plan.apply
        if (apply.categoryId !== undefined) {
          const category = await tx.category.findUnique({ where: { id: apply.categoryId }, select: { id: true } })
          if (!category) throw new Refused(409, NO_CATEGORY)
          data.categoryId = apply.categoryId
        }
        if (apply.name !== undefined) data.name = apply.name
        if (apply.description !== undefined) data.description = apply.description
        if (apply.images !== undefined) data.images = apply.images
        if (apply.videoUrl !== undefined) {
          // The video read before the transaction must be the one this change holds.
          if (apply.videoUrl !== pendingVideo) throw new Refused(409, STALE_REVIEW)
          if (video) {
            Object.assign(data, videoData(video))
            videoReplaced = true
          }
        }
        data.reviewState = plan.reviewState
        data.pendingEdit = Prisma.DbNull
        data.reviewNote = null
        data.submittedAt = null
      } else {
        const plan = planReject(p)
        data.reviewState = plan.reviewState
        data.pendingEdit = Prisma.DbNull
        data.reviewNote = note
        // A refused new product keeps the time it was sent; a refused change leaves nothing waiting.
        if (plan.keepLive) data.submittedAt = null
      }

      await tx.product.update({ where: { id: p.id }, data })
      // A newly approved name, picture or category can match a blacklist rule.
      if (approve) await applyBlocks(tx, [p.id])
      return { slug: p.slug, videoBefore: p.videoUrl || p.videoPending || null, videoReplaced }
    }, { timeout: WRITE_TIMEOUT_MS })
  } catch (e) {
    if (e instanceof Refused) return { ok: false, status: e.status, error: e.message }
    if (isTimeout(e)) return { ok: false, status: 409, error: BUSY }
    throw e
  }

  revalidatePath(`/products/${done.slug}`)
  if (done.videoReplaced && done.videoBefore) await removeIfUnused(done.videoBefore, productId)
  return { ok: true }
}
