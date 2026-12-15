import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { signToken, AUTH_COOKIE, cookieOptions } from '@/lib/auth'
import bcrypt from 'bcryptjs'
import { attributeReferral } from '@/lib/referral'
import { isReservedEmail } from '@/lib/phone-auth'

export async function POST(req: NextRequest) {
  const { email, password, name, phone, referralCode } = await req.json()
  if (!email || !password)
    return NextResponse.json({ error: 'Email and password required' }, { status: 400 })
  // .invalid addresses are the phone-only placeholders: nobody may register one.
  if (isReservedEmail(email))
    return NextResponse.json({ error: 'Enter a valid email address' }, { status: 400 })
  if (password.length < 8)
    return NextResponse.json({ error: 'Password must be at least 8 characters' }, { status: 400 })

  const existing = await prisma.profile.findUnique({ where: { email } })
  if (existing)
    return NextResponse.json({ error: 'Email already registered' }, { status: 409 })

  const hash = await bcrypt.hash(password, 12)
  const profile = await prisma.profile.create({
    data: { email, password: hash, name, phone, role: 'CUSTOMER' },
  })

  // Link to a referrer if a valid code was supplied (reward granted on the
  // first delivered order; non-blocking).
  await attributeReferral(profile.id, referralCode).catch(() => {})

  const token = await signToken({
    sub: profile.id, email: profile.email,
    role: profile.role, name: profile.name ?? undefined, sv: profile.sessionVersion,
  })

  const res = NextResponse.json({
    token,
    user: { id: profile.id, email: profile.email, name: profile.name, role: profile.role, phone: profile.phone },
  })
  res.cookies.set(AUTH_COOKIE, token, cookieOptions(token))
  return res
}
