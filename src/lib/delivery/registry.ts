// The list of delivery partners. Adapters are added by the tasks that build them.

import { quoteAllWith, type QuoteAllOptions } from './quote-all'
import type { Destination, DeliveryOption, DeliveryProvider, Parcel, ProviderKey } from './types'
import { pathaoProvider } from './adapters/pathao'
import { pickndropProvider } from './adapters/pickndrop'
import { helloserviceProvider } from './adapters/helloservice'

export { quoteAllWith } from './quote-all'
export type { QuoteAllOptions } from './quote-all'

// Order matters for equal charges: the old routes listed Pathao first. Hello Service is never
// quoted by the old coverage and estimate routes (they exclude it).
export const providers: DeliveryProvider[] = [pathaoProvider, pickndropProvider, helloserviceProvider]

export function getProvider(key: ProviderKey): DeliveryProvider | undefined {
  return providers.find(p => p.key === key)
}

export function quoteAll(
  dest: Destination,
  parcel: Parcel,
  opts?: QuoteAllOptions,
): Promise<{ options: DeliveryOption[]; errors: string[] }> {
  return quoteAllWith(providers, dest, parcel, opts)
}
