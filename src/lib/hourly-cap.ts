// A process-wide cap on how often something may happen per window (e.g. WhatsApp sends per hour).
// Kept apart from rate-limit.ts on purpose: that Map is cleared when it fills up, and a global cap
// must not reset because many different visitors were counted. Pure: no imports.

export class HourlyCap {
  private count = 0
  private resetAt = 0
  readonly limit: number
  readonly windowMs: number

  constructor(limit: number, windowMs = 3_600_000) {
    this.limit = limit
    this.windowMs = windowMs
  }

  /** Counts one use and returns true, or returns false (counting nothing) when the cap is reached. */
  take(now = Date.now()): boolean {
    if (now >= this.resetAt) { this.count = 0; this.resetAt = now + this.windowMs }
    if (this.count >= this.limit) return false
    this.count++
    return true
  }
}
