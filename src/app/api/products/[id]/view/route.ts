import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { callerCanOpen } from '@/lib/catalog/scope'

export async function POST(_: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  try {
    // A product of a shop the public cannot see is answered like a missing one.
    const product = await prisma.product.findUnique({ where: { id }, select: { shopId: true, isActive: true, blockedAt: true, reviewState: true } })
    if (product && !(await callerCanOpen(product))) {
      return Response.json({ ok: false, error: 'Product not found' }, { status: 404 })
    }
    await prisma.product.update({
      where: { id },
      data: { viewCount: { increment: 1 } },
    })
    return Response.json({ ok: true })
  } catch {
    return Response.json({ ok: false }, { status: 404 })
  }
}
