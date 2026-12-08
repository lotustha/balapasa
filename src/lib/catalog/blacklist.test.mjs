import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  PRODUCT_REASONS, SHOP_REASONS,
  BULK_BLOCK_MAX, NOTE_MIN, NOTE_MAX, VENDOR_NOTE_MAX, REVIEW_MAX, REVIEW_COOLDOWN_DAYS, REVIEW_VENDOR_DAILY_MAX,
  REVIEW_BATCH_MAX, LIFT_NOTE_MIN, LIFT_NOTE_MAX, ANSWER_MIN, ANSWER_MAX, BLACKLIST_PAGE_SIZE,
  BLOCK_PREFIX, PLATFORM_BAN_REFUSAL, SHOP_BANNED_VENDOR, IDENTITY_REFUSAL_APPLY, IDENTITY_REFUSAL_INVITE,
  IDENTITY_REFUSAL_ACCOUNT, IDENTITY_MATCH_ADMIN, LIFT_BAN_FIRST, LIFT_SELLER_BAN_FIRST, TILL_BLOCKED,
  NOT_COPIED_BLOCKED, NOT_COPIED_LOOKALIKE, REVIEW_DAILY_REFUSAL, REVIEW_KEPT_LINE, LIFT_BODY,
  validateBlockInput, validateLiftInput, validateKeepInput,
  _phoneDigits, normalizeIdentity, identitiesOf, identityHit,
  banRefusal, sellerBanRefusal, banActionRefusal, vendorMayEnter,
  reviewRefusal, reviewStamp, reviewOpen, vendorBlockLine, liftEmail, liftPlan,
  BLOCK_MATCH_SQL, RECONCILE_BLOCKED_SQL,
} from './blacklist.ts'
import { buyerKeyOf } from './shop-state.ts'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const src = path => readFileSync(root + path, 'utf8').replace(/\r\n/g, '\n')

const NOTE = 'Sold fake chargers twice.'
const ids = n => Array.from({ length: n }, (_, i) => `p${i}`)
const productBlock = over => ({ productIds: ['p1'], reason: 'unsafe', note: NOTE, ...over })
const shopBan = over => ({ shopId: 's1', reason: 'fraud', note: NOTE, confirmName: 'SEED Shop', ...over })
const sellerBan = over => ({ vendorId: 'v1', reason: 'fraud', note: NOTE, confirmName: 'SEED Seller', ...over })
const DAY = 24 * 60 * 60 * 1000

// ── The exact strings ────────────────────────────────────────────────────────

test('the constants and sentences are the plan\'s exact values', () => {
  assert.deepEqual(
    [BULK_BLOCK_MAX, NOTE_MIN, NOTE_MAX, VENDOR_NOTE_MAX, REVIEW_MAX, REVIEW_COOLDOWN_DAYS, REVIEW_VENDOR_DAILY_MAX,
      REVIEW_BATCH_MAX, LIFT_NOTE_MIN, LIFT_NOTE_MAX, ANSWER_MIN, ANSWER_MAX, BLACKLIST_PAGE_SIZE],
    [200, 10, 500, 300, 500, 7, 5, 50, 10, 500, 10, 500, 50])
  assert.deepEqual(BLOCK_PREFIX, { product: 'Blocked by Bala Pasa.', shop: 'Bala Pasa has banned this shop.', seller: 'Bala Pasa has closed your seller account.' })
  assert.equal(PLATFORM_BAN_REFUSAL, "The website's own shops cannot be banned. Block their products one by one instead.")
  assert.equal(SHOP_BANNED_VENDOR, 'Bala Pasa has banned this shop. Contact us if you think this is a mistake.')
  assert.equal(IDENTITY_MATCH_ADMIN, 'These details match a blacklisted seller.')
  assert.equal(REVIEW_DAILY_REFUSAL, 'You can ask for 5 reviews a day. Try again tomorrow.')
  assert.equal(REVIEW_KEPT_LINE, 'We looked at your request and the block stays.')
  assert.equal(LIFT_BODY, 'It shows on Bala Pasa again once it is active and copied from Daraz.')
  assert.equal(IDENTITY_REFUSAL_APPLY, 'We cannot accept an application with these details. Contact us if you think this is a mistake.')
  assert.equal(IDENTITY_REFUSAL_INVITE, 'We cannot accept an invite with these details. Contact us if you think this is a mistake.')
  assert.equal(IDENTITY_REFUSAL_ACCOUNT, 'These details cannot be used. Contact us if you think this is a mistake.')
  assert.equal(LIFT_BAN_FIRST, 'Lift the ban first.')
  assert.equal(LIFT_SELLER_BAN_FIRST, 'Lift the seller ban first.')
  assert.equal(TILL_BLOCKED, 'This product is blacklisted and cannot be sold.')
  assert.equal(NOT_COPIED_BLOCKED, 'blocked by Bala Pasa')
  assert.equal(NOT_COPIED_LOOKALIKE, 'looks like a blocked item')
})

