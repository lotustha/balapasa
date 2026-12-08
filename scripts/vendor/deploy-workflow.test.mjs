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

// ── The Marketplace look's columns ──────────────────────────────────────────
// Every public product select reads shops.accent. The schema push runs only when the schema file
// changed since the last run, so a deploy must check the columns itself before it builds.

const COLUMNS = 'node scripts/look/check-columns.mjs --production'

test('the column check runs inside deploy_app, after prisma generate, before the build, and not inside an if', () => {
  assert.equal(lines.filter(l => l === COLUMNS).length, 1)
  const open = at('deploy_app() {')
  const close = lines.findIndex((l, i) => i > open && l === '}')
  const check = at(COLUMNS)
  assert.ok(open < check && check < close, 'inside deploy_app')
  assert.ok(at('npx prisma db push') < check)
  assert.ok(at('npx prisma generate') < check)
  assert.ok(check < at('built=0'), 'before the build loop')
  assert.ok(check < at('for attempt in'))
  assert.ok(check < at('mv .next .next-old'), 'before the swap')
  assert.ok(check < at('pm2 restart'))
  const before = lines.slice(0, check)
  assert.equal(before.filter(l => /^if\b/.test(l)).length, before.filter(l => l === 'fi').length, 'no open if')
  assert.ok(!/check-columns\.mjs[^\n]*(\|\||; *true)/.test(text), 'its failure is not swallowed')
})

// ── Vendor selling: the schema check and the setup ──────────────────────────
// A push that failed once is not retried by the schema diff (the checkout is already reset), so the
// workflow checks the schema itself, pushes when it is behind, and stops when it still is. The setup
// (constraints, trigger, accounts) must never stop a deploy.

const SCHEMA_CHECK = 'node scripts/vendor/selling-setup.mjs --production --check-schema'
const SETUP = 'node scripts/vendor/selling-setup.mjs --production ||'

test('the schema check runs straight after prisma generate, pushes when behind, and checks again unguarded', () => {
  const open = at('deploy_app() {')
  const close = lines.findIndex((l, i) => i > open && l === '}')
  const guard = at(`if ! ${SCHEMA_CHECK}; then`)
  assert.ok(guard > 0, 'the check is the condition of an if')
  const between = lines.slice(at('npx prisma generate') + 1, guard)
  assert.ok(guard > at('npx prisma generate') && between.every(l => l.startsWith('#')), 'straight after prisma generate')
  assert.ok(open < guard && guard < close)
  assert.ok(guard < at(COLUMNS) && guard < at(BACKFILL) && guard < at('built=0'))
  assert.equal(lines[guard + 2], 'npx prisma db push --accept-data-loss')
  assert.equal(lines[guard + 3], SCHEMA_CHECK, 'the second check is a plain line: under set -e its failure stops the deploy')
  assert.equal(lines[guard + 4], 'fi')
  assert.equal(lines.filter(l => l.includes('selling-setup.mjs --production --check-schema')).length, 2)
  assert.ok(!/--check-schema[^\n]*(\|\||; *true)/.test(text), 'a check failure is not swallowed')
})

