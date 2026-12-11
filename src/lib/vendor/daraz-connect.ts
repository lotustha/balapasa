// "Connect Daraz" from the website: the seller (or staff on their behalf) goes to Daraz's own login,
// and Daraz sends them back to /api/daraz/callback with a code. The rules are in
// scripts/daraz/connect-rules.mjs; this file reads and writes the database and talks to Daraz.
// Tokens are sealed before they are stored and never leave the server or reach a log.
import 'server-only'
import { randomBytes } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { getSetting } from '@/lib/appSettings'
import { STORE_URL } from '@/lib/config'
import { isIdentityBlocked } from '@/lib/catalog/blacklist-store'
import { identitiesOf } from '@/lib/catalog/blacklist'
import { shopNameProblem, shopSlug } from '@/lib/vendor/slug'
import { newShopColumns } from '@/lib/vendor/product-price'
import { processShopImage } from '@/lib/catalog/shop-image-store'
import { sniffImage, uploadStem } from '@/lib/catalog/shop-image'
import { saveFile, recordMediaAsset } from '@/lib/upload'
import { requestShopSync } from '@/lib/vendor/catalog-run'
import { authorizeUrl, connectRefusal, sellerFromToken, CONNECT_STATE_MS } from '../../../scripts/daraz/connect-rules.mjs'
import { darazGet, darazPost } from '../../../scripts/daraz/api.mjs'
import { parseTokenResponse } from '../../../scripts/daraz/tokens.mjs'
import { seal } from '../../../scripts/daraz/secretbox.mjs'

/** Off until the owner has tested the flow with a third seller: then sellers may connect themselves. */
export const SELLER_CONNECT_KEY = 'DARAZ_SELLER_CONNECT'

export async function sellerConnectOpen(): Promise<boolean> {
  return (await getSetting(SELLER_CONNECT_KEY)) === 'true'
}

/** Where Daraz sends the seller back. Must match the callback registered on the Daraz app. */
export function callbackUrl(): string {
  const own = (process.env.DARAZ_REDIRECT_URI ?? '').trim()
  return own || `${STORE_URL}/api/daraz/callback`
}

export type ConnectMode = 'NEW' | 'RECONNECT'
export type StartResult = { ok: true; url: string } | { ok: false; status: 403 | 404 | 409 | 503; error: string }

/**
 * A press of "Connect Daraz" (RECONNECT, for `shopId`) or "Add a shop from Daraz" (NEW). Staff
 * may always start it; a seller only once SELLER_CONNECT_KEY is on. Returns Daraz's login address.
 */
export async function startConnect(input: { vendorId: string; shopId: string | null; actorId: string; byStaff: boolean }): Promise<StartResult> {
  if (!process.env.DARAZ_APP_KEY || !process.env.DARAZ_APP_SECRET || !process.env.DARAZ_TOKEN_KEY) {
    return { ok: false, status: 503, error: 'Connecting Daraz is not set up on this site.' }
  }
  if (!input.byStaff && !(await sellerConnectOpen())) {
    return { ok: false, status: 403, error: 'Connecting Daraz from here is not open yet. Contact Bala Pasa and we will connect it for you.' }
  }
  const vendor = await prisma.vendor.findUnique({ where: { id: input.vendorId }, select: { status: true, bannedAt: true } })
  if (!vendor) return { ok: false, status: 404, error: 'Not found' }
  if (vendor.status !== 'ACTIVE' || vendor.bannedAt) return { ok: false, status: 409, error: 'This seller account cannot connect Daraz right now.' }
  if (input.shopId) {
    const shop = await prisma.shop.findFirst({ where: { id: input.shopId, vendorId: input.vendorId }, select: { status: true, bannedAt: true } })
    if (!shop) return { ok: false, status: 404, error: 'Not found' }
    if (shop.status === 'ARCHIVED' || shop.bannedAt) return { ok: false, status: 409, error: 'This shop cannot be connected to Daraz.' }
  }

  const id = randomBytes(32).toString('base64url')
  const now = new Date()
  await prisma.darazOauthState.deleteMany({ where: { expiresAt: { lt: new Date(now.getTime() - 24 * 3600_000) } } })
  await prisma.darazOauthState.create({
    data: {
      id, vendorId: input.vendorId, shopId: input.shopId, actorId: input.actorId, byStaff: input.byStaff,
      mode: input.shopId ? 'RECONNECT' : 'NEW', expiresAt: new Date(now.getTime() + CONNECT_STATE_MS),
    },
  })
  return { ok: true, url: authorizeUrl({ appKey: process.env.DARAZ_APP_KEY, redirectUri: callbackUrl(), state: id }) }
}

