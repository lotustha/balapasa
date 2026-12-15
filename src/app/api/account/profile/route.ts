import type { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getCurrentUser } from '@/lib/auth'
import { publicEmail } from '@/lib/phone-auth'
import { normaliseNepalMobile } from '@/lib/delivery/phone'

export async function GET() {
  const user = await getCurrentUser()
  if (!user) return Response.json({ error: 'Not authenticated' }, { status: 401 })
  try {
    const profile = await prisma.profile.findUnique({
      where:  { id: user.sub },
      select: {
        id: true, name: true, email: true, phone: true, avatar: true,
        role: true, createdAt: true,
      },
    })
    if (!profile) return Response.json({ error: 'Profile not found' }, { status: 404 })
    // A phone-only account's placeholder email never leaves the server.
    return Response.json({ profile: { ...profile, email: publicEmail(profile.email) } })
  } catch (e) {
    console.error('[account profile GET]', e)
    return Response.json({ error: 'DB error' }, { status: 500 })
  }
}

export async function PATCH(req: NextRequest) {
  const user = await getCurrentUser()
  if (!user) return Response.json({ error: 'Not authenticated' }, { status: 401 })
  try {
    const body = await req.json() as Partial<{ name: string; phone: string; avatar: string }>
    const data: Record<string, unknown> = {}
    if (body.name   !== undefined) data.name   = body.name.trim()   || null
    if (body.phone  !== undefined) data.phone  = body.phone.trim()  || null
    if (body.avatar !== undefined) data.avatar = body.avatar.trim() || null
    // Note: email and role intentionally not editable here.

    // A confirmed number stays confirmed only while it is the same number.
    if (typeof data.phone === 'string' || data.phone === null) {
      const before = await prisma.profile.findUnique({ where: { id: user.sub }, select: { phone: true } })
      const same = (x: string | null | undefined) => (x ? normaliseNepalMobile(x) ?? x.trim() : null)
      if (same(before?.phone) !== same(data.phone as string | null)) data.phoneVerifiedAt = null
    }

    const updated = await prisma.profile.update({
      where:  { id: user.sub },
      data,
      select: { id: true, name: true, email: true, phone: true, avatar: true, role: true },
    })
    return Response.json({ profile: { ...updated, email: publicEmail(updated.email) } })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    return Response.json({ error: msg }, { status: 500 })
  }
}