// ── The reasons ──────────────────────────────────────────────────────────────

test('every product and shop reason has a label and a sentence ending in a full stop', () => {
  assert.deepEqual(Object.keys(PRODUCT_REASONS), ['prohibited', 'counterfeit', 'misleading', 'unsafe', 'rights', 'other'])
  assert.deepEqual(Object.keys(SHOP_REASONS), ['prohibited-items', 'counterfeit', 'fraud', 'customer-harm', 'rights', 'other'])
  for (const r of Object.values(PRODUCT_REASONS)) {
    assert.ok(r.label.length > 0)
    assert.match(r.sentence, /\.$/)
  }
  for (const r of Object.values(SHOP_REASONS)) {
    assert.ok(r.label.length > 0)
    assert.match(r.shopSentence, /\.$/)
    assert.match(r.sellerSentence, /\.$/)
  }
  assert.equal(PRODUCT_REASONS.prohibited.label, 'Prohibited item')
  assert.equal(PRODUCT_REASONS.rights.sentence, 'The owner of a brand or design has complained about this item.')
  assert.equal(PRODUCT_REASONS.other.sentence, "This item breaks Bala Pasa's selling rules.")
  assert.equal(SHOP_REASONS.rights.sellerSentence, 'Owners of brands or designs have complained about your shops.')
  assert.equal(SHOP_REASONS.other.sellerSentence, "Your account broke Bala Pasa's selling rules.")
})

test('the vendor line has its own prefix and sentence for each kind', () => {
  assert.equal(vendorBlockLine('product', 'counterfeit', 'Please remove the logo pictures.'),
    'Blocked by Bala Pasa. This item looks like a copy of a branded product. Please remove the logo pictures.')
  assert.equal(vendorBlockLine('shop', 'nonsense', null), "Bala Pasa has banned this shop. This shop broke Bala Pasa's selling rules.")
  assert.equal(vendorBlockLine('seller', 'fraud', null), 'Bala Pasa has closed your seller account. We found fraud or fake orders linked to your account.')
  assert.doesNotMatch(vendorBlockLine('seller', 'prohibited-items', null), /this shop/i)
  assert.equal(vendorBlockLine('product', 'nonsense', null), "Blocked by Bala Pasa. This item breaks Bala Pasa's selling rules.")
})

test('the customer-harm reason reads as repeated complaints', () => {
  assert.equal(SHOP_REASONS['customer-harm'].label, 'Repeated customer complaints')
  assert.equal(SHOP_REASONS['customer-harm'].shopSentence, "Customers kept reporting serious problems with this shop's orders.")
  assert.equal(SHOP_REASONS['customer-harm'].sellerSentence, 'Customers kept reporting serious problems with your orders.')
})

// ── Input checks ─────────────────────────────────────────────────────────────

test('a product block needs 1 to 200 ids, a known reason and a note of at least 10 characters', () => {
  const ok = validateBlockInput(productBlock({ productIds: ids(200) }), 'product')
  assert.ok('value' in ok)
  assert.equal(ok.value.ids.length, 200)
  assert.equal(ok.value.note, NOTE)
  assert.equal(ok.value.cancelOpenOrders, false)
  assert.equal(ok.value.confirmName, null)
  assert.equal(ok.value.ownerProfileIds, null)
  assert.ok('error' in validateBlockInput(productBlock({ productIds: ids(201) }), 'product'))
  assert.ok('error' in validateBlockInput(productBlock({ productIds: [] }), 'product'))
  assert.ok('error' in validateBlockInput(productBlock({ productIds: ['p1', ''] }), 'product'))
  assert.ok('error' in validateBlockInput(productBlock({ productIds: 'p1' }), 'product'))
  assert.ok('error' in validateBlockInput(productBlock({ note: 'Too short' }), 'product'))
  assert.ok('error' in validateBlockInput(productBlock({ note: 'x'.repeat(501) }), 'product'))
  assert.ok('error' in validateBlockInput(productBlock({ reason: 'fraud' }), 'product'))
  assert.ok('error' in validateBlockInput(null, 'product'))
  assert.ok('error' in validateBlockInput([], 'product'))
  const trimmed = validateBlockInput(productBlock({ note: `   ${NOTE}   `, productIds: ['p1', 'p1', 'p2'] }), 'product')
  assert.equal(trimmed.value.note, NOTE)
  assert.deepEqual(trimmed.value.ids, ['p1', 'p2'])
})

