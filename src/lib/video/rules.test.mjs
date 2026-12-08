import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  AUDIO_KBPS, CRF, MAX_SECONDS, OUTPUT_MAX_BYTES, REMOTE_MAX_BYTES, STALE_LOCK_MS, UPLOAD_MAX_BYTES, NOT_A_VIDEO,
  checkProbe, containerOf, convertArgs, darazVideoOf, demuxerOfKind, extOfKind, fileState, removeDecision, isDarazMediaUrl, outputRefusal, outputSize, pageVideoOf,
  parseRange, pendingWork, posterAddress, posterArgs, posterTime, probeArgs, remoteRefusal, saveDecision, sniffVideo,
  stemOfAddress, videoAddress, videoStem, videoSummary, videosOf,
} from './rules.mjs'

// Nothing here needs ffmpeg: the arguments are checked as arrays, ffprobe's answer is a plain object.

const bytes = (...parts) => Uint8Array.from(parts.flatMap(p => (typeof p === 'string' ? [...p].map(c => c.charCodeAt(0)) : p)))

// ── What a video file is ─────────────────────────────────────────────────────

test('a video is known by its first bytes, whatever its name or stated type', () => {
  assert.equal(sniffVideo(bytes([0, 0, 0, 0x20], 'ftypisom', [0, 0, 2, 0])), 'mp4')
  assert.equal(sniffVideo(bytes([0, 0, 0, 0x14], 'ftypqt  ', [0, 0, 0, 0])), 'mp4')
  assert.equal(sniffVideo(bytes([0, 0, 0, 8], 'wide', [0, 0, 0, 0], 'mdat')), 'mp4') // an older QuickTime file
  assert.equal(sniffVideo(bytes([0x1A, 0x45, 0xDF, 0xA3], [1, 0, 0, 0, 0, 0, 0, 0x1F])), 'webm')
  assert.equal(sniffVideo(bytes('RIFF', [0, 0, 0, 0], 'AVI LIST')), 'avi')
  // Not videos: a picture, a WebP (RIFF too), a playlist, a script, an empty file.
  assert.equal(sniffVideo(bytes([0xFF, 0xD8, 0xFF, 0xE0], 'JFIF........')), null)
  assert.equal(sniffVideo(bytes('RIFF', [0, 0, 0, 0], 'WEBPVP8 ')), null)
  assert.equal(sniffVideo(bytes('#EXTM3U\n#EXTINF:1')), null)
  assert.equal(sniffVideo(bytes('<?php echo 1; ?>')), null)
  assert.equal(sniffVideo(new Uint8Array()), null)
  assert.deepEqual(['mp4', 'webm', 'avi'].map(extOfKind), ['mp4', 'webm', 'avi'])
})

const probe = (over = {}, format = {}) => ({
  format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '12.5', ...format },
  streams: [
    { codec_type: 'video', codec_name: 'h264', width: 1920, height: 1080, avg_frame_rate: '60/1', r_frame_rate: '60/1', ...over },
    { codec_type: 'audio', codec_name: 'aac' },
  ],
})

