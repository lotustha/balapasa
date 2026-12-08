import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { HOUSE_ORDER, vendorOrderRefusal } from '@/lib/vendor-orders/house'
import { normaliseNepalMobile } from '@/lib/delivery/phone'
import { normaliseEmail } from '@/lib/normalise-email'
import { resolveAddress } from '@/lib/delivery/resolve-address-server'
import { pinIsAt } from '@/lib/delivery/resolve-address'
import { orderCity } from '@/lib/delivery/order-quote'
import { ADDRESS_CORRECTED_COMMENT } from '@/lib/delivery/status-log-text'
import {
  canCorrectAddress, correctionRefusal, parseAddressCorrection,
} from '@/lib/delivery/address-correction'

type Ctx = { params: Promise<{ id: string }> }

// PATCH { name, phone, address, lat?, lng?, email?, pick? } — staff correct the delivery details
// (spec owner additions). Re-resolves the address, then saves name, phone, address, city, pin, email
// and the new `deliveryDest` that booking reads, and writes a status-log line holding the previous
// name, phone and address and who changed them. Refused while a parcel is booked (cancel it first)
// and for a delivered or cancelled order. The customer's delivery charge, total and codAmount are
// not touched (spec section 8): "Change customer's delivery charge" is the separate action.
// Takes an order id only and refuses a seller's order like the other admin order routes, so the
// vendor panel can offer the same action later. Same role as the order PATCH: the middleware lets
// STAFF through on /api/admin/orders/*.
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const auth = await requireRole('STAFF')
  if ('error' in auth) return auth.error
  const { id } = await ctx.params
  try {
    const parsed = parseAddressCorrection(await req.json().catch(() => null), { phone: normaliseNepalMobile, email: normaliseEmail })
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 })
    const v = parsed.value

    // any-order: a seller's order is refused just below; its address is the seller's to correct
    const order = await prisma.order.findUnique({ where: { id } })
    if (!order) return Response.json({ error: 'Order not found' }, { status: 404 })
    const refused = vendorOrderRefusal(order)
    if (refused) return refused

    const can = canCorrectAddress(order)
    if (!can.ok) return Response.json({ error: correctionRefusal(can.reason) }, { status: 409 })

    let resolved = await resolveAddress(v.address, v.pin, v.pick)
    // An order placed before the quick form keeps its city in its own column: when the address
    // text alone places nothing (only the phone was corrected, say), resolve it with that city,
    // as the delivery panel does for an order without a saved destination.
    const d = resolved.dest
    if (!order.deliveryDest && order.city?.trim() && !d.district && !d.hsn && !d.pnd) {
      resolved = await resolveAddress(`${v.address}, ${order.city.trim()}`, v.pin, v.pick)
    }

    // The address names one place and the pin is in another district: neither is saved over the
    // other. Staff make them agree (or clear the pin), or say which with `pick`.
    if (!resolved.confident && resolved.pinDistrict && resolved.candidates.length > 1) {
      const [written, pinned] = resolved.candidates
      return Response.json({
        error: `The address says ${written.label} but the map pin is in ${pinned.label}. Change the address or the pin so they agree, or clear the pin.`,
        needsArea: resolved.candidates,
      }, { status: 409 })
    }
    // A pin only stays on the order when the destination is in the pin's district.
    const pin = v.pin && pinIsAt(resolved.dest, resolved.pinDistrict) ? v.pin : undefined

    const [updated] = await prisma.$transaction([
      prisma.order.update({
        where: { id, ...HOUSE_ORDER },
        data: {
          name:         v.name,
          phone:        v.phone,
          address:      v.address,
          city:         orderCity(resolved.dest) || order.city,
          lat:          pin ? pin.lat : null,
          lng:          pin ? pin.lng : null,
          ...(v.email !== undefined ? { email: v.email } : {}),
          deliveryDest: resolved.dest as object,
        },
        include: { items: true },
      }),
      // any-order: the order was refused above when it has a shop (status logs have no relation)
      prisma.orderStatusLog.create({
        data: {
          orderId:   id,
          source:    'ADMIN',
          rawStatus: 'delivery_address_corrected',
          // Fixed wording: the customer and the public track page read this. The details stay in the payload.
          comment:   ADDRESS_CORRECTED_COMMENT,
          payload: {
            by: auth.user.name ?? auth.user.email ?? null,
            before: { name: order.name, phone: order.phone, address: order.address, city: order.city, lat: order.lat, lng: order.lng, email: order.email },
            after:  { name: v.name, phone: v.phone, address: v.address, lat: pin?.lat ?? null, lng: pin?.lng ?? null },
          },
        },
      }),
    ])

    return Response.json({
      ok: true,
      order: { ...updated, createdAt: updated.createdAt.toISOString(), updatedAt: updated.updatedAt.toISOString() },
      resolved:  resolved.dest,
      needsArea: resolved.confident ? [] : resolved.candidates,
    })
  } catch (e) {
    return Response.json({ error: String(e) }, { status: 500 })
  }
}
