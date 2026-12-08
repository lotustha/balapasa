// Runs ffprobe and ffmpeg for the product video. Node built-ins only, so the Daraz scripts and the
// web server share it. Every command is spawned with an argument array, never through a shell;
// the arguments themselves are built in rules.mjs.
import { spawn } from 'node:child_process'
import { open, rename, stat, unlink } from 'node:fs/promises'
import os from 'node:os'
import {
  CONVERT_TIMEOUT_MS, POSTER_TIMEOUT_MS, PROBE_TIMEOUT_MS,
  checkProbe, convertArgs, outputRefusal, posterArgs, posterTime, probeArgs, sniffVideo, NOT_A_VIDEO,
} from './rules.mjs'

const FFMPEG = () => process.env.FFMPEG_PATH || 'ffmpeg'
const FFPROBE = () => process.env.FFPROBE_PATH || 'ffprobe'
const KEEP = 64 * 1024

/** One command, to its end or its time limit. Never throws: a program that is not there is `missing`. */
function run(command, args, { timeoutMs, background = false }) {
  return new Promise(resolve => {
    let child
    try { child = spawn(command, args, { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }) }
    catch (err) { resolve({ code: -1, missing: err?.code === 'ENOENT', stdout: '', stderr: String(err?.message ?? err) }); return }
    // The shop serves customers from the same machine: a conversion takes what is left over.
    if (background && child.pid) { try { os.setPriority(child.pid, 10) } catch { /* not allowed here: run as it is */ } }
    let stdout = '', stderr = '', done = false, timedOut = false
    const finish = result => { if (!done) { done = true; clearTimeout(timer); resolve(result) } }
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL') }, timeoutMs)
    child.stdout.on('data', d => { if (stdout.length < 4 * 1024 * 1024) stdout += d })
    child.stderr.on('data', d => { stderr = (stderr + d).slice(-KEEP) })
    child.on('error', err => finish({ code: -1, missing: err?.code === 'ENOENT', stdout, stderr: String(err?.message ?? err) }))
    child.on('close', code => finish({ code: timedOut ? -1 : code ?? -1, missing: false, timedOut, stdout, stderr }))
  })
}

let found = null
let checkedAt = 0

/**
 * Whether ffmpeg and ffprobe can be run. A "yes" is remembered for the life of the process; a
 * "no" is asked again after a minute, so installing ffmpeg needs no restart.
 */
export async function haveFfmpeg() {
  if (found) return true
  if (Date.now() - checkedAt < 60_000) return false
  checkedAt = Date.now()
  const [a, b] = await Promise.all([
    run(FFMPEG(), ['-version'], { timeoutMs: 10_000 }),
    run(FFPROBE(), ['-version'], { timeoutMs: 10_000 }),
  ])
  found = a.code === 0 && b.code === 0
  return found
}

/** The first bytes of a file say what it is. */
export async function sniffFile(file) {
  const handle = await open(file, 'r')
  try {
    const head = Buffer.alloc(16)
    const { bytesRead } = await handle.read(head, 0, 16, 0)
    return sniffVideo(head.subarray(0, bytesRead))
  } finally { await handle.close() }
}

/**
 * Whether a file on the disk really is a video: its first bytes, then ffprobe.
 * @returns {Promise<{ ok: true, info: object } | { ok: false, error: string }>}
 */
export async function probeFile(file) {
  if (!(await sniffFile(file).catch(() => null))) return { ok: false, error: NOT_A_VIDEO }
  const out = await run(FFPROBE(), probeArgs(file), { timeoutMs: PROBE_TIMEOUT_MS })
  if (out.missing) return { ok: false, error: 'ffprobe is not installed.' }
  if (out.code !== 0) return { ok: false, error: NOT_A_VIDEO }
  let parsed = null
  try { parsed = JSON.parse(out.stdout) } catch { /* not JSON: refused below */ }
  return checkProbe(parsed)
}

const lastLine = text => String(text).trim().split(/\r?\n/).filter(Boolean).pop()?.slice(0, 300) ?? ''

/**
 * The web copy of a video and its cover picture. Both are written beside their final names and
 * moved into place only when they are whole, so a half-written file is never served. The input
 * is not removed here: the caller does that once this says ok.
 * @param {{ input: string, output: string, poster: string, info?: object }} job `info` from probeFile, when the caller already has it
 * @returns {Promise<{ ok: true, bytes: number, info: object } | { ok: false, error: string, permanent: boolean }>}
 *   permanent: the file itself is the reason (not a video), so trying again cannot help
 */
export async function optimiseVideo({ input, output, poster, info }) {
  if (!info) {
    const probed = await probeFile(input)
    if (!probed.ok) return { ok: false, error: probed.error, permanent: true }
    info = probed.info
  }
  const partVideo = `${output}.part`
  const partPoster = `${poster}.part`
  const clean = () => Promise.all([unlink(partVideo).catch(() => {}), unlink(partPoster).catch(() => {})])

  const made = await run(FFMPEG(), convertArgs({ input, output: partVideo, info }), { timeoutMs: CONVERT_TIMEOUT_MS, background: true })
  if (made.code !== 0) {
    await clean()
    const why = made.missing ? 'ffmpeg is not installed.' : made.timedOut ? 'The conversion took too long.' : `ffmpeg could not convert it: ${lastLine(made.stderr)}`
    return { ok: false, error: why, permanent: !made.missing && !made.timedOut }
  }
  const bytes = await stat(partVideo).then(s => s.size, () => 0)
  const refusal = outputRefusal(bytes)
  if (refusal) { await clean(); return { ok: false, error: refusal, permanent: true } }

  const shot = await run(FFMPEG(), posterArgs({ input: partVideo, output: partPoster, at: posterTime(Math.min(info.duration, 60)) }), { timeoutMs: POSTER_TIMEOUT_MS, background: true })
  const posterBytes = await stat(partPoster).then(s => s.size, () => 0)
  if (shot.code !== 0 || posterBytes === 0) { await clean(); return { ok: false, error: 'The cover picture could not be made.', permanent: false } }

  // The cover first: a video is only ever in place with its cover beside it.
  await rename(partPoster, poster)
  await rename(partVideo, output)
  return { ok: true, bytes, info }
}
