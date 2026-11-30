import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

// The repository deploys itself on a push to master. These tests read the workflow as text and pin
// where the backfill sits in it: after the schema push, before the build, once, for both sites.

const text = fs.readFileSync(new URL('../../.github/workflows/deploy.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const lines = text.split('\n').map(l => l.trim())
const BACKFILL = 'node scripts/vendor/assign-products.mjs --production'
const at = needle => lines.findIndex(l => l.startsWith(needle))

test('the workflow runs the backfill exactly once, as a line of its own', () => {
  assert.equal(lines.filter(l => l === BACKFILL).length, 1)
  assert.equal(text.split('assign-products.mjs').length - 1, 1, 'the script is named nowhere else, not even in a comment')
})

test('the backfill comes after the schema push and the client generation, and before the build', () => {
  const backfill = at(BACKFILL)
  assert.ok(at('npx prisma db push') < backfill, 'the columns it writes must exist')
  assert.ok(at('npx prisma generate') < backfill)
  assert.ok(backfill < at('built=0'), 'before the build loop')
  assert.ok(backfill < at('for attempt in'), 'not inside the retry loop')
  assert.ok(backfill < at('pm2 restart'))
})

test('the backfill is inside deploy_app, which is called for both sites', () => {
  const open = at('deploy_app() {')
  const close = lines.findIndex((l, i) => i > open && l === '}')
  const backfill = at(BACKFILL)
  assert.ok(open < backfill && backfill < close)
  assert.deepEqual(lines.filter(l => l.startsWith('deploy_app /')).map(l => l.split(/\s+/)[1]),
    ['/www/wwwroot/balapasa', '/www/wwwroot/dinesh.mugenstream.fun'])
})

test('the backfill is not conditional and a failure stops the deploy before the build', () => {
  const backfill = at(BACKFILL)
  // The schema push is inside an `if`; the backfill must not be, so it also runs on a deploy that
  // changed no schema (which is how a store leaves legacy mode after a rollback).
  const before = lines.slice(0, backfill)
  assert.equal(before.filter(l => /^if\b/.test(l)).length, before.filter(l => l === 'fi').length, 'no open if')
  assert.ok(at('set -e') >= 0 && at('set -e') < at('deploy_app() {'))
  assert.ok(!/assign-products\.mjs[^\n]*(\|\||; *true)/.test(text), 'its failure is not swallowed')
})

test('the workflow never names a developer-only script or the opt-in', () => {
  for (const word of ['ALLOW_SEED_DB', 'seed-catalog', 'isolation-check', 'storefront-snapshot', '--fixture', 'hide-vendor-products']) {
    assert.ok(!text.includes(word), word)
  }
})

// ── What a rollback must keep ───────────────────────────────────────────────
// The workflow line loads these files. A revert commit that drops one of them makes the line fail,
// and under `set -e` the deploy then stops before the build: the rollback never goes live.

/** Every repository file a script loads through its static relative imports. */
function loadedBy(start) {
  const seen = new Set()
  const walk = url => {
    if (seen.has(url.href)) return
    seen.add(url.href)
    const source = fs.readFileSync(url, 'utf8')
    for (const m of source.matchAll(/^\s*(?:import|export)\s[^'"\n]*?from\s*['"](\.[^'"]+)['"]|^\s*import\s*['"](\.[^'"]+)['"]/gm)) walk(new URL(m[1] ?? m[2], url))
  }
  walk(start)
  const root = new URL('../../', import.meta.url).href
  return [...seen].map(href => href.slice(root.length)).sort()
}

// New with this work: a commit from before it does not have them.
const NEW_FILES = [
  'scripts/daraz/catalog-rules.mjs',
  'scripts/vendor/assign-products-plan.mjs',
  'scripts/vendor/assign-products.mjs',
  'scripts/vendor/local-only.mjs',
]
// Older than this work and not edited by it: a revert leaves them as they are.
const OLD_FILES = ['scripts/daraz/controls.mjs', 'scripts/daraz/families.mjs', 'scripts/daraz/map.mjs', 'scripts/daraz/plan-sync.mjs', 'scripts/daraz/utc.mjs']

test('the backfill line loads exactly the files the deployment note says a rollback must keep', () => {
  assert.deepEqual(loadedBy(new URL('./assign-products.mjs', import.meta.url)), [...NEW_FILES, ...OLD_FILES].sort())
})

test('the deployment note names every file a revert commit must keep', () => {
  const note = fs.readFileSync(new URL('../../docs/vendor-catalog-deploy.md', import.meta.url), 'utf8')
  for (const file of [...NEW_FILES, 'prisma/schema.prisma', '.github/workflows/deploy.yml', 'scripts/vendor/hide-vendor-products.mjs']) {
    assert.ok(note.includes(file), `${file} is not named in docs/vendor-catalog-deploy.md`)
  }
})

test('the rollback tool needs nothing a rollback removes', () => {
  assert.deepEqual(loadedBy(new URL('./hide-vendor-products.mjs', import.meta.url)),
    ['scripts/vendor/hide-vendor-products.mjs', 'scripts/vendor/local-only.mjs'])
})

test('the catalog cron line of the note is not on a quarter hour', () => {
  const note = fs.readFileSync(new URL('../../docs/vendor-catalog-deploy.md', import.meta.url), 'utf8')
  const line = note.split('\n').find(l => /^\d+ \d+ \* \* \* .*catalog-sync\.mjs/.test(l.trim()))
  assert.ok(line, 'the note gives the cron line')
  const [minute, hour] = line.trim().split(' ').map(Number)
  assert.equal(hour, 6)
  assert.ok(minute % 15 !== 0, 'the orders job starts on every quarter hour')
  assert.ok(!line.includes('DARAZ_TOKEN_FORCE_RENEW'))
})

// ── Phase B ─────────────────────────────────────────────────────────────────

test('the rank refresh cron line of the note runs once an hour and carries nothing of Daraz', () => {
  const note = fs.readFileSync(new URL('../../docs/vendor-catalog-deploy.md', import.meta.url), 'utf8')
  const found = note.split('\n').filter(l => /^\d+ \* \* \* \* .*rank-refresh\.mjs/.test(l.trim()))
  assert.equal(found.length, 1, 'the note gives the cron line once')
  const line = found[0].trim()
  const minute = Number(line.split(' ')[0])
  assert.ok(Number.isInteger(minute) && minute >= 0 && minute <= 59)
  assert.ok(!/DARAZ_TOKEN/.test(line), 'it needs no token, so no renewal flag belongs on it')
  assert.ok(!line.includes('--dry-run'))
})

test('the rank refresh loads no Daraz client and nothing that holds a token', () => {
  assert.deepEqual(loadedBy(new URL('../catalog/rank-refresh.mjs', import.meta.url)),
    ['scripts/catalog/rank-refresh-lib.mjs', 'scripts/catalog/rank-refresh.mjs', 'scripts/catalog/rank.mjs', 'scripts/daraz/utc.mjs'])
})

test('the note says how to look before the switch, what the apps need first, and what a seller is told', () => {
  const note = fs.readFileSync(new URL('../../docs/vendor-catalog-deploy.md', import.meta.url), 'utf8')
  const at = note.indexOf('# Phase B')
  assert.ok(at > 0, 'the note has a Phase B part')
  const part = note.slice(at)
  for (const words of ['/preview/shop/', '/preview/products', 'sort=best', 'takingOrders', 'two per buyer', 'rank-refresh.mjs --dry-run']) {
    assert.ok(part.includes(words), `"${words}" is not in the Phase B part`)
  }
  // No tier is shown to a customer, and the note must not promise a seller one.
  assert.ok(/names are not shown/.test(part))
})
