import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'

// The synced Hello Service cities, for the settings panel. ADMIN only.
//
//   GET   ?search=<name>&inValley=true|false   up to 200 active cities by name, and the counts
//   PATCH { id, inValley }                      move a city in or out of the valley by hand; a
//                                               later sync leaves that tag alone

const LIMIT = 200

export async function GET(req: NextRequest) {
  const auth = await requireRole('ADMIN')
  if ('error' in auth) return auth.error
  const search = req.nextUrl.searchParams.get('search')?.trim() ?? ''
  const valley = req.nextUrl.searchParams.get('inValley')
  const where = {
    isActive: true,
    ...(search ? { name: { contains: search, mode: 'insensitive' as const } } : {}),
    ...(valley === 'true' ? { inValley: true } : valley === 'false' ? { inValley: false } : {}),
  }
  try {
    const [cities, matching, active, inValley, lastSync] = await Promise.all([
      prisma.hsnCity.findMany({
        where, orderBy: { name: 'asc' }, take: LIMIT,
        select: { id: true, name: true, nearbyLocations: true, inValley: true, inValleyManual: true },
      }),
      prisma.hsnCity.count({ where }),
      prisma.hsnCity.count({ where: { isActive: true } }),
      prisma.hsnCity.count({ where: { isActive: true, inValley: true } }),
      prisma.hsnCity.findFirst({ orderBy: { syncedAt: 'desc' }, select: { syncedAt: true } }),
    ])
    return Response.json({ cities, matching, active, inValley, lastSyncedAt: lastSync?.syncedAt ?? null })
  } catch {
    return Response.json({ error: 'DB unavailable' }, { status: 503 })
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireRole('ADMIN')
  if ('error' in auth) return auth.error
  const body = await req.json().catch(() => null) as { id?: unknown; inValley?: unknown } | null
  const id = Number(body?.id)
  if (!Number.isInteger(id) || typeof body?.inValley !== 'boolean') {
    return Response.json({ error: 'Send { id, inValley }' }, { status: 400 })
  }
  try {
    const city = await prisma.hsnCity.update({
      where: { id },
      data:  { inValley: body.inValley, inValleyManual: true },
      select: { id: true, name: true, nearbyLocations: true, inValley: true, inValleyManual: true },
    })
    return Response.json({ city })
  } catch {
    return Response.json({ error: 'No such city' }, { status: 404 })
  }
}
