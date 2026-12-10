// Wallet top-up: a customer pays Bala Pasa through eSewa or Khalti and the same amount is added
// to their store credit, once, after the gateway confirms it. Off until an admin switches it
// on. Pure: no imports.

export interface TopUpConfig { enabled: boolean; min: number; max: number }

export const TOPUP_KEY = 'WALLET_TOPUP_JSON'
export const TOPUP_DEFAULTS: TopUpConfig = { enabled: false, min: 100, max: 10000 }
const FLOOR = 10, CEILING = 100_000

const whole = (v: unknown, fallback: number) => {
  const n = Math.round(Number(v))
  return Number.isFinite(n) ? Math.min(CEILING, Math.max(FLOOR, n)) : fallback
}

export function parseTopUpConfig(raw: string | null | undefined): TopUpConfig {
  let j: Record<string, unknown> = {}
  try { j = raw ? JSON.parse(raw) : {} } catch { j = {} }
  if (!j || typeof j !== 'object') j = {}
  const min = whole(j.min, TOPUP_DEFAULTS.min)
  const max = Math.max(min, whole(j.max, TOPUP_DEFAULTS.max))
  return { enabled: j.enabled === true, min, max }
}

const rs = (n: number) => `Rs. ${n.toLocaleString('en-US')}`

/** Why an amount cannot be topped up, or null when it can. */
export function topUpAmountError(cfg: TopUpConfig, amount: unknown): string | null {
  if (!cfg.enabled) return 'Wallet top-up is not available right now.'
  if (typeof amount !== 'number' || !Number.isInteger(amount)) return 'Enter the amount in whole rupees.'
  if (amount < cfg.min) return `Top up at least ${rs(cfg.min)}.`
  if (amount > cfg.max) return `Top up at most ${rs(cfg.max)} at a time.`
  return null
}

/** The gateway's confirmed amount (rupees, number or string) is exactly the top-up's. */
/**
 * Whether a top-up the gateway has just confirmed (paid, exactly its amount) may be credited:
 * while pending, or after the re-check gave up on it (FAILED) and the money arrived anyway.
 * Never once PAID, so it is credited once.
 */
export function topUpCreditable(status: string): boolean {
  return status === 'PENDING' || status === 'FAILED'
}

export function topUpPaidMatches(expected: number, paid: unknown): boolean {
  if (paid === '' || paid == null) return false
  // eSewa may write amounts with a thousands comma ("1,000.0").
  const n = typeof paid === 'string' ? Number(paid.replace(/,/g, '')) : Number(paid)
  return Number.isFinite(n) && Math.round(n * 100) === Math.round(expected * 100)
}
