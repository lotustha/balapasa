import { publicEmail } from '@/lib/phone-auth'
import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import CheckoutClient from './CheckoutClient'
import type { SavedAddress } from '@/components/checkout/SavedAddressPicker'
import { getSiteSettings } from '@/lib/site-settings'
import { getReturnWindowDays } from '@/lib/return-eligibility'
import { hasRole } from '@/lib/admin-access'
import { effectiveSiteMode, checkoutBlock } from '@/lib/site-mode'
import OrdersPausedNotice from '@/components/checkout/OrdersPausedNotice'
import { verifyPrefill, type PrefillValues } from '@/lib/delivery/prefill-token'
import { prefillSecret } from '@/lib/delivery/quote-secret'

export const dynamic = 'force-dynamic'

async function fetchAddresses(userId: string): Promise<SavedAddress[]> {
  try {
    const rows = await prisma.address.findMany({
      where:   { userId },
      orderBy: [{ isDefault: 'desc' }, { id: 'desc' }],
    })
    return rows.map(r => ({
      id:           r.id,
      label:        r.label,
      name:         r.name,
      phone:        r.phone,
      address:      r.address,
      house:        r.house,
      road:         r.road,
      city:         r.city,
      lat:          r.lat,
      lng:          r.lng,
      isDefault:    r.isDefault,
      province:     r.province,
      district:     r.district,
      municipality: r.municipality,
      ward:         r.ward,
      street:       r.street,
      tole:         r.tole,
      landmark:     r.landmark,
    }))
  } catch {
    return []
  }
}

// A ?prefill=<token> link (made by the WhatsApp assistant): its values, or null for a missing,
// tampered or expired one, which is ignored without a word.
function readPrefill(raw: string | string[] | undefined): PrefillValues | null {
  if (typeof raw !== 'string' || !raw) return null
  try { return verifyPrefill(raw, prefillSecret(), new Date()) } catch { return null }
}

async function accountPhone(userId: string): Promise<string | null> {
  try {
    const p = await prisma.profile.findUnique({ where: { id: userId }, select: { phone: true } })
    return p?.phone ?? null
  } catch {
    return null
  }
}

export default async function CheckoutPage({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  const user      = await getCurrentUser()
  const { maintenance } = await getSiteSettings()
  // This page is rendered per request, so it may look at who is visiting: staff can still test
  // the checkout while orders are blocked. POST /api/orders is the real gate.
  const now = new Date()
  const mode = effectiveSiteMode(maintenance, now)
  if (mode.ordersBlocked && !hasRole(user?.role, 'STAFF')) {
    return <OrdersPausedNotice {...checkoutBlock(maintenance, mode, now)} kind={mode.kind} />
  }
  const addresses = user ? await fetchAddresses(user.sub) : []
  const phone = user ? await accountPhone(user.sub) : null
  const prefill = readPrefill((await searchParams).prefill)
  return (
    <CheckoutClient
      user={user ? { sub: user.sub, email: publicEmail(user.email), name: user.name ?? null, phone } : null}
      initialAddresses={addresses}
      prefill={prefill}
      // During a holiday that takes orders: "orders placed now are sent from <day>".
      dispatchNote={mode.dispatchFrom ? mode.strip : null}
      returnDays={await getReturnWindowDays()}
    />
  )
}
