import 'server-only'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { LIVE_KEY, typedNameMatches } from '@/lib/catalog/shop-state'
import {
  APPLY_BLOCKS_SQL, BLACKLIST_PAGE_SIZE, LIFT_SELLER_BAN_FIRST, RECONCILE_BLOCKED_SQL, REVIEW_BATCH_MAX, REVIEW_COOLDOWN_DAYS, REVIEW_MAX, REVIEW_VENDOR_DAILY_MAX,
  banRefusal, identitiesOf, identityHit, liftPlan, reviewOpen, reviewRefusal, reviewStamp, sellerBanRefusal, stillHiddenBecause,
  type BlacklistKind, type BlockInput, type IdentityKind,
} from '@/lib/catalog/blacklist'

// The blacklist's reads and writes. The rules and words are in blacklist.ts; this file reads
// the rows and writes them. Every write runs in one transaction and ends with both reconcile
// statements, so products.blocked_at always follows the active product blocks. Times are bound
// as JavaScript Dates, never the database's now().
//
// Callers are ADMIN routes (and the vendor review route). They check the role, then, outside
// the transaction, stamp public_since quietly, revalidate the storefront and send the emails.
// The private `note` is returned only by listBlacklist, which is for admins.

type Tx = Prisma.TransactionClient
type Failure = { status: number; error: string }

/** Website orders that are placed but not yet shipped. Piece 4 renames these NEW, ACCEPTED and PACKED. */
const OPEN_ORDER_STATUSES = ['PENDING', 'CONFIRMED', 'PROCESSING'] as const

const SHOP_NAME_MISMATCH = 'Type the shop name exactly to confirm.'
const SELLER_NAME_MISMATCH = 'Type the seller name exactly to confirm.'

async function reconcile(tx: Tx): Promise<void> {
  await tx.$executeRawUnsafe(RECONCILE_BLOCKED_SQL[0])
  await tx.$executeRawUnsafe(RECONCILE_BLOCKED_SQL[1])
}

/**
 * Sets blocked_at on these freshly inserted products when an active block matches them. Called
 * in every product insert's transaction, so a blocked item deleted and created again (by CSV, by
 * the admin form or by the Daraz copy) comes back blocked.
 */
export async function applyBlocks(tx: Tx, productIds: string[]): Promise<void> {
  if (productIds.length === 0) return
  await tx.$executeRawUnsafe(APPLY_BLOCKS_SQL, productIds)
}

/** Clears a category picture taken from a blocked product (or a banned shop's), so category-art picks again. */
async function clearCategoryArtOfBlocked(tx: Tx): Promise<void> {
  await tx.$executeRaw`
    UPDATE categories SET image = NULL
     WHERE image IN (SELECT p.images[1] FROM products p WHERE p.blocked_at IS NOT NULL AND cardinality(p.images) > 0)`
}

async function clearCategoryArtOfShop(tx: Tx, shopId: string): Promise<void> {
  await tx.$executeRaw`
    UPDATE categories SET image = NULL
     WHERE image IN (SELECT p.images[1] FROM products p WHERE p.shop_id = ${shopId} AND cardinality(p.images) > 0)`
}

// ── Product blocks ───────────────────────────────────────────────────────────

export async function blockProducts(input: BlockInput, adminId: string):
  Promise<{ blocked: { id: string; productId: string; shopId: string | null }[]; skipped: { productId: string; why: string }[] }> {
  const now = new Date()
  return prisma.$transaction(async tx => {
    const products = await tx.product.findMany({
      where: { id: { in: input.ids } },
      select: {
        id: true, name: true, sku: true, darazItemId: true, contentHash: true, shopId: true,
        shop: { select: { name: true } },
        variants: { select: { darazItemId: true } },
      },
    })
    const byId = new Map(products.map(p => [p.id, p]))
    const skipped: { productId: string; why: string }[] = []
    const rows: Prisma.ProductBlockCreateManyInput[] = []
    for (const id of input.ids) {
      const p = byId.get(id)
      if (!p) { skipped.push({ productId: id, why: 'not found' }); continue }
      const itemIds = [...new Set([p.darazItemId, ...p.variants.map(v => v.darazItemId)].filter((x): x is string => !!x))]
      rows.push({
        productId: p.id, sku: p.sku, darazItemIds: itemIds, contentHash: p.contentHash,
        shopId: p.shopId, shopName: p.shop?.name ?? '', productName: p.name,
        reason: input.reason, note: input.note, vendorNote: input.vendorNote,
        activeKey: p.sku ?? `id:${p.id}`, createdBy: adminId, createdAt: now,
      })
    }
    // A key that is already active (blocked before, or by a request racing this one) is skipped.
    const created = rows.length
      ? await tx.productBlock.createManyAndReturn({ data: rows, skipDuplicates: true, select: { id: true, productId: true, shopId: true } })
      : []
    const made = new Set(created.map(c => c.productId))
    for (const r of rows) if (!made.has(r.productId ?? null)) skipped.push({ productId: r.productId as string, why: 'already blocked' })
    await reconcile(tx)
    await clearCategoryArtOfBlocked(tx)
    return {
      blocked: created.map(c => ({ id: c.id, productId: c.productId as string, shopId: c.shopId })),
      skipped,
    }
  })
}

