import 'server-only'
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from 'fs/promises'
import { join } from 'path'
import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/prisma'
import { recordMediaAsset } from '@/lib/upload'
import { haveFfmpeg, headOf, moveInto, optimiseVideo, probeFile } from './ffmpeg.mjs'
import { lockIsDead, tryLock } from './machine-lock.mjs'
import { receiveToFile } from './receive.mjs'
import { convertWaiting } from './worker.mjs'
import {
  NEEDS_FFMPEG_FORMAT, NOT_A_VIDEO, TOO_BIG, UPLOAD_MAX_BYTES,
  containerOf, extOfKind, fileState, pendingRowDecision, pendingWork, posterAddress, removableVideo, removeDecision, retryDue,
  saveDecision, sniffVideo, stemOfAddress, videoAddress, videoStem, workerRuns,
} from './rules.mjs'

// The product video on this server. An upload is answered at once with the address its web copy
// will have; the copy is made afterwards, one at a time, by the queue below. Until it is in place
// the address is in products.video_pending and video_url stays empty, so no page ever waits for a
// conversion or links to a file that is not there. The rules are in rules.mjs, the order of the
// steps of one conversion in worker.mjs.
//
// Files: the web copy in uploads/videos/<stem>.mp4 and its cover in uploads/images/<stem>-poster.jpg
// (the folders and addresses src/lib/upload.ts uses). Everything else is in
// private-uploads/video-incoming/, which is not served:
//   <stem>.upload.part   an upload still arriving or being checked (never taken up by the scan)
//   <stem>.<ext>         a checked original, waiting to be converted
//   <stem>.lock          the worker that has it ({"pid"}: a dead worker's lock is taken over)
//   <stem>.tries         how many times its conversion failed for a reason that may pass
//   <stem>.wait          the time before which it is not tried again (after a failed try, or a busy machine)
//   <stem>.failed        given up, with the reason
//   <stem>.<pid>.out.mp4.part, .poster.jpg.part   ffmpeg's output until it is whole

const VIDEO_DIR = () => join(process.cwd(), 'uploads', 'videos')
const IMAGE_DIR = () => join(process.cwd(), 'uploads', 'images')
const INCOMING = () => join(process.cwd(), 'private-uploads', 'video-incoming')
/** <stem> files holding the id of the product whose own video upload made the video (see removeIfUnused). */
const OWNERS = () => join(process.cwd(), 'private-uploads', 'video-owner')
const EXTS = ['mp4', 'webm', 'avi']

export type VideoFileState = 'PROCESSING' | 'FAILED' | 'READY' | 'PLAIN'
export type Accepted =
  | { ok: true; url: string; state: 'PROCESSING' | 'PLAIN'; poster: string | null; ffmpeg: boolean }
  | { ok: false; error: string; status: number }