test("ffprobe's answer is a video only with a real picture stream, a size and a length", () => {
  assert.deepEqual(checkProbe(probe()), { ok: true, info: { width: 1920, height: 1080, duration: 12.5, demuxer: 'mov', fps: 60, hasAudio: true } })
  assert.equal(checkProbe(probe({}, { format_name: 'matroska,webm' })).info.demuxer, 'matroska')
  assert.equal(checkProbe(probe({}, { format_name: 'avi' })).info.demuxer, 'avi')
  // 4K is the largest picture taken; anything larger is refused before ffmpeg decodes a frame.
  assert.equal(checkProbe(probe({ width: 4096, height: 2160 })).ok, true)
  assert.equal(checkProbe(probe({ width: 4097, height: 2160 })).ok, false)
  assert.equal(checkProbe(probe({ width: 7680, height: 4320 })).ok, false)
  assert.equal(checkProbe(probe({ avg_frame_rate: '30000/1001' })).info.fps.toFixed(2), '29.97')
  assert.equal(checkProbe(probe({ avg_frame_rate: '0/0', r_frame_rate: '25/1' })).info.fps, 25)
  const silent = probe(); silent.streams.pop()
  assert.equal(checkProbe(silent).info.hasAudio, false)
  // A WebM, and a length that is only on the stream.
  assert.equal(checkProbe(probe({ duration: '4' }, { format_name: 'matroska,webm', duration: undefined })).info.duration, 4)

  const refused = { ok: false, error: NOT_A_VIDEO }
  for (const bad of [
    null, 'text', {}, { format: {}, streams: [] },
    probe({}, { format_name: 'hls' }), probe({}, { format_name: 'image2' }), probe({}, { format_name: 'concat' }), probe({}, { format_name: 'mp3' }),
    probe({ codec_type: 'audio' }),                    // sound only
    probe({ disposition: { attached_pic: 1 } }),       // a song with its cover picture
    probe({ width: 0 }), probe({ height: 20000 }), probe({ width: 8 }),
    probe({}, { duration: '0' }), probe({}, { duration: 'N/A' }),
  ]) assert.deepEqual(checkProbe(bad), refused)
})

test('a phone clip stored on its side is measured as it is shown', () => {
  const sideData = checkProbe(probe({ side_data_list: [{ side_data_type: 'Display Matrix', rotation: -90 }] }))
  assert.deepEqual([sideData.info.width, sideData.info.height], [1080, 1920])
  const tag = checkProbe(probe({ tags: { rotate: '270' } }))
  assert.deepEqual([tag.info.width, tag.info.height], [1080, 1920])
  const upsideDown = checkProbe(probe({ tags: { rotate: '180' } }))
  assert.deepEqual([upsideDown.info.width, upsideDown.info.height], [1920, 1080])
})

test('ffprobe is told to read the file and nothing else', () => {
  const args = probeArgs('/srv/in.mp4')
  assert.equal(args.at(-1), '/srv/in.mp4')
  assert.equal(args[args.indexOf('-protocol_whitelist') + 1], 'file')
  assert.ok(args.includes('-show_streams') && args.includes('-show_format') && args.includes('json'))
  assert.ok(!args.includes('-f'))
})

test('the check and the conversion open the file with the one reader its first bytes name', () => {
  assert.deepEqual(['mp4', 'webm', 'avi', 'other'].map(demuxerOfKind), ['mov', 'matroska', 'avi', null])
  const args = probeArgs('/srv/in.mp4', 'mov')
  assert.equal(args[args.indexOf('-f') + 1], 'mov')
  assert.ok(args.indexOf('-f') < args.indexOf('/srv/in.mp4'))
  // The conversion is given the reader the check reported: ffmpeg never guesses a second time.
  const convert = convertArgs({ input: '/in/a.webm', output: '/out/a.part', info: { width: 640, height: 360, fps: 30, hasAudio: false, demuxer: 'matroska' } })
  const i = convert.indexOf('-i')
  assert.deepEqual(convert.slice(i - 2, i + 2), ['-f', 'matroska', '-i', '/in/a.webm'])
  // The cover is cut from our own MP4.
  const shot = posterArgs({ input: '/out/a.part', output: '/img/a.jpg.part', at: 1 })
  assert.equal(shot[shot.indexOf('-f') + 1], 'mov')
  assert.ok(shot.indexOf('-f') < shot.indexOf('-i'))
})

