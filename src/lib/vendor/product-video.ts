import 'server-only'
import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/prisma'
import type { VendorAccess } from '@/lib/vendor/access'
import { acceptUpload, canConvert, removeIfUnused, videoColumnsFor, VIDEO_ROW_SELECT } from '@/lib/video/store'
import { videoSummary } from '@/lib/video/rules.mjs'

// A seller's one video for a product of their own shop: add, replace, take off. Owners and
// managers of the product's shop ('shop.edit', as for the shop's logo and cover). A product of
// another vendor, of a banned or archived shop, or of a shop the member only packs for, is
// "not found"; so is a product Bala Pasa has blocked. The file is checked and converted exactly as an admin's is (src/lib/video).

export type ProductVideo = { state: 'none' | 'processing' | 'failed' | 'ready'; url: string | null; poster: string | null }

/** The product, when the caller may change its video. */
async function ownProduct(access: VendorAccess, productId: string) {
  const shopIds = access.shopsWith('shop.edit').filter(id => !access.bannedShopIds.includes(id))
  if (!shopIds.length) return null
  return prisma.product.findFirst({
    // blockedAt: a product Bala Pasa has blocked is hidden, and takes no video.
    where: { id: productId, blockedAt: null, shopId: { in: shopIds }, shop: { vendorId: access.vendorId, status: { not: 'ARCHIVED' }, bannedAt: null } },
    select: { id: true, name: true, slug: true, shopId: true, ...VIDEO_ROW_SELECT },
  })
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

/** Stores an uploaded video on the product, replacing the one it had. null = not the caller's product. */
export async function setProductVideo(access: VendorAccess, productId: string, file: File, uploadedBy: string):
  Promise<null | { ok: false; error: string; status: number } | { ok: true; video: ProductVideo; ffmpeg: boolean }> {
  const product = await ownProduct(access, productId)
  if (!product) return null
  const taken = await acceptUpload(file, { baseName: product.name, uploadedBy })
  if (!taken.ok) return taken
  const before = product.videoUrl || product.videoPending
  const columns = await videoColumnsFor(taken.url, product)
  if (columns) {
    // The shop is named again in the write: the row is changed only while it is still this vendor's.
    await prisma.product.updateMany({ where: { id: product.id, shopId: product.shopId, shop: { vendorId: access.vendorId } }, data: columns })
  }
  await removeIfUnused(before)
  refresh(product.slug)
  return { ok: true, video: videoSummary({ ...product, ...columns }) as ProductVideo, ffmpeg: taken.ffmpeg }
}

/** Takes the video off the product. null = not the caller's product. */
export async function removeProductVideo(access: VendorAccess, productId: string): Promise<null | { video: ProductVideo }> {
  const product = await ownProduct(access, productId)
  if (!product) return null
  const before = product.videoUrl || product.videoPending
  const columns = await videoColumnsFor('', product)
  if (columns) {
    await prisma.product.updateMany({ where: { id: product.id, shopId: product.shopId, shop: { vendorId: access.vendorId } }, data: columns })
  }
  await removeIfUnused(before)
  refresh(product.slug)
  return { video: { state: 'none', url: null, poster: null } }
}
