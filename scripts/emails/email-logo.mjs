/**
 * One-off: the PNG copy of the store logo set before mails had one. From now on the admin
 * settings route writes it on every save of the logo; this does it once for the current one.
 *
 *   node scripts/emails/email-logo.mjs [--production] [--apply]
 *
 * A dry run unless --apply: it prints the logo, where the copy would go and whether the file is
 * there, and changes nothing. With --apply it writes uploads/images/<name>.png next to the WebP
 * and stores its path under STORE_LOGO_EMAIL_URL. Run it from the app folder (the one whose
 * uploads/ the site serves). Like the other scripts usable on the live database, anywhere that is
 * not a developer machine on a local database it asks for --production and refuses without it.
 * A logo that is not an uploaded WebP needs nothing: mails use it as it is. Until this runs (or
 * the logo is saved again) mails show the WebP itself, which only Outlook on the desktop misses.
 * The steps are in docs/email-images-deploy.md.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { databaseUrl, localOnlyRefusal } from '../vendor/local-only.mjs'
import { runRefusal } from '../vendor/hide-vendor-products.mjs'
import { logoPngPath, writeLogoPng } from './logo-png.mjs'

export const EMAIL_LOGO_KEY = 'STORE_LOGO_EMAIL_URL'

async function main() {
  const { config } = await import('dotenv')
  const { default: pg } = await import('pg')
  // Renamed: the React hooks lint rule reads any use* call as a hook.
  const { useUtc: setUtc } = await import('../daraz/utc.mjs')
  config({ path: '.env.local', quiet: true })

  const apply = process.argv.includes('--apply')
  const production = process.argv.includes('--production')

  const url = databaseUrl()
  if (!url) { console.error('DIRECT_URL / DATABASE_URL not set'); process.exit(2) }
  let host = 'unknown host'
  try { host = new URL(url).host } catch { /* printed as unknown */ }
  console.log(`database: ${host}`)
  const refusal = runRefusal({ notLocal: localOnlyRefusal({ env: process.env, cwd: process.cwd(), url }), production })
  if (refusal) { console.error(refusal); process.exit(2) }

  const db = new pg.Client({ connectionString: url })
  await db.connect()
  try {
    await setUtc(db) // NOW() must land in updated_at as UTC, which is how the site reads it
    const rows = (await db.query(`SELECT key, value FROM app_settings WHERE key IN ('STORE_LOGO_URL', $1)`, [EMAIL_LOGO_KEY])).rows
    const logo = rows.find(r => r.key === 'STORE_LOGO_URL')?.value ?? ''
    const stored = rows.find(r => r.key === EMAIL_LOGO_KEY)?.value ?? ''
    console.log(`logo: ${logo || '(not set: mails use /logo.png)'}`)
    console.log(`mail copy stored: ${stored || '(none)'}`)

    const png = logoPngPath(logo)
    if (!png) {
      console.log('not an uploaded WebP: nothing to do, mails use the logo as it is')
      return
    }
    const source = join(process.cwd(), ...logo.trim().split('/').filter(Boolean))
    if (!existsSync(source)) {
      console.error(`the logo file is not here: ${source}. Run this from the app folder.`)
      process.exitCode = 1
      return
    }
    console.log(`copy: ${png}${existsSync(join(process.cwd(), ...png.split('/').filter(Boolean))) ? ' (file exists, would be rewritten)' : ''}`)
    if (!apply) {
      console.log('dry run: nothing was written. Pass --apply to write the copy and store it.')
      return
    }
    const written = await writeLogoPng(process.cwd(), logo)
    await db.query(
      `INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, NOW())
       ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = NOW()`,
      [EMAIL_LOGO_KEY, written],
    )
    console.log(`written and stored: ${written}. Mails sent from now on show it.`)
  } catch (err) {
    console.error(`FAILED: ${err.message}`)
    process.exitCode = 1
  } finally {
    await db.end()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