export interface FinishResult {
  /** A CONNECT_MESSAGES code. */
  code: string
  vendorId: string | null
  shopId: string | null
  byStaff: boolean
}

type Claimed = { vendor_id: string; shop_id: string | null; actor_id: string; by_staff: boolean; mode: string }

/**
 * Takes the state once, and only for the person who pressed Connect: a second use, one after ten
 * minutes, or a Daraz link passed on to someone else (a different or no login here) finds nothing.
 */
async function claim(state: string, actorId: string): Promise<Claimed | null> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(state)) return null
  // Times are passed in, not now(): the columns hold UTC without a zone, and the database's now() is local time.
  const now = new Date()
  const rows = await prisma.$queryRaw<Claimed[]>`
    UPDATE daraz_oauth_states SET used_at = ${now}
     WHERE id = ${state} AND actor_id = ${actorId} AND used_at IS NULL AND expires_at > ${now}
     RETURNING vendor_id, shop_id, actor_id, by_staff, mode`
  return rows[0] ?? null
}

/** The seller id, Daraz shop name and logo address, from /seller/get (as migrate-platform reads it). Missing values are empty. */
async function sellerProfile(accessToken: string): Promise<{ sellerId: string | null; name: string; logo: string }> {
  try {
    const data = ((await darazGet('/seller/get', {}, { accessToken })) as { data?: Record<string, unknown> }).data ?? {}
    const id = data.seller_id
    return {
      sellerId: id === undefined || id === null || id === '' ? null : String(id),
      name: String(data.name ?? data.name_company ?? '').trim(), logo: String(data.logo_url ?? data.logo ?? '').trim(),
    }
  } catch {
    return { sellerId: null, name: '', logo: '' }
  }
}

/** Fetches the Daraz logo and stores it as the shop's own WebP. Any failure leaves the letter mark. */
async function copyLogo(shopId: string, logoUrl: string, actorId: string): Promise<void> {
  try {
    if (!/^https:\/\//i.test(logoUrl)) return
    const res = await fetch(logoUrl, { signal: AbortSignal.timeout(10_000), redirect: 'follow' })
    if (!res.ok) return
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.byteLength > 5 * 1024 * 1024 || !sniffImage(buf.subarray(0, 16))) return
    const done = await processShopImage(buf, 'logo')
    if (!done.ok) return
    const out = done.bytes
    const saved = await saveFile(out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer, 'image/webp', undefined, uploadStem(shopId, 'logo'))
    await recordMediaAsset(saved, actorId)
    await prisma.shop.updateMany({ where: { id: shopId, logo: null }, data: { logo: saved.url } })
  } catch (e) {
    console.error('[daraz-connect] logo copy failed:', e instanceof Error ? e.message : 'unknown error')
  }
}

/** A new shop for the vendor, named after the Daraz shop, with its catalog copied from the start. */
async function makeShop(vendorId: string, isPlatform: boolean, darazName: string, sellerId: string): Promise<string | null> {
  const fallback = `Daraz shop ${sellerId}`.slice(0, 80)
  const name = darazName && !shopNameProblem(darazName.slice(0, 80)) ? darazName.slice(0, 80) : fallback
  const start = await newShopColumns(isPlatform)
  for (let attempt = 0; attempt < 3; attempt++) {
    const base = shopSlug(name, () => false)
    const taken = new Set((await prisma.shop.findMany({ where: { slug: { startsWith: base.slice(0, 30) } }, select: { slug: true } })).map(s => s.slug))
    try {
      const shop = await prisma.$transaction(async tx => {
        const open = await tx.$queryRaw<{ ok: number }[]>`SELECT 1 AS ok FROM vendors WHERE id = ${vendorId} AND banned_at IS NULL AND status = 'ACTIVE' FOR UPDATE`
        if (open.length === 0) return null
        return tx.shop.create({ data: { vendorId, name, slug: shopSlug(name, s => taken.has(s)), catalogSync: true, ...start }, select: { id: true } })
      })
      return shop?.id ?? null
    } catch (e) {
      if ((e as { code?: string }).code !== 'P2002') throw e
    }
  }
  return null
}

const uniqueClash = (e: unknown) => {
  const x = e as { code?: string; meta?: { code?: string }; message?: string }
  return x.code === 'P2002' || x.meta?.code === '23505' || /23505|unique/i.test(x.message ?? '')
}

