import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  BAD_VIDEO_ADDRESS, DARAZ_MAX_ATTEMPTS, LOST_AFTER_MS, MAX_TRIES, PART_STALE_MS, STALE_LOCK_MS,
  afterFailure, allowedVideoAddress, darazAttempt, lockVerdict, nextPollMs, pendingRowDecision, pendingWork,
  rangeAnswer, saveDecision, servableUpload, staleLeftovers, videoKey,
  VIDEO_FORM_TOO_BIG, formHoldsVideo, removableVideo, retryDue, workerRuns,
} from './rules.mjs'
import { convertWaiting } from './worker.mjs'
import { byteCap, oneAtATime, receiveToFile } from './receive.mjs'
import { lockIsDead, pidAlive, tryLock, waitForLock } from './machine-lock.mjs'
import { downloadDarazVideo } from './download.mjs'

// The decisions the review asked for, with plain values, a temporary folder and stand-ins: no
// ffmpeg, no database, no network.

const tmp = () => mkdtemp(path.join(os.tmpdir(), 'video-test-'))

// ── What the scan takes up ───────────────────────────────────────────────────

test('a file still arriving is never taken up: only a checked original is, and old leftovers are cleared', () => {
  const now = 50_000_000
  const work = pendingWork([
    { name: 'lamp-1.upload.part', mtimeMs: now - 2000 },                     // an upload in flight
    { name: 'lamp-2.remote.part', mtimeMs: now - 2000 },                     // a download in flight
    { name: 'lamp-3.mp4.part', mtimeMs: now - 2000 },                        // the old naming, too
    { name: 'lamp-4.4242.out.mp4.part', mtimeMs: now - 2000 },               // ffmpeg's output
    { name: 'lamp-5.mp4', mtimeMs: now - 2000 },                             // checked and renamed: this one
    { name: 'lamp-6.upload.part', mtimeMs: now - PART_STALE_MS - 1 },        // its process died hours ago
    { name: 'lamp-7.tries', mtimeMs: now }, { name: 'lamp-8.failed', mtimeMs: now },
  ], now)
  assert.deepEqual(work.stems, ['lamp-5'])
  assert.deepEqual(work.staleParts, ['lamp-6.upload.part'])
  assert.deepEqual(work.staleLocks, [])
})

test('a lock is dead when its process is gone, at once; its age is only the last resort', () => {
  const now = 1_000_000_000
  const fresh = now - 5000
  const lock = (owner, over = {}) => ({ text: JSON.stringify(owner), mtimeMs: fresh, now, ownPid: 100, alive: pid => pid === 200 || pid === 300, ...over })
  assert.equal(lockVerdict(lock({ pid: 200 })), 'live')                       // another process, running
  assert.equal(lockVerdict(lock({ pid: 999 })), 'stale')                      // killed five seconds ago: no 15 minute wait
  // The ffmpeg a dead process started is still converting: its lock lives until it ends.
  assert.equal(lockVerdict(lock({ pid: 999, child: 300 })), 'live')
  assert.equal(lockVerdict(lock({ pid: 999, child: 998 })), 'stale')
  // The same pid as this process (a container restarts under pid 1): live only if held right now.
  assert.equal(lockVerdict(lock({ pid: 100 }, { heldHere: true })), 'live')
  assert.equal(lockVerdict(lock({ pid: 100 })), 'stale')
  // Too old, whoever it names; and a file with no readable owner is left to its age.
  assert.equal(lockVerdict(lock({ pid: 200 }, { mtimeMs: now - STALE_LOCK_MS - 1 })), 'stale')
  assert.equal(lockVerdict({ ...lock({}), text: '' }), 'live')
  assert.equal(lockVerdict({ ...lock({}), text: '{"pid":' }), 'live')
  // The scan frees the original of a lock the verdict called dead.
  const work = pendingWork([{ name: 'a-1.mp4', mtimeMs: fresh }, { name: 'a-1.lock', mtimeMs: fresh, dead: true }, { name: 'b-2.mp4', mtimeMs: fresh }, { name: 'b-2.lock', mtimeMs: fresh, dead: false }], now)
  assert.deepEqual(work.stems, ['a-1'])
  assert.deepEqual(work.staleLocks, ['a-1.lock'])
})

// ── One conversion, step by step (worker.mjs) ────────────────────────────────

