import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { FEATURES } from './features.ts'
import {
  GROUP_ORDER, PAUSED_WORDS, groupFeatures, rowState, enabledKeys, joinLabels, changeMessage, historyLine, dayWords,
} from './features-view.ts'

/** The list as the admin route sends it: nothing stored, so everything is off. */
const fresh = () => FEATURES.map(f => ({
  key: f.key, group: f.group, label: f.label, description: f.forAdmin, dependsOn: f.dependsOn, built: f.built,
  enabled: false, pausedReason: null, note: null, setByName: null, setAt: null,
}))
/** The same list with some keys on, and every feature built. */
const built = (...on) => fresh().map(f => ({
  ...f, built: true, enabled: on.includes(f.key),
  setByName: on.includes(f.key) ? 'Asha' : null, setAt: on.includes(f.key) ? '2026-12-15T12:00:00.000Z' : null,
}))
const row = (list, key) => list.find(f => f.key === key)

test('the groups come in the order Catalog, Daraz, Selling tools, Website', () => {
  assert.deepEqual(GROUP_ORDER, ['Catalog', 'Daraz', 'Selling tools', 'Website'])
  const groups = groupFeatures(fresh())
  assert.deepEqual(groups.map(g => g.group), ['Catalog', 'Daraz', 'Selling tools', 'Website'])
  assert.deepEqual(groups.map(g => g.rows.map(r => r.key)), [
    ['products.edit', 'products.autopublish'],
    ['daraz.clone', 'daraz.publish'],
    ['pos', 'stock', 'books'],
    ['site.subdomain', 'site.domain'],
  ])
})

test('a group with no row is left out', () => {
  const groups = groupFeatures(fresh().filter(f => f.group !== 'Daraz'))
  assert.deepEqual(groups.map(g => g.group), ['Catalog', 'Selling tools', 'Website'])
})

test('with the real flags and nothing on, only the product editor can be pressed; every row not built is "Coming"', () => {
  const list = fresh()
  const editor = rowState(row(list, 'products.edit'), list)
  assert.deepEqual({ coming: editor.coming, disabled: editor.disabled, needs: editor.needs }, { coming: false, disabled: false, needs: null })
  const auto = rowState(row(list, 'products.autopublish'), list)
  assert.deepEqual({ coming: auto.coming, disabled: auto.disabled, needs: auto.needs }, { coming: false, disabled: true, needs: 'Needs Product editor' })
  const on = fresh().map(f => f.key === 'products.edit' ? { ...f, enabled: true } : f)
  assert.equal(rowState(row(on, 'products.autopublish'), on).disabled, false)
})

test('with nothing built, every row is "Coming" and no switch can be pressed', () => {
  const list = fresh().map(f => ({ ...f, built: false }))
  for (const f of list) {
    const s = rowState(f, list)
    assert.equal(s.coming, true, f.key)
    assert.equal(s.disabled, true, f.key)
    assert.equal(s.setLine, null, f.key)
    assert.equal(s.paused, null, f.key)
  }
})

test('a row whose dependency is off says what it needs and is disabled', () => {
  const list = built()
  assert.deepEqual(
    Object.fromEntries(list.map(f => [f.key, rowState(f, list).needs])),
    {
      'products.edit': null,
      'products.autopublish': 'Needs Product editor',
      'daraz.clone': null,
      'daraz.publish': 'Needs Product editor',
      pos: 'Needs Product editor',
      stock: 'Needs Product editor',
      books: null,
      'site.subdomain': null,
      'site.domain': 'Needs Own website address',
    },
  )
  assert.equal(rowState(row(list, 'pos'), list).disabled, true)
  assert.equal(rowState(row(list, 'products.edit'), list).disabled, false)
  assert.equal(rowState(row(list, 'books'), list).coming, false)
})

test('a dependency that is on unlocks its dependents', () => {
  const list = built('products.edit')
  const s = rowState(row(list, 'pos'), list)
  assert.equal(s.needs, null)
  assert.equal(s.disabled, false)
})

test('a row that is on can always be switched off, and says who turned it on', () => {
  const list = built('products.edit', 'pos').map(f => f.key === 'pos' ? { ...f, built: false } : f)
  const s = rowState(row(list, 'pos'), list)
  assert.equal(s.disabled, false)
  assert.equal(s.setLine, `Turned on by Asha, ${dayWords('2026-12-15T12:00:00.000Z')}`)
})

test('a row turned on by a profile that has no name still says when', () => {
  const list = built('books').map(f => ({ ...f, setByName: null }))
  assert.equal(rowState(row(list, 'books'), list).setLine, `Turned on by an admin, ${dayWords('2026-12-15T12:00:00.000Z')}`)
})

