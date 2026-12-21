import { notFound } from 'next/navigation'
import { prisma } from '@/lib/prisma'
import { getShopScope } from '@/lib/catalog/scope'
import { canOpen } from '@/lib/catalog/shop-state'

// A product of a shop the public cannot see answers 404. The check lives here, and not only
// in the page, because this segment has a loading.tsx: once that skeleton starts streaming
// the status is already 200, and notFound() in the page can only swap the content. A layout
// sits outside the loading boundary, so the status is still open when this runs.
//
// It reads two columns by the slug's unique index and the request's shop scope (which the
// page asks for again and gets from the same per-request cache). It renders nothing itself,
// so the page's HTML is what it was. A slug that matches no product is left to the page,
// which shows its own "not found" as it always did.
export default async function ProductLayout(
  { children, params }: { children: React.ReactNode; params: Promise<{ slug: string }> },
) {
  const { slug } = await params
  const product = await prisma.product
    .findUnique({ where: { slug }, select: { shopId: true, isActive: true, blockedAt: true, reviewState: true } })
    .catch(() => null)
  if (product && !canOpen(await getShopScope(), product)) notFound()
  return children
}
