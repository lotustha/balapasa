import { NextResponse } from 'next/server'
import { requireVendor } from '@/lib/vendor/context'
import { getSiteSettings } from '@/lib/site-settings'
import { startConnect } from '@/lib/vendor/daraz-connect'
import { DARAZ_NONCE_COOKIE, DARAZ_STATE_TTL_MS } from '@/lib/vendor/daraz-state'

export const dynamic = 'force-dynamic'

// GET /api/daraz/connect?shopId=   sends the seller to Daraz to authorize this shop.
// GET /api/daraz/connect            the same for a shop not made yet: the callback creates it.
//
// The panel links here (a page navigation, not a fetch), so every refusal is a redirect back to the
// panel with ?daraz_error=<code>, read there in plain words. Redirects use the public store URL:
// behind the reverse proxy req.url's host is the internal one.
export async function GET(req: Request) {
  const origin = (await getSiteSettings()).storeUrl
  const shopId = new URL(req.url).searchParams.get('shopId')?.trim() || null
  const back = (code: string) => NextResponse.redirect(new URL(`${shopId ? `/vendor/shops/${encodeURIComponent(shopId)}` : '/vendor'}?daraz_error=${code}`, origin))

  const gate = shopId ? await requireVendor('daraz.connect', shopId) : await requireVendor('shops.manage')
  if ('error' in gate) return gate.error.status === 401 ? NextResponse.redirect(new URL('/login', origin)) : back('forbidden')

  const started = startConnect(gate.access, shopId, origin)
  if ('error' in started) return back(started.error)

  const res = NextResponse.redirect(started.url)
  // Lax: the callback is a top-level navigation coming back from Daraz, which Lax cookies follow.
  res.cookies.set(DARAZ_NONCE_COOKIE, started.nonce, {
    httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/api/daraz', maxAge: DARAZ_STATE_TTL_MS / 1000,
  })
  return res
}
