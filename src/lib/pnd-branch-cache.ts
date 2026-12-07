// When the cached Pick & Drop branch list may be used, and what to keep after a fetch.
// Pure: no imports, so node --test can check it. getBranches (pickndrop.ts) does the fetch.
//
// A good list is kept for an hour. A failed, non-OK or empty answer is never stored as the
// list (checkout would lose Pick & Drop for the hour): the last good list is kept, and the
// next try waits a minute so a stalled endpoint is not asked on every quote.

export const BRANCH_TTL_MS = 3_600_000
export const BRANCH_RETRY_MS = 60_000
/** How long one branch-list request may take. */
export const BRANCH_FETCH_TIMEOUT_MS = 5_000

export interface BranchCacheEntry<T> {
  /** When `branches` was last fetched successfully (0 = never). */
  at: number
  branches: T[]
  /** When the last fetch failed, if it did after `at`. */
  failedAt?: number
}

/** True when the entry answers without a fetch: a good list within the hour, or a failure within the last minute. */
export function branchCacheUsable<T>(hit: BranchCacheEntry<T> | undefined, now: number): boolean {
  if (!hit) return false
  if (hit.failedAt !== undefined && now - hit.failedAt < BRANCH_RETRY_MS) return true
  return hit.branches.length > 0 && now - hit.at < BRANCH_TTL_MS
}

/** The entry after a fetch. `fetched` null (failed or not OK) or empty keeps the last good list. */
export function branchCacheAfterFetch<T>(hit: BranchCacheEntry<T> | undefined, fetched: T[] | null, now: number): BranchCacheEntry<T> {
  if (fetched && fetched.length > 0) return { at: now, branches: fetched }
  return { at: hit?.at ?? 0, branches: hit?.branches ?? [], failedAt: now }
}
