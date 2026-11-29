import { prisma } from '@/lib/prisma'
import { getShopScope, houseSql } from '@/lib/catalog/scope'
import { CONTROL_KEY, parseControls } from '../../scripts/daraz/controls.mjs'

export async function getDarazControls() {
  const row = await prisma.appSetting.findUnique({ where: { key: CONTROL_KEY } }).catch(() => null)
  return parseControls(row?.value)
}

export interface PlatformShop { id: string | null; slug: string; name: string; paused: boolean }

/**
 * The platform's own Daraz shops, for the admin Daraz page and the WhatsApp bot. They are the shops
 * of the vendor flagged is_platform; before scripts/vendor/migrate-platform.mjs has created those
 * rows, the two original shops are answered from the old per-shop switches.
 */
export async function getPlatformShops(): Promise<PlatformShop[]> {
  const shops = await prisma.shop.findMany({
    where: { vendor: { isPlatform: true }, status: { not: 'ARCHIVED' } },
    select: { id: true, slug: true, name: true, status: true }, orderBy: { name: 'asc' },
  }).catch(() => [])
  if (shops.length) return shops.map(s => ({ id: s.id, slug: s.slug, name: s.name, paused: s.status === 'PAUSED' }))
  const controls = await getDarazControls()
  return [
    { id: null, slug: 'balapasa', name: 'Bala Pasa', paused: !controls.ordersBalapasa },
    { id: null, slug: 'trendwave', name: 'TrendWave', paused: !controls.ordersTrendwave },
  ]
}

export const DARAZ_JOBS = {
  website: { label: 'Website sync',    script: 'daily-sync.mjs',  schedule: 'Daily, 06:15' },
  mirror:  { label: 'Daraz shop sync', script: 'mirror-sync.mjs', schedule: 'Daily, 06:30' },
  orders:  { label: 'Daraz orders',    script: 'orders-sync.mjs', schedule: 'Every 15 minutes' },
} as const

export type DarazJob = keyof typeof DARAZ_JOBS

export interface HeldPrice {
  id: string; sku: string; name: string
  oldPrice: number; newPrice: number; oldSalePrice: number | null; newSalePrice: number | null
  changePercent: number; createdAt: Date
}

/**
 * Price moves the house shop's sync is holding back: the newest hold per product that is still
 * not the live price. Rows and products of other shops are not read (a seller's shop has no hold).
 */
export async function getHeldPrices(): Promise<HeldPrice[]> {
  const scope = await getShopScope()
  return prisma.$queryRaw<HeldPrice[]>`
    SELECT DISTINCT ON (h.sku)
           h.id, h.sku, h.name, h.old_price AS "oldPrice", h.new_price AS "newPrice",
           h.old_sale_price AS "oldSalePrice", h.new_sale_price AS "newSalePrice",
           h.change_percent AS "changePercent", h.created_at AS "createdAt"
      FROM price_history h
      JOIN products p ON p.sku = h.sku AND ${houseSql(scope, 'p')}
     WHERE h.status = 'HELD'
       AND ${houseSql(scope, 'h')}
       AND NOT EXISTS (SELECT 1 FROM price_history n WHERE n.sku = h.sku AND ${houseSql(scope, 'n')} AND n.created_at > h.created_at)
       AND (p.price <> h.new_price OR p.sale_price IS DISTINCT FROM h.new_sale_price)
     ORDER BY h.sku, h.created_at DESC
  `
}