test('cancelling open orders is offered only for prohibited, unsafe and counterfeit', () => {
  for (const reason of ['prohibited', 'unsafe', 'counterfeit']) {
    const r = validateBlockInput(productBlock({ reason, cancelOpenOrders: true }), 'product')
    assert.equal(r.value.cancelOpenOrders, true)
  }
  for (const reason of ['misleading', 'rights', 'other']) {
    assert.ok('error' in validateBlockInput(productBlock({ reason, cancelOpenOrders: true }), 'product'))
    assert.equal(validateBlockInput(productBlock({ reason, cancelOpenOrders: false }), 'product').value.cancelOpenOrders, false)
  }
  assert.ok('error' in validateBlockInput(productBlock({ cancelOpenOrders: 'yes' }), 'product'))
  assert.ok('error' in validateBlockInput(shopBan({ cancelOpenOrders: true }), 'shop'))
})

test('a lift needs a note of 10 to 500 characters', () => {
  assert.ok('error' in validateLiftInput({}))
  assert.ok('error' in validateLiftInput({ liftNote: 'ok' }))
  assert.ok('error' in validateLiftInput({ liftNote: 'x'.repeat(501) }))
  assert.deepEqual(validateLiftInput({ liftNote: '  Appeal accepted.  ' }), { value: { ids: [], liftNote: 'Appeal accepted.' } })
  const bulk = validateLiftInput({ blockIds: ['b1', 'b2'], liftNote: 'Appeal accepted.' })
  assert.deepEqual(bulk, { value: { ids: ['b1', 'b2'], liftNote: 'Appeal accepted.' } })
  assert.ok('error' in validateLiftInput({ blockIds: [], liftNote: 'Appeal accepted.' }))
  assert.ok('error' in validateLiftInput({ blockIds: ids(201), liftNote: 'Appeal accepted.' }))
  assert.ok('error' in validateLiftInput({ liftNote: 'Appeal accepted.', extra: 1 }))
})

test('keep the block needs an answer of 10 to 500 characters', () => {
  assert.deepEqual(validateKeepInput({ kind: 'shop', id: 'b1', answer: '  The pictures are still copies.  ' }),
    { value: { kind: 'shop', id: 'b1', answer: 'The pictures are still copies.' } })
  assert.ok('error' in validateKeepInput({ kind: 'shop', id: 'b1', answer: 'No.' }))
  assert.ok('error' in validateKeepInput({ kind: 'shop', id: 'b1', answer: 'x'.repeat(501) }))
  assert.ok('error' in validateKeepInput({ kind: 'identity', id: 'b1', answer: 'The pictures are still copies.' }))
  assert.ok('error' in validateKeepInput({ kind: 'product', id: '', answer: 'The pictures are still copies.' }))
  assert.ok('error' in validateKeepInput({ kind: 'product', id: 'b1', answer: 'The pictures are still copies.', note: 'x' }))
})

test('a shop or seller ban needs the name typed back', () => {
  assert.ok('error' in validateBlockInput(shopBan({ confirmName: undefined }), 'shop'))
  assert.ok('error' in validateBlockInput(shopBan({ confirmName: '  ' }), 'shop'))
  assert.ok('error' in validateBlockInput(sellerBan({ confirmName: undefined }), 'seller'))
  const shop = validateBlockInput(shopBan(), 'shop')
  assert.deepEqual(shop.value.ids, ['s1'])
  assert.equal(shop.value.confirmName, 'SEED Shop')
  assert.equal(shop.value.reason, 'fraud')
  const seller = validateBlockInput(sellerBan({ ownerProfileIds: ['u1', 'u2'] }), 'seller')
  assert.deepEqual(seller.value.ids, ['v1'])
  assert.deepEqual(seller.value.ownerProfileIds, ['u1', 'u2'])
  assert.equal(validateBlockInput(sellerBan(), 'seller').value.ownerProfileIds, null)
  assert.deepEqual(validateBlockInput(sellerBan({ ownerProfileIds: [] }), 'seller').value.ownerProfileIds, [])
  assert.ok('error' in validateBlockInput(sellerBan({ ownerProfileIds: [''] }), 'seller'))
  assert.ok('error' in validateBlockInput(shopBan({ shopId: '' }), 'shop'))
  assert.ok('error' in validateBlockInput(shopBan({ reason: 'unsafe' }), 'shop'))
})

