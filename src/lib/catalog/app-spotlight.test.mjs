import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appSpotlightSlides } from './app-spotlight.ts'

const product = {
  id: 'p1', name: 'Period Belt', slug: 'period-belt', price: 2000, salePrice: 799,
  images: ['https://cdn/x.jpg', 'https://cdn/y.jpg'], rating: 4, reviewCount: 2, stock: 5,
  shop: { id: 's1', name: 'TrendWave', slug: 'trendwave', logo: null }, saleEndsAt: '2026-12-11T00:00:00.000Z',
}

test('a picture slide keeps its image, link and alt text', () => {
  assert.deepEqual(appSpotlightSlides([{ kind: 'custom', image: '/uploads/a.jpg', href: '/products?flash=1', alt: 'Dashain sale' }]), [
    { kind: 'custom', image: '/uploads/a.jpg', href: '/products?flash=1', alt: 'Dashain sale' },
  ])
})

test('a product slide is flat: first picture, prices, sale end, shop name, orderable', () => {
  assert.deepEqual(appSpotlightSlides([{ kind: 'product', label: 'On sale', product }]), [{
    kind: 'product', label: 'On sale', id: 'p1', slug: 'period-belt', name: 'Period Belt',
    image: 'https://cdn/x.jpg', price: 2000, salePrice: 799, saleEndsAt: '2026-12-11T00:00:00.000Z',
    shopName: 'TrendWave', canOrder: true,
  }])
})

test('a product without a sale, shop or pictures has nulls, and a seller product that cannot be ordered says so', () => {
  const plain = { ...product, salePrice: null, saleEndsAt: undefined, shop: undefined, images: [], canOrder: false }
  const [s] = appSpotlightSlides([{ kind: 'product', label: 'Featured', product: plain }])
  assert.equal(s.image, null); assert.equal(s.salePrice, null); assert.equal(s.saleEndsAt, null)
  assert.equal(s.shopName, null); assert.equal(s.canOrder, false)
})
