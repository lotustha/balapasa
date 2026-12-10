import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { getCurrentUser } from '@/lib/auth'
import { getSiteSettings } from '@/lib/site-settings'
import { finishConnect } from '@/lib/vendor/daraz-connect'
import { DARAZ_NONCE_COOKIE } from '@/lib/vendor/daraz-state'

export const dynamic = 'force-dynamic'

// GET /api/daraz/callback?code=&state=   Daraz sends the seller back here after they authorized.
//
// Success: the shop page with ?connected=1 (a shop made from the Daraz account: ?created=1 too).
// Anything else: back to the shop page (or the shops list) with ?daraz_error=<code> and nothing
// stored. The nonce cookie is cleared on every answer, so a state works once.
export async function GET(req: Request) {
  const origin = (await getSiteSettings()).storeUrl
  const q = new URL(req.url).searchParams
  const user = await getCurrentUser()
  const result = await finishConnect({
    state: q.get('state'),
    code: q.get('code'),
    darazError: q.get('error'),
    cookieNonce: (await cookies()).get(DARAZ_NONCE_COOKIE)?.value ?? null,
    profileId: user?.sub ?? null,
  })

  const where = result.shopId ? `/vendor/shops/${encodeURIComponent(result.shopId)}` : '/vendor'
  const query = result.ok ? `connected=1${result.created ? '&created=1' : ''}` : `daraz_error=${result.error}`
  const res = NextResponse.redirect(new URL(`${where}?${query}`, origin))
  res.cookies.set(DARAZ_NONCE_COOKIE, '', { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/api/daraz', maxAge: 0 })
  return res
}