test('a real MP4 is told from a QuickTime file by its brand (asked when ffmpeg is missing)', () => {
  assert.equal(containerOf(bytes([0, 0, 0, 0x20], 'ftypisom', [0, 0, 2, 0])), 'mp4')
  assert.equal(containerOf(bytes([0, 0, 0, 0x20], 'ftypmp42', [0, 0, 0, 0])), 'mp4')
  assert.equal(containerOf(bytes([0, 0, 0, 0x14], 'ftypqt  ', [0, 0, 0, 0])), 'mov')
  assert.equal(containerOf(bytes([0, 0, 0, 8], 'wide', [0, 0, 0, 0], 'mdat')), 'mov')
  assert.equal(containerOf(bytes([0x1A, 0x45, 0xDF, 0xA3], [1, 0, 0, 0, 0, 0, 0, 0x1F])), 'webm')
  assert.equal(containerOf(bytes('RIFF', [0, 0, 0, 0], 'AVI LIST')), 'avi')
  assert.equal(containerOf(bytes('#EXTM3U\n#EXTINF:1')), null)
})

// ── The conversion ───────────────────────────────────────────────────────────

test('the web copy is at most 720 on its short side, never larger than the original, always even', () => {
  assert.deepEqual(outputSize(1920, 1080), { width: 1280, height: 720 })
  assert.deepEqual(outputSize(1080, 1920), { width: 720, height: 1280 })
  assert.deepEqual(outputSize(3840, 2160), { width: 1280, height: 720 })
  assert.deepEqual(outputSize(1280, 720), { width: 1280, height: 720 })
  assert.deepEqual(outputSize(640, 360), { width: 640, height: 360 })   // not blown up
  assert.deepEqual(outputSize(853, 481), { width: 852, height: 480 })   // odd sizes are made even
  assert.deepEqual(outputSize(1000, 1000), { width: 720, height: 720 })
  assert.deepEqual(outputSize(2560, 1080), { width: 1706, height: 720 })
  for (const [w, h] of [[1921, 1081], [721, 1283], [17, 3001]]) {
    const s = outputSize(w, h)
    assert.ok(s.width % 2 === 0 && s.height % 2 === 0 && Math.min(s.width, s.height) <= 720, `${w}x${h}`)
  }
})

const value = (args, flag) => args[args.indexOf(flag) + 1]

test('ffmpeg is asked for H.264 and AAC in a fast-start MP4, inside every limit', () => {
  const args = convertArgs({ input: '/in/a.mov', output: '/out/a.mp4.part', info: { width: 1920, height: 1080, fps: 60, hasAudio: true } })
  assert.ok(Array.isArray(args) && args.every(a => typeof a === 'string'), 'an argument array of strings: no shell ever sees it')
  assert.equal(value(args, '-i'), '/in/a.mov')
  assert.equal(args.at(-1), '/out/a.mp4.part')
  assert.equal(args[args.lastIndexOf('-f') + 1], 'mp4')
  assert.equal(args.filter(a => a === '-f').length, 1, 'no reader is forced when the check reported none')
  // Bounded: two threads for the decoder and for x264, one for the filters.
  assert.deepEqual(args.flatMap((a, i) => (a === '-threads' ? [args[i + 1]] : [])), ['2', '2'])
  assert.ok(args.indexOf('-threads') < args.indexOf('-i'), 'the first limit is on the decoder')
  assert.equal(value(args, '-filter_threads'), '1')
  assert.equal(value(args, '-c:v'), 'libx264')
  assert.equal(value(args, '-c:a'), 'aac')
  assert.equal(value(args, '-b:a'), `${AUDIO_KBPS}k`)
  assert.equal(value(args, '-crf'), String(CRF))
  assert.equal(value(args, '-maxrate'), '1500k')
  assert.equal(value(args, '-movflags'), '+faststart')
  assert.equal(value(args, '-t'), String(MAX_SECONDS))
  assert.equal(value(args, '-fs'), String(OUTPUT_MAX_BYTES))
  // Frames are dropped before they are scaled: half the pictures of a 60 fps clip are never resized.
  assert.equal(value(args, '-vf'), 'fps=30,scale=1280:720:flags=bilinear,format=yuv420p')
  assert.equal(value(args, '-protocol_whitelist'), 'file')
  assert.ok(args.indexOf('-protocol_whitelist') < args.indexOf('-i'), 'the whitelist is an input option')
  assert.equal(value(args, '-map_metadata'), '-1', 'where and on what it was filmed is not published')
  assert.ok(args.includes('-nostdin') && args.includes('-y') && args.includes('-sn') && args.includes('-dn'))
  assert.ok(!args.includes('-an'))
  // At the bit-rate cap, sixty seconds stay under the size cap.
  assert.ok((1500 + AUDIO_KBPS) * 1000 / 8 * MAX_SECONDS < OUTPUT_MAX_BYTES)
})