test('the setup runs after the backfill, before the build, and its failure is only a warning', () => {
  const setup = at(SETUP)
  assert.ok(setup > at(BACKFILL), 'after assign-products')
  assert.ok(setup < at('built=0') && setup < at('pm2 restart'))
  assert.match(lines[setup], /\|\| echo "::warning::/)
  assert.equal(lines.filter(l => l.startsWith(SETUP)).length, 1)
  const before = lines.slice(0, setup)
  assert.equal(before.filter(l => /^if\b/.test(l)).length, before.filter(l => l === 'fi').length, 'not inside an if')
})

test('deploy_app is still called for both sites', () => {
  assert.deepEqual(lines.filter(l => l.startsWith('deploy_app /')).map(l => l.split(/\s+/).slice(1)),
    [['/www/wwwroot/balapasa', 'balapasa'], ['/www/wwwroot/dinesh.mugenstream.fun', 'dinesh.mugenstream.fun']])
})

// ── ffmpeg, for product videos ──────────────────────────────────────────────
// Installed when it is missing, without a question, and never a reason for a deploy to stop:
// without it the shop stores videos as uploaded and the admin says so.

test('ffmpeg is installed when missing, once, after the sites, and a refusal only warns', () => {
  const open = at('ensure_ffmpeg() {')
  const close = lines.findIndex((l, i) => i > open && l === '}')
  assert.ok(open > 0 && close > open)
  const call = lines.findIndex(l => l.startsWith('ensure_ffmpeg ||'))
  assert.equal(lines.filter(l => l.startsWith('ensure_ffmpeg ')).length, 1, 'called once')
  assert.match(lines[call], /^ensure_ffmpeg \|\| echo "::warning::ffmpeg is not installed/, 'a failed install is a warning, not a stop')
  // After both sites: an install that is slow or refused takes nothing from the deploy's time.
  const lastSite = lines.findLastIndex(l => l.startsWith('deploy_app /'))
  assert.ok(close < lines.findIndex(l => l.startsWith('deploy_app /')), 'defined before the sites')
  assert.ok(lastSite > 0 && call > lastSite, 'called after the last site')
  // Outside deploy_app: one install serves both sites.
  const deployOpen = at('deploy_app() {')
  const deployClose = lines.findIndex((l, i) => i > deployOpen && l === '}')
  assert.ok(deployClose < open)

  const body = lines.slice(open + 1, close)
  // Idempotent: the first thing it does is look, and it leaves when both programs are there.
  assert.equal(body[0], 'if command -v ffmpeg >/dev/null 2>&1 && command -v ffprobe >/dev/null 2>&1; then')
  assert.equal(body[2], 'return 0')
  assert.equal(body.at(-1), 'command -v ffmpeg >/dev/null 2>&1 && command -v ffprobe >/dev/null 2>&1', 'it answers by what is there afterwards')
  assert.equal(body.filter(l => /^if\b/.test(l)).length, body.filter(l => l === 'fi').length)
  // Non-interactive: every install says yes by itself, reads no terminal, and sudo never asks for a password.
  const installs = body.filter(l => /\b(apt-get|dnf|yum) \S+.* (install|update) /.test(l))
  assert.equal(installs.length, 7)
  // One limit for the whole step. What only uses the network runs under `timeout` with the
  // seconds that are left; the install from the downloaded files is never killed (a package
  // manager stopped part-way through configuring leaves its database locked or broken) and
  // is not started once the time is used up.
  assert.ok(body.includes('FFMPEG_LIMIT=240') && body.includes('FFMPEG_DEADLINE=$((SECONDS + FFMPEG_LIMIT))'))
  const LIMITED = 'timeout -k 10 "$((FFMPEG_DEADLINE - SECONDS))" $AS_ROOT '
  const networkOnly = l => / update /.test(l) || /--download-only|--downloadonly/.test(l)
  for (const l of installs) {
    assert.match(l, /<\/dev\/null( \|\| (return 1|echo "[^"]*"))?$/, l)
    if (/ install /.test(l)) assert.match(l, / install -y /, l)
    assert.match(l, /\b(apt-get \$APT_LIMITS|dnf \$RPM_LIMITS|yum \$RPM_LIMITS) /, l)
    if (networkOnly(l)) assert.ok(l.startsWith(LIMITED), `limited: ${l}`)
    else {
      assert.ok(l.startsWith('$AS_ROOT '), `never killed: ${l}`)
      assert.match(l, /--no-download|--cacheonly/, `made from what was downloaded, with no network: ${l}`)
      assert.ok(l.endsWith('|| return 1'), l)
      // Straight before it: the time is checked, so the remaining seconds above are never zero or less.
      assert.equal(body[body.indexOf(l) - 1], '[ "$SECONDS" -lt "$FFMPEG_DEADLINE" ] || return 1')
    }
  }
  assert.equal(installs.filter(l => !networkOnly(l)).length, 3, 'one real install per package manager')
  // `timeout 0` would mean no limit: every limited line but the first follows a check of the time.
  for (const l of installs.filter(networkOnly).filter(l => !/ update /.test(l) && l.includes('apt-get'))) {
    assert.equal(body[body.indexOf(l) - 1], '[ "$SECONDS" -lt "$FFMPEG_DEADLINE" ] || return 1')
  }
  assert.ok(!body.some(l => /\b(kill|pkill)\b \S/.test(l)), 'nothing else in it kills a process')
  assert.equal(body.filter(l => /\btimeout -k/.test(l)).length, 4)
  const apt = body.find(l => l.startsWith('APT_LIMITS='))
  assert.match(apt, /DPkg::Lock::Timeout=\d+/, "apt waits for another install's lock itself, for a stated time")
  assert.match(apt, /Acquire::http::Timeout=\d+/)
  assert.match(apt, /Acquire::Retries=\d/)
  const waits = [...apt.matchAll(/Timeout=(\d+)/g)].map(m => Number(m[1]))
  assert.ok(waits.every(s => s <= 120), 'short waits: a dead mirror costs seconds, not the deploy')
  assert.match(body.find(l => l.startsWith('RPM_LIMITS=')), /--setopt=timeout=\d+ --setopt=retries=\d/)
  assert.ok(body.includes('AS_ROOT="sudo -n"'))
  assert.ok(installs.filter(l => l.includes('apt-get')).every(l => l.includes('DEBIAN_FRONTEND=noninteractive')))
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
// Not part of this work (the vendor catalog), so a revert of it leaves them as they are. Four are older than
// it. Two are newer and belong to later work, each with its own rollback note: margin.mjs (the margin over
// Daraz, docs/product-daraz-margin-deploy.md), which controls.mjs and catalog-rules.mjs import, and shop-rule.mjs
// (a seller shop's price rule, docs/seller-default-margin-deploy.md), which catalog-rules.mjs imports.
const OLD_FILES = [
  'scripts/daraz/controls.mjs', 'scripts/daraz/families.mjs', 'scripts/daraz/map.mjs', 'scripts/daraz/margin.mjs', 'scripts/daraz/plan-sync.mjs',
  'scripts/daraz/shop-rule.mjs', 'scripts/daraz/utc.mjs',
]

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
