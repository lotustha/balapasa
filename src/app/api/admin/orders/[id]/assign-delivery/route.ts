import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { estimateDelivery, createParcel } from '@/lib/pathao'
import { calculatePndRates, legacyPndOption, createPndOrder, cancelPndOrder, resolveBranchForAddress, addressAtoms, cityToDistrict } from '@/lib/pickndrop'
import { getPicknDropConfig } from '@/lib/logistics-config'
import { aggregateOrderPackage } from '@/lib/order-package'
import { notifyDeliveryDispatched } from '@/lib/notify-delivery-dispatched'
import { computeOrderTotal } from '@/lib/order-total'
import { settleOrderCount } from '@/lib/catalog/shop-day'
import { HOUSE_ORDER, vendorOrderRefusal } from '@/lib/vendor-orders/house'
import { providers, quoteAll } from '@/lib/delivery/registry'
import { resolveAddress } from '@/lib/delivery/resolve-address-server'
import { buildParcel } from '@/lib/delivery/parcel'
import { customerChoiceId } from '@/lib/delivery/admin-panel'
import {
  asDestination, bookingWrite, codToCollect as cashToCollect, isNewFormatBody, parseCustomerCharge, pathaoKnownCharge, toOrderForBooking, withPlannedCharge,
} from '@/lib/delivery/booking-rules'
import { chargeLogWrite, planChargeChange } from '@/lib/delivery/charge-change'
import { getCurrentUser } from '@/lib/auth'
import { cancelBookings } from '@/lib/delivery/cancel-booking'
import { writeUnbooked } from '@/lib/delivery/unbook-order'
import { bookedNotSavedMessage, cancelThenBook, NOTHING_TO_CANCEL, withoutMoney, type PriorCancel } from '@/lib/delivery/rebook'
import type { BookingChoice } from '@/lib/delivery/types'
import type { Order, Prisma } from '@prisma/client'

type Ctx = { params: Promise<{ id: string }> }

// Pathao Nepal — Kathmandu receiver default coordinates used for estimates
// and parcel creation when the customer hasn't supplied coords. Kept as code
// constants (operational defaults, not credentials).
const PATHAO_RX_LAT = 27.7172
const PATHAO_RX_LNG = 85.3240


// GET — estimate from all active providers
export async function GET(req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params
  const provider = req.nextUrl.searchParams.get('provider') ?? 'PATHAO'
  try {
    // any-order: a seller's order is refused just below; it is never booked on the platform's courier
    const order = await prisma.order.findUnique({ where: { id } })
    if (!order) return Response.json({ error: 'Order not found' }, { status: 404 })
    const refused = vendorOrderRefusal(order)
    if (refused) return refused

    // `all=1`: every active partner's quote for the order's saved destination, the list the
    // customer saw at checkout. The old `provider=` answers below are unchanged.
    if (req.nextUrl.searchParams.get('all') === '1') return await quoteForOrder(order)

    if (provider === 'PICKNDROP') {
      const cfg = await getPicknDropConfig()
      if (!cfg.isActive) return Response.json({ error: 'Pick & Drop is disabled' }, { status: 400 })
      // Branch resolution mirrors checkout: multi-atom match over the full
      // address (not just cityToDistrict), so the admin sees the SAME branch the
      // customer's quote used. `branch` query param locks an explicit branch
      // (admin override); `fresh=1` bypasses the 1h rate cache.
      const branchOverride = req.nextUrl.searchParams.get('branch')?.trim() || undefined
      const fresh          = req.nextUrl.searchParams.get('fresh') === '1'
      const { options } = await calculatePndRates('Kathmandu', cityToDistrict(order.city), {
        destinationAtoms:          addressAtoms(order.address, order.city),
        destinationBranchOverride: branchOverride,
        force:                     fresh,
      })
      return Response.json({ provider: 'PICKNDROP', options: options.map(legacyPndOption), pickupBranch: cfg.pickupBranch })
    }

    // Pathao Nepal: use Kathmandu receiver coordinates as default fallback.
    const estimate = await estimateDelivery({
      receiverLat:     PATHAO_RX_LAT,
      receiverLng:     PATHAO_RX_LNG,
      receiverAddress: `${order.address}, ${order.city}`,
      totalValue:      order.total,
      isCodActive:     order.paymentMethod === 'COD' || order.paymentMethod === 'PARTIAL_COD',
    })
    return Response.json(estimate)
  } catch (e) {
    return Response.json({ error: String(e) }, { status: 500 })
  }
}