test('a silent clip gets no audio track, a 30 fps clip keeps its frame rate, a path is never an option', () => {
  const args = convertArgs({ input: '/in/b.mp4', output: '/out/b.part', info: { width: 720, height: 1280, fps: 29.97, hasAudio: false } })
  assert.ok(args.includes('-an') && !args.includes('-c:a') && !args.includes('0:a:0'))
  assert.equal(value(args, '-vf'), 'scale=720:1280:flags=bilinear,format=yuv420p')
  // Both paths sit right after the flag that takes them, so a name cannot be read as a flag.
  assert.equal(args[args.indexOf('/in/b.mp4') - 1], '-i')
  assert.equal(args[args.indexOf('/out/b.part') - 2], '-f')
})

test('the cover is one JPEG frame from one second in, or the middle of a shorter clip', () => {
  assert.equal(posterTime(30), 1)
  assert.equal(posterTime(1.2), 0.6)
  assert.equal(posterTime(0), 0)
  const args = posterArgs({ input: '/out/a.mp4.part', output: '/img/a-poster.jpg.part', at: 1 })
  assert.equal(value(args, '-ss'), '1')
  assert.equal(value(args, '-frames:v'), '1')
  assert.equal(value(args, '-c:v'), 'mjpeg')
  assert.equal(args.at(-1), '/img/a-poster.jpg.part')
  assert.ok(args.indexOf('-ss') < args.indexOf('-i'))
})

test('an empty or oversized result is thrown away', () => {
  assert.equal(outputRefusal(0), 'The conversion wrote nothing.')
  assert.equal(outputRefusal(OUTPUT_MAX_BYTES + 1), 'The converted video is still too large.')
  assert.equal(outputRefusal(OUTPUT_MAX_BYTES), null)
  assert.equal(UPLOAD_MAX_BYTES, 200 * 1024 * 1024, 'the upload limit is the one the admin form has always stated')
})

// ── Names, addresses, states ─────────────────────────────────────────────────

test('a video and its cover live where uploads always lived, under a name made here', () => {
  const stem = videoStem('  Wireless Earbuds Pro (2nd Gen)!  ', 'l8x4a2')
  assert.equal(stem, 'wireless-earbuds-pro-2nd-gen-l8x4a2')
  assert.equal(videoAddress(stem), '/uploads/videos/wireless-earbuds-pro-2nd-gen-l8x4a2.mp4')
  assert.equal(posterAddress(stem), '/uploads/images/wireless-earbuds-pro-2nd-gen-l8x4a2-poster.jpg')
  assert.equal(stemOfAddress(videoAddress(stem)), stem)
  assert.equal(videoStem('', 'abc'), 'video-abc')
  assert.equal(videoStem('../../etc/passwd', 'abc'), 'etc-passwd-abc')
  // Not ours: a link, another folder, another type, a path that climbs.
  for (const other of ['https://youtu.be/abc', '/uploads/videos/a.mov', '/uploads/images/a.mp4', '/uploads/videos/../x.mp4', '/uploads/videos/A.mp4', '', null, undefined]) {
    assert.equal(stemOfAddress(other), null, String(other))
  }
})

