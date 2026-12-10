import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { inboxJson, inboxPaging } from '@/lib/app-inbox'

// The signed-in customer's notifications inbox (cookie or the app's Bearer token), newest first.
// ?page=&limit= (20 by default, at most 50); `unread` counts the whole inbox.
export async function GET(req: Request) {
  const user = await getCurrentUser()
  if (!user) return Response.json({ error: 'Not authenticated' }, { status: 401 })
  const { searchParams } = new URL(req.url)
  const { page, limit, skip } = inboxPaging(searchParams.get('page'), searchParams.get('limit'))
  try {
    const where = { userId: user.sub }
    const [rows, total, unread] = await Promise.all([
      prisma.appNotification.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip, take: limit }),
      prisma.appNotification.count({ where }),
      prisma.appNotification.count({ where: { userId: user.sub, readAt: null } }),
    ])
    return Response.json(
      { notifications: rows.map(inboxJson), unread, page, totalPages: Math.ceil(total / limit) },
      { headers: { 'Cache-Control': 'private, no-store' } },
    )
  } catch {
    return Response.json({ error: 'Could not read your notifications' }, { status: 500 })
  }
}
