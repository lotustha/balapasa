import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdir, stat, utimes, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { CLAIM_SQL, GIVE_UP_SQL, copyQueuedVideos } from './video-copy-lib.mjs'
import { DARAZ_CLAIM_MINUTES, DARAZ_MAX_ATTEMPTS } from '../../src/lib/video/rules.mjs'

// No database, no network, no ffmpeg: a recording db and stand-in tools. The statements are
// matched by what they say, so the test reads like the job's own steps. The fake hands out the
// queued rows one per claim, as the real statement does.

const SOURCE = 'https://video.daraz.com.np/v/lamp.mp4'

function fakeDb({ queued = [], twin = null, settleRows = 1, inUse = false } = {}) {
  const calls = []
  const left = [...queued]
  return {
    calls,
    async query(sql, params = []) {
      calls.push({ sql, params })
      const s = sql.trim()
      if (/^SELECT count\(\*\)::int AS n FROM products p/.test(s)) return { rows: [{ n: queued.length }], rowCount: 1 }
      if (s === CLAIM_SQL.trim()) { const row = left.shift(); return { rows: row ? [row] : [], rowCount: row ? 1 : 0 } }
      if (/video_status = 'READY' AND video_url IS NOT NULL AND id <> \$2/.test(s)) return { rows: twin ? [twin] : [], rowCount: twin ? 1 : 0 }
      if (/^UPDATE products SET video_status = \$1/.test(s)) return { rows: [], rowCount: settleRows }
      if (/SELECT 1 FROM products WHERE video_url = \$1/.test(s)) return { rows: [], rowCount: inUse ? 1 : 0 }
      return { rows: [], rowCount: 0 }
    },
  }
}
const settles = db => db.calls.filter(c => /^UPDATE products SET video_status = \$1/.test(c.sql.trim())).map(c => c.params)
const claims = db => db.calls.filter(c => c.sql.trim() === CLAIM_SQL.trim())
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
const row = (over = {}) => ({ id: 'p1', name: 'SEED Lamp', source: SOURCE, current: null, attempts: 1, ...over })
const quiet = () => {}

test('nothing queued: nothing is asked of ffmpeg or the network, and nothing is claimed', async () => {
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
  assert.match(job.workDir.replace(/\\/g, '/'), /\/private-uploads\/video-copy$/, "ffmpeg's unfinished output is not in a served folder either")
  const [status, url, poster, id, source] = settles(db)[0]
  assert.equal(status, 'READY')
  assert.match(url, /^\/uploads\/videos\/seed-lamp-[a-z0-9]{10}\.mp4$/)
  assert.equal(poster, url.replace('/videos/', '/images/').replace('.mp4', '-poster.jpg'))
  assert.deepEqual([id, source], ['p1', SOURCE])
  const asset = db.calls.find(c => /INSERT INTO media_assets/.test(c.sql))
  assert.deepEqual(asset.params.slice(1), [url, url.split('/').pop(), 4321])
})

test('a product is claimed in one statement that no second run can also win', () => {
  const sql = CLAIM_SQL.replace(/\s+/g, ' ')
  // One statement: the choice and the stamp cannot be separated by another run.
  assert.match(sql, /^UPDATE products SET video_attempt_at = now\(\), video_attempts = COALESCE\(video_attempts, 0\) \+ 1 WHERE id = \(SELECT p\.id /)
  assert.match(sql, /LIMIT 1 FOR UPDATE OF p SKIP LOCKED\)/, 'a row another run is claiming right now is passed over, not waited for')
  assert.match(sql, /\) AND video_status = 'QUEUED' RETURNING id, name, video_source AS source, video_url AS current, video_attempts AS attempts$/)
  // A row claimed a moment ago (by this run or another) is left alone for the claim window.
  assert.match(sql, /p\.video_attempt_at IS NULL OR p\.video_attempt_at < now\(\) - make_interval\(mins => \$1\)/)
  // The order of the last try, never-tried first: a video that keeps failing is not at the head.
  assert.match(sql, /ORDER BY p\.video_attempt_at ASC NULLS FIRST, p\.id LIMIT 1/)
  assert.ok(!/ORDER BY p\.updated_at/.test(sql))
  assert.ok(sql.includes("p.video_status = 'QUEUED' AND p.video_source IS NOT NULL"))
  assert.ok(DARAZ_CLAIM_MINUTES >= 15, 'longer than a download and a conversion together')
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
  // Found by the address without its query string: a new signature on the same file is the same video.
  const lookup = db.calls.find(c => /video_status = 'READY' AND video_url IS NOT NULL AND id <> \$2/.test(c.sql)).sql
  assert.ok(lookup.includes("split_part(video_source, '?', 1) = split_part($1, '?', 1)"))
})