/**
 * The lift columns for one of the three ban tables: lifted_*, active_key cleared, and an open
 * review answered with the lift note. Returns the ids actually lifted (still active a moment ago).
 */
async function liftRows(tx: Tx, table: 'product_blocks' | 'shop_bans' | 'vendor_bans', ids: string[], liftNote: string, adminId: string, now: Date): Promise<string[]> {
  if (ids.length === 0) return []
  const rows = await tx.$queryRawUnsafe<{ id: string }[]>(
    `UPDATE ${table}
        SET lifted_at = $1, lifted_by = $2, lift_note = $3, active_key = NULL,
            review_answered_at = CASE WHEN review_requested_at > coalesce(review_answered_at, 'epoch'::timestamp) THEN $1 ELSE review_answered_at END,
            review_answered_by = CASE WHEN review_requested_at > coalesce(review_answered_at, 'epoch'::timestamp) THEN $2 ELSE review_answered_by END,
            review_answer      = CASE WHEN review_requested_at > coalesce(review_answered_at, 'epoch'::timestamp) THEN $3 ELSE review_answer END
      WHERE id = ANY($4::text[]) AND lifted_at IS NULL
      RETURNING id`,
    now, adminId, liftNote, ids,
  )
  return rows.map(r => r.id)
}

export async function liftProductBlocks(blockIds: string[], liftNote: string, adminId: string): Promise<{ lifted: string[] }> {
  const now = new Date()
  return prisma.$transaction(async tx => {
    const lifted = await liftRows(tx, 'product_blocks', blockIds, liftNote, adminId, now)
    await reconcile(tx)
    return { lifted }
  })
}

// ── Identities ───────────────────────────────────────────────────────────────

type Ident = { kind: IdentityKind; value: string; key: string }
type Owner = { kind: 'shop'; id: string } | { kind: 'seller'; id: string }

/** Inserts the identities that are not active yet. One already active is kept as it is, and counts as covered. */
async function addIdentities(tx: Tx, idents: Ident[], by: Owner, now: Date): Promise<void> {
  if (idents.length === 0) return
  await tx.blockedIdentity.createMany({
    data: idents.map(i => ({
      kind: i.kind, value: i.value, activeKey: i.key, createdAt: now,
      shopBanId: by.kind === 'shop' ? by.id : null,
      vendorBanId: by.kind === 'seller' ? by.id : null,
    })),
    skipDuplicates: true,
  })
}

/** Every identity a vendor's seller ban covers: its phone, email and PAN, its owners' email and phone, its connections' seller ids. */
async function vendorIdentities(tx: Tx, vendorId: string, ownerProfileIds: string[] | null): Promise<Ident[]> {
  const v = await tx.vendor.findUnique({
    where: { id: vendorId },
    select: {
      phone: true, email: true, pan: true,
      members: { where: { isOwner: true }, select: { profileId: true } },
      shops: { select: { connection: { select: { sellerId: true } } } },
    },
  })
  if (!v) return []
  const ownerIds = v.members.map(m => m.profileId).filter(id => ownerProfileIds === null || ownerProfileIds.includes(id))
  const owners = ownerIds.length
    ? await tx.profile.findMany({ where: { id: { in: ownerIds } }, select: { email: true, phone: true } })
    : []
  return identitiesOf({
    phones: [v.phone, ...owners.map(o => o.phone)],
    emails: [v.email, ...owners.map(o => o.email)],
    pans: [v.pan],
    sellerIds: v.shops.map(s => s.connection?.sellerId ?? null),
  })
}

async function shopIdentities(tx: Tx, shopId: string): Promise<Ident[]> {
  const c = await tx.darazConnection.findUnique({ where: { shopId }, select: { sellerId: true } })
  return identitiesOf({ sellerIds: [c?.sellerId ?? null] })
}

/**
 * Which active ban, other than the ones being lifted, covers each identity key: every other
 * active shop ban's connection, and every other active seller ban's vendor (all its owners,
 * since the owners a ban chose are not recorded; erring towards keeping an identity blocked).
 */
async function coverage(tx: Tx, liftingShopBanIds: string[], liftingVendorBanId: string | null): Promise<Map<string, Owner>> {
  const covered = new Map<string, Owner>()
  const shopBans = await tx.shopBan.findMany({
    where: { liftedAt: null, id: { notIn: liftingShopBanIds }, shopId: { not: null } },
    select: { id: true, shopId: true },
  })
  for (const b of shopBans) {
    for (const i of await shopIdentities(tx, b.shopId as string)) if (!covered.has(i.key)) covered.set(i.key, { kind: 'shop', id: b.id })
  }
  const vendorBans = await tx.vendorBan.findMany({
    where: { liftedAt: null, vendorId: { not: null }, ...(liftingVendorBanId ? { id: { not: liftingVendorBanId } } : {}) },
    select: { id: true, vendorId: true },
  })
  for (const b of vendorBans) {
    for (const i of await vendorIdentities(tx, b.vendorId as string, null)) if (!covered.has(i.key)) covered.set(i.key, { kind: 'seller', id: b.id })
  }
  return covered
}

