import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appShopJson } from './app-shop.ts'

const row = {
  id: 's1', name: 'TrendWave', slug: 'trendwave', logo: '/uploads/l.png', publicSince: new Date('2026-11-01T00:00:00Z'),
  featured: true, productCount: 120, ratingAvg: 4.5, ratingCount: 30, banner: '/uploads/b.jpg', pageTemplate: 'classic', accent: 'teal',
}

test('an open shop: its public face, ISO date, no closed reason', () => {
  assert.deepEqual(appShopJson({ ...row, closedReason: null, until: null }, '#0F766E'), {
    id: 's1', name: 'TrendWave', slug: 'trendwave', logo: '/uploads/l.png', banner: '/uploads/b.jpg', accent: 'teal', accentHex: '#0F766E',
    featured: true, productCount: 120, ratingAvg: 4.5, ratingCount: 30, publicSince: '2026-11-01T00:00:00.000Z',
    closedReason: null, until: null,
  })
})

test('a shop on holiday says so and when it is back; the page template is not sent', () => {
  const j = appShopJson({ ...row, closedReason: 'holiday', until: '2026-12-20' }, '#0F766E')
  assert.equal(j.closedReason, 'holiday'); assert.equal(j.until, '2026-12-20')
  assert.equal('pageTemplate' in j, false)
})

test('a shop never made public has a null date', () => {
  assert.equal(appShopJson({ ...row, publicSince: null, closedReason: null, until: null }, '#0F766E').publicSince, null)
})
