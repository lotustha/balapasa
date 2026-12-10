import { NextRequest } from 'next/server'
import { revalidatePath } from 'next/cache'
import { requireRole } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string }> }

// The product edit page's "Other stores selling this" card: the other platform shops' offers of
// this product (product_offers). Written by the catalog job only; the admin's one control is the
// switch. GET is the edit page's role; PATCH changes what customers can buy, so ADMIN only.

const SELECT = {
  id: true, variantId: true, sellerSku: true, price: true, salePrice: true, darazPrice: true, darazSalePrice: true,
  stock: true, isActive: true, updatedAt: true,
  shop:    { select: { name: true, slug: true } },
  variant: { select: { title: true } },
} as const

export async function GET(_req: NextRequest, ctx: Ctx) {
  const guard = await requireRole('MANAGER')
  if ('error' in guard) return guard.error
  const { id } = await ctx.params
  try {
    const offers = await prisma.productOffer.findMany({ where: { productId: id }, select: SELECT, orderBy: [{ shopId: 'asc' }, { sellerSku: 'asc' }] })
    return Response.json({ offers })
  } catch {
    // Before the table is pushed there is nothing to list.
    return Response.json({ offers: [] })
  }
}

// PATCH { offerId, isActive }: switches one offer on or off. The catalog job never turns a switched-off
// offer back on, so this stays as the admin left it.
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const { id } = await ctx.params
  const body = await req.json().catch(() => ({})) as { offerId?: unknown; isActive?: unknown }
  if (typeof body.offerId !== 'string' || !body.offerId || typeof body.isActive !== 'boolean') {
    return Response.json({ error: 'Send the offer and whether it is on.' }, { status: 400 })
  }
  // Only an offer of this product: the id in the address and the offer must agree.
  const updated = await prisma.productOffer.updateMany({ where: { id: body.offerId, productId: id }, data: { isActive: body.isActive } })
  if (updated.count === 0) return Response.json({ error: 'That offer is not one of this product.' }, { status: 404 })
  const product = await prisma.product.findUnique({ where: { id }, select: { slug: true } })
  // The product page is cached for 300 seconds; the list there changes now.
  if (product) revalidatePath(`/products/${product.slug}`)
  const offer = await prisma.productOffer.findUnique({ where: { id: body.offerId }, select: SELECT })
  return Response.json({ offer })
}
