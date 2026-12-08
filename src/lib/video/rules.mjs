// The product video's rules: limits, what counts as a video, the ffmpeg arguments, the states of a
// product's video, which outside hosts a copy may come from. No imports and no I/O: everything
// here is tested with plain values (rules.test.mjs). ffmpeg.mjs runs the commands, store.ts keeps
// the files and the product rows, scripts/daraz/video-copy-lib.mjs copies a Daraz video.

// ── Limits ───────────────────────────────────────────────────────────────────

const MB = 1024 * 1024
/** The largest file an admin or a seller may upload. */
export const UPLOAD_MAX_BYTES = 200 * MB
/** The largest file copied from Daraz, and how long one download may take. */
export const REMOTE_MAX_BYTES = 100 * MB
export const REMOTE_TIMEOUT_MS = 120_000
export const REMOTE_MAX_REDIRECTS = 3

/** What the optimised file is: H.264 + AAC in an MP4, at most 720 on the short side. */
export const MAX_SECONDS = 60
export const MAX_SHORT_SIDE = 720
export const MAX_FPS = 30
export const CRF = 26
export const VIDEO_MAXRATE_KBPS = 1500
export const AUDIO_KBPS = 96
/** ffmpeg stops writing here (-fs); a file that still ends up larger is thrown away. */
export const OUTPUT_MAX_BYTES = 20 * MB
/** Two threads: the shop and its builds share the machine with the conversion. */
export const FFMPEG_THREADS = 2
export const PROBE_TIMEOUT_MS = 20_000
export const CONVERT_TIMEOUT_MS = 10 * 60_000
export const POSTER_TIMEOUT_MS = 30_000
/** A lock older than this belongs to a conversion that died with its process (the pid in the lock is asked first). */
export const STALE_LOCK_MS = CONVERT_TIMEOUT_MS + 5 * 60_000
/** How many times a conversion that failed for a passing reason (a timeout, no cover) is tried before it is given up. */
export const MAX_TRIES = 3
/** A half-received file (.part) older than this was left by a process that died. */
export const PART_STALE_MS = 6 * 60 * 60_000
/** A multipart form (a picture, a small video) is read into memory, so it is cut off here; a large video is sent as the request body itself and streamed to the disk. */
export const SMALL_FORM_MAX_BYTES = 12 * MB
/** The Daraz copy: tries per product, how long one claim keeps other runs off a row, and the time one run may spend. */
export const DARAZ_MAX_ATTEMPTS = 5
export const DARAZ_CLAIM_MINUTES = 30
export const DARAZ_COPY_BUDGET_MS = 20 * 60_000
export const DOWNLOAD_LEFTOVER_MS = 60 * 60_000
/** A product row whose upload has neither a file nor an output for this long is marked failed. */
export const LOST_AFTER_MS = 30 * 60_000

export const NOT_A_VIDEO = 'This file is not a video the shop can use. Upload an MP4, MOV or WebM.'
export const TOO_BIG = `This video is larger than ${UPLOAD_MAX_BYTES / MB} MB.`
export const NEEDS_FFMPEG_FORMAT = 'This server cannot convert videos yet (ffmpeg is not installed), so only an MP4 or a WebM file can be uploaded.'
export const ONE_AT_A_TIME = 'Another video of this shop is still uploading. Wait for it to finish.'
export const BAD_VIDEO_ADDRESS = 'The video must be a file uploaded here, or an https YouTube or Vimeo link.'
export const FFMPEG_MISSING = 'ffmpeg is not installed on the server, so videos are stored exactly as uploaded: they are not made smaller and have no cover picture. Install ffmpeg on the server to switch this on.'

// ── What a video file is ─────────────────────────────────────────────────────

const ascii = s => [...s].map(c => c.charCodeAt(0))
const starts = (bytes, at, sig) => bytes.length >= at + sig.length && sig.every((b, i) => bytes[at + i] === b)

/**
 * The container, by the first bytes of the file: what the browser said the file is, is not read.
 * @param {Uint8Array} bytes at least the first 16 bytes
 * @returns {'mp4' | 'webm' | 'avi' | null} mp4 covers MP4, MOV, M4V and 3GP; webm covers Matroska
 */