function recorder(over = {}) {
  const calls = []
  const step = (name, value) => async (...args) => { calls.push(args.length ? `${name}:${args.join(',')}` : name); return typeof value === 'function' ? value(...args) : value }
  let tries = over.triesSoFar ?? 0
  const io = {
    hasFailedMarker: step('hasFailedMarker', over.failedMarker ?? false),
    copyBytes: step('copyBytes', over.copyBytes ?? null),
    optimise: step('optimise', over.optimise ?? { ok: true, bytes: 1234 }),
    bumpTries: step('bumpTries', () => ++tries),
    writeFailed: step('writeFailed'),
    settleRows: step('settleRows', over.settleRows),
    failRows: step('failRows', over.failRows),
    record: step('record'),
    removeOriginal: step('removeOriginal'),
    retryLater: ms => { calls.push(`retryLater:${ms}`) },
    log: () => {},
  }
  return { io, calls }
}

test('the original is removed last, only after the product row says how it ended', async () => {
  const { io, calls } = recorder()
  assert.equal(await convertWaiting(io), 'ready')
  assert.deepEqual(calls, ['hasFailedMarker', 'copyBytes', 'optimise', 'settleRows', 'record:1234', 'removeOriginal'])
})

test('a database error after the copy was made leaves the original, and the next scan finishes without converting again', async () => {
  const first = recorder({ settleRows: () => { throw new Error('connection lost') } })
  await assert.rejects(convertWaiting(first.io), /connection lost/)
  assert.ok(!first.calls.includes('removeOriginal'), 'the original is still there')
  assert.ok(!first.calls.some(c => c.startsWith('record')))
  // The next scan: the copy and its cover are in place.
  const second = recorder({ copyBytes: 1234 })
  assert.equal(await convertWaiting(second.io), 'ready')
  assert.deepEqual(second.calls, ['hasFailedMarker', 'copyBytes', 'settleRows', 'record:1234', 'removeOriginal'])
})

test('a timeout keeps the original and is tried again, a bounded number of times', async () => {
  const timeout = { ok: false, error: 'The conversion took too long.', permanent: false }
  for (let before = 0; before < MAX_TRIES - 1; before++) {
    const { io, calls } = recorder({ optimise: timeout, triesSoFar: before })
    assert.equal(await convertWaiting(io), 'retry')
    assert.ok(!calls.includes('removeOriginal') && !calls.includes('failRows') && !calls.includes('writeFailed'), `try ${before + 1} keeps everything`)
    assert.deepEqual(calls.slice(-2), ['bumpTries', `retryLater:${(before + 1) * 60_000}`])
  }
  // The last try: given up, the product told, the original removed, in that order.
  const { io, calls } = recorder({ optimise: timeout, triesSoFar: MAX_TRIES - 1 })
  assert.equal(await convertWaiting(io), 'failed')
  assert.deepEqual(calls.slice(-4), ['bumpTries', 'writeFailed:The conversion took too long.', 'failRows', 'removeOriginal'])
  assert.equal(afterFailure({ permanent: false, tries: MAX_TRIES - 1 }), 'retry')
  assert.equal(afterFailure({ permanent: false, tries: MAX_TRIES }), 'fail')
})

test('a file that is not a video is given up at once; a busy machine or a missing ffmpeg is not a try', async () => {
  const bad = recorder({ optimise: { ok: false, error: 'not a video', permanent: true } })
  assert.equal(await convertWaiting(bad.io), 'failed')
  assert.deepEqual(bad.calls.slice(-4), ['bumpTries', 'writeFailed:not a video', 'failRows', 'removeOriginal'])
  assert.equal(afterFailure({ permanent: true, tries: 1 }), 'fail')

  for (const nothingTried of [{ ok: false, error: 'busy', permanent: false, busy: true }, { ok: false, error: 'ffmpeg is not installed.', permanent: false, missing: true }]) {
    const { io, calls } = recorder({ optimise: nothingTried })
    assert.equal(await convertWaiting(io), 'later')
    assert.deepEqual(calls.slice(-2), ['optimise', 'retryLater:60000'])
    assert.ok(!calls.includes('bumpTries') && !calls.includes('removeOriginal'))
  }
})

