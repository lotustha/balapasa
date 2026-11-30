/**
 * The Classic layout, pinned. The fixture holds what the theme code produced before the
 * Marketplace layout was started: the stylesheet of every preset, each preset's six layout
 * choices and home order, and the look of a store with no saved theme. Nothing in this work
 * may change any of it.
 *
 * The fixture was written once from the untouched code:
 *   UPDATE_PIN=1 node --test "scripts/theme/classic-pin.test.mjs"
 * and is read only from then on. Do not run that again to make a failing test pass: a
 * failure here means a shopper on the Classic layout would see something different.
 */
import './ts-hook.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

const { PRESETS, normalizeTheme, LAYOUT_OPTIONS } = await import('../../src/lib/theme/presets.ts')
const { buildThemeCss } = await import('../../src/lib/theme/css.ts')

const FIXTURE = fileURLToPath(new URL('./fixtures/classic-pin.json', import.meta.url))
const NAMES = ['aurora', 'bazaar', 'atelier', 'midnight', 'bloom', 'bolt']

function current() {
  const presets = {}
  for (const name of NAMES) {
    const theme = normalizeTheme(PRESETS[name])
    presets[name] = { css: buildThemeCss(PRESETS[name]), layout: theme.layout, home: theme.home }
  }
  return { presets, noSavedTheme: buildThemeCss(normalizeTheme(null)) }
}

if (process.env.UPDATE_PIN === '1') {
  fs.mkdirSync(fileURLToPath(new URL('./fixtures/', import.meta.url)), { recursive: true })
  fs.writeFileSync(FIXTURE, JSON.stringify(current(), null, 1) + '\n')
}

const pinned = fs.existsSync(FIXTURE) ? JSON.parse(fs.readFileSync(FIXTURE, 'utf8')) : null
const now = current()
const needFixture = () => assert.ok(pinned, 'scripts/theme/fixtures/classic-pin.json is missing')

test('the Classic stylesheet of every preset is what it was', () => {
  needFixture()
  assert.deepEqual(Object.keys(PRESETS).sort(), [...NAMES].sort(), 'the six presets')
  assert.deepEqual(Object.keys(pinned.presets), NAMES)
  for (const name of NAMES) {
    assert.ok(pinned.presets[name].css.length > 200, `${name}: the pinned stylesheet is empty`)
    assert.equal(now.presets[name].css, pinned.presets[name].css, name)
  }
})

test('the default look with no saved theme is what it was', () => {
  needFixture()
  assert.ok(pinned.noSavedTheme.length > 200)
  assert.equal(now.noSavedTheme, pinned.noSavedTheme)
  assert.equal(buildThemeCss(normalizeTheme({})), pinned.noSavedTheme)
  assert.equal(buildThemeCss(normalizeTheme(undefined)), pinned.noSavedTheme)
})

test('every preset keeps its six layout choices and its home order', () => {
  needFixture()
  for (const name of NAMES) {
    assert.deepEqual(Object.keys(pinned.presets[name].layout).sort(), Object.keys(LAYOUT_OPTIONS).sort(), `${name}: the layout keys`)
    assert.equal(Object.keys(pinned.presets[name].layout).length, 6, `${name}: six layout choices`)
    assert.deepEqual(now.presets[name].layout, pinned.presets[name].layout, `${name}: layout`)
    assert.deepEqual(now.presets[name].home, pinned.presets[name].home, `${name}: home`)
    assert.deepEqual(PRESETS[name].layout, pinned.presets[name].layout, `${name}: the preset's own layout`)
    assert.deepEqual(PRESETS[name].home, pinned.presets[name].home, `${name}: the preset's own home`)
  }
})