/** Daraz came back with `code` for `state`. Every refusal is a code; nothing here throws to the route. */
export async function finishConnect(code: string | null, state: string | null, darazError: string | null, userId: string | null): Promise<FinishResult> {
  if (!userId) return { code: 'signin', vendorId: null, shopId: null, byStaff: false }
  const claimed = state ? await claim(state, userId) : null
  if (!claimed) return { code: 'expired', vendorId: null, shopId: null, byStaff: false }
  const base = { vendorId: claimed.vendor_id, shopId: claimed.shop_id, byStaff: claimed.by_staff }
  if (darazError || !code) return { ...base, code: 'cancelled' }
  const mode: ConnectMode = claimed.mode === 'RECONNECT' ? 'RECONNECT' : 'NEW'

  const vendor = await prisma.vendor.findUnique({ where: { id: claimed.vendor_id }, select: { status: true, bannedAt: true, isPlatform: true } })
  if (!vendor || vendor.status !== 'ACTIVE' || vendor.bannedAt) return { ...base, code: 'closed' }
  const shop = claimed.shop_id
    ? await prisma.shop.findFirst({
      where: { id: claimed.shop_id, vendorId: claimed.vendor_id },
      select: { id: true, status: true, bannedAt: true, catalogSync: true, connection: { select: { sellerId: true, connectedAt: true } } },
    })
    : null
  if (mode === 'RECONNECT' && (!shop || shop.status === 'ARCHIVED' || shop.bannedAt)) return { ...base, code: 'closed' }

  let tokens: ReturnType<typeof parseTokenResponse>
  let seller: { sellerId: string | null; account: string }
  try {
    const res = await darazPost('/auth/token/create', { code })
    tokens = parseTokenResponse(res, Date.now())
    seller = sellerFromToken(res)
  } catch (e) {
    console.error('[daraz-connect] token create failed:', e instanceof Error ? e.message.replace(/[A-Za-z0-9_-]{24,}/g, '…') : 'unknown error')
    return { ...base, code: 'failed' }
  }

  // /seller/get is the source the rest of the app trusts for the id; the token answer is the fallback.
  const profile = await sellerProfile(tokens.accessToken)
  const sellerId = profile.sellerId ?? seller.sellerId
  const banned = sellerId ? await isIdentityBlocked(identitiesOf({ sellerIds: [sellerId] })) : false
  const live = sellerId
    ? await prisma.darazConnection.findFirst({
      where: { sellerId, status: { not: 'DISCONNECTED' }, ...(shop ? { shopId: { not: shop.id } } : {}) },
      select: { id: true },
    })
    : null
  const refusal = connectRefusal({ mode, sellerId, banned, liveElsewhere: Boolean(live), shopSellerId: shop?.connection?.sellerId ?? null })
  if (refusal || !sellerId) return { ...base, code: refusal ?? 'no-seller' }

  const shopId = shop?.id ?? await makeShop(claimed.vendor_id, vendor.isPlatform, profile.name, sellerId)
  if (!shopId) return { ...base, code: 'closed' }

  // A seller once connected to another shop copies only orders placed from now on (vendor foundation design).
  const before = await prisma.darazConnection.findFirst({ where: { sellerId, shopId: { not: shopId } }, select: { id: true } })
  const now = new Date()
  const firstConnect = !shop?.connection?.connectedAt
  const sealed = seal(JSON.stringify(tokens))
  const fields = {
    tokensEnc: sealed, status: 'CONNECTED' as const,
    expiresAt: tokens.expiresAt ? new Date(tokens.expiresAt) : null,
    refreshExpiresAt: tokens.refreshExpiresAt ? new Date(tokens.refreshExpiresAt) : null,
    accountName: (profile.name || seller.account).slice(0, 200),
  }
  try {
    await prisma.darazConnection.upsert({
      where: { shopId },
      create: { shopId, sellerId, connectedAt: now, ordersFrom: before ? now : null, ...fields },
      update: { ...fields, ...(shop?.connection?.sellerId ? {} : { sellerId }), ...(firstConnect ? { connectedAt: now, ordersFrom: before ? now : null } : {}) },
    })
  } catch (e) {
    if (uniqueClash(e)) {
      // Another shop took this seller between the check and the write. The shop made for it moments
      // ago in this request has nothing yet (its first sync starts below), so it is removed.
      if (!shop) await prisma.shop.deleteMany({ where: { id: shopId, vendorId: claimed.vendor_id } }).catch(() => {})
      return { ...base, code: 'taken' }
    }
    throw e
  }

  if (firstConnect && shop && !shop.catalogSync) await prisma.shop.update({ where: { id: shopId }, data: { catalogSync: true } })
  if (!shop && profile.logo) await copyLogo(shopId, profile.logo, claimed.actor_id)
  if (firstConnect) await requestShopSync(shopId, { force: true }).catch(e => console.error('[daraz-connect] first sync did not start:', e instanceof Error ? e.message : e))
  return { ...base, shopId, code: shop ? 'reconnected' : 'connected' }
}
