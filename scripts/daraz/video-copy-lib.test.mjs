import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { copyQueuedVideos } from './video-copy-lib.mjs'

// No database, no network, no ffmpeg: a recording db and stand-in tools. The statements are
// matched by what they say, so the test reads like the job's own steps.

const SOURCE = 'https://video.daraz.com.np/v/lamp.mp4'

function fakeDb({ queued = [], twin = null, settleRows = 1, inUse = false } = {}) {
  const calls = []
  return {
    calls,
    async query(sql, params = []) {
      calls.push({ sql, params })
      if (/video_status = 'QUEUED' AND p\.video_source IS NOT NULL/.test(sql)) return { rows: queued, rowCount: queued.length }
      if (/video_status = 'READY' AND video_url IS NOT NULL AND id <> \$2/.test(sql)) return { rows: twin ? [twin] : [], rowCount: twin ? 1 : 0 }
      if (/^UPDATE products SET video_status = \$1/.test(sql.trim())) return { rows: [], rowCount: settleRows }
      if (/SELECT 1 FROM products WHERE video_url = \$1/.test(sql)) return { rows: [], rowCount: inUse ? 1 : 0 }
      return { rows: [], rowCount: 0 }
    },
  }
}
const settles = db => db.calls.filter(c => /^UPDATE products SET video_status = \$1/.test(c.sql.trim())).map(c => c.params)
const tools = (over = {}) => {
  const seen = { downloads: [], conversions: [] }
  return {
    seen,
    haveFfmpeg: async () => true,
    download: async (url, file) => { seen.downloads.push({ url, file }); return { ok: true, bytes: 100 } },
    optimise: async job => { seen.conversions.push(job); return { ok: true, bytes: 4321, info: {} } },
    ...over,
  }
}
const row = (over = {}) => ({ id: 'p1', name: 'SEED Lamp', source: SOURCE, current: null, ...over })
const quiet = () => {}

test('nothing queued: nothing is asked of ffmpeg or the network', async () => {
  const db = fakeDb()
  const t = tools({ haveFfmpeg: async () => { throw new Error('asked') } })
  assert.deepEqual(await copyQueuedVideos(db, { tools: t, log: quiet }), { queued: 0, copied: 0, reused: 0, failed: 0, later: 0 })
  assert.equal(db.calls.length, 1)
})

test('a queued video is downloaded, converted, and the product pointed at the copy', async () => {
  const db = fakeDb({ queued: [row()] })
  const t = tools()
  const out = await copyQueuedVideos(db, { tools: t, log: quiet })
  assert.deepEqual(out, { queued: 1, copied: 1, reused: 0, failed: 0, later: 0 })
  assert.equal(t.seen.downloads[0].url, SOURCE)
  const job = t.seen.conversions[0]
  assert.equal(job.input, t.seen.downloads[0].file)
  assert.match(job.output.replace(/\\/g, '/'), /\/uploads\/videos\/seed-lamp-[a-z0-9]{10}\.mp4$/)
  assert.match(job.poster.replace(/\\/g, '/'), /\/uploads\/images\/seed-lamp-[a-z0-9]{10}-poster\.jpg$/)
  assert.ok(!t.seen.downloads[0].file.replace(/\\/g, '/').includes('/uploads/'), 'the original is never in a folder that is served')
  const [status, url, poster, id, source] = settles(db)[0]
  assert.equal(status, 'READY')
  assert.match(url, /^\/uploads\/videos\/seed-lamp-[a-z0-9]{10}\.mp4$/)
  assert.equal(poster, url.replace('/videos/', '/images/').replace('.mp4', '-poster.jpg'))
  assert.deepEqual([id, source], ['p1', SOURCE])
  const asset = db.calls.find(c => /INSERT INTO media_assets/.test(c.sql))
  assert.deepEqual(asset.params.slice(1), [url, url.split('/').pop(), 4321])
})

test('the write only lands on a row that is still queued for the same address', () => {
  const text = readFileSync(new URL('./video-copy-lib.mjs', import.meta.url), 'utf8')
  assert.match(text, /WHERE id = \$4 AND video_status = 'QUEUED' AND video_source = \$5/)
  // Only listed shops, as for pictures; and never an address that is not Daraz's.
  assert.ok(text.includes('${LISTED_SHOP_SQL}'))
  assert.ok(text.includes('if (!isDarazMediaUrl(row.source))'))
  assert.ok(!text.includes('fetch('), 'the download goes through download.mjs, with its limits')
})

