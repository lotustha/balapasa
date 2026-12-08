// What /api/shipping/quote answers, once the address is resolved and the cart priced: the
// partners that can serve the destination, an Express option, the same fallbacks
// /api/shipping/coverage gives when no partner answers, and for every option what the customer
// pays (applyDeliveryRules) and a signed token /api/orders can trust.
//
// Pure: type imports only. quoteAll, applyDeliveryRules and signQuote come in through `deps`
// (a .ts value import would need allowImportingTsExtensions); the route passes the real ones.

import type { Candidate, Resolved, ResolvedCity } from './resolve-address'
import type { DeliveryRulesInput, DeliveryRulesResult, FreeReason } from './rules'
import type { QuotePayload } from './quote-token'
import type { DeliveryOption, Destination, Parcel, ProviderKey } from './types'

/** The Express option's id: /api/orders tells an Express quote by it. */
export const QUOTE_EXPRESS_ID = 'pnd-express'
/** Express same-day is a flat total. Keep equal to EXPRESS_FEE in rules.ts (quote.test.mjs checks). */
export const QUOTE_EXPRESS_CHARGE = 150
/** The same fallbacks and prices as /api/shipping/coverage. */
export const STORE_PICKUP_PRICE = 50
export const FALLBACK_COURIER_PRICE = 250

export type QuotedOption = DeliveryOption & {
  /** What the customer pays for this option after free delivery, the subsidy and Express. */
  finalCharge: number
  /** True when a free-delivery rule applied. */
  free: boolean
  freeReason: FreeReason | null
  /** Signed quote: post it to /api/orders as quoteToken. */
  token: string
}

export interface QuoteAnswer {
  resolved: Destination
  /**
   * The place the address was resolved to, as the customer reads it ("Kathmandu", "Birtamod, Jhapa"),
   * and what decided it: the text, a map pin or the customer's own pick. Null while undecided.
   */
  city: ResolvedCity | null
  /**
   * The "Which city is this?" choices: empty when the address or a pin decided the place. They
   * stay after the customer picks one (city.source 'pick'), so the page can keep the choice shown.
   */
  needsArea: Candidate[]
  options: QuotedOption[]
  errors: string[]
  /**
   * Nothing in the address (or its pin) placed it for any partner, so only the flat courier
   * fallback is offered: the page asks for the city, a pin or the area form instead of choosing it.
   */
  unresolved: boolean
}

export interface BuildQuoteInput {
  resolved: Resolved
  parcel: Parcel
  /** Everything applyDeliveryRules needs apart from the option's own charge and Express. */
  rules: Omit<DeliveryRulesInput, 'baseCharge' | 'express' | 'expressEligible'>
  /** Express same-day is possible for this destination and time (expressEligibility). */
  expressAvailable: boolean
  /** Any partner switched on: decides between the courier fallback and store pickup. */
  anyPartnerActive: boolean
  storeAddress: string
  /**
   * Pick & Drop's branch list could not be read, so no address can match a branch: it is still
   * asked for a place we know (it answers its table price, marked estimated), as the old
   * coverage route did.
   */
  pndBranchesUnavailable?: boolean
  /** hashItems() of the cart as the request sent it. */
  itemsHash: string
  secret: string
  now: number
}

export interface BuildQuoteDeps {
  quoteAll: (dest: Destination, parcel: Parcel, opts: { exclude: ProviderKey[] }) => Promise<{ options: DeliveryOption[]; errors: string[] }>
  applyDeliveryRules: (i: DeliveryRulesInput) => DeliveryRulesResult
  signQuote: (payload: Omit<QuotePayload, 'exp'> & { exp?: number }, secret: string, now?: number) => string
}

/**
 * The partners not to ask for `dest`: each one needs its own part of the destination. Pick & Drop
 * needs a branch (without one it would price the fallback table for anywhere), Hello Service a
 * city, Pathao an address inside the valley (it quotes any coordinates it is given).
 */
