import test from 'node:test'
import assert from 'node:assert/strict'
import { canChangeOwner, canRemoveMember, validGrants, inviteMatches, validApplication, canGrantOwnership, canClaimOwnership, ownerRecipients, ALREADY_OWNED } from './team-rules.ts'

const OWNER_ERROR = 'A vendor needs at least one owner'
const one = [{ id: 'm1', isOwner: true }, { id: 'm2', isOwner: false }]
const two = [{ id: 'm1', isOwner: true }, { id: 'm2', isOwner: true }]

test('the only owner cannot be demoted', () => {
  assert.deepEqual(canChangeOwner(one, 'm1', false), { ok: false, error: OWNER_ERROR })
})

test('one of two owners can be demoted', () => {
  assert.deepEqual(canChangeOwner(two, 'm1', false), { ok: true })
})

test('any member can be made an owner', () => {
  assert.deepEqual(canChangeOwner(one, 'm2', true), { ok: true })
})

test('changing ownership of someone who is not a member is refused', () => {
  assert.equal(canChangeOwner(one, 'ghost', true).ok, false)
})

test('the only owner cannot be removed', () => {
  assert.deepEqual(canRemoveMember(one, 'm1'), { ok: false, error: OWNER_ERROR })
})

test('a non-owner, or one of two owners, can be removed', () => {
  assert.deepEqual(canRemoveMember(one, 'm2'), { ok: true })
  assert.deepEqual(canRemoveMember(two, 'm2'), { ok: true })
})

test('removing someone who is not a member is refused', () => {
  assert.equal(canRemoveMember(one, 'ghost').ok, false)
})

const SHOPS = ['s1', 's2']

test('grants: a role on one shop, on several, or on all shops is accepted', () => {
  assert.deepEqual(validGrants([{ shopId: 's1', role: 'PACKER' }], SHOPS), [{ shopId: 's1', role: 'PACKER' }])
  assert.deepEqual(validGrants([{ shopId: null, role: 'MANAGER' }], SHOPS), [{ shopId: null, role: 'MANAGER' }])
  assert.equal(validGrants([{ shopId: 's1', role: 'MANAGER' }, { shopId: 's2', role: 'PACKER' }], SHOPS).length, 2)
})

test('grants: a shop of another vendor is refused', () => {
  assert.equal(validGrants([{ shopId: 'other', role: 'PACKER' }], SHOPS), null)
})

test('grants: an unknown role, including OWNER, is refused', () => {
  assert.equal(validGrants([{ shopId: 's1', role: 'OWNER' }], SHOPS), null)
  assert.equal(validGrants([{ shopId: 's1', role: 'ADMIN' }], SHOPS), null)
})

test('grants: nothing, or something that is not a list, is refused', () => {
  assert.equal(validGrants([], SHOPS), null)
  assert.equal(validGrants('MANAGER', SHOPS), null)
  assert.equal(validGrants([null], SHOPS), null)
})

test('grants: the same shop twice is refused', () => {
  assert.equal(validGrants([{ shopId: 's1', role: 'PACKER' }, { shopId: 's1', role: 'MANAGER' }], SHOPS), null)
})

test('grants: extra fields are dropped', () => {
  assert.deepEqual(validGrants([{ shopId: 's1', role: 'PACKER', isOwner: true }], SHOPS), [{ shopId: 's1', role: 'PACKER' }])
})

const NOW = new Date('2026-12-01T12:00:00Z')
const invite = { email: 'Packer@Example.com', expiresAt: new Date('2026-12-05T00:00:00Z'), acceptedAt: null }

test('an invite is accepted by the invited address, whatever its letter case', () => {
  assert.deepEqual(inviteMatches(invite, 'packer@example.com', NOW), { ok: true })
})

test('an invite opened by a different account is refused', () => {
  assert.deepEqual(inviteMatches(invite, 'someone@else.com', NOW), { ok: false, error: 'This invite was sent to a different email address' })
})

test('an expired invite is refused', () => {
  assert.deepEqual(inviteMatches({ ...invite, expiresAt: new Date('2026-12-01T11:59:59Z') }, 'packer@example.com', NOW),
    { ok: false, error: 'This invite has expired' })
})

test('a used invite is refused, before anything else', () => {
  assert.deepEqual(inviteMatches({ ...invite, acceptedAt: NOW }, 'someone@else.com', NOW), { ok: false, error: 'This invite has already been used' })
})

const application = { name: 'Ram Gadgets', contactName: 'Ram Thapa', phone: '9801234567', email: 'ram@example.com', pan: '123456789' }

test('a complete application is accepted and trimmed', () => {
  assert.deepEqual(validApplication({ ...application, name: '  Ram Gadgets ' }), { ok: true, data: application })
})

test('an application with a missing field names it', () => {
  assert.deepEqual(validApplication({ ...application, pan: ' ' }), { ok: false, error: 'PAN number is required' })
  assert.deepEqual(validApplication({ ...application, name: '' }), { ok: false, error: 'Business name is required' })
  assert.equal(validApplication(null).ok, false)
})

test('an application with a bad email or phone is refused', () => {
  assert.deepEqual(validApplication({ ...application, email: 'not-an-email' }), { ok: false, error: 'Enter a valid email address' })
  assert.deepEqual(validApplication({ ...application, phone: '12' }), { ok: false, error: 'Enter a valid phone number' })
})

test('ownership of the platform\'s own vendor cannot be handed out: its owners are the platform admins', () => {
  assert.deepEqual(canGrantOwnership({ isPlatform: true }), { ok: false, error: 'Owners of this account are the platform admins' })
  assert.deepEqual(canGrantOwnership({ isPlatform: false }), { ok: true })
})

test('a claim link makes its holder the owner only while the vendor has none, and never on the platform\'s own vendor', () => {
  assert.deepEqual(canClaimOwnership({ isPlatform: false }, 0), { ok: true })
  assert.deepEqual(canClaimOwnership({ isPlatform: false }, 1), { ok: false, error: ALREADY_OWNED })
  assert.deepEqual(canClaimOwnership({ isPlatform: true }, 0), { ok: false, error: 'Owners of this account are the platform admins' })
})

test('owner notices go to the owners; with none, to the claim link\'s address; with no link, to the platform', () => {
  const base = { isPlatform: false, owners: [], claimEmail: null, adminEmail: null }
  assert.deepEqual(ownerRecipients({ ...base, owners: ['a@x.com', 'b@x.com'], claimEmail: 'c@x.com', adminEmail: 'admin@x.com' }), ['a@x.com', 'b@x.com'])
  assert.deepEqual(ownerRecipients({ ...base, claimEmail: ' c@x.com ', adminEmail: 'admin@x.com' }), ['c@x.com'])
  assert.deepEqual(ownerRecipients({ ...base, adminEmail: 'admin@x.com' }), ['admin@x.com'])
  assert.deepEqual(ownerRecipients({ ...base, claimEmail: ' ', adminEmail: ' ' }), [])
})

test('the platform\'s own vendor never falls back to the admin address', () => {
  assert.deepEqual(ownerRecipients({ isPlatform: true, owners: [], claimEmail: null, adminEmail: 'admin@x.com' }), [])
  assert.deepEqual(ownerRecipients({ isPlatform: true, owners: ['a@x.com'], claimEmail: null, adminEmail: 'admin@x.com' }), ['a@x.com'])
})