test('a row with a paused reason says "Paused: plan not paid"', () => {
  assert.equal(PAUSED_WORDS, 'Paused: plan not paid')
  const list = built('books').map(f => f.key === 'books' ? { ...f, pausedReason: 'unpaid' } : f)
  assert.equal(rowState(row(list, 'books'), list).paused, 'Paused: plan not paid')
  assert.equal(rowState(row(list, 'stock'), list).paused, null)
})

test('enabledKeys is the stored switches that are on', () => {
  assert.deepEqual([...enabledKeys(built('products.edit', 'pos'))], ['products.edit', 'pos'])
  assert.deepEqual([...enabledKeys(fresh())], [])
})

test('joinLabels reads as a sentence list', () => {
  assert.equal(joinLabels([]), '')
  assert.equal(joinLabels(['A']), 'A')
  assert.equal(joinLabels(['A', 'B']), 'A and B')
  assert.equal(joinLabels(['A', 'B', 'C']), 'A, B and C')
})

test('the message after a change names the feature and the shop', () => {
  const before = built()
  const after = built('books')
  assert.equal(changeMessage('Hari Store', 'books', true, before, after), 'Expenses and invoices is on for Hari Store.')
  assert.equal(changeMessage('Hari Store', 'books', false, after, before), 'Expenses and invoices is off for Hari Store.')
})

// The dependents are named in the order of the feature list.
test('switching off a feature says which dependents were turned off too', () => {
  const before = built('products.edit', 'pos', 'daraz.publish', 'books')
  const after = built('books')
  assert.equal(
    changeMessage('Hari Store', 'products.edit', false, before, after),
    'Product editor is off for Hari Store. Send products to Daraz and Counter sales (POS) were turned off too.',
  )
  const one = built('products.edit', 'stock')
  assert.equal(
    changeMessage('Hari Store', 'products.edit', false, one, built()),
    'Product editor is off for Hari Store. Stock control was turned off too.',
  )
})

test('a history line reads "{name} turned {label} on, {date}"', () => {
  const list = fresh()
  const at = '2026-12-15T12:00:00.000Z'
  assert.equal(historyLine({ key: 'pos', enabled: true, actorName: 'Asha', createdAt: at }, list), `Asha turned Counter sales (POS) on, ${dayWords(at)}`)
  assert.equal(historyLine({ key: 'pos', enabled: false, actorName: null, createdAt: at }, list), `An admin turned Counter sales (POS) off, ${dayWords(at)}`)
  assert.equal(historyLine({ key: 'old.key', enabled: false, actorName: 'Asha', createdAt: at }, list), `Asha turned old.key off, ${dayWords(at)}`)
})

test('dayWords carries the day, month and year', () => {
  assert.equal(dayWords('2026-12-15T12:00:00.000Z'), '15 Dec 2026')
})

// The card and its place on the vendor page, read as source like features-source.test.mjs.
const root = fileURLToPath(new URL('../../../', import.meta.url))
const code = path => readFileSync(root + path, 'utf8').replace(/\r\n/g, '\n')
  .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

test('the card is a client component that reads and writes the admin route only', () => {
  const card = code('src/components/admin/ShopFeatures.tsx')
  assert.match(card, /^'use client'/)
  assert.match(card, /\/api\/admin\/shops\/\$\{encodeURIComponent\(shopId\)\}\/features/)
  assert.match(card, /method: 'PATCH', body: \{ key: row\.key, enabled \}/)
  assert.equal(/api\/vendor/.test(card), false)
  assert.match(card, /No changes yet\./)
  assert.match(card, />Features</)
  assert.equal(/Only an admin can change these/.test(card), false)
  assert.equal(/\u2014/.test(card), false, 'no em dash in screen copy')
  assert.equal(/\buppercase\b/.test(card), false, 'headings read in sentence case')
  assert.match(card, /\{error && <div[^>]*><ErrorNote onRetry=\{reload\}>/, 'a failed reload is said even with switches on screen')
})

test('the vendor page renders the card in each shop block, after StoreControls', () => {
  const page = code('src/components/admin/VendorDetail.tsx')
  assert.match(page, /import ShopFeatures from '@\/components\/admin\/ShopFeatures'/)
  const store = page.indexOf('<StoreControls shop={s}')
  const card = page.indexOf('<ShopFeatures shopId={s.id} shopName={s.name} />')
  assert.notEqual(store, -1)
  assert.notEqual(card, -1)
  assert.ok(card > store, 'the card comes after StoreControls')
  assert.ok(card < page.indexOf('<AppearanceControls shop={s}'), 'directly after StoreControls')
})
