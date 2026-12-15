import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  orderPhoneAccounts, pickPhoneAccount, pickResetAccount, signupTaken, linkTaken, googleDecision,
  googleConfig, googleEmail, googleName, cleanName, cleanCode, MAX_LOGIN_CANDIDATES, codeSubject, googleClaim, isOwnPlaceholder,
} from './phone-login-rules.ts'
import { placeholderEmail, hashCode, checkCode } from './phone-auth.ts'

const day = (d) => new Date(`2026-12-${String(d).padStart(2, '0')}T00:00:00Z`)
const acct = (id, { role = 'CUSTOMER', verified = null, created = 1, email = `${id}@example.com` } = {}) =>
  ({ id, email, role, phoneVerifiedAt: verified ? day(verified) : null, createdAt: day(created) })

test('accounts order: confirmed first, then newest', () => {
  const rows = [acct('old', { created: 1 }), acct('new', { created: 9 }), acct('ver', { verified: 2, created: 2 })]
  assert.deepEqual(orderPhoneAccounts(rows).map(r => r.id), ['ver', 'new', 'old'])
  assert.deepEqual(rows.map(r => r.id), ['old', 'new', 'ver'], 'input is not reordered')
})

test('phone login signs into the first account whose password matches', async () => {
  const rows = [acct('a', { created: 1 }), acct('b', { created: 5 }), acct('v', { verified: 3 })]
  const asked = []
  const pick = await pickPhoneAccount(rows, async (r) => { asked.push(r.id); return r.id === 'a' })
  assert.equal(pick?.id, 'a')
  assert.deepEqual(asked, ['v', 'b', 'a'])
})

test('phone login: unverified duplicate with a different password does not hijack', async () => {
  const rows = [acct('mine', { verified: 1 }), acct('dup', { created: 9 })]
  const pick = await pickPhoneAccount(rows, async (r) => r.id === 'dup')
  assert.equal(pick?.id, 'dup', 'each account still needs its own password')
  assert.equal(await pickPhoneAccount(rows, async () => false), null)
  assert.equal(await pickPhoneAccount([], async () => true), null)
})

test('phone login asks at most MAX_LOGIN_CANDIDATES accounts', async () => {
  const rows = Array.from({ length: 9 }, (_, i) => acct(`r${i}`, { created: i + 1 }))
  let n = 0
  assert.equal(await pickPhoneAccount(rows, async () => { n++; return false }), null)
  assert.equal(n, MAX_LOGIN_CANDIDATES)
})

test('reset: customers only, confirmed first, else newest', () => {
  const pick = (rows) => pickResetAccount(rows, placeholderEmail('9800000001'))?.id ?? null
  assert.equal(pick([acct('adm', { role: 'ADMIN', verified: 1 })]), null)
  assert.equal(pick([acct('st', { role: 'STAFF', verified: 1 })]), null)
  assert.equal(pick([]), null)
  assert.equal(pick([acct('adm', { role: 'ADMIN', verified: 1 }), acct('c', { verified: 2 })]), 'c')
  assert.equal(pick([acct('a', { verified: 1, created: 1 }), acct('b', { verified: 2, created: 4 })]), 'b')
})

test('reset never takes over an unverified email account that only has the number typed in', () => {
  const pick = (rows) => pickResetAccount(rows, placeholderEmail('9800000001'))?.id ?? null
  assert.equal(pick([acct('mail')]), null, 'unverified email account alone')
  assert.equal(pick([acct('mail', { created: 9 }), acct('ver', { verified: 1, created: 1 })]), 'ver', 'verified beats newer unverified')
  assert.equal(pick([acct('mail', { created: 9 }), acct('ph', { created: 1, email: 'p9800000001@phone.invalid' })]), 'ph', 'phone-only unverified is allowed')
  assert.equal(pick([acct('ph', { role: 'ADMIN', email: 'p9800000001@phone.invalid' })]), null)
  assert.equal(pick([acct('sq', { email: 'p9812345678@phone.invalid' })]), null, 'a placeholder for a different number does not own this one')
})

test('a link code is bound to the account that asked for it', () => {
  const secret = 'x'.repeat(32)
  const now = new Date('2026-12-15T10:00:00Z')
  const row = (hash) => ({ codeHash: hash, attempts: 0, expiresAt: new Date(now.getTime() + 60_000), usedAt: null })
  const forA = hashCode('123456', codeSubject('9800000001', 'link', 'user-a'), 'link', secret)
  assert.equal(checkCode(row(forA), hashCode('123456', codeSubject('9800000001', 'link', 'user-a'), 'link', secret), now), 'ok')
  assert.equal(checkCode(row(forA), hashCode('123456', codeSubject('9800000001', 'link', 'user-b'), 'link', secret), now), 'wrong')
  assert.equal(codeSubject('9800000001', 'signup', 'user-a'), '9800000001')
  assert.equal(codeSubject('9800000001', 'reset'), '9800000001')
  assert.throws(() => codeSubject('9800000001', 'link'))
  assert.throws(() => codeSubject('9800000001', 'link', ''))
})

