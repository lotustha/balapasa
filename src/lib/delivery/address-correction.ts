// Staff correcting a customer's delivery details on the admin order page (spec "Owner
// additions": staff correct the address). Pure rules with no runtime imports, so node --test loads
// this file: the phone and email checks are passed in. The route
// (PATCH /api/admin/orders/[id]/delivery-address) does the saving.

export const MIN_ADDRESS_LENGTH = 6

/**
 * Whether the delivery details may still be changed. Not once a parcel is booked with a
 * partner (it holds the old details: cancel the booking first) and not for a finished order.
 * Finished wins when both apply.
 */
export function canCorrectAddress(order: {
  status: string
  carrierTrackingId?: string | null
  pathaoOrderId?: string | null
  pndOrderId?: string | null
}): { ok: boolean; reason?: 'booked' | 'finished' } {
  if (order.status === 'DELIVERED' || order.status === 'CANCELLED') return { ok: false, reason: 'finished' }
  if (order.carrierTrackingId || order.pathaoOrderId || order.pndOrderId) return { ok: false, reason: 'booked' }
  return { ok: true }
}

/** The message the route and the panel show for a refusal. */
export function correctionRefusal(reason: 'booked' | 'finished' | undefined): string {
  return reason === 'finished'
    ? 'This order is already delivered or cancelled, so its delivery details cannot be changed.'
    : 'A parcel is booked with a delivery partner. Cancel the booking first, then correct the delivery details.'
}

export interface AddressCorrection {
  name: string
  phone: string
  address: string
  /** undefined: not sent, keep the saved email. null: cleared. */
  email: string | null | undefined
  pin?: { lat: number; lng: number }
  pick?: string
}

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

/** The two checks the route passes in: normaliseNepalMobile and normaliseEmail. */
export interface CorrectionNormalisers {
  phone: (input: string) => string | null
  email: (input: unknown) => string | null
}

/** The request body of the correction route, checked. The phone is returned as 10 digits. */
export function parseAddressCorrection(
  body: unknown,
  norm: CorrectionNormalisers,
): { ok: true; value: AddressCorrection } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'Invalid request' }
  const b = body as Record<string, unknown>

  const name = text(b.name)
  if (!name) return { ok: false, error: 'Enter the name to deliver to' }
  const phone = norm.phone(text(b.phone))
  if (!phone) return { ok: false, error: 'Enter a 10-digit mobile number starting 98 or 97' }
  const address = text(b.address)
  if (address.length < MIN_ADDRESS_LENGTH) return { ok: false, error: `Enter the address (at least ${MIN_ADDRESS_LENGTH} characters)` }

  let email: string | null | undefined
  if (b.email !== undefined && b.email !== null) {
    const raw = text(b.email)
    if (raw === '') email = null
    else {
      email = norm.email(raw)
      if (!email) return { ok: false, error: 'That email address does not look right' }
    }
  } else if (b.email === null) email = null

  const lat = num(b.lat), lng = num(b.lng)
  let pin: { lat: number; lng: number } | undefined
  if (lat !== undefined || lng !== undefined) {
    if (lat === undefined || lng === undefined || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return { ok: false, error: 'The map pin needs both a latitude (-90 to 90) and a longitude (-180 to 180)' }
    }
    pin = { lat, lng }
  }

  const pick = text(b.pick) || undefined
  return { ok: true, value: { name, phone, address, email, pin, pick } }
}

/**
 * The panel's pin fields after staff changed the address text. The stored pin belongs to the old
 * address: while the fields still hold it, they are cleared (staff may type new coordinates);
 * coordinates staff typed themselves, or the unchanged address, are left alone.
 */
export function pinFieldsAfterAddressEdit(
  fields: { lat: string; lng: string },
  stored: { address: string; lat: number | null; lng: number | null },
  address: string,
): { lat: string; lng: string } {
  if (stored.lat === null || stored.lng === null) return fields
  if (address.trim() === stored.address.trim()) return fields
  const stillStored = fields.lat.trim() === String(stored.lat) && fields.lng.trim() === String(stored.lng)
  return stillStored ? { lat: '', lng: '' } : fields
}

// The status-log line is a fixed sentence (ADDRESS_CORRECTED_COMMENT in status-log-text.ts): the
// customer and the public track page read it, so the old details and who changed them stay in
// the row's payload.
