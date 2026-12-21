import test from 'node:test'
import assert from 'node:assert/strict'
import { contrast } from '../theme/color.ts'
import {
  SHOP_TEMPLATES, SHOP_ACCENTS, defaultAccent, shopAccentHex, shopTemplate, ownUpload, cleanAppearance, storeBlocks,
  DEFAULT_TEMPLATE, coverUsedBy, lookIsCustom, lookSummary,
} from './shop-look.ts'

const ID = 's0dnyzqh34iz3l82pdn90ate'
const OTHER = 'w34fh9f2xhyqu2cpws9l6i02'
const LOGO = `/uploads/images/shop-${ID}-logo-mik3x9a1b2c3.webp`
const BANNER = `/uploads/images/shop-${ID}-banner-mik3x9a1zz.webp`

// ── Templates and colours ────────────────────────────────────────────────────

test('there are four templates and a shop that chose nothing has the first', () => {
  assert.deepEqual(SHOP_TEMPLATES.map(t => t.value), ['modern', 'classic', 'market', 'editorial'])
  assert.deepEqual(SHOP_TEMPLATES.map(t => t.label), ['Modern', 'Classic', 'Market', 'Editorial'])
  assert.deepEqual(SHOP_TEMPLATES.map(t => t.hint), [
    'A photo cover with your shop card on top, then rows of popular products, deals, categories and new products.',
    'A cover band, your shop details, then popular products, a deals band, category tiles and new products.',
    'A compact coloured header and quick filters, a bold deals band, then rows of products. For busy shops.',
    'A split cover with your headline, a side menu of your categories, then sections of products.',
  ])
  assert.deepEqual(SHOP_TEMPLATES.filter(t => t.usesCover).map(t => t.value), ['modern', 'classic', 'editorial'])
  for (const t of SHOP_TEMPLATES) assert.doesNotMatch(t.hint, /—/, t.value)
  assert.equal(shopTemplate(null), 'modern')
  assert.equal(shopTemplate(undefined), 'modern')
  for (const t of ['modern', 'classic', 'market', 'editorial']) assert.equal(shopTemplate(t), t)
})

test('an unknown template, or one of the four old names, reads as Modern', () => {
  for (const raw of ['', 'x', 'Modern', 'grid', 'toString', '__proto__', 'market ', 'front', 'catalogue', 'collections', 'deals']) {
    assert.equal(shopTemplate(raw), 'modern', raw)
  }
})

