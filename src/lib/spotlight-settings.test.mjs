import test from 'node:test'
import assert from 'node:assert/strict'
import {
  parseSpotlight, safeSpotlightUrl, liveCustomSlides, SPOTLIGHT_DEFAULTS, SPOTLIGHT_MAX_CUSTOM, SITE_SETTING_KEYS,
} from './site-settings-shared.ts'

// The home banner's settings (HOME_SPOTLIGHT_JSON), read tolerantly as the popup's are.

const slide = (extra = {}) => ({ enabled: true, image: '/uploads/a.jpg', href: '/products', alt: 'Dashain sale', ...extra })

test('no setting, or one that is not JSON, is automatic slides on and no custom slides', () => {
  assert.deepEqual(parseSpotlight(null), { auto: true, slides: [] })
  assert.deepEqual(parseSpotlight('not json'), { auto: true, slides: [] })
  assert.deepEqual(SPOTLIGHT_DEFAULTS, { auto: true, slides: [] })
})

test('auto is off only when saved as false', () => {
  assert.equal(parseSpotlight('{"auto":false}').auto, false)
  assert.equal(parseSpotlight('{}').auto, true)
})

test('at most three custom slides are kept, in the admin order', () => {
  const five = [1, 2, 3, 4, 5].map(n => slide({ alt: `s${n}` }))
  const out = parseSpotlight(JSON.stringify({ auto: true, slides: five })).slides
  assert.equal(SPOTLIGHT_MAX_CUSTOM, 3)
  assert.deepEqual(out.map(s => s.alt), ['s1', 's2', 's3'])
})

test('a link or picture is kept only when it is a site path or an http(s) address', () => {
  assert.equal(safeSpotlightUrl('/products?featured=true'), '/products?featured=true')
  assert.equal(safeSpotlightUrl('https://x.com/a.jpg'), 'https://x.com/a.jpg')
  assert.equal(safeSpotlightUrl('  /sale  '), '/sale')
  assert.equal(safeSpotlightUrl('javascript:alert(1)'), '')
  assert.equal(safeSpotlightUrl('//evil.com'), '')
  assert.equal(safeSpotlightUrl('data:image/png;base64,AA'), '')
  assert.equal(safeSpotlightUrl(42), '')
})

test('a path that a browser would read as another site is refused', () => {
  assert.equal(safeSpotlightUrl('/\\evil.com'), '')
  assert.equal(safeSpotlightUrl('/\t/evil.com'), '')
  assert.equal(safeSpotlightUrl('/ok\nnext'), '')
  assert.equal(safeSpotlightUrl('/products/a b'), '')
  assert.equal(safeSpotlightUrl('/products?q=x'), '/products?q=x')
})

test('a slide with a javascript link is read with no link and is not shown', () => {
  const parsed = parseSpotlight(JSON.stringify({ slides: [slide({ href: 'javascript:alert(1)' })] }))
  assert.equal(parsed.slides[0].href, '')
  assert.deepEqual(liveCustomSlides(parsed), [])
})

test('only slides that are on and have a picture, a link and alt text are shown', () => {
  const s = {
    auto: true,
    slides: [slide({ alt: 'ok' }), slide({ enabled: false }), slide({ image: '' }), slide({ href: '' }), slide({ alt: '   ' })],
  }
  assert.deepEqual(liveCustomSlides(s).map(x => x.alt), ['ok'])
})

test('the setting key is one the site settings read', () => {
  assert.ok(SITE_SETTING_KEYS.includes('HOME_SPOTLIGHT_JSON'))
})
