import { readdir, unlink } from 'fs/promises'
import { join } from 'path'
import { prisma } from '@/lib/prisma'
import { requireVendor } from '@/lib/vendor/context'
import { shopForAppearance } from '@/lib/vendor/queries'
import { notFound } from '@/lib/vendor/http'
import { blockedFor, recordAttempt } from '@/lib/rate-limit'
import { saveFile, recordMediaAsset } from '@/lib/upload'
import {
  TOO_MANY, TYPE_REFUSAL, UPLOADS_PER_HOUR, sizeRefusal, sniffImage, staleUploads, uploadStem, type ImageKind,
} from '@/lib/catalog/shop-image'
import { processShopImage } from '@/lib/catalog/shop-image-store'
import { SHOP_BANNED_VENDOR } from '@/lib/catalog/blacklist'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ shopId: string }> }

const refuse = (error: string, status = 400) => Response.json({ error }, { status })

// POST ?kind=logo|banner, multipart with one field `file`: a shop's logo or cover photo. The file
// is identified by its first bytes, opened and re-encoded by sharp, and only sharp's WebP is
// stored. Uploading does not change the shop: the address is put on it by saving the appearance.
// Owners and managers only; a packer and a shop of another vendor get the same "Not found".
export async function POST(req: Request, ctx: Ctx) {
  const { shopId } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  const kindParam = new URL(req.url).searchParams.get('kind')
  // A banned shop is view-only: no upload, before the file is read. (shopForAppearance also leaves
  // out a shop banned since this request's access was read.)
  if (gate.access.bannedShopIds.includes(shopId)) return refuse(SHOP_BANNED_VENDOR, 403)
  const shop = await shopForAppearance(gate.access, shopId)
  if (!shop) return notFound()
  if (kindParam !== 'logo' && kindParam !== 'banner') return refuse('kind must be logo or banner')
  const kind: ImageKind = kindParam

  // 20 uploads an hour for a shop, both kinds together. Every request that gets here counts,
  // refused files included, so a loop of bad files is stopped as soon as a loop of good ones.
  const key = `shop-image:${shop.id}`
  const wait = blockedFor(key, UPLOADS_PER_HOUR)
  if (wait) return Response.json({ error: TOO_MANY }, { status: 429, headers: { 'Retry-After': String(wait) } })
  recordAttempt(key, 3_600_000)

  const form = await req.formData().catch(() => null)
  const file = form?.get('file')
  if (!file || typeof file === 'string') return refuse(TYPE_REFUSAL)
  const tooBig = sizeRefusal(kind, file.size)
  if (tooBig) return refuse(tooBig)
  const input = Buffer.from(await file.arrayBuffer())
  if (!sniffImage(input.subarray(0, 16))) return refuse(TYPE_REFUSAL)

  const done = await processShopImage(input, kind)
  if (!done.ok) return refuse(done.error, done.busy ? 429 : 400)

  const out = done.bytes
  const body = out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer
  const saved = await saveFile(body, 'image/webp', undefined, uploadStem(shop.id, kind))
  await recordMediaAsset(saved, gate.user.sub)

  // A shop never holds more than two files of a kind: the one its row points at, and this one.
  await removeStale(shop.id, kind, saved.url)
  return Response.json({ url: saved.url })
}

async function removeStale(shopId: string, kind: ImageKind, newest: string) {
  try {
    const dir = join(process.cwd(), 'uploads', 'images')
    const prefix = `${uploadStem(shopId, kind)}-`
    const files = (await readdir(dir)).filter(f => f.startsWith(prefix))
    // Read again now, so a save made while this upload ran is kept.
    const row = await prisma.shop.findFirst({ where: { id: shopId }, select: { logo: true, banner: true } })
    const stale = staleUploads({ files, saved: row?.[kind] ?? null, newest })
    if (!stale.length) return
    await Promise.all(stale.map(f => unlink(join(dir, f)).catch(() => {})))
    await prisma.mediaAsset.deleteMany({ where: { url: { in: stale.map(f => `/uploads/images/${f}`) } } })
  } catch (e) {
    console.warn('[shop-image] could not remove old pictures (non-fatal):', e)
  }
}