test('a run that marked a file failed and died before telling the product is finished by the next scan', async () => {
  const { io, calls } = recorder({ failedMarker: true })
  assert.equal(await convertWaiting(io), 'failed')
  assert.deepEqual(calls, ['hasFailedMarker', 'failRows', 'removeOriginal'])
  // And if telling the product fails again, the original still waits.
  const again = recorder({ failedMarker: true, failRows: () => { throw new Error('db') } })
  await assert.rejects(convertWaiting(again.io))
  assert.ok(!again.calls.includes('removeOriginal'))
})

test('a product row left "being converted" is settled from what is on the disk', () => {
  const files = (over = {}) => ({ final: false, poster: false, waiting: false, failed: false, ageMs: 1000, ...over })
  // The copy is in place and the row was missed (a save that crossed the worker): pointed at it now.
  assert.equal(pendingRowDecision(files({ final: true, poster: true })), 'settle')
  assert.equal(pendingRowDecision(files({ final: true, poster: true, waiting: true })), 'settle') // the crash between the copy and the row
  assert.equal(pendingRowDecision(files({ waiting: true })), 'wait')
  assert.equal(pendingRowDecision(files({ failed: true })), 'failed')
  // No original and no copy: not yet a reason (another save may be on its way), then it is.
  assert.equal(pendingRowDecision(files()), 'wait')
  assert.equal(pendingRowDecision(files({ ageMs: LOST_AFTER_MS + 1 })), 'lost')
  assert.equal(pendingRowDecision(files({ final: true, ageMs: LOST_AFTER_MS + 1 })), 'lost')       // a copy without its cover is not a copy
})

// ── The lock files ───────────────────────────────────────────────────────────

test('one holder at a time, and a lock left by a dead process is taken over without waiting', async t => {
  const dir = await tmp()
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'convert.lock')

  const first = await tryLock(file)
  assert.ok(first)
  assert.equal(JSON.parse(await readFile(file, 'utf8')).pid, process.pid)
  assert.equal(await tryLock(file), null, 'held: nobody else gets it')
  assert.equal(await waitForLock(file, { waitMs: 120, everyMs: 40 }), null, 'still held when the wait runs out')
  assert.equal(await lockIsDead(file), false)
  await first.note(process.pid)
  assert.equal(JSON.parse(await readFile(file, 'utf8')).child, process.pid)
  await first.release()
  await assert.rejects(stat(file))

  // A process that no longer exists left its lock a second ago.
  let gone = 4_000_000
  while (pidAlive(gone)) gone++
  await writeFile(file, JSON.stringify({ pid: gone, at: Date.now() }))
  assert.equal(await lockIsDead(file), true)
  const second = await tryLock(file)
  assert.ok(second, 'taken over at once')
  await second.release()

  // This process's own pid in a lock it does not hold: a restart under the same pid.
  await writeFile(file, JSON.stringify({ pid: process.pid }))
  assert.equal(await lockIsDead(file), true)
  // Somebody else's live lock is waited for and then taken when it goes.
  await writeFile(file, JSON.stringify({ pid: process.ppid }))
  assert.equal(await tryLock(file), null)
  setTimeout(() => { rm(file, { force: true }) }, 80)
  const third = await waitForLock(file, { waitMs: 2000, everyMs: 30 })
  assert.ok(third)
  await third.release()
  // A lock nobody touched for longer than any conversion lasts is dead whatever it says.
  await writeFile(file, JSON.stringify({ pid: process.ppid }))
  const old = new Date(Date.now() - STALE_LOCK_MS - 60_000)
  await utimes(file, old, old)
  assert.equal(await lockIsDead(file), true)
})

// ── Receiving an upload ──────────────────────────────────────────────────────

/** A body of `total` bytes in pieces, with no length stated anywhere; counts what was pulled from it. */
function body(total, piece = 64 * 1024) {
  const seen = { pulled: 0, cancelled: false }
  let left = total
  const stream = new ReadableStream({
    pull(controller) {
      if (left <= 0) { controller.close(); return }
      const n = Math.min(piece, left)
      left -= n
      seen.pulled += n
      controller.enqueue(new Uint8Array(n))
    },
    cancel() { seen.cancelled = true },
  }, { highWaterMark: 0 })
  return { stream, seen }
}

