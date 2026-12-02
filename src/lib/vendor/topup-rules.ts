// The vendor's money forms and the selling setup list, pure and import-free (node --test runs it):
// a top-up request, asking for credit back, the proof file, and whether a shop may start selling.
// Amounts arrive in rupees with at most two decimals and leave as whole paisa, without float sums.

/** The ledger's balance cap (credit-rules.mjs MAX_BALANCE_PAISA; a test holds the two equal). */
export const MAX_TOPUP_PAISA = 1_000_000_000
/** A proof photo or PDF: 5 MB at most. */
export const MAX_PROOF_BYTES = 5 * 1024 * 1024
export const PROOF_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf',
}
/** shop-state.ts SELLING_STALE_HOURS (a test holds the two equal). */
const SELLING_STALE_HOURS = 36

export const WITHDRAWAL_REFUSAL = 'You can ask for credit back once you have no open order and no running advertisement.'
export const PLATFORM_SELLS_ITSELF = 'This shop sells through the store itself.'
/** Removing a shop while website orders are in progress (the spec's exact sentence). */
export const OPEN_ORDERS_FIRST = 'Finish or cancel the open website orders first.'
/** Said on the top-up page before any money is sent (the spec's exact sentence). */
export const CREDIT_BACK = 'Unused credit is returned on request once you have no open order.'
/** Blanking a selling shop's pickup details. */
export const PICKUP_NEEDED = 'A shop that is selling on the website needs its pickup address, district and phone. Stop selling first to clear them.'

/** Upper case, letters and digits only: 'TXN123', 'txn-123' and 'TXN 123' are one key. */
export function referenceKey(reference: string): string {
  return reference.toUpperCase().replace(/[^A-Z0-9]/g, '')
}

/** Rupees with at most two decimals, as whole paisa; null for anything else (negative, 1e4, three decimals). */
function rupeesToPaisa(v: unknown): number | null {
  if (typeof v !== 'number' && typeof v !== 'string') return null
  if (typeof v === 'number' && !Number.isFinite(v)) return null
  const text = String(v).trim()
  const m = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(text)
  if (!m) return null
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'))
}

/** "Rs 500", "-Rs 22.50": the ledger's own wording (credit-rules.mjs formatRs; a test holds the two equal). */
export function formatPaisa(paisa: number): string {
  const sign = paisa < 0 ? '-' : ''
  const abs = Math.abs(paisa)
  const rupees = Math.floor(abs / 100).toLocaleString('en-IN')
  const rest = abs % 100
  return `${sign}Rs ${rupees}${rest ? '.' + String(rest).padStart(2, '0') : ''}`
}
const rs = formatPaisa

export function parseTopUp(raw: unknown, minRs: number):
  { method: 'BANK' | 'WALLET_QR'; amountPaisa: number; reference: string; referenceKey: string } | { error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'Fill in the top-up form.' }
  const r = raw as Record<string, unknown>
  if (r.method !== 'BANK' && r.method !== 'WALLET_QR') return { error: 'Choose how you paid: bank transfer or wallet QR.' }
  const amountPaisa = rupeesToPaisa(r.amount)
  if (amountPaisa === null) return { error: 'Enter the amount in rupees, with at most two decimals.' }
  if (amountPaisa < minRs * 100) return { error: `The smallest top-up is ${rs(minRs * 100)}.` }
  if (amountPaisa > MAX_TOPUP_PAISA) return { error: `A top-up can be at most ${rs(MAX_TOPUP_PAISA)}.` }
  if (typeof r.reference !== 'string') return { error: "Enter the payment's reference number." }
  const reference = r.reference.trim()
  if (reference.length < 4 || reference.length > 64) return { error: "Enter the payment's reference number: 4 to 64 characters." }
  const key = referenceKey(reference)
  if (!key) return { error: 'The reference must contain letters or digits.' }
  return { method: r.method, amountPaisa, reference, referenceKey: key }
}