// POST — assign delivery (Pathao parcel or manual tracking)
export async function POST(req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params
  try {
    const body = await req.json()
    const { type, sid, serviceOptionId, trackingNumber, trackingUrl, deliveryCharge, notes } = body

    // any-order: a seller's order is refused just below; it is never booked on the platform's courier
    const order = await prisma.order.findUnique({ where: { id } })
    if (!order) return Response.json({ error: 'Order not found' }, { status: 404 })
    const refused = vendorOrderRefusal(order)
    if (refused) return refused

    // New format `{ provider, optionId?, dest?, charge?, notes?, customerCharge?, reason? }`:
    // booked through the delivery registry. The customer's charge changes only when
    // `customerCharge` is sent, and only once the partner has booked (spec section 8).
    // Any body with `type` is the old format below and behaves as it always has.
    if (isNewFormatBody(body)) return await bookThroughRegistry(order, body)

    // The customer's delivery was free (free-delivery mode/product/threshold, or
    // store pickup) ⇒ they were charged 0 at checkout. Assigning a courier is a
    // store-side cost that must NOT retroactively bill the customer, so we keep
    // their delivery charge at 0 and never add the carrier cost to total/COD.
    // (`deliveryCharge` is a Float — guard with <= 0 against rounding dust.)
    const deliveryIsFree = (order.deliveryCharge ?? 0) <= 0

    // Cash to collect on delivery. PARTIAL_COD orders already paid `advancePaid`
    // online, so the courier collects only the remainder (total − advance);
    // plain COD collects the whole total; prepaid collects nothing. Without this
    // a partial order made the courier collect 0 (PnD) or nothing (Pathao wasn't
    // even flagged COD) — under-collecting the money still owed.
    const advance      = order.advancePaid ?? 0
    const isPartial    = order.paymentMethod === 'PARTIAL_COD'
    const isCodOrder   = order.paymentMethod === 'COD' || isPartial
    const codToCollect = (total: number) =>
      !isCodOrder ? 0 : Math.max(0, total - (isPartial ? advance : 0))

    if (type === 'PATHAO') {
      // The charge written below, when it is known before the parcel is created (free delivery, or
      // the request's charge): the cash Pathao collects comes from that total, the same one written.
      // Without a charge in the request it comes from Pathao's answer, so the order's total is used.
      const knownCharge = pathaoKnownCharge(order.deliveryCharge, deliveryCharge)
      const knownTotal  = knownCharge === null ? null : await computeOrderTotal(order, knownCharge)
      const parcel = await createParcel({
        sid, serviceOptionId,
        receiverName:    order.name,
        receiverPhone:   order.phone,
        receiverAddress: `${order.address}, ${order.city}`,
        receiverHouse:   order.house   ?? undefined,
        receiverRoad:    order.road    ?? undefined,
        receiverLat:     PATHAO_RX_LAT,
        receiverLng:     PATHAO_RX_LNG,
        // For COD/partial, total_value is what Pathao collects → pass the
        // amount actually owed (remainder for partial). Prepaid: declared value.
        totalValue:      isCodOrder ? codToCollect(knownTotal ?? order.total) : order.total,
        externalRefId:   order.id,
        isCod:           isCodOrder,
      })

      // Pathao response: data.order_id (display), data.hashed_id (cancel ref), data.tracking_url
      const d = parcel.data ?? {}
      const pathaoCharge = deliveryIsFree ? 0 : (deliveryCharge ?? d.charge ?? 0)
      const pathaoTotal  = knownTotal ?? await computeOrderTotal(order, pathaoCharge)
      const updated = await prisma.order.update({
        where: { id, ...HOUSE_ORDER },
        data: {
          status:         'CONFIRMED',
          pathaoOrderId:  String(d.order_id  ?? ''),          // display tracking ID e.g. "4LHV8CX"
          pathaoHash:     String(d.hashed_id ?? ''),           // for cancellation
          trackingUrl:    d.tracking_url ?? null,
          // Booked by the old format: no carrier id/charge of the new kind, and none
          // left over from an earlier new-format booking (cancel reads that column first).
          carrierTrackingId: null,
          carrierCharge:     null,
          carrierCod:          null,   // a new parcel: the old parcel's cash amount is not its own
          carrierCodCheckedAt: null,
          deliveryCharge: pathaoCharge,
          total:          pathaoTotal,
          // Keep the partial-COD remainder in sync with the recomputed total so
          // the invoice's "COLLECT ON DELIVERY" matches what's actually owed.
          codAmount:      isPartial ? codToCollect(pathaoTotal) : order.codAmount,
          shippingOption: `Pathao`,
          notes: notes ? `${order.notes ?? ''}\n[Delivery] ${notes}`.trim() : order.notes,
        },
        include: { items: true },
      })
      // Confirmed: the order now counts for its shop's day. Never throws.
      await settleOrderCount(updated.id)
      notifyDeliveryDispatched({
        orderId:        updated.id,
        courierName:    'Pathao',
        trackingNumber: updated.pathaoOrderId,
      })
      return Response.json({ ok: true, order: { ...updated, createdAt: updated.createdAt.toISOString(), updatedAt: updated.updatedAt.toISOString() }, pathao: d })
    }

    if (type === 'PICKNDROP') {
      const { destinationBranch, instruction, weightKg, lengthCm, widthCm, heightCm } = body

      // Re-assign hygiene: if this order already has a PnD order, cancel it on
      // PnD's side before creating a new one — otherwise each re-assign leaves a
      // live duplicate on their dashboard. Best-effort; never blocks the new one.
      // Once it is really cancelled the order is written as Cancel delivery writes it
      // (rebook.ts), so a booking that then fails leaves no column on the cancelled parcel.
      const existingPndId = order.pndOrderId || order.pathaoOrderId
      const bookedWithPnd = (order.shippingProvider === 'PICKNDROP' || order.shippingOption?.toLowerCase().includes('pick')) && !!existingPndId
      const outcome = await cancelThenBook(order, {
        cancel: async (): Promise<PriorCancel> => {
          if (!bookedWithPnd) return NOTHING_TO_CANCEL
          try {
            const r = await cancelPndOrder(existingPndId)
            return { asked: 1, cancelled: r.ok ? ['Pick & Drop'] : [], warnings: [], manualSteps: [] }
          } catch (e) {
            console.warn('[assign-delivery] prior PnD cancel failed (non-fatal):', String(e))
            return { asked: 1, cancelled: [], warnings: [String(e)], manualSteps: [] }
          }
        },
        writeUnbooked,
        onUnbookError: e => console.warn('[assign-delivery] could not write the order as unbooked (non-fatal):', String(e)),
        book: async (row) => {
          // Resolve destination branch when admin didn't override: multi-atom match
          // over the full address (same matcher checkout uses), falling back to the
          // municipality→district map only as a last resort.
          const resolved = destinationBranch
            ?? (await resolveBranchForAddress(addressAtoms(row.address, row.city))).branch?.branch_name
            ?? cityToDistrict(row.city)

          const orderItems = await prisma.orderItem.findMany({ where: { orderId: row.id, order: HOUSE_ORDER } })
          const itemSummary = orderItems.map(i => `${i.quantity}× ${i.name}`).join(', ')

          // Aggregate package dimensions from item products. Admin body overrides
          // win when provided.
          const pkg = await aggregateOrderPackage(row.id)
          const { weightKg: totalWeightKg, lengthCm: maxLen, widthCm: maxWid, heightCm: maxHgt } = pkg

          // New delivery charge for this (re)assignment. The admin UI sends the
          // selected estimate; if it's omitted, keep whatever was already on the
          // order so a re-assign never silently zeroes the agreed price.
          const newCharge = deliveryIsFree
            ? 0
            : (typeof deliveryCharge === 'number' ? deliveryCharge : row.deliveryCharge)
          // Recompute total authoritatively (subtotal − discounts + charge) so it
          // can't drift across cancel/re-assign cycles.
          const newTotal = await computeOrderTotal(row, newCharge)

          // Unique vendor reference per dispatch attempt. PnD treats
          // vendorTrackingNumber as a reference and can reject/duplicate a repeated
          // one. pndAttempts increments on every dispatch (checkout + each
          // re-assign): attempt 0 = bare id, attempt 1 = "<id>-1", etc.
          const attempt   = row.pndAttempts ?? 0
          const vendorRef = attempt > 0 ? `${row.id}-${attempt}` : row.id

          const result = await createPndOrder({
            customerName:        row.name,
            primaryMobileNo:     row.phone.replace(/\D/g, '').slice(-10),
            destinationBranch:   resolved,
            destinationCityArea: row.city,
            landmark:            [row.house, row.road, row.address].filter(Boolean).join(', ').slice(0, 200),
            codAmount:           codToCollect(newTotal),   // remainder for partial, full for COD, 0 for prepaid
            orderDescription:    itemSummary || `Order ${row.id}`,
            weightKg:            weightKg ?? (totalWeightKg > 0 ? totalWeightKg : 1),
            dimWeight: (lengthCm || widthCm || heightCm || maxLen || maxWid || maxHgt)
              ? {
                  lengthCm: lengthCm ?? (maxLen || 1),
                  widthCm:  widthCm  ?? (maxWid || 1),
                  heightCm: heightCm ?? (maxHgt || 1),
                }
              : undefined,
            instruction:         instruction,
            customerLatitude:    row.lat ?? undefined,
            customerLongitude:   row.lng ?? undefined,
            vendorTrackingNumber: vendorRef,
            expressDelivery:     row.expressDelivery,   // paid same-day → express_delivery:"1"
          })
          return { result, resolved, newCharge, newTotal, attempt }
        },
      })
      // The old parcel was cancelled and the new one was not booked: the order is left unbooked.
      if (!outcome.ok) return Response.json({ error: outcome.error }, { status: 500 })
      const { result, resolved, newCharge, newTotal, attempt } = outcome.booked
      const current = outcome.row

      const pndData = {
        status:           'CONFIRMED' as const,
        shippingProvider: 'PICKNDROP',
        pathaoOrderId:    result.trackingId,                 // PnD orderID
        pndOrderId:       result.trackingId,                 // keep both carrier id columns aligned
        pathaoHash:       result.trackingId,                 // reuse for lookup
        trackingUrl:      result.trackingUrl,
        // See the Pathao branch: clear what an earlier new-format booking left.
        carrierTrackingId: null,
        carrierCharge:     null,
        carrierCod:          null,   // a new parcel: the old parcel's cash amount is not its own
        carrierCodCheckedAt: null,
        deliveryCharge:   newCharge,
        total:            newTotal,
        codAmount:        isPartial ? codToCollect(newTotal) : order.codAmount,
        pndAttempts:      attempt + 1,
        shippingOption:   `Pick & Drop — ${resolved}`,
        // From the row after any unbooked write, so its "[Delivery cancelled]" note is kept.
        notes: notes ? `${current.notes ?? ''}\n[Delivery] ${notes}`.trim() : current.notes,
      }
      let updated
      try {
        updated = await prisma.order.update({ where: { id, ...HOUSE_ORDER }, data: pndData, include: { items: true } })
      } catch (e) {
        // Pick & Drop holds the new parcel: the order must point at it, or the cron skips it and a
        // later re-book books a second one.
        return bookedButNotSaved(id, 'Pick & Drop', result.trackingId, withoutMoney(pndData),
          newCharge !== order.deliveryCharge ? order.deliveryCharge : null, e)
      }
      // Confirmed: the order now counts for its shop's day. Never throws.
      await settleOrderCount(updated.id)
      notifyDeliveryDispatched({
        orderId:        updated.id,
        courierName:    'Pick & Drop',
        trackingNumber: result.trackingId,
      })
      return Response.json({ ok: true, order: { ...updated, createdAt: updated.createdAt.toISOString(), updatedAt: updated.updatedAt.toISOString() }, pnd: result })
    }

    if (type === 'MANUAL') {
      const manualCharge = deliveryIsFree ? 0 : (deliveryCharge ?? 0)
      const manualTotal  = await computeOrderTotal(order, manualCharge)
      const updated = await prisma.order.update({
        where: { id, ...HOUSE_ORDER },
        data: {
          status:         'CONFIRMED',
          pathaoOrderId:  trackingNumber ?? null,
          carrierCod:          null,
          carrierCodCheckedAt: null,
          pathaoHash:     trackingNumber ?? null,
          trackingUrl:    trackingUrl    ?? null,
          deliveryCharge: manualCharge,
          total:          manualTotal,
          codAmount:      isPartial ? codToCollect(manualTotal) : order.codAmount,
          shippingOption: notes?.split(':')[0] ?? 'Manual delivery',
          notes: notes ? `${order.notes ?? ''}\n[Delivery] ${notes}`.trim() : order.notes,
        },
        include: { items: true },
      })
      // Confirmed: the order now counts for its shop's day. Never throws.
      await settleOrderCount(updated.id)
      notifyDeliveryDispatched({
        orderId:        updated.id,
        courierName:    updated.shippingOption ?? 'Manual courier',
        trackingNumber: trackingNumber ?? null,
      })
      return Response.json({ ok: true, order: { ...updated, createdAt: updated.createdAt.toISOString(), updatedAt: updated.updatedAt.toISOString() } })
    }

    return Response.json({ error: 'Invalid type. Use PATHAO, PICKNDROP, or MANUAL' }, { status: 400 })
  } catch (e) {
    return Response.json({ error: String(e) }, { status: 500 })
  }
}