test('an upload is cut off at the limit while it is read, whatever length the request states', async t => {
  const dir = await tmp()
  t.after(() => rm(dir, { recursive: true, force: true }))

  const fits = body(300_000)
  const file = path.join(dir, 'a.upload.part')
  assert.deepEqual(await receiveToFile(fits.stream, file, 1_000_000), { ok: true, bytes: 300_000 })
  assert.equal((await stat(file)).size, 300_000)

  // Fifty times the limit, no Content-Length: refused at the first piece over it.
  const huge = body(50_000_000)
  const big = path.join(dir, 'b.upload.part')
  assert.deepEqual(await receiveToFile(huge.stream, big, 1_000_000), { ok: false, reason: 'too-big' })
  assert.ok(huge.seen.pulled <= 1_000_000 + 2 * 64 * 1024, `only ${huge.seen.pulled} bytes were ever read`)
  assert.equal(huge.seen.cancelled, true, 'the sender is stopped')
  await assert.rejects(stat(big), 'nothing is left on the disk')

  assert.deepEqual(await receiveToFile(body(0).stream, path.join(dir, 'c.part'), 10), { ok: false, reason: 'empty' })
  // A disk that refuses is an answer, not an exception.
  const nowhere = await receiveToFile(body(10).stream, path.join(dir, 'no-such-folder', 'd.part'), 100)
  assert.equal(nowhere.ok, false)
  assert.equal(nowhere.reason, 'failed')
  assert.deepEqual(await readdir(dir), ['a.upload.part'])
})

test('a form is never read past its cap, and one upload per shop passes at a time', async () => {
  let told = false
  const capped = body(5_000_000).stream.pipeThrough(byteCap(1_000_000, () => { told = true }))
  await assert.rejects(new Response(capped).arrayBuffer())
  assert.equal(told, true)
  const small = await new Response(body(200_000).stream.pipeThrough(byteCap(1_000_000))).arrayBuffer()
  assert.equal(small.byteLength, 200_000)

  const gate = oneAtATime()
  // Ten requests arriving together for one shop: one passes.
  assert.deepEqual(Array.from({ length: 10 }, () => gate.enter('shop-1')), [true, ...Array(9).fill(false)])
  assert.equal(gate.enter('shop-2'), true, 'another shop is not held up')
  gate.leave('shop-1')
  assert.equal(gate.enter('shop-1'), true)
  assert.equal(gate.size, 2)
})

// ── The download ─────────────────────────────────────────────────────────────

const videoAnswer = bytes => async () => new Response(new Uint8Array(bytes), { status: 200, headers: { 'content-type': 'video/mp4' } })

test('a disk that cannot take the download is an answer, never an uncaught exception', async t => {
  const dir = await tmp()
  t.after(() => rm(dir, { recursive: true, force: true }))
  const address = 'https://video.daraz.com.np/v/lamp.mp4'

  const missing = await downloadDarazVideo(address, path.join(dir, 'not', 'there', 'a.download'), { fetchImpl: videoAnswer(5000) })
  assert.equal(missing.ok, false)
  assert.equal(missing.permanent, false, 'the folder may be there next time')
  assert.match(missing.error, /could not write the file/)

  // The target is a folder: another kind of write error, the same kind of answer.
  const folder = await downloadDarazVideo(address, dir, { fetchImpl: videoAnswer(5000) })
  assert.equal(folder.ok, false)
  assert.match(folder.error, /could not write the file/)

  const good = path.join(dir, 'b.download')
  assert.deepEqual(await downloadDarazVideo(address, good, { fetchImpl: videoAnswer(5000) }), { ok: true, bytes: 5000 })
  assert.equal((await stat(good)).size, 5000)
})

// ── The product row ──────────────────────────────────────────────────────────

const ours = '/uploads/videos/lamp-abc.mp4'
const cover = '/uploads/images/lamp-abc-poster.jpg'

test('a form that did not touch the video cannot clear one attached after it was opened', () => {
  const attached = { videoUrl: ours, videoPending: null, videoSource: 'https://video.daraz.com.np/a.mp4' }
  // Opened with no video; the Daraz run attached one; the stale form is saved.
  assert.equal(saveDecision({ submitted: '', loaded: '', current: attached, state: 'PLAIN' }), null)
  // The same save from a page that does not say what it was opened with: the old behaviour.
  assert.equal(saveDecision({ submitted: '', current: attached, state: 'PLAIN' }).videoStatus, 'REMOVED')
  // The admin really took it off (the form was opened with it).
  assert.equal(saveDecision({ submitted: '', loaded: ours, current: attached, state: 'PLAIN' }).videoStatus, 'REMOVED')
  // The admin put another one in.
  const other = '/uploads/videos/lamp-new.mp4'
  assert.deepEqual(saveDecision({ submitted: other, loaded: '', current: attached, state: 'READY', poster: cover }),
    { videoUrl: other, videoPending: null, videoPoster: cover, videoStatus: 'READY', videoSource: null })
  // Opened while converting, saved after it finished: nothing to write.
  assert.equal(saveDecision({ submitted: ours, loaded: ours, current: { videoUrl: ours, videoPending: null }, state: 'READY', poster: cover }), null)
})