export function sniffVideo(bytes) {
  // ISO base media / QuickTime: a box size, then the box type.
  for (const box of ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip']) if (starts(bytes, 4, ascii(box))) return 'mp4'
  if (starts(bytes, 0, [0x1A, 0x45, 0xDF, 0xA3])) return 'webm'
  if (starts(bytes, 0, ascii('RIFF')) && starts(bytes, 8, ascii('AVI '))) return 'avi'
  return null
}

/** The extension the waiting original is stored with. */
export const extOfKind = kind => (kind === 'webm' ? 'webm' : kind === 'avi' ? 'avi' : 'mp4')

/**
 * Whether the first bytes are a real MP4 (not a QuickTime MOV, which only some browsers play).
 * Asked when ffmpeg is missing and the file would be stored as it is.
 * @returns {'mp4' | 'mov' | 'webm' | 'avi' | null}
 */
export function containerOf(bytes) {
  const kind = sniffVideo(bytes)
  if (kind !== 'mp4') return kind
  if (!starts(bytes, 4, ascii('ftyp'))) return 'mov'
  return starts(bytes, 8, ascii('qt  ')) ? 'mov' : 'mp4'
}

/** The one ffmpeg reader each kind of file is opened with: the same for the check and for the conversion. */
export const demuxerOfKind = kind => (kind === 'webm' ? 'matroska' : kind === 'avi' ? 'avi' : kind === 'mp4' ? 'mov' : null)

/**
 * ffprobe's arguments. `-protocol_whitelist file`: a playlist dressed as a video cannot make it
 * fetch an address. `-f`: the reader is the one the first bytes name, never one ffprobe guesses.
 */
export function probeArgs(input, demuxer) {
  return ['-v', 'error', '-protocol_whitelist', 'file', ...(demuxer ? ['-f', demuxer] : []), '-print_format', 'json', '-show_format', '-show_streams', input]
}

const CONTAINERS = new Set(['mov', 'mp4', 'm4a', '3gp', '3g2', 'mj2', 'matroska', 'webm', 'avi'])
/** 4096: a 4K clip. Anything larger costs the decoder more memory than this server gives a video. */
export const MAX_SIDE = 4096
const DEMUXERS = ['mov', 'matroska', 'avi']

function fpsOf(rate) {
  const [n, d] = String(rate ?? '').split('/').map(Number)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Number.isFinite(d) && d > 0 ? n / d : n
}

function rotationOf(stream) {
  const side = (stream.side_data_list ?? []).find(s => s && s.rotation !== undefined)
  const deg = Number(side?.rotation ?? stream.tags?.rotate ?? 0)
  return Number.isFinite(deg) ? ((Math.round(deg) % 360) + 360) % 360 : 0
}

/**
 * Whether ffprobe's answer describes a video this shop converts.
 * @param {unknown} probe the parsed JSON of `ffprobe -show_format -show_streams`
 * @returns {{ ok: true, info: { width: number, height: number, duration: number, fps: number, hasAudio: boolean, demuxer: string | null } } | { ok: false, error: string }}
 *   width and height are as the video is shown (a phone clip stored on its side is turned).
 */
export function checkProbe(probe) {
  const refuse = { ok: false, error: NOT_A_VIDEO }
  if (!probe || typeof probe !== 'object') return refuse
  const format = probe.format ?? {}
  const names = String(format.format_name ?? '').split(',')
  if (!names.some(n => CONTAINERS.has(n))) return refuse
  const streams = Array.isArray(probe.streams) ? probe.streams : []
  // A cover picture inside an audio file is a "video stream" too: not that one.
  const video = streams.find(s => s?.codec_type === 'video' && s.disposition?.attached_pic !== 1)
  if (!video) return refuse
  const w = Number(video.width), h = Number(video.height)
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 16 || h < 16 || w > MAX_SIDE || h > MAX_SIDE) return refuse
  const duration = Number(format.duration ?? video.duration)
  if (!Number.isFinite(duration) || duration <= 0) return refuse
  const turned = rotationOf(video) % 180 === 90
  return {
    ok: true,
    info: {
      width: turned ? h : w, height: turned ? w : h, duration,
      demuxer: DEMUXERS.find(d => names.includes(d)) ?? null,
      fps: fpsOf(video.avg_frame_rate) || fpsOf(video.r_frame_rate),
      hasAudio: streams.some(s => s?.codec_type === 'audio'),
    },
  }
}

