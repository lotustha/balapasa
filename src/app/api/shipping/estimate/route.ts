import { NextRequest } from 'next/server'
import { providers, quoteAllWith } from '@/lib/delivery/registry'
import { buildParcel } from '@/lib/delivery/parcel'
import { toEstimateOption } from '@/lib/delivery/legacy-shapes'
import type { DeliveryProvider, Destination } from '@/lib/delivery/types'
import { isKtmValley } from '@/lib/delivery-zone'

// The answer's shape is unchanged (the Flutter apps read it); it is built from
// the delivery registry's options. Hello Service is never offered here.
export type { UnifiedShippingOption } from '@/lib/delivery/legacy-shapes'

const CITY_COORDS: Record<string, { lat: number; lng: number }> = {
  Kathmandu:  { lat: 27.7172, lng: 85.3240 },
  Lalitpur:   { lat: 27.6644, lng: 85.3188 },
  Bhaktapur:  { lat: 27.6710, lng: 85.4298 },
  Pokhara:    { lat: 28.2096, lng: 83.9856 },
  Chitwan:    { lat: 27.5291, lng: 84.3542 },
  Butwal:     { lat: 27.7006, lng: 83.4532 },
  Biratnagar: { lat: 26.4525, lng: 87.2718 },
}

export async function POST(req: NextRequest) {
  const { address, city, subtotal, isCodActive } = await req.json()

  const coords = CITY_COORDS[city] ?? CITY_COORDS.Kathmandu
  const value  = typeof subtotal === 'number' ? subtotal : Number(subtotal) || 0

  const dest: Destination = {
    text: `${address}, ${city}`,
    lat: coords.lat, lng: coords.lng,
    district: typeof city === 'string' ? city : undefined,
    inValley: isKtmValley(city),
    // Pick & Drop finds the branch from the city alone (single-string lookup,
    // no address-atom matching), exactly as this route always did.
    cityOnly: true,
  }
  const parcel = buildParcel({ subtotal: value, codAmount: isCodActive === false ? 0 : value })

  // This route has always quoted Pick & Drop without checking whether it is
  // switched on (Pathao refuses by itself when it is off).
  const list: DeliveryProvider[] = providers.map(p => (p.key === 'PICKNDROP' ? { ...p, isActive: async () => true } : p))
  const quoted = await quoteAllWith(list, dest, parcel, { exclude: ['HELLOSERVICE'] })

  const options = quoted.options.map(toEstimateOption)

  // Sort by price
  options.sort((a, b) => a.charge_after_discount - b.charge_after_discount)

  return Response.json({ options })
}