const exists = (file: string) => stat(file).then(s => s.isFile(), () => false)
const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`

async function waitingFile(stem: string): Promise<string | null> {
  for (const ext of EXTS) {
    const file = join(INCOMING(), `${stem}.${ext}`)
    if (await exists(file)) return file
  }
  return null
}

async function filesOf(stem: string) {
  const [final, poster, waiting, failed] = await Promise.all([
    exists(join(VIDEO_DIR(), `${stem}.mp4`)),
    exists(join(IMAGE_DIR(), `${stem}-poster.jpg`)),
    waitingFile(stem).then(Boolean),
    exists(join(INCOMING(), `${stem}.failed`)),
  ])
  return { final, poster, waiting, failed }
}

/** What is on the disk for an address: being converted, failed, ready with its cover, or a plain file or link. */
export async function videoFileState(address: string | null | undefined): Promise<{ state: VideoFileState; poster: string | null; error?: string }> {
  const stem = stemOfAddress(address)
  if (!stem) return { state: 'PLAIN', poster: null }
  const state = fileState(await filesOf(stem)) as VideoFileState
  return { state, poster: state === 'READY' ? posterAddress(stem) : null }
}

// ── The queue ────────────────────────────────────────────────────────────────
// One conversion at a time in this process, and (the lock in ffmpeg.mjs) on the whole machine.
// The work to do is the folder itself, so a restart loses nothing: resumePending() finds what is
// still waiting, and it runs when the server starts (src/instrumentation.ts).

interface Queue {
  stems: string[]; running: boolean; by: Map<string, string | null>; scannedAt: number
  /** Uploads arriving now: never cleaned up as leftovers. */
  arriving: Set<string>
  started: boolean
}
const g = globalThis as unknown as { __videoQueue?: Queue }
const queue: Queue = (g.__videoQueue ??= { stems: [], running: false, by: new Map(), scannedAt: 0, arriving: new Set(), started: false })

function enqueue(stem: string, uploadedBy: string | null = null) {
  if (!queue.stems.includes(stem)) queue.stems.push(stem)
  if (uploadedBy) queue.by.set(stem, uploadedBy)
  if (queue.running) return
  queue.running = true
  void drain()
}

async function drain() {
  try {
    for (let stem = queue.stems.shift(); stem; stem = queue.stems.shift()) {
      try { await convertOne(stem) } catch (e) { console.error(`[video] ${stem}: conversion crashed`, e) }
      queue.by.delete(stem)
    }
  } finally { queue.running = false }
}

/** Looks at the folder again in a while (a retry, or the machine was busy). Never keeps the process alive. */
function scanLater(ms: number) {
  setTimeout(() => { void resumePending(true) }, ms).unref?.()
}

function refreshPages(slugs: string[]) {
  // Outside a request this can refuse: the product page is rebuilt every five minutes anyway.
  try { for (const slug of slugs) revalidatePath(`/products/${slug}`) } catch { /* see above */ }
}

/** Points every product waiting for this address at the finished copy. */
async function settleRows(stem: string) {
  const address = videoAddress(stem)
  const waiting = await prisma.product.findMany({ where: { videoPending: address }, select: { slug: true } })
  if (waiting.length === 0) return
  await prisma.product.updateMany({
    where: { videoPending: address },
    data: { videoUrl: address, videoPoster: posterAddress(stem), videoStatus: 'READY', videoPending: null },
  })
  refreshPages(waiting.map(p => p.slug))
}

const failRows = (stem: string) =>
  prisma.product.updateMany({ where: { videoPending: videoAddress(stem), NOT: { videoStatus: 'FAILED' } }, data: { videoStatus: 'FAILED' } })

async function convertOne(stem: string) {
  const input = await waitingFile(stem)
  if (!input) return
  // Not before the time its last try set: a scan in between leaves it alone.
  const waitFile = join(INCOMING(), `${stem}.wait`)
  if (!retryDue(await readFile(waitFile, 'utf8').catch(() => null), Date.now())) return
  // Two workers never take the same file; a lock whose process is gone is taken over.
  const lock = await tryLock(join(INCOMING(), `${stem}.lock`))
  if (!lock) return
  const final = join(VIDEO_DIR(), `${stem}.mp4`)
  const poster = join(IMAGE_DIR(), `${stem}-poster.jpg`)
  const triesFile = join(INCOMING(), `${stem}.tries`)
  try {
    const end = await convertWaiting({
      hasFailedMarker: () => exists(join(INCOMING(), `${stem}.failed`)),
      copyBytes: async () => ((await exists(final)) && (await exists(poster)) ? (await stat(final)).size : null),
      optimise: () => optimiseVideo({ input, output: final, poster, workDir: INCOMING() }),
      bumpTries: async () => {
        const tries = (Number(await readFile(triesFile, 'utf8').catch(() => '0')) || 0) + 1
        await writeFile(triesFile, String(tries))
        return tries
      },
      writeFailed: error => writeFile(join(INCOMING(), `${stem}.failed`), error),
      settleRows: () => settleRows(stem),
      failRows: async () => { await failRows(stem) },
      record: bytes => recordMediaAsset({ url: videoAddress(stem), filename: `${stem}.mp4`, mimeType: 'video/mp4', sizeBytes: bytes, kind: 'video' }, queue.by.get(stem) ?? null),
      removeOriginal: async () => {
        // With it goes the half-written output of a run that was killed (this stem's lock is ours, so nobody is writing one).
        const halves = (await readdir(INCOMING()).catch(() => [] as string[])).filter(name => name.startsWith(`${stem}.`) && name.endsWith('.part'))
        await Promise.all([input, triesFile, waitFile, ...halves.map(name => join(INCOMING(), name))].map(file => unlink(file).catch(() => {})))
      },
      // The time is written down first: any scan before it (an upload, a status page, a restart) passes the file by.
      retryLater: async ms => {
        await writeFile(waitFile, String(Date.now() + ms)).catch(() => {})
        scanLater(ms + 1000)
      },
      log: line => console.warn(`[video] ${stem}: ${line}`),
    })
    if (end === 'ready') console.log(`[video] ${stem}: ready`)
  } finally {
    await lock.release()
  }
}

/**
 * The product rows still waiting for a conversion, set against what is on the disk: a copy that
 * is in place is given to its row (a save that crossed the worker, a crash between the copy and
 * the row), and a row whose file is gone for good is marked failed instead of "processing" for
 * ever. The decision is pendingRowDecision.
 */
async function reconcileRows(now: number) {
  const rows = await prisma.product.findMany({
    where: { videoPending: { not: null } },
    select: { videoPending: true, videoStatus: true, updatedAt: true },
    orderBy: { updatedAt: 'desc' },
    take: 500,
  })
  const seen = new Set<string>()
  for (const row of rows) {
    const address = row.videoPending
    if (!address || seen.has(address)) continue
    seen.add(address)
    const stem = stemOfAddress(address)
    if (!stem) continue
    // The newest save of the rows that share the address: ordered above.
    const decision = pendingRowDecision({ ...(await filesOf(stem)), ageMs: now - row.updatedAt.getTime() })
    if (decision === 'settle') await settleRows(stem)
    else if (decision === 'failed' || decision === 'lost') {
      const changed = await failRows(stem)
      if (changed.count > 0 && decision === 'lost') console.warn(`[video] ${stem}: no file and no copy; its product is marked failed`)
    }
  }
}

/**
 * Takes up what a restart left: originals still waiting, locks of workers that are gone,
 * half-received files, and product rows a crash left between two steps. Cheap, and at most once
 * every 30 seconds unless `force`. Called when the server starts, by the status routes, by every
 * upload and every few minutes.
 */
export async function resumePending(force = false): Promise<void> {
  const now = Date.now()
  if (!force && now - queue.scannedAt < 30_000) return
  queue.scannedAt = now
  try {
    const dir = INCOMING()
    const names = await readdir(dir).catch(() => [] as string[])
    const files = (await Promise.all(names.map(async name => {
      const full = join(dir, name)
      const info = await stat(full).catch(() => null)
      if (!info) return null
      return { name, mtimeMs: info.mtimeMs, dead: name.endsWith('.lock') ? await lockIsDead(full) : false }
    }))).filter((f): f is { name: string; mtimeMs: number; dead: boolean } => f !== null)
    const work = pendingWork(files, now)
    const leftovers = [...work.staleLocks, ...work.staleParts.filter(name => !queue.arriving.has(join(dir, name)))]
    await Promise.all(leftovers.map(name => unlink(join(dir, name)).catch(() => {})))
    if (work.stems.length > 0 && await haveFfmpeg()) for (const stem of work.stems) enqueue(stem)
    // Not on a developer's machine: pointed at another database, it has none of that database's files.
    if (workerRuns(process.env)) await reconcileRows(now)
  } catch (e) {
    console.warn('[video] could not look for waiting videos (non-fatal):', e)
  }
}

/** Called once when the server starts: what was waiting is taken up at once, and looked for again every five minutes. */
export function startVideoWorker(): void {
  if (queue.started || !workerRuns(process.env)) return
  queue.started = true
  void resumePending(true)
  setInterval(() => { void resumePending() }, 5 * 60_000).unref?.()
}

// ── Taking a video in ────────────────────────────────────────────────────────

/**
 * Checks a received file (ffprobe; its first bytes were read already) and queues it. Only now
 * does it get the name the scan looks for. A file that is not a video is removed and refused.
 */
async function admit(stem: string, part: string, kind: string, uploadedBy: string | null): Promise<Accepted> {
  const probed = await probeFile(part)
  if (!probed.ok) {
    await unlink(part).catch(() => {})
    return { ok: false, error: probed.error, status: 400 }
  }
  await rename(part, join(INCOMING(), `${stem}.${extOfKind(kind)}`))
  enqueue(stem, uploadedBy)
  return { ok: true, url: videoAddress(stem), state: 'PROCESSING', poster: null, ffmpeg: true }
}

/**
 * An uploaded video, as a stream: written to the disk a piece at a time and cut off at the size
 * limit while it is read, so it is never in memory whatever the request says its length is.
 * With ffmpeg the answer is the address its web copy will have. Without ffmpeg an MP4 or a WebM
 * is stored as it is, under its own extension, and anything else is refused.
 */
export async function acceptStream(
  stream: ReadableStream<Uint8Array>,
  opts: { baseName?: string; uploadedBy?: string | null } = {},
): Promise<Accepted> {
  const stem = videoStem(opts.baseName, unique())
  await mkdir(INCOMING(), { recursive: true })
  const part = join(INCOMING(), `${stem}.upload.part`)
  queue.arriving.add(part)
  try {
    const got = await receiveToFile(stream, part, UPLOAD_MAX_BYTES)
    if (!got.ok) {
      if (got.reason === 'too-big') return { ok: false, error: TOO_BIG, status: 413 }
      return { ok: false, error: got.reason === 'empty' ? NOT_A_VIDEO : 'The upload was interrupted. Try again.', status: 400 }
    }
    const head = await headOf(part)
    const kind = sniffVideo(head)
    if (!kind) {
      await unlink(part).catch(() => {})
      return { ok: false, error: NOT_A_VIDEO, status: 400 }
    }
    if (await haveFfmpeg()) {
      void resumePending()
      return await admit(stem, part, kind, opts.uploadedBy ?? null)
    }

    // No ffmpeg: kept as uploaded, and only what a browser plays under the name it is given.
    const container = containerOf(head)
    if (container !== 'mp4' && container !== 'webm') {
      await unlink(part).catch(() => {})
      return { ok: false, error: NEEDS_FFMPEG_FORMAT, status: 400 }
    }
    await mkdir(VIDEO_DIR(), { recursive: true })
    const filename = `${stem}.${container}`
    await moveInto(part, join(VIDEO_DIR(), filename))
    const url = `/uploads/videos/${filename}`
    await recordMediaAsset({ url, filename, mimeType: `video/${container}`, sizeBytes: got.bytes, kind: 'video' }, opts.uploadedBy ?? null)
    return { ok: true, url, state: 'PLAIN', poster: null, ffmpeg: false }
  } catch (e) {
    await unlink(part).catch(() => {})
    throw e
  } finally {
    queue.arriving.delete(part)
  }
}

/** An uploaded video that arrived inside a form (a small one: the form is capped). */
export async function acceptUpload(file: File, opts: { baseName?: string; uploadedBy?: string | null } = {}): Promise<Accepted> {
  if (!(file.size > 0)) return { ok: false, error: NOT_A_VIDEO, status: 400 }
  if (file.size > UPLOAD_MAX_BYTES) return { ok: false, error: TOO_BIG, status: 413 }
  return acceptStream(file.stream() as ReadableStream<Uint8Array>, opts)
}

/**
 * A video fetched from outside (a Daraz page's, by "Import from URL"). `fetchTo` writes the
 * bytes to the path it is given. Nothing is stored without ffmpeg: an outside file is never
 * kept as it came.
 */
export async function acceptRemote(
  fetchTo: (file: string) => Promise<{ ok: true } | { ok: false; error: string }>,
  opts: { baseName?: string; uploadedBy?: string | null } = {},
): Promise<Accepted> {
  if (!(await haveFfmpeg())) return { ok: false, error: 'ffmpeg is not installed', status: 503 }
  const stem = videoStem(opts.baseName, unique())
  await mkdir(INCOMING(), { recursive: true })
  const part = join(INCOMING(), `${stem}.remote.part`)
  queue.arriving.add(part)
  try {
    const got = await fetchTo(part)
    if (!got.ok) return { ok: false, error: got.error, status: 502 }
    const kind = sniffVideo(await headOf(part))
    if (!kind) {
      await unlink(part).catch(() => {})
      return { ok: false, error: NOT_A_VIDEO, status: 400 }
    }
    return await admit(stem, part, kind, opts.uploadedBy ?? null)
  } catch (e) {
    await unlink(part).catch(() => {})
    throw e
  } finally {
    queue.arriving.delete(part)
  }
}

// ── The product row ──────────────────────────────────────────────────────────

export interface VideoColumns { videoUrl: string | null; videoPending: string | null; videoPoster: string | null; videoStatus: string | null; videoSource?: null }
export const VIDEO_ROW_SELECT = { videoUrl: true, videoPending: true, videoPoster: true, videoStatus: true, videoSource: true } as const
type VideoRow = { videoUrl: string | null; videoPending: string | null; videoSource?: string | null }

/**
 * What a product save writes for the video the form holds, or null when the form left the
 * video as it was (`loaded` is the address the form was opened with: a form that did not touch
 * the video changes nothing, whatever happened to the product meanwhile). The state is read
 * from the disk now, so a save made after the conversion finished gets the playable address
 * and one made before it gets the waiting one.
 */
export async function videoColumnsFor(submitted: unknown, current: VideoRow | null, loaded?: unknown): Promise<VideoColumns | null> {
  const address = typeof submitted === 'string' ? submitted.trim() : ''
  const { state, poster } = await videoFileState(address)
  return saveDecision({ submitted: address, loaded: typeof loaded === 'string' ? loaded : undefined, current, state, poster }) as VideoColumns | null
}

/** What taking the video off writes: also for a product whose video is only queued or failed. */
export const removedVideoColumns = () => removeDecision() as VideoColumns

/**
 * Removes the video a product let go of, when that product's own video upload made it (the
 * seller's upload: markOwnVideo) and no product points at it any more: the web copy, its cover,
 * a waiting original, and its line in the media library. Everything else is left alone: a link,
 * a file some product still uses, and above all a video somebody put in the media library,
 * which stays there when it is taken off a product, as pictures do.
 */
export async function removeIfUnused(address: string | null | undefined, productId: string): Promise<void> {
  const stem = stemOfAddress(address)
  if (!stem || !address) return
  try {
    const ownerFile = join(OWNERS(), stem)
    const owner = await readFile(ownerFile, 'utf8').catch(() => null)
    if (owner === null) return
    const used = await prisma.product.count({ where: { OR: [{ videoUrl: address }, { videoPending: address }] } })
    if (!removableVideo({ owner, productId, used })) return
    const waiting = await waitingFile(stem)
    await Promise.all([
      unlink(join(VIDEO_DIR(), `${stem}.mp4`)).catch(() => {}),
      unlink(join(IMAGE_DIR(), `${stem}-poster.jpg`)).catch(() => {}),
      unlink(join(INCOMING(), `${stem}.failed`)).catch(() => {}),
      unlink(join(INCOMING(), `${stem}.tries`)).catch(() => {}),
      unlink(join(INCOMING(), `${stem}.wait`)).catch(() => {}),
      unlink(ownerFile).catch(() => {}),
      waiting ? unlink(waiting).catch(() => {}) : null,
    ])
    await prisma.mediaAsset.deleteMany({ where: { url: address } })
  } catch (e) {
    console.warn('[video] could not remove an old video (non-fatal):', e)
  }
}

/** Notes that a video was made by the video upload of this one product: only such a file is ever deleted with it. */
export async function markOwnVideo(address: string, productId: string): Promise<void> {
  const stem = stemOfAddress(address)
  if (!stem) return
  try {
    await mkdir(OWNERS(), { recursive: true })
    await writeFile(join(OWNERS(), stem), productId)
  } catch (e) {
    // Without the note the file is simply never deleted.
    console.warn('[video] could not note whose video this is (non-fatal):', e)
  }
}

/** Whether this server can convert, for the warning the admin and the seller see. */
export const canConvert = () => haveFfmpeg()