// ── The conversion ───────────────────────────────────────────────────────────

const even = n => Math.max(2, Math.floor(n / 2) * 2)

/** The size of the optimised picture: never larger than the original, at most 720 on its short side, both even. */
export function outputSize(width, height, max = MAX_SHORT_SIDE) {
  const short = Math.min(width, height)
  const k = short > max ? max / short : 1
  return { width: even(Math.round(width * k)), height: even(Math.round(height * k)) }
}

/**
 * ffmpeg's arguments for the web copy, as an array (it is never run through a shell).
 * @param {{ input: string, output: string, info: { width: number, height: number, fps: number, hasAudio: boolean } }} job
 */
export function convertArgs({ input, output, info }) {
  const size = outputSize(info.width, info.height)
  // Frames are dropped before they are scaled, and one filter thread: the least memory for the same picture.
  const filters = []
  if (info.fps > MAX_FPS + 0.5) filters.push(`fps=${MAX_FPS}`)
  filters.push(`scale=${size.width}:${size.height}:flags=bilinear`, 'format=yuv420p')
  return [
    '-hide_banner', '-nostdin', '-loglevel', 'error', '-y',
    // Before -i: the reader the check used (no second guess), and a bounded decoder.
    '-protocol_whitelist', 'file', '-threads', String(FFMPEG_THREADS), ...(info.demuxer ? ['-f', info.demuxer] : []), '-i', input,
    '-t', String(MAX_SECONDS),
    '-map', '0:v:0', ...(info.hasAudio ? ['-map', '0:a:0'] : []),
    '-vf', filters.join(','), '-filter_threads', '1',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(CRF),
    '-maxrate', `${VIDEO_MAXRATE_KBPS}k`, '-bufsize', `${VIDEO_MAXRATE_KBPS * 2}k`,
    '-profile:v', 'high', '-level', '4.0', '-threads', String(FFMPEG_THREADS),
    ...(info.hasAudio ? ['-c:a', 'aac', '-b:a', `${AUDIO_KBPS}k`, '-ac', '2', '-ar', '44100'] : ['-an']),
    '-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1',
    '-movflags', '+faststart', '-fs', String(OUTPUT_MAX_BYTES),
    '-f', 'mp4', output,
  ]
}

/** The moment the cover picture is taken from: one second in, or the middle of a shorter clip. */
export const posterTime = duration => Math.round(Math.min(1, Math.max(0, duration) / 2) * 100) / 100

/** ffmpeg's arguments for the cover picture, taken from the optimised file. */
export function posterArgs({ input, output, at }) {
  return [
    '-hide_banner', '-nostdin', '-loglevel', 'error', '-y',
    '-protocol_whitelist', 'file', '-threads', '1', '-f', 'mov', '-ss', String(at), '-i', input,
    '-frames:v', '1', '-c:v', 'mjpeg', '-q:v', '4', '-f', 'image2', '-update', '1', output,
  ]
}

/** Whether the optimised file may be kept. */
export function outputRefusal(bytes) {
  if (!(bytes > 0)) return 'The conversion wrote nothing.'
  return bytes > OUTPUT_MAX_BYTES ? 'The converted video is still too large.' : null
}

// ── Names and addresses ──────────────────────────────────────────────────────

