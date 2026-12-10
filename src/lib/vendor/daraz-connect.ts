// Connecting a shop to its Daraz seller account, and disconnecting it.
//
// /api/daraz/connect signs a state (daraz-state.ts) and sends the seller to Daraz's authorize page.
// /api/daraz/callback runs finishConnect: every check that needs no network comes first (state,
// nonce, same person, same vendor, the ability), then the code exchange, then the binding rule
// (connect-rules.ts) and the write, all in one transaction. Any refusal stores nothing.
//
// Connect with no shop makes the shop: named after the Daraz account, created by insertShop like
// every other shop, in the same transaction as its connection, so a refused or failed save leaves
// no empty shop behind.
import 'server-only'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { accessForProfile } from '@/lib/vendor/context'
import { vendorMayEnter, type VendorAccess } from '@/lib/vendor/access'
import { insertShop, withSlugRetry } from '@/lib/vendor/queries'
import { newShopColumns } from '@/lib/vendor/product-price'
import { shopNameProblem } from '@/lib/vendor/slug'
import { derivedSecret } from '@/lib/delivery/quote-secret'
import { DARAZ_STATE_SECRET_LABEL, createNonceLedger, newNonce, nonceMatches, signState, verifyState } from '@/lib/vendor/daraz-state'
import { canBind, ordersFloor } from '@/lib/vendor/connect-rules'
import { identitiesOf } from '@/lib/catalog/blacklist'
import { isIdentityBlocked } from '@/lib/catalog/blacklist-store'
import { authorizeUrl, exchangeCode } from '../../../scripts/daraz/oauth.mjs'
import { saveTokens, DISCONNECT_SQL } from '../../../scripts/daraz/connections.mjs'

export const CALLBACK_PATH = '/api/daraz/callback'

/** The callback Daraz sends the seller back to. Must equal the one registered on the Daraz app exactly. */
export function redirectUriFor(storeUrl: string): string {
  return `${storeUrl.replace(/\/+$/, '')}${CALLBACK_PATH}`
}

const secret = () => derivedSecret(DARAZ_STATE_SECRET_LABEL)

/** The app key the authorize link names; the same one api.mjs signs the token call with. */
export function darazAppKey(): string | null {
  return process.env.DARAZ_APP_KEY?.trim() || null
}

/** The Daraz authorize link for this caller, and the nonce to put in the cookie. */
export function startConnect(access: VendorAccess, shopId: string | null, storeUrl: string, now = new Date()): { url: string; nonce: string } | { error: 'setup' } {
  const appKey = darazAppKey()
  if (!appKey) return { error: 'setup' }
  const nonce = newNonce()
  const state = signState({ vendorId: access.vendorId, shopId, profileId: access.profileId, nonce }, secret(), now)
  return { url: authorizeUrl({ appKey, redirectUri: redirectUriFor(storeUrl), state }), nonce }
}

// One per server process. The cookie is cleared on every callback answer; this also refuses a
// replay that kept a copy of it.
const ledger = createNonceLedger()

export type ConnectError = 'state' | 'session' | 'forbidden' | 'denied' | 'exchange' | 'blocked' | 'taken' | 'other_account' | 'server'
export type ConnectResult = { ok: true; shopId: string; created: boolean } | { ok: false; error: ConnectError; shopId: string | null }

export interface CallbackInput {
  state: string | null
  code: string | null
  /** Daraz's own error parameter, when the seller refused on Daraz's page. */
  darazError: string | null
  cookieNonce: string | null
  /** The signed-in profile, or null. */
  profileId: string | null
}

/** A pg-shaped client over the transaction, for the shared token writer (connections.mjs). */
function txDb(tx: Prisma.TransactionClient) {
  return { query: async (sql: string, params: unknown[] = []) => ({ rows: await tx.$queryRawUnsafe<Record<string, unknown>[]>(sql, ...params) }) }
}

const isUniqueViolation = (e: unknown) => {
  const err = e as { code?: string; meta?: { code?: string }; message?: string }
  return err?.code === 'P2002' || err?.meta?.code === '23505' || /23505|unique constraint/i.test(err?.message ?? '')
}

class Refused extends Error {
  constructor(readonly reason: ConnectError) { super(reason) }
}

/** May this caller connect Daraz for this shop (or, with no shop, add one)? */
function mayConnect(access: VendorAccess, shopId: string | null): boolean {
  if (!vendorMayEnter({ status: access.vendorStatus, bannedAt: access.vendorBanned ? new Date(0) : null })) return false
  return shopId ? access.can('daraz.connect', shopId) : access.can('shops.manage')
}