test('the files on the disk say where a video stands', () => {
  assert.equal(fileState({ final: false, poster: false, waiting: true, failed: false }), 'PROCESSING')
  assert.equal(fileState({ final: true, poster: true, waiting: true, failed: false }), 'PROCESSING') // not yet handed over
  assert.equal(fileState({ final: false, poster: false, waiting: false, failed: true }), 'FAILED')
  assert.equal(fileState({ final: true, poster: true, waiting: false, failed: false }), 'READY')
  assert.equal(fileState({ final: true, poster: false, waiting: false, failed: false }), 'PLAIN')   // kept as uploaded
  assert.equal(fileState({ final: false, poster: false, waiting: false, failed: false }), 'PLAIN')
})

test('a restart takes up the originals still waiting, and clears only the locks of dead conversions', () => {
  const now = 10_000_000
  const work = pendingWork([
    { name: 'a-1.mp4', mtimeMs: now - 1000 },
    { name: 'b-2.webm', mtimeMs: now - 1000 }, { name: 'b-2.lock', mtimeMs: now - 60_000 },            // being converted now
    { name: 'c-3.avi', mtimeMs: now - 1000 }, { name: 'c-3.lock', mtimeMs: now - STALE_LOCK_MS - 1 },   // its worker died
    { name: 'd-4.failed', mtimeMs: now }, { name: 'e-5.mp4.part', mtimeMs: now }, { name: '.gitkeep', mtimeMs: now },
    { name: 'f-6.lock', mtimeMs: now - STALE_LOCK_MS - 1 },                                             // a lock with no file
  ], now)
  assert.deepEqual(work.stems, ['a-1', 'c-3'])
  assert.deepEqual(work.staleLocks.sort(), ['c-3.lock', 'f-6.lock'])
})

const ours = '/uploads/videos/lamp-abc.mp4'
const cover = '/uploads/images/lamp-abc-poster.jpg'
const none = { videoUrl: null, videoPending: null }

test('saving a product never puts an unfinished video where the shop front reads', () => {
  // Uploaded a moment ago, still converting: the address waits; the shop front has nothing.
  assert.deepEqual(saveDecision({ submitted: ours, current: none, state: 'PROCESSING', poster: null }),
    { videoUrl: null, videoPending: ours, videoPoster: null, videoStatus: 'PROCESSING', videoSource: null })
  // Saved after the conversion finished: playable at once, with its cover.
  assert.deepEqual(saveDecision({ submitted: ours, current: none, state: 'READY', poster: cover }),
    { videoUrl: ours, videoPending: null, videoPoster: cover, videoStatus: 'READY', videoSource: null })
  // The conversion failed before the save: nothing is shown, and the admin is told.
  assert.deepEqual(saveDecision({ submitted: ours, current: none, state: 'FAILED', poster: null }),
    { videoUrl: null, videoPending: ours, videoPoster: null, videoStatus: 'FAILED', videoSource: null })
  // A YouTube link, or a file kept as uploaded (no ffmpeg): stored as it always was.
  assert.deepEqual(saveDecision({ submitted: ' https://youtu.be/abc ', current: none, state: 'PLAIN', poster: null }),
    { videoUrl: 'https://youtu.be/abc', videoPending: null, videoPoster: null, videoStatus: null, videoSource: null })
})

test('a save that did not touch the video writes nothing about it', () => {
  assert.equal(saveDecision({ submitted: '', current: none, state: 'PLAIN' }), null)
  assert.equal(saveDecision({ submitted: ours, current: { videoUrl: ours, videoPending: null }, state: 'READY', poster: cover }), null)
  // Still converting when the form was opened and saved again: the waiting address is kept, not cleared.
  assert.equal(saveDecision({ submitted: ours, current: { videoUrl: null, videoPending: ours }, state: 'PROCESSING' }), null)
  // A Daraz copy queued by the sync: the form shows no video, and saving it must not cancel the copy.
  assert.equal(saveDecision({ submitted: '', current: { videoUrl: null, videoPending: null, videoStatus: 'QUEUED' }, state: 'PLAIN' }), null)
  assert.equal(saveDecision({ submitted: undefined, current: null, state: 'PLAIN' }), null)
})