test('a product is given a file uploaded here or an https YouTube or Vimeo link, and nothing else', () => {
  for (const good of [
    '', null, undefined, ours, '/uploads/videos/1778596963466-pmy9lr7daf.mp4', '/uploads/videos/clip.webm', '/uploads/videos/Old_Clip-2.mov',
    'https://www.youtube.com/watch?v=abc', 'https://youtu.be/abc', 'https://m.youtube.com/watch?v=abc', 'https://www.youtube-nocookie.com/embed/abc',
    'https://vimeo.com/123456', 'https://player.vimeo.com/video/123456',
  ]) assert.equal(allowedVideoAddress(good), true, String(good))
  for (const bad of [
    'https://cdn.example.com/a.mp4', 'https://evil.example/youtube.com/watch', 'http://www.youtube.com/watch?v=abc', 'https://youtube.com.evil.example/v',
    'https://user:pw@vimeo.com/1', 'https://vimeo.com:8443/1', 'javascript:alert(1)', 'data:video/mp4;base64,AAAA', '//youtu.be/abc', 'file:///etc/passwd',
    '/uploads/videos/../../.env', '/uploads/images/a.jpg', '/uploads/videos/a.mp4.part', '/uploads/videos/sub/a.mp4', '/etc/passwd', '/uploads/videos/.hidden.mp4',
    '/api/admin/settings', 'uploads/videos/a.mp4',
  ]) assert.equal(allowedVideoAddress(bad), false, String(bad))
  assert.match(BAD_VIDEO_ADDRESS, /YouTube or Vimeo/)
})

// ── Daraz ────────────────────────────────────────────────────────────────────

test('a Daraz address is compared without its query string, and a copy is given up after a set number of tries', () => {
  assert.equal(videoKey('https://video.daraz.com.np/v/lamp.mp4?auth_key=1700000000-0-0-aaa'), 'https://video.daraz.com.np/v/lamp.mp4')
  assert.equal(videoKey('https://video.daraz.com.np/v/lamp.mp4?auth_key=1800000000-0-0-bbb'), videoKey('https://video.daraz.com.np/v/lamp.mp4'))
  assert.notEqual(videoKey('https://video.daraz.com.np/v/lamp2.mp4?x=1'), videoKey('https://video.daraz.com.np/v/lamp.mp4?x=1'))
  assert.equal(videoKey('https://video.daraz.com.np/v/lamp.mp4#t=1'), 'https://video.daraz.com.np/v/lamp.mp4')
  assert.equal(videoKey(null), '')

  assert.equal(darazAttempt({ permanent: true, attempts: 1 }), 'failed')
  assert.equal(darazAttempt({ permanent: false, attempts: 1 }), 'later')
  assert.equal(darazAttempt({ permanent: false, attempts: DARAZ_MAX_ATTEMPTS - 1 }), 'later')
  assert.equal(darazAttempt({ permanent: false, attempts: DARAZ_MAX_ATTEMPTS }), 'failed')
  assert.deepEqual(staleLeftovers([{ name: 'a.download', mtimeMs: 0 }, { name: 'b.download', mtimeMs: 9_000 }], 10_000, 5_000), ['a.download'])
})

// ── The seller's page, and serving ───────────────────────────────────────────

test('the page asks about a conversion less and less often, and stops after five minutes', () => {
  assert.equal(nextPollMs(0), 5000)
  const waits = []
  for (let t = 0, w = nextPollMs(0); w !== null; t += w, w = nextPollMs(t)) waits.push(w)
  assert.ok(waits.every((w, i) => i === 0 || w >= waits[i - 1]), 'never faster than before')
  assert.equal(Math.max(...waits), 30_000)
  assert.ok(waits.length < 25, `${waits.length} questions in five minutes, not sixty`)
  assert.equal(nextPollMs(5 * 60_000), null)
  assert.equal(nextPollMs(24 * 3600_000), null, 'a page left open asks nothing more')
})