test('unknown keys are refused', () => {
  assert.ok('error' in validateBlockInput(productBlock({ shopId: 's1' }), 'product'))
  assert.ok('error' in validateBlockInput(productBlock({ confirmName: 'x' }), 'product'))
  assert.ok('error' in validateBlockInput(shopBan({ ownerProfileIds: ['u1'] }), 'shop'))
  assert.ok('error' in validateBlockInput(sellerBan({ productIds: ['p1'] }), 'seller'))
  assert.ok('error' in validateBlockInput(sellerBan({ isActive: false }), 'seller'))
})

test('an empty vendor message is stored as null and a 301-character one is refused', () => {
  assert.equal(validateBlockInput(productBlock({ vendorNote: '   ' }), 'product').value.vendorNote, null)
  assert.equal(validateBlockInput(productBlock({ vendorNote: null }), 'product').value.vendorNote, null)
  assert.equal(validateBlockInput(productBlock(), 'product').value.vendorNote, null)
  assert.equal(validateBlockInput(productBlock({ vendorNote: ' Remove the logo. ' }), 'product').value.vendorNote, 'Remove the logo.')
  assert.equal(validateBlockInput(productBlock({ vendorNote: 'x'.repeat(300) }), 'product').value.vendorNote.length, 300)
  assert.ok('error' in validateBlockInput(productBlock({ vendorNote: 'x'.repeat(301) }), 'product'))
  assert.ok('error' in validateBlockInput(productBlock({ vendorNote: 5 }), 'product'))
})

// ── Identities ───────────────────────────────────────────────────────────────

test('a phone written three ways normalises to one value', () => {
  for (const p of ['+977 9812345678', '00977-981-234-5678', '9812345678']) assert.equal(normalizeIdentity('PHONE', p), '9812345678')
  assert.equal(normalizeIdentity('PHONE', '+977-9812345678'), '9812345678')
  assert.equal(normalizeIdentity('PHONE', '123'), null)
  assert.equal(normalizeIdentity('PHONE', null), null)
})

test('an email is lower-cased and an empty PAN never matches', () => {
  assert.equal(normalizeIdentity('EMAIL', '  Seller@Example.INVALID '), 'seller@example.invalid')
  assert.equal(normalizeIdentity('EMAIL', 'no-at-sign'), null)
  assert.equal(normalizeIdentity('EMAIL', '+tag@example.invalid'), null)
  assert.equal(normalizeIdentity('PAN', ''), null)
  assert.equal(normalizeIdentity('PAN', ' ab-12 3c '), 'AB123C')
  assert.equal(normalizeIdentity('DARAZ_SELLER', ' 100123 '), '100123')
  assert.equal(normalizeIdentity('DARAZ_SELLER', ''), null)
  assert.deepEqual(identitiesOf({ pans: ['', null] }), [])
})

test('an email tag and gmail dots reach the same inbox', () => {
  assert.equal(normalizeIdentity('EMAIL', 'Seller+2@Example.invalid'), 'seller@example.invalid')
  assert.equal(normalizeIdentity('EMAIL', 's.eller@googlemail.com'), 'seller@gmail.com')
  assert.equal(normalizeIdentity('EMAIL', 'S.Eller+x@Gmail.com'), 'seller@gmail.com')
  assert.equal(normalizeIdentity('EMAIL', 's.eller@example.invalid'), 's.eller@example.invalid')
})

test('identitiesOf normalises, drops empties and keeps one of each key', () => {
  assert.deepEqual(identitiesOf({
    phones: ['+977 9812345678', '9812345678', null],
    emails: ['Seller@Example.invalid', 'seller+2@example.invalid'],
    pans: ['ab12'],
    sellerIds: ['100123', ''],
  }), [
    { kind: 'PHONE', value: '9812345678', key: 'PHONE:9812345678' },
    { kind: 'EMAIL', value: 'seller@example.invalid', key: 'EMAIL:seller@example.invalid' },
    { kind: 'PAN', value: 'AB12', key: 'PAN:AB12' },
    { kind: 'DARAZ_SELLER', value: '100123', key: 'DARAZ_SELLER:100123' },
  ])
})

