import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveAccess, abilitiesFor } from './access.ts'

const A = { id: 'vA', name: 'Alpha', status: 'ACTIVE', isPlatform: false, shops: [{ id: 'a1', status: 'ACTIVE' }, { id: 'a2', status: 'ACTIVE' }] }
const B = { id: 'vB', name: 'Beta', status: 'ACTIVE', isPlatform: false, shops: [{ id: 'b1', status: 'ACTIVE' }] }
const PLATFORM = { id: 'vP', name: 'Bala Pasa', status: 'ACTIVE', isPlatform: true, shops: [{ id: 'p1', status: 'ACTIVE' }] }

const resolve = (memberships, vendors, extra = {}) =>
  resolveAccess({ profileId: 'u1', platformRole: 'CUSTOMER', memberships, vendors, ...extra })

test('abilities: an owner has all eight, a manager four, a packer one', () => {
  assert.equal(abilitiesFor('OWNER').size, 8)
  assert.deepEqual([...abilitiesFor('MANAGER')].sort(), ['catalog.view', 'orders.view', 'shop.edit', 'synclog.view'])
  assert.deepEqual([...abilitiesFor('PACKER')], ['orders.view'])
})

test('a manager sees the products of their own shop and not of another', () => {
  const access = resolve([{ vendorId: 'vA', isOwner: false, shopRoles: [{ shopId: 'a1', role: 'MANAGER' }] }], [A, B])
  assert.equal(access.can('catalog.view', 'a1'), true)
  assert.equal(access.can('catalog.view', 'a2'), false) // same vendor, a shop they have no role on
  assert.equal(access.can('catalog.view', 'b1'), false) // another vendor's shop
  assert.deepEqual(access.shopsWith('catalog.view'), ['a1'])
  // The price rule is the owner's: seeing products gives no vendor-wide ability.
  assert.equal(access.can('shops.manage'), false)
})

test('a packer sees no products', () => {
  const access = resolve([{ vendorId: 'vA', isOwner: false, shopRoles: [{ shopId: null, role: 'PACKER' }] }], [A, B])
  assert.equal(access.can('catalog.view'), false)
  assert.equal(access.can('catalog.view', 'a1'), false)
  assert.deepEqual(access.shopsWith('catalog.view'), [])
  // A packer on one shop and manager on another sees only the managed shop's products.
  const mixed = resolve([{ vendorId: 'vA', isOwner: false, shopRoles: [{ shopId: 'a1', role: 'MANAGER' }, { shopId: 'a2', role: 'PACKER' }] }], [A])
  assert.deepEqual(mixed.shopsWith('catalog.view'), ['a1'])
})

test('an owner sees the products of every shop of their vendor, and none while it is not active', () => {
  const access = resolve([{ vendorId: 'vA', isOwner: true, shopRoles: [] }], [A, B])
  assert.deepEqual(access.shopsWith('catalog.view'), ['a1', 'a2'])
  assert.equal(access.can('catalog.view', 'b1'), false)
  const suspended = resolve([{ vendorId: 'vA', isOwner: true, shopRoles: [] }], [{ ...A, status: 'SUSPENDED' }])
  assert.deepEqual(suspended.shopsWith('catalog.view'), [])
})

test('an owner can do everything in their own vendor and nothing in another', () => {
  const access = resolve([{ vendorId: 'vA', isOwner: true, shopRoles: [] }], [A, B])
  assert.equal(access.vendorId, 'vA')
  assert.equal(access.isOwner, true)
  assert.equal(access.can('team.manage'), true)
  assert.equal(access.can('daraz.connect', 'a1'), true)
  assert.equal(access.can('orders.view', 'a2'), true)
  assert.equal(access.can('orders.view', 'b1'), false)
  assert.equal(access.can('daraz.connect', 'b1'), false)
  assert.deepEqual(access.shopIds, ['a1', 'a2'])
})

test('a packer on one shop sees that shop\'s orders and nothing else', () => {
  const access = resolve([{ vendorId: 'vA', isOwner: false, shopRoles: [{ shopId: 'a1', role: 'PACKER' }] }], [A, B])
  assert.equal(access.can('orders.view', 'a1'), true)
  assert.equal(access.can('orders.view', 'a2'), false)
  assert.equal(access.can('synclog.view', 'a1'), false)
  assert.equal(access.can('shop.edit', 'a1'), false)
  assert.equal(access.can('daraz.connect', 'a1'), false)
  assert.equal(access.can('team.manage'), false)
  assert.equal(access.can('shops.manage'), false)
  assert.equal(access.can('account.manage'), false)
  assert.deepEqual(access.shopIds, ['a1'])
})

test('a role on all shops covers a shop added later', () => {
  const grown = { ...A, shops: [...A.shops, { id: 'a3', status: 'ACTIVE' }] }
  const access = resolve([{ vendorId: 'vA', isOwner: false, shopRoles: [{ shopId: null, role: 'MANAGER' }] }], [grown])
  assert.equal(access.can('shop.edit', 'a3'), true)
  assert.deepEqual(access.shopIds, ['a1', 'a2', 'a3'])
})

