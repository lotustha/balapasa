import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

// Marks one notification read ({ id }) or the whole inbox ({} / { all: true }). Only ever the
// caller's own rows. Answers the unread count left, for the app's bell.
export async function POST(req: Request) {
  const user = await getCurrentUser()
  if (!user) return Response.json({ error: 'Not authenticated' }, { status: 401 })
  const body = await req.json().catch(() => ({})) as { id?: unknown }
  const id = typeof body.id === 'string' && body.id ? body.id : null
  try {
    await prisma.appNotification.updateMany({
      where: { userId: user.sub, readAt: null, ...(id ? { id } : {}) },
      data: { readAt: new Date() },
    })
    const unread = await prisma.appNotification.count({ where: { userId: user.sub, readAt: null } })
    return Response.json({ unread }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch {
    return Response.json({ error: 'Could not update your notifications' }, { status: 500 })
  }
}
