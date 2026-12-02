// A seller applying to become a vendor. The application is saved at once but only reaches the
// admin ("submitted") when the applicant's email address is verified: today's registration logs
// people in without proving the address is theirs.
import { prisma } from '@/lib/prisma'
import { validApplication } from '@/lib/vendor/team-rules'
import { notifyAdminsOfApplication, sendApplicationVerification } from '@/lib/vendor/emails'
import { isIdentityBlocked } from '@/lib/catalog/blacklist-store'
import { IDENTITY_REFUSAL_APPLY, identitiesOf } from '@/lib/catalog/blacklist'
import { prismaDb } from '@/lib/pg-adapter'
import { ensureAccount } from '../../../scripts/vendor/credit-sql.mjs'

/**
 * Gives a seller its credit account row, which the deploy's setup script only made for the
 * vendors that existed on that day. Never fails the caller: on a database from before the schema
 * push the table is missing and this does nothing; any other error is logged, and the first
 * top-up creates the row anyway.
 */
export async function ensureCreditAccountQuietly(vendorId: string): Promise<void> {
  try {
    await ensureAccount(prismaDb, vendorId)
  } catch (err) {
    if (!/vendor_credit_accounts[\s\S]*does not exist/.test(String((err as Error)?.message ?? err))) console.error('[vendor] credit account not created:', err)
  }
}

export async function submitApplication(profileId: string, input: unknown):
  Promise<{ ok: true; vendorId: string; submitted: boolean } | { ok: false; error: string; status: number }> {
  const checked = validApplication(input)
  if (!checked.ok) return { ok: false, error: checked.error, status: 400 }

  const profile = await prisma.profile.findUnique({ where: { id: profileId }, select: { email: true, phone: true, emailVerifiedAt: true } })
  if (!profile) return { ok: false, error: 'Not authenticated', status: 401 }

  // The same sentence whichever detail matched: it never says which one to change.
  if (await isIdentityBlocked(identitiesOf({
    phones: [checked.data.phone, profile.phone],
    emails: [checked.data.email, profile.email],
    pans: [checked.data.pan],
  }))) return { ok: false, error: IDENTITY_REFUSAL_APPLY, status: 403 }

  // One application at a time: a second one while the first is undecided is a double submit.
  const open = await prisma.vendorMember.findFirst({ where: { profileId, isOwner: true, vendor: { status: 'PENDING' } }, select: { id: true } })
  if (open) return { ok: false, error: 'You already have an application waiting for review', status: 409 }

  const verified = Boolean(profile.emailVerifiedAt)
  const vendor = await prisma.vendor.create({
    data: { ...checked.data, status: 'PENDING', submittedAt: verified ? new Date() : null, members: { create: { profileId, isOwner: true } } },
    select: { id: true, name: true, contactName: true, phone: true },
  })
  await ensureCreditAccountQuietly(vendor.id)
  if (verified) await notifyAdminsOfApplication(vendor)
  else await sendApplicationVerification(profile.email, vendor.name)
  return { ok: true, vendorId: vendor.id, submitted: verified }
}

/**
 * Called when an email address has just been verified: releases that person's waiting
 * application(s) to the admin. Returns how many were released.
 */
export async function markSubmittedIfVerified(email: string): Promise<number> {
  const profile = await prisma.profile.findUnique({ where: { email }, select: { id: true, email: true, phone: true, emailVerifiedAt: true } })
  if (!profile?.emailVerifiedAt) return 0
  const waiting = await prisma.vendor.findMany({
    where: { status: 'PENDING', submittedAt: null, members: { some: { profileId: profile.id, isOwner: true } } },
    select: { id: true, name: true, contactName: true, phone: true, email: true, pan: true },
  })
  let released = 0
  for (const vendor of waiting) {
    // Details blacklisted since the application was saved: it stays unsubmitted and no one is told.
    if (await isIdentityBlocked(identitiesOf({
      phones: [vendor.phone, profile.phone],
      emails: [vendor.email, profile.email],
      pans: [vendor.pan],
    }))) continue
    released++
    await prisma.vendor.update({ where: { id: vendor.id }, data: { submittedAt: new Date() } })
    await notifyAdminsOfApplication(vendor)
  }
  return released
}

/** Sends the confirmation link again to an applicant who has not verified yet. */
export async function resendApplicationVerification(profileId: string): Promise<boolean> {
  const profile = await prisma.profile.findUnique({ where: { id: profileId }, select: { email: true, emailVerifiedAt: true } })
  if (!profile || profile.emailVerifiedAt) return false
  const vendor = await prisma.vendor.findFirst({
    where: { status: 'PENDING', submittedAt: null, members: { some: { profileId, isOwner: true } } }, select: { name: true },
  })
  if (!vendor) return false
  await sendApplicationVerification(profile.email, vendor.name)
  return true
}
