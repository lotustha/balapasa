import test from 'node:test'
import assert from 'node:assert/strict'
import {
  frameStep, layoutKey, layoutDialog, previewPages, searchWord, withPreset, NOT_FOUND_PATH,
} from './appearance-editor.ts'

const classic = { shell: 'classic', marketHome: ['categories', 'welcome', 'trending'] }
const market = { shell: 'marketplace', marketHome: ['categories', 'welcome', 'trending'] }

test('a frame drawn with the edited layout is posted to', () => {
  assert.equal(frameStep({ edited: market, frame: { ...market, preview: true }, reloadedFor: null }), 'post')
  assert.equal(frameStep({ edited: classic, frame: { ...classic, preview: false }, reloadedFor: null }), 'post')
})

test('a frame with another shell is reloaded once for that edited layout', () => {
  assert.equal(frameStep({ edited: market, frame: { ...classic, preview: false }, reloadedFor: null }), 'reload')
  assert.equal(frameStep({ edited: classic, frame: { ...market, preview: true }, reloadedFor: null }), 'reload')
})

test('a moved or hidden Marketplace section reloads the frame', () => {
  const moved = { ...market, marketHome: ['welcome', 'categories', 'trending'] }
  const hidden = { ...market, marketHome: ['categories', 'welcome'] }
  assert.equal(frameStep({ edited: moved, frame: { ...market, preview: true }, reloadedFor: null }), 'reload')
  assert.equal(frameStep({ edited: hidden, frame: { ...market, preview: true }, reloadedFor: null }), 'reload')
})

test('in Classic the Marketplace order does not matter', () => {
  const other = { ...classic, marketHome: ['sell'] }
  assert.equal(frameStep({ edited: other, frame: { ...classic, preview: false }, reloadedFor: null }), 'post')
})

test('after one reload for an edited layout, a frame that still differs is stuck, not reloaded again', () => {
  assert.equal(frameStep({ edited: market, frame: { ...classic, preview: true }, reloadedFor: layoutKey(market) }), 'stuck')
  // A different edited layout earns its own reload.
  const moved = { ...market, marketHome: ['trending'] }
  assert.equal(frameStep({ edited: moved, frame: { ...classic, preview: true }, reloadedFor: layoutKey(market) }), 'reload')
})

test('the layout key names the shell, and the order only in Marketplace', () => {
  assert.notEqual(layoutKey(market), layoutKey(classic))
  assert.equal(layoutKey(classic), layoutKey({ ...classic, marketHome: ['sell'] }))
  assert.notEqual(layoutKey(market), layoutKey({ ...market, marketHome: ['sell'] }))
})

test('a malformed frame message is treated as a frame that differs', () => {
  assert.equal(frameStep({ edited: market, frame: { shell: 'marketplace' }, reloadedFor: null }), 'reload')
  assert.equal(frameStep({ edited: market, frame: null, reloadedFor: null }), 'reload')
})

test('the layout dialog names the two layouts, both ways', () => {
  assert.deepEqual(layoutDialog('classic', 'marketplace'), {
    title: 'This changes the storefront layout for every shopper to Marketplace.',
    publishLayout: 'Publish layout',
    keepLayout: 'Publish colours only, keep Classic',
    keptNotice: 'Colours published. The Marketplace layout is still only your draft.',
    standing: 'Your draft uses Marketplace. Shoppers still see Classic.',
    goBack: 'Go back to Classic in this draft',
  })
  const back = layoutDialog('marketplace', 'classic')
  assert.equal(back.title, 'This changes the storefront layout for every shopper to Classic.')
  assert.equal(back.keepLayout, 'Publish colours only, keep Marketplace')
  assert.equal(back.keptNotice, 'Colours published. The Classic layout is still only your draft.')
  assert.equal(back.standing, 'Your draft uses Classic. Shoppers still see Marketplace.')
  assert.equal(back.goBack, 'Go back to Marketplace in this draft')
})

test('a search word is the first word of the product name with three letters or more', () => {
  assert.equal(searchWord('SEED Steel Water Bottle'), 'SEED')
  assert.equal(searchWord('A 4K TV stand'), 'stand')
  assert.equal(searchWord('Kurta (cotton), blue'), 'Kurta')
  assert.equal(searchWord('A B'), '')
  assert.equal(searchWord(''), '')
  assert.equal(searchWord(undefined), '')
})

test('the preview pages, all of them with the switch on and everything found', () => {
  const pages = previewPages({ word: 'Kurta', product: 'blue-kurta', store: 'seed-gadget-house', marketplace: true })
  assert.deepEqual(pages.map(p => p[1]), ['Home', 'Shop', 'Search', 'Product', 'Store', 'Shops', 'Deals', 'Cart', 'Checkout', 'Account', 'Sign in', 'Not found'])
  assert.deepEqual(pages.map(p => p[0]), [
    '/', '/products', '/products?search=Kurta', '/products/blue-kurta', '/shop/seed-gadget-house', '/shops',
    '/deals', '/cart', '/checkout', '/account', '/login', NOT_FOUND_PATH,
  ])
})

test('with the switch off there is no Store and no Shops, whatever was found', () => {
  const pages = previewPages({ word: 'Kurta', product: 'blue-kurta', store: 'seed-gadget-house', marketplace: false })
  assert.ok(!pages.some(p => p[1] === 'Store' || p[1] === 'Shops'))
})

test('a page whose address was not found is left out', () => {
  const pages = previewPages({ word: '', product: null, store: null, marketplace: true })
  assert.deepEqual(pages.map(p => p[1]), ['Home', 'Shop', 'Shops', 'Deals', 'Cart', 'Checkout', 'Account', 'Sign in', 'Not found'])
})

test('addresses are encoded', () => {
  const pages = previewPages({ word: 'Café & co', product: 'a b', store: null, marketplace: false })
  assert.equal(pages[2][0], '/products?search=Caf%C3%A9%20%26%20co')
  assert.equal(pages[3][0], '/products/a%20b')
})

test('the not-found address is not a real page', () => {
  assert.match(NOT_FOUND_PATH, /^\/[a-z-]+$/)
})

test('choosing a preset keeps the layout and the Marketplace home', () => {
  const current = { preset: 'aurora', palette: { accent: '#000000' }, shell: 'marketplace', marketHome: ['sell'], marketHomeKnown: ['sell', 'facts'] }
  assert.deepEqual(withPreset(current, 'bazaar'), { preset: 'bazaar', shell: 'marketplace', marketHome: ['sell'], marketHomeKnown: ['sell', 'facts'] })
})
