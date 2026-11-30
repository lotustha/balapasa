/**
 * Compares two folders of pictures taken by shoot.mjs (frozen and masked), seconds apart,
 * inside one task.
 *
 *   node scripts/look/shot-diff.mjs <dirA> <dirB> [--max <share>] [--mask <file>]
 *
 * For each .png name in both folders: the share of pixels that differ by more than a small colour
 * distance (shoot-rules' differingShare). Exits 1 when any picture is above --max, when the sizes
 * differ, or when a name is in one folder only. The default --max is 0.001 (a tenth of a percent),
 * which absorbs font antialiasing between runs and nothing a person could see. A step may not
 * raise it: if a frozen, masked pair differs by more, find what moves and add it to LIVE_MASKS
 * (with a test), or treat the difference as real.
 *
 * --mask names a JSON file { "<file name>" | "*": [{ x, y, w, h }, ...] } of rectangles left out.
 */
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { differingShare } from './shoot-rules.mjs'

const argv = process.argv.slice(2)
const arg = name => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null)
const [dirA, dirB] = argv.filter((a, i) => !a.startsWith('--') && !['--max', '--mask'].includes(argv[i - 1]))
if (!dirA || !dirB) { console.error('usage: shot-diff.mjs <dirA> <dirB> [--max <share>] [--mask <file>]'); process.exit(2) }
const max = arg('--max') === null ? 0.001 : Number(arg('--max'))
const masks = arg('--mask') ? JSON.parse(fs.readFileSync(arg('--mask'), 'utf8')) : {}

const pngs = dir => new Set(fs.readdirSync(dir).filter(f => f.toLowerCase().endsWith('.png')))
const a = pngs(dirA), b = pngs(dirB)
let failed = 0
for (const name of [...new Set([...a, ...b])].sort()) {
  if (!a.has(name) || !b.has(name)) { console.log(`ONLY IN ${a.has(name) ? dirA : dirB}  ${name}`); failed++; continue }
  const [ra, rb] = await Promise.all([dirA, dirB].map(d => sharp(path.join(d, name)).ensureAlpha().raw().toBuffer({ resolveWithObject: true })))
  if (ra.info.width !== rb.info.width || ra.info.height !== rb.info.height) {
    console.log(`SIZE  ${name}: ${ra.info.width}x${ra.info.height} and ${rb.info.width}x${rb.info.height}`); failed++; continue
  }
  const share = differingShare(ra.data, rb.data, { channels: 4, width: ra.info.width, ignore: [...(masks['*'] ?? []), ...(masks[name] ?? [])] })
  const over = share > max
  if (over) failed++
  console.log(`${over ? 'DIFF' : 'same'}  ${name}: ${(share * 100).toFixed(4)}% of pixels differ (limit ${(max * 100).toFixed(4)}%)`)
}
console.log(failed ? `${failed} picture${failed === 1 ? '' : 's'} differ` : 'no difference above the limit')
process.exitCode = failed ? 1 : 0