export function quoteFilter(dest: Destination): ProviderKey[] {
  const exclude: ProviderKey[] = []
  if (!dest.inValley) exclude.push('PATHAO')
  if (!dest.pnd) exclude.push('PICKNDROP')
  if (!dest.hsn) exclude.push('HELLOSERVICE')
  return exclude
}

/** quoteFilter excluding every partner: nothing of the destination is known. */
const ALL_PARTNERS = 3

function fallback(anyPartnerActive: boolean, storeAddress: string): DeliveryOption {
  return anyPartnerActive
    ? {
        id: 'fallback-courier', provider: 'COURIER', providerLabel: 'Standard Courier', name: 'Standard Courier Delivery',
        charge: FALLBACK_COURIER_PRICE, eta: '3-5 days', estimated: false, meta: { note: 'Estimated 3–5 business days' },
      }
    : {
        id: 'store-pickup', provider: 'STORE_PICKUP', providerLabel: 'Store Pickup', name: 'Self Pickup from Store',
        charge: STORE_PICKUP_PRICE, eta: null, estimated: false, meta: { address: storeAddress },
      }
}

/**
 * The choices to show for a resolved address: none when the text or a pin decided the place, the
 * resolver's candidates when it is undecided or the customer picked one of them.
 */
export function cityChoicesOf(r: Pick<Resolved, 'confident' | 'candidates'> & { city?: ResolvedCity | null }): Candidate[] {
  return r.confident && r.city?.source !== 'pick' ? [] : r.candidates
}

export async function buildQuote(i: BuildQuoteInput, deps: BuildQuoteDeps): Promise<QuoteAnswer> {
  const { dest, confident } = i.resolved
  const city = i.resolved.city ?? null
  const needsArea = cityChoicesOf(i.resolved)

  let exclude = quoteFilter(dest)
  if (i.pndBranchesUnavailable && !dest.pnd && (dest.district || dest.inValley)) exclude = exclude.filter(k => k !== 'PICKNDROP')

  // Nothing in the address matched anything and no partner has its part of the destination
  // (a matched Pick & Drop branch or a pin inside the valley is still quoted): asking could only guess.
  // The same when several areas matched and none is picked yet: the page shows the area choices
  // and the flat courier price is not chosen for the customer.
  const unresolved = !confident && exclude.length === ALL_PARTNERS
  const quoted = unresolved ? { options: [], errors: [] } : await deps.quoteAll(dest, i.parcel, { exclude })
  const options: DeliveryOption[] = [...quoted.options]

  // Express same-day: a paid upgrade on Pick & Drop, never in store-wide FREE mode (the order
  // route refuses it there). A flat fee, so never estimated.
  const expressAvailable = i.expressAvailable && i.rules.deliveryMode !== 'FREE'
  const firstPnd = options.find(o => o.provider === 'PICKNDROP')
  if (expressAvailable && firstPnd) {
    const meta = { ...firstPnd.meta }
    delete meta.estimated
    options.push({
      id: QUOTE_EXPRESS_ID, provider: 'PICKNDROP', providerLabel: firstPnd.providerLabel, name: 'Pick & Drop — Express (Same-day)',
      charge: QUOTE_EXPRESS_CHARGE, eta: 'Same day', estimated: false, meta: { ...meta, express: true },
    })
  }

  if (options.length === 0) options.push(fallback(i.anyPartnerActive, i.storeAddress))

  const priced: QuotedOption[] = options.map(o => {
    const r = deps.applyDeliveryRules({
      ...i.rules, baseCharge: o.charge, express: o.id === QUOTE_EXPRESS_ID, expressEligible: expressAvailable,
    })
    const token = deps.signQuote({
      provider: o.provider, optionId: o.id, name: o.name, charge: o.charge, finalCharge: r.finalCharge, dest, itemsHash: i.itemsHash,
    }, i.secret, i.now)
    return { ...o, finalCharge: r.finalCharge, free: r.free, freeReason: r.reason, token }
  })
  priced.sort((a, b) => a.finalCharge - b.finalCharge || a.charge - b.charge)

  return { resolved: dest, city, needsArea, options: priced, errors: quoted.errors, unresolved: unresolved && i.anyPartnerActive }
}
