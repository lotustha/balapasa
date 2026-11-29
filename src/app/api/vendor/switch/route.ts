import { cookies } from 'next/headers'
import { getCurrentUser } from '@/lib/auth'
import { accessForProfile, VENDOR_COOKIE } from '@/lib/vendor/context'
import { body } from '@/lib/vendor/http'

// POST /api/vendor/switch { vendorId }: a member of several vendors picks which one to work in.
export async function POST(req: Request) {
  const user = await getCurrentUser()
  if (!user) return Response.json({ error: 'Not authenticated' }, { status: 401 })
  const { vendorId } = await body(req)
  if (typeof vendorId !== 'string') return Response.json({ error: 'vendorId is required' }, { status: 400 })
  // Resolving with the wanted id only lands on it when the caller really belongs to it.
  const access = await accessForProfile(user.sub, vendorId)
  if (access?.vendorId !== vendorId) return Response.json({ error: 'Forbidden' }, { status: 403 })
  ;(await cookies()).set(VENDOR_COOKIE, vendorId, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 365 * 86_400 })
  return Response.json({ success: true })
}