test('the answer to a request for a video: the whole file, one part of it, or a refusal', () => {
  assert.deepEqual(rangeAnswer(null, 1000), { status: 200, headers: { 'Accept-Ranges': 'bytes', 'Content-Length': '1000' }, range: null })
  assert.deepEqual(rangeAnswer('bytes=0-1', 1000), { status: 206, headers: { 'Accept-Ranges': 'bytes', 'Content-Range': 'bytes 0-1/1000', 'Content-Length': '2' }, range: { start: 0, end: 1 } })
  assert.deepEqual(rangeAnswer('bytes=900-', 1000).headers, { 'Accept-Ranges': 'bytes', 'Content-Range': 'bytes 900-999/1000', 'Content-Length': '100' })
  assert.deepEqual(rangeAnswer('bytes=-100', 1000).range, { start: 900, end: 999 })
  assert.deepEqual(rangeAnswer('bytes=500-99999', 1000).headers['Content-Range'], 'bytes 500-999/1000')
  assert.deepEqual(rangeAnswer('bytes=1000-', 1000), { status: 416, headers: { 'Accept-Ranges': 'bytes', 'Content-Range': 'bytes */1000' }, range: null })
  // Several ranges at once, or another unit: the whole file.
  assert.equal(rangeAnswer('bytes=0-1,5-9', 1000).status, 200)
  assert.equal(rangeAnswer('items=0-1', 1000).status, 200)
})

test('a hidden file, or one still being written, is never served from /uploads', () => {
  assert.equal(servableUpload(['videos', 'lamp-abc.mp4']), true)
  assert.equal(servableUpload(['images', 'lamp-abc-poster.jpg']), true)
  for (const no of [
    ['videos', '.lamp-abc.mp4.tmp'], ['videos', 'lamp-abc.mp4.part'], ['videos', 'lamp.download'], ['videos', 'lamp.lock'], ['.git', 'config'],
    ['videos', ''], [], ['videos', 'a/b.mp4'], ['videos', 'a\\b.mp4'], null,
  ]) assert.equal(servableUpload(no), false, JSON.stringify(no))
  const route = readFileSync(new URL('../../app/uploads/[...path]/route.ts', import.meta.url), 'utf8')
  assert.ok(route.includes("'X-Content-Type-Options': 'nosniff'"))
  assert.ok(route.includes('servableUpload(path)') && route.includes('rangeAnswer('))
})

// ── How the pieces are wired (read from the source) ──────────────────────────

