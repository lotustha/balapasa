/**
 * Copies the Daraz videos the catalog run queued onto this server (see video-copy-lib.mjs). The
 * two catalog jobs do this themselves at their end; this is for running it by hand, for example
 * after ffmpeg has been installed, or to work through a long queue.
 *
 *   node scripts/daraz/video-copy.mjs [--dry-run] [--limit <videos>]
 */
import { useUtc } from './utc.mjs'
import { config } from 'dotenv'
import pg from 'pg'
import { loadControls } from './controls.mjs'
import { copyQueuedVideos, VIDEOS_PER_RUN } from './video-copy-lib.mjs'

config({ path: '.env.local', quiet: true })

const DRY_RUN = process.argv.includes('--dry-run')
const LIMIT = process.argv.includes('--limit') ? Number(process.argv[process.argv.indexOf('--limit') + 1]) : VIDEOS_PER_RUN
if (!(LIMIT > 0)) { console.error('usage: video-copy.mjs [--dry-run] [--limit <videos>]'); process.exit(2) }

const url = (process.env.DIRECT_URL ?? process.env.DATABASE_URL ?? '').replace(/\?.*$/, '')
if (!url) { console.error('DIRECT_URL / DATABASE_URL not set'); process.exit(2) }
const db = new pg.Client({ connectionString: url })
await db.connect()
await useUtc(db)

// The switch for pictures covers videos too: both are copies of Daraz's media onto this server.
if (!DRY_RUN && !(await loadControls(db)).copyImages) {
  console.log('video copy skipped: copying media is switched off in Settings → Daraz')
  await db.end()
  process.exit(0)
}

const result = await copyQueuedVideos(db, { limit: LIMIT, dryRun: DRY_RUN })
if (result.queued === 0) console.log('no videos waiting to be copied')
await db.end()
