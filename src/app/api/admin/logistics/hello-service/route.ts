import { NextRequest } from 'next/server'
import crypto from 'crypto'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { invalidateHsnCache } from '@/lib/logistics-config'
import { getSiteSettings } from '@/lib/site-settings'
import { getBranches } from '@/lib/pickndrop'
import { isKtmValley } from '@/lib/delivery-zone'
import { NEPAL_PROVINCES } from '@/data/nepal-addresses'
import { HSN_CITY_DISTRICT } from '@/data/hsn-districts'
import { hsnGetCities, hsnGetParcelTypes, hsnGetShops, hsnSetWebhook, type HsnCityRow } from '@/lib/helloservice'
import { pickHsnAccount, type HelloServiceConfig } from '@/lib/delivery/hsn-account'
import { pickCourierAccount } from '@/lib/delivery/pick-account'
import { hsnSettingsView, mergeHsnExtra, parseHsnSettingsPatch } from '@/lib/delivery/hsn-settings'
import { tagInValley, valleyNameSet } from '@/lib/delivery/hsn-valley'

// Hello Service settings for the house account (no ?shopId) or a vendor shop's own account
// (?shopId=<our shop id>). ADMIN only: /api/admin/logistics/* is an ADMIN area in the
// middleware, and every handler checks again.
//
//   GET                       the settings (secret masked)
//   PATCH                     save them
//   POST ?action=test         parcel types (proves the keys) and the shop list (404 until enabled)
//   POST ?action=sync-cities  house only: page through all cities into hsn_cities
//   POST ?action=register-webhook  generate the account's webhook secret if empty and register the URL

const PROVIDER = 'HELLOSERVICE'
const MAX_CITY_PAGES = 30   // 571 cities today at 100 a page

type Scope = { shopId: string | null; shopName: string | null }

async function scopeOf(req: NextRequest): Promise<Scope | Response> {
  const shopId = req.nextUrl.searchParams.get('shopId')?.trim() || null
  if (!shopId) return { shopId: null, shopName: null }
  const shop = await prisma.shop.findUnique({ where: { id: shopId }, select: { name: true } })
  if (!shop) return Response.json({ error: 'No such shop' }, { status: 404 })
  return { shopId, shopName: shop.name }
}

/**
 * The account's settings as saved, with its keys even while it is switched off (the owner
 * edits and tests an account before turning it on). Never the house keys for a vendor shop.
 */
