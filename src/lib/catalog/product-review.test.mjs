import test from 'node:test'
import assert from 'node:assert/strict'
import {
  REVIEW_NOTE, STALE_REVIEW, readReviewDecision, sameSubmission, reviewKindLabel, changedFields, plainText, REVIEW_FIELD_LABELS,
  descriptionAddresses, descriptionLists, shopBlocksByShop, shopBlocksHeading,
} from './product-review.ts'

const SENT = '2026-12-21T06:00:00.000Z'

test('approve: a boolean and the submittedAt the reviewer saw; a note is not needed and not kept', () => {
  const r = readReviewDecision({ approve: true, submittedAt: SENT, note: 'fine' })
  assert.deepEqual(r, { ok: true, decision: { approve: true, note: null, submittedAt: SENT } })
})

test('not approved needs a note of 3 to 500 characters, trimmed', () => {
  assert.equal(REVIEW_NOTE.min, 3)
  assert.equal(REVIEW_NOTE.max, 500)
  assert.equal(readReviewDecision({ approve: false, submittedAt: SENT }).ok, false)
  assert.equal(readReviewDecision({ approve: false, submittedAt: SENT, note: '  ab  ' }).ok, false)
  assert.equal(readReviewDecision({ approve: false, submittedAt: SENT, note: 'x'.repeat(501) }).ok, false)
  assert.deepEqual(readReviewDecision({ approve: false, submittedAt: SENT, note: '  Blurry  ' }),
    { ok: true, decision: { approve: false, note: 'Blurry', submittedAt: SENT } })
  assert.equal(readReviewDecision({ approve: false, submittedAt: SENT, note: 'x'.repeat(500) }).ok, true)
})

test('approve must be a boolean; submittedAt must be sent, as a date or null', () => {
  assert.equal(readReviewDecision({ approve: 'yes', submittedAt: SENT }).ok, false)
  assert.equal(readReviewDecision({ submittedAt: SENT }).ok, false)
  assert.equal(readReviewDecision({ approve: true }).ok, false)
  assert.equal(readReviewDecision({ approve: true, submittedAt: 'soon' }).ok, false)
  assert.equal(readReviewDecision(null).ok, false)
  assert.equal(readReviewDecision([]).ok, false)
  assert.deepEqual(readReviewDecision({ approve: true, submittedAt: null }),
    { ok: true, decision: { approve: true, note: null, submittedAt: null } })
  // Any spelling of the same moment is that moment.
  const r = readReviewDecision({ approve: true, submittedAt: '2026-12-21T11:45:00+05:45' })
  assert.equal(r.ok && r.decision.submittedAt, SENT)
})

test('a decision is on what the reviewer saw: the same submittedAt, to the millisecond', () => {
  assert.equal(sameSubmission(new Date(SENT), SENT), true)
  assert.equal(sameSubmission(new Date('2026-12-21T06:00:00.001Z'), SENT), false)
  assert.equal(sameSubmission(null, null), true)
  assert.equal(sameSubmission(null, SENT), false)
  assert.equal(sameSubmission(new Date(SENT), null), false)
  assert.equal(STALE_REVIEW, 'This product changed. Load it again.')
})

test('the words of the queue', () => {
  assert.equal(reviewKindLabel('new'), 'New product')
  assert.equal(reviewKindLabel('edit'), 'Change')
  assert.deepEqual(REVIEW_FIELD_LABELS, { name: 'Name', description: 'Description', images: 'Pictures', videoUrl: 'Video', categoryId: 'Category' })
  for (const w of [...Object.values(REVIEW_FIELD_LABELS), reviewKindLabel('new'), reviewKindLabel('edit'), STALE_REVIEW]) {
    assert.equal(/—/.test(w), false)
  }
})

test('changedFields: the reviewed fields a change holds, in the form order; a new product shows all five', () => {
  assert.deepEqual(changedFields({ images: ['/uploads/a.jpg'], name: 'B' }), ['name', 'images'])
  assert.deepEqual(changedFields({ shopId: 'x', name: 'B' }), ['name'])
  assert.deepEqual(changedFields(null), [])
})

