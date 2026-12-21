import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveAccess, abilitiesFor, vendorMayEnter, VIEW_ABILITIES } from './access.ts'
import { vendorMayEnter as vendorMayEnterRule } from '../catalog/blacklist.ts'

const A = { id: 'vA', name: 'Alpha', status: 'ACTIVE', isPlatform: false, shops: [{ id: 'a1', status: 'ACTIVE' }, { id: 'a2', status: 'ACTIVE' }] }
const B = { id: 'vB', name: 'Beta', status: 'ACTIVE', isPlatform: false, shops: [{ id: 'b1', status: 'ACTIVE' }] }
const PLATFORM = { id: 'vP', name: 'Bala Pasa', status: 'ACTIVE', isPlatform: true, shops: [{ id: 'p1', status: 'ACTIVE' }] }

const resolve = (memberships, vendors, extra = {}) =>
  resolveAccess({ profileId: 'u1', platformRole: 'CUSTOMER', memberships, vendors, ...extra })

test('abilities: an owner has all sixteen, a manager eight, a packer two', () => {
  assert.equal(abilitiesFor('OWNER').size, 16)
  assert.deepEqual([...abilitiesFor('MANAGER')].sort(), [
    'catalog.edit', 'catalog.view', 'money.view', 'orders.view', 'shop.edit', 'siteorders.fulfil', 'siteorders.manage', 'synclog.view',
  ])
  assert.deepEqual([...abilitiesFor('PACKER')].sort(), ['orders.view', 'siteorders.fulfil'])
  for (const a of ['siteorders.fulfil', 'siteorders.manage', 'money.view', 'courier.manage', 'credit.view', 'credit.topup', 'promo.manage']) {
    assert.ok(abilitiesFor('OWNER').has(a), a)
  }
})

test('a packer may fulfil and may not manage website orders', () => {
  const access = resolve([{ vendorId: 'vA', isOwner: false, shopRoles: [{ shopId: 'a1', role: 'PACKER' }] }], [A])
  assert.equal(access.can('siteorders.fulfil', 'a1'), true)
  assert.equal(access.can('siteorders.manage', 'a1'), false)
  assert.equal(access.can('money.view', 'a1'), false)
  assert.equal(access.can('money.view'), false)
  assert.equal(access.can('courier.manage', 'a1'), false)
  assert.deepEqual(access.shopsWith('siteorders.fulfil'), ['a1'])
  assert.deepEqual(access.shopsWith('siteorders.manage'), [])
})

test('a manager sees commission on their shop and no credit', () => {
  const access = resolve([{ vendorId: 'vA', isOwner: false, shopRoles: [{ shopId: 'a1', role: 'MANAGER' }] }], [A])
  assert.equal(access.can('money.view', 'a1'), true)
  assert.equal(access.can('money.view', 'a2'), false)
  assert.equal(access.can('siteorders.manage', 'a1'), true)
  assert.equal(access.can('courier.manage', 'a1'), false) // the courier key is the owner's
  for (const a of ['credit.view', 'credit.topup', 'promo.manage']) assert.equal(access.can(a), false, a)
})

test("credit and promotions are the owner's alone", () => {
  const owner = resolve([{ vendorId: 'vA', isOwner: true, shopRoles: [] }], [A])
  for (const a of ['credit.view', 'credit.topup', 'promo.manage']) assert.equal(owner.can(a), true, a)
  assert.equal(owner.can('courier.manage', 'a1'), true)
  // A role on every shop is still not ownership.
  const all = resolve([{ vendorId: 'vA', isOwner: false, shopRoles: [{ shopId: null, role: 'MANAGER' }] }], [A])
  for (const a of ['credit.view', 'credit.topup', 'promo.manage']) assert.equal(all.can(a), false, a)
  // A suspended vendor's owner keeps reading the credit page (and asking for it back); nothing else.
  const suspended = resolve([{ vendorId: 'vA', isOwner: true, shopRoles: [] }], [{ ...A, status: 'SUSPENDED' }])
  assert.equal(suspended.can('credit.view'), true)
  assert.equal(suspended.can('credit.topup'), false)
  assert.equal(suspended.can('promo.manage'), false)
  assert.equal(suspended.can('siteorders.fulfil', 'a1'), false)
  const suspendedManager = resolve([{ vendorId: 'vA', isOwner: false, shopRoles: [{ shopId: null, role: 'MANAGER' }] }], [{ ...A, status: 'SUSPENDED' }])
  assert.equal(suspendedManager.can('credit.view'), false)
  // A banned seller's owner keeps read-only credit; top-ups and promotions are off.
  const banned = resolve([{ vendorId: 'vA', isOwner: true, shopRoles: [] }], [{ ...A, bannedAt: new Date('2026-12-01T00:00:00Z') }])
  assert.equal(banned.can('credit.view'), true)
  assert.equal(banned.can('credit.topup'), false)
  assert.equal(banned.can('promo.manage'), false)
  // Pending and rejected applicants have no credit page.
  for (const status of ['PENDING', 'REJECTED']) {
    assert.equal(resolve([{ vendorId: 'vA', isOwner: true, shopRoles: [] }], [{ ...A, status }]).can('credit.view'), false, status)
  }
})

