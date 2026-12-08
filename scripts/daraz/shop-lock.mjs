// The lock a shop's catalog run holds (catalog-lib.mjs withShopLock), for the website's own price saves: a
// seller's shop rule and a product's own rule or typed price take the same lock, so a save lands either wholly
// before a run reads the rules or wholly after it has written its prices, never in between.
//
// The run takes a session lock, pg_try_advisory_lock(hashtext('daraz-catalog:' || <shop id>)). A save takes the
// transaction form of the same key, pg_try_advisory_xact_lock(hashtext(<catalogLockName(shop id)>)), which the
// database releases when the save's transaction ends. Pure: the caller hands in the one query.

const PREFIX = 'daraz-catalog:'

/** The text catalog-lib.mjs hashes for a shop's lock. */
export const catalogLockName = lockKey => `${PREFIX}${lockKey}`

export const LOCK_TRIES = 6
export const LOCK_WAIT_MS = 500
export const LOCK_BUSY = 'Prices are being copied from Daraz right now. Try again in a minute.'

/**
 * Asks for the lock a few times, a short wait apart, and gives up: a save never hangs behind a long run.
 *   tryLock  () → Promise<boolean>: one pg_try_advisory_xact_lock
 * → true when the lock is held (until the caller's transaction ends), false when the run still has it.
 */
export async function waitForShopLock(tryLock, { tries = LOCK_TRIES, waitMs = LOCK_WAIT_MS, sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  for (let i = 0; i < tries; i++) {
    if (await tryLock()) return true
    if (i < tries - 1) await sleep(waitMs)
  }
  return false
}

// The other side: a catalog run that finds the lock taken. A seller's rule save may hold it for as long as its
// transaction is allowed to run (SHOP_RULE_TIMEOUT_MS, 120 s, in src/lib/vendor/product-price.ts), so a run
// that gave up at once would skip that shop's copy for the day. catalog-sync.mjs asks again for a little longer
// than that before it says another run is in progress.
export const RUN_LOCK_TRIES = 14
export const RUN_LOCK_WAIT_MS = 10_000