/**
 * Lifts the identities a lift plan names, and hands each identity it keeps (covered elsewhere)
 * to the ban that covers it, so that ban's own lift later finds it.
 */
async function liftIdentities(tx: Tx, own: { id: string; key: string }[], liftIds: string[], covered: Map<string, Owner>, now: Date): Promise<void> {
  if (liftIds.length) {
    await tx.blockedIdentity.updateMany({ where: { id: { in: liftIds }, liftedAt: null }, data: { liftedAt: now, activeKey: null } })
  }
  const lifting = new Set(liftIds)
  for (const i of own) {
    if (lifting.has(i.id)) continue
    const by = covered.get(i.key)
    if (!by) continue
    await tx.blockedIdentity.update({
      where: { id: i.id },
      data: { shopBanId: by.kind === 'shop' ? by.id : null, vendorBanId: by.kind === 'seller' ? by.id : null },
    })
  }
}

export async function isIdentityBlocked(candidates: { key: string }[]): Promise<boolean> {
  const keys = [...new Set(candidates.map(c => c.key))]
  if (keys.length === 0) return false
  const rows = await prisma.blockedIdentity.findMany({ where: { activeKey: { in: keys } }, select: { activeKey: true } })
  return identityHit(candidates, new Set(rows.map(r => r.activeKey as string)))
}

/** Other PENDING or ACTIVE sellers sharing a normalised phone, email or PAN (theirs or their owners') with this one. */
export async function matchingVendors(vendorId: string, ownerProfileIds: string[] | null): Promise<{ id: string; name: string; status: string }[]> {
  const mine = (await vendorIdentities(prisma, vendorId, ownerProfileIds)).filter(i => i.kind !== 'DARAZ_SELLER')
  if (mine.length === 0) return []
  const keys = new Set(mine.map(i => i.key))
  const others = await prisma.vendor.findMany({
    where: { id: { not: vendorId }, isPlatform: false, status: { in: ['PENDING', 'ACTIVE'] } },
    select: { id: true, name: true, status: true, phone: true, email: true, pan: true, members: { where: { isOwner: true }, select: { profileId: true } } },
    orderBy: { name: 'asc' },
  })
  const profileIds = [...new Set(others.flatMap(o => o.members.map(m => m.profileId)))]
  const profiles = profileIds.length
    ? await prisma.profile.findMany({ where: { id: { in: profileIds } }, select: { id: true, email: true, phone: true } })
    : []
  const profileById = new Map(profiles.map(p => [p.id, p]))
  return others
    .filter(o => {
      const owners = o.members.map(m => profileById.get(m.profileId)).filter(p => p !== undefined)
      const theirs = identitiesOf({
        phones: [o.phone, ...owners.map(p => p.phone)],
        emails: [o.email, ...owners.map(p => p.email)],
        pans: [o.pan],
      })
      return identityHit(theirs, keys)
    })
    .map(o => ({ id: o.id, name: o.name, status: o.status }))
}

// ── Shop bans ────────────────────────────────────────────────────────────────

async function banShopIn(tx: Tx, shopId: string, input: BlockInput, adminId: string, vendorBanId: string | null, now: Date):
  Promise<{ banId: string } | Failure> {
  const shop = await tx.shop.findUnique({
    where: { id: shopId },
    select: { id: true, name: true, vendorId: true, bannedAt: true, vendor: { select: { isPlatform: true } } },
  })
  if (!shop) return { status: 404, error: 'Shop not found.' }
  const refusal = banRefusal({ isPlatform: shop.vendor.isPlatform, bannedAt: shop.bannedAt })
  if (refusal) return { status: 409, error: refusal }
  // A shop banned by a seller ban is confirmed by the seller's name, typed once for all its shops.
  if (!vendorBanId && !typedNameMatches(input.confirmName, shop.name)) return { status: 400, error: SHOP_NAME_MISMATCH }

  // The ban condition in the WHERE: a ban racing this one leaves no row to update.
  const set = await tx.shop.updateMany({ where: { id: shopId, bannedAt: null }, data: { bannedAt: now } })
  if (set.count === 0) return { status: 409, error: 'This shop is already banned.' }
  const ban = await tx.shopBan.create({
    data: {
      shopId, vendorId: shop.vendorId, shopName: shop.name, vendorBanId,
      reason: input.reason, note: input.note, vendorNote: input.vendorNote,
      activeKey: shopId, createdBy: adminId, createdAt: now,
    },
    select: { id: true },
  })
  await addIdentities(tx, await shopIdentities(tx, shopId), { kind: 'shop', id: ban.id }, now)
  await clearCategoryArtOfShop(tx, shopId)
  return { banId: ban.id }
}

