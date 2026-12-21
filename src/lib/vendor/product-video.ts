import 'server-only'
import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/prisma'
import type { VendorAccess } from '@/lib/vendor/access'
import { acceptStream, canConvert, markOwnVideo, removedVideoColumns, removeIfUnused, resumePending, videoColumnsFor, VIDEO_ROW_SELECT } from '@/lib/video/store'
import { videoSummary } from '@/lib/video/rules.mjs'
import { ownProductWhere, ownProductWrite } from './product-video-rules.mjs'

// A seller's one video for a product of their own shop: add, replace, take off. Owners and
// managers of the product's shop ('shop.edit', as for the shop's logo and cover). A product of
// another vendor, of a banned or archived shop, or of a shop the member only packs for, is
// "not found"; so is a product Bala Pasa has blocked. The file is checked and converted exactly as an admin's is (src/lib/video).

export type ProductVideo = { state: 'none' | 'processing' | 'failed' | 'queued' | 'ready'; url: string | null; poster: string | null }

/** The products among `ids` whose video the caller may change: the one rule every function here goes through. */
function ownProducts(access: VendorAccess, ids: string[]) {
  // blockedAt: null, banned shops and the vendor are all in the filter (product-video-rules.mjs).
  // A seller's SITE product is not found here either: its video waits for review in the editor.
  const where = ownProductWhere({ vendorId: access.vendorId, editShopIds: access.shopsWith('shop.edit'), bannedShopIds: access.bannedShopIds, isPlatform: access.isPlatform }, ids)
  if (!where) return Promise.resolve([])
  return prisma.product.findMany({
    // Said again here, beside the query: a product Bala Pasa has blocked is never found.
    where: { ...where, blockedAt: null },
    select: { id: true, name: true, slug: true, shopId: true, ...VIDEO_ROW_SELECT },
  })
}

/** The product, when the caller may change its video. */
async function ownProduct(access: VendorAccess, productId: string) {
  return (await ownProducts(access, [productId]))[0] ?? null
}

function refresh(slug: string) {
  try { revalidatePath(`/products/${slug}`) } catch { /* outside a request */ }
}

/** The shop the product is in (for the upload limit), or null when it is not the caller's to change. */
export async function videoShopOf(access: VendorAccess, productId: string): Promise<string | null> {
  return (await ownProduct(access, productId))?.shopId ?? null
}

export async function getProductVideo(access: VendorAccess, productId: string): Promise<{ video: ProductVideo; ffmpeg: boolean } | null> {
  const product = await ownProduct(access, productId)
  if (!product) return null
  return { video: videoSummary(product) as ProductVideo, ffmpeg: await canConvert() }
}

/**
 * Where the videos of several of the caller's products stand, in one question (the product
 * list asks for every row that is being converted at once). A product that is not the
 * caller's is simply not in the answer. Asking also takes up work a restart left waiting.
 */
export async function listProductVideos(access: VendorAccess, ids: string[]): Promise<Record<string, ProductVideo>> {
  void resumePending()
  const out: Record<string, ProductVideo> = {}
  for (const product of await ownProducts(access, ids.slice(0, 100))) out[product.id] = videoSummary(product) as ProductVideo
  return out
}

/** Stores an uploaded video on the product, replacing the one it had. null = not the caller's product. */
export async function setProductVideo(access: VendorAccess, productId: string, stream: ReadableStream<Uint8Array>, uploadedBy: string):
  Promise<null | { ok: false; error: string; status: number } | { ok: true; video: ProductVideo; ffmpeg: boolean }> {
  const product = await ownProduct(access, productId)
  if (!product) return null
  const taken = await acceptStream(stream, { baseName: product.name, uploadedBy })
  if (!taken.ok) return taken
  // This file was made for this product alone: it may be deleted with it (a library video never is).
  await markOwnVideo(taken.url, product.id)
  const before = product.videoUrl || product.videoPending
  const columns = await videoColumnsFor(taken.url, product)
  if (columns) {
    // The shop is named again in the write: the row is changed only while it is still this vendor's.
    await prisma.product.updateMany({ where: ownProductWrite(access, product), data: columns })
  }
  await removeIfUnused(before, product.id)
  refresh(product.slug)
  return { ok: true, video: videoSummary({ ...product, ...columns }) as ProductVideo, ffmpeg: taken.ffmpeg }
}

/**
 * Takes the video off the product, whatever state it is in: playing, being converted, failed,
 * or only queued to be copied from Daraz (which is then not copied). null = not the caller's product.
 */
export async function removeProductVideo(access: VendorAccess, productId: string): Promise<null | { video: ProductVideo }> {
  const product = await ownProduct(access, productId)
  if (!product) return null
  const before = product.videoUrl || product.videoPending
  await prisma.product.updateMany({ where: ownProductWrite(access, product), data: removedVideoColumns() })
  await removeIfUnused(before, product.id)
  refresh(product.slug)
  return { video: { state: 'none', url: null, poster: null } }
}