test('identityHit says only yes or no', () => {
  const candidates = identitiesOf({ phones: ['9812345678'], emails: ['a@example.invalid'], pans: ['X1'], sellerIds: ['77'] })
  for (const c of candidates) assert.equal(identityHit(candidates, new Set([c.key])), true)
  assert.equal(identityHit(candidates, new Set(['PHONE:9800000000'])), false)
  assert.equal(identityHit([], new Set(['PHONE:9812345678'])), false)
})

test('the three identity refusals never name a kind', () => {
  for (const s of [IDENTITY_REFUSAL_APPLY, IDENTITY_REFUSAL_INVITE, IDENTITY_REFUSAL_ACCOUNT]) assert.doesNotMatch(s, /phone|email|PAN|Daraz/i)
})

test('the phone rule agrees with buyerKeyOf', () => {
  for (const x of ['+977 9812345678', '00977-981-234-5678', '9812345678', '01-4412345', '12345678901234']) {
    assert.equal(buyerKeyOf(null, x), `phone:${_phoneDigits(x)}`)
  }
})

// ── Who can be banned, and what a ban freezes ────────────────────────────────

test('the house shop and platform shops cannot be banned', () => {
  assert.equal(banRefusal({ isPlatform: true, bannedAt: null }), PLATFORM_BAN_REFUSAL)
  assert.equal(banRefusal({ isPlatform: false, bannedAt: new Date() }), 'This shop is already banned.')
  assert.equal(banRefusal({ isPlatform: false, bannedAt: null }), null)
})

test('a seller ban refuses the platform vendor and a banned one, and accepts a suspended one', () => {
  assert.equal(sellerBanRefusal({ isPlatform: true, bannedAt: null }), "The website's own seller account cannot be banned.")
  assert.equal(sellerBanRefusal({ isPlatform: false, bannedAt: new Date() }), 'This seller is already banned.')
  assert.equal(sellerBanRefusal({ isPlatform: false, bannedAt: null, status: 'SUSPENDED' }), null)
  assert.equal(sellerBanRefusal({ isPlatform: false, bannedAt: null, status: 'ACTIVE' }), null)
})

test('status actions are refused while a seller ban stands', () => {
  const banned = { bannedAt: new Date() }
  for (const a of ['approve', 'reject', 'suspend', 'reinstate']) {
    assert.equal(banActionRefusal(banned, a), LIFT_SELLER_BAN_FIRST)
    assert.equal(banActionRefusal({ bannedAt: null }, a), null)
  }
  assert.equal(banActionRefusal(banned, 'note'), null)
})

test('a suspended vendor may enter only while banned', () => {
  assert.equal(vendorMayEnter({ status: 'SUSPENDED', bannedAt: new Date() }), true)
  assert.equal(vendorMayEnter({ status: 'SUSPENDED', bannedAt: null }), false)
  assert.equal(vendorMayEnter({ status: 'ACTIVE', bannedAt: null }), true)
  assert.equal(vendorMayEnter({ status: 'ACTIVE', bannedAt: new Date() }), true)
  assert.equal(vendorMayEnter({ status: 'PENDING', bannedAt: null }), false)
  assert.equal(vendorMayEnter({ status: 'PENDING', bannedAt: new Date() }), false)
})

// ── Ask for a review ─────────────────────────────────────────────────────────

test('a review can be asked once in seven days and not after a lift', () => {
  // 1 December 2026 09:00 in Nepal (03:15 UTC) is a Tuesday.
  const asked = new Date('2026-12-01T03:15:00Z')
  const entry = { liftedAt: null, reviewRequestedAt: asked }
  assert.equal(reviewRefusal(entry, 0, new Date(asked.getTime() + 7 * DAY - 60 * 60 * 1000)),
    'You asked for a review on Tuesday 1 December. We will reply by email.')
  assert.equal(reviewRefusal(entry, 0, new Date(asked.getTime() + 7 * DAY)), null)
  assert.equal(reviewRefusal({ liftedAt: null, reviewRequestedAt: null }, 0, asked), null)
  assert.equal(reviewRefusal({ liftedAt: new Date(), reviewRequestedAt: null }, 0, asked), 'This is no longer blocked.')
  // The day is Nepal's: 20:00 UTC on 30 November is already Tuesday 1 December there.
  const late = { liftedAt: null, reviewRequestedAt: new Date('2026-11-30T20:00:00Z') }
  assert.equal(reviewRefusal(late, 0, new Date('2026-12-02T00:00:00Z')), 'You asked for a review on Tuesday 1 December. We will reply by email.')
})