/**
 * Bans one shop: the ban row, shops.banned_at and the connection's Daraz seller id. Its Daraz
 * connection is left exactly as it is (never DISCONNECTED, tokens kept). With `tx` it runs in
 * the caller's transaction (a seller ban); otherwise in its own.
 */
export async function banShop(shopId: string, input: BlockInput, adminId: string, vendorBanId?: string, tx?: Tx):
  Promise<{ banId: string } | Failure> {
  const now = new Date()
  if (tx) return banShopIn(tx, shopId, input, adminId, vendorBanId ?? null, now)
  try {
    return await prisma.$transaction(async t => {
      const out = await banShopIn(t, shopId, input, adminId, vendorBanId ?? null, now)
      if ('error' in out) throw new Refused(out)
      await reconcile(t)
      return out
    })
  } catch (err) {
    if (err instanceof Refused) return err.failure
    throw err
  }
}

/** Rolls a transaction back with an answer for the admin. */
class Refused extends Error {
  readonly failure: Failure
  constructor(failure: Failure) {
    super(failure.error)
    this.failure = failure
  }
}

export async function liftShopBan(banId: string, liftNote: string, adminId: string): Promise<{ ok: true } | Failure> {
  const now = new Date()
  try {
    return await prisma.$transaction(async tx => {
      const ban = await tx.shopBan.findUnique({ where: { id: banId }, select: { id: true, shopId: true, vendorId: true, liftedAt: true } })
      if (!ban) throw new Refused({ status: 404, error: 'Ban not found.' })
      if (ban.liftedAt) throw new Refused({ status: 409, error: 'This ban is already lifted.' })
      // While the seller stands banned none of its shops comes back, whichever ban put it there.
      const sellerBan = await tx.vendorBan.findFirst({ where: { vendorId: ban.vendorId, liftedAt: null }, select: { id: true } })
      if (sellerBan) throw new Refused({ status: 409, error: LIFT_SELLER_BAN_FIRST })

      const lifted = await liftRows(tx, 'shop_bans', [banId], liftNote, adminId, now)
      if (lifted.length === 0) throw new Refused({ status: 409, error: 'This ban is already lifted.' })
      if (ban.shopId) await tx.shop.updateMany({ where: { id: ban.shopId }, data: { bannedAt: null } })

      const own = await tx.blockedIdentity.findMany({ where: { shopBanId: banId, liftedAt: null }, select: { id: true, activeKey: true } })
        .then(rows => rows.map(r => ({ id: r.id, key: r.activeKey as string })))
      const covered = await coverage(tx, [banId], null)
      await liftIdentities(tx, own, own.filter(i => !covered.has(i.key)).map(i => i.id), covered, now)
      await reconcile(tx)
      return { ok: true as const }
    })
  } catch (err) {
    if (err instanceof Refused) return err.failure
    throw err
  }
}

// ── Seller bans ──────────────────────────────────────────────────────────────

/**
 * Bans a seller: the ban row, vendors.banned_at, a shop ban on each of its shops not banned
 * already (archived ones too), and its identities. The vendor's status is never written, so a
 * SUSPENDED vendor stays SUSPENDED.
 */
export async function banSeller(vendorId: string, input: BlockInput, adminId: string):
  Promise<{ banId: string; shopBanIds: string[] } | Failure> {
  const now = new Date()
  try {
    return await prisma.$transaction(async tx => {
      const vendor = await tx.vendor.findUnique({ where: { id: vendorId }, select: { name: true, isPlatform: true, bannedAt: true } })
      if (!vendor) throw new Refused({ status: 404, error: 'Seller not found.' })
      const refusal = sellerBanRefusal(vendor)
      if (refusal) throw new Refused({ status: 409, error: refusal })
      if (!typedNameMatches(input.confirmName, vendor.name)) throw new Refused({ status: 400, error: SELLER_NAME_MISMATCH })

      const set = await tx.vendor.updateMany({ where: { id: vendorId, bannedAt: null }, data: { bannedAt: now } })
      if (set.count === 0) throw new Refused({ status: 409, error: 'This seller is already banned.' })
      const ban = await tx.vendorBan.create({
        data: {
          vendorId, vendorName: vendor.name,
          reason: input.reason, note: input.note, vendorNote: input.vendorNote,
          activeKey: vendorId, createdBy: adminId, createdAt: now,
        },
        select: { id: true },
      })

      const shops = await tx.shop.findMany({ where: { vendorId, bannedAt: null }, select: { id: true }, orderBy: { createdAt: 'asc' } })
      const shopBanIds: string[] = []
      for (const s of shops) {
        const out = await banShopIn(tx, s.id, input, adminId, ban.id, now)
        if ('error' in out) throw new Refused(out)
        shopBanIds.push(out.banId)
      }
      await addIdentities(tx, await vendorIdentities(tx, vendorId, input.ownerProfileIds), { kind: 'seller', id: ban.id }, now)
      await reconcile(tx)
      return { banId: ban.id, shopBanIds }
    })
  } catch (err) {
    if (err instanceof Refused) return err.failure
    throw err
  }
}