export const slugifyName = s => String(s ?? '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)

/** The file name without its extension: the product's name and a part nobody can guess. */
export const videoStem = (baseName, unique) => `${slugifyName(baseName) || 'video'}-${unique}`

/** Where an optimised video and its cover are served: the folders src/lib/upload.ts uses. */
export const videoAddress = stem => `/uploads/videos/${stem}.mp4`
export const posterAddress = stem => `/uploads/images/${stem}-poster.jpg`

/** The stem of an address this code made, or null for any other address (a link, an older upload's other folder). */
export function stemOfAddress(address) {
  const m = /^\/uploads\/videos\/([a-z0-9][a-z0-9-]{0,90})\.mp4$/.exec(String(address ?? ''))
  return m ? m[1] : null
}

// ── The state of one video file ──────────────────────────────────────────────

/**
 * @param {{ final: boolean, poster: boolean, waiting: boolean, failed: boolean }} files what is on the disk for a stem
 * @returns {'PROCESSING' | 'FAILED' | 'READY' | 'PLAIN'} PLAIN: a file kept as it was uploaded, or no file of ours at all
 */
export function fileState({ final, poster, waiting, failed }) {
  if (waiting) return 'PROCESSING'
  if (failed) return 'FAILED'
  return final && poster ? 'READY' : 'PLAIN'
}

const WAITING = /^([a-z0-9][a-z0-9-]{0,90})\.(mp4|webm|avi)$/
const LOCK = /^([a-z0-9][a-z0-9-]{0,90})\.lock$/

/**
 * Whether a lock file still has an owner. The lock holds {"pid", "child"}: the process that
 * took it and the ffmpeg it started. A lock whose process is gone is dead at once, with no
 * wait; the age is only the last resort (a pid given to another program meanwhile).
 * @param {{ text: string, mtimeMs: number, now: number, ownPid: number, heldHere?: boolean, alive: (pid: number) => boolean }} lock
 *   heldHere: this very process holds it now (a container restarts under the same pid, so the
 *   pid alone cannot say that)
 * @returns {'live' | 'stale'}
 */
export function lockVerdict({ text, mtimeMs, now, ownPid, heldHere = false, alive }) {
  if (now - mtimeMs > STALE_LOCK_MS) return 'stale'
  let owner = null
  try { owner = JSON.parse(text) } catch { /* empty or half-written: the age decides */ }
  const pid = Number(owner?.pid)
  if (!Number.isInteger(pid) || pid <= 0) return 'live'
  // An ffmpeg that outlived its parent is still converting: wait for it.
  const child = Number(owner?.child)
  if (Number.isInteger(child) && child > 0 && alive(child)) return 'live'
  if (pid === ownPid) return heldHere ? 'live' : 'stale'
  return alive(pid) ? 'live' : 'stale'
}

/**
 * What the folder of waiting originals asks for: the stems to convert (an original with no
 * live lock), the locks left behind by a conversion that died with its process, and the
 * half-received files nobody is writing any more. A file still arriving has a name ending in
 * .part and is never a stem: it becomes one by being renamed, after it was checked.
 * @param {Array<{ name: string, mtimeMs: number, dead?: boolean }>} files dead: lockVerdict said 'stale'
 * @returns {{ stems: string[], staleLocks: string[], staleParts: string[] }}
 */
export function pendingWork(files, now) {
  const locks = new Map()
  for (const f of files) { const m = LOCK.exec(f.name); if (m) locks.set(m[1], f) }
  const staleLocks = [...locks.values()].filter(f => f.dead === true || now - f.mtimeMs > STALE_LOCK_MS).map(f => f.name)
  const stems = []
  for (const f of files) {
    const m = WAITING.exec(f.name)
    if (!m) continue
    const lock = locks.get(m[1])
    if (!lock || staleLocks.includes(lock.name)) stems.push(m[1])
  }
  const staleParts = files.filter(f => f.name.endsWith('.part') && now - f.mtimeMs > PART_STALE_MS).map(f => f.name)
  return { stems: [...new Set(stems)], staleLocks, staleParts }
}

/** The names older than maxAgeMs: leftovers of a run that died. */
export const staleLeftovers = (files, now, maxAgeMs) => files.filter(f => now - f.mtimeMs > maxAgeMs).map(f => f.name)

/**
 * After a conversion that did not work. `tries` counts this one. The original is kept for
 * 'retry' and removed only for 'fail'.
 * @returns {'retry' | 'fail'}
 */
export const afterFailure = ({ permanent, tries }) => (permanent || tries >= MAX_TRIES ? 'fail' : 'retry')

/**
 * What to do with a product row whose upload is still "being converted" (video_pending),
 * from what is on the disk for it. Asked at server start and on every scan, so a row is never
 * left behind by a crash between two steps.
 * @param {{ final: boolean, poster: boolean, waiting: boolean, failed: boolean, ageMs: number }} v ageMs: since the row was last saved
 * @returns {'settle' | 'wait' | 'failed' | 'lost'}
 *   settle: the web copy is there, the row only has to be pointed at it;
 *   lost: no original and no copy for long enough that none is coming
 */
export function pendingRowDecision({ final, poster, waiting, failed, ageMs }) {
  if (final && poster) return 'settle'
  if (waiting) return 'wait'
  if (failed) return 'failed'
  return ageMs > LOST_AFTER_MS ? 'lost' : 'wait'
}

// ── The video a product may be given ─────────────────────────────────────────

const OWN_FILE = /^\/uploads\/videos\/[A-Za-z0-9][A-Za-z0-9._-]{0,150}\.(mp4|webm|mov|m4v)$/
const LINK_HOSTS = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be', 'youtube-nocookie.com', 'www.youtube-nocookie.com', 'vimeo.com', 'www.vimeo.com', 'player.vimeo.com']

/** A file in this shop's own video folder, an https YouTube or Vimeo link, or nothing. No other address is stored on a product. */
export function allowedVideoAddress(address) {
  const s = String(address ?? '').trim()
  if (!s) return true
  if (s.startsWith('/')) return OWN_FILE.test(s) && !s.includes('..')
  let url
  try { url = new URL(s) } catch { return false }
  return url.protocol === 'https:' && !url.username && !url.password && !url.port && LINK_HOSTS.includes(url.hostname.toLowerCase())
}

/**
 * Taking the video off by hand, whatever state it was in (playing, converting, failed, queued
 * from Daraz). The product is remembered as REMOVED, and the Daraz address is kept: no later
 * Daraz run brings a video back to it. Only somebody's own new video ends that.
 */
export function removeDecision() {
  return { videoUrl: null, videoPending: null, videoPoster: null, videoStatus: 'REMOVED' }
}

/**
 * What saving a product does to its video columns. `submitted` is the address in the form;
 * `loaded` is the address the form was opened with (absent from an older client); `current` is
 * the row; `state` is fileState of the submitted address ('PLAIN' for a link).
 * video_url is only ever given an address that plays: one still being converted waits in
 * videoPending and the shop front shows no video until the worker moves it across.
 * @returns {null | { videoUrl: string | null, videoPending: string | null, videoPoster: string | null, videoStatus: string | null, videoSource?: null }}
 *   null = the form did not change the video, so the row is left alone: a Daraz copy in
 *   progress, and a video the sync attached after the form was opened
 */
export function saveDecision({ submitted, loaded, current, state, poster }) {
  const next = String(submitted ?? '').trim()
  // Trimmed on both sides: an old address saved with a stray space is "no change", not a new video.
  const shown = String(current?.videoUrl || current?.videoPending || '').trim()
  if (next === shown) return null
  if (loaded !== undefined && loaded !== null && next === String(loaded).trim()) return null
  if (!next) return removeDecision()
  // From here it is somebody's own choice: no longer Daraz's video.
  if (state === 'PROCESSING') return { videoUrl: null, videoPending: next, videoPoster: null, videoStatus: 'PROCESSING', videoSource: null }
  if (state === 'FAILED') return { videoUrl: null, videoPending: next, videoPoster: null, videoStatus: 'FAILED', videoSource: null }
  if (state === 'READY') return { videoUrl: next, videoPending: null, videoPoster: poster ?? null, videoStatus: 'READY', videoSource: null }
  return { videoUrl: next, videoPending: null, videoPoster: null, videoStatus: null, videoSource: null }
}

/**
 * What the admin and the seller are told about a product's video.
 * processing: their own upload is being converted (worth asking again soon);
 * queued: Daraz has a video that a later run copies (nothing to wait for on this page);
 * a product that has a playable video keeps showing it while a newer one is queued.
 * @returns {{ state: 'none' | 'processing' | 'failed' | 'queued' | 'ready', url: string | null, poster: string | null }}
 */
export function videoSummary(row) {
  const status = row?.videoStatus ?? null
  if (status === 'PROCESSING' && row.videoPending) return { state: 'processing', url: row.videoPending, poster: null }
  if (status === 'FAILED' && row.videoPending) return { state: 'failed', url: row.videoPending, poster: null }
  if (row?.videoUrl) return { state: 'ready', url: row.videoUrl, poster: row.videoPoster ?? null }
  if (status === 'QUEUED') return { state: 'queued', url: null, poster: null }
  return { state: 'none', url: null, poster: null }
}

/**
 * When the seller's page asks again about videos being converted: 5 s at first, slower each
 * time, and not at all after five minutes (the page says to look again later).
 * @param {number} elapsedMs since the first question
 * @returns {number | null} the wait before the next question, or null to stop
 */
export function nextPollMs(elapsedMs) {
  if (elapsedMs >= 5 * 60_000) return null
  return Math.min(30_000, Math.round(5000 * 1.5 ** Math.floor(elapsedMs / 20_000)))
}

// ── Daraz ────────────────────────────────────────────────────────────────────

/** The hosts Daraz serves media from: the ones next.config.ts lets pictures load from. */
const DARAZ_HOSTS = ['daraz.com.np', 'daraz.com', 'lazcdn.com', 'slatic.net']

/** An https address on one of Daraz's own hosts. Nothing else is ever downloaded. */
export function isDarazMediaUrl(address) {
  let url
  try { url = new URL(String(address)) } catch { return false }
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return false
  const host = url.hostname.toLowerCase()
  return DARAZ_HOSTS.some(h => host === h || host.endsWith(`.${h}`))
}

/**
 * A Daraz product's video, from the answer of /products/get. Daraz's category attributes name
 * one attribute for it, `video`. Only a full address on a Daraz host is a video this shop can
 * copy; any other value (a media id, say) is reported by its kind and left alone.
 * @returns {null | { url: string } | { unknown: 'id' | 'other' }}
 */
export function darazVideoOf(product) {
  const raw = product?.attributes?.video
  if (raw === undefined || raw === null || raw === '') return null
  const value = typeof raw === 'string' ? raw.trim() : raw
  if (typeof value === 'string' && isDarazMediaUrl(value)) return { url: value }
  if (typeof value === 'number' || (typeof value === 'string' && /^[0-9]+$/.test(value))) return { unknown: 'id' }
  return value === '' ? null : { unknown: 'other' }
}

/** A Daraz video address without its query string: the part that stays the same when only a signed token changes. */
export const videoKey = address => String(address ?? '').split('#')[0].split('?')[0]

/**
 * After a Daraz copy that did not work. `attempts` counts this one.
 * @returns {'failed' | 'later'} failed: given up (the file is the reason, or it was tried enough)
 */
export const darazAttempt = ({ permanent, attempts }) => (permanent || attempts >= DARAZ_MAX_ATTEMPTS ? 'failed' : 'later')

/** The mapped products that carry a video address: what the sync hands to the queue statement. */
export function videosOf(mapped) {
  return mapped.filter(m => typeof m.video === 'string' && isDarazMediaUrl(m.video)).map(m => ({ sku: m.sku, url: m.video }))
}

/**
 * A video address a product page states in the two standard ways (Open Graph, schema.org).
 * Used by "Import from URL" for a Daraz page: the address must be on a Daraz host.
 * @returns {string | null}
 */
export function pageVideoOf(html) {
  const found = []
  for (const m of String(html).matchAll(/<meta[^>]+property=["']og:video(?::secure_url|:url)?["'][^>]*>/gi)) {
    const content = /content=["']([^"']+)["']/i.exec(m[0])
    if (content) found.push(content[1])
  }
  for (const m of String(html).matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const ld = JSON.parse(m[1].trim())
      for (const node of Array.isArray(ld) ? ld : [ld]) {
        for (const v of [].concat(node?.video ?? [])) if (typeof v?.contentUrl === 'string') found.push(v.contentUrl)
      }
    } catch { /* not JSON: skip */ }
  }
  return found.map(u => u.replace(/&amp;/g, '&')).find(isDarazMediaUrl) ?? null
}

/** Why a download's first answer is not worth reading, or null. */
export function remoteRefusal({ status, contentType, contentLength }) {
  if (status < 200 || status >= 300) return `HTTP ${status}`
  const type = String(contentType ?? '').split(';')[0].trim().toLowerCase()
  if (type && !type.startsWith('video/') && type !== 'application/octet-stream' && type !== 'binary/octet-stream') return `not a video (${type})`
  const length = Number(contentLength)
  if (Number.isFinite(length) && length > REMOTE_MAX_BYTES) return `larger than ${REMOTE_MAX_BYTES / MB} MB`
  return null
}

// ── Serving ──────────────────────────────────────────────────────────────────

/**
 * One byte range of a file, as a player asks for it (Safari plays nothing without this).
 * @returns {null | 'unsatisfiable' | { start: number, end: number }} null = no usable Range header: send the whole file
 */
export function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header ?? '').trim())
  if (!m || (m[1] === '' && m[2] === '')) return null
  if (m[1] === '') {
    const last = Number(m[2])
    if (!(last > 0)) return 'unsatisfiable'
    return { start: Math.max(0, size - last), end: size - 1 }
  }
  const start = Number(m[1])
  const end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1)
  if (start >= size || start > end) return 'unsatisfiable'
  return { start, end }
}

