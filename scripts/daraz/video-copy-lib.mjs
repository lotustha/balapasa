// Copies the Daraz videos the catalog run queued (catalog-lib.mjs, queueVideos) onto this server:
// download from a Daraz host inside the limits of src/lib/video/rules.mjs, convert to the web
// copy with its cover (src/lib/video/ffmpeg.mjs), point the product at it. Used at the end of
// daily-sync.mjs and catalog-sync.mjs, and by video-copy.mjs on its own.
//
// One product at a time is claimed, in one statement (FOR UPDATE SKIP LOCKED, and a stamp in
// video_attempt_at): two runs at once never take the same product, and a claimed product is left
// alone by every other run for DARAZ_CLAIM_MINUTES. The queue is worked in the order of the last
// try, never-tried first, so a video that keeps failing cannot hold the others back; it is given
// up as FAILED after DARAZ_MAX_ATTEMPTS tries, with the reason in the log. A run stops taking
// new videos after its time budget (20 minutes), whatever is left.
//
// A product leaves the QUEUED state as READY or FAILED, and the catalog run only queues it again
// when Daraz's address for its video changes (its query string aside).
//
// Files go where the admin's uploads go: uploads/videos/<stem>.mp4 and
// uploads/images/<stem>-poster.jpg. The download and ffmpeg's unfinished output are in
// private-uploads/video-copy/, which is not served; leftovers of a run that died are cleared at
// the start of the next.
import { mkdir, readdir, stat, unlink } from 'node:fs/promises'
import path from 'node:path'
import { createId } from '@paralleldrive/cuid2'
import { LISTED_SHOP_SQL } from './connections.mjs'
import { haveFfmpeg, optimiseVideo } from '../../src/lib/video/ffmpeg.mjs'
import { downloadDarazVideo } from '../../src/lib/video/download.mjs'
import {
  DARAZ_CLAIM_MINUTES, DARAZ_COPY_BUDGET_MS, DARAZ_MAX_ATTEMPTS, DOWNLOAD_LEFTOVER_MS,
  darazAttempt, isDarazMediaUrl, posterAddress, staleLeftovers, stemOfAddress, videoAddress, videoStem,
} from '../../src/lib/video/rules.mjs'

/** How many videos one run converts; the rest stay queued for the next. */
export const VIDEOS_PER_RUN = 15

const dirs = () => ({
  videos: path.join(process.cwd(), 'uploads', 'videos'),
  images: path.join(process.cwd(), 'uploads', 'images'),
  work: path.join(process.cwd(), 'private-uploads', 'video-copy'),
})

const QUEUED_SQL = `p.video_status = 'QUEUED' AND p.video_source IS NOT NULL AND ${LISTED_SHOP_SQL}`

/** Takes the next product for this run alone, or nothing. Only products of listed shops, as for pictures. */
export const CLAIM_SQL =
  `UPDATE products SET video_attempt_at = now(), video_attempts = COALESCE(video_attempts, 0) + 1
    WHERE id = (SELECT p.id FROM products p LEFT JOIN shops s ON s.id = p.shop_id
                 WHERE ${QUEUED_SQL}
                   AND COALESCE(p.video_attempts, 0) < $2
                   AND (p.video_attempt_at IS NULL OR p.video_attempt_at < now() - make_interval(mins => $1))
                 ORDER BY p.video_attempt_at ASC NULLS FIRST, p.id
                 LIMIT 1 FOR UPDATE OF p SKIP LOCKED)
      AND video_status = 'QUEUED'
    RETURNING id, name, video_source AS source, video_url AS current, video_attempts AS attempts`

/**
 * Gives up the products whose tries are used up without one of them ever ending: a try is
 * counted when the product is claimed, so a video that stops the whole process every time (and
 * so never comes back with a failure) still reaches the limit. Not one claimed a moment ago:
 * another run may be on its last try right now.
 */
