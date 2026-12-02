/**
 * Sets aside, and puts back, the settings that make a placed or confirmed order send something
 * real: the WhatsApp token (a message to the order's phone) and the shop's two notification mail
 * addresses. A setting is set aside by renaming its key ("isocheck-parked:<key>"), so its value is
 * never lost, and put back by renaming it again. Both are idempotent.
 *
 * Every manual step that places an order on a developer machine runs, in another terminal:
 *
 *   node scripts/vendor/quiet.mjs park        (exits 1, and says why, when the database is not quiet)
 *   ... place the order ...
 *   node scripts/vendor/quiet.mjs restore
 *   node scripts/vendor/quiet.mjs status      (what is live, what is set aside)
 *
 * The isolation check and the checkout characterization import park and restore.
 * The environment (WA_NOTIFY_URL, FCM_PRIVATE_KEY, a WhatsApp token in .env.local) cannot be set
 * aside from here: quietRefusal names it, and park refuses.
 */
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PARK_KEYS, PARKED_PREFIX, quietRefusal } from './isolation-rules.mjs'

export { PARK_KEYS, PARKED_PREFIX, quietRefusal }

/** Renames each key of `keys` that is in app_settings to its set-aside name. */
export async function park(db, keys = PARK_KEYS) {
  await db.query(`UPDATE app_settings SET key = '${PARKED_PREFIX}' || key WHERE key = ANY($1::text[])`, [keys])
}

/** Puts back every set-aside key whose own name is free again. */
export async function restore(db) {
  await db.query(
    `UPDATE app_settings SET key = substr(key, ${PARKED_PREFIX.length + 1})
      WHERE key LIKE '${PARKED_PREFIX}%' AND substr(key, ${PARKED_PREFIX.length + 1}) NOT IN (SELECT key FROM app_settings)`)
}

/** Each key of PARK_KEYS: live, set aside, both, or absent. */
export async function parkStatus(db) {
  const { rows } = await db.query('SELECT key FROM app_settings WHERE key = ANY($1::text[])', [[...PARK_KEYS, ...PARK_KEYS.map(k => PARKED_PREFIX + k)]])
  const have = new Set(rows.map(r => r.key))
  return Object.fromEntries(PARK_KEYS.map(k => [k,
    have.has(k) && have.has(PARKED_PREFIX + k) ? 'live, and an older value set aside'
      : have.has(k) ? 'live' : have.has(PARKED_PREFIX + k) ? 'set aside' : 'absent']))
}

const sameFile = (a, b) => resolve(a).toLowerCase() === resolve(b).toLowerCase()
const runAsCommand = process.argv[1] && sameFile(fileURLToPath(import.meta.url), process.argv[1])

if (runAsCommand) {
  const { config } = await import('dotenv')
  const { default: pg } = await import('pg')
  const { assertLocalOnly, databaseUrl } = await import('./local-only.mjs')
  config({ path: '.env.local', quiet: true })
  const what = process.argv[2]
  if (!['park', 'restore', 'status'].includes(what)) {
    console.error('usage: node scripts/vendor/quiet.mjs park|restore|status')
    process.exit(2)
  }
  assertLocalOnly('quiet')
  const db = new pg.Client({ connectionString: databaseUrl() })
  await db.connect()
  let code = 0
  try {
    if (what === 'park') await park(db)
    if (what === 'restore') await restore(db)
    const status = await parkStatus(db)
    for (const [key, state] of Object.entries(status)) console.log(`${key}: ${state}`)
    const refusal = quietRefusal({ env: process.env, settingKeys: (await db.query('SELECT key FROM app_settings')).rows.map(r => r.key) })
    if (what === 'park' && refusal !== null) {
      console.error(`not quiet: ${refusal}`)
      code = 1
    } else if (what !== 'restore') {
      console.log(refusal === null ? 'quiet: an order placed now sends no message' : `not quiet: ${refusal}`)
    }
  } finally {
    await db.end()
  }
  process.exit(code)
}
