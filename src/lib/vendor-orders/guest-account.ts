import 'server-only'
import { prisma } from '@/lib/prisma'
import { createMagicToken } from '@/lib/magic-link'
import { isReservedEmail } from '@/lib/phone-auth'

// The guest "Save my info for next time" logic, for a seller-only checkout. Written from the
// inline block of POST /api/orders (the "Guest signup nudge"), which keeps its own copy and is
// not edited: the house path is pinned. Keep the two in step by hand; each names the other.
//
// It fires only when the caller is a guest (checked by the caller), the flag is true, an email
// is present and no profile has that email. It never throws: the orders already exist.

export interface GuestAddress {
  address: string
  house?: string | null
  road?: string | null
  city?: string | null
  lat?: unknown
  lng?: unknown
  province?: string | null
  district?: string | null
  municipality?: string | null
  ward?: string | null
  street?: string | null
  tole?: string | null
  landmark?: string | null
}

export async function saveGuestAccount(i: {
  orderId: string
  email: unknown
  createAccount: unknown
  name: string
  phone: string
  address: GuestAddress
}): Promise<{ userId: string; magicLinkToken: string } | null> {
  if (i.createAccount !== true || !i.email || typeof i.email !== 'string') return null
  // A .invalid address is a phone-only placeholder: never create an account under it.
  if (isReservedEmail(i.email)) return null
  try {
    const trimmedEmail = i.email.trim().toLowerCase()
    const existing = await prisma.profile.findUnique({ where: { email: trimmedEmail } })
    if (existing) return null
    const newProfile = await prisma.profile.create({
      data: {
        email:    trimmedEmail,
        name:     i.name || null,
        phone:    i.phone || null,
        password: null,
        role:     'CUSTOMER',
      },
    })
    // Backfill the order with the new userId so order history shows up post-claim (the caller
    // copies it onto the checkout's other packages).
    await prisma.order.update({ where: { id: i.orderId }, data: { userId: newProfile.id } }).catch(() => {})

    // Save the address to the new profile so it shows up in their saved addresses.
    const a = i.address
    if (a.address && (a.province || a.district || a.municipality)) {
      await prisma.address.create({
        data: {
          userId:       newProfile.id,
          label:        'Home',
          name:         i.name || newProfile.name || 'Customer',
          phone:        i.phone || newProfile.phone || '',
          address:      a.address,
          house:        a.house        || null,
          road:         a.road         || null,
          city:         a.city         || 'Kathmandu',
          lat:          a.lat ? Number(a.lat) : null,
          lng:          a.lng ? Number(a.lng) : null,
          isDefault:    true,
          province:     a.province     ?? null,
          district:     a.district     ?? null,
          municipality: a.municipality ?? null,
          ward:         a.ward         ?? null,
          street:       a.street       ?? null,
          tole:         a.tole         ?? null,
          landmark:     a.landmark     ?? null,
        },
      }).catch(() => {})
    }

    const magicLinkToken = await createMagicToken({ email: trimmedEmail, type: 'signup-claim', orderId: i.orderId })
    return { userId: newProfile.id, magicLinkToken }
  } catch (e) {
    console.warn('[orders] guest signup (seller checkout) failed (non-fatal):', e)
    return null
  }
}
