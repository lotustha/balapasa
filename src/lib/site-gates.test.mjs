import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Every gate of the whole-website modes reads what is in effect now (effectiveSiteMode), never the
// raw switches. Reads source, with comments taken out first, so a comment that names a function
// never fails or passes a test.

const root = fileURLToPath(new URL('../../', import.meta.url))
const read = path => readFileSync(root + path, 'utf8').replace(/\r\n/g, '\n')
const strip = text => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/([^:'"`\\])\/\/.*$/gm, '$1')
const src = path => strip(read(path))

function walk(dir, out = []) {
  for (const name of readdirSync(root + dir)) {
    const path = `${dir}/${name}`
    if (statSync(root + path).isDirectory()) walk(path, out)
    else if (/\.(ts|tsx|mjs)$/.test(name)) out.push(path)
  }
  return out
}

test('only the mode modules read the raw maintenance switches', () => {
  const allowed = new Set([
    'src/lib/site-settings-shared.ts',
    'src/lib/site-mode.ts',
    'src/app/(admin)/admin/settings/page.tsx',   // the form edits the raw switches
    'src/lib/site-mode.test.mjs',
    'src/lib/site-gates.test.mjs',
    'src/lib/catalog/staff-doors.test.mjs',
  ])
  const hits = []
  for (const file of walk('src')) {
    if (allowed.has(file)) continue
    const text = src(file)
    for (const needle of ['maintenance.closed', 'maintenance.ordersPaused', 'ordersBlocked(']) {
      if (text.includes(needle)) hits.push(`${file}: ${needle}`)
    }
  }
  assert.deepEqual(hits, [])
})

test('the shop layout and StorefrontFrame use no dynamic API', () => {
  for (const file of ['src/app/(shop)/layout.tsx', 'src/components/layout/StorefrontFrame.tsx', 'src/components/layout/SiteModeStrip.tsx']) {
    const text = src(file)
    assert.doesNotMatch(text, /getCurrentUser|cookies\(|headers\(/, file)
    assert.doesNotMatch(text, /from 'next\/headers'|from '@\/lib\/auth'/, file)
  }
})

test('StorefrontFrame decides the strip and the gate from the effective mode', () => {
  const text = src('src/components/layout/StorefrontFrame.tsx')
  assert.match(text, /const mode = effectiveSiteMode\(settings\.maintenance, new Date\(\)\)/)
  assert.match(text, /<SiteModeStrip mode=\{mode\} \/>/)
  assert.match(text, /const closed = mode\.kind === 'closed'/)
  assert.match(text, /if \(!closed\) return clock \? <>\{clock\}\{storefront\}<\/> : storefront/)
  assert.match(text, /backByLabel=\{mode\.backByLabel\}/)
})

test('the strip carries data-site-mode, and the old attribute only while paused', () => {
  const text = src('src/components/layout/SiteModeStrip.tsx')
  assert.match(text, /if \(!mode\.strip\) return null/)
  assert.match(text, /data-site-mode=\{mode\.kind\}/)
  assert.match(text, /mode\.kind === 'paused' \? \{ 'data-maintenance': 'orders-paused' \} : \{\}/)
})

test('the staff bypass is a client island that asks /api/auth/me', () => {
  const text = read('src/components/layout/StaffBypass.tsx')
  assert.match(text, /^'use client'/)
  assert.match(text, /fetch\('\/api\/auth\/me', \{ cache: 'no-store'/)
  assert.match(text, /hasRole\(me\?\.role, 'STAFF'\)/)
  assert.match(text, /if \(!staff\) return <>\{gate\}<\/>/)
  // The gate hands every visitor to it; nothing on the server decides who is staff.
  const gate = src('src/components/layout/MaintenanceGate.tsx')
  assert.match(gate, /return <StaffBypass gate=\{gate\}>\{children\}<\/StaffBypass>/)
})

test('MaintenanceGate no longer parses a date', () => {
  const text = src('src/components/layout/MaintenanceGate.tsx')
  assert.doesNotMatch(text, /new Date\(/)
  assert.doesNotMatch(text, /toLocale|suppressHydrationWarning/)
  assert.match(text, /backByLabel: string \| null/)
})

test('POST /api/orders checks the effective mode before its try block, and its 503 text is ordersRefusal', () => {
  const text = src('src/app/api/orders/route.ts')
  const post = text.slice(text.indexOf('export async function POST'))
  const gate = post.slice(0, post.indexOf('\n  try {'))
  assert.match(gate, /const siteMode = effectiveSiteMode\(maintenance, placedAt\)/)
  assert.match(gate, /if \(siteMode\.ordersBlocked\) \{/)
  assert.match(gate, /hasRole\(visitor\?\.role, 'STAFF'\)/)
  assert.match(gate, /Response\.json\(\{ error: ordersRefusal\(maintenance, siteMode, placedAt\), maintenance: true \}, \{ status: 503 \}\)/)
})

test('POST /api/orders, the quote route and the coverage route refuse express while dispatchFrom is set', () => {
  const orders = src('src/app/api/orders/route.ts')
  assert.match(orders, /const expressHeld = siteMode\.dispatchFrom !== null/)
  assert.match(orders, /expressOpen: dest => !expressHeld && /)
  assert.match(orders, /const expressOk = quoted \? quoted\.express : wantsExpress\n\s+&& !expressHeld\n/)
  const quote = src('src/app/api/shipping/quote/route.ts')
  assert.match(quote, /expressAvailable: effectiveSiteMode\(site\.maintenance, new Date\(\)\)\.dispatchFrom === null\n\s+&& /)
  const coverage = src('src/app/api/shipping/coverage/route.ts')
  assert.match(coverage, /const held = effectiveSiteMode\(\(await getSiteSettings\(\)\)\.maintenance, new Date\(\)\)\.dispatchFrom !== null/)
  assert.match(coverage, /held\n\s+\? \{ \.\.\.expressEligibility\(inValley\), regularToday: false, expressAvailable: false \}/)
})

test('the checkout page blocks from the effective mode and hands the dispatch sentence to the client', () => {
  const page = src('src/app/(shop)/checkout/page.tsx')
  assert.match(page, /if \(mode\.ordersBlocked && !hasRole\(user\?\.role, 'STAFF'\)\) \{/)
  assert.match(page, /<OrdersPausedNotice \{\.\.\.checkoutBlock\(maintenance, mode, now\)\} kind=\{mode\.kind\} \/>/)
  assert.match(page, /dispatchNote=\{mode\.dispatchFrom \? mode\.strip : null\}/)
  const client = src('src/app/(shop)/checkout/CheckoutClient.tsx')
  assert.match(client, /if \(res\.status === 503 && data\.maintenance === true\) \{/)
  assert.match(client, /<OrdersPausedNotice title=\{ORDERS_PAUSED_TITLE\} message=\{pausedMessage\}/)
})

test('store-config builds maintenance with legacyMaintenance and adds mode', () => {
  const text = src('src/app/api/store-config/route.ts')
  assert.match(text, /maintenance: legacyMaintenance\(maintenance, now\),/)
  assert.match(text, /mode: storeConfigMode\(maintenance, now\),/)
})

test('the store-config fallback has a maintenance object', () => {
  const text = src('src/app/api/store-config/route.ts')
  const fallback = text.slice(text.indexOf('} catch {'))
  assert.match(fallback, /maintenance: \{ closed: false, ordersPaused: false, title: MAINTENANCE_FALLBACK_TITLE, message: '', backBy: null \}, mode: null/)
})

test('robots noindex depends on kind closed only', () => {
  const text = src('src/app/layout.tsx')
  assert.match(text, /robots: effectiveSiteMode\(settings\.maintenance, new Date\(\)\)\.kind === 'closed'\n\s+\? \{ index: false, follow: false \}/)
})

test('the admin strip shows the summary lines', () => {
  const text = src('src/app/(admin)/layout.tsx')
  assert.match(text, /siteModeSummary\(settings\.maintenance, now\)/)
  assert.match(text, /\{modeLines\.join\('\. '\)\}/)
})
