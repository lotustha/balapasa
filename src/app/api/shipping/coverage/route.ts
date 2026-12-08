import { NextRequest } from 'next/server'
import { quoteAll } from '@/lib/delivery/registry'
import { buildParcel } from '@/lib/delivery/parcel'
import { cartPackage } from '@/lib/delivery/cart-parcel'
import { toCoverageOption, type CoverageOption } from '@/lib/delivery/legacy-shapes'
import type { Destination, ProviderKey } from '@/lib/delivery/types'
import { isKtmValley, isInValleyCoords, expressEligibility } from '@/lib/delivery-zone'
import { getSiteSettings } from '@/lib/site-settings'
import { effectiveSiteMode } from '@/lib/site-mode'

// The answer's shape is unchanged (the Flutter apps read it); it is built from
// the delivery registry's options. Hello Service is never offered here.
export type { CoverageOption } from '@/lib/delivery/legacy-shapes'

const STORE_PICKUP_PRICE      = 50
const FALLBACK_COURIER_PRICE  = 250

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

export async function POST(req: NextRequest) {
  const body = await req.json()
  const {
    province, district, municipality, ward, street, tole, landmark,
    subtotal = 1000,
    // Optional: customer-selected PnD branch (locks destination directly)
    destinationBranch,
    // Optional: cart aggregates so the rate fetch reflects the real package
    weightKg, lengthCm, widthCm, heightCm,
    // Optional: the cart itself, [{ productId, quantity }]; its package wins over the aggregates
    items,
  } = body
  // Optional receiver coords: `receiverLat`/`receiverLng`, or `lat`/`lng`
  const receiverLat = num(body.receiverLat) ?? num(body.lat)
  const receiverLng = num(body.receiverLng) ?? num(body.lng)

  const fullAddress = [street, municipality, district, province]
    .filter(Boolean).join(', ') || 'Customer Address'

  // Load partner active status from logistics settings (with env fallback)
  const { getPathaoConfig, getPicknDropConfig } = await import('@/lib/logistics-config')
  const [pathaoConfig, pndConfig] = await Promise.all([
    getPathaoConfig().catch(() => ({ isActive: false, storeAddress: '', storeName: '' } as { isActive: boolean; storeAddress: string; storeName: string })),
    getPicknDropConfig().catch(() => ({ isActive: false } as { isActive: boolean })),
  ])
  const anyPartnerActive = pathaoConfig.isActive || pndConfig.isActive

  // Districts where Pathao instant/same-day delivery is realistic
  // (Kathmandu Valley only — Pathao's actual service coverage in Nepal)
  const PATHAO_SERVICEABLE = new Set(['Kathmandu', 'Lalitpur', 'Bhaktapur'])
  const pathaoCoversArea = !district || PATHAO_SERVICEABLE.has(district)

  // Same-day / express eligibility (inside Kathmandu Valley only). Drives the
  // ETA label on the regular option and whether a paid Express option appears.
  const inValley =
    isKtmValley(district) || isKtmValley(municipality) ||
    (receiverLat !== undefined && receiverLng !== undefined && isInValleyCoords(receiverLat, receiverLng))
  // During a site holiday that takes orders nothing is sent before its dispatch day, so neither
  // "today" nor the paid Express option is offered.
  const held = effectiveSiteMode((await getSiteSettings()).maintenance, new Date()).dispatchFrom !== null
  const elig = held
    ? { ...expressEligibility(inValley), regularToday: false, expressAvailable: false }
    : expressEligibility(inValley)

  const value  = typeof subtotal === 'number' ? subtotal : Number(subtotal) || 0
  // A failed product-size read falls back to the default parcel; say so in
  // errors[] (short message; the detail goes to the server log).
  let cartError: string | undefined
  const cart = await cartPackage(items).catch((err: unknown) => {
    console.warn('[shipping/coverage] cart size lookup failed; quoting the default parcel:', err)
    cartError = 'Cart size: could not read product sizes; quoted with the default parcel'
    return null
  })
  const parcel = buildParcel({
    cart: cart?.pkg, given: { weightKg, lengthCm, widthCm, heightCm }, quantity: cart?.quantity,
    subtotal: value, codAmount: value,
  })

  const branch = typeof destinationBranch === 'string' && destinationBranch.trim() ? destinationBranch.trim() : undefined
  const dest: Destination = {
    text: fullAddress,
    lat: receiverLat, lng: receiverLng,
    district: str(district), municipality: str(municipality),
    inValley,
    pnd: branch ? { branch } : undefined,
    parts: { province: str(province), ward: str(ward), street: str(street), tole: str(tole), landmark: str(landmark) },
  }

  // ── 1. Partners (Pathao only when the district is in its service area) ──────
  const exclude: ProviderKey[] = pathaoCoversArea ? ['HELLOSERVICE'] : ['HELLOSERVICE', 'PATHAO']
  const quoted = await quoteAll(dest, parcel, { exclude })
  const errors: string[] = cartError ? [cartError, ...quoted.errors] : quoted.errors

  const options: CoverageOption[] = quoted.options.map(o => {
    const c = toCoverageOption(o)
    // Inside valley: regular Pick & Drop delivery is "today" only before the 8:45 window.
    if (o.provider === 'PICKNDROP' && inValley) c.meta = { ...c.meta, etaLabel: elig.regularToday ? 'today' : 'tomorrow' }
    return c
  })

  // ── 2. Paid Express same-day upgrade — inside valley, 8:45 AM–1:30 PM only ────
  const firstPnd = options.find(o => o.provider === 'PICKNDROP')
  if (elig.expressAvailable && firstPnd) {
    // A flat fee, so never estimated even when the regular price is.
    const pndMeta = { ...firstPnd.meta }
    delete pndMeta.estimated
    options.push({
      id:           'pnd-express',
      provider:     'PICKNDROP',
      providerLabel:'Pick & Drop',
      name:         'Pick & Drop — Express (Same-day)',
      charge:        elig.expressFee,            // flat Rs 150 total
      dropoff_eta:   6 * 3600,
      available:     true,
      meta: { ...pndMeta, express: true, etaLabel: 'today' },
    })
  }

  // ── 3. Check if any real delivery partner returned options ──────────────────
  const hasDelivery = options.some(
    o => o.provider !== 'STORE_PICKUP' && o.provider !== 'COURIER'
  )

  // ── 4. Fallback courier — only when partners are active but don't cover area ─
  if (!hasDelivery && anyPartnerActive) {
    options.push({
      id:           'fallback-courier',
      provider:     'COURIER',
      providerLabel:'Standard Courier',
      name:         'Standard Courier Delivery',
      charge:        FALLBACK_COURIER_PRICE,
      dropoff_eta:   4 * 24 * 3600,
      available:     true,
      meta: { note: 'Estimated 3–5 business days' },
    })
  }

  // ── 5. Store pickup — only when no delivery partner is available ──────────────
  // When real delivery options exist, self-pickup is not shown to avoid clutter.
  // When no delivery option exists (no partners active or no coverage), show as fallback.
  const hasAnyDelivery = options.some(o => o.provider !== 'STORE_PICKUP')
  if (!hasAnyDelivery) {
    options.push({
      id:           'store-pickup',
      provider:     'STORE_PICKUP',
      providerLabel:'Store Pickup',
      name:         'Self Pickup from Store',
      charge:        STORE_PICKUP_PRICE,
      dropoff_eta:   0,
      available:     true,
      meta: { address: pathaoConfig.storeAddress || pathaoConfig.storeName || 'Balapasa Store' },
    })
  }

  // ── Sort cheapest first ───────────────────────────────────────────────────────
  options.sort((a, b) => a.charge - b.charge)

  return Response.json({ options, errors })
}
