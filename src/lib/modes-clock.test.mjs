import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { shouldSettle, REFRESH_RETRY_MS, retryAfter, settleDecision, sleepFor, MAX_TIMEOUT_MS } from './modes-clock.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))
const read = path => readFileSync(root + path, 'utf8').replace(/\r\n/g, '\n')
const strip = text => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/([^:'"`\\])\/\/.*$/gm, '$1')
const src = path => strip(read(path))

function walk(dir, out = []) {
  for (const name of readdirSync(root + dir)) {
    const path = `${dir}/${name}`
    if (statSync(root + path).isDirectory()) walk(path, out)
    else if (/\.(ts|tsx)$/.test(name)) out.push(path)
  }
  return out
}

const AT = '2026-12-10T04:15:00.000Z'
const at = Date.parse(AT)

test('shouldSettle: only once the instant has passed, and once per value', () => {
  assert.equal(shouldSettle(null, at, null), false)
  assert.equal(shouldSettle('', at, null), false)
  assert.equal(shouldSettle(AT, at - 1, null), false)
  assert.equal(shouldSettle(AT, at, null), true)
  assert.equal(shouldSettle(AT, at + 60_000, null), true)
  assert.equal(shouldSettle(AT, at + 60_000, AT), false)
  assert.equal(shouldSettle(AT, at + 60_000, '2026-12-09T00:00:00.000Z'), true)
  assert.equal(shouldSettle('not a date', at, null), false)
})

test('retryAfter: two retries, 2 s then 10 s, and only while the page still shows the old value', () => {
  assert.deepEqual(REFRESH_RETRY_MS, [2000, 10000])
  assert.equal(retryAfter(AT, AT, 0), 2000)
  assert.equal(retryAfter(AT, AT, 1), 10000)
  assert.equal(retryAfter(AT, AT, 2), null)
  assert.equal(retryAfter(AT, AT, 99), null)
  assert.equal(retryAfter(AT, AT, -1), null)
  assert.equal(retryAfter(AT, AT, 0.5), null)
})

test('retryAfter: a page that came back with a new value, or none, is left alone', () => {
  assert.equal(retryAfter('2026-12-11T00:00:00.000Z', AT, 0), null)
  assert.equal(retryAfter(null, AT, 0), null)
  assert.equal(retryAfter(AT, null, 0), null)
})

test('one value of nextChangeAt causes at most three refreshes', () => {
  let refreshes = 1   // the one after the settle call
  for (let done = 0; retryAfter(AT, AT, done) !== null; done++) refreshes++
  assert.equal(refreshes, 3)
})

test('settleDecision: nothing passed, nothing rebuilt', () => {
  assert.deepEqual(settleDecision(null, null), { revalidate: false, marker: null })
  assert.deepEqual(settleDecision(null, 5), { revalidate: false, marker: 5 })
})

test('settleDecision: a passed boundary rebuilds once, a later one again', () => {
  const first = settleDecision(new Date(at), null)
  assert.deepEqual(first, { revalidate: true, marker: at })
  assert.deepEqual(settleDecision(new Date(at), first.marker), { revalidate: false, marker: at })
  assert.deepEqual(settleDecision(new Date(at - 1000), first.marker), { revalidate: false, marker: at })
  assert.deepEqual(settleDecision(new Date(at + 1000), first.marker), { revalidate: true, marker: at + 1000 })
})

test('sleepFor: never negative, never more than a timer can hold', () => {
  assert.equal(sleepFor(AT, at + 5), 0)
  assert.equal(sleepFor(AT, at - 1500), 1500)
  assert.equal(MAX_TIMEOUT_MS, 2147483647)
  assert.equal(sleepFor('2030-01-01T00:00:00.000Z', at), MAX_TIMEOUT_MS)
  assert.equal(sleepFor('nonsense', at), MAX_TIMEOUT_MS)
})

test('modes-clock.ts imports nothing', () => {
  assert.doesNotMatch(src('src/lib/modes-clock.ts'), /^\s*import\s/m)
})

test('the four busy routes call settleModeBoundaries through after()', () => {
  for (const route of [
    'src/app/api/store-config/route.ts',
    'src/app/api/shops/[slug]/state/route.ts',
    'src/app/api/products/cart-flags/route.ts',
    'src/app/api/orders/route.ts',
  ]) {
    const text = src(route)
    assert.match(text, /import \{[^}]*\bafter\b[^}]*\} from 'next\/server'/, route)
    assert.match(text, /after\(\(\) => settleModeBoundaries\(new Date\(\)\)\)/, route)
    // Never awaited in the request: the only call is the one inside after().
    assert.equal(text.split('settleModeBoundaries(').length - 1, 1, route)
  }
})