// Books a house order with a partner from the delivery registry. Writes the tracking
// columns as the old route did, plus carrierTrackingId and carrierCharge (what the
// partner charges the shop). deliveryCharge, total and codAmount change only when the body
// carries `customerCharge` (with `reason` when it differs): the new figures are planned in
// memory, the partner is sent the cash of the new total, and only after it has booked are
// the money, the booking columns and the charge's status-log row written in one transaction.
// A refused booking writes no money; when the old parcel was really cancelled first, the order is
// left unbooked (rebook.ts) and staff are told to book again. Other errors are thrown to POST's catch.
async function bookThroughRegistry(order: Order, body: Record<string, unknown>) {
  // Checked before anything is cancelled or written.
  const customer = parseCustomerCharge(body, order.deliveryCharge ?? 0)
  if ('error' in customer) return Response.json({ error: customer.error }, { status: 400 })

  const provider = providers.find(p => p.key === body.provider)
  if (!provider) {
    return Response.json({ error: `Unknown provider. Use one of: ${providers.map(p => p.key).join(', ')}` }, { status: 400 })
  }
  if (!(await provider.isActive())) {
    return Response.json({ error: `${provider.label} is disabled` }, { status: 400 })
  }

  const notes = typeof body.notes === 'string' && body.notes.trim() ? body.notes : undefined
  const choice: BookingChoice = {
    optionId: typeof body.optionId === 'string' && body.optionId ? body.optionId : undefined,
    dest:     asDestination(body.dest) ?? undefined,
    charge:   typeof body.charge === 'number' && Number.isFinite(body.charge) ? body.charge : undefined,
    notes,
  }

  // A new customer charge is planned, not written: the partner books with it in memory.
  // Planned before anything is cancelled, so a plan that throws leaves the parcel alone.
  const plan = customer.change
    ? await planChargeChange(order, customer.change, await currentStaffName())
    : null
  const planned = plan?.fields ?? null

  // Re-assign hygiene: whatever the order is booked with now (the same partner, as the
  // old Pick & Drop path did, or another one) is cancelled on the partner's side first,
  // so no live parcel is left that nothing on the order points at. Best-effort. Once every
  // partner asked has really cancelled, the order is written as Cancel delivery writes it
  // (rebook.ts), outside the money transaction below: the cancel really happened, so a booking
  // that then fails leaves the order unbooked (no column on the cancelled parcel for the cron to
  // poll, no courier amount) and changes no money. A booking that succeeds writes over it.
  const outcome = await cancelThenBook(order, {
    cancel: async () => {
      const prior = await cancelBookings(order)
      for (const w of [...prior.warnings, ...prior.manualSteps]) console.warn('[assign-delivery] prior booking cancel (non-fatal):', w)
      return prior
    },
    writeUnbooked,
    onUnbookError: e => console.warn('[assign-delivery] could not write the order as unbooked (non-fatal):', String(e)),
    book: async (row) => {
      const orderItems = await prisma.orderItem.findMany({ where: { orderId: row.id, order: HOUSE_ORDER } })
      const description = orderItems.map(i => `${i.quantity}× ${i.name}`).join(', ')
      const quantity = orderItems.reduce((n, i) => n + i.quantity, 0)
      const pkg = await aggregateOrderPackage(row.id)
      return provider.book(toOrderForBooking(withPlannedCharge(row, planned), { key: provider.key, description, quantity, pkg }), choice)
    },
  })
  if (!outcome.ok) return Response.json({ error: outcome.error }, { status: 500 })
  const booked = outcome.booked
  // The row after any unbooked write: the booking's notes keep its "[Delivery cancelled]".
  const current = outcome.row

  // Not run until awaited: alone, or in one transaction with the charge's status-log row.
  const orderUpdate = prisma.order.update({
    where:   { id: order.id, ...HOUSE_ORDER },
    data:    bookingWrite(provider.key, booked, current, planned, notes),
    include: { items: true },
  })
  let updated
  try {
    updated = plan ? (await prisma.$transaction([orderUpdate, chargeLogWrite(plan)]))[0] : await orderUpdate
  } catch (e) {
    // The courier holds the parcel but the order does not say so. One more try with the booking
    // columns alone (no money, no status-log row), so the order points at the live parcel.
    if (plan) console.error(`[assign-delivery] intended delivery charge ${plan.fields.deliveryCharge} not saved for order ${order.id}`)
    return bookedButNotSaved(order.id, provider.label, booked.displayId || booked.trackingId,
      bookingWrite(provider.key, booked, current, null, notes), plan ? order.deliveryCharge : null, e)
  }
  // Confirmed: the order now counts for its shop's day. Never throws.
  await settleOrderCount(updated.id)
  notifyDeliveryDispatched({
    orderId:        updated.id,
    courierName:    provider.label,
    trackingNumber: booked.displayId || booked.trackingId || null,
  })
  return Response.json({
    ok: true,
    order: { ...updated, createdAt: updated.createdAt.toISOString(), updatedAt: updated.updatedAt.toISOString() },
    booking: {
      provider:      provider.key,
      trackingId:    booked.trackingId,
      displayId:     booked.displayId ?? null,
      trackingUrl:   booked.trackingUrl,
      carrierCharge: booked.charge,
    },
  })
}