/**
 * The answer to a request for a video file of `size` bytes: the whole file, one range, or a refusal.
 * @returns {{ status: 200 | 206 | 416, headers: Record<string, string>, range: null | { start: number, end: number } }}
 */
export function rangeAnswer(header, size) {
  const range = parseRange(header, size)
  if (range === 'unsatisfiable') return { status: 416, headers: { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes */${size}` }, range: null }
  if (!range) return { status: 200, headers: { 'Accept-Ranges': 'bytes', 'Content-Length': String(size) }, range: null }
  return {
    status: 206,
    headers: { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${range.start}-${range.end}/${size}`, 'Content-Length': String(range.end - range.start + 1) },
    range,
  }
}

/** Whether a path under /uploads may be served at all: never a hidden file, and never one still being written. */
export function servableUpload(segments) {
  if (!Array.isArray(segments) || segments.length === 0) return false
  if (segments.some(s => typeof s !== 'string' || s === '' || s.startsWith('.') || s.includes('/') || s.includes('\\'))) return false
  return !/\.(part|tmp|download|lock)$/i.test(segments[segments.length - 1])
}

// ── Small decisions added after the second review ────────────────────────────

/** What a form with a video in it is told when it is over the form limit (a page loaded before videos were sent on their own). */
export const VIDEO_FORM_TOO_BIG = 'Videos are uploaded differently now. Reload the page and try again.'

