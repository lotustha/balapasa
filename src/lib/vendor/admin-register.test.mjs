// The admin's "Register vendor" and the owner's claim link. The decisions are pure (team-rules.ts,
// slug.ts, blacklist.ts) and run here; that the database code uses them in the right order is
// checked on its source, as the other vendor tests do.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { checkRegistration, registrationIdentities, inviteMatches, canClaimOwnership, canResendClaim, claimLinkEmail, ownerRecipients, ALREADY_OWNED } from './team-rules.ts'
import { shopNameProblem } from './slug.ts'
import { identitiesOf, identityHit, LIFT_SELLER_BAN_FIRST } from '../catalog/blacklist.ts'

const src = path => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
function body(source, name) {
  const start = source.search(new RegExp(`^(?:export )?(?:async )?function ${name}\\b`, 'm'))
  assert.ok(start >= 0, `${name} not found`)
  return source.slice(start, source.indexOf('\n}\n', start) + 3)
}

const form = { name: 'Ram Gadgets', contactName: 'Ram Thapa', phone: '9801234567', email: 'Ram@Example.com', pan: '123456789' }

// ── Validation ───────────────────────────────────────────────────────────────

test('a registration needs the same details as an application', () => {
  assert.deepEqual(checkRegistration({ ...form, pan: '' }, shopNameProblem), { ok: false, error: 'PAN number is required' })
  assert.deepEqual(checkRegistration({ ...form, email: 'nope' }, shopNameProblem), { ok: false, error: 'Enter a valid email address' })
  assert.deepEqual(checkRegistration({ ...form, phone: '12' }, shopNameProblem), { ok: false, error: 'Enter a valid phone number' })
  assert.equal(checkRegistration(null, shopNameProblem).ok, false)
})

test('the first shop takes the business name and phone unless others are given; the email is lowercased', () => {
  const r = checkRegistration(form, shopNameProblem)
  assert.equal(r.ok, true)
  assert.deepEqual(r.data.shop, { name: 'Ram Gadgets', phone: '9801234567', pickupAddress: '' })
  assert.equal(r.data.vendor.email, 'ram@example.com')
  const own = checkRegistration({ ...form, shopName: ' Ram Mobiles ', shopPhone: '01-5550000', pickupAddress: ' New Road, Kathmandu ' }, shopNameProblem)
  assert.deepEqual(own.data.shop, { name: 'Ram Mobiles', phone: '01-5550000', pickupAddress: 'New Road, Kathmandu' })
})

test('a shop name the seller could not use is refused here too', () => {
  assert.deepEqual(checkRegistration({ ...form, shopName: '<b>Shop</b>' }, shopNameProblem), { ok: false, error: 'A shop name cannot contain < or >' })
})

// ── Blacklist ────────────────────────────────────────────────────────────────

test('a registration is refused when its phone, the shop phone, its email, its PAN or the existing account\'s phone is blocked', () => {
  const r = checkRegistration({ ...form, shopPhone: '9811111111' }, shopNameProblem).data
  const ids = identitiesOf(registrationIdentities(r, { phone: '9822222222' }))
  const hit = key => identityHit(ids, new Set([key]))
  assert.equal(hit('PHONE:9801234567'), true)
  assert.equal(hit('PHONE:9811111111'), true)
  assert.equal(hit('PHONE:9822222222'), true)
  assert.equal(hit('EMAIL:ram@example.com'), true)
  assert.equal(hit('PAN:123456789'), true)
  assert.equal(hit('PHONE:9800000000'), false)
  // No account with that email yet: only the business's own details.
  assert.equal(identityHit(identitiesOf(registrationIdentities(r, null)), new Set(['PHONE:9822222222'])), false)
})

test('registerVendor checks the blacklist before it writes anything, and says so in the admin\'s sentence', () => {
  const reg = body(src('src/lib/vendor/admin-register.ts'), 'registerVendor')
  assert.match(reg, /isIdentityBlocked\(identitiesOf\(registrationIdentities\(checked\.data, existing\)\)\)\) return fail\(IDENTITY_MATCH_ADMIN, 409\)/)
  assert.ok(reg.indexOf('isIdentityBlocked(') < reg.indexOf('$transaction('), 'the check comes after the write')
})

