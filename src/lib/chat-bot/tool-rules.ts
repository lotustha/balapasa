// Who may see which order through the bot's tools. Pure: no imports but a type, so it runs under node --test.
// The scope is built from the conversation's own context (who is signed in, which phone it came from)
// and the order code the customer typed. A phone, email or user id sent in a tool request is never read.
import type { ToolCtx } from './loop.ts'

export type OrderScope =
  | { kind: 'mine'; userId: string }
  | { kind: 'code'; code: string; userId: string | null; phoneDigits: string | null }
  | { kind: 'phone'; phoneDigits: string }
  | { kind: 'none' }

// order-code.ts imports the database, so it is not loaded here. It makes codes as
// "{STORE_PREFIX}-{PRODUCT_TAG}-{sequence}": capitals, digits and dashes, ending in a sequence of
// at least four digits (BLP-0001, BLP-AIRP-123-0001, BLP-WOOD-948-0012).
const ORDER_CODE = /^[A-Z0-9]+(?:-[A-Z0-9]+)*-\d{4,}$/
const MAX_CODE = 80

export function validOrderCode(code: string): boolean {
  return code.length <= MAX_CODE && ORDER_CODE.test(code)
}

/** The digits of a phone number with a Nepal country code (977) or trunk 0 taken off; null when too short to compare. */
export function phoneDigits(raw: string | null | undefined): string | null {
  let d = String(raw ?? '').replace(/\D/g, '')
  if (d.length === 13 && d.startsWith('977')) d = d.slice(3)
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1)
  return d.length >= 7 ? d : null
}

export function samePhone(a: string | null, b: string | null): boolean {
  const x = phoneDigits(a)
  const y = phoneDigits(b)
  return x !== null && y !== null && x === y
}

export function orderScope(ctx: ToolCtx, code?: string): OrderScope {
  const wanted = typeof code === 'string' ? code.trim().toUpperCase() : ''
  if (wanted === '') {
    if (ctx.userId) return { kind: 'mine', userId: ctx.userId }
    // On WhatsApp the number is proven by WhatsApp itself, so its orders are the customer's.
    // A privacy-id chat has no number and sees none.
    const proven = ctx.platform === 'WHATSAPP' ? phoneDigits(ctx.phone) : null
    return proven ? { kind: 'phone', phoneDigits: proven } : { kind: 'none' }
  }
  if (!validOrderCode(wanted)) return { kind: 'none' }
  const phone = phoneDigits(ctx.phone)
  // A guest proves the order is theirs with its phone; with no phone there is nothing to check against.
  if (!ctx.userId && phone === null) return { kind: 'none' }
  return { kind: 'code', code: wanted, userId: ctx.userId, phoneDigits: phone }
}

/**
 * May the person in `scope` see this order? Its owner (the signed-in account), or whoever holds the
 * phone it was delivered to or the phone of the buyer who ordered it for someone else. A scope with
 * no account and no phone, or an empty order phone, never matches.
 */
export function mayView(
  scope: OrderScope,
  order: { userId: string | null; phone: string | null; buyerPhone: string | null },
): boolean {
  if (scope.kind === 'none') return false
  if (scope.kind === 'phone') {
    return samePhone(order.phone, scope.phoneDigits) || samePhone(order.buyerPhone, scope.phoneDigits)
  }
  if (scope.userId !== null && order.userId !== null && order.userId === scope.userId) return true
  if (scope.kind !== 'code') return false
  return samePhone(order.phone, scope.phoneDigits) || samePhone(order.buyerPhone, scope.phoneDigits)
}

/**
 * Is a Pick & Drop quote for a place we actually know? A live answer means a branch matched the name.
 * The hand-tuned table answers every unknown name with its catch-all FAR zone, which is a guess for
 * the name, not a price for the place, so that one is not recognised (the named zones are).
 */
export function recognisedQuote(option: { estimated: boolean; zone: unknown }): boolean {
  return !option.estimated || (typeof option.zone === 'string' && option.zone !== '' && option.zone !== 'FAR')
}