test('taking a video off keeps the Daraz address and marks the product, so no video is copied back', () => {
  const cleared = saveDecision({ submitted: '', current: { videoUrl: ours, videoPending: null }, state: 'PLAIN' })
  assert.deepEqual(cleared, { videoUrl: null, videoPending: null, videoPoster: null, videoStatus: 'REMOVED' })
  assert.ok(!('videoSource' in cleared))
  // The seller's Remove on a row that is only queued, or failed: the same write, whatever was there.
  assert.deepEqual(removeDecision(), cleared)
  assert.equal(videoSummary({ videoUrl: null, videoPending: null, videoStatus: 'REMOVED', videoSource: 'https://video.daraz.com.np/a.mp4' }).state, 'none')
  // Replacing it with one's own does drop the Daraz address: it is no longer Daraz's video.
  assert.equal(saveDecision({ submitted: 'https://vimeo.com/1', current: { videoUrl: ours, videoPending: null }, state: 'PLAIN' }).videoSource, null)
})

test('what the admin and the seller are told about a video', () => {
  assert.deepEqual(videoSummary({ videoUrl: null, videoPending: ours, videoStatus: 'PROCESSING' }), { state: 'processing', url: ours, poster: null })
  // Queued to be copied from Daraz is not "processing": nothing happens to it while a page is open.
  assert.deepEqual(videoSummary({ videoUrl: null, videoPending: null, videoStatus: 'QUEUED' }), { state: 'queued', url: null, poster: null })
  // Daraz changed its video: the copy that plays is still what the product has until the new one is in.
  assert.deepEqual(videoSummary({ videoUrl: ours, videoPoster: cover, videoPending: null, videoStatus: 'QUEUED' }), { state: 'ready', url: ours, poster: cover })
  // A Daraz copy that was given up is nothing the seller did: the row says "none", not "failed".
  assert.equal(videoSummary({ videoUrl: null, videoPending: null, videoStatus: 'FAILED' }).state, 'none')
  assert.deepEqual(videoSummary({ videoUrl: null, videoPending: ours, videoStatus: 'FAILED' }), { state: 'failed', url: ours, poster: null })
  assert.deepEqual(videoSummary({ videoUrl: ours, videoPoster: cover, videoStatus: 'READY' }), { state: 'ready', url: ours, poster: cover })
  // A Daraz copy that failed over an older working copy: the older one is still what plays.
  assert.equal(videoSummary({ videoUrl: ours, videoPoster: cover, videoStatus: 'FAILED' }).state, 'ready')
  assert.deepEqual(videoSummary({ videoUrl: 'https://youtu.be/abc', videoStatus: null }), { state: 'ready', url: 'https://youtu.be/abc', poster: null })
  assert.deepEqual(videoSummary({ videoUrl: null }), { state: 'none', url: null, poster: null })
  assert.deepEqual(videoSummary(null), { state: 'none', url: null, poster: null })
})

// ── Daraz ────────────────────────────────────────────────────────────────────

