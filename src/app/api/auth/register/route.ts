import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { signToken, AUTH_COOKIE, cookieOptions } from '@/lib/auth'
import bcrypt from 'bcryptjs'
import { sendEmailLogged } from '@/lib/email'
import { render as renderEmail } from '@/lib/emails/registry'
import { createVerifyEmailToken, verifyEmailUrl } from '@/lib/magic-link'
import { getSiteSettings } from '@/lib/site-settings'
import { attributeReferral } from '@/lib/referral'
import { isReservedEmail } from '@/lib/phone-auth'

export async function POST(req: NextRequest) {
  const { email, password, name, phone, referralCode } = await req.json()
  if (!email || !password) return NextResponse.json({ error: 'Email and password required' }, { status: 400 })
  // .invalid addresses are the phone-only placeholders: nobody may register one.
  if (isReservedEmail(email)) return NextResponse.json({ error: 'Enter a valid email address' }, { status: 400 })
  if (password.length < 8) return NextResponse.json({ error: 'Password must be at least 8 characters' }, { status: 400 })

  const existing = await prisma.profile.findUnique({ where: { email } })
  if (existing) return NextResponse.json({ error: 'Email already registered' }, { status: 409 })

  const hash = await bcrypt.hash(password, 12)
  const profile = await prisma.profile.create({
    data: { email, password: hash, name, phone, role: 'CUSTOMER' },
  })

  // Link to a referrer if a valid code was supplied (non-blocking; the reward
  // is granted later, when this customer's first order is delivered).
  await attributeReferral(profile.id, referralCode).catch(() => {})

  const token = await signToken({ sub: profile.id, email: profile.email, role: profile.role, name: profile.name ?? undefined, sv: profile.sessionVersion })
  const res = NextResponse.json({ success: true })
  res.cookies.set(AUTH_COOKIE, token, cookieOptions(token))

  // Fire-and-forget: signup-welcome + email-verification. Both are non-fatal —
  // a failed send must not block account creation.
  ;(async () => {
    try {
      const settings   = await getSiteSettings()
      const accountUrl = `${settings.storeUrl}/account`

      const welcome = await renderEmail('signup-welcome', {
        recipientName:  profile.name ?? 'there',
        recipientEmail: profile.email,
        accountUrl,
        siteUrl:        settings.storeUrl,
        siteName:       settings.siteName,
        tagline:        settings.seo.description,
      })
      await sendEmailLogged('signup-welcome', { to: profile.email, subject: welcome.subject, html: welcome.html, context: { profileId: profile.id } })

      const verifyToken = await createVerifyEmailToken(profile.email)
      const verUrl      = verifyEmailUrl(verifyToken, settings.storeUrl)
      const ver = await renderEmail('email-verification', {
        recipientName:  profile.name ?? undefined,
        recipientEmail: profile.email,
        verifyUrl:      verUrl,
        expiresInHours: 24,
        siteUrl:        settings.storeUrl,
        siteName:       settings.siteName,
        tagline:        settings.seo.description,
      })
      await sendEmailLogged('email-verification', { to: profile.email, subject: ver.subject, html: ver.html, context: { profileId: profile.id } })
    } catch (e) {
      console.warn('[register] post-signup emails failed (non-fatal):', e)
    }
  })()

  return res
}
