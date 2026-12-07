import { NextRequest } from 'next/server'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { getPicknDropConfig, invalidatePathaoCache, invalidatePndCache, seedDefaultsIfMissing } from '@/lib/logistics-config'
import {
  invalidatePndBranchCache,
  invalidatePndRateCache,
  fetchBusinessAddressesWithCreds,
  fetchBranchesWithCreds,
  parseVendorAddress,
} from '@/lib/pickndrop'
import { maskLogisticsRow, maskSecret, stripMaskedSecrets, houseSettingsPatch } from '@/lib/mask-secret'
import { parsePndShopPatch, pndShopActivationError } from '@/lib/delivery/pick-account'

// The house rows (PATHAO, PICKNDROP) with no ?shopId, exactly as before. With ?shopId=<our shop
// id>: that vendor shop's own Pick & Drop account (a ShopCourierAccount row), secrets masked.
//   GET   ?shopId=                       the account
//   PATCH ?shopId=                       save it (a masked secret means "unchanged")
//   POST  ?shopId=&action=fetch-pickup   read the account's business address and branches from
//                                        Pick & Drop and suggest the pickup branch/area/location

export async function GET(req: NextRequest) {
  const shop = await shopScope(req)
  if (shop) return shop instanceof Response ? shop : shopGet(shop)

  await seedDefaultsIfMissing()
  try {
    const rows = await prisma.logisticsSettings.findMany({ orderBy: { provider: 'asc' } })
    return Response.json({ settings: rows.map(maskLogisticsRow) })
  } catch {
    return Response.json({ error: 'DB unavailable' }, { status: 503 })
  }
}

export async function PATCH(req: NextRequest) {
  const shop = await shopScope(req)
  if (shop) return shop instanceof Response ? shop : shopPatch(shop, req)

  try {
    const { provider, ...body } = await req.json()
    // A secret that still carries the mask means "unchanged"; the webhook-receipt fields are
    // written by the webhook route only, so a stale admin panel never overwrites them. The panel
    // sends the whole row back, so the row's id, timestamp and `extra` (null there, which Prisma
    // refuses for a Json column) are dropped too.
    const data = houseSettingsPatch(body) as typeof body
    if (!provider) return Response.json({ error: 'provider required' }, { status: 400 })

    // Snapshot the previous row so we can detect credential changes for PnD.
    const prev = await prisma.logisticsSettings.findUnique({ where: { provider } })

    let row = await prisma.logisticsSettings.upsert({
      where:  { provider },
      create: { provider, ...data },
      update: data,
    })

    // Bust the in-memory config cache
    if (provider === 'PATHAO')    invalidatePathaoCache()
    if (provider === 'PICKNDROP') {
      invalidatePndCache()
      invalidatePndBranchCache()
      invalidatePndRateCache()
    }

    // Also invalidate Pathao auth token when credentials change
    if (provider === 'PATHAO' && (data.clientId || data.clientSecret)) {
      try {
        await prisma.pathaoToken.deleteMany()
      } catch { /* no tokens to delete */ }
    }

    // PnD vendor-address auto-fetch: when credentials change, pull the
    // registered vendor address from logi360.api.business_address and use it
    // to populate storeName/storeAddress + parse out the three pickup atoms.
    // We only fire this if (a) creds were touched, or (b) the storeAddress is
    // still empty — so saving an isActive toggle doesn't hammer the API.
    let vendorSync: { vendorName?: string; vendorAddress?: string; parsed?: ReturnType<typeof parseVendorAddress>; error?: string } | undefined
    if (provider === 'PICKNDROP') {
      const credsChanged =
        (data.apiKey    && data.apiKey    !== prev?.apiKey)    ||
        (data.apiSecret && data.apiSecret !== prev?.apiSecret) ||
        (data.baseUrl   && data.baseUrl   !== prev?.baseUrl)
      const addressMissing = !row.storeAddress
      if ((credsChanged || addressMissing) && row.apiKey && row.apiSecret && row.baseUrl) {
        const cfg = { baseUrl: row.baseUrl, apiKey: row.apiKey, apiSecret: row.apiSecret }
        const [biz, branches] = await Promise.all([
          fetchBusinessAddressesWithCreds(cfg),
          fetchBranchesWithCreds(cfg),
        ])
        if (biz && biz.addresses[0]) {
          const vendorAddress = biz.addresses[0]
          const parsed        = parseVendorAddress(vendorAddress, branches)
          row = await prisma.logisticsSettings.update({
            where: { provider },
            data: {
              storeName:      biz.vendor_name || row.storeName,
              storeAddress:   vendorAddress,
              pickupBranch:   parsed.pickupBranch   ?? row.pickupBranch,
              pickupArea:     parsed.pickupArea     ?? row.pickupArea,
              pickupLocation: parsed.pickupLocation ?? row.pickupLocation,
            },
          })
          invalidatePndCache()
          vendorSync = { vendorName: biz.vendor_name, vendorAddress, parsed }
        } else {
          vendorSync = { error: 'business_address API returned no usable address — check credentials' }
        }
      }
    }

    return Response.json({ setting: maskLogisticsRow(row), vendorSync })
  } catch (e) {
    return Response.json({ error: String(e) }, { status: 500 })
  }
}

// ── A vendor shop's own Pick & Drop account (?shopId=) ────────────────────────

const PND = 'PICKNDROP'
type Shop = { shopId: string; shopName: string }