async function savedAccount(shopId: string | null): Promise<{ cfg: HelloServiceConfig; exists: boolean }> {
  const house = await prisma.logisticsSettings.findUnique({ where: { provider: PROVIDER } })
  if (shopId === null) return { cfg: pickHsnAccount(house, null, null, pickCourierAccount), exists: house !== null }
  const acc = await prisma.shopCourierAccount.findUnique({ where: { shopId_provider: { shopId, provider: PROVIDER } } })
  const cfg = pickHsnAccount(house, acc ? { ...acc, isActive: true } : null, shopId, pickCourierAccount)
  return { cfg: { ...cfg, isActive: acc?.isActive ?? false }, exists: acc !== null }
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

export async function GET(req: NextRequest) {
  const auth = await requireRole('ADMIN')
  if ('error' in auth) return auth.error
  const scope = await scopeOf(req)
  if (scope instanceof Response) return scope
  try {
    const { cfg, exists } = await savedAccount(scope.shopId)
    return Response.json({ scope: scope.shopId ? 'shop' : 'house', shopName: scope.shopName, exists, settings: hsnSettingsView(cfg, scope.shopId === null) })
  } catch {
    return Response.json({ error: 'DB unavailable' }, { status: 503 })
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireRole('ADMIN')
  if ('error' in auth) return auth.error
  const scope = await scopeOf(req)
  if (scope instanceof Response) return scope

  const patch = parseHsnSettingsPatch(await req.json().catch(() => null), scope.shopId === null)
  if ('error' in patch) return Response.json({ error: patch.error }, { status: 400 })

  try {
    if (scope.shopId === null) {
      const prev = await prisma.logisticsSettings.findUnique({ where: { provider: PROVIDER } })
      const extra = mergeHsnExtra(prev?.extra, patch.extra) as Prisma.InputJsonObject
      await prisma.logisticsSettings.upsert({
        where:  { provider: PROVIDER },
        // A new row starts switched off (the column defaults to on) until the owner turns it on.
        create: { provider: PROVIDER, isActive: false, isMock: false, ...patch.columns, extra },
        update: { ...patch.columns, extra },
      })
    } else {
      const shopId = scope.shopId
      const prev = await prisma.shopCourierAccount.findUnique({ where: { shopId_provider: { shopId, provider: PROVIDER } } })
      const extra = mergeHsnExtra(prev?.extra, patch.extra) as Prisma.InputJsonObject
      await prisma.shopCourierAccount.upsert({
        where:  { shopId_provider: { shopId, provider: PROVIDER } },
        create: { shopId, provider: PROVIDER, ...patch.columns, extra },
        update: { ...patch.columns, extra },
      })
    }
    invalidateHsnCache()
    const { cfg, exists } = await savedAccount(scope.shopId)
    return Response.json({ scope: scope.shopId ? 'shop' : 'house', shopName: scope.shopName, exists, settings: hsnSettingsView(cfg, scope.shopId === null) })
  } catch (e) {
    return Response.json({ error: message(e) }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireRole('ADMIN')
  if ('error' in auth) return auth.error
  const scope = await scopeOf(req)
  if (scope instanceof Response) return scope
  const action = req.nextUrl.searchParams.get('action')

  const { cfg } = await savedAccount(scope.shopId)
  if (!cfg.apiKey || !cfg.apiSecret) {
    return Response.json({ error: 'Save the Hello Service API key and secret first' }, { status: 400 })
  }

  if (action === 'test') {
    let parcelTypes
    try {
      parcelTypes = await hsnGetParcelTypes(cfg)
    } catch (e) {
      return Response.json({ ok: false, error: message(e) }, { status: 502 })
    }
    // The shop list answers 404 until Hello Service enables a shop for the API: the panel
    // then shows the message and takes the shop ID typed by hand.
    let shops: { id: number; name: string }[] = []
    let shopsError: string | null = null
    try { shops = await hsnGetShops(cfg) } catch (e) { shopsError = message(e) }
    return Response.json({ ok: true, parcelTypes, shops, shopsError })
  }

  if (action === 'sync-cities') {
    if (scope.shopId !== null) return Response.json({ error: 'The city list is shared: sync it from the house settings' }, { status: 400 })
    return syncCities(cfg)
  }

  if (action === 'register-webhook') {
    const body = await req.json().catch(() => ({})) as { rotate?: boolean }
    return registerWebhook(cfg, scope.shopId, body.rotate === true)
  }

  return Response.json({ error: 'Unknown action. Use test, sync-cities or register-webhook' }, { status: 400 })
}

/** Names that count as valley when a city is not in the panel's districts table. */
async function valleyNames(): Promise<{ names: Set<string>; branchesUsed: boolean }> {
  const names: string[] = []
  for (const p of NEPAL_PROVINCES) {
    for (const d of p.districts) {
      if (['Kathmandu', 'Lalitpur', 'Bhaktapur'].includes(d.name)) names.push(...d.municipalities.map(m => m.name))
    }
  }
  let branchesUsed = false
  try {
    for (const b of await getBranches()) {
      if (isKtmValley(b.branch_name) || isKtmValley(b.name)) names.push(...(b.area ?? []))
    }
    branchesUsed = true
  } catch (e) {
    console.warn('[hello-service] sync-cities: Pick & Drop branches unavailable, tagging from municipalities only:', message(e))
  }
  return { names: valleyNameSet(names), branchesUsed }
}

async function syncCities(cfg: HelloServiceConfig) {
  // Page through everything first: nothing is written, and nothing marked inactive, unless the
  // whole list came back.
  const seen = new Map<number, HsnCityRow>()
  let complete = false
  try {
    for (let page = 1; page <= MAX_CITY_PAGES; page++) {
      const r = await hsnGetCities(cfg, page)
      for (const c of r.cities) seen.set(c.id, c)
      if (!r.hasMore) { complete = true; break }
    }
  } catch (e) {
    return Response.json({ ok: false, error: message(e) }, { status: 502 })
  }
  if (!complete) {
    return Response.json({ ok: false, error: `The city list did not end within ${MAX_CITY_PAGES} pages; nothing was changed` }, { status: 502 })
  }
  if (seen.size === 0) return Response.json({ ok: false, error: 'Hello Service returned no cities; nothing was changed' }, { status: 502 })

  const { names, branchesUsed } = await valleyNames()
  const existing = await prisma.hsnCity.findMany({ select: { id: true, inValleyManual: true } })
  const known = new Map(existing.map(c => [c.id, c.inValleyManual]))
  const now = new Date()

  let created = 0
  let updated = 0
  const writes = [...seen.values()].map(c => {
    const inValley = tagInValley(c, names, HSN_CITY_DISTRICT)
    const common = { name: c.name, nearbyLocations: c.nearbyLocations, isActive: true, syncedAt: now }
    if (!known.has(c.id)) {
      created++
      return prisma.hsnCity.create({ data: { id: c.id, ...common, inValley } })
    }
    updated++
    // A tag the admin set by hand is never overwritten.
    return prisma.hsnCity.update({ where: { id: c.id }, data: known.get(c.id) ? common : { ...common, inValley } })
  })
  for (let i = 0; i < writes.length; i += 100) await prisma.$transaction(writes.slice(i, i + 100))

  const gone = await prisma.hsnCity.updateMany({
    where: { id: { notIn: [...seen.keys()] }, isActive: true },
    data:  { isActive: false },
  })
  const [inValley, manual] = await Promise.all([
    prisma.hsnCity.count({ where: { isActive: true, inValley: true } }),
    prisma.hsnCity.count({ where: { isActive: true, inValleyManual: true } }),
  ])
  return Response.json({
    ok: true, total: seen.size, created, updated, deactivated: gone.count, inValley, manual, branchesUsed,
    warning: branchesUsed ? null : 'Pick & Drop branches could not be read: cities missing from the districts table were tagged from municipality names only',
  })
}

async function registerWebhook(cfg: HelloServiceConfig, shopId: string | null, rotate: boolean) {
  const secret = rotate || !cfg.webhookSecret ? crypto.randomBytes(32).toString('hex') : cfg.webhookSecret
  // Saved first, so the URL is known even if the registration call fails.
  if (shopId === null) {
    await prisma.logisticsSettings.update({ where: { provider: PROVIDER }, data: { webhookSecret: secret, webhookRegisteredAt: new Date() } })
  } else {
    await prisma.shopCourierAccount.update({ where: { shopId_provider: { shopId, provider: PROVIDER } }, data: { webhookSecret: secret } })
  }
  invalidateHsnCache()

  const { storeUrl } = await getSiteSettings()
  const url = `${storeUrl}/api/webhooks/helloservice/${secret}`
  const shown = `${storeUrl}/api/webhooks/helloservice/••••${secret.slice(-4)}`
  try {
    await hsnSetWebhook(cfg, url)
    return Response.json({ ok: true, url: shown })
  } catch (e) {
    return Response.json({ ok: false, url: shown, error: message(e) }, { status: 502 })
  }
}
