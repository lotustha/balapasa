import 'server-only'
import { createWriteStream } from 'fs'
import { mkdir, open, readdir, stat, unlink, writeFile } from 'fs/promises'
import { join } from 'path'
import { Readable } from 'stream'
import { pipeline } from 'stream/promises'
import type { ReadableStream as WebStream } from 'stream/web'
import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/prisma'
import { saveFile, recordMediaAsset } from '@/lib/upload'
import { haveFfmpeg, optimiseVideo, probeFile } from './ffmpeg.mjs'
import {
  NOT_A_VIDEO, TOO_BIG, UPLOAD_MAX_BYTES,
  extOfKind, fileState, pendingWork, posterAddress, saveDecision, sniffVideo, stemOfAddress, videoAddress, videoStem,
} from './rules.mjs'

// The product video on this server. An upload is answered at once with the address its web copy
// will have; the copy is made afterwards, one at a time, by the queue below. Until it is in place
// the address is in products.video_pending and video_url stays empty, so no page ever waits for a
// conversion or links to a file that is not there. The rules are in rules.mjs.
//
// Files: the web copy in uploads/videos/<stem>.mp4 and its cover in uploads/images/<stem>-poster.jpg
// (the folders and addresses src/lib/upload.ts uses); the original waits in
// private-uploads/video-incoming/, which is not served, and is removed when the copy is in place.

const VIDEO_DIR = () => join(process.cwd(), 'uploads', 'videos')
const IMAGE_DIR = () => join(process.cwd(), 'uploads', 'images')
const INCOMING = () => join(process.cwd(), 'private-uploads', 'video-incoming')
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

/** What is on the disk for an address: being converted, failed, ready with its cover, or a plain file or link. */
export async function videoFileState(address: string | null | undefined): Promise<{ state: VideoFileState; poster: string | null; error?: string }> {
  const stem = stemOfAddress(address)
  if (!stem) return { state: 'PLAIN', poster: null }
  const [final, poster, waiting, failed] = await Promise.all([
    exists(join(VIDEO_DIR(), `${stem}.mp4`)),
    exists(join(IMAGE_DIR(), `${stem}-poster.jpg`)),
    waitingFile(stem).then(Boolean),
    exists(join(INCOMING(), `${stem}.failed`)),
  ])
  const state = fileState({ final, poster, waiting, failed }) as VideoFileState
  return { state, poster: state === 'READY' ? posterAddress(stem) : null }
}

// ── The queue ────────────────────────────────────────────────────────────────
// One conversion at a time, in this process (the site runs as a single process). The work to do
// is the folder itself, so a restart loses nothing: resumePending() finds what is still waiting.

interface Queue { stems: string[]; running: boolean; by: Map<string, string | null>; scannedAt: number }
const g = globalThis as unknown as { __videoQueue?: Queue }
const queue: Queue = (g.__videoQueue ??= { stems: [], running: false, by: new Map(), scannedAt: 0 })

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

function refreshPages(slugs: string[]) {
  // Outside a request this can refuse: the product page is rebuilt every five minutes anyway.
  try { for (const slug of slugs) revalidatePath(`/products/${slug}`) } catch { /* see above */ }
}

async function convertOne(stem: string) {
  const input = await waitingFile(stem)
  if (!input) return
  const lock = join(INCOMING(), `${stem}.lock`)
  // 'wx': made only if it is not there, so two workers never take the same file.
  const held = await open(lock, 'wx').then(h => h.close().then(() => true), () => false)
  if (!held) return
  const address = videoAddress(stem)
  const poster = posterAddress(stem)
  try {
    await Promise.all([mkdir(VIDEO_DIR(), { recursive: true }), mkdir(IMAGE_DIR(), { recursive: true })])
    const done = await optimiseVideo({ input, output: join(VIDEO_DIR(), `${stem}.mp4`), poster: join(IMAGE_DIR(), `${stem}-poster.jpg`) })
    const waiting = await prisma.product.findMany({ where: { videoPending: address }, select: { slug: true } })
    if (done.ok) {
      await unlink(input).catch(() => {})
      await prisma.product.updateMany({
        where: { videoPending: address },
        data: { videoUrl: address, videoPoster: poster, videoStatus: 'READY', videoPending: null },
      })
      await recordMediaAsset({ url: address, filename: `${stem}.mp4`, mimeType: 'video/mp4', sizeBytes: done.bytes, kind: 'video' }, queue.by.get(stem) ?? null)
      refreshPages(waiting.map(p => p.slug))
      console.log(`[video] ${stem}: ready, ${(done.bytes / 1048576).toFixed(1)} MB`)
      return
    }
    console.warn(`[video] ${stem}: ${done.error}`)
    // ffmpeg went away mid-way: the original stays and is tried again later.
    if (!done.permanent && !(await haveFfmpeg())) return
    await writeFile(join(INCOMING(), `${stem}.failed`), done.error)
    await unlink(input).catch(() => {})
    await prisma.product.updateMany({ where: { videoPending: address }, data: { videoStatus: 'FAILED' } })
  } finally {
    await unlink(lock).catch(() => {})
  }
}