test('a vendor can ask for at most five reviews a day', () => {
  const entry = { liftedAt: null, reviewRequestedAt: null }
  assert.equal(reviewRefusal(entry, 5, new Date()), REVIEW_DAILY_REFUSAL)
  assert.equal(reviewRefusal(entry, 4, new Date()), null)
})

test('a request is open until it is answered', () => {
  const t1 = new Date('2026-12-01T03:00:00Z')
  const t2 = new Date('2026-12-02T03:00:00Z')
  assert.equal(reviewOpen({ reviewRequestedAt: t2, reviewAnsweredAt: t1 }), true)
  assert.equal(reviewOpen({ reviewRequestedAt: t1, reviewAnsweredAt: t2 }), false)
  assert.equal(reviewOpen({ reviewRequestedAt: t1, reviewAnsweredAt: null }), true)
  assert.equal(reviewOpen({ reviewRequestedAt: null, reviewAnsweredAt: null }), false)
  assert.equal(reviewOpen({ reviewRequestedAt: null, reviewAnsweredAt: t1 }), false)
})

// ── Lifts ────────────────────────────────────────────────────────────────────

test('the lift email never says back and names what still hides the shop', () => {
  assert.deepEqual(liftEmail('product', 'SEED Kettle', null), { subject: 'The block on SEED Kettle was lifted', body: LIFT_BODY })
  assert.deepEqual(liftEmail('shop', 'SEED Shop', 'This shop is paused.'),
    { subject: 'The ban on your shop SEED Shop was lifted', body: `${LIFT_BODY} This shop is paused.` })
  assert.equal(liftEmail('seller', 'SEED Seller', null).subject, 'The ban on your seller account was lifted')
  for (const kind of ['product', 'shop', 'seller']) {
    const e = liftEmail(kind, 'SEED', 'This shop is archived.')
    assert.doesNotMatch(`${e.subject} ${e.body}`, /\bback\b/i)
  }
})

test('lifting a seller ban lifts only its own shop bans', () => {
  const plan = liftPlan('vb1', [
    { id: 'sb1', vendorBanId: 'vb1', liftedAt: null },
    { id: 'sb2', vendorBanId: null, liftedAt: null },
    { id: 'sb3', vendorBanId: 'vb1', liftedAt: new Date() },
    { id: 'sb4', vendorBanId: 'vb0', liftedAt: null },
  ], [], new Set())
  assert.deepEqual(plan.shopBanIds, ['sb1'])
})

test('lifting a seller ban keeps an identity another active ban covers', () => {
  const shopBans = [{ id: 'sb1', vendorBanId: 'vb1', liftedAt: null }, { id: 'sb2', vendorBanId: null, liftedAt: null }]
  const identities = [
    { id: 'i1', key: 'PHONE:9812345678', vendorBanId: 'vb1', shopBanId: null, liftedAt: null },
    { id: 'i2', key: 'EMAIL:seller@example.invalid', vendorBanId: 'vb1', shopBanId: null, liftedAt: null },
    { id: 'i3', key: 'DARAZ_SELLER:100', vendorBanId: null, shopBanId: 'sb1', liftedAt: null },
    { id: 'i4', key: 'DARAZ_SELLER:200', vendorBanId: null, shopBanId: 'sb2', liftedAt: null },
    { id: 'i5', key: 'PAN:X1', vendorBanId: 'vb1', shopBanId: null, liftedAt: new Date() },
    { id: 'i6', key: 'PAN:Y2', vendorBanId: 'vb9', shopBanId: null, liftedAt: null },
  ]
  const plan = liftPlan('vb1', shopBans, identities, new Set(['EMAIL:seller@example.invalid']))
  assert.deepEqual(plan.identityIds, ['i1', 'i3'])
})

// ── The reconcile ────────────────────────────────────────────────────────────