/** Whether the start of a multipart body shows a video file in it (its part says Content-Type: video/...). */
export const formHoldsVideo = head => /content-type:\s*video\//i.test(String(head ?? ''))

/**
 * Whether a video file may be deleted when a product lets go of it. Only a file the product's
 * own video upload made for that very product (`owner` is the product id written beside the
 * upload), and only when no product uses it. Anything else, a video put in the media library
 * on purpose above all, stays where it is, as pictures do.
 */
export const removableVideo = ({ owner, productId, used }) =>
  typeof owner === 'string' && owner.trim() !== '' && owner.trim() === productId && used === 0

/**
 * Whether a waiting original may be tried now. `text` is what its wait marker holds (the time
 * of the next try, in ms), or null without one. An unreadable marker never holds a file back.
 */
export function retryDue(text, now) {
  const at = Number(String(text ?? '').trim())
  return !(Number.isFinite(at) && at > 0) || now >= at
}

/**
 * Whether this process looks after waiting videos by itself (the start-up scan, the timer, and
 * marking rows whose file is gone). Not during a build, and not under `next dev` unless
 * VIDEO_WORKER_DEV=1: a developer's machine pointed at another database has none of its files.
 */
export const workerRuns = env =>
  env?.NEXT_PHASE !== 'phase-production-build' && (env?.NODE_ENV !== 'development' || env?.VIDEO_WORKER_DEV === '1')