const src = name => readFileSync(new URL(name, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

test('what arrives is written under a .part name and renamed only after it was checked', () => {
  const store = src('./store.ts')
  assert.ok(store.includes('`${stem}.upload.part`') && store.includes('`${stem}.remote.part`'))
  const admit = store.slice(store.indexOf('async function admit('), store.indexOf('export async function acceptStream('))
  assert.ok(admit.indexOf('probeFile(part)') > 0 && admit.indexOf('probeFile(part)') < admit.indexOf('await rename(part,'), 'checked first, renamed second')
  assert.ok(admit.indexOf('await rename(part,') < admit.indexOf('enqueue(stem'))
  // Nothing in the store collects an upload in memory.
  assert.ok(!/\.arrayBuffer\(\)/.test(store) && !store.includes('saveFile('))
  // ffmpeg's unfinished output is in the private folder, never beside the served file.
  const runner = src('./ffmpeg.mjs')
  assert.ok(runner.includes("path.join(work, `${stem}.out.mp4.part`)") && runner.includes("path.join(work, `${stem}.poster.jpg.part`)"))
  assert.ok(!runner.includes('`${output}.part`') && !runner.includes('`${poster}.part`'))
  assert.ok(runner.includes("err?.code !== 'EXDEV'"), 'another disk is copied across, not failed')
  assert.ok(runner.includes('waitForLock(machineLockFile()'), 'every conversion takes the lock of the machine')
})

test('no upload route collects a body it has not capped', () => {
  for (const file of ['../../app/api/admin/upload/route.ts', '../../app/api/vendor/product-video/[id]/route.ts']) {
    const route = src(file)
    assert.ok(!/req\.formData\(\)/.test(route), `${file} reads a whole form`)
    assert.ok(route.includes('cappedFormData(req)') && route.includes('isRawVideo(req)') && route.includes('declaredTooBig(req)'), file)
  }
  const request = src('./request.ts')
  assert.ok(request.includes('pipeThrough(byteCap(maxBytes'))
  const seller = src('../../app/api/vendor/product-video/[id]/route.ts')
  // The count and the one-at-a-time gate sit together, after the ownership check, before the body.
  const post = seller.slice(seller.indexOf('export async function POST'))
  const at = needle => { const i = post.indexOf(needle); assert.ok(i > 0, needle); return i }
  assert.ok(at('requireVendor()') < at('videoShopOf(') && at('videoShopOf(') < at('blockedFor(') && at('blockedFor(') < at('arriving.enter(shopId)'))
  assert.ok(at('arriving.enter(shopId)') < at('recordAttempt(') && at('recordAttempt(') < at('req.body'))
  assert.ok(!/\bawait\b/.test(post.slice(at('blockedFor('), at('recordAttempt('))), 'nothing is awaited between the count and the gate')
  assert.ok(post.includes('arriving.leave(shopId)'))
})

test('the worker starts with the server, and the status routes take up what a restart left', () => {
  const hook = src('../../instrumentation.ts')
  assert.ok(hook.includes('export async function register()') && hook.includes('startVideoWorker()'))
  // The import is inside the runtime check, as the Next guide has it: the edge copy never reaches fs or child_process.
  const inNode = hook.indexOf("if (process.env.NEXT_RUNTIME === 'nodejs') {")
  assert.ok(inNode > 0 && inNode < hook.indexOf("await import('@/lib/video/store')"))
  assert.ok(!hook.startsWith('import ') && !hook.includes('\nimport '), 'nothing is imported at the top of the file')
  assert.ok(hook.includes("'phase-production-build'"))
  assert.ok(hook.includes("process.env.NODE_ENV === 'development' && process.env.VIDEO_WORKER_DEV !== '1'"))
  const store = src('./store.ts')
  assert.ok(store.includes('void resumePending(true)'))
  assert.ok(store.includes('await reconcileRows(now)'))
  assert.ok(src('../../app/api/vendor/product-video/[id]/route.ts').includes('void resumePending()'))
  assert.ok(src('../../app/api/admin/video-status/route.ts').includes('void resumePending()'))
  assert.ok(src('../vendor/product-video.ts').includes('void resumePending()'))
})

// ── The leftovers of the second review ───────────────────────────────────────

test("a video is deleted with its product only when that product's own upload made it", () => {
  assert.equal(removableVideo({ owner: 'p1', productId: 'p1', used: 0 }), true)
  assert.equal(removableVideo({ owner: 'p1\n', productId: 'p1', used: 0 }), true)
  // From the media library (no note of an owner): it stays in the library, as pictures do.
  assert.equal(removableVideo({ owner: null, productId: 'p1', used: 0 }), false)
  assert.equal(removableVideo({ owner: '', productId: 'p1', used: 0 }), false)
  // Made for another product, or still used by one.
  assert.equal(removableVideo({ owner: 'p2', productId: 'p1', used: 0 }), false)
  assert.equal(removableVideo({ owner: 'p1', productId: 'p1', used: 1 }), false)
  const store = src('./store.ts')
  const remove = store.slice(store.indexOf('export async function removeIfUnused('), store.indexOf('export async function markOwnVideo('))
  assert.ok(remove.includes('if (owner === null) return'), 'without the note nothing is even counted')
  assert.ok(remove.indexOf('removableVideo({ owner, productId, used })') < remove.indexOf('unlink('), 'asked before anything is deleted')
  assert.equal(store.match(/mediaAsset\.deleteMany/g).length, 1)
  // Only the seller's upload writes the note; the admin's library upload never does.
  assert.ok(src('../vendor/product-video.ts').includes('await markOwnVideo(taken.url, product.id)'))
  assert.ok(!src('../../app/api/admin/upload/route.ts').includes('markOwnVideo'))
  assert.ok(src('../../app/api/products/[id]/route.ts').includes('await removeIfUnused(replacedVideo, id)'))
})

test('a failed try is not tried again before the time it set, whoever looks at the folder', async () => {
  assert.equal(retryDue(null, 1000), true, 'no marker: never tried, or tried and due')
  assert.equal(retryDue('5000', 4999), false)
  assert.equal(retryDue('5000', 5000), true)
  assert.equal(retryDue('5000\n', 9000), true)
  assert.equal(retryDue('not a number', 1), true, 'an unreadable marker never holds a file back')
  assert.equal(retryDue('', 1), true)
  // The time is written before the try is given back, and the worker waits for the writing.
  const { io, calls } = recorder({ optimise: { ok: false, error: 'slow', permanent: false } })
  let written = false
  io.retryLater = async ms => { await new Promise(r => setTimeout(r, 5)); written = true; calls.push(`retryLater:${ms}`) }
  assert.equal(await convertWaiting(io), 'retry')
  assert.equal(written, true)
  const store = src('./store.ts')
  const one = store.slice(store.indexOf('async function convertOne('), store.indexOf('async function reconcileRows('))
  assert.ok(one.indexOf('if (!retryDue(') > 0 && one.indexOf('if (!retryDue(') < one.indexOf('await tryLock('), 'asked before the file is taken')
  assert.ok(one.includes('await writeFile(waitFile, String(Date.now() + ms))'))
})

test('the worker looks after waiting videos only in a running server, and under next dev only when asked', () => {
  assert.equal(workerRuns({ NODE_ENV: 'production' }), true)
  assert.equal(workerRuns({ NODE_ENV: 'production', NEXT_PHASE: 'phase-production-build' }), false)
  assert.equal(workerRuns({ NODE_ENV: 'development' }), false)
  assert.equal(workerRuns({ NODE_ENV: 'development', VIDEO_WORKER_DEV: '1' }), true)
  assert.equal(workerRuns({ NODE_ENV: 'development', VIDEO_WORKER_DEV: 'true' }), false)
  const store = src('./store.ts')
  // A developer's machine never marks the rows of the database it is pointed at.
  assert.ok(store.includes('if (workerRuns(process.env)) await reconcileRows(now)'))
  assert.ok(store.includes('if (queue.started || !workerRuns(process.env)) return'))
})

test('an old address with a stray space is "no change", not a refused save', () => {
  const legacy = ' https://cdn.example.com/old.mp4 '
  const current = { videoUrl: legacy, videoPending: null }
  // An older page sends the address back as it got it; a newer one sends what it was opened with too.
  assert.equal(saveDecision({ submitted: legacy, current, state: 'PLAIN' }), null)
  assert.equal(saveDecision({ submitted: legacy.trim(), current, state: 'PLAIN' }), null)
  assert.equal(saveDecision({ submitted: legacy.trim(), loaded: legacy, current, state: 'PLAIN' }), null)
  assert.equal(saveDecision({ submitted: `${legacy}\n`, loaded: legacy.trim(), current: { videoUrl: null, videoPending: null }, state: 'PLAIN' }), null)
  // Really changed: still decided as before.
  assert.equal(saveDecision({ submitted: '', loaded: legacy, current, state: 'PLAIN' }).videoStatus, 'REMOVED')
})

test('a form that is too big says so in the words that fit what is in it', () => {
  const part = type => `------x\r\nContent-Disposition: form-data; name="file"; filename="a"\r\nContent-Type: ${type}\r\n\r\n`
  assert.equal(formHoldsVideo(part('video/mp4')), true)
  assert.equal(formHoldsVideo(part('VIDEO/QuickTime')), true)
  assert.equal(formHoldsVideo(`------x\r\nContent-Disposition: form-data; name="name"\r\n\r\nLamp\r\n${part('video/webm')}`), true)
  assert.equal(formHoldsVideo(part('image/png')), false)
  assert.equal(formHoldsVideo(''), false)
  assert.equal(VIDEO_FORM_TOO_BIG, 'Videos are uploaded differently now. Reload the page and try again.')
  const admin = src('../../app/api/admin/upload/route.ts')
  assert.ok(admin.indexOf("form === 'too-big-video'") < admin.indexOf("form === 'too-big')"), 'asked first')
  assert.ok(admin.includes("if (form === 'too-big-video') return Response.json({ error: VIDEO_FORM_TOO_BIG }, { status: 413 })"))
  assert.ok(src('../../app/api/vendor/product-video/[id]/route.ts').includes('refuse(VIDEO_FORM_TOO_BIG, 413)'))
  assert.ok(src('./request.ts').includes("formHoldsVideo(head) ? 'too-big-video' : 'too-big'"))
})
