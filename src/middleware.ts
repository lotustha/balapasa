import { jwtVerify } from 'jose'
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { apiMinRole, hasRole, pageMinRole } from '@/lib/admin-access'
import { messagePage, printHeaders } from '@/lib/vendor/print-html'
import { SAY } from '@/lib/vendor/print-rules'
import { isPreviewPath, mayPreview, previewLoginHref } from '@/lib/catalog/preview'

const AUTH_COOKIE = 'auth-token'

// Sessions are signed with JWT_SECRET. A missing secret in production must fail loudly: falling back
// to a value that is in the source code would let anyone mint an admin session.
function secret() {
  const value = process.env.JWT_SECRET
  if (!value) {
    if (process.env.NODE_ENV === 'production') throw new Error('JWT_SECRET is not set')
    return new TextEncoder().encode('development-only-secret-not-for-production')
  }
  return new TextEncoder().encode(value)
}

async function roleOf(token: string | undefined): Promise<string | null> {
  if (!token) return null
  try {
    const { payload } = await jwtVerify(token, secret())
    return (payload.role as string) ?? 'CUSTOMER'
  } catch {
    return null
  }
}

// The mobile apps authenticate with a Bearer token; the web admin with the cookie.
function tokenFrom(request: NextRequest): string | undefined {
  const authz = request.headers.get('authorization')
  if (authz && /^bearer\s+/i.test(authz)) {
    const bearer = authz.replace(/^bearer\s+/i, '').trim()
    if (bearer) return bearer
  }
  return request.cookies.get(AUTH_COOKIE)?.value
}

function toLogin(request: NextRequest, pathname: string) {
  const loginUrl = new URL('/login', request.url)
  loginUrl.searchParams.set('redirect', pathname)
  return NextResponse.redirect(loginUrl)
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl

  // Every admin API route is gated here so that a route missing its own check is still protected.
  if (pathname.startsWith('/api/admin/') || pathname === '/api/admin') {
    const role = await roleOf(tokenFrom(request))
    if (!role) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
    if (!hasRole(role, apiMinRole(pathname))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    return NextResponse.next()
  }

  // The vendor panel: only "is somebody logged in" is decided here. Which vendor and shops they may
  // touch needs the database, so that is src/lib/vendor/context.ts, called by every vendor route.
  if (pathname.startsWith('/api/vendor/') || pathname === '/api/vendor') {
    const role = await roleOf(tokenFrom(request))
    if (!role) {
      // A print opens in its own tab, so its refusal is a page a seller can read. It is still a refusal.
      if (pathname === '/api/vendor/orders/print') {
        return new NextResponse(messagePage({ title: 'Signed out', text: SAY.signedOut }), { status: 401, headers: printHeaders(crypto.randomUUID()) })
      }
      return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
    }
    return NextResponse.next()
  }
  if (pathname === '/vendor'|| pathname.startsWith('/vendor/')) {
    const role = await roleOf(request.cookies.get(AUTH_COOKIE)?.value)
    if (role) return NextResponse.next()
    // The login page reads `returnTo`, so a seller lands back on the panel after signing in.
    const loginUrl = new URL('/login', request.url)
    loginUrl.searchParams.set('returnTo', pathname)
    return NextResponse.redirect(loginUrl)
  }

  // The admin's preview of what is not public yet: platform admins only. Anyone else, signed in
  // or not, is sent to sign in and comes back to the same page. Each preview page checks again.
  if (isPreviewPath(pathname)) {
    const role = await roleOf(request.cookies.get(AUTH_COOKIE)?.value)
    if (mayPreview(role)) return NextResponse.next()
    return NextResponse.redirect(new URL(previewLoginHref(pathname), request.url))
  }

  const isAdmin   = pathname.startsWith('/admin')
  const isAccount = pathname.startsWith('/account')
  if (!isAdmin && !isAccount) return NextResponse.next()

  const role = await roleOf(request.cookies.get(AUTH_COOKIE)?.value)
  if (!role) return toLogin(request, pathname)
  if (isAccount) return NextResponse.next()

  if (!hasRole(role, 'STAFF')) return NextResponse.redirect(new URL('/', request.url))
  if (!hasRole(role, pageMinRole(pathname))) return NextResponse.redirect(new URL('/admin', request.url))
  return NextResponse.next()
}

// /api/admin/upload is left out on purpose: a request that passes through here is buffered and cut
// off at 10 MB, which would break video uploads (up to 200 MB). That route checks the role itself.
// /api/vendor/product-video/ (a seller's product video) is left out for the same reason: its route
// starts every method with requireVendor.
export const config = {
  matcher: ['/admin/:path*', '/account/:path*', '/api/admin/((?!upload).*)', '/vendor/:path*', '/api/vendor/((?!product-video/).*)', '/preview/:path*'],
}