test('each of the nine accents is at least 5 to 1 against white', () => {
  assert.deepEqual(SHOP_ACCENTS.map(a => a.name), ['forest', 'teal', 'ocean', 'indigo', 'plum', 'berry', 'brick', 'clay', 'slate'])
  for (const a of SHOP_ACCENTS) {
    assert.match(a.hex, /^#[0-9A-F]{6}$/, a.name)
    assert.ok(contrast(a.hex, '#FFFFFF') >= 5, `${a.name} ${contrast(a.hex, '#FFFFFF')}`)
    assert.equal(a.label, a.name[0].toUpperCase() + a.name.slice(1))
  }
})

test('a shop that chose no colour gets the same one every time, from its slug', () => {
  const names = SHOP_ACCENTS.map(a => a.name)
  for (const slug of ['seed-gadget-house', 'trendwave', 'balapasa', '']) {
    const first = defaultAccent(slug)
    assert.ok(names.includes(first), slug)
    assert.equal(defaultAccent(slug), first)
    const hex = SHOP_ACCENTS.find(a => a.name === first).hex
    assert.equal(shopAccentHex(null, slug), hex)
    assert.equal(shopAccentHex(undefined, slug), hex)
    assert.equal(shopAccentHex('not-a-colour', slug), hex)
  }
  assert.equal(shopAccentHex('plum', 'anything'), '#7E22CE')
})

test('the nine are all reachable from slugs', () => {
  const seen = new Set()
  for (let i = 0; i < 300; i++) seen.add(defaultAccent(`seed-shop-${i}`))
  assert.equal(seen.size, 9)
})

test('a colour that is not in the list is refused', () => {
  for (const accent of ['#15803D', 'red', 'forest;', 'Forest', '', null, 3, 'toString']) {
    const r = cleanAppearance(ID, { accent })
    assert.equal(r.ok, false, String(accent))
    assert.equal(typeof r.error, 'string')
  }
  assert.deepEqual(cleanAppearance(ID, { accent: 'teal' }), { ok: true, data: { accent: 'teal' } })
})

test('a template that is not in the list is refused', () => {
  for (const pageTemplate of ['grid', '', null, 1, 'Modern', 'front', 'catalogue', 'collections', 'deals']) {
    assert.deepEqual(cleanAppearance(ID, { pageTemplate }), { ok: false, error: 'Choose one of the four store page templates.' }, String(pageTemplate))
  }
  for (const pageTemplate of ['modern', 'classic', 'market', 'editorial']) {
    assert.deepEqual(cleanAppearance(ID, { pageTemplate }), { ok: true, data: { pageTemplate } })
  }
})

// ── Own uploads ──────────────────────────────────────────────────────────────

test('only this shop\'s own upload is accepted', () => {
  assert.equal(ownUpload(ID, 'logo', LOGO), LOGO)
  assert.equal(ownUpload(ID, 'banner', BANNER), BANNER)
  const refused = [
    `/uploads/images/shop-${OTHER}-logo-abc123.webp`,           // another shop's id
    BANNER,                                                      // the other kind, as a logo
    `https://img.example/shop-${ID}-logo-abc.webp`,              // an outside address
    `//img.example/uploads/images/shop-${ID}-logo-abc.webp`,     // protocol-relative
    `/uploads/images/shop-${ID}-logo-a/../b.webp`,               // climbing out
    `/uploads/images/shop-${ID}-logo-ABC.webp`,                  // upper case
    `${LOGO}?v=1`,                                               // a suffix
    `/uploads/images/shop-${ID}-logo-abc.png`,                   // not WebP
    `/uploads/images/shop-${ID}-logo-.webp`,                     // nothing after the stem
    `/uploads/videos/shop-${ID}-logo-abc.webp`,                  // another folder
    ` ${LOGO}`,
    12345,
    { url: LOGO },
    null,
    undefined,
  ]
  for (const url of refused) assert.equal(ownUpload(ID, 'logo', url), null, String(url))
  // A shop id that is not a plain lower-case id never matches anything.
  assert.equal(ownUpload('.*', 'logo', `/uploads/images/shop-x-logo-abc.webp`), null)
})

test('null removes an image', () => {
  assert.deepEqual(cleanAppearance(ID, { logo: null }), { ok: true, data: { logo: null } })
  assert.deepEqual(cleanAppearance(ID, { banner: null }), { ok: true, data: { banner: null } })
  assert.deepEqual(cleanAppearance(ID, { logo: LOGO, banner: BANNER }), { ok: true, data: { logo: LOGO, banner: BANNER } })
})

test('a save with one bad field changes nothing', () => {
  const r = cleanAppearance(ID, { logo: LOGO, pageTemplate: 'market', accent: 'teal', banner: 'https://x.example/b.webp' })
  assert.equal(r.ok, false)
  assert.equal('data' in r, false)
  assert.equal(cleanAppearance(ID, { logo: '' }).ok, false)
})

test('unknown keys are ignored', () => {
  assert.deepEqual(cleanAppearance(ID, { accent: 'slate', name: 'x', listed: true, tier: 'GOLD' }), { ok: true, data: { accent: 'slate' } })
  assert.deepEqual(cleanAppearance(ID, {}), { ok: true, data: {} })
  for (const input of [null, 'x', [], 4]) assert.equal(cleanAppearance(ID, input).ok, false)
})

// ── Store page blocks ────────────────────────────────────────────────────────

const TEMPLATES = ['modern', 'classic', 'market', 'editorial']
const HEADS = { modern: 'head-overlap', classic: 'head-band', market: 'head-compact', editorial: 'head-split' }
const HEAD_BLOCKS = ['cover', 'tint', ...Object.values(HEADS), 'notice']
const base = { hasBanner: true, closed: false, filtered: false, products: 40, onSale: 3, categories: 8 }
const cases = []
for (const template of [...TEMPLATES, 'deals', null]) for (const closed of [false, true]) for (const filtered of [false, true])
  for (const hasBanner of [false, true]) for (const products of [0, 1, 4, 5, 9, 10, 40]) for (const onSale of [0, 2, 3])
    for (const categories of [0, 1, 2]) cases.push({ template, closed, filtered, hasBanner, products, onSale, categories })

test('every template in every case has exactly one header', () => {
  for (const v of cases) {
    const blocks = storeBlocks(v)
    assert.equal(blocks.filter(b => b.startsWith('head-')).length, 1, JSON.stringify(v))
    assert.equal(blocks.find(b => b.startsWith('head-')), HEADS[shopTemplate(v.template)], JSON.stringify(v))
    assert.equal(new Set(blocks).size, blocks.length, `no block twice: ${JSON.stringify(v)}`)
  }
})

test('the header, the cover and the notice come first, before every body block', () => {
  for (const v of cases) {
    const blocks = storeBlocks(v)
    const firstBody = blocks.findIndex(b => !HEAD_BLOCKS.includes(b))
    assert.ok(blocks.slice(firstBody).every(b => !HEAD_BLOCKS.includes(b)), JSON.stringify(v))
  }
})

test('a closed shop\'s notice comes straight after the header', () => {
  for (const v of cases) {
    const blocks = storeBlocks(v)
    const head = blocks.findIndex(b => b.startsWith('head-'))
    if (v.closed) assert.equal(blocks[head + 1], 'notice', JSON.stringify(v))
    else assert.equal(blocks.includes('notice'), false, JSON.stringify(v))
  }
})

test('an old template name and rubbish are Modern\'s blocks', () => {
  for (const template of ['front', 'catalogue', 'collections', 'deals', 'x', null]) {
    assert.deepEqual(storeBlocks({ ...base, template }), storeBlocks({ ...base, template: 'modern' }), String(template))
  }
})

test('each template unfiltered follows its design', () => {
  assert.deepEqual(storeBlocks({ ...base, template: 'modern' }),
    ['cover', 'head-overlap', 'tools', 'best', 'deals', 'categories', 'new', 'chips', 'grid', 'pager'])
  assert.deepEqual(storeBlocks({ ...base, template: 'classic' }),
    ['cover', 'head-band', 'tools', 'best', 'deals', 'categories', 'new', 'chips', 'grid', 'pager'])
  assert.deepEqual(storeBlocks({ ...base, template: 'market' }),
    ['head-compact', 'tools', 'filters', 'best', 'deals', 'categories', 'new', 'chips', 'grid', 'pager'])
  assert.deepEqual(storeBlocks({ ...base, template: 'editorial' }),
    ['cover', 'head-split', 'rail', 'tools', 'best', 'deals', 'categories', 'new', 'chips', 'grid', 'pager'])
})

test('a filtered store page drops the cover and the sections and keeps search, filters and pages', () => {
  const plain = {
    modern: ['tools', 'chips', 'grid', 'pager'], classic: ['tools', 'chips', 'grid', 'pager'],
    market: ['tools', 'filters', 'chips', 'grid', 'pager'], editorial: ['rail', 'tools', 'chips', 'grid', 'pager'],
  }
  for (const template of TEMPLATES) {
    assert.deepEqual(storeBlocks({ ...base, template, filtered: true }), [HEADS[template], ...plain[template]])
    assert.deepEqual(storeBlocks({ ...base, template, filtered: true, closed: true }), [HEADS[template], 'notice', ...plain[template]])
  }
})

test('every shop with products keeps search, a category filter, the grid and the pages', () => {
  for (const v of cases.filter(c => c.products > 0)) {
    const blocks = storeBlocks(v)
    for (const b of ['tools', 'grid', 'pager']) assert.ok(blocks.includes(b), `${b} ${JSON.stringify(v)}`)
    assert.ok(blocks.includes('chips'), JSON.stringify(v))
    assert.ok(blocks.indexOf('grid') < blocks.indexOf('pager'), JSON.stringify(v))
  }
})

test('a shop with fewer than five products has no sections, only the grid', () => {
  for (const v of cases.filter(c => c.products > 0 && c.products < 5)) {
    for (const b of ['best', 'deals', 'categories', 'new']) assert.equal(storeBlocks(v).includes(b), false, `${b} ${JSON.stringify(v)}`)
  }
  assert.deepEqual(storeBlocks({ ...base, template: 'modern', products: 4 }), ['cover', 'head-overlap', 'tools', 'chips', 'grid', 'pager'])
  assert.deepEqual(storeBlocks({ ...base, template: 'modern', products: 5 }),
    ['cover', 'head-overlap', 'tools', 'best', 'deals', 'categories', 'chips', 'grid', 'pager'])
})

test('New in store needs ten products, so it is not the popular row again', () => {
  for (const v of cases.filter(c => c.products < 10)) assert.equal(storeBlocks(v).includes('new'), false, JSON.stringify(v))
  assert.ok(storeBlocks({ ...base, template: 'classic', products: 10 }).includes('new'))
})

test('the deals band needs three products on sale', () => {
  for (const v of cases.filter(c => c.onSale < 3)) assert.equal(storeBlocks(v).includes('deals'), false, JSON.stringify(v))
  for (const template of TEMPLATES) {
    assert.ok(storeBlocks({ ...base, template, onSale: 3 }).includes('deals'), template)
    assert.equal(storeBlocks({ ...base, template, onSale: 2 }).includes('deals'), false, template)
  }
})

test('the categories section needs two categories', () => {
  for (const v of cases.filter(c => c.categories < 2)) assert.equal(storeBlocks(v).includes('categories'), false, JSON.stringify(v))
  assert.ok(storeBlocks({ ...base, template: 'market', categories: 2 }).includes('categories'))
})

test('a shop with no cover photo has the tint band; Market has neither', () => {
  for (const template of ['modern', 'classic', 'editorial']) {
    assert.equal(storeBlocks({ ...base, template, hasBanner: false })[0], 'tint', template)
    assert.equal(storeBlocks({ ...base, template })[0], 'cover', template)
  }
  for (const v of cases.filter(c => c.template === 'market' || c.filtered)) {
    const blocks = storeBlocks(v)
    assert.equal(blocks.includes('cover') || blocks.includes('tint'), false, JSON.stringify(v))
  }
  for (const v of cases.filter(c => !c.hasBanner)) assert.equal(storeBlocks(v).includes('cover'), false)
})

test('an empty shop has the header and the empty text and no tools', () => {
  for (const v of cases.filter(c => c.products === 0)) {
    const blocks = storeBlocks(v)
    assert.equal(blocks.at(-1), 'empty', JSON.stringify(v))
    for (const b of ['tools', 'filters', 'chips', 'rail', 'grid', 'pager', 'best', 'deals', 'categories', 'new']) {
      assert.equal(blocks.includes(b), false, `${b} ${JSON.stringify(v)}`)
    }
  }
  assert.deepEqual(storeBlocks({ ...base, template: 'market', products: 0, closed: true }), ['head-compact', 'notice', 'empty'])
  for (const v of cases.filter(c => c.products > 0)) assert.equal(storeBlocks(v).includes('empty'), false)
})

// ── The mark ─────────────────────────────────────────────────────────────────

test('the mark has five sizes', async () => {
  const { MARK_SIZES } = await import('./shop-look.ts')
  assert.deepEqual([...MARK_SIZES], [18, 32, 44, 56, 80])
})

test('at 18px a logo of this site is drawn, an outside or unusable one is the two letters', async () => {
  const { markFace } = await import('./shop-look.ts')
  assert.equal(markFace(LOGO, 18), 'local')
  assert.equal(markFace('/logo.png', 18), 'local')
  for (const logo of ['https://cdn.example.invalid/logo.png', '//host.example.invalid/x.png', null, '', 'javascript:x']) {
    assert.equal(markFace(logo, 18), 'letters', String(logo))
  }
})

test('from 32px a file of this site is drawn as a local picture, https as an outside one', async () => {
  const { markFace } = await import('./shop-look.ts')
  for (const size of [32, 44, 56, 80]) {
    assert.equal(markFace(LOGO, size), 'local')
    assert.equal(markFace('/logo.png', size), 'local')
    assert.equal(markFace('https://cdn.example.invalid/logo.png', size), 'remote')
    assert.equal(markFace('HTTPS://cdn.example.invalid/logo.png', size), 'remote')
  }
})

test('a missing or unusable logo is the two letters at every size', async () => {
  const { markFace } = await import('./shop-look.ts')
  for (const logo of [null, undefined, '', '//host.example.invalid/x.webp', 'http://host.example.invalid/x.png', 'javascript:alert(1)', 'data:image/png;base64,AAAA', 'logo.png']) {
    for (const size of [32, 44, 56, 80]) assert.equal(markFace(logo, size), 'letters', `${logo} ${size}`)
  }
})

// ── The seller's preview (Task 16) ──────────────────────────────────────────

const SAVED = { pageTemplate: 'modern', accent: null, logo: LOGO, banner: null }

test('the preview address carries the form\'s four values, empty for none', async () => {
  const { previewHref } = await import('./shop-look.ts')
  const href = previewHref(ID, { pageTemplate: 'market', accent: 'plum', logo: null, banner: BANNER })
  const url = new URL(href, 'http://x.invalid')
  assert.equal(url.pathname, `/vendor/shops/${ID}/appearance/preview`)
  assert.equal(url.searchParams.get('template'), 'market')
  assert.equal(url.searchParams.get('accent'), 'plum')
  assert.equal(url.searchParams.get('logo'), '')
  assert.equal(url.searchParams.get('banner'), BANNER)
})

test('the preview reads back what the form sent', async () => {
  const { previewHref, previewLook } = await import('./shop-look.ts')
  const form = { pageTemplate: 'editorial', accent: 'teal', logo: null, banner: BANNER }
  const query = Object.fromEntries(new URL(previewHref(ID, form), 'http://x.invalid').searchParams)
  assert.deepEqual(previewLook(ID, query, SAVED), { template: 'editorial', accent: 'teal', logo: null, banner: BANNER, themePreset: null })
})

test('a value missing from the preview address is the saved one', async () => {
  const { previewLook } = await import('./shop-look.ts')
  assert.deepEqual(previewLook(ID, {}, SAVED), { template: 'modern', accent: null, logo: LOGO, banner: null, themePreset: null })
})

test('a bad value in the preview address falls back to the saved one, the others still apply', async () => {
  const { previewLook } = await import('./shop-look.ts')
  const look = previewLook(ID, {
    template: 'hero', accent: '#ff0000', logo: 'https://host.example.invalid/x.png', banner: `/uploads/images/shop-${OTHER}-banner-abc.webp`,
  }, { ...SAVED, accent: 'clay' })
  assert.deepEqual(look, { template: 'modern', accent: 'clay', logo: LOGO, banner: null, themePreset: null })
  assert.equal(previewLook(ID, { template: 'classic', accent: 'red' }, SAVED).template, 'classic')
  assert.equal(previewLook(ID, { template: 'deals' }, { ...SAVED, pageTemplate: 'market' }).template, 'market')
})

test('a saved outside logo survives the preview round trip unchanged', async () => {
  const { previewHref, previewLook } = await import('./shop-look.ts')
  const saved = { ...SAVED, logo: 'https://host.example.invalid/old.png' }
  const query = Object.fromEntries(new URL(previewHref(ID, saved), 'http://x.invalid').searchParams)
  assert.equal(previewLook(ID, query, saved).logo, 'https://host.example.invalid/old.png')
})

test('the form is changed only when one of the four differs from what is saved', async () => {
  const { lookChanged } = await import('./shop-look.ts')
  assert.equal(lookChanged(SAVED, { ...SAVED }), false)
  assert.equal(lookChanged(SAVED, { ...SAVED, accent: 'forest' }), true)
  assert.equal(lookChanged(SAVED, { ...SAVED, logo: null }), true)
  assert.equal(lookChanged(SAVED, { ...SAVED, pageTemplate: 'market' }), true)
})

test('only what changed is sent on save', async () => {
  const { lookPatch } = await import('./shop-look.ts')
  assert.deepEqual(lookPatch(SAVED, { ...SAVED }), {})
  assert.deepEqual(lookPatch(SAVED, { ...SAVED, logo: null, accent: 'berry' }), { logo: null, accent: 'berry' })
})

// ── A shop's own theme (one of the site's six presets) ───────────────────────

test('the shop themes are exactly the site presets', async () => {
  const { SHOP_THEMES } = await import('./shop-look.ts')
  const { readFileSync } = await import('node:fs')
  const src = readFileSync(new URL('../theme/presets.ts', import.meta.url), 'utf8')
  const presets = [...src.matchAll(/^\s+preset: '([a-z]+)', name: '([^']+)'/gm)].map(m => m[1])
  assert.deepEqual(SHOP_THEMES.map(t => t.value), presets)
  assert.equal(SHOP_THEMES.length, 6)
})

test('a shop may choose one of the six themes, or null to follow the site', () => {
  const ok = cleanAppearance(ID, { themePreset: 'midnight' })
  assert.deepEqual(ok, { ok: true, data: { themePreset: 'midnight' } })
  assert.deepEqual(cleanAppearance(ID, { themePreset: null }), { ok: true, data: { themePreset: null } })
  for (const bad of ['neon', '', 'Midnight', 3, {}, '__proto__', 'toString']) {
    const r = cleanAppearance(ID, { themePreset: bad, accent: 'teal' })
    assert.equal(r.ok, false, String(bad))
    assert.match(r.error, /six themes/)
  }
})

test('the preview carries the theme and reads it back; a bad one falls back to the saved', async () => {
  const { previewHref, previewLook } = await import('./shop-look.ts')
  const form = { ...SAVED, themePreset: 'bolt' }
  const url = new URL(previewHref(ID, form), 'http://x.invalid')
  assert.equal(url.searchParams.get('theme'), 'bolt')
  assert.equal(previewLook(ID, Object.fromEntries(url.searchParams), SAVED).themePreset, 'bolt')
  assert.equal(previewLook(ID, { theme: '' }, { ...SAVED, themePreset: 'bloom' }).themePreset, null)
  assert.equal(previewLook(ID, { theme: 'neon' }, { ...SAVED, themePreset: 'bloom' }).themePreset, 'bloom')
})

test('a theme change is sent on save, null included', async () => {
  const { lookPatch, lookChanged } = await import('./shop-look.ts')
  const saved = { ...SAVED, themePreset: 'atelier' }
  assert.deepEqual(lookPatch(saved, { ...saved, themePreset: 'bazaar' }), { themePreset: 'bazaar' })
  assert.deepEqual(lookPatch(saved, { ...saved, themePreset: null }), { themePreset: null })
  assert.equal(lookChanged(saved, { ...saved }), false)
})

// ── The Appearance screen's words ────────────────────────────────────────────

test('the default template is the first one, and is what a shop that chose nothing gets', () => {
  assert.equal(DEFAULT_TEMPLATE, 'modern')
  assert.equal(DEFAULT_TEMPLATE, SHOP_TEMPLATES[0].value)
  assert.equal(shopTemplate(null), DEFAULT_TEMPLATE)
})

test('the cover photo hint names the templates that draw a cover', () => {
  assert.equal(coverUsedBy(), 'Used by the Modern, Classic and Editorial templates.')
})

test('the admin summary names the template shoppers see and the colour', () => {
  assert.equal(lookSummary(null, null), 'Modern template, in the colour its name gives it.')
  assert.equal(lookSummary('deals', null), 'Modern template, in the colour its name gives it.')
  assert.equal(lookSummary('x', 'rubbish'), 'Modern template, in the colour its name gives it.')
  assert.equal(lookSummary('market', 'berry'), 'Market template, in Berry.')
  assert.equal(lookSummary('editorial', null), 'Editorial template, in the colour its name gives it.')
})

test('the admin offers a reset only for a look the page actually draws differently', () => {
  for (const t of [null, 'modern', 'deals', 'front', 'x']) assert.equal(lookIsCustom(t, null), false, String(t))
  assert.equal(lookIsCustom(null, 'rubbish'), false)
  for (const t of ['classic', 'market', 'editorial']) assert.equal(lookIsCustom(t, null), true, t)
  assert.equal(lookIsCustom(null, 'berry'), true)
  assert.equal(lookIsCustom('deals', 'berry'), true)
})