test('no page or layout calls revalidatePath', () => {
  const hits = walk('src/app')
    .filter(f => /\/(page|layout|not-found|template|loading|error)\.tsx?$/.test(f))
    .filter(f => /revalidatePath|settleModeBoundaries/.test(src(f)))
  assert.deepEqual(hits, [])
  // Nor the frame every storefront page is drawn in, nor the clock in the browser.
  for (const f of ['src/components/layout/StorefrontFrame.tsx', 'src/components/layout/ModeClock.tsx']) {
    assert.doesNotMatch(src(f), /revalidatePath|settleModeBoundaries/, f)
  }
})

test('settleModeBoundaries rebuilds the whole storefront and never throws', () => {
  const text = src('src/lib/modes-settle.ts')
  assert.match(text, /revalidatePath\('\/', 'layout'\)/)
  assert.match(text, /settleDecision\(latestBoundary\(/)
  assert.match(text, /try \{[\s\S]*\} catch/)
  assert.doesNotMatch(text, /\bthrow\b/)
})

test('the settle route is a POST nobody caches; the cron route wants CRON_SECRET', () => {
  const settle = src('src/app/api/modes/settle/route.ts')
  assert.match(settle, /export const dynamic = 'force-dynamic'/)
  assert.match(settle, /export async function POST\(/)
  assert.match(settle, /'Cache-Control': 'no-store'/)
  assert.doesNotMatch(settle, /export async function GET/)
  const cron = src('src/app/api/cron/modes/route.ts')
  assert.match(cron, /process\.env\.CRON_SECRET/)
  assert.match(cron, /if \(!secret\)/)
  assert.match(cron, /status: 401/)
})

test('the frame draws ModeClock only while a change lies ahead', () => {
  const frame = src('src/components/layout/StorefrontFrame.tsx')
  assert.match(frame, /mode\.nextChangeAt \? <ModeClock nextChangeAt=\{mode\.nextChangeAt\.toISOString\(\)\} \/> : null/)
  assert.doesNotMatch(frame, /cookies\(|headers\(|getCurrentUser/)
})

test('ModeClock settles, then refreshes, and leaves the retries to retryAfter', () => {
  const clock = src('src/components/layout/ModeClock.tsx')
  assert.match(clock, /^'use client'/)
  assert.match(clock, /fetch\('\/api\/modes\/settle', \{ method: 'POST'/)
  assert.match(clock, /shouldSettle\(/)
  assert.match(clock, /retryAfter\(/)
  assert.doesNotMatch(clock, /setInterval|location\.reload/)
  assert.match(clock, /return null/)
})

// ── Fixes from review: the boundaries are read at most every 30 seconds ──────

import { BOUNDARY_CACHE_MS, boundariesFresh } from './modes-clock.ts'

test('the boundaries are read again only after 30 seconds, or when forgotten', () => {
  assert.equal(BOUNDARY_CACHE_MS, 30_000)
  assert.equal(boundariesFresh(null, 1_000_000), false)
  assert.equal(boundariesFresh(1_000_000, 1_000_000), true)
  assert.equal(boundariesFresh(1_000_000, 1_029_999), true)
  assert.equal(boundariesFresh(1_000_000, 1_030_000), false)
  // A clock that went backwards reads again.
  assert.equal(boundariesFresh(1_000_000, 999_999), false)
  const text = src('src/lib/modes-settle.ts')
  // Every database read in the file is in readBoundaries, behind the freshness check.
  const reader = text.slice(text.indexOf('async function readBoundaries'), text.indexOf('export async function settleModeBoundaries'))
  assert.equal(text.split('prisma.').length - 1, reader.split('prisma.').length - 1)
  assert.ok(reader.indexOf('boundariesFresh(') < reader.indexOf('prisma.'))
  assert.match(text, /if \(cached && boundariesFresh\(cached\.at, now\.getTime\(\)\)\) return cached\.times\n\s*const row = await prisma\.appSetting\.findUnique/)
  assert.match(text, /const times = await readBoundaries\(now\)/)
  // Saving the store status forgets them at once.
  assert.match(src('src/app/api/admin/settings/route.ts'), /if \(entries\.some\(\(\[k\]\) => k === MAINTENANCE_KEY\)\) forgetModeBoundaries\(\)/)
})