test('the same Daraz video on a second product is shared, not downloaded again', async () => {
  const twin = { url: '/uploads/videos/seed-lamp-abc.mp4', poster: '/uploads/images/seed-lamp-abc-poster.jpg' }
  const db = fakeDb({ queued: [row({ id: 'p2' })], twin })
  const t = tools()
  const out = await copyQueuedVideos(db, { tools: t, log: quiet })
  assert.deepEqual([out.copied, out.reused], [0, 1])
  assert.equal(t.seen.downloads.length, 0)
  assert.deepEqual(settles(db)[0], ['READY', twin.url, twin.poster, 'p2', SOURCE])
})

test('a file that is not a video is marked failed for good; a network failure waits for the next run', async () => {
  const bad = fakeDb({ queued: [row()] })
  const out = await copyQueuedVideos(bad, { tools: tools({ optimise: async () => ({ ok: false, error: 'not a video', permanent: true }) }), log: quiet })
  assert.deepEqual([out.copied, out.failed, out.later], [0, 1, 0])
  assert.deepEqual(settles(bad)[0].slice(0, 3), ['FAILED', null, null])

  const flaky = fakeDb({ queued: [row()] })
  const t = tools({ download: async () => ({ ok: false, error: 'download failed: timeout', permanent: false }) })
  const later = await copyQueuedVideos(flaky, { tools: t, log: quiet })
  assert.deepEqual([later.copied, later.failed, later.later], [0, 0, 1])
  assert.equal(settles(flaky).length, 0, 'the row stays QUEUED')
  assert.equal(t.seen.conversions.length, 0)
})

test('an address that is not on a Daraz host is never downloaded', async () => {
  const db = fakeDb({ queued: [row({ source: 'https://cdn.example.com/a.mp4' })] })
  const t = tools()
  const out = await copyQueuedVideos(db, { tools: t, log: quiet })
  assert.equal(out.failed, 1)
  assert.equal(t.seen.downloads.length, 0)
  assert.equal(settles(db)[0][0], 'FAILED')
})

test('without ffmpeg nothing is downloaded and the queue is left as it is', async () => {
  const db = fakeDb({ queued: [row(), row({ id: 'p2' })] })
  const t = tools({ haveFfmpeg: async () => false })
  const lines = []
  const out = await copyQueuedVideos(db, { tools: t, log: l => lines.push(l) })
  assert.deepEqual(out, { queued: 2, copied: 0, reused: 0, failed: 0, later: 2, skipped: 'ffmpeg' })
  assert.equal(t.seen.downloads.length, 0)
  assert.equal(settles(db).length, 0)
  assert.match(lines[0], /ffmpeg is not installed/)
})

test('a run converts a limited number and a dry run none', async () => {
  const many = Array.from({ length: 5 }, (_, i) => row({ id: `p${i}`, source: `${SOURCE}?${i}` }))
  const db = fakeDb({ queued: many })
  const t = tools()
  const out = await copyQueuedVideos(db, { tools: t, limit: 2, log: quiet })
  assert.deepEqual([out.copied, out.later], [2, 3])
  assert.equal(t.seen.downloads.length, 2)

  const dry = fakeDb({ queued: many })
  const t2 = tools()
  assert.equal((await copyQueuedVideos(dry, { tools: t2, dryRun: true, log: quiet })).copied, 0)
  assert.equal(t2.seen.downloads.length, 0)
  assert.equal(dry.calls.length, 1)
})

test('the catalog run queues a video once per address, and never over one set by hand', () => {
  const text = readFileSync(new URL('./catalog-lib.mjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  const statement = text.match(/`UPDATE products p SET video_source = d\.url, video_status = 'QUEUED'[^`]*`/)?.[0]
  assert.ok(statement, 'the queue statement is gone')
  assert.ok(statement.includes("${scope.sql('p.', 3)}"), 'it names the shop, like every statement of the catalog job')
  assert.ok(statement.includes('p.video_source IS DISTINCT FROM d.url'), 'an unchanged address is not queued again')
  assert.ok(statement.includes('(p.video_url IS NULL OR p.video_source IS NOT NULL)'), 'a video set by hand is left alone')
  assert.ok(statement.includes('p.video_pending IS NULL'), 'an upload being converted is left alone')
  // Both jobs copy last, after the run is recorded, never on a run read from a file, and a failure is only logged.
  for (const name of ['./daily-sync.mjs', './catalog-sync.mjs']) {
    const job = readFileSync(new URL(name, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
    const call = job.match(/\nif \(copied[^\n]*!FIXTURE && controls\.copyImages\) \{\n  try \{ await copyQueuedVideos\(db\) \} catch \(err\) \{ console\.error\(`video copy failed: \$\{err\.message\}`\) \}\n\}\n/)
    assert.ok(call, `${name} does not copy inside its own try`)
    assert.ok(call.index > job.lastIndexOf('recordRun('), `${name} copies before the run is recorded`)
    assert.ok(call.index > job.indexOf('await refreshRanks(db)'))
    assert.ok(call.index < job.lastIndexOf('await db.end()'))
  }
})