/** Lifts a seller ban, the shop bans it created, and its identities that no other active ban covers. */
export async function liftSellerBan(banId: string, liftNote: string, adminId: string): Promise<{ ok: true } | Failure> {
  const now = new Date()
  try {
    return await prisma.$transaction(async tx => {
      const ban = await tx.vendorBan.findUnique({ where: { id: banId }, select: { id: true, vendorId: true, liftedAt: true } })
      if (!ban) throw new Refused({ status: 404, error: 'Ban not found.' })
      if (ban.liftedAt) throw new Refused({ status: 409, error: 'This ban is already lifted.' })

      const shopBans = await tx.shopBan.findMany({ where: { vendorBanId: banId }, select: { id: true, shopId: true, vendorBanId: true, liftedAt: true } })
      const ownShopBanIds = shopBans.filter(s => !s.liftedAt).map(s => s.id)
      const identities = await tx.blockedIdentity.findMany({
        where: { liftedAt: null, OR: [{ vendorBanId: banId }, { shopBanId: { in: ownShopBanIds } }] },
        select: { id: true, activeKey: true, vendorBanId: true, shopBanId: true, liftedAt: true },
      })
      const covered = await coverage(tx, ownShopBanIds, banId)
      const own = identities.map(i => ({ ...i, key: i.activeKey as string }))
      const plan = liftPlan(banId, shopBans, own, new Set(covered.keys()))

      const lifted = await liftRows(tx, 'vendor_bans', [banId], liftNote, adminId, now)
      if (lifted.length === 0) throw new Refused({ status: 409, error: 'This ban is already lifted.' })
      if (ban.vendorId) await tx.vendor.updateMany({ where: { id: ban.vendorId }, data: { bannedAt: null } })

      const liftedShopBans = await liftRows(tx, 'shop_bans', plan.shopBanIds, liftNote, adminId, now)
      const shopIds = shopBans.filter(s => liftedShopBans.includes(s.id) && s.shopId).map(s => s.shopId as string)
      if (shopIds.length) await tx.shop.updateMany({ where: { id: { in: shopIds } }, data: { bannedAt: null } })

      await liftIdentities(tx, own, plan.identityIds, covered, now)
      await reconcile(tx)
      return { ok: true as const }
    })
  } catch (err) {
    if (err instanceof Refused) return err.failure
    throw err
  }
}

// ── Reviews ──────────────────────────────────────────────────────────────────

const TABLE: Record<BlacklistKind, 'product_blocks' | 'shop_bans' | 'vendor_bans'> = {
  product: 'product_blocks', shop: 'shop_bans', seller: 'vendor_bans',
}

/**
 * The email of the vendor's first owner, or the vendor's own email when it has no owner with one.
 * None for the platform vendor: house products email no one.
 */
async function vendorEmailOf(vendorId: string | null): Promise<string | null> {
  if (!vendorId) return null
  const v = await prisma.vendor.findUnique({
    where: { id: vendorId },
    select: { email: true, isPlatform: true, members: { where: { isOwner: true }, orderBy: { createdAt: 'asc' }, select: { profileId: true }, take: 1 } },
  })
  if (!v || v.isPlatform) return null
  const owner = v.members[0] ? await prisma.profile.findUnique({ where: { id: v.members[0].profileId }, select: { email: true } }) : null
  return owner?.email || v.email || null
}

type Entry = {
  id: string; name: string; vendorId: string | null
  liftedAt: Date | null; reviewRequestedAt: Date | null; reviewAnsweredAt: Date | null
}

const REVIEW_COLUMNS = { id: true, liftedAt: true, reviewRequestedAt: true, reviewAnsweredAt: true } as const

/** The entries of one kind, with the vendor each belongs to (a product block: through its shop now, or its shop at block time). */
async function entriesOf(kind: BlacklistKind, ids: string[], db: Tx = prisma): Promise<Entry[]> {
  if (kind === 'product') {
    const rows = await db.productBlock.findMany({
      where: { id: { in: ids } },
      select: { ...REVIEW_COLUMNS, productName: true, shopId: true, product: { select: { shop: { select: { vendorId: true } } } } },
    })
    const shopIds = [...new Set(rows.map(r => r.shopId).filter((x): x is string => !!x))]
    const shops = shopIds.length ? await db.shop.findMany({ where: { id: { in: shopIds } }, select: { id: true, vendorId: true } }) : []
    const vendorOfShop = new Map(shops.map(s => [s.id, s.vendorId]))
    return rows.map(r => ({
      id: r.id, name: r.productName,
      vendorId: r.product?.shop?.vendorId ?? (r.shopId ? vendorOfShop.get(r.shopId) ?? null : null),
      liftedAt: r.liftedAt, reviewRequestedAt: r.reviewRequestedAt, reviewAnsweredAt: r.reviewAnsweredAt,
    }))
  }
  if (kind === 'shop') {
    const rows = await db.shopBan.findMany({ where: { id: { in: ids } }, select: { ...REVIEW_COLUMNS, shopName: true, vendorId: true } })
    return rows.map(r => ({ ...r, name: r.shopName }))
  }
  const rows = await db.vendorBan.findMany({ where: { id: { in: ids } }, select: { ...REVIEW_COLUMNS, vendorName: true, vendorId: true } })
  return rows.map(r => ({ ...r, name: r.vendorName }))
}

