import './ts-hook.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'

const { PRESETS, normalizeTheme } = await import('../../src/lib/theme/presets.ts')
const { chooseTheme, publishDecision, withServerShell, themeKeysIn } = await import('../../src/lib/theme/active.ts')

const published = normalizeTheme({ ...PRESETS.aurora })
const draft = normalizeTheme({ ...PRESETS.midnight, shell: 'marketplace' })
const setting = { published, draft }
const market = normalizeTheme({ ...PRESETS.aurora, shell: 'marketplace' })

test('a shopper gets the published theme', () => {
  for (const role of [null, undefined, 'CUSTOMER']) {
    const out = chooseTheme({ setting, draftMode: false, role })
    assert.equal(out.theme, published)
    assert.equal(out.preview, false)
  }
})

test('the draft cookie without an admin is the published theme', () => {
  for (const role of ['CUSTOMER', 'STAFF', 'MANAGER', null, undefined, 'admin', '']) {
    const out = chooseTheme({ setting, draftMode: true, role })
    assert.equal(out.theme, published, `role ${role}`)
    assert.equal(out.preview, false, `role ${role}`)
  }
})

test('an admin in preview with no draft gets the published theme and no band', () => {
  const out = chooseTheme({ setting: { published, draft: null }, draftMode: true, role: 'ADMIN' })
  assert.equal(out.theme, published)
  assert.equal(out.preview, false)
})

test('an admin in preview gets the draft', () => {
  const out = chooseTheme({ setting, draftMode: true, role: 'ADMIN' })
  assert.equal(out.theme, draft)
  assert.equal(out.preview, true)
})

test('an admin who is not in preview gets the published theme', () => {
  const out = chooseTheme({ setting, draftMode: false, role: 'ADMIN' })
  assert.equal(out.theme, published)
  assert.equal(out.preview, false)
})

test('a publish that keeps the layout is what it was: published, draft cleared', () => {
  const edited = normalizeTheme({ ...PRESETS.aurora, palette: { ...PRESETS.aurora.palette, accent: '#1D4ED8' } })
  for (const extra of [{}, { confirmShell: 'marketplace' }, { keepShell: true }]) {
    const out = publishDecision({ current: setting, edited, ...extra })
    assert.deepEqual(out, { ok: true, next: { published: edited, draft: null } })
  }
  // The same for a store already on Marketplace.
  const onMarket = { published: market, draft: null }
  const edited2 = normalizeTheme({ ...market, font: 'editorial' })
  assert.deepEqual(publishDecision({ current: onMarket, edited: edited2 }), { ok: true, next: { published: edited2, draft: null } })
})

test('a publish that changes the shell without the confirmation is refused', () => {
  // Classic to Marketplace.
  for (const confirmShell of [undefined, true, 'classic', 'Marketplace', '', null, 1]) {
    const out = publishDecision({ current: setting, edited: market, confirmShell })
    assert.deepEqual(out, { ok: false, error: 'LAYOUT_CHANGE', from: 'classic', to: 'marketplace' }, `confirmShell ${confirmShell}`)
  }
  // keepShell must be exactly true.
  for (const keepShell of ['true', 1, {}, false]) {
    const out = publishDecision({ current: setting, edited: market, keepShell })
    assert.equal(out.ok, false, `keepShell ${keepShell}`)
  }
  // Marketplace to Classic.
  const onMarket = { published: market, draft: null }
  for (const confirmShell of [undefined, true, 'marketplace']) {
    const out = publishDecision({ current: onMarket, edited: published, confirmShell })
    assert.deepEqual(out, { ok: false, error: 'LAYOUT_CHANGE', from: 'marketplace', to: 'classic' })
  }
})

test('a confirmed layout change is published', () => {
  assert.deepEqual(
    publishDecision({ current: setting, edited: market, confirmShell: 'marketplace' }),
    { ok: true, next: { published: market, draft: null } },
  )
  const onMarket = { published: market, draft: null }
  assert.deepEqual(
    publishDecision({ current: onMarket, edited: published, confirmShell: 'classic' }),
    { ok: true, next: { published, draft: null } },
  )
})

test('colours-only publish keeps the published shell and home order, and keeps the draft', () => {
  const edited = normalizeTheme({ ...PRESETS.bolt, shell: 'marketplace', marketHome: ['sell', 'categories'] })
  const out = publishDecision({ current: setting, edited, keepShell: true })
  assert.equal(out.ok, true)
  assert.equal(out.next.published.shell, 'classic')
  assert.deepEqual(out.next.published.marketHome, published.marketHome)
  assert.deepEqual(out.next.published.marketHomeKnown, published.marketHomeKnown)
  // Everything else is the edited theme.
  assert.equal(out.next.published.preset, 'bolt')
  assert.deepEqual(out.next.published.palette, edited.palette)
  assert.deepEqual(out.next.published.layout, edited.layout)
  // The layout choice is kept, unpublished.
  assert.deepEqual(out.next.draft, edited)
  // And going back the other way.
  const onMarket = { published: market, draft: null }
  const back = publishDecision({ current: onMarket, edited: published, keepShell: true })
  assert.equal(back.ok, true)
  assert.equal(back.next.published.shell, 'marketplace')
  assert.deepEqual(back.next.draft, published)
})

test('a posted theme keeps the server\'s shell and Marketplace home order and takes everything else', () => {
  const server = normalizeTheme({ ...PRESETS.aurora, shell: 'classic' })
  const posted = normalizeTheme({ ...PRESETS.midnight, shell: 'marketplace', marketHome: ['sell'] })
  const out = withServerShell(posted, server)
  assert.equal(out.shell, 'classic')
  assert.deepEqual(out.marketHome, server.marketHome)
  assert.deepEqual(out.marketHomeKnown, server.marketHomeKnown)
  assert.deepEqual({ ...out, shell: posted.shell, marketHome: posted.marketHome, marketHomeKnown: posted.marketHomeKnown }, posted)
  // The other way round too: a Marketplace page stays Marketplace under a posted Classic theme.
  const back = withServerShell(server, market)
  assert.equal(back.shell, 'marketplace')
  assert.equal(back.preset, 'aurora')
})

test('the generic settings writer names the theme key so it can refuse it', () => {
  // The published theme changes only through the theme route, where publishDecision guards the layout.
  assert.deepEqual(themeKeysIn({ THEME_JSON: '{"published":{"shell":"marketplace"},"draft":null}' }), ['THEME_JSON'])
  assert.deepEqual(themeKeysIn({ STORE_NAME: 'x', THEME_JSON: '' }), ['THEME_JSON'])
  // The legacy accent is what the Settings page's Store tab sends on every save; it cannot change the layout.
  assert.deepEqual(themeKeysIn({ STORE_THEME: 'emerald', STORE_NAME: 'x' }), [])
  assert.deepEqual(themeKeysIn({}), [])
  assert.deepEqual(themeKeysIn(null), [])
})
