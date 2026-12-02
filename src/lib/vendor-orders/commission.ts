// Commission rates and the commission of a vendor order. Import-free: the tests run it directly.
// Rates are whole basis points (500 = 5%). Amounts are integer paisa. The delivery charge carries no
// commission: the base is the items only.

export const BPS_MAX = 5000

const RATE_ERROR = 'Enter a rate between 0 and 50 percent' as const

/**
 * A rate typed as a percent ("5", 5.5) as basis points. At most one decimal place is accepted, so
 * 5.55 is refused: the form works in tenths of a percent, and a typing slip is not silently rounded.
 */
export function parseBps(raw: unknown): { bps: number } | { error: typeof RATE_ERROR } {
  let text: string
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return { error: RATE_ERROR }
    text = String(raw)
  } else if (typeof raw === 'string') {
    text = raw.trim()
  } else {
    return { error: RATE_ERROR }
  }
  if (!/^\d+(\.\d)?$/.test(text)) return { error: RATE_ERROR }
  const [whole, tenth = '0'] = text.split('.')
  const bps = Number(whole) * 100 + Number(tenth) * 10
  if (!Number.isSafeInteger(bps) || bps < 0 || bps > BPS_MAX) return { error: RATE_ERROR }
  return { bps }
}

export interface Rates { defaultBps: number; vendorBps: number | null; categoryBps: Record<string, number> }

/** The vendor's own rate replaces everything; else the category's; else the default. 0 is a rate. */
export function rateFor(categoryId: string | null, rates: Rates): number {
  if (rates.vendorBps != null) return rates.vendorBps
  if (categoryId != null && Object.prototype.hasOwnProperty.call(rates.categoryBps, categoryId)) {
    const c = rates.categoryBps[categoryId]
    if (typeof c === 'number') return c
  }
  return rates.defaultBps
}

/** round(amount × rate ÷ 10000), halves up. The one float multiplication on paisa, rounded at once. */
export function lineCommission(amountPaisa: number, bps: number): number {
  return Math.round(amountPaisa * bps / 10000)
}

export interface CommissionDetail { productId: string; categoryId: string | null; bps: number; basePaisa: number; commissionPaisa: number }

export function orderCommission(
  lines: { productId: string; categoryId: string | null; price: number; quantity: number }[],
  rates: Rates,
): { basePaisa: number; commissionPaisa: number; detail: CommissionDetail[] } {
  const detail: CommissionDetail[] = []
  let basePaisa = 0
  let commissionPaisa = 0
  for (const line of lines) {
    if (!Number.isFinite(line.price) || line.price < 0) throw new Error(`not a price: ${line.price}`)
    if (!Number.isSafeInteger(line.quantity) || line.quantity < 1) throw new Error(`not a quantity: ${line.quantity}`)
    const bps = rateFor(line.categoryId, rates)
    const base = Math.round(line.price * 100) * line.quantity
    const commission = lineCommission(base, bps)
    detail.push({ productId: line.productId, categoryId: line.categoryId, bps, basePaisa: base, commissionPaisa: commission })
    basePaisa += base
    commissionPaisa += commission
  }
  return { basePaisa, commissionPaisa, detail }
}

/** A recorded change of a rate: DEFAULT, VENDOR (scopeId the vendor) or CATEGORY (scopeId the category). */
export interface RateChange { scope: string; scopeId: string | null; newBps: number | null; effectiveAt?: Date; appliedAt?: Date | null }

/**
 * The recorded changes whose day has come and that are not written yet: what the tick writes.
 * A change dated ahead is not among them, so an order placed before its day freezes the old rate.
 */
export function dueChanges<T extends RateChange>(changes: T[], now: Date): T[] {
  return changes
    .filter(c => c.appliedAt == null && c.effectiveAt != null && c.effectiveAt.getTime() <= now.getTime())
    .sort((a, b) => a.effectiveAt!.getTime() - b.effectiveAt!.getTime())
}

/** The rates once these changes are written, for one vendor. null takes an override or a category rate away. */
export function ratesAfter(rates: Rates, changes: RateChange[], vendorId: string): Rates {
  const out: Rates = { defaultBps: rates.defaultBps, vendorBps: rates.vendorBps, categoryBps: { ...rates.categoryBps } }
  for (const c of changes) {
    if (c.scope === 'DEFAULT' && c.newBps != null) out.defaultBps = c.newBps
    else if (c.scope === 'VENDOR' && c.scopeId === vendorId) out.vendorBps = c.newBps
    else if (c.scope === 'CATEGORY' && c.scopeId) {
      if (c.newBps == null) delete out.categoryBps[c.scopeId]
      else out.categoryBps[c.scopeId] = c.newBps
    }
  }
  return out
}

/**
 * What saving a rate or a dated setting does. A value other than the one in force is a change.
 * The value in force, saved again while a change waits for its day, withdraws that change: it
 * is the only way an admin takes a scheduled raise back before it applies. With nothing
 * waiting it is no change at all.
 */
export function pendingDecision<T extends number | string | null>(submitted: T, inForce: T, hasPending: boolean): 'change' | 'withdraw' | 'same' {
  if (submitted !== inForce) return 'change'
  return hasPending ? 'withdraw' : 'same'
}