test('a file that is not a video is marked failed for good; a network failure waits for a later run', async () => {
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

test('one video that keeps failing does not hold the others back, and is given up after a set number of tries', async () => {
  // The claim hands out the failing one first; the run goes on to the next all the same.
  const db = fakeDb({ queued: [row({ id: 'stuck', attempts: 2 }), row({ id: 'fine', source: `${SOURCE}?2` })] })
  const t = tools({ download: async (url, file) => (url === SOURCE ? { ok: false, error: 'download failed: HTTP 503', permanent: false } : (t.seen.downloads.push({ url, file }), { ok: true, bytes: 1 })) })
  const out = await copyQueuedVideos(db, { tools: t, log: quiet })
  assert.deepEqual([out.copied, out.failed, out.later], [1, 0, 1])
  assert.equal(settles(db).length, 1)
  assert.equal(settles(db)[0][3], 'fine')

  // The same failure on its last allowed try: FAILED, with the reason in the log.
  const last = fakeDb({ queued: [row({ id: 'stuck', attempts: DARAZ_MAX_ATTEMPTS })] })
  const lines = []
  const end = await copyQueuedVideos(last, { tools: tools({ download: async () => ({ ok: false, error: 'download failed: HTTP 503', permanent: false }) }), log: l => lines.push(l) })
  assert.deepEqual([end.failed, end.later], [1, 0])
  assert.deepEqual(settles(last)[0].slice(0, 3), ['FAILED', null, null])
  assert.match(lines[0], new RegExp(`given up after ${DARAZ_MAX_ATTEMPTS} tries: download failed: HTTP 503`))
})

test('an address that is not on a Daraz host is never downloaded', async () => {
  const db = fakeDb({ queued: [row({ source: 'https://cdn.example.com/a.mp4' })] })
  const t = tools()
  const out = await copyQueuedVideos(db, { tools: t, log: quiet })
  assert.equal(out.failed, 1)
  assert.equal(t.seen.downloads.length, 0)
  assert.equal(settles(db)[0][0], 'FAILED')
})

test('without ffmpeg nothing is claimed or downloaded and the queue is left as it is', async () => {
  const db = fakeDb({ queued: [row(), row({ id: 'p2' })] })
  const t = tools({ haveFfmpeg: async () => false })
  const lines = []
  const out = await copyQueuedVideos(db, { tools: t, log: l => lines.push(l) })
  assert.deepEqual(out, { queued: 2, copied: 0, reused: 0, failed: 0, later: 2, skipped: 'ffmpeg' })
  assert.equal(t.seen.downloads.length, 0)
  assert.equal(claims(db).length, 0)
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
  assert.equal(claims(db).length, 2, 'no more rows are claimed than are worked')

  const dry = fakeDb({ queued: many })
  const t2 = tools()
  assert.equal((await copyQueuedVideos(dry, { tools: t2, dryRun: true, log: quiet })).copied, 0)
  assert.equal(t2.seen.downloads.length, 0)
  assert.equal(dry.calls.length, 1)
})

test('a run stops taking new videos when its time is used up', async () => {
  const many = Array.from({ length: 10 }, (_, i) => row({ id: `p${i}`, source: `${SOURCE}?${i}` }))
  const db = fakeDb({ queued: many })
  // Every conversion takes eight minutes of the clock the job reads.
  let clock = 0
  const t = tools({ now: () => clock, optimise: async job => { t.seen.conversions.push(job); clock += 8 * 60_000; return { ok: true, bytes: 1, info: {} } } })
  const lines = []
  const out = await copyQueuedVideos(db, { tools: t, log: l => lines.push(l) })
  assert.equal(out.copied, 3, 'started at 0, 8 and 16 minutes; not at 24')
  assert.equal(out.stopped, 'time')
  assert.equal(out.later, 7)
  assert.equal(claims(db).length, 3, 'nothing is claimed that will not be worked')
  assert.ok(lines.some(l => /the time for videos in this run \(20 minutes\) is used up/.test(l)))
  // Another conversion on the machine is waited for only inside what is left of that time.
  assert.deepEqual(t.seen.conversions.map(j => j.lockWaitMs), [20 * 60_000, 12 * 60_000, 4 * 60_000])
})

test('a machine busy with another conversion ends the run, and the try is not counted', async () => {
  const db = fakeDb({ queued: [row(), row({ id: 'p2', source: `${SOURCE}?2` })] })
  const t = tools({ optimise: async () => ({ ok: false, error: 'Another video is being converted on this server.', permanent: false, busy: true }) })
  const out = await copyQueuedVideos(db, { tools: t, log: quiet })
  assert.deepEqual([out.copied, out.failed, out.later, out.stopped], [0, 0, 2, 'busy'])
  assert.equal(claims(db).length, 1, 'the second is not even claimed')
  const back = db.calls.find(c => /video_attempts = GREATEST\(COALESCE\(video_attempts, 1\) - 1, 0\), video_attempt_at = NULL/.test(c.sql))
  assert.deepEqual(back.params, ['p1'])
})

test('what a run that died left behind is cleared before the next one starts', async () => {
  const work = path.join(process.cwd(), 'private-uploads', 'video-copy')
  await mkdir(work, { recursive: true })
  const old = path.join(work, 'test-leftover-old.download')
  const young = path.join(work, 'test-leftover-young.download')
  await writeFile(old, 'x'); await writeFile(young, 'x')
  const twoHoursAgo = new Date(Date.now() - 2 * 3600_000)
  await utimes(old, twoHoursAgo, twoHoursAgo)
  try {
    await copyQueuedVideos(fakeDb({ queued: [row()] }), { tools: tools(), log: quiet })
    await assert.rejects(stat(old), 'the old leftover is gone')
    assert.ok((await stat(young)).isFile(), 'a file another run may be writing now is left alone')
  } finally {
    const { unlink } = await import('node:fs/promises')
    await unlink(old).catch(() => {}); await unlink(young).catch(() => {})
  }
})

test('the catalog run queues a video once per file, never over one set or removed by hand, and cannot fail the run', () => {
  const text = readFileSync(new URL('./catalog-lib.mjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  const statement = text.match(/`UPDATE products p SET video_source = d\.url, video_status = 'QUEUED'[^`]*`/)?.[0]
  assert.ok(statement, 'the queue statement is gone')
  assert.ok(statement.includes("${scope.sql('p.', 4)}"), 'it names the shop, like every statement of the catalog job')
  // Compared without the query string: a new signature on the same file is not queued again.
  assert.ok(statement.includes("split_part(COALESCE(p.video_source, ''), '?', 1) IS DISTINCT FROM d.key"))
  assert.ok(text.includes('wanted.map(v => videoKey(v.video.url))'))
  assert.ok(statement.includes("p.video_status IS DISTINCT FROM 'REMOVED'"), 'a video taken off by hand is never brought back')
  assert.ok(statement.includes('(p.video_url IS NULL OR p.video_source IS NOT NULL)'), 'a video set by hand is left alone')
  assert.ok(statement.includes('p.video_pending IS NULL'), 'an upload being converted is left alone')
  assert.ok(statement.includes('video_attempts = 0, video_attempt_at = NULL'), 'a new video starts with no tries')
  // After the transaction of prices and stock is committed, and a failure is only logged.
  // ownRaw: Daraz's answer less a platform shop's copies of house listings (store offers), which have no video here.
  const call = text.indexOf('await queueVideos(db, scope, ownRaw).catch(err => { console.error(`video queue failed: ${err.message}`); return { queued: 0, unread: 0 } })')
  assert.ok(call > 0, 'a failure of the video queue is not caught')
  assert.ok(call > text.lastIndexOf("await db.query('COMMIT')"), 'the queue runs inside the transaction of the copy')
  // Both jobs copy last, after the run is recorded, never on a run read from a file, and a failure is only logged.
  for (const name of ['./daily-sync.mjs', './catalog-sync.mjs']) {
    const job = readFileSync(new URL(name, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
    const found = job.match(/\nif \(copied[^\n]*!FIXTURE && controls\.copyImages\) \{\n  try \{ await copyQueuedVideos\(db\) \} catch \(err\) \{ console\.error\(`video copy failed: \$\{err\.message\}`\) \}\n\}\n/)
    assert.ok(found, `${name} does not copy inside its own try`)
    assert.ok(found.index > job.lastIndexOf('recordRun('), `${name} copies before the run is recorded`)
    assert.ok(found.index > job.indexOf('await refreshRanks(db)'))
    assert.ok(found.index < job.lastIndexOf('await db.end()'))
  }
})

test('a video that stops the whole process every time still reaches the limit of tries', async () => {
  // The try is counted when the product is claimed, in the claim itself.
  const claim = CLAIM_SQL.replace(/\s+/g, ' ')
  assert.match(claim, /^UPDATE products SET video_attempt_at = now\(\), video_attempts = COALESCE\(video_attempts, 0\) \+ 1 /)
  assert.ok(claim.includes('AND COALESCE(p.video_attempts, 0) < $2'), 'never claimed once its tries are used up')
  // And a product whose tries are used up without one ever coming back is given up by the next run.
  const sql = GIVE_UP_SQL.replace(/\s+/g, ' ')
  assert.match(sql, /^UPDATE products SET video_status = 'FAILED' WHERE video_status = 'QUEUED' AND video_source IS NOT NULL AND COALESCE\(video_attempts, 0\) >= \$2 /)
  assert.ok(sql.includes('video_attempt_at < now() - make_interval(mins => $1)'), 'not one another run claimed a moment ago')

  const db = fakeDb({ queued: [row()] })
  const inner = db.query.bind(db)
  db.query = async (text, params) => {
    const got = await inner(text, params)
    return text.trim() === GIVE_UP_SQL.trim() ? { rows: [{ id: 'crasher', name: 'SEED Crasher' }], rowCount: 1 } : got
  }
  const lines = []
  const out = await copyQueuedVideos(db, { tools: tools(), log: l => lines.push(l) })
  assert.equal(out.failed, 1)
  assert.equal(out.copied, 1, 'the others are worked as usual')
  assert.match(lines[0], new RegExp(`video of "SEED Crasher": given up after ${DARAZ_MAX_ATTEMPTS} tries that never finished`))
  const sweep = db.calls.find(c => c.sql.trim() === GIVE_UP_SQL.trim())
  assert.deepEqual(sweep.params, [DARAZ_CLAIM_MINUTES, DARAZ_MAX_ATTEMPTS])
  assert.ok(db.calls.indexOf(sweep) < db.calls.findIndex(c => c.sql.trim() === CLAIM_SQL.trim()), 'before anything is claimed')
  assert.deepEqual(claims(db)[0].params, [DARAZ_CLAIM_MINUTES, DARAZ_MAX_ATTEMPTS])
})