/** "Keep the block": answers an open review request. The vendor's email and the names come back for the route's email. */
export async function keepBlock(kind: BlacklistKind, id: string, answer: string, adminId: string, now: Date):
  Promise<{ ok: true; vendorEmail: string | null; names: string[] } | Failure> {
  const [entry] = await entriesOf(kind, [id])
  if (!entry) return { status: 404, error: 'Not found.' }
  if (entry.liftedAt || !reviewOpen(entry)) return { status: 409, error: 'There is no open review request to answer.' }
  // Open again in the WHERE: a lift or another answer in the meantime leaves nothing to write.
  const n = await prisma.$transaction(tx => tx.$executeRawUnsafe(
    `UPDATE ${TABLE[kind]} SET review_answered_at = $1, review_answered_by = $2, review_answer = $3
      WHERE id = $4 AND lifted_at IS NULL AND review_requested_at > coalesce(review_answered_at, 'epoch'::timestamp)`,
    now, adminId, answer, id,
  ))
  if (n === 0) return { status: 409, error: 'There is no open review request to answer.' }
  return { ok: true, vendorEmail: await vendorEmailOf(entry.vendorId), names: [entry.name] }
}

/**
 * Who to email about these product blocks: one notice per vendor owner, with the product names in
 * the order given. House products (the platform vendor's) and products with no shop email no one.
 * Blocks with a different reason or vendor note go in separate notices. The private note is not read.
 */
export async function productNotices(blockIds: string[]):
  Promise<{ to: string; names: string[]; reason: string; vendorNote: string | null }[]> {
  if (blockIds.length === 0) return []
  const [entries, blocks] = await Promise.all([
    entriesOf('product', blockIds),
    prisma.productBlock.findMany({ where: { id: { in: blockIds } }, select: { id: true, reason: true, vendorNote: true } }),
  ])
  const vendorIds = [...new Set(entries.map(e => e.vendorId).filter((x): x is string => !!x))]
  const sellers = vendorIds.length
    ? new Set((await prisma.vendor.findMany({ where: { id: { in: vendorIds }, isPlatform: false }, select: { id: true } })).map(v => v.id))
    : new Set<string>()
  const entryById = new Map(entries.map(e => [e.id, e]))
  const blockById = new Map(blocks.map(b => [b.id, b]))
  const groups = new Map<string, { vendorId: string; names: string[]; reason: string; vendorNote: string | null }>()
  for (const id of blockIds) {
    const e = entryById.get(id)
    const b = blockById.get(id)
    if (!e || !b || !e.vendorId || !sellers.has(e.vendorId)) continue
    const key = JSON.stringify([e.vendorId, b.reason, b.vendorNote])
    const g = groups.get(key) ?? { vendorId: e.vendorId, names: [], reason: b.reason, vendorNote: b.vendorNote }
    g.names.push(e.name)
    groups.set(key, g)
  }
  const out: { to: string; names: string[]; reason: string; vendorNote: string | null }[] = []
  for (const g of groups.values()) {
    const to = await vendorEmailOf(g.vendorId)
    if (to) out.push({ to, names: g.names, reason: g.reason, vendorNote: g.vendorNote })
  }
  return out
}

/** The start of today in Nepal (UTC+5:45), for the per-vendor daily count. */
function nepalDayStart(now: Date): Date {
  const offset = (5 * 60 + 45) * 60_000
  const local = new Date(now.getTime() + offset)
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - offset)
}

/**
 * The vendor's review requests since `since`: one request writes one time to every entry, so distinct times count
 * once. `latest` is the newest of those times (reviewStamp keeps the next request's time apart from it).
 */
async function requestsSince(vendorId: string, since: Date, db: Tx = prisma): Promise<{ count: number; latest: Date | null }> {
  const rows = await db.$queryRaw<{ n: bigint; latest: Date | null }[]>`
    SELECT count(*) AS n, max(t.t) AS latest FROM (
      SELECT b.review_requested_at AS t FROM product_blocks b
        LEFT JOIN products p ON p.id = b.product_id
        LEFT JOIN shops ps ON ps.id = p.shop_id
        LEFT JOIN shops bs ON bs.id = b.shop_id
       WHERE b.review_requested_at >= ${since} AND coalesce(ps.vendor_id, bs.vendor_id) = ${vendorId}
      UNION
      SELECT review_requested_at FROM shop_bans WHERE vendor_id = ${vendorId} AND review_requested_at >= ${since}
      UNION
      SELECT review_requested_at FROM vendor_bans WHERE vendor_id = ${vendorId} AND review_requested_at >= ${since}
    ) t`
  return { count: Number(rows[0]?.n ?? 0), latest: rows[0]?.latest ?? null }
}

