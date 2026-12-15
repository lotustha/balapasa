import { NextRequest, NextResponse } from 'next/server'
import { signToken, AUTH_COOKIE, cookieOptions } from '@/lib/auth'
import { passwordLogin } from '@/lib/password-login'

export async function POST(req: NextRequest) {
  const { email, password } = await req.json().catch(() => ({}))
  const result = await passwordLogin(req, email, password)
  if ('error' in result) return result.error
  const { profile } = result

  const token = await signToken({ sub: profile.id, email: profile.email, role: profile.role, name: profile.name ?? undefined, sv: profile.sessionVersion })
  const res = NextResponse.json({ role: profile.role, name: profile.name })
  res.cookies.set(AUTH_COOKIE, token, cookieOptions(token))
  return res
}