test('the vendor, its first shop and the claim link are written in one transaction', () => {
  const reg = body(src('src/lib/vendor/admin-register.ts'), 'registerVendor')
  const tx = reg.slice(reg.indexOf('$transaction('))
  assert.match(tx, /tx\.vendor\.create\(\{\n\s+data: \{ \.\.\.vendor, status: 'ACTIVE', submittedAt: now, approvedAt: now \}/)
  assert.match(tx, /insertShop\(tx, row\.id,/)
  assert.match(tx, /tx\.vendorInvite\.create\(\{\n\s+data: \{ vendorId: row\.id, email: vendor\.email, grants: \[\], asOwner: true, tokenHash: claim\.tokenHash, invitedBy: adminId, expiresAt: claim\.expiresAt \}/)
  // The email goes after the commit: a failed transaction mails nobody a dead link.
  assert.ok(reg.indexOf('sendOwnerInviteEmail(') > reg.lastIndexOf('}))'))
})

// ── The owner's claim ────────────────────────────────────────────────────────

const NOW = new Date('2026-12-10T08:00:00Z')

/** acceptInvite's owner decisions, in its order: the link itself, then the owners counted under the lock. */
function claim(invite, vendor, email) {
  const link = inviteMatches(invite, email, NOW)
  if (!link.ok) return link
  return canClaimOwnership(vendor, vendor.owners)
}

test('a claim link makes its holder the owner once', () => {
  const invite = { email: 'ram@example.com', expiresAt: new Date('2026-12-17T08:00:00Z'), acceptedAt: null }
  const vendor = { isPlatform: false, owners: 0 }
  assert.deepEqual(claim(invite, vendor, 'Ram@Example.com'), { ok: true })
  // After the claim: the link is used and the vendor has its owner.
  assert.deepEqual(claim({ ...invite, acceptedAt: NOW }, { ...vendor, owners: 1 }, 'ram@example.com'), { ok: false, error: 'This invite has already been used' })
})

test('a claim is refused when the vendor already has an owner, and on the platform\'s own vendor', () => {
  const invite = { email: 'ram@example.com', expiresAt: new Date('2026-12-17T08:00:00Z'), acceptedAt: null }
  assert.deepEqual(claim(invite, { isPlatform: false, owners: 1 }, 'ram@example.com'), { ok: false, error: ALREADY_OWNED })
  assert.equal(claim(invite, { isPlatform: true, owners: 0 }, 'ram@example.com').ok, false)
  assert.equal(claim(invite, { isPlatform: false, owners: 0 }, 'someone@else.com').ok, false)
})

test('acceptInvite counts the owners inside its transaction, after locking the vendor row, and grants no shop roles to an owner', () => {
  const accept = body(src('src/lib/vendor/team.ts'), 'acceptInvite')
  const tx = accept.slice(accept.indexOf('$transaction('))
  const lock = tx.indexOf('FROM vendors WHERE id = ${invite.vendorId} FOR UPDATE')
  const count = tx.indexOf('tx.vendorMember.count({ where: { vendorId: invite.vendorId, isOwner: true } })')
  assert.ok(lock > 0 && count > lock, 'the owners are counted under the lock')
  assert.ok(count < tx.indexOf('tx.vendorInvite.updateMany('), 'the count comes before the claim')
  assert.match(tx, /canClaimOwnership\(\{ isPlatform: invite\.vendor\.isPlatform \}, owners\)/)
  assert.match(tx, /create: \{ vendorId: invite\.vendorId, profileId, \.\.\.\(invite\.asOwner \? \{ isOwner: true \} : \{\}\) \}/)
  assert.match(tx, /update: invite\.asOwner \? \{ isOwner: true \} : \{\}/)
  assert.match(accept, /const grants = invite\.asOwner \? \[\] :/)
  // The platform's own vendor is refused before anything is written.
  assert.ok(accept.indexOf('canGrantOwnership({ isPlatform: invite.vendor.isPlatform })') < accept.indexOf('$transaction('))
})

test('insertShop is exported for Daraz connect, and createShop still makes its shop through it', () => {
  const q = src('src/lib/vendor/queries.ts')
  assert.match(q, /^export async function insertShop\(tx: Prisma\.TransactionClient, vendorId: string, input: NewShop\)/m)
  assert.match(body(q, 'createShop'), /withSlugRetry\(\(\) =>/)
  assert.match(body(src('src/lib/vendor/admin-register.ts'), 'addShopForVendor'), /SELECT 1 AS ok FROM vendors WHERE id = \$\{vendorId\} AND banned_at IS NULL FOR UPDATE/)
})

// ── A new claim link ─────────────────────────────────────────────────────────

test('a new claim link goes to the vendor\'s email, or to a corrected one, lowercased', () => {
  assert.deepEqual(claimLinkEmail(undefined, 'Ram@Example.com'), { ok: true, email: 'ram@example.com', changed: false })
  assert.deepEqual(claimLinkEmail('  ', 'ram@example.com'), { ok: true, email: 'ram@example.com', changed: false })
  assert.deepEqual(claimLinkEmail(' RAM@example.com ', 'ram@example.com'), { ok: true, email: 'ram@example.com', changed: false })
  assert.deepEqual(claimLinkEmail('Ram@Gmail.com', 'ram@exmaple.com'), { ok: true, email: 'ram@gmail.com', changed: true })
  assert.deepEqual(claimLinkEmail('nope', 'ram@example.com'), { ok: false, error: 'Enter a valid email address' })
})

test('a new claim link is refused once the seller has an owner, on the platform vendor, and while the seller is banned', () => {
  assert.deepEqual(canResendClaim({ isPlatform: false, banned: false }, 0), { ok: true })
  assert.deepEqual(canResendClaim({ isPlatform: false, banned: false }, 1), { ok: false, error: ALREADY_OWNED })
  assert.equal(canResendClaim({ isPlatform: true, banned: false }, 0).ok, false)
  // The pure rules are import-free, so the sentence is written out; it must stay the blacklist's.
  assert.deepEqual(canResendClaim({ isPlatform: false, banned: true }, 0), { ok: false, error: LIFT_SELLER_BAN_FIRST })
})

test('resendClaimLink checks a corrected address against the blacklist, then locks, counts, replaces the old links, and mails after the commit', () => {
  const fn = body(src('src/lib/vendor/admin-register.ts'), 'resendClaimLink')
  const tx = fn.slice(fn.indexOf('$transaction('))
  assert.ok(fn.indexOf('isIdentityBlocked(') > 0 && fn.indexOf('isIdentityBlocked(') < fn.indexOf('$transaction('), 'the blacklist is asked before the write')
  const lock = tx.indexOf('FROM vendors WHERE id = ${vendorId} FOR UPDATE')
  const count = tx.indexOf('tx.vendorMember.count({ where: { vendorId, isOwner: true } })')
  const del = tx.indexOf('tx.vendorInvite.deleteMany({ where: { vendorId, asOwner: true, acceptedAt: null } })')
  const create = tx.indexOf('tx.vendorInvite.create(')
  assert.ok(lock > 0 && count > lock && del > count && create > del, 'lock, count, delete, create, in that order')
  assert.match(tx, /canResendClaim\(\{ isPlatform: vendor\.isPlatform, banned: rows\[0\]\.banned \}, owners\)/)
  assert.match(tx, /data: \{ vendorId, email: target\.email, grants: \[\], asOwner: true, tokenHash: claim\.tokenHash, invitedBy: adminId, expiresAt: claim\.expiresAt \}/)
  assert.match(tx, /if \(target\.changed\) await tx\.vendor\.update\(\{ where: \{ id: vendorId \}, data: \{ email: target\.email \} \}\)/)
  // The email goes after the commit: a refused or failed transaction mails nobody a dead link.
  assert.ok(fn.indexOf('sendOwnerInviteEmail(') > fn.indexOf('if (refusal) return fail('))
})

test('the claim route is ADMIN-only, and /api/admin/vendors is ADMIN in the access map too', () => {
  const route = src('src/app/api/admin/vendors/[id]/claim/route.ts')
  assert.match(route, /requireRole\('ADMIN'\)/)
  assert.match(route, /resendClaimLink\(guard\.user\.sub, id, await body\(req\)\)/)
  assert.match(src('src/lib/admin-access.ts'), /const ADMIN_API = \[[^\]]*'vendors'/)
})

// ── Notices before the claim ─────────────────────────────────────────────────

test('an unclaimed seller\'s notices go to its live claim link\'s address, else to the platform\'s address', () => {
  assert.deepEqual(ownerRecipients({ isPlatform: false, owners: [], claimEmail: 'ram@example.com', adminEmail: 'orders@site.com' }), ['ram@example.com'])
  assert.deepEqual(ownerRecipients({ isPlatform: false, owners: [], claimEmail: null, adminEmail: 'orders@site.com' }), ['orders@site.com'])
  assert.deepEqual(ownerRecipients({ isPlatform: false, owners: ['o@x.com'], claimEmail: 'ram@example.com', adminEmail: 'orders@site.com' }), ['o@x.com'])
})

test('owner notices and shop-manager notices both fall back through unclaimedRecipients, for unowned non-platform vendors only', () => {
  const helper = body(src('src/lib/vendor/unclaimed.ts'), 'unclaimedRecipients')
  assert.match(helper, /where: \{ id: \{ in: vendorIds \}, isPlatform: false, members: \{ none: \{ isOwner: true \} \} \}/)
  assert.match(helper, /invites: \{ where: \{ asOwner: true, acceptedAt: null, expiresAt: \{ gt: new Date\(\) \} \}/)
  assert.match(helper, /ownerRecipients\(/)
  assert.match(body(src('src/lib/vendor-orders/admin.ts'), 'ownerEmails'), /await unclaimedRecipients\(unowned\)/)
  const managers = body(src('src/lib/vendor-orders/notices.ts'), 'managerEmails')
  assert.ok(managers.indexOf('if (emails.length) return emails') < managers.indexOf('unclaimedRecipients('), 'members first, the fallback only with none')
  assert.match(managers, /unclaimedRecipients\(\[shop\.vendorId\]\)/)
})
