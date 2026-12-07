// Pick & Drop behind the DeliveryProvider interface. Quotes go through
// calculatePndRates (live rate, or the fallback table marked estimated).
// Booking, cancel and status move here in Task 4.

import { getPicknDropConfig } from '@/lib/logistics-config'
import { calculatePndRates, addressAtoms } from '@/lib/pickndrop'
import { etaFromSeconds } from '../legacy-shapes'
import { pndQuoteInputs } from './pnd-inputs'
import type { DeliveryOption, DeliveryProvider, Destination, Parcel } from '../types'

const LABEL = 'Pick & Drop'

async function quote(dest: Destination, parcel: Parcel): Promise<{ options: DeliveryOption[]; error?: string }> {
  const { toCity, ...where } = pndQuoteInputs(dest, addressAtoms)

  const { options, error } = await calculatePndRates('Kathmandu', toCity, {
    ...where,
    weightKg: parcel.weightKg,
    lengthCm: parcel.lengthCm,
    widthCm:  parcel.widthCm,
    heightCm: parcel.heightCm,
  })

  return {
    options: options.map(rate => ({
      id:            rate.id,
      provider:      'PICKNDROP',
      providerLabel: LABEL,
      name:          rate.name,
      charge:        rate.charge_after_discount,
      eta:           etaFromSeconds(rate.dropoff_eta),
      estimated:     rate.estimated,
      meta: {
        zone:       rate.zone,
        type:       rate.type,
        // Which branch the address resolved to and the base/surge breakdown,
        // so the quoted rate is auditable.
        branch:     rate.meta.destinationBranch,
        basePrice:  rate.meta.basePrice,
        surgePrice: rate.meta.surgePrice,
        dropoffEta: rate.dropoff_eta,
        chargeBeforeDiscount: rate.charge,
        discount:   rate.discount,
        distance:   rate.distance,
      },
    })),
    error,
  }
}

function notYet(what: string): never {
  throw new Error(`${LABEL}: ${what} through the delivery registry is not available yet`)
}

export const pickndropProvider: DeliveryProvider = {
  key: 'PICKNDROP',
  label: LABEL,
  isActive: async () => (await getPicknDropConfig()).isActive,
  quote,
  book: async () => notYet('booking'),
  fetchStatus: async () => notYet('status'),
  mapStatus: (raw: string) => ({ stage: null, label: raw }),
}
