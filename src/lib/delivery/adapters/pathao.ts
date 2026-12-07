// Pathao behind the DeliveryProvider interface. Quotes go through the
// on-demand estimation call. Booking, cancel and status move here in Task 4.
//
// The estimation request has no weight or size fields (and adding unknown
// fields to a live partner call is a risk), so of the Parcel only the value
// and whether cash is collected are sent: total_value and is_cod_active.

import { getPathaoConfig } from '@/lib/logistics-config'
import { estimateDelivery } from '@/lib/pathao'
import { etaFromSeconds } from '../legacy-shapes'
import type { DeliveryOption, DeliveryProvider, Destination, Parcel } from '../types'

const LABEL = 'Pathao'

// Kathmandu receiver coordinates, used when the address has none.
const DEFAULT_RX_LAT = 27.7172
const DEFAULT_RX_LNG = 85.3240

interface PathaoServiceOption {
  id: number; name: string; distance: number
  charge: number; charge_after_discount: number; discount: number
  dropoff_eta: number; pickup_eta: number
}

async function quote(dest: Destination, parcel: Parcel): Promise<{ options: DeliveryOption[]; error?: string }> {
  const res = await estimateDelivery({
    receiverLat:     dest.lat ?? DEFAULT_RX_LAT,
    receiverLng:     dest.lng ?? DEFAULT_RX_LNG,
    receiverAddress: dest.text,
    totalValue:      parcel.subtotal,
    isCodActive:     parcel.codAmount > 0,
  })

  const serviceOptions: PathaoServiceOption[] = res?.data?.service_options ?? []
  const sid = res?.data?.sid ?? null

  const options: DeliveryOption[] = serviceOptions.map(opt => ({
    id:            `pathao-${opt.id}`,
    provider:      'PATHAO',
    providerLabel: LABEL,
    name:          opt.name,
    charge:        opt.charge,
    eta:           etaFromSeconds(opt.dropoff_eta),
    estimated:     false,
    meta: {
      sid,
      serviceOptionId:     opt.id,
      distance:            opt.distance,
      discount:            opt.discount,
      chargeAfterDiscount: opt.charge_after_discount,
      pickupEta:           opt.pickup_eta,
      dropoffEta:          opt.dropoff_eta,
    },
  }))

  const error = options.length === 0 && res?.status === false ? JSON.stringify(res).slice(0, 120) : undefined
  return { options, error }
}

function notYet(what: string): never {
  throw new Error(`${LABEL}: ${what} through the delivery registry is not available yet`)
}

export const pathaoProvider: DeliveryProvider = {
  key: 'PATHAO',
  label: LABEL,
  isActive: async () => (await getPathaoConfig()).isActive,
  quote,
  book: async () => notYet('booking'),
  fetchStatus: async () => notYet('status'),
  mapStatus: (raw: string) => ({ stage: null, label: raw }),
}