export async function finishConnect(input: CallbackInput, now = new Date()): Promise<ConnectResult> {
  const state = verifyState(input.state, secret(), now)
  if (!state) return { ok: false, error: 'state', shopId: null }
  // The nonce first, and used up whatever happens next: a state works once.
  if (!nonceMatches(input.cookieNonce, state) || !ledger.consume(state.nonce, now)) return { ok: false, error: 'state', shopId: null }
  if (!input.profileId || input.profileId !== state.profileId) return { ok: false, error: 'session', shopId: null }

  // Access is read again now, for the vendor the connect began in (the vendor cookie may have
  // switched since): a member removed or a vendor suspended in the meantime is refused here.
  const access = await accessForProfile(input.profileId, state.vendorId)
  if (!access || access.vendorId !== state.vendorId || !mayConnect(access, state.shopId)) return { ok: false, error: 'forbidden', shopId: null }
  const back = state.shopId

  if (input.darazError || !input.code) return { ok: false, error: 'denied', shopId: back }

  let exchanged: Awaited<ReturnType<typeof exchangeCode>>
  try {
    exchanged = await exchangeCode(input.code)
  } catch (e) {
    console.warn('[daraz-connect] code exchange failed:', e instanceof Error ? e.message : e)
    return { ok: false, error: 'exchange', shopId: back }
  }
  const { tokens, sellerId, accountName } = exchanged

  // A Daraz account on the seller blacklist cannot come back under a new vendor or shop.
  if (await isIdentityBlocked(identitiesOf({ sellerIds: [sellerId] }))) return { ok: false, error: 'blocked', shopId: back }

  // Read before the attempts, so every attempt writes the same starting price rule.
  const startRule = back ? null : await newShopColumns(access.isPlatform)
  try {
    const saved = await withSlugRetry(() => prisma.$transaction(async tx => {
      // A create or a connect under a seller ban committed meanwhile finds no row and stops.
      const open = await tx.$queryRaw<{ ok: number }[]>`SELECT 1 AS ok FROM vendors WHERE id = ${access.vendorId} AND banned_at IS NULL FOR UPDATE`
      if (open.length === 0) throw new Refused('forbidden')

      let shopId = back
      let shopSellerId: string | null = null
      if (shopId) {
        const shop = await tx.$queryRaw<{ seller_id: string | null }[]>`
          SELECT c.seller_id FROM shops s LEFT JOIN daraz_connections c ON c.shop_id = s.id
           WHERE s.id = ${shopId} AND s.vendor_id = ${access.vendorId} AND s.status <> 'ARCHIVED' AND s.banned_at IS NULL
           FOR UPDATE OF s`
        if (shop.length === 0) throw new Refused('forbidden')
        shopSellerId = shop[0].seller_id
      }

      // Another shop first: a live connection anywhere but here is what refuses.
      const live = await tx.$queryRaw<{ shop_id: string }[]>`
        SELECT shop_id FROM daraz_connections WHERE seller_id = ${sellerId} AND status <> 'DISCONNECTED' ORDER BY (shop_id = ${shopId ?? ''}) ASC LIMIT 1`
      const bind = canBind({ shopSellerId, incomingSellerId: sellerId, liveShopIdForSeller: live[0]?.shop_id ?? null, shopId })
      if (!bind.ok) throw new Refused(bind.code)

      // Was this Daraz account ever on another shop? Then that shop copied its orders already.
      const seen = await tx.$queryRaw<{ ok: number }[]>`
        SELECT 1 AS ok FROM daraz_connections WHERE seller_id = ${sellerId} AND shop_id <> ${shopId ?? ''} LIMIT 1`

      let created = false
      if (!shopId) {
        // No name from Daraz (or one a shop cannot carry): a plain stand-in the owner can rename.
        const name = accountName && !shopNameProblem(accountName) ? accountName : `Daraz seller ${sellerId}`
        shopId = (await insertShop(tx, access.vendorId, { name, isPlatform: access.isPlatform, startRule: startRule ?? undefined })).id
        created = true
      }
      await saveTokens(txDb(tx), shopId, tokens, { sellerId, accountName, ordersFrom: ordersFloor(seen.length > 0, now) })
      return { shopId, created }
    }))
    if (!saved) return { ok: false, error: 'server', shopId: back }
    return { ok: true, ...saved }
  } catch (e) {
    if (e instanceof Refused) return { ok: false, error: e.reason, shopId: e.reason === 'forbidden' ? null : back }
    // The one-live-shop-per-seller index caught a connect racing this one. (A slug race is
    // retried by withSlugRetry before it gets here; its P2002 names the shops table.)
    if (isUniqueViolation(e) && !/slug/i.test((e as Error).message ?? '')) return { ok: false, error: 'taken', shopId: back }
    console.error('[daraz-connect] saving the connection failed:', e instanceof Error ? e.message : e)
    return { ok: false, error: 'server', shopId: back }
  }
}

/**
 * Disconnect a shop from Daraz: its tokens are deleted and its orders stop being copied. The
 * platform's own two shops run the website and are not disconnected from the panel.
 */
export async function disconnectShop(access: VendorAccess, shopId: string): Promise<{ ok: true } | { error: string; status: number }> {
  if (!access.can('daraz.connect', shopId)) return { error: 'Not found', status: 404 }
  const shop = await prisma.shop.findFirst({ where: { id: shopId, vendorId: access.vendorId, status: { not: 'ARCHIVED' } }, select: { slug: true, bannedAt: true } })
  if (!shop) return { error: 'Not found', status: 404 }
  if (access.isPlatform && (shop.slug === 'trendwave' || shop.slug === 'balapasa')) {
    return { error: 'This shop runs the website and cannot be disconnected here', status: 400 }
  }
  if (shop.bannedAt) return { error: 'This shop is banned and cannot be changed', status: 403 }
  await prisma.$executeRawUnsafe(DISCONNECT_SQL, shopId)
  return { ok: true }
}