test('sign-up is refused for a confirmed number or an earlier phone-only sign-up', () => {
  assert.equal(signupTaken([], placeholderEmail('9800000001')), false)
  assert.equal(signupTaken([acct('a')], placeholderEmail('9800000001')), false, 'an old unconfirmed email account does not block')
  assert.equal(signupTaken([acct('a', { verified: 1 })], placeholderEmail('9800000001')), true)
  assert.equal(signupTaken([acct('p', { email: 'p9800000001@phone.invalid' })], placeholderEmail('9800000001')), true)
  assert.equal(signupTaken([acct('p', { email: 'P9800000001@Phone.Invalid' })], placeholderEmail('9800000001')), true)
  assert.equal(signupTaken([acct('x', { email: 'p9812345678@phone.invalid' })], placeholderEmail('9800000001')), false,
    'a placeholder for a different number does not count')
})

test('link is refused only when another account has the number confirmed', () => {
  assert.equal(linkTaken([acct('me', { verified: 1 })], 'me'), false)
  assert.equal(linkTaken([acct('other')], 'me'), false)
  assert.equal(linkTaken([acct('other', { verified: 1 })], 'me'), true)
})

test('google: create, sign in a customer, refuse staff', () => {
  assert.equal(googleDecision(null), 'create')
  assert.equal(googleDecision({ role: 'CUSTOMER' }), 'sign-in')
  assert.equal(googleDecision({ role: 'ADMIN' }), 'refuse')
  assert.equal(googleDecision({ role: 'STAFF' }), 'refuse')
  assert.equal(googleDecision({ role: 'MANAGER' }), 'refuse')
})

test('google is enabled only when both settings are set', () => {
  assert.deepEqual(googleConfig({}), { enabled: false, audiences: [], serverClientId: null })
  assert.equal(googleConfig({ GOOGLE_OAUTH_CLIENT_IDS: 'a' }).enabled, false)
  assert.equal(googleConfig({ GOOGLE_OAUTH_SERVER_CLIENT_ID: 's' }).enabled, false)
  assert.equal(googleConfig({ GOOGLE_OAUTH_CLIENT_IDS: ' , ', GOOGLE_OAUTH_SERVER_CLIENT_ID: 's' }).enabled, false)
  assert.deepEqual(googleConfig({ GOOGLE_OAUTH_CLIENT_IDS: ' a, b ,', GOOGLE_OAUTH_SERVER_CLIENT_ID: ' s ' }),
    { enabled: true, audiences: ['a', 'b'], serverClientId: 's' })
})

test('google email must be verified (boolean true)', () => {
  assert.equal(googleEmail({ email: 'x@gmail.com', email_verified: true }), 'x@gmail.com')
  assert.equal(googleEmail({ email: 'x@gmail.com', email_verified: 'true' }), null)
  assert.equal(googleEmail({ email: 'x@gmail.com' }), null)
  assert.equal(googleEmail({ email_verified: true }), null)
  assert.equal(googleName({ name: '  Ram  ' }), 'Ram')
  assert.equal(googleName({}), null)
  assert.equal(googleName({ name: 'x'.repeat(100) }).length, 80)
})

test('name and code cleaning', () => {
  assert.equal(cleanName('  Sita '), 'Sita')
  assert.equal(cleanName('   '), null)
  assert.equal(cleanName('x'.repeat(81)), null)
  assert.equal(cleanName(5), null)
  assert.equal(cleanCode('012 345'), '012345')
  assert.equal(cleanCode('12345'), null)
  assert.equal(cleanCode('abcdef'), null)
  assert.equal(cleanCode(123456), null, 'a number would lose leading zeros')
  assert.equal(cleanCode(undefined), null)
})

test('google on an unconfirmed email confirms it and removes any password', () => {
  const now = new Date('2026-12-15T10:00:00Z')
  assert.equal(googleClaim({ emailVerifiedAt: now, password: 'hash' }, now), null, 'confirmed email: untouched')
  assert.deepEqual(googleClaim({ emailVerifiedAt: null, password: 'hash' }, now),
    { data: { emailVerifiedAt: now, password: null, sessionVersion: { increment: 1 } }, passwordCleared: true })
  assert.deepEqual(googleClaim({ emailVerifiedAt: null, password: null }, now),
    { data: { emailVerifiedAt: now, password: null }, passwordCleared: false })
})

test('own placeholder: exact match for this number only', () => {
  assert.equal(isOwnPlaceholder('p9800000001@phone.invalid', placeholderEmail('9800000001')), true)
  assert.equal(isOwnPlaceholder(' P9800000001@PHONE.INVALID ', placeholderEmail('9800000001')), true)
  assert.equal(isOwnPlaceholder('p9800000002@phone.invalid', placeholderEmail('9800000001')), false)
  assert.equal(isOwnPlaceholder('xp9800000001@phone.invalid', placeholderEmail('9800000001')), false)
})
