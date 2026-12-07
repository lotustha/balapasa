// Pure rules for the admin order page's "Delivery" panel. Types only, so node --test loads it.

import type { DeliveryOption, ProviderKey } from './types'

interface ChoiceOrder {
  shippingProvider: string | null
  shippingOption: string | null
  quotedCharge: number | null
  expressDelivery: boolean
}

function providerOf(order: ChoiceOrder): ProviderKey | null {
  const p = order.shippingProvider
  if (p === 'PATHAO' || p === 'PICKNDROP' || p === 'HELLOSERVICE') return p
  // Orders from before shippingProvider was always saved name the partner only in the option text.
  const t = (order.shippingOption ?? '').toLowerCase()
  if (t.includes('pathao')) return 'PATHAO'
  if (t.includes('pick')) return 'PICKNDROP'
  if (t.includes('hello')) return 'HELLOSERVICE'
  return null
}

/**
 * The option in a fresh quote list that the customer chose at checkout, or null when they chose
 * no partner (store pickup, fallback courier) or that partner no longer quotes. Of one partner's
 * options: the Express one when the order is Express, else the one at the saved quoted charge,
 * else the one the option text names, else the cheapest.
 */
export function customerChoiceId(options: DeliveryOption[], order: ChoiceOrder): string | null {
  const key = providerOf(order)
  if (!key) return null
  const mine = options.filter(o => o.provider === key)
  if (mine.length === 0) return null
  if (mine.length === 1) return mine[0].id

  const text = (order.shippingOption ?? '').toLowerCase()
  const cheapest = [...mine].sort((a, b) => a.charge - b.charge)[0]
  const express = order.expressDelivery ? mine.find(o => o.id.toLowerCase().includes('express')) : undefined
  return (
    express ??
    (order.quotedCharge !== null ? mine.find(o => o.charge === order.quotedCharge) : undefined) ??
    mine.find(o => text && text.includes(o.name.toLowerCase())) ??
    cheapest
  ).id
}

/**
 * After staff correct an address the partner's price can move. The customer's own charge does not
 * (spec section 8), so when the new price for the customer's partner differs from the saved quote
 * (or, with none saved, from what they paid) the panel points at "Change customer's delivery charge".
 */
export function quoteShift(o: { newQuote: number | null; quotedCharge: number | null; paid: number }): { differs: boolean; text: string | null } {
  const before = o.quotedCharge ?? (o.paid > 0 ? o.paid : null)
  if (o.newQuote === null || before === null) return { differs: false, text: null }
  const diff = o.newQuote - before
  if (Math.abs(diff) < 1) return { differs: false, text: null }
  const by = Math.round(Math.abs(diff))
  return {
    differs: true,
    text: `The new price is Rs ${Math.round(o.newQuote)}, Rs ${by} ${diff > 0 ? 'more' : 'less'} than Rs ${Math.round(before)}. The customer's charge stays as it was; use "Change customer's delivery charge" if it should change.`,
  }
}

/** Whether the panel's Book button can be pressed, and why not. */
export function canBook(o: { optionId: string | null; quoting: boolean; booking: boolean }): { ok: boolean; reason?: string } {
  if (o.booking) return { ok: false, reason: 'Booking' }
  if (o.quoting) return { ok: false, reason: 'Getting delivery options' }
  if (!o.optionId) return { ok: false, reason: 'Choose a delivery partner' }
  return { ok: true }
}
