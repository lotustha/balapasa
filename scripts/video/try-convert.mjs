/**
 * Converts one local file the way the shop does, and prints the sizes before and after.
 * For checking ffmpeg on a machine; it reads and writes nothing but the files named.
 *
 *   node scripts/video/try-convert.mjs <input> <output.mp4> <poster.jpg>
 */
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { haveFfmpeg, probeFile, optimiseVideo } from '../../src/lib/video/ffmpeg.mjs'

const [input, output, poster] = process.argv.slice(2)
if (!input || !output || !poster) { console.error('usage: try-convert.mjs <input> <output.mp4> <poster.jpg>'); process.exit(2) }
if (!(await haveFfmpeg())) { console.error('ffmpeg or ffprobe is not installed'); process.exit(1) }

const probed = await probeFile(input)
if (!probed.ok) { console.error(`refused: ${probed.error}`); process.exit(1) }
const before = (await stat(input)).size
const started = Date.now()
// ffmpeg's unfinished output goes beside the result, not beside the input.
const done = await optimiseVideo({ input, output, poster, info: probed.info, workDir: path.dirname(path.resolve(output)) })
if (!done.ok) { console.error(`failed: ${done.error}`); process.exit(1) }
const after = await probeFile(output)
const mb = n => `${(n / 1048576).toFixed(2)} MB`
const shape = i => `${i.width}x${i.height}, ${i.duration.toFixed(1)} s, ${i.fps.toFixed(0)} fps${i.hasAudio ? ', audio' : ', no audio'}`
console.log(`before: ${mb(before)} (${shape(probed.info)})`)
console.log(`after:  ${mb(done.bytes)} (${after.ok ? shape(after.info) : 'unreadable'})`)
console.log(`poster: ${((await stat(poster)).size / 1024).toFixed(0)} KB, took ${((Date.now() - started) / 1000).toFixed(1)} s`)