test("a manager of one shop cannot fulfil another shop's website orders", () => {
  const access = resolve([{ vendorId: 'vA', isOwner: false, shopRoles: [{ shopId: 'a1', role: 'MANAGER' }] }], [A, B])
  assert.equal(access.can('siteorders.fulfil', 'a2'), false)
  assert.equal(access.can('siteorders.manage', 'a2'), false)
  assert.equal(access.can('siteorders.fulfil', 'b1'), false)
  assert.deepEqual(access.shopsWith('siteorders.fulfil'), ['a1'])
})

test('a banned shop has no website-order abilities: it stays view-only', () => {
  const access = resolve([{ vendorId: 'vA', isOwner: true, shopRoles: [] }], [{ ...A, shops: [{ id: 'a1', status: 'ACTIVE', bannedAt: new Date() }, { id: 'a2', status: 'ACTIVE' }] }])
  for (const a of ['siteorders.fulfil', 'siteorders.manage', 'money.view', 'courier.manage']) assert.equal(access.can(a, 'a1'), false, a)
  assert.equal(access.can('siteorders.fulfil', 'a2'), true)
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

// ── The admin blacklist (Task 7) ─────────────────────────────────────────────

const BANNED_AT = new Date('2026-12-01T00:00:00Z')
const OWNER_A = [{ vendorId: 'vA', isOwner: true, shopRoles: [] }]
const withShops = (vendor, extra, shopExtra = {}) =>
  ({ ...vendor, ...extra, shops: vendor.shops.map(s => ({ ...s, ...(shopExtra[s.id] ?? {}) })) })

test('a banned shop is view-only for its owner', () => {
  const access = resolve(OWNER_A, [withShops(A, {}, { a1: { bannedAt: BANNED_AT } })])
  assert.equal(access.can('shop.edit', 'a1'), false)
  assert.equal(access.can('daraz.connect', 'a1'), false)
  assert.equal(access.can('orders.view', 'a1'), true)
  assert.equal(access.can('synclog.view', 'a1'), true)
  assert.equal(access.can('catalog.view', 'a1'), true)
  // Another shop of the same vendor is unaffected.
  assert.equal(access.can('shop.edit', 'a2'), true)
  assert.deepEqual(access.shopsWith('shop.edit'), ['a2'])
  assert.deepEqual(access.shopsWith('orders.view'), ['a1', 'a2'])
  assert.deepEqual(access.bannedShopIds, ['a1'])
  assert.equal(access.vendorBanned, false)
  // The vendor-wide abilities stay: the owner still runs the other shop.
  assert.equal(access.can('shops.manage'), true)
})

test('a banned seller keeps view abilities and loses every vendor-wide one', () => {
  const access = resolve(OWNER_A, [withShops(A, { bannedAt: BANNED_AT })])
  assert.equal(access.vendorBanned, true)
  for (const a of ['shops.manage', 'team.manage', 'account.manage']) assert.equal(access.can(a), false, a)
  for (const s of ['a1', 'a2']) {
    assert.equal(access.can('catalog.view', s), true)
    assert.equal(access.can('orders.view', s), true)
    assert.equal(access.can('synclog.view', s), true)
    assert.equal(access.can('shop.edit', s), false)
    assert.equal(access.can('daraz.connect', s), false)
  }
  assert.deepEqual(access.shopsWith('shop.edit'), [])
  // Under a seller ban every shop counts as banned, whatever its own column says.
  assert.deepEqual(access.bannedShopIds, ['a1', 'a2'])
})

test('a banned shop is still listed so the panel can show the ban', () => {
  const access = resolve(OWNER_A, [withShops(A, {}, { a1: { bannedAt: BANNED_AT } })])
  assert.deepEqual(access.shopIds, ['a1', 'a2'])
  const seller = resolve(OWNER_A, [withShops(A, { bannedAt: BANNED_AT })])
  assert.deepEqual(seller.shopIds, ['a1', 'a2'])
  // A packer on a banned shop keeps seeing its orders and nothing more.
  const packer = resolve([{ vendorId: 'vA', isOwner: false, shopRoles: [{ shopId: 'a1', role: 'PACKER' }] }], [withShops(A, {}, { a1: { bannedAt: BANNED_AT } })])
  assert.deepEqual(packer.shopIds, ['a1'])
  assert.equal(packer.can('orders.view', 'a1'), true)
  assert.equal(packer.can('catalog.view', 'a1'), false) // a view ability the role never had stays off
})

test('a SUSPENDED and banned vendor gets view abilities only; a SUSPENDED unbanned vendor gets none, as today', () => {
  const banned = resolve(OWNER_A, [withShops(A, { status: 'SUSPENDED', bannedAt: BANNED_AT })])
  assert.equal(banned.can('orders.view', 'a1'), true)
  assert.equal(banned.can('catalog.view'), true)
  assert.equal(banned.can('shop.edit', 'a1'), false)
  assert.equal(banned.can('shops.manage'), false)
  assert.deepEqual(banned.shopsWith('orders.view'), ['a1', 'a2'])
  for (const bannedAt of [null, undefined]) {
    const plain = resolve(OWNER_A, [withShops(A, { status: 'SUSPENDED', bannedAt })])
    assert.equal(plain.can('orders.view', 'a1'), false)
    assert.equal(plain.can('orders.view'), false)
    assert.deepEqual(plain.shopsWith('orders.view'), [])
    assert.equal(plain.vendorBanned, false)
  }
  // PENDING and REJECTED never get in, banned or not.
  for (const status of ['PENDING', 'REJECTED']) {
    assert.equal(resolve(OWNER_A, [withShops(A, { status, bannedAt: BANNED_AT })]).can('orders.view', 'a1'), false, status)
  }
})

test('catalog.edit: owner and manager of the shop, never a packer, never on a banned shop', () => {
  assert.ok(abilitiesFor('OWNER').has('catalog.edit'))
  assert.equal(abilitiesFor('PACKER').has('catalog.edit'), false)
  assert.equal(VIEW_ABILITIES.has('catalog.edit'), false)
  const owner = resolve(OWNER_A, [A])
  assert.equal(owner.can('catalog.edit', 'a1'), true)
  assert.equal(owner.can('catalog.edit', 'b1'), false)
  const manager = resolve([{ vendorId: 'vA', isOwner: false, shopRoles: [{ shopId: 'a1', role: 'MANAGER' }] }], [A, B])
  assert.equal(manager.can('catalog.edit', 'a1'), true)
  assert.equal(manager.can('catalog.edit', 'a2'), false) // per shop
  const packer = resolve([{ vendorId: 'vA', isOwner: false, shopRoles: [{ shopId: null, role: 'PACKER' }] }], [A])
  assert.equal(packer.can('catalog.edit', 'a1'), false)
  assert.equal(packer.can('catalog.edit'), false)
  // A banned shop loses it; the other shop keeps it. A banned seller loses it everywhere.
  const shopBan = resolve(OWNER_A, [withShops(A, {}, { a1: { bannedAt: BANNED_AT } })])
  assert.equal(shopBan.can('catalog.edit', 'a1'), false)
  assert.equal(shopBan.can('catalog.edit', 'a2'), true)
  const sellerBan = resolve(OWNER_A, [withShops(A, { bannedAt: BANNED_AT })])
  assert.deepEqual(sellerBan.shopsWith('catalog.edit'), [])
  // Not active: nothing.
  assert.equal(resolve(OWNER_A, [{ ...A, status: 'SUSPENDED' }]).can('catalog.edit', 'a1'), false)
})

test('the view abilities are the three the spec names', () => {
  assert.deepEqual([...VIEW_ABILITIES].sort(), ['catalog.view', 'orders.view', 'synclog.view'])
})

test("access.ts's vendorMayEnter agrees with the blacklist's", () => {
  for (const status of ['PENDING', 'ACTIVE', 'REJECTED', 'SUSPENDED']) {
    for (const bannedAt of [null, BANNED_AT]) {
      assert.equal(vendorMayEnter({ status, bannedAt }), vendorMayEnterRule({ status, bannedAt }), `${status} ${bannedAt}`)
    }
    // A missing column counts as not banned, in both copies.
    assert.equal(vendorMayEnter({ status }), status === 'ACTIVE')
    assert.equal(vendorMayEnterRule({ status }), status === 'ACTIVE')
  }
})

// ── Source-reading pins (Task 11 of vendor selling) ─────────────────────────

const root = fileURLToPath(new URL('../../../', import.meta.url))
const read = rel => readFileSync(join(root, rel), 'utf8').replace(/\r\n/g, '\n')
function walk(dir, out = []) {
  for (const name of readdirSync(join(root, dir))) {
    const rel = `${dir}/${name}`
    if (statSync(join(root, rel)).isDirectory()) walk(rel, out)
    else if (/\.(ts|tsx)$/.test(name)) out.push(rel)
  }
  return out
}

test('the suspended-owner gate is used by the credit and withdrawal routes and by nothing else', () => {
  const allowed = [
    'src/app/api/vendor/credit/route.ts',
    'src/app/api/vendor/credit/entries/route.ts',
    'src/app/api/vendor/credit/withdrawals/route.ts',
    'src/app/api/vendor/credit/withdrawals/[id]/route.ts',
  ]
  const users = walk('src/app').filter(f => /requireVendorOwnerForCredit/.test(read(f))).sort()
  assert.deepEqual(users, [...allowed].sort())
  // Each of those routes gates every handler with it, and with no other vendor gate.
  for (const f of allowed) {
    const text = read(f)
    const handlers = [...text.matchAll(/export async function (GET|POST|PATCH|PUT|DELETE)\b/g)].length
    assert.ok(handlers > 0, f)
    assert.equal([...text.matchAll(/await requireVendorOwnerForCredit\(/g)].length, handlers, f)
    assert.equal(/\brequireVendor\(/.test(text), false, f)
  }
  // Outside src/app it is only defined, never called.
  const libUsers = walk('src/lib').filter(f => /requireVendorOwnerForCredit/.test(read(f)))
  assert.deepEqual(libUsers, ['src/lib/vendor/context.ts'])
})

/** The text of one exported function, up to the next top-level export. */
function bodyOf(text, name) {
  const start = text.indexOf(`export async function ${name}(`)
  assert.ok(start >= 0, `${name} not found`)
  const next = text.indexOf('\nexport ', start + 1)
  return text.slice(start, next < 0 ? undefined : next)
}

test('cancelTopUp and cancelWithdrawal are single conditional updates', () => {
  const text = read('src/lib/vendor/credit.ts')
  for (const [name, table] of [['cancelTopUp', 'vendor_top_ups'], ['cancelWithdrawal', 'vendor_withdrawals']]) {
    const body = bodyOf(text, name)
    const update = body.search(new RegExp(`UPDATE ${table}\\s+SET status = 'CANCELLED'`))
    assert.ok(update >= 0, `${name}: no UPDATE ${table}`)
    const statement = body.slice(update, body.indexOf('`', update))
    assert.match(statement, /status = 'PENDING'/, name)
    assert.match(statement, /vendor_id = /, name)
    assert.match(statement, /RETURNING id/, name)
    const before = body.slice(0, update)
    assert.equal(/findFirst|findUnique|findMany|SELECT/.test(before), false, `${name} reads before it writes`)
    assert.equal([...body.matchAll(/\$queryRaw|\$executeRaw|\.update\(|\.updateMany\(/g)].length, 1, `${name}: one statement`)
  }
})
