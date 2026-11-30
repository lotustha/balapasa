/**
 * Sets the storefront's look on a developer's local database, for the look checks, and puts the
 * original back afterwards.
 *
 *   node scripts/look/set-draft.mjs --shell marketplace --preset <name>            the draft (published left alone)
 *   node scripts/look/set-draft.mjs --clear                                        no draft
 *   node scripts/look/set-draft.mjs --publish --shell marketplace --preset <name>  published, draft cleared
 *   node scripts/look/set-draft.mjs --restore                                      the original back, exactly
 *
 * Before its first write it copies the THEME_JSON row as it is (or the fact that there is none)
 * to .superpowers/sdd/2026-11-30-marketplace-look/theme-original.json, and never writes over that
 * file while it exists. --restore writes the copy back byte for byte (deleting the row when there
 * was none), deletes the file and prints "restored: <preset>, shell <shell>"; with no copy it only
 * clears a draft and prints "nothing to restore".
 *
 * By default it writes the row with pg: the development server renders every page on every
 * request, so the next page shows it. Against a production build, where the theme is inside
 * cached pages, add
 *   --via-route --base http://localhost:3000 --admin-cookie <the local admin's auth-token>
 * and a publish goes through the real POST /api/admin/theme (with confirmShell), whose
 * revalidatePath rebuilds the pages; --restore --via-route publishes the original's theme the same
 * way and then writes the original's exact text with pg.
 *
 * Local only: assertLocalOnly, and a --base that is not local is refused.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { config } from 'dotenv'
import pg from 'pg'
import { assertLocalOnly, databaseUrl } from '../vendor/local-only.mjs'
import { isLocalBase } from '../vendor/storefront-snapshot.mjs'
import { themeFor, originalToKeep, restorePlan, nextSetting } from './set-draft-rules.mjs'

config({ path: '.env.local', quiet: true })

const KEY = 'THEME_JSON'
export const SCRATCH = '.superpowers/sdd/2026-11-30-marketplace-look'
const KEPT = path.join(SCRATCH, 'theme-original.json')

const argv = process.argv.slice(2)
const has = name => argv.includes(name)
const arg = name => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null)

assertLocalOnly('set-draft')
const viaRoute = has('--via-route')
const base = (arg('--base') ?? 'http://localhost:3000').replace(/\/+$/, '')
if (viaRoute && !isLocalBase(base)) { console.error('refusing: --base must be a local server'); process.exit(2) }
const cookie = arg('--admin-cookie')
if (viaRoute && !cookie) { console.error('--via-route needs --admin-cookie <auth-token>'); process.exit(2) }

const form = has('--restore') ? 'restore' : has('--clear') ? 'clear' : has('--publish') ? 'publish' : arg('--shell') ? 'draft' : null
if (!form) {
  console.error('usage: set-draft.mjs --shell marketplace --preset <name> | --clear | --publish --shell marketplace --preset <name> | --restore [--via-route --base <url> --admin-cookie <token>]')
  process.exit(2)
}

const db = new pg.Client({ connectionString: databaseUrl() })
await db.connect()
const readRow = async () => (await db.query('SELECT value FROM app_settings WHERE key = $1', [KEY])).rows[0] ?? null
const writeRow = value => db.query(
  `INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, now()) ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = now()`, [KEY, value])
const hash = text => (text === null ? 'none' : createHash('sha256').update(text).digest('hex').slice(0, 16))

async function post(body) {
  const res = await fetch(`${base}/api/admin/theme`, {
    method: 'POST', headers: { 'content-type': 'application/json', cookie: `auth-token=${cookie}` }, body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`POST /api/admin/theme answered ${res.status}: ${(await res.text()).slice(0, 200)}`)
}

/** Keeps the original before the first write; a copy already kept is never written over. */
async function keepOriginal() {
  const kept = fs.existsSync(KEPT) ? JSON.parse(fs.readFileSync(KEPT, 'utf8')) : null
  const save = originalToKeep({ kept, row: await readRow() })
  if (!save) return
  fs.mkdirSync(SCRATCH, { recursive: true })
  fs.writeFileSync(KEPT, JSON.stringify(save))
  console.log(`kept the original setting (${save.existed ? `sha ${hash(save.value)}` : 'no row'}) in ${KEPT}`)
}

try {
  if (form === 'restore') {
    const saved = fs.existsSync(KEPT) ? JSON.parse(fs.readFileSync(KEPT, 'utf8')) : null
    const current = (await readRow())?.value ?? null
    const plan = restorePlan({ saved, current })
    if (viaRoute && saved) {
      // Through the route first, so its revalidatePath rebuilds the cached pages with the original's look.
      const original = saved.existed ? JSON.parse(saved.value).published ?? null : null
      const theme = original ?? {}
      await post({ action: 'publish', theme, confirmShell: theme.shell === 'marketplace' ? 'marketplace' : 'classic' })
    }
    if (plan.action === 'write') await writeRow(plan.value)
    if (plan.action === 'delete') await db.query('DELETE FROM app_settings WHERE key = $1', [KEY])
    const after = (await readRow())?.value ?? null
    if (saved) {
      const same = saved.existed ? after === saved.value : after === null
      if (!same) throw new Error('the setting read back is not the original: theme-original.json is kept')
      fs.rmSync(KEPT)
    }
    console.log(`${plan.message}${saved ? ` (sha ${hash(after)})` : ''}`)
  } else {
    // A wrong name is refused before anything is kept or written.
    const theme = form === 'clear' ? null : themeFor({ preset: arg('--preset'), shell: arg('--shell') })
    await keepOriginal()
    const current = (await readRow())?.value ?? null
    if (form === 'clear') {
      await writeRow(nextSetting({ current, form: 'clear' }))
      console.log('draft cleared')
    } else {
      if (form === 'publish' && viaRoute) await post({ action: 'publish', theme, confirmShell: theme.shell })
      else await writeRow(nextSetting({ current, form, theme }))
      console.log(`${form === 'publish' ? 'published' : 'drafted'}: ${theme.preset}, shell ${theme.shell}`)
    }
  }
} catch (err) {
  console.error(`FAILED: ${err.message}`)
  process.exitCode = 1
} finally {
  await db.end()
}