// The partner booked the parcel but the order's final write failed. One best-effort write of the
// booking columns alone (house orders only; never the money or a status-log row), so the cron
// follows the live parcel and a later re-book cancels it rather than booking a second one. Always a
// 500 whose error starts "The parcel was booked with <label> (tracking id <id>)": the owner app
// matches that and keeps Book off.
async function bookedButNotSaved(
  orderId: string, label: string, ref: string, bookingOnly: Prisma.OrderUpdateInput, chargeStill: number | null, e: unknown,
): Promise<Response> {
  console.error(`[assign-delivery] BOOKED BUT NOT SAVED: order ${orderId}, ${label} tracking id ${ref}:`, String(e))
  let saved = false
  try {
    await prisma.order.update({ where: { id: orderId, ...HOUSE_ORDER }, data: bookingOnly })
    saved = true
    await settleOrderCount(orderId)   // never throws
  } catch (e2) {
    console.error(`[assign-delivery] the booking columns could not be saved either: order ${orderId}, ${label} tracking id ${ref}:`, String(e2))
  }
  return Response.json({ error: bookedNotSavedMessage(label, ref, chargeStill, saved) }, { status: 500 })
}

// Who changes the charge, for the status-log payload (the middleware already checked the role).
async function currentStaffName(): Promise<string | null> {
  const user = await getCurrentUser()
  return user?.name ?? user?.email ?? null
}