test('a video is downloaded only from the hosts pictures are allowed from, over https', () => {
  for (const good of [
    'https://video.daraz.com.np/a/b.mp4', 'https://static-01.daraz.com.np/p/x.mp4', 'https://img.drz.lazcdn.com/v.mp4',
    'https://np-live.slatic.net/video/1.mp4', 'https://daraz.com/v.mp4', 'https://cloud.video.daraz.com/play/u/1/p/1/e/6/t/1/1.mp4?x=1',
  ]) assert.equal(isDarazMediaUrl(good), true, good)
  for (const bad of [
    'http://video.daraz.com.np/a.mp4',                 // not https
    'https://daraz.com.np.evil.example/a.mp4',         // a look-alike host
    'https://evildaraz.com/a.mp4', 'https://notslatic.net/a.mp4',
    'https://example.com/daraz.com.np/a.mp4', 'https://user:pw@video.daraz.com.np/a.mp4',
    'https://video.daraz.com.np:8443/a.mp4', 'https://127.0.0.1/a.mp4', 'https://localhost/a.mp4',
    'file:///etc/passwd', 'ftp://slatic.net/a.mp4', '//video.daraz.com.np/a.mp4', '/uploads/videos/a.mp4', '', null, undefined, 42,
  ]) assert.equal(isDarazMediaUrl(bad), false, String(bad))
  // next.config.ts lets pictures load from exactly these.
  const config = readFileSync(new URL('../../../next.config.ts', import.meta.url), 'utf8')
  for (const host of ['*.daraz.com.np', '*.daraz.com', '*.lazcdn.com', '*.slatic.net']) assert.ok(config.includes(`hostname: '${host}'`), host)
})

test("a Daraz product's video is its `video` attribute, and only an address on a Daraz host is copied", () => {
  const item = video => ({ item_id: 990001, attributes: { name: 'SEED lamp', ...(video === undefined ? {} : { video }) } })
  assert.equal(darazVideoOf(item(undefined)), null)
  assert.equal(darazVideoOf(item('')), null)
  assert.equal(darazVideoOf(item(null)), null)
  assert.equal(darazVideoOf({}), null)
  assert.deepEqual(darazVideoOf(item(' https://video.daraz.com.np/a/b.mp4 ')), { url: 'https://video.daraz.com.np/a/b.mp4' })
  // A value this code cannot download is named by its kind and left alone: never guessed into an address.
  assert.deepEqual(darazVideoOf(item('20012345678')), { unknown: 'id' })
  assert.deepEqual(darazVideoOf(item(20012345678)), { unknown: 'id' })
  assert.deepEqual(darazVideoOf(item('https://www.youtube.com/watch?v=abc')), { unknown: 'other' })
  assert.deepEqual(darazVideoOf(item({ id: 1 })), { unknown: 'other' })
  assert.deepEqual(videosOf([{ sku: 'DZ-1', video: 'https://video.daraz.com.np/a.mp4' }, { sku: 'DZ-2' }, { sku: 'DZ-3', video: 'https://example.com/a.mp4' }]),
    [{ sku: 'DZ-1', url: 'https://video.daraz.com.np/a.mp4' }])
})

test('the catalog fixtures and the category attributes agree on where the field is', () => {
  // The saved /products/get answers in this repository carry no video on any product: the field's
  // name comes from Daraz's category attributes, and its value has not been seen. This test fails
  // the day a fixture gains one, so the reader above is checked against a real value.
  for (const name of ['catalog-raw.json', 'vendor-catalog.json']) {
    const { products } = JSON.parse(readFileSync(new URL(`../../../scripts/daraz/fixtures/${name}`, import.meta.url), 'utf8'))
    assert.ok(products.length > 0)
    for (const p of products) assert.equal(darazVideoOf(p), null, `${name}: item ${p.item_id} has a video: check darazVideoOf against it`)
  }
})