/** Takes up the originals a restart left waiting. Cheap, and at most once every 30 seconds. */
export async function resumePending(): Promise<void> {
  if (Date.now() - queue.scannedAt < 30_000) return
  queue.scannedAt = Date.now()
  try {
    if (!(await haveFfmpeg())) return
    const dir = INCOMING()
    const names = await readdir(dir).catch(() => [] as string[])
    const files = await Promise.all(names.map(async name => ({ name, mtimeMs: await stat(join(dir, name)).then(s => s.mtimeMs, () => 0) })))
    const work = pendingWork(files, Date.now())
    await Promise.all(work.staleLocks.map(name => unlink(join(dir, name)).catch(() => {})))
    for (const stem of work.stems) enqueue(stem)
  } catch (e) {
    console.warn('[video] could not look for waiting videos (non-fatal):', e)
  }
}

// ── Taking a video in ────────────────────────────────────────────────────────

/**
 * Checks a file already in the waiting folder (first bytes, then ffprobe) and queues it.
 * A file that is not a video is removed and refused.
 */
async function admit(stem: string, file: string, uploadedBy: string | null): Promise<Accepted> {
  const probed = await probeFile(file)
  if (!probed.ok) {
    await unlink(file).catch(() => {})
    return { ok: false, error: probed.error, status: 400 }
  }
  enqueue(stem, uploadedBy)
  return { ok: true, url: videoAddress(stem), state: 'PROCESSING', poster: null, ffmpeg: true }
}

/**
 * An uploaded video. With ffmpeg: the original goes to the waiting folder, is checked, and the
 * answer is the address its web copy will have. Without ffmpeg: the file is stored as it is,
 * where it always was, and the caller says so.
 */
export async function acceptUpload(file: File, opts: { baseName?: string; uploadedBy?: string | null } = {}): Promise<Accepted> {
  if (!(file.size > 0)) return { ok: false, error: NOT_A_VIDEO, status: 400 }
  if (file.size > UPLOAD_MAX_BYTES) return { ok: false, error: TOO_BIG, status: 400 }
  const kind = sniffVideo(new Uint8Array(await file.slice(0, 16).arrayBuffer()))
  if (!kind) return { ok: false, error: NOT_A_VIDEO, status: 400 }

  if (!(await haveFfmpeg())) {
    const type = kind === 'webm' ? 'video/webm' : file.type === 'video/quicktime' ? 'video/quicktime' : 'video/mp4'
    const saved = await saveFile(await file.arrayBuffer(), type, file.name, opts.baseName)
    await recordMediaAsset(saved, opts.uploadedBy ?? null)
    return { ok: true, url: saved.url, state: 'PLAIN', poster: null, ffmpeg: false }
  }

  void resumePending()
  const stem = videoStem(opts.baseName, unique())
  const target = join(INCOMING(), `${stem}.${extOfKind(kind)}`)
  await mkdir(INCOMING(), { recursive: true })
  try {
    await pipeline(Readable.fromWeb(file.stream() as unknown as WebStream), createWriteStream(target))
  } catch (e) {
    await unlink(target).catch(() => {})
    throw e
  }
  return admit(stem, target, opts.uploadedBy ?? null)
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
  const target = join(INCOMING(), `${stem}.mp4`)
  await mkdir(INCOMING(), { recursive: true })
  const got = await fetchTo(target)
  if (!got.ok) return { ok: false, error: got.error, status: 502 }
  return admit(stem, target, opts.uploadedBy ?? null)
}

// ── The product row ──────────────────────────────────────────────────────────

export interface VideoColumns { videoUrl: string | null; videoPending: string | null; videoPoster: string | null; videoStatus: string | null; videoSource?: null }
export const VIDEO_ROW_SELECT = { videoUrl: true, videoPending: true, videoPoster: true, videoStatus: true } as const

/**
 * What a product save writes for the video the form holds, or null when the form left the
 * video as it was. The state is read from the disk now, so a save made after the conversion
 * finished gets the playable address and one made before it gets the waiting one.
 */
export async function videoColumnsFor(
  submitted: unknown,
  current: { videoUrl: string | null; videoPending: string | null } | null,
): Promise<VideoColumns | null> {
  const address = typeof submitted === 'string' ? submitted.trim() : ''
  const { state, poster } = await videoFileState(address)
  return saveDecision({ submitted: address, current, state, poster }) as VideoColumns | null
}

/**
 * Removes a video of ours that no product points at any more: the web copy, its cover, a
 * waiting original, and its line in the media library. A link, or a file some product still
 * uses, is left alone.
 */
export async function removeIfUnused(address: string | null | undefined): Promise<void> {
  const stem = stemOfAddress(address)
  if (!stem || !address) return
  try {
    const used = await prisma.product.count({ where: { OR: [{ videoUrl: address }, { videoPending: address }] } })
    if (used > 0) return
    const waiting = await waitingFile(stem)
    await Promise.all([
      unlink(join(VIDEO_DIR(), `${stem}.mp4`)).catch(() => {}),
      unlink(join(IMAGE_DIR(), `${stem}-poster.jpg`)).catch(() => {}),
      unlink(join(INCOMING(), `${stem}.failed`)).catch(() => {}),
      waiting ? unlink(waiting).catch(() => {}) : null,
    ])
    await prisma.mediaAsset.deleteMany({ where: { url: address } })
  } catch (e) {
    console.warn('[video] could not remove an old video (non-fatal):', e)
  }
}

/** Whether this server can convert, for the warning the admin and the seller see. */
export const canConvert = () => haveFfmpeg()
