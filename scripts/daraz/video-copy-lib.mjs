// Copies the Daraz videos the catalog run queued (catalog-lib.mjs, queueVideos) onto this server:
// download from a Daraz host inside the limits of src/lib/video/rules.mjs, convert to the web
// copy with its cover (src/lib/video/ffmpeg.mjs), point the product at it. Used at the end of
// daily-sync.mjs and catalog-sync.mjs, and by video-copy.mjs on its own.
//
// A product is done once: it leaves the QUEUED state as READY or FAILED, and the catalog run
// only queues it again when Daraz's address for its video changes. A download that failed for a
// reason that may pass (the network, a busy host) stays QUEUED for the next run.
//
// Files go where the admin's uploads go: uploads/videos/<stem>.mp4 and
// uploads/images/<stem>-poster.jpg. The downloaded original is removed either way.
import { mkdir, unlink } from 'node:fs/promises'
import path from 'node:path'
import { createId } from '@paralleldrive/cuid2'
import { LISTED_SHOP_SQL } from './connections.mjs'
import { haveFfmpeg, optimiseVideo } from '../../src/lib/video/ffmpeg.mjs'
import { downloadDarazVideo } from '../../src/lib/video/download.mjs'
import { isDarazMediaUrl, posterAddress, stemOfAddress, videoAddress, videoStem } from '../../src/lib/video/rules.mjs'

/** How many videos one run converts; the rest stay queued for the next. */
export const VIDEOS_PER_RUN = 15

const dirs = () => ({
  videos: path.join(process.cwd(), 'uploads', 'videos'),
  images: path.join(process.cwd(), 'uploads', 'images'),
  work: path.join(process.cwd(), 'private-uploads', 'video-copy'),
})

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

/**
 * @param {import('pg').Client} db
 * @param {{ limit?: number, dryRun?: boolean, log?: (line: string) => void, tools?: object }} [options]
 *   tools: { haveFfmpeg, download, optimise } for tests; the real ones otherwise
 * @returns {Promise<{ queued: number, copied: number, reused: number, failed: number, later: number, skipped?: string }>}
 */
export async function copyQueuedVideos(db, { limit = VIDEOS_PER_RUN, dryRun = false, log = console.log, tools = {} } = {}) {
  const has = tools.haveFfmpeg ?? haveFfmpeg
  const download = tools.download ?? downloadDarazVideo
  const optimise = tools.optimise ?? optimiseVideo
  // Only products of listed shops (a product with no shop is the house shop's), as for pictures.
  const rows = (await db.query(
    `SELECT p.id, p.name, p.video_source AS source, p.video_url AS current
       FROM products p LEFT JOIN shops s ON s.id = p.shop_id
      WHERE p.video_status = 'QUEUED' AND p.video_source IS NOT NULL AND ${LISTED_SHOP_SQL}
      ORDER BY p.updated_at DESC, p.id`)).rows
  const out = { queued: rows.length, copied: 0, reused: 0, failed: 0, later: 0 }
  if (rows.length === 0) return out
  if (dryRun) { log(`videos waiting to be copied from Daraz: ${rows.length}`); return out }
  if (!(await has())) {
    log(`videos waiting to be copied from Daraz: ${rows.length}. ffmpeg is not installed on this server, so none was copied.`)
    return { ...out, later: rows.length, skipped: 'ffmpeg' }
  }

  const d = dirs()
  await Promise.all([d.videos, d.images, d.work].map(dir => mkdir(dir, { recursive: true })))
  const todo = rows.slice(0, limit)
  out.later = rows.length - todo.length

  // The write names the address the row was read with: a product whose video changed meanwhile is left alone.
  const settle = (row, status, url, poster) => db.query(
    `UPDATE products SET video_status = $1, video_url = COALESCE($2, video_url), video_poster = COALESCE($3, video_poster)
      WHERE id = $4 AND video_status = 'QUEUED' AND video_source = $5`, [status, url, poster, row.id, row.source])

  for (const row of todo) {
    if (!isDarazMediaUrl(row.source)) { await settle(row, 'FAILED', null, null); out.failed++; continue }

    // The same Daraz video on another product is already here: no second download.
    const twin = (await db.query(
      `SELECT video_url AS url, video_poster AS poster FROM products
        WHERE video_source = $1 AND video_status = 'READY' AND video_url IS NOT NULL AND id <> $2 LIMIT 1`, [row.source, row.id])).rows[0]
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
      const made = got.ok ? await optimise({ input: original, output: video, poster }) : got
      if (!made.ok) {
        log(`  video of "${String(row.name).slice(0, 40)}": ${made.error}`)
        if (made.permanent) { await settle(row, 'FAILED', null, null); out.failed++ } else out.later++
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
  log(`videos copied from Daraz: ${out.copied}${out.reused ? `, ${out.reused} shared with another product` : ''}${out.failed ? `, ${out.failed} could not be used` : ''}${out.later ? `, ${out.later} left for the next run` : ''}`)
  return out
}