/**
 * "Ask for a review". Every entry must be this vendor's (404 otherwise). An entry asked within
 * seven days is left out and named in `tooSoon`; a lifted one is left out. When nothing is left
 * to ask, the refusal of the first entry is the answer.
 */
export async function requestReview(kind: BlacklistKind, ids: string[], vendorId: string, message: string, now: Date):
  Promise<{ ok: true; asked: string[]; tooSoon: string[]; names: string[] } | Failure> {
  const unique = [...new Set(ids)]
  const max = kind === 'product' ? REVIEW_BATCH_MAX : 1
  if (unique.length < 1 || unique.length > max) return { status: 400, error: kind === 'product' ? `Choose between 1 and ${REVIEW_BATCH_MAX} products.` : 'Choose one entry.' }
  const text = typeof message === 'string' ? message.trim() : ''
  if (!text) return { status: 400, error: 'Write a message for the review.' }
  if (text.length > REVIEW_MAX) return { status: 400, error: `The message can be at most ${REVIEW_MAX} characters.` }

  // One transaction that first locks the vendor's row: requests from one vendor run one after another,
  // so the seven days and the five a day are read and written together, never raced past.
  return prisma.$transaction(async tx => {
    const vendor = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM vendors WHERE id = ${vendorId} FOR UPDATE`
    if (vendor.length === 0) return { status: 404, error: 'Not found.' }
    const entries = await entriesOf(kind, unique, tx)
    if (entries.length !== unique.length || entries.some(e => e.vendorId !== vendorId)) return { status: 404, error: 'Not found.' }

    const { count: today, latest } = await requestsSince(vendorId, nepalDayStart(now), tx)
    // Two requests that reached the server in one millisecond would share a time and count as one request.
    const stamp = reviewStamp(now, latest)
    const asked: Entry[] = []
    const tooSoon: string[] = []
    let first: string | null = null
    for (const e of entries) {
      const refusal = reviewRefusal(e, today, now)
      if (!refusal) { asked.push(e); continue }
      first ??= refusal
      if (!e.liftedAt && today < REVIEW_VENDOR_DAILY_MAX) tooSoon.push(e.id)
    }
    if (asked.length === 0) return { status: today >= REVIEW_VENDOR_DAILY_MAX ? 429 : 409, error: first as string }

    // The seven days again in the WHERE, so a row asked a moment ago is never asked twice.
    const written = await tx.$queryRawUnsafe<{ id: string }[]>(
      `UPDATE ${TABLE[kind]} SET review_requested_at = $1, review_message = $2
        WHERE id = ANY($3::text[]) AND lifted_at IS NULL AND (review_requested_at IS NULL OR review_requested_at <= $4)
        RETURNING id`,
      stamp, text, asked.map(e => e.id), new Date(now.getTime() - REVIEW_COOLDOWN_DAYS * 24 * 60 * 60 * 1000),
    )
    const done = new Set(written.map(w => w.id))
    const kept = asked.filter(e => done.has(e.id))
    if (kept.length === 0) return { status: 409, error: 'This is no longer blocked.' }
    return { ok: true as const, asked: kept.map(e => e.id), tooSoon, names: kept.map(e => e.name) }
  }, { maxWait: 10_000, timeout: 15_000 })
}

// ── Reads for the admin ──────────────────────────────────────────────────────

/** Order items of these products on website orders placed and not yet shipped, for the block dialog. */
export async function openOrderCount(productIds: string[]): Promise<number> {
  if (productIds.length === 0) return 0
  return prisma.orderItem.count({ where: { productId: { in: productIds }, order: { status: { in: [...OPEN_ORDER_STATUSES] } } } })
}

type ListQuery = {
  tab: 'products' | 'shops' | 'sellers' | 'identities'
  state: 'active' | 'lifted' | 'review'
  search: string
  reason: string | null
  page: number
}

async function openReviewIds(table: 'product_blocks' | 'shop_bans' | 'vendor_bans'): Promise<string[]> {
  const rows = await prisma.$queryRawUnsafe<{ id: string }[]>(
    `SELECT id FROM ${table} WHERE lifted_at IS NULL AND review_requested_at > coalesce(review_answered_at, 'epoch'::timestamp)`,
  )
  return rows.map(r => r.id)
}

/**
 * One page of the blacklist page, newest first, or oldest request first under "Review asked".
 * For admins only: rows carry the private note.
 */
export async function listBlacklist(q: ListQuery): Promise<{ rows: unknown[]; total: number }> {
  const page = Number.isInteger(q.page) && q.page > 0 ? q.page : 1
  const skip = (page - 1) * BLACKLIST_PAGE_SIZE
  const take = BLACKLIST_PAGE_SIZE
  const search = q.search.trim()
  const contains = (s: string) => ({ contains: s, mode: 'insensitive' as const })

  if (q.tab === 'identities') {
    if (q.state === 'review') return { rows: [], total: 0 }
    const where: Prisma.BlockedIdentityWhereInput = {
      liftedAt: q.state === 'active' ? null : { not: null },
      ...(search ? { value: contains(search) } : {}),
    }
    const [rows, total] = await Promise.all([
      prisma.blockedIdentity.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip, take }),
      prisma.blockedIdentity.count({ where }),
    ])
    return { rows, total }
  }

  const table = q.tab === 'products' ? 'product_blocks' : q.tab === 'shops' ? 'shop_bans' : 'vendor_bans'
  const stateWhere = q.state === 'review'
    ? { id: { in: await openReviewIds(table) } }
    : { liftedAt: q.state === 'active' ? null : { not: null } }
  const reasonWhere = q.reason ? { reason: q.reason } : {}
  const orderBy = q.state === 'review'
    ? [{ reviewRequestedAt: 'asc' as const }, { id: 'asc' as const }]
    : [{ createdAt: 'desc' as const }, { id: 'asc' as const }]

  // A vendor name searched for matches its shops' and its own entries.
  const vendorIds = search
    ? (await prisma.vendor.findMany({ where: { name: contains(search) }, select: { id: true } })).map(v => v.id)
    : []

  if (q.tab === 'products') {
    const shopIds = vendorIds.length
      ? (await prisma.shop.findMany({ where: { vendorId: { in: vendorIds } }, select: { id: true } })).map(s => s.id)
      : []
    const where: Prisma.ProductBlockWhereInput = {
      ...stateWhere, ...reasonWhere,
      ...(search ? { OR: [{ productName: contains(search) }, { sku: contains(search) }, { shopName: contains(search) }, { shopId: { in: shopIds } }] } : {}),
    }
    const [rows, total] = await Promise.all([
      prisma.productBlock.findMany({ where, orderBy, skip, take, include: { product: { select: { contentHash: true, slug: true, blockedAt: true } } } }),
      prisma.productBlock.count({ where }),
    ])
    return {
      rows: rows.map(({ product, ...r }) => ({
        ...r,
        productSlug: product?.slug ?? null,
        productBlocked: product?.blockedAt != null,
        // "Listing changed on Daraz since the block"
        listingChanged: !!product && !!r.contentHash && product.contentHash !== r.contentHash,
      })),
      total,
    }
  }

  if (q.tab === 'shops') {
    const where: Prisma.ShopBanWhereInput = {
      ...stateWhere, ...reasonWhere,
      ...(search ? { OR: [{ shopName: contains(search) }, { vendorId: { in: vendorIds } }] } : {}),
    }
    const [rows, total] = await Promise.all([
      prisma.shopBan.findMany({ where, orderBy, skip, take }),
      prisma.shopBan.count({ where }),
    ])
    return { rows, total }
  }

  const where: Prisma.VendorBanWhereInput = {
    ...stateWhere, ...reasonWhere,
    ...(search ? { OR: [{ vendorName: contains(search) }, { vendorId: { in: vendorIds } }] } : {}),
  }
  const [rows, total] = await Promise.all([
    prisma.vendorBan.findMany({ where, orderBy, skip, take }),
    prisma.vendorBan.count({ where }),
  ])
  return { rows, total }
}

// ── Notices for shop and seller bans ─────────────────────────────────────────

export type BanNotice = { to: string; names: string[]; reason: string; vendorNote: string | null; stillHiddenBecause: string | null }

/**
 * Who to email about a shop or seller ban (or its lift), and what to tell them. Null when there
 * is no one to tell. The private note is not read. A lift names what still keeps the shop (or the
 * seller's shops) off the storefront, from the rows as they are after the lift.
 */
export async function banNotice(kind: 'shop' | 'seller', banId: string, lifted: boolean): Promise<BanNotice | null> {
  const row = kind === 'shop'
    ? await prisma.shopBan.findUnique({ where: { id: banId }, select: { shopId: true, shopName: true, vendorId: true, reason: true, vendorNote: true } })
      .then(r => r && { ...r, name: r.shopName })
    : await prisma.vendorBan.findUnique({ where: { id: banId }, select: { vendorId: true, vendorName: true, reason: true, vendorNote: true } })
      .then(r => r && { ...r, shopId: null, name: r.vendorName })
  if (!row) return null
  const to = await vendorEmailOf(row.vendorId)
  if (!to) return null
  let still: string | null = null
  if (lifted) {
    const live = (await prisma.$queryRaw<{ value: string }[]>`SELECT value FROM app_settings WHERE key = ${LIVE_KEY}`)[0]?.value === 'true'
    const vendor = row.vendorId ? await prisma.vendor.findUnique({ where: { id: row.vendorId }, select: { status: true, isPlatform: true } }) : null
    const shop = row.shopId ? await prisma.shop.findUnique({ where: { id: row.shopId }, select: { status: true, listed: true } }) : null
    still = stillHiddenBecause({
      vendorStatus: vendor?.status ?? 'ACTIVE', isPlatform: vendor?.isPlatform ?? false, live,
      ...(shop ? { status: shop.status, listed: shop.listed } : {}),
    })
  }
  return { to, names: [row.name], reason: row.reason, vendorNote: row.vendorNote, stillHiddenBecause: still }
}
