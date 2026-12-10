// /api/orders and a delivery quote token (spec section 6): when the body carries `quoteToken`, the
// delivery charge, partner, option and destination come from the signed quote, never from the
// request. A token that is bad, expired, made for another cart, or an Express quote whose same-day
// window has closed is refused, and the client asks for delivery again.
//
// Pure: type imports only. verifyQuote, hashItems and the same-day check come in through `deps`
// (a .ts value import would need allowImportingTsExtensions); the route passes the real ones.

import type { QuotePayload, VerifyResult } from './quote-token'
import type { Destination } from './types'

/** The 400 the client answers by quoting delivery again (code 'REQUOTE'). */
export const REQUOTE_ERROR = 'Delivery price expired, please choose delivery again'

/** QUOTE_EXPRESS_ID in quote.ts: the option id of an Express quote (order-quote.test.mjs checks). */
export const ORDER_EXPRESS_ID = 'pnd-express'

export type OrderQuote = { ok: false } | { ok: true; payload: QuotePayload; express: boolean; city: string }

export interface OrderQuoteDeps {
  /** verifyQuote with the quote secret and the current time. */
  verify: (token: string) => VerifyResult
  hashItems: (items: { productId: string; variantId?: string | null; quantity: number; offerId?: string | null }[]) => string
  /** Express same-day can still happen for this destination now (expressEligibility). */
  expressOpen: (dest: Destination) => boolean
}

/** Absent, null or '' is an old client (web bundle, Flutter apps): today's path, untouched. */
export function hasQuoteToken(body: { quoteToken?: unknown }): boolean {
  return body.quoteToken !== undefined && body.quoteToken !== null && body.quoteToken !== ''
}

/**
 * The order body's lines as /api/shipping/quote hashed its request lines: orders send `id`, the
 * quote `productId`; a variantId that is not a non-empty string is null; quantity as a number.
 * `offerId` (a store offer) is there only when the line names one, so a line without stays the
 * three keys it always was.
 */
export function orderLinesForHash(items: unknown): { productId: string; variantId: string | null; quantity: number; offerId?: string }[] {
  if (!Array.isArray(items)) return []
  return items.map(it => {
    const o = (it ?? {}) as Record<string, unknown>
    return {
      productId: typeof o.id === 'string' ? o.id : '',
      variantId: typeof o.variantId === 'string' && o.variantId ? o.variantId : null,
      quantity:  Number(o.quantity),
      ...(typeof o.offerId === 'string' && o.offerId ? { offerId: o.offerId } : {}),
    }
  })
}

/**
 * What Order.city holds for a quoted destination, so existing screens keep working. The district
 * when nothing nearer is known; '' only when the address matched nothing (the route then keeps
 * the city the page sent).
 */
export function orderCity(dest: Destination): string {
  return dest.municipality ?? dest.hsn?.cityName ?? dest.pnd?.branch ?? dest.district ?? ''
}

export function readOrderQuote(token: unknown, items: unknown, deps: OrderQuoteDeps): OrderQuote {
  const v = deps.verify(typeof token === 'string' ? token : '')
  if (!v.ok) return { ok: false }
  // Review Focus 4: a token replayed with a changed cart never charges the stale price.
  if (deps.hashItems(orderLinesForHash(items)) !== v.payload.itemsHash) return { ok: false }
  const express = v.payload.optionId === ORDER_EXPRESS_ID
  // A 30-minute quote can outlive the same-day cutoff: re-checked as the no-token path does.
  if (express && !deps.expressOpen(v.payload.dest)) return { ok: false }
  return { ok: true, payload: v.payload, express, city: orderCity(v.payload.dest) }
}
