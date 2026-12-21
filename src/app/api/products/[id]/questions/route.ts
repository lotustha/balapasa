import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getCurrentUser } from '@/lib/auth'
import { callerCanOpen } from '@/lib/catalog/scope'

type Params = { params: Promise<{ id: string }> }

// True when the product exists and this caller may not be answered about it (its shop is
// not public). An id that matches no product is left to behave as it always did.
async function refused(productId: string): Promise<boolean> {
  const product = await prisma.product.findUnique({ where: { id: productId }, select: { shopId: true, isActive: true, blockedAt: true, reviewState: true } })
  return !!product && !(await callerCanOpen(product))
}

export async function GET(_req: NextRequest, { params }: Params) {
  const { id: productId } = await params
  try {
    if (await refused(productId)) return Response.json({ error: 'Product not found' }, { status: 404 })
    const questions = await prisma.productQuestion.findMany({
      where: { productId, isApproved: true },
      include: {
        answers: { orderBy: [{ isOfficial: 'desc' }, { createdAt: 'asc' }] },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    })
    return Response.json({ questions })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    return Response.json({ error: msg, questions: [] }, { status: 500 })
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  const { id: productId } = await params
  const payload = await getCurrentUser()   // optional — null for guests

  try {
    const { body, authorName } = await req.json()
    const text = typeof body === 'string' ? body.trim() : ''
    if (text.length < 5) return Response.json({ error: 'Question must be at least 5 characters' }, { status: 400 })
    if (text.length > 500) return Response.json({ error: 'Question must be under 500 characters' }, { status: 400 })
    if (await refused(productId)) return Response.json({ error: 'Product not found' }, { status: 404 })

    let resolvedName = 'Anonymous'
    if (payload) {
      const profile = await prisma.profile.findUnique({ where: { id: payload.sub }, select: { name: true, email: true } })
      resolvedName = profile?.name ?? profile?.email?.split('@')[0] ?? 'Customer'
    } else if (typeof authorName === 'string' && authorName.trim()) {
      resolvedName = authorName.trim().slice(0, 50)
    }

    const question = await prisma.productQuestion.create({
      data: { productId, userId: payload?.sub ?? null, authorName: resolvedName, body: text },
    })
    return Response.json({ question })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    return Response.json({ error: msg }, { status: 500 })
  }
}