test('the reconcile statements match on id, sku, item id and variant item id', () => {
  for (const cond of ['p.id = b.product_id', 'p.daraz_item_id = ANY(b.daraz_item_ids)',
    'FROM product_variants v WHERE v.product_id = p.id', 'v.daraz_item_id = ANY(b.daraz_item_ids)', 'v.sku = b.sku']) {
    assert.ok(BLOCK_MATCH_SQL.includes(cond), cond)
  }
  const [set, clear] = RECONCILE_BLOCKED_SQL
  assert.equal(RECONCILE_BLOCKED_SQL.length, 2)
  for (const sql of [set, clear]) {
    assert.ok(sql.includes(BLOCK_MATCH_SQL))
    assert.doesNotMatch(sql, /now\(\)/i)
    assert.ok(sql.includes('b.lifted_at IS NULL'))
  }
  assert.match(set, /^UPDATE products p SET blocked_at = b\.created_at FROM product_blocks b WHERE b\.lifted_at IS NULL AND p\.blocked_at IS NULL AND \(/)
  assert.match(clear, /^UPDATE products p SET blocked_at = NULL WHERE p\.blocked_at IS NOT NULL AND NOT EXISTS \(SELECT 1 FROM product_blocks b WHERE b\.lifted_at IS NULL AND \(/)
})

test('a block with no sku matches by product id only', () => {
  assert.ok(BLOCK_MATCH_SQL.includes('b.sku IS NOT NULL AND p.sku = b.sku'))
})

test('blacklist.ts has no value import line', () => {
  const code = src('src/lib/catalog/blacklist.ts')
  for (const line of code.split('\n').filter(l => /^\s*import\s/.test(l))) assert.match(line, /^\s*import\s+type\s/)
  assert.doesNotMatch(code, /\brequire\(|\bimport\(/)
})

test('the blacklist email: spec subjects, the vendor line, up to 20 names', async () => {
  const { blacklistEmail, reviewAnswerEmail } = await import('./blacklist.ts')
  const one = blacklistEmail({ kind: 'product', names: ['SEED Kettle'], reason: 'unsafe', vendorNote: 'Remove the listing.', lifted: false })
  assert.equal(one.subject, 'A product was blocked on Bala Pasa')
  assert.deepEqual(one.lines, ['SEED Kettle', vendorBlockLine('product', 'unsafe', 'Remove the listing.')])
  const many = Array.from({ length: 23 }, (_, i) => `SEED Item ${i + 1}`)
  const bulk = blacklistEmail({ kind: 'product', names: many, reason: 'other', vendorNote: null, lifted: false })
  assert.equal(bulk.subject, '23 products were blocked on Bala Pasa')
  assert.equal(bulk.lines[0], `${many.slice(0, 20).join(', ')} and 3 more`)
  assert.equal(blacklistEmail({ kind: 'shop', names: ['SEED Shop'], reason: 'fraud', vendorNote: null, lifted: false }).subject, 'Your shop SEED Shop was banned on Bala Pasa')
  assert.equal(blacklistEmail({ kind: 'seller', names: ['SEED Seller'], reason: 'fraud', vendorNote: null, lifted: false }).subject, 'Your seller account was closed on Bala Pasa')
  // A lift uses liftEmail; several products are counted in the subject and named in the body.
  const lift = blacklistEmail({ kind: 'product', names: ['SEED Kettle'], reason: 'unsafe', vendorNote: null, lifted: true })
  assert.deepEqual(lift, { subject: 'The block on SEED Kettle was lifted', lines: ['SEED Kettle', LIFT_BODY] })
  const lifts = blacklistEmail({ kind: 'product', names: ['A', 'B'], reason: 'unsafe', vendorNote: null, lifted: true })
  assert.equal(lifts.subject, 'The block on 2 products was lifted')
  const shopLift = blacklistEmail({ kind: 'shop', names: ['SEED Shop'], reason: 'fraud', vendorNote: null, lifted: true, stillHiddenBecause: 'This shop is paused.' })
  assert.deepEqual(shopLift.lines, ['SEED Shop', `${LIFT_BODY} This shop is paused.`])
  assert.deepEqual(reviewAnswerEmail({ kind: 'product', names: ['SEED Kettle'], answer: 'The item is still unsafe.' }),
    { subject: 'About your review request on Bala Pasa', lines: ['SEED Kettle', `${REVIEW_KEPT_LINE} The item is still unsafe.`] })
})

// ── Task 7: shop bans and seller bans ────────────────────────────────────────

test("shop-state's copy of the ban sentence agrees with the blacklist's", async () => {
  const shopState = await import('./shop-state.ts')
  assert.equal(shopState.LIFT_BAN_FIRST, LIFT_BAN_FIRST)
})

test('vendorMayEnter counts a missing ban column as no ban', () => {
  assert.equal(vendorMayEnter({ status: 'SUSPENDED' }), false)
  assert.equal(vendorMayEnter({ status: 'SUSPENDED', bannedAt: undefined }), false)
  assert.equal(vendorMayEnter({ status: 'ACTIVE' }), true)
})

test('a lift names what still keeps the shop hidden, and nothing when nothing does', async () => {
  const { stillHiddenBecause } = await import('./blacklist.ts')
  const f = over => ({ status: 'ACTIVE', vendorStatus: 'ACTIVE', listed: true, isPlatform: false, live: true, ...over })
  assert.equal(stillHiddenBecause(f()), null)
  assert.equal(stillHiddenBecause(f({ status: 'ARCHIVED' })), 'The shop is removed, so it stays hidden.')
  assert.equal(stillHiddenBecause(f({ vendorStatus: 'SUSPENDED' })), 'Your seller account is suspended, so your shops stay hidden.')
  assert.equal(stillHiddenBecause(f({ listed: false })), 'The shop is not listed on Bala Pasa yet.')
  assert.equal(stillHiddenBecause(f({ live: false })), 'Seller shops are not shown on Bala Pasa yet.')
  assert.equal(stillHiddenBecause(f({ status: 'PAUSED' })), 'The shop is paused.')
  // The first reason wins: removed before suspended before not listed.
  assert.equal(stillHiddenBecause(f({ status: 'ARCHIVED', vendorStatus: 'SUSPENDED', listed: false })), 'The shop is removed, so it stays hidden.')
  assert.equal(stillHiddenBecause(f({ vendorStatus: 'SUSPENDED', listed: false, live: false })), 'Your seller account is suspended, so your shops stay hidden.')
  // A seller lift asks about the account alone.
  assert.equal(stillHiddenBecause({ vendorStatus: 'SUSPENDED', live: true }), 'Your seller account is suspended, so your shops stay hidden.')
  assert.equal(stillHiddenBecause({ vendorStatus: 'ACTIVE', live: true }), null)
  for (const line of [stillHiddenBecause(f({ status: 'PAUSED' })), stillHiddenBecause(f({ listed: false }))]) {
    assert.doesNotMatch(line, /is back/i)
  }
})

// -- Task 8: the admin's review request email ---------------------------------

test('the review request email names up to 20 entries and quotes the message, for the admin', async () => {
  const { reviewRequestEmail } = await import('./blacklist.ts')
  const one = reviewRequestEmail({ kind: 'product', names: ['SEED Kettle'], message: 'We changed the listing.' })
  assert.equal(one.subject, 'A seller asked for a review of a blocked product')
  assert.deepEqual(one.lines, ['SEED Kettle', 'Their message: We changed the listing.', 'Keep the block with an answer, or lift it, on the blacklist page.'])
  assert.equal(one.path, '/admin/blacklist?tab=products&state=review')
  const many = Array.from({ length: 23 }, (_, i) => `SEED Item ${i + 1}`)
  const bulk = reviewRequestEmail({ kind: 'product', names: many, message: 'x' })
  assert.equal(bulk.subject, 'A seller asked for a review of 23 blocked products')
  assert.equal(bulk.lines[0], `${many.slice(0, 20).join(', ')} and 3 more`)
  const shop = reviewRequestEmail({ kind: 'shop', names: ['SEED Shop'], message: 'x' })
  assert.equal(shop.subject, 'A seller asked for a review of the ban on SEED Shop')
  assert.equal(shop.path, '/admin/blacklist?tab=shops&state=review')
  const seller = reviewRequestEmail({ kind: 'seller', names: ['SEED Seller'], message: 'x' })
  assert.equal(seller.subject, 'A seller asked for a review of their seller ban')
  assert.equal(seller.path, '/admin/blacklist?tab=sellers&state=review')
})

test('two review requests of one vendor never share a time, so each counts toward the five a day', () => {
  const now = new Date('2026-12-08T06:00:00.123Z')
  assert.equal(reviewStamp(now, null), now)
  assert.equal(reviewStamp(now, new Date('2026-12-08T05:59:59.000Z')), now)
  // The same millisecond as the vendor's latest request, or a clock that went back: one millisecond after it.
  assert.equal(reviewStamp(now, new Date(now)).toISOString(), '2026-12-08T06:00:00.124Z')
  assert.equal(reviewStamp(now, new Date('2026-12-08T06:00:00.130Z')).toISOString(), '2026-12-08T06:00:00.131Z')
  // Five requests that all arrive in one millisecond are five distinct times.
  let latest = null
  const times = new Set()
  for (let i = 0; i < 5; i++) { latest = reviewStamp(now, latest); times.add(latest.getTime()) }
  assert.equal(times.size, 5)
})