// The delivery options for a house order's own destination and real parcel. The destination is the
// one saved at checkout (`deliveryDest`); an order without one (placed before the quick form) is
// resolved from its address text and pin, and `usedSaved` says which, so the page knows to send
// `dest` when it books. Carries the customer's choice (`customerChoice`, an option id) and the figures the
// page compares. Never returns tokens: staff book by option id through the POST above.
async function quoteForOrder(order: Order) {
  const saved = asDestination(order.deliveryDest)
  const usable = saved && saved.text !== ''
  let dest = usable ? saved : null
  let needsArea: unknown[] = []
  if (!dest) {
    const pin = order.lat !== null && order.lng !== null ? { lat: order.lat, lng: order.lng } : undefined
    // Text and pin in one district: the pin decides inside it. In two districts: nothing is
    // chosen for staff, `needsArea` offers both (the written place first) and the chip they
    // click is saved through the address correction.
    const resolved = await resolveAddress(`${order.address}, ${order.city}`, pin)
    dest = resolved.dest
    needsArea = resolved.confident ? [] : resolved.candidates
  }

  const [pkg, items] = await Promise.all([
    aggregateOrderPackage(order.id),
    prisma.orderItem.findMany({ where: { orderId: order.id, order: HOUSE_ORDER }, select: { quantity: true } }),
  ])
  const parcel = {
    ...buildParcel({
      cart: pkg, quantity: items.reduce((n, i) => n + i.quantity, 0),
      subtotal: order.subtotal, codAmount: cashToCollect(order, order.total),
    }),
    shopId: null,
  }

  const { options, errors } = await quoteAll(dest, parcel)
  return Response.json({
    resolved: dest,
    usedSaved: !!usable,
    needsArea,
    options,
    errors,
    customerChoice: customerChoiceId(options, order),
  })
}