/** null without ?shopId (the house rows); otherwise the shop, or the refusal to send. */
async function shopScope(req: NextRequest): Promise<Shop | Response | null> {
  const shopId = req.nextUrl.searchParams.get('shopId')?.trim() || null
  if (!shopId) return null
  const auth = await requireRole('ADMIN')
  if ('error' in auth) return auth.error
  const shop = await prisma.shop.findUnique({ where: { id: shopId }, select: { name: true } }).catch(() => null)
  if (!shop) return Response.json({ error: 'No such shop' }, { status: 404 })
  return { shopId, shopName: shop.name }
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
}

async function shopAccountRow(shopId: string) {
  return prisma.shopCourierAccount.findUnique({ where: { shopId_provider: { shopId, provider: PND } } })
}

async function shopView(shop: Shop) {
  const row = await shopAccountRow(shop.shopId)
  const extra = obj(row?.extra)
  const str = (v: unknown) => (typeof v === 'string' ? v : '')
  return {
    scope: 'shop' as const,
    shopName: shop.shopName,
    exists: row !== null,
    // Shown as the placeholder: a blank base URL uses the platform's Pick & Drop server.
    houseBaseUrl: (await getPicknDropConfig(null)).baseUrl,
    setting: {
      provider:             PND,
      isActive:             row?.isActive ?? false,
      baseUrl:              row?.baseUrl ?? '',
      apiKey:               row?.apiKey ?? '',
      apiSecret:            maskSecret(row?.apiSecret) ?? '',
      webhookSecret:        maskSecret(row?.webhookSecret) ?? '',
      pickupBranch:         str(extra.pickupBranch),
      pickupArea:           str(extra.pickupArea),
      pickupLocation:       str(extra.pickupLocation),
      requireSignedWebhook: row?.requireSignedWebhook ?? false,
      lastWebhookSigned:    row?.lastWebhookSigned ?? null,
      lastWebhookHeader:    row?.lastWebhookHeader ?? null,
      lastWebhookAt:        row?.lastWebhookAt?.toISOString() ?? null,
    },
  }
}

function invalidateAllPnd() {
  invalidatePndCache()
  invalidatePndBranchCache()
  invalidatePndRateCache()
}

async function shopGet(shop: Shop) {
  try {
    return Response.json(await shopView(shop))
  } catch {
    return Response.json({ error: 'DB unavailable' }, { status: 503 })
  }
}

async function shopPatch(shop: Shop, req: NextRequest) {
  // Masked secrets mean "unchanged"; the webhook-receipt fields are never in the patch.
  const body = await req.json().catch(() => null)
  const patch = parsePndShopPatch(body && typeof body === 'object' ? stripMaskedSecrets(body) : body)
  if ('error' in patch) return Response.json({ error: patch.error }, { status: 400 })
  try {
    const prev = await shopAccountRow(shop.shopId)
    const refused = pndShopActivationError(prev, patch.columns)
    if (refused) return Response.json({ error: refused }, { status: 400 })
    const extra = { ...obj(prev?.extra), ...patch.extra } as Prisma.InputJsonObject
    await prisma.shopCourierAccount.upsert({
      where:  { shopId_provider: { shopId: shop.shopId, provider: PND } },
      create: { shopId: shop.shopId, provider: PND, ...patch.columns, extra },   // starts switched off unless sent
      update: { ...patch.columns, extra },
    })
    invalidateAllPnd()
    return Response.json(await shopView(shop))
  } catch (e) {
    return Response.json({ error: String(e) }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const shop = await shopScope(req)
  if (!shop) return Response.json({ error: 'shopId required' }, { status: 400 })
  if (shop instanceof Response) return shop
  if (req.nextUrl.searchParams.get('action') !== 'fetch-pickup') {
    return Response.json({ error: 'Unknown action. Use fetch-pickup' }, { status: 400 })
  }

  // The saved account, with any key, secret or base URL typed but not yet saved (a masked
  // secret is the saved one). The secret never leaves the server.
  const typed = stripMaskedSecrets(obj(await req.json().catch(() => null)))
  const row = await shopAccountRow(shop.shopId).catch(() => null)
  const pick = (v: unknown, saved: string | null | undefined) => (typeof v === 'string' && v.trim() ? v.trim() : (saved ?? '').trim())
  const cfg = {
    apiKey:    pick(typed.apiKey, row?.apiKey),
    apiSecret: pick(typed.apiSecret, row?.apiSecret),
    baseUrl:   pick(typed.baseUrl, row?.baseUrl) || (await getPicknDropConfig(null)).baseUrl,
  }
  if (!cfg.apiKey || !cfg.apiSecret) {
    return Response.json({ error: 'Enter the Pick & Drop API key and secret first' }, { status: 400 })
  }

  const [biz, branches] = await Promise.all([fetchBusinessAddressesWithCreds(cfg), fetchBranchesWithCreds(cfg)])
  if (!biz || !biz.addresses[0]) {
    return Response.json({ ok: false, error: 'business_address API returned no usable address — check credentials' }, { status: 502 })
  }
  return Response.json({
    ok:         true,
    vendorName: biz.vendor_name,
    addresses:  biz.addresses,
    parsed:     parseVendorAddress(biz.addresses[0], branches),
    branches:   branches.filter(b => b.status === 'Active').map(b => b.branch_name),
  })
}
