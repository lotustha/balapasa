import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getCurrentUser } from '@/lib/auth'
import { signInResponse } from '@/lib/phone-auth-server'
import { sessionStale } from '@/lib/session-version'

// POST /api/mobile/refresh
// Exchanges a STILL-VALID bearer token (or cookie) for a fresh 7-day token —
// a sliding session. Mobile apps call this on launch / periodically so a user
// isn't silently logged out at the 7-day mark. Expired tokens fail jwtVerify
// → 401, and the app must route the user back through login.
//
// The profile is re-read so the new token reflects the current role/name
// (e.g. a role change or rename) and confirms the account still exists.
export async function POST() {
  const current = await getCurrentUser()
  if (!current) {
    return NextResponse.json({ error: 'Session expired — please sign in again' }, { status: 401 })
  }

  const profile = await prisma.profile.findUnique({ where: { id: current.sub } })
  if (!profile) {
    return NextResponse.json({ error: 'Account not found' }, { status: 401 })
  }
  // A password reset (or Google removing a password) since this token was signed ends it here.
  if (sessionStale(current.sv, profile.sessionVersion)) {
    return NextResponse.json({ error: 'Session expired — please sign in again' }, { status: 401 })
  }

  // Same shape as sign-in: a placeholder email shows as null, plus phoneVerified.
  return signInResponse(profile)
}