export const GIVE_UP_SQL =
  `UPDATE products SET video_status = 'FAILED'
    WHERE video_status = 'QUEUED' AND video_source IS NOT NULL AND COALESCE(video_attempts, 0) >= $2
      AND (video_attempt_at IS NULL OR video_attempt_at < now() - make_interval(mins => $1))
    RETURNING id, name`

async function removeIfUnused(db, address) {
  const stem = stemOfAddress(address)
  if (!stem) return
  const used = (await db.query(`SELECT 1 FROM products WHERE video_url = $1 OR video_pending = $1 LIMIT 1`, [address])).rowCount
  if (used) return
  const d = dirs()
  await unlink(path.join(d.videos, `${stem}.mp4`)).catch(() => {})
  await unlink(path.join(d.images, `${stem}-poster.jpg`)).catch(() => {})
  await db.query(`DELETE FROM media_assets WHERE url = $1`, [address])
}

/** Removes what a run that died left in the work folder. */
async function clearLeftovers(dir, now) {
  const names = await readdir(dir).catch(() => [])
  const files = (await Promise.all(names.map(async name => ({ name, mtimeMs: await stat(path.join(dir, name)).then(s => s.mtimeMs, () => null) })))).filter(f => f.mtimeMs !== null)
  await Promise.all(staleLeftovers(files, now, DOWNLOAD_LEFTOVER_MS).map(name => unlink(path.join(dir, name)).catch(() => {})))
}

/**
 * @param {import('pg').Client} db
 * @param {{ limit?: number, dryRun?: boolean, budgetMs?: number, log?: (line: string) => void, tools?: object }} [options]
 *   budgetMs: no new video is started after this long;
 *   tools: { haveFfmpeg, download, optimise, now } for tests; the real ones otherwise
 * @returns {Promise<{ queued: number, copied: number, reused: number, failed: number, later: number, skipped?: string, stopped?: string }>}
 */
