import test from 'node:test'
import assert from 'node:assert/strict'
import { categoryPicture, claimedShare, factsFor, followsNote, pickCategoryRows, trendingRow, FOLLOWS_KEY } from './home-market-rules.ts'

// The Marketplace home page's small rules (src/lib/catalog/home-market-rules.ts).

const cat = (id, extra = {}) => ({ id, name: `Cat ${id}`, slug: `cat-${id}`, ...extra })
const products = (prefix, n) => Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}` }))

test('three rows at most, in the order of the categories given', () => {
  const cats = [cat('a'), cat('b'), cat('c'), cat('d')]
  const by = { a: products('a', 5), b: products('b', 5), c: products('c', 5), d: products('d', 5) }
  const rows = pickCategoryRows(cats, by)
  assert.deepEqual(rows.map(r => r.category.id), ['a', 'b', 'c'])
  assert.equal(pickCategoryRows(cats, by, { rows: 2, min: 4, take: 6 }).length, 2)
})

test('a category with fewer than four products is skipped and the next takes its place', () => {
  const cats = [cat('a'), cat('b'), cat('c'), cat('d')]
  const by = { a: products('a', 4), b: products('b', 3), c: products('c', 9), d: products('d', 4) }
  assert.deepEqual(pickCategoryRows(cats, by).map(r => r.category.id), ['a', 'c', 'd'])
  // A category with no list at all is skipped too, and a Map works like an object.
  const map = new Map([['a', products('a', 4)], ['d', products('d', 6)]])
  assert.deepEqual(pickCategoryRows(cats, map).map(r => r.category.id), ['a', 'd'])
})

test('a row is cut at six', () => {
  const rows = pickCategoryRows([cat('a')], { a: products('a', 11) })
  assert.equal(rows[0].products.length, 6)
  assert.deepEqual(rows[0].products.map(p => p.id), ['a0', 'a1', 'a2', 'a3', 'a4', 'a5'])
})

test('two trending products are no row', () => {
  assert.deepEqual(trendingRow([]), [])
  assert.deepEqual(trendingRow([{ id: 1 }, { id: 2 }]), [])
  assert.deepEqual(trendingRow([{ id: 1 }, { id: 2 }, { id: 3 }]).map(p => p.id), [1, 2, 3])
  assert.deepEqual(trendingRow(null), [])
})

test('no free-delivery line when the amount is unset or zero', () => {
  for (const freeOver of [null, undefined, 0, -100, Number.NaN, '', 'abc']) {
    const facts = factsFor({ methods: ['COD'], freeOver })
    assert.equal(facts.some(f => f.kind === 'free'), false, String(freeOver))
  }
  const facts = factsFor({ methods: ['COD'], freeOver: 5000 })
  assert.deepEqual(facts.find(f => f.kind === 'free'), { kind: 'free', text: 'Free delivery on orders over NPR 5,000' })
  // The setting is stored as text.
  assert.equal(factsFor({ methods: ['COD'], freeOver: '2000' }).find(f => f.kind === 'free').text, 'Free delivery on orders over NPR 2,000')
})

test('the payment line names only the methods that are on', () => {
  const pay = methods => factsFor({ methods, freeOver: null }).find(f => f.kind === 'pay')?.text
  assert.equal(pay(['COD', 'ESEWA', 'KHALTI']), 'Pay by cash on delivery, eSewa or Khalti')
  assert.equal(pay(['COD']), 'Pay by cash on delivery')
  assert.equal(pay(['ESEWA', 'KHALTI']), 'Pay by eSewa or Khalti')
  // A name this layout does not know is left out rather than printed raw; none known, no line.
  assert.equal(pay(['KHALTI', 'BITCOIN']), 'Pay by Khalti')
  assert.equal(pay([]), undefined)
  // The order is the facts' own: pay, free delivery, track.
  assert.deepEqual(factsFor({ methods: ['COD'], freeOver: 1 }).map(f => f.kind), ['pay', 'free', 'track'])
  assert.deepEqual(factsFor({ methods: [], freeOver: 0 }).map(f => f.kind), ['track'])
})

test('a category\'s picture is never its emoji', () => {
  assert.equal(categoryPicture({ icon: '📱', image: '/uploads/c.webp', previewImages: ['/p.jpg'] }), '/uploads/c.webp')
  assert.equal(categoryPicture({ icon: '📱', image: null, previewImages: ['/p.jpg', '/q.jpg'] }), '/p.jpg')
  assert.equal(categoryPicture({ icon: '📱', image: '', previewImages: [] }), null)
  assert.equal(categoryPicture({ icon: '📱' }), null)
  // An emoji stored where a picture belongs is not a picture either.
  assert.equal(categoryPicture({ icon: null, image: '📱', previewImages: ['  '] }), null)
})

test('the claimed bar needs the sale\'s starting stock', () => {
  assert.equal(claimedShare({ stock: 19, saleInitialStock: 50 }), 62)
  assert.equal(claimedShare({ stock: 0, saleInitialStock: 10 }), 100)
  // No starting stock, or one the stock has outgrown: no bar, never an invented share.
  for (const p of [{ stock: 5, saleInitialStock: null }, { stock: 5, saleInitialStock: 0 }, { stock: 5 }, { stock: 12, saleInitialStock: 10 }]) {
    assert.equal(claimedShare(p), null, JSON.stringify(p))
  }
  assert.equal(claimedShare({ stock: -3, saleInitialStock: 10 }), 100)
})

test('the followed row is remembered only as a plain yes, and forgotten', () => {
  const store = new Map()
  const s = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) }
  assert.equal(followsNote.read(s), false)
  followsNote.write(s, true)
  assert.equal(store.get(FOLLOWS_KEY), '1')
  assert.equal(followsNote.read(s), true)
  followsNote.write(s, false)
  assert.equal(followsNote.read(s), false)
  assert.equal(FOLLOWS_KEY, 'bp_follows')
  // A storage that throws (private mode) is a no.
  const broken = { getItem() { throw new Error('x') }, setItem() { throw new Error('x') }, removeItem() { throw new Error('x') } }
  assert.equal(followsNote.read(broken), false)
  assert.doesNotThrow(() => followsNote.write(broken, true))
  assert.equal(followsNote.read(null), false)
})