test('one person can be manager of one shop and packer of another', () => {
  const access = resolve([{ vendorId: 'vA', isOwner: false, shopRoles: [{ shopId: 'a1', role: 'MANAGER' }, { shopId: 'a2', role: 'PACKER' }] }], [A])
  assert.deepEqual(access.shopsWith('shop.edit'), ['a1'])
  assert.deepEqual(access.shopsWith('orders.view'), ['a1', 'a2'])
  assert.equal(access.can('synclog.view'), true)
  assert.equal(access.can('synclog.view', 'a2'), false)
})

test('a member with no shop roles has access to nothing but is still a member', () => {
  const access = resolve([{ vendorId: 'vA', isOwner: false, shopRoles: [] }], [A])
  assert.deepEqual(access.shopIds, [])
  assert.equal(access.can('orders.view'), false)
})

test('a role on a shop of another vendor grants nothing', () => {
  const access = resolve([{ vendorId: 'vA', isOwner: false, shopRoles: [{ shopId: 'b1', role: 'MANAGER' }] }], [A, B])
  assert.deepEqual(access.shopIds, [])
  assert.equal(access.can('orders.view', 'b1'), false)
})

test('archived shops are never included, even for an owner', () => {
  const withArchived = { ...A, shops: [{ id: 'a1', status: 'ACTIVE' }, { id: 'a2', status: 'ARCHIVED' }, { id: 'a3', status: 'PAUSED' }] }
  const access = resolve([{ vendorId: 'vA', isOwner: true, shopRoles: [] }], [withArchived])
  assert.deepEqual(access.shopIds, ['a1', 'a3'])
  assert.equal(access.can('orders.view', 'a2'), false)
})

test('a platform admin owns the platform vendor without a membership', () => {
  const access = resolve([], [PLATFORM, A], { platformRole: 'ADMIN' })
  assert.equal(access.vendorId, 'vP')
  assert.equal(access.isOwner, true)
  assert.equal(access.can('daraz.connect', 'p1'), true)
  assert.equal(access.can('orders.view', 'a1'), false)
})

test('platform staff and managers get no vendor access from their platform role', () => {
  assert.equal(resolve([], [PLATFORM], { platformRole: 'MANAGER' }), null)
  assert.equal(resolve([], [PLATFORM], { platformRole: 'STAFF' }), null)
})

test('someone with no membership anywhere has no access', () => {
  assert.equal(resolve([], [A, B]), null)
})

test('a vendor that is not active resolves with its status and no abilities', () => {
  for (const status of ['SUSPENDED', 'PENDING', 'REJECTED']) {
    const access = resolve([{ vendorId: 'vA', isOwner: true, shopRoles: [] }], [{ ...A, status }])
    assert.equal(access.vendorStatus, status)
    assert.equal(access.can('orders.view', 'a1'), false)
    assert.equal(access.can('team.manage'), false)
    assert.deepEqual(access.shopsWith('orders.view'), [])
  }
})

test('asking for a vendor the caller does not belong to falls back to their own', () => {
  const access = resolve([{ vendorId: 'vA', isOwner: true, shopRoles: [] }], [A, B], { wantedVendorId: 'vB' })
  assert.equal(access.vendorId, 'vA')
})

test('a member of two vendors can pick one, and sees the other listed', () => {
  const memberships = [{ vendorId: 'vA', isOwner: true, shopRoles: [] }, { vendorId: 'vB', isOwner: false, shopRoles: [{ shopId: 'b1', role: 'PACKER' }] }]
  const first = resolve(memberships, [B, A])
  assert.equal(first.vendorId, 'vA') // first by name
  assert.deepEqual(first.otherVendors, [{ id: 'vB', name: 'Beta' }])
  const picked = resolve(memberships, [A, B], { wantedVendorId: 'vB' })
  assert.equal(picked.vendorId, 'vB')
  assert.equal(picked.isOwner, false)
  assert.equal(picked.can('orders.view', 'a1'), false)
})

test('on the platform vendor a stored owner row only counts for a platform admin', () => {
  const row = [{ vendorId: 'vP', isOwner: true, shopRoles: [{ shopId: 'p1', role: 'PACKER' }] }]
  const demoted = resolve(row, [PLATFORM], { platformRole: 'CUSTOMER' })
  assert.equal(demoted.isOwner, false)
  assert.equal(demoted.can('team.manage'), false)
  assert.equal(demoted.can('daraz.connect', 'p1'), false)
  assert.equal(demoted.can('orders.view', 'p1'), true) // their packer role still stands
  assert.equal(resolve(row, [PLATFORM], { platformRole: 'ADMIN' }).isOwner, true)
})

test('a stored owner row on an ordinary vendor counts whatever the platform role', () => {
  assert.equal(resolve([{ vendorId: 'vA', isOwner: true, shopRoles: [] }], [A], { platformRole: 'CUSTOMER' }).isOwner, true)
})