/** Above 0, whole paisa, at most the available credit; where to send it, 10 to 500 characters. */
export function parseWithdrawal(raw: unknown, availablePaisa: number): { amountPaisa: number; payTo: string } | { error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'Fill in the form.' }
  const r = raw as Record<string, unknown>
  const amountPaisa = rupeesToPaisa(r.amount)
  if (amountPaisa === null || amountPaisa <= 0) return { error: 'Enter the amount in rupees, above 0 and with at most two decimals.' }
  if (availablePaisa <= 0) return { error: 'There is no unused credit to return.' }
  if (amountPaisa > availablePaisa) return { error: `You can ask for at most ${rs(availablePaisa)}, the credit not held for open orders.` }
  const payTo = typeof r.payTo === 'string' ? r.payTo.trim() : ''
  if (payTo.length < 10 || payTo.length > 500) return { error: 'Say where to send the money (bank, account number and name): 10 to 500 characters.' }
  return { amountPaisa, payTo }
}

export function withdrawalRefusal(v: { openOrders: number; runningBookings: number }): string | null {
  return v.openOrders > 0 || v.runningBookings > 0 ? WITHDRAWAL_REFUSAL : null
}

/** JPEG, PNG, WebP or PDF; at most 5 MB; required. */
export function proofRefusal(file: { size: number; type: string } | null): string | null {
  if (!file || file.size <= 0) return 'Attach a photo or PDF of the payment slip.'
  if (!PROOF_TYPES[file.type]) return 'The slip must be a JPEG, PNG or WebP photo, or a PDF.'
  if (file.size > MAX_PROOF_BYTES) return 'The slip must be 5 MB or smaller.'
  return null
}

export interface SellingShop {
  isPlatform: boolean
  status: string
  catalogSyncedAt: Date | null
  pickupAddress: string | null
  pickupDistrict: string | null
  phone: string | null
  deliversTo: string | null
  deliveryLocal: number | null
  deliveryElsewhere: number | null
}

const filled = (v: string | null | undefined) => typeof v === 'string' && v.trim() !== ''

/**
 * The spec's selling setup list, in words: an active shop with a catalog copy from the last 36
 * hours; pickup address, district and phone; where it delivers and the charges that needs; the
 * vendor's available credit above the floor. A platform shop is never ready.
 */
export function readyToSell(shop: SellingShop, credit: { availablePaisa: number; floorPaisa: number } | null, now: Date): { ready: boolean; missing: string[] } {
  if (shop.isPlatform) return { ready: false, missing: [PLATFORM_SELLS_ITSELF] }
  const missing: string[] = []
  if (shop.status !== 'ACTIVE') missing.push('Resume the shop: it must be active, not paused.')
  if (!shop.catalogSyncedAt || now.getTime() - shop.catalogSyncedAt.getTime() > SELLING_STALE_HOURS * 3_600_000) {
    missing.push(`Wait for a catalog copy from Daraz: the last good one must be under ${SELLING_STALE_HOURS} hours old.`)
  }
  if (!filled(shop.pickupAddress)) missing.push('Add your pickup address.')
  if (!filled(shop.pickupDistrict)) missing.push('Add your pickup district.')
  if (!filled(shop.phone)) missing.push("Add the shop's phone number.")
  const area = shop.deliversTo === 'NEPAL' || shop.deliversTo === 'LOCAL' ? shop.deliversTo : null
  if (!area) missing.push('Choose where the shop delivers.')
  if (shop.deliveryLocal == null) missing.push('Add the local delivery charge.')
  if (area === 'NEPAL' && shop.deliveryElsewhere == null) missing.push('Add the delivery charge for the rest of Nepal.')
  if (!credit || credit.availablePaisa <= credit.floorPaisa) missing.push('Top up: available credit must be above the credit floor.')
  return { ready: missing.length === 0, missing }
}
