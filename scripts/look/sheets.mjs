/**
 * What a person looks at after a sweep, made from its manifest.
 *
 *   node scripts/look/sheets.mjs --manifest <dir>/manifest.jsonl --out <dir>/sheets
 *        one contact sheet per route, state and width: its presets side by side, each labelled
 *        with preset, session and pass or fail. One image to look at instead of six.
 *   node scripts/look/sheets.mjs --manifest <file> --table docs/marketplace-look-results.md
 *        the results table, written from the manifest (sweep-rules' resultsTable), never by hand.
 *
 * A cell taken twice shows its last run. Reads files only.
 */
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { resultsTable } from './sweep-rules.mjs'
import { pictureName } from './shoot-rules.mjs'

const argv = process.argv.slice(2)
const arg = name => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null)
const manifestFile = arg('--manifest')
if (!manifestFile || (!arg('--out') && !arg('--table'))) {
  console.error('usage: sheets.mjs --manifest <file> (--out <dir> | --table <file.md>)')
  process.exit(2)
}
const lines = fs.readFileSync(manifestFile, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))

if (arg('--table')) {
  fs.writeFileSync(arg('--table'), resultsTable(lines))
  console.log(`table written to ${arg('--table')} from ${lines.length} manifest lines`)
}

if (arg('--out')) {
  const out = arg('--out')
  fs.mkdirSync(out, { recursive: true })
  // The last run of each cell, grouped by route, state and width.
  const last = new Map()
  for (const l of lines) last.set(`${l.route}\u0000${l.state}\u0000${l.width}\u0000${l.preset}`, l)
  const groups = new Map()
  for (const l of last.values()) {
    const key = `${l.route}\u0000${l.state}\u0000${l.width}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(l)
  }
  const LABEL = 44, GAP = 12, TILE = 360
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
  let made = 0
  for (const cells of groups.values()) {
    const tiles = []
    for (const cell of cells) {
      let image = null
      if (cell.picture && fs.existsSync(cell.picture)) image = await sharp(cell.picture).resize({ width: TILE }).png().toBuffer()
      else image = await sharp({ create: { width: TILE, height: 200, channels: 3, background: '#dddddd' } }).png().toBuffer()
      const meta = await sharp(image).metadata()
      tiles.push({ cell, image, height: meta.height })
    }
    const height = LABEL + Math.max(...tiles.map(t => t.height))
    const width = tiles.length * TILE + (tiles.length + 1) * GAP
    const parts = []
    tiles.forEach((t, i) => {
      const x = GAP + i * (TILE + GAP)
      const verdict = t.cell.status === 'pass' ? 'pass' : t.cell.status === 'findings' ? `${t.cell.findings.length} findings` : t.cell.status
      const colour = t.cell.status === 'pass' ? '#14532d' : t.cell.status === 'findings' ? '#7c2d12' : '#7f1d1d'
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${TILE}" height="${LABEL}"><rect width="100%" height="100%" fill="#ffffff"/>` +
        `<text x="6" y="18" font-family="Arial, sans-serif" font-size="14" fill="#111111">${esc(`${t.cell.preset} · ${t.cell.session}`)}</text>` +
        `<text x="6" y="36" font-family="Arial, sans-serif" font-size="14" fill="${colour}">${esc(verdict)}</text></svg>`
      parts.push({ input: Buffer.from(svg), left: x, top: 0 }, { input: t.image, left: x, top: LABEL })
    })
    const first = cells[0]
    const name = pictureName({ preset: 'sheet', width: first.width, session: 'all', route: first.route, state: first.state })
    await sharp({ create: { width, height, channels: 3, background: '#f1f1f1' } }).composite(parts).png().toFile(path.join(out, name))
    made++
  }
  console.log(`${made} contact sheet${made === 1 ? '' : 's'} in ${out}`)
}
