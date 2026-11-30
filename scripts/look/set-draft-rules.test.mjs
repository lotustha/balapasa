import '../theme/ts-hook.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { PRESET_NAMES, themeFor, originalToKeep, restorePlan, nextSetting } from './set-draft-rules.mjs'

const { PRESETS, normalizeTheme, parseThemeSetting } = await import('../../src/lib/theme/presets.ts')

const ORIGINAL = '{"published":{"preset":"aurora","palette":{"dominant":"#FFFFFF","secondary":"#0F172A","accent":"#16A34A"}},"draft":null}'

test('the six preset names are the theme system\'s own', () => {
  assert.deepEqual([...PRESET_NAMES].sort(), Object.keys(PRESETS).sort())
})

test('a theme is the preset with the shell, and reads back as that preset in that shell', () => {
  for (const preset of PRESET_NAMES) {
    const theme = normalizeTheme(themeFor({ preset, shell: 'marketplace' }))
    assert.equal(theme.preset, preset)
    assert.equal(theme.shell, 'marketplace')
    assert.deepEqual(theme.palette, PRESETS[preset].palette)
  }
})

test('an unknown preset or shell is refused, never quietly turned into Aurora', () => {
  assert.throws(() => themeFor({ preset: 'bolts', shell: 'marketplace' }), /preset/)
  assert.throws(() => themeFor({ preset: 'toString', shell: 'marketplace' }), /preset/)
  assert.throws(() => themeFor({ preset: 'bolt', shell: 'market' }), /shell/)
})

test('publishing keeps a copy of the original and never overwrites it', () => {
  assert.deepEqual(originalToKeep({ kept: null, row: { value: ORIGINAL } }), { existed: true, value: ORIGINAL })
  assert.deepEqual(originalToKeep({ kept: null, row: null }), { existed: false, value: null })
  // A copy already kept is the real original: a second publish writes nothing over it.
  assert.equal(originalToKeep({ kept: { existed: true, value: ORIGINAL }, row: { value: '{"published":{"preset":"bolt"}}' } }), null)
  assert.equal(originalToKeep({ kept: { existed: false, value: null }, row: { value: ORIGINAL } }), null)
})

test('the setting written by a publish is that theme, published, with no draft', () => {
  const theme = themeFor({ preset: 'bolt', shell: 'marketplace' })
  const written = parseThemeSetting(nextSetting({ current: ORIGINAL, form: 'publish', theme }))
  assert.equal(written.published.preset, 'bolt')
  assert.equal(written.published.shell, 'marketplace')
  assert.equal(written.draft, null)
})

test('a draft leaves the published theme as it was, and clearing removes only the draft', () => {
  const theme = themeFor({ preset: 'midnight', shell: 'marketplace' })
  const drafted = nextSetting({ current: ORIGINAL, form: 'draft', theme })
  assert.deepEqual(JSON.parse(drafted).published, JSON.parse(ORIGINAL).published)
  assert.equal(parseThemeSetting(drafted).draft.shell, 'marketplace')
  const cleared = nextSetting({ current: drafted, form: 'clear' })
  assert.deepEqual(JSON.parse(cleared), { published: JSON.parse(ORIGINAL).published, draft: null })
  // No row yet: the draft sits beside the default published theme.
  assert.equal(parseThemeSetting(nextSetting({ current: null, form: 'draft', theme })).published.shell, 'classic')
})

test('restore puts back exactly what was saved, and deletes the row when there was none', () => {
  const back = restorePlan({ saved: { existed: true, value: ORIGINAL }, current: '{"published":{"preset":"bolt","shell":"marketplace"},"draft":null}' })
  assert.equal(back.action, 'write')
  assert.equal(back.value, ORIGINAL)
  assert.equal(back.message, 'restored: aurora, shell classic')
  // The admin's own draft, if the original had one, comes back with it: byte for byte.
  const withDraft = '{"published":{"preset":"bloom"},"draft":{"preset":"bolt"}}'
  assert.equal(restorePlan({ saved: { existed: true, value: withDraft }, current: ORIGINAL }).value, withDraft)
  const none = restorePlan({ saved: { existed: false, value: null }, current: ORIGINAL })
  assert.equal(none.action, 'delete')
  assert.equal(none.message, 'restored: no saved theme (aurora), shell classic')
})

test('restore with nothing saved only clears the draft', () => {
  const drafted = nextSetting({ current: ORIGINAL, form: 'draft', theme: themeFor({ preset: 'bolt', shell: 'marketplace' }) })
  const plan = restorePlan({ saved: null, current: drafted })
  assert.equal(plan.action, 'write')
  assert.equal(parseThemeSetting(plan.value).draft, null)
  assert.deepEqual(JSON.parse(plan.value).published, JSON.parse(ORIGINAL).published)
  assert.equal(plan.message, 'nothing to restore')
  // No draft to clear, or no row at all: nothing is written.
  assert.equal(restorePlan({ saved: null, current: ORIGINAL }).action, 'none')
  assert.equal(restorePlan({ saved: null, current: null }).action, 'none')
})
