import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { holidayEstimate, effectiveSiteMode } from './site-mode.ts'

// The product page's delivery line during a site holiday that still takes orders, and the
// deadline job settling a passed boundary. Source is read with comments taken out.

const root = fileURLToPath(new URL('../../', import.meta.url))
const src = path => readFileSync(root + path, 'utf8').replace(/\r\n/g, '\n')
  .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const nepal = text => new Date(`${text}:00+05:45`)
const today = { zone: 'SAME', sameDay: true, primary: 'As fast as today, Wed, Oct 6', short: 'Today', note: 'Order before 8:45 AM' }

test('during a holiday that takes orders the estimate names the day orders are sent again', () => {
  const now = nepal('2027-10-06T08:00')
  assert.deepEqual(holidayEstimate(today, '2027-10-17', now), {
    zone: 'SAME', sameDay: false, primary: 'Sent from Sunday 17 October', short: 'After the holiday',
    note: 'We are on holiday. Orders placed now are sent from that day, and delivery times count from then.',
  })
  // The last day of the holiday still says it; the day itself, and any later load of an old page, does not.
  assert.equal(holidayEstimate(today, '2027-10-17', nepal('2027-10-16T23:59')).primary, 'Sent from Sunday 17 October')
  assert.equal(holidayEstimate(today, '2027-10-17', nepal('2027-10-17T00:00')), today)
  assert.equal(holidayEstimate(today, '2027-10-17', nepal('2027-11-01T09:00')), today)
})

test('with no holiday the estimate is untouched', () => {
  const now = nepal('2027-10-06T08:00')
  for (const day of [null, undefined, '', 'soon', '2027-10-6', 20271017]) assert.equal(holidayEstimate(today, day, now), today, String(day))
  assert.equal(holidayEstimate(null, '2027-10-17', now), null)
})

test('the strip carries the day only during a holiday that takes orders, and the page reads it in the browser', () => {
  const holiday = orders => ({ enabled: false, closed: false, title: '', message: '', backBy: '', startsAt: '', endsAt: '', holiday: { title: 'Dashain', startsOn: '2027-10-06', endsOn: '2027-10-16', orders, message: '', noticeDays: 0 } })
  const now = nepal('2027-10-08T10:00')
  assert.equal(effectiveSiteMode(holiday('accepted'), now).dispatchFrom, '2027-10-17')
  assert.equal(effectiveSiteMode(holiday('paused'), now).dispatchFrom, null)
  assert.equal(effectiveSiteMode(holiday('accepted'), nepal('2027-10-05T10:00')).dispatchFrom, null)
  const strip = src('src/components/layout/SiteModeStrip.tsx')
  assert.match(strip, /const dispatch = mode\.dispatchFrom \? \{ 'data-dispatch-from': mode\.dispatchFrom \} : \{\}/)
  assert.match(strip, /if \(!mode\.strip\) return null/)
  const hook = src('src/components/product/useProductDetail.ts')
  // After mount only: the cached page is the same for everyone and stays static.
  assert.match(hook, /\(mounted \? document\.querySelector\('\[data-dispatch-from\]'\)\?\.getAttribute\('data-dispatch-from'\) \?\? null : null\)/)
  assert.match(hook, /holidayEstimate\(geoEstimate \?\? deliveryEstimate, dispatchFrom, new Date\(\)\)/)
  for (const page of ['src/app/(shop)/products/[slug]/page.tsx']) assert.doesNotMatch(src(page), /force-dynamic/)
})

test('the deadline job settles a passed boundary after its own work', () => {
  const tick = src('src/lib/vendor-orders/tick.ts')
  assert.match(tick, /import \{ settleModeBoundaries \} from '@\/lib\/modes-settle'/)
  const run = tick.slice(tick.indexOf('export async function runTick('))
  const settle = run.indexOf('await settleModeBoundaries(now)')
  assert.ok(settle > 0)
  assert.ok(settle > run.indexOf('await writeSetting(TICK_KEY, now.toISOString())'))
  assert.ok(settle < run.indexOf('return out'))
  // It cannot fail the job: the settle catches everything itself.
  const lib = src('src/lib/modes-settle.ts')
  const body = lib.slice(lib.indexOf('export async function settleModeBoundaries('))
  assert.match(body, /\} catch \(err\) \{\s*console\.error\('\[modes\] settle failed', err\)\s*return \{ revalidated: false \}/)
})