test('a product page names its video in the two standard ways, and only a Daraz host counts', () => {
  const og = '<meta property="og:video" content="https://video.daraz.com.np/p/1.mp4?a=1&amp;b=2">'
  assert.equal(pageVideoOf(`<html><head>${og}</head></html>`), 'https://video.daraz.com.np/p/1.mp4?a=1&b=2')
  assert.equal(pageVideoOf('<meta property="og:video:secure_url" content="https://img.drz.lazcdn.com/v/2.mp4" />'), 'https://img.drz.lazcdn.com/v/2.mp4')
  const ld = `<script type="application/ld+json">${JSON.stringify({ '@type': 'Product', name: 'x', video: { '@type': 'VideoObject', contentUrl: 'https://np-live.slatic.net/v/3.mp4' } })}</script>`
  assert.equal(pageVideoOf(ld), 'https://np-live.slatic.net/v/3.mp4')
  // Somebody else's host, a broken block, no video at all.
  assert.equal(pageVideoOf('<meta property="og:video" content="https://cdn.example.com/v.mp4">'), null)
  assert.equal(pageVideoOf('<script type="application/ld+json">{not json</script>'), null)
  assert.equal(pageVideoOf('<meta property="og:image" content="https://static-01.daraz.com.np/p/a.jpg">'), null)
  assert.equal(pageVideoOf(''), null)
})

test('a download is refused by its first answer when it cannot be a usable video', () => {
  assert.equal(remoteRefusal({ status: 200, contentType: 'video/mp4', contentLength: '1048576' }), null)
  assert.equal(remoteRefusal({ status: 200, contentType: 'application/octet-stream', contentLength: null }), null)
  assert.equal(remoteRefusal({ status: 200, contentType: null, contentLength: null }), null) // the bytes are counted and checked later
  assert.equal(remoteRefusal({ status: 404, contentType: 'video/mp4' }), 'HTTP 404')
  assert.equal(remoteRefusal({ status: 200, contentType: 'text/html; charset=utf-8' }), 'not a video (text/html)')
  assert.equal(remoteRefusal({ status: 200, contentType: 'video/mp4', contentLength: String(REMOTE_MAX_BYTES + 1) }), 'larger than 100 MB')
})

// ── Serving ──────────────────────────────────────────────────────────────────

test('a player may ask for any part of a video', () => {
  assert.deepEqual(parseRange('bytes=0-', 1000), { start: 0, end: 999 })
  assert.deepEqual(parseRange('bytes=0-1', 1000), { start: 0, end: 1 })       // Safari's first question
  assert.deepEqual(parseRange('bytes=500-2000', 1000), { start: 500, end: 999 })
  assert.deepEqual(parseRange('bytes=-100', 1000), { start: 900, end: 999 })
  assert.deepEqual(parseRange('bytes=-5000', 1000), { start: 0, end: 999 })
  assert.equal(parseRange('bytes=1000-', 1000), 'unsatisfiable')
  assert.equal(parseRange('bytes=600-500', 1000), 'unsatisfiable')
  assert.equal(parseRange('bytes=-0', 1000), 'unsatisfiable')
  // No header, or one this does not serve in parts: the whole file.
  for (const whole of [null, undefined, '', 'bytes=-', 'bytes=0-1,5-9', 'items=0-1', 'bytes=a-b']) assert.equal(parseRange(whole, 1000), null, String(whole))
})

// ── The rule this file lives by ──────────────────────────────────────────────

test('the rules import nothing, and the runner imports only Node and the rules', () => {
  const here = name => readFileSync(new URL(name, import.meta.url), 'utf8')
  assert.ok(!/^\s*import\s/m.test(here('./rules.mjs')), 'rules.mjs has an import')
  for (const file of ['./ffmpeg.mjs', './download.mjs', './machine-lock.mjs', './receive.mjs', './worker.mjs']) {
    const from = [...here(file).matchAll(/from\s+'([^']+)'/g)].map(m => m[1])
    assert.ok(from.every(f => f.startsWith('node:') || f === './rules.mjs' || f === './machine-lock.mjs'), `${file} imports ${from.join(', ')}`)
  }
  // ffmpeg is only ever started with an argument array.
  const runner = here('./ffmpeg.mjs')
  assert.ok(runner.includes('shell: false'))
  assert.ok(!/\bexec(Sync)?\(|execFile|shell:\s*true/.test(runner), 'ffmpeg.mjs reaches for a shell')
})