test('plainText: a seller\'s description is shown as text, never as markup', () => {
  assert.equal(plainText('<p>Soft <b>cotton</b></p><script>alert(1)</script><p>Two &amp; three</p>'), 'Soft cotton\nTwo & three')
  assert.equal(plainText(null), '')
})

test('descriptionAddresses: every picture and link the page shows, which plainText drops', () => {
  const html = '<p>Great phone</p><img src="https://evil.example.invalid/ad.png"><a href="https://wa.me/977&amp;x">Details</a>'
    + "<IMG alt='a' SRC='/uploads/images/a.webp'><img src=/uploads/b.webp><a title=\"t\" href=\"mailto:hi@example.invalid\">m</a>"
    + '<a href="https://wa.me/977&amp;x">again</a><a>no address</a>'
  assert.equal(plainText(html).includes('evil'), false, 'the text alone hides them')
  assert.deepEqual(descriptionAddresses(html), {
    pictures: ['https://evil.example.invalid/ad.png', '/uploads/images/a.webp', '/uploads/b.webp'],
    links: ['https://wa.me/977&x', 'mailto:hi@example.invalid'],
  })
  assert.deepEqual(descriptionAddresses(null), { pictures: [], links: [] })
  // data-src is not src.
  assert.deepEqual(descriptionAddresses('<img data-src="/x.png">').pictures, [])
})

test('descriptionLists: the queue draws a labelled list for pictures and one for links, each only when it has any', () => {
  const html = '<p>Phone</p><img src="/uploads/a.webp"><a href="https://wa.me/977">Chat</a><img src="https://evil.example.invalid/ad.png">'
  assert.deepEqual(descriptionLists(html), [
    { label: 'Pictures in the description', addresses: ['/uploads/a.webp', 'https://evil.example.invalid/ad.png'] },
    { label: 'Links in the description', addresses: ['https://wa.me/977'] },
  ])
  assert.deepEqual(descriptionLists('<a href="mailto:hi@example.invalid">m</a>'), [
    { label: 'Links in the description', addresses: ['mailto:hi@example.invalid'] },
  ])
  assert.deepEqual(descriptionLists('<p>Only text</p>'), [])
  assert.deepEqual(descriptionLists(null), [])
})

test('shopBlocksByShop: each shop\'s active blocks, name and reason, in the order read', () => {
  const of = shopBlocksByShop([
    { shopId: 'shop_a', productName: 'Fake charger', reason: 'Counterfeit' },
    { shopId: 'shop_b', productName: 'Knife set', reason: 'Not allowed' },
    { shopId: 'shop_a', productName: 'Copy watch', reason: 'Counterfeit brand' },
    { shopId: null, productName: 'Gone shop item', reason: 'Old' },
  ])
  assert.deepEqual(of('shop_a'), [{ name: 'Fake charger', reason: 'Counterfeit' }, { name: 'Copy watch', reason: 'Counterfeit brand' }])
  assert.deepEqual(of('shop_b'), [{ name: 'Knife set', reason: 'Not allowed' }])
  assert.deepEqual(of('shop_c'), [])
  // Each call hands out its own list.
  of('shop_a').push({ name: 'x', reason: 'y' })
  assert.equal(of('shop_a').length, 2)
})

test('shopBlocksHeading: none for a shop with no blocks; else how many, and what to check', () => {
  assert.equal(shopBlocksHeading([]), null)
  assert.equal(shopBlocksHeading([{ name: 'A', reason: 'B' }]), 'This shop has 1 blocked product. Check this is not the same item listed again.')
  assert.equal(shopBlocksHeading([{ name: 'A', reason: 'B' }, { name: 'C', reason: 'D' }]),
    'This shop has 2 blocked products. Check this is not one of them listed again.')
})
