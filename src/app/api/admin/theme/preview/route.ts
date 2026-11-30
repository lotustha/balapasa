import { NextRequest } from 'next/server'
import { draftMode } from 'next/headers'
import { requireRole } from '@/lib/auth'

// POST /api/admin/theme/preview { on: boolean }
//   Turns the admin's draft preview on or off: Next's Draft Mode cookie, which makes the
//   storefront render this browser's requests fresh, with the saved draft theme (getActiveTheme).
//   It writes nothing else. Shoppers never have the cookie, and one without an admin's login is
//   ignored.
export async function POST(req: NextRequest) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error

  const body = await req.json().catch(() => null) as { on?: unknown } | null
  if (typeof body?.on !== 'boolean') return Response.json({ error: 'Send { on: true } or { on: false }' }, { status: 400 })

  const draft = await draftMode()
  if (body.on) draft.enable()
  else draft.disable()
  return Response.json({ preview: body.on })
}