export async function copyQueuedVideos(db, { limit = VIDEOS_PER_RUN, dryRun = false, budgetMs = DARAZ_COPY_BUDGET_MS, log = console.log, tools = {} } = {}) {
  const has = tools.haveFfmpeg ?? haveFfmpeg
  const download = tools.download ?? downloadDarazVideo
  const optimise = tools.optimise ?? optimiseVideo
  const now = tools.now ?? Date.now
  const queued = Number((await db.query(
    `SELECT count(*)::int AS n FROM products p LEFT JOIN shops s ON s.id = p.shop_id WHERE ${QUEUED_SQL}`)).rows[0]?.n ?? 0)
  const out = { queued, copied: 0, reused: 0, failed: 0, later: 0 }
  if (queued === 0) return out
  if (dryRun) { log(`videos waiting to be copied from Daraz: ${queued}`); return out }
  if (!(await has())) {
    log(`videos waiting to be copied from Daraz: ${queued}. ffmpeg is not installed on this server, so none was copied.`)
    return { ...out, later: queued, skipped: 'ffmpeg' }
  }

  const d = dirs()
  await Promise.all([d.videos, d.images, d.work].map(dir => mkdir(dir, { recursive: true })))
  await clearLeftovers(d.work, now())
  const started = now()

  // The write names the address the row was read with: a product whose video changed meanwhile is left alone.
  const settle = (row, status, url, poster) => db.query(
    `UPDATE products SET video_status = $1, video_url = COALESCE($2, video_url), video_poster = COALESCE($3, video_poster)
      WHERE id = $4 AND video_status = 'QUEUED' AND video_source = $5`, [status, url, poster, row.id, row.source])
  const title = row => `video of "${String(row.name).slice(0, 40)}"`

  for (const row of (await db.query(GIVE_UP_SQL, [DARAZ_CLAIM_MINUTES, DARAZ_MAX_ATTEMPTS])).rows ?? []) {
    log(`  ${title(row)}: given up after ${DARAZ_MAX_ATTEMPTS} tries that never finished`)
    out.failed++
  }

  for (let taken = 0; taken < limit; taken++) {
    if (now() - started >= budgetMs) {
      out.stopped = 'time'
      log(`  the time for videos in this run (${Math.round(budgetMs / 60_000)} minutes) is used up`)
      break
    }
    const row = (await db.query(CLAIM_SQL, [DARAZ_CLAIM_MINUTES, DARAZ_MAX_ATTEMPTS])).rows[0]
    if (!row) break

    if (!isDarazMediaUrl(row.source)) {
      log(`  ${title(row)}: not an address on a Daraz host; given up`)
      await settle(row, 'FAILED', null, null); out.failed++; continue
    }

    // The same Daraz video on another product is already here: no second download. Compared
    // without the query string, which Daraz changes without changing the video.
    const twin = (await db.query(
      `SELECT video_url AS url, video_poster AS poster FROM products
        WHERE split_part(video_source, '?', 1) = split_part($1, '?', 1) AND video_status = 'READY' AND video_url IS NOT NULL AND id <> $2 LIMIT 1`, [row.source, row.id])).rows[0]
    if (twin) {
      await settle(row, 'READY', twin.url, twin.poster)
      if (row.current && row.current !== twin.url) await removeIfUnused(db, row.current)
      out.reused++
      continue
    }

    const stem = videoStem(row.name, createId().slice(0, 10))
    const original = path.join(d.work, `${stem}.download`)
    const video = path.join(d.videos, `${stem}.mp4`)
    const poster = path.join(d.images, `${stem}-poster.jpg`)
    try {
      const got = await download(row.source, original)
      // Another conversion on this machine is waited for, but not past this run's time.
      const made = got.ok ? await optimise({ input: original, output: video, poster, workDir: d.work, lockWaitMs: Math.max(0, budgetMs - (now() - started)) }) : got
      if (!made.ok) {
        if (made.busy) {
          // Nothing was tried: the try is not counted, and the run ends here (the machine is busy).
          await db.query(`UPDATE products SET video_attempts = GREATEST(COALESCE(video_attempts, 1) - 1, 0), video_attempt_at = NULL WHERE id = $1 AND video_status = 'QUEUED'`, [row.id])
          out.stopped = 'busy'
          log(`  ${title(row)}: ${made.error} Left for the next run.`)
          break
        }
        const attempts = Number(row.attempts) || 1
        if (darazAttempt({ permanent: Boolean(made.permanent), attempts }) === 'failed') {
          log(`  ${title(row)}: given up after ${attempts} ${attempts === 1 ? 'try' : 'tries'}: ${made.error}`)
          await settle(row, 'FAILED', null, null); out.failed++
        } else {
          log(`  ${title(row)}: ${made.error} (try ${attempts} of ${DARAZ_MAX_ATTEMPTS}; tried again in a later run)`)
        }
        continue
      }
      const done = await settle(row, 'READY', videoAddress(stem), posterAddress(stem))
      if (done.rowCount === 0) {
        // Changed while it was being converted: the copy is nobody's.
        await unlink(video).catch(() => {})
        await unlink(poster).catch(() => {})
        continue
      }
      await db.query(
        `INSERT INTO media_assets (id, url, filename, mime_type, size_bytes, kind, source, tags, created_at, updated_at)
         VALUES ($1,$2,$3,'video/mp4',$4,'video','external','{}',now(),now()) ON CONFLICT (url) DO NOTHING`,
        [createId(), videoAddress(stem), `${stem}.mp4`, made.bytes])
      if (row.current) await removeIfUnused(db, row.current)
      out.copied++
    } finally {
      await unlink(original).catch(() => {})
    }
  }
  out.later = Math.max(0, queued - out.copied - out.reused - out.failed)
  log(`videos copied from Daraz: ${out.copied}${out.reused ? `, ${out.reused} shared with another product` : ''}${out.failed ? `, ${out.failed} could not be used` : ''}${out.later ? `, ${out.later} left for a later run` : ''}`)
  return out
}
