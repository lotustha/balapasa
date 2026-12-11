import { NextResponse } from 'next/server'
import { finishConnect } from '@/lib/vendor/daraz-connect'
import { STORE_URL } from '@/lib/config'

export const dynamic = 'force-dynamic'

// GET ?code=&state= (or ?error=): Daraz's login sends the seller back here. The state is single
// use and ten minutes long; the result goes back as a short code (?daraz=) that the page turns into
// its own sentence. Never shows a token, and needs no login: the state is the proof.
export async function GET(req: Request) {
  const url = new URL(req.url)
  const r = await finishConnect(url.searchParams.get('code'), url.searchParams.get('state'), url.searchParams.get('error'))
  const origin = (process.env.DARAZ_REDIRECT_URI ?? '').trim() ? new URL(process.env.DARAZ_REDIRECT_URI!).origin : STORE_URL
  const path = r.byStaff && r.vendorId ? `/admin/vendors/${encodeURIComponent(r.vendorId)}`
    : r.shopId ? `/vendor/shops/${encodeURIComponent(r.shopId)}`
      : '/vendor'
  return NextResponse.redirect(`${origin}${path}?daraz=${encodeURIComponent(r.code)}`, 303)
}
