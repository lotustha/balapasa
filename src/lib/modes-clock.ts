// The small decisions behind "cached pages catch up at a boundary" (a mode starting or ending):
// when the server marks the storefront for rebuilding, and when a page open in a browser asks for
// that and refreshes itself. Pure and import-free, so `node --test` loads it directly.

/**
 * Server: `latest` is the last boundary at or before now, `marker` the boundary this process last
 * rebuilt for (null since it started). Rebuild once per boundary, never without one.
 */
export function settleDecision(latest: Date | null, marker: number | null): { revalidate: boolean; marker: number | null } {
  if (!latest) return { revalidate: false, marker }
  const at = latest.getTime()
  if (marker !== null && at <= marker) return { revalidate: false, marker }
  return { revalidate: true, marker: at }
}

/** Server: how long one process trusts the boundaries it last read before reading them again. */
export const BOUNDARY_CACHE_MS = 30_000

/** Server: true while the boundaries read at `readAtMs` may be used again (null = never read). */
export function boundariesFresh(readAtMs: number | null, nowMs: number): boolean {
  return readAtMs !== null && nowMs >= readAtMs && nowMs - readAtMs < BOUNDARY_CACHE_MS
}

/** Browser: true once per `nextChangeAt` value, and only when that instant has passed. */
export function shouldSettle(nextChangeAt: string | null, nowMs: number, lastSettledFor: string | null): boolean {
  if (!nextChangeAt || nextChangeAt === lastSettledFor) return false
  const at = Date.parse(nextChangeAt)
  return Number.isFinite(at) && at <= nowMs
}

/** After the first refresh, at most this many more, this long after the one before. */
export const REFRESH_RETRY_MS = [2000, 10000]

/**
 * Browser: a rebuild is only marked by the settle call; the next visit may still be served the old
 * page while the new one is made. So when the freshly rendered page still carries the past
 * `nextChangeAt` we settled for, wait this many ms and refresh again; null means stop. A page that
 * shows a new value (or none) is never retried.
 */
export function retryAfter(renderedNextChangeAt: string | null, settledFor: string | null, retriesDone: number): number | null {
  if (!renderedNextChangeAt || renderedNextChangeAt !== settledFor) return null
  if (!Number.isInteger(retriesDone) || retriesDone < 0 || retriesDone >= REFRESH_RETRY_MS.length) return null
  return REFRESH_RETRY_MS[retriesDone]
}

/** setTimeout holds at most this many ms; a later instant is waited for in steps. */
export const MAX_TIMEOUT_MS = 2 ** 31 - 1

/** How long to sleep before looking at `nextChangeAt` again: 0 when it has passed. */
export function sleepFor(nextChangeAt: string, nowMs: number): number {
  const at = Date.parse(nextChangeAt)
  if (!Number.isFinite(at)) return MAX_TIMEOUT_MS
  return Math.min(Math.max(0, at - nowMs), MAX_TIMEOUT_MS)
}
