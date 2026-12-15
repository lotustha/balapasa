// Session versions: a token carries the account's `sessionVersion` as `sv` when it is signed.
// Resetting or removing a password bumps the version, and /api/mobile/refresh then refuses older
// tokens. Tokens from before this existed have no `sv` and count as version 0. Pure: no imports.

/** The version a token was signed at: its `sv` when a non-negative whole number, else 0. */
export function tokenVersion(sv: unknown): number {
  return typeof sv === 'number' && Number.isInteger(sv) && sv >= 0 ? sv : 0
}

/** Whether a token signed at `sv` is older than the account's current version. */
export function sessionStale(sv: unknown, current: number): boolean {
  return tokenVersion(sv) < current
}
