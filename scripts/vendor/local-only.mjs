/**
 * The one guard for developer-only scripts: the seeds, any --fixture run, the storefront snapshot
 * and the isolation check. They write throwaway rows or read the store as a customer would, and
 * must never do so on the server.
 *
 * A local database host proves nothing by itself: the production database runs on the server, so
 * its host is localhost there too. Hence the opt-in, which exists only in a developer's .env.local.
 *
 * Call assertLocalOnly() after .env.local has been loaded and before connecting.
 */

const LOCAL_DB = /@(localhost|127\.0\.0\.1)[:/]/

/** Why this script must not run here, or null when it may. Pure. */
export function localOnlyRefusal({ env, cwd, url }) {
  if (env.ALLOW_SEED_DB !== '1') return 'set ALLOW_SEED_DB=1 in .env.local on a developer machine'
  if (env.NODE_ENV === 'production') return 'NODE_ENV is production'
  if (String(cwd).replace(/\\/g, '/').startsWith('/www/')) return 'this checkout is under /www/'
  if (!LOCAL_DB.test(url)) return 'the database is not local'
  return null
}

/** The string every script and `prisma db push` connect with. */
export function databaseUrl(env = process.env) {
  return (env.DIRECT_URL ?? env.DATABASE_URL ?? '').replace(/\?.*$/, '')
}

/** Stops the process (exit 2) unless this is a developer machine on a local database. */
export function assertLocalOnly(what) {
  const message = localOnlyRefusal({ env: process.env, cwd: process.cwd(), url: databaseUrl() })
  if (message === null) return
  console.error(`refusing: ${what} only runs on a developer machine against a local database: ${message}`)
  process.exit(2)
}
