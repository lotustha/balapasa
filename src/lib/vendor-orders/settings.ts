import 'server-only'

import { prisma } from '@/lib/prisma'
import { prismaDb } from '@/lib/pg-adapter'
import type { Rates } from './commission'
import { getSiteSettings } from '@/lib/site-settings'
import { workingHolidays } from '@/lib/site-mode'
import {
  SELLING_DEFAULTS, SELLING_KEYS, SELLING_TEXT_KEYS,
  parseSellingSettings, parseSellingTexts, type SellingSettings, type SellingTexts,
} from './selling-settings'

// Loads the selling settings from app_settings. With no row the defaults apply, so a database where
// the schema was pushed and nothing else ran is an ordinary day. Values here are those in force now:
// a change dated ahead is written by the tick on its day, so nothing here looks at dates.

const TTL_MS = 30_000
const NUMBER_KEYS = Object.values(SELLING_KEYS)
const TEXT_KEYS: string[] = Object.values(SELLING_TEXT_KEYS)
const TOPUP_KEYS = [SELLING_TEXT_KEYS.topupText, SELLING_TEXT_KEYS.topupQr]

type Db = { query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> }

let settingsCache: { at: number; value: SellingSettings } | null = null
let textsCache: { at: number; value: SellingTexts & { topupChangedAt: Date | null } } | null = null

async function readRows(keys: string[]): Promise<Record<string, string>> {
  const rows = await prisma.$queryRaw<{ key: string; value: string }[]>`
    SELECT key, value FROM app_settings WHERE key = ANY(${keys}::text[])
  `
  return Object.fromEntries(rows.map(r => [r.key, r.value]))
}

/** One SELECT over the keys, cached 30 seconds. A database error gives the defaults. */
export async function getSellingSettings(): Promise<SellingSettings> {
  if (settingsCache && Date.now() - settingsCache.at < TTL_MS) return settingsCache.value
  try {
    const value = parseSellingSettings(await readRows(NUMBER_KEYS))
    settingsCache = { at: Date.now(), value }
    return value
  } catch (err) {
    console.error('[selling-settings] read failed, using defaults', err)
    return { ...SELLING_DEFAULTS }
  }
}

/** The texts, and when the top-up instructions or QR last changed (from commission_changes). */
export async function getSellingTexts(): Promise<SellingTexts & { topupChangedAt: Date | null }> {
  if (textsCache && Date.now() - textsCache.at < TTL_MS) return textsCache.value
  try {
    const texts = parseSellingTexts(await readRows(TEXT_KEYS))
    const changed = await prisma.$queryRaw<{ at: Date | null }[]>`
      SELECT MAX(applied_at) AS at FROM commission_changes
      WHERE scope = 'SETTING' AND scope_id = ANY(${TOPUP_KEYS}::text[]) AND applied_at IS NOT NULL
    `
    const value = { ...texts, topupChangedAt: changed[0]?.at ?? null }
    textsCache = { at: Date.now(), value }
    return value
  } catch (err) {
    console.error('[selling-settings] text read failed, using empty texts', err)
    return { ...parseSellingTexts({}), topupChangedAt: null }
  }
}

/**
 * The days seller deadlines skip: the listed public holidays plus every day of the site holiday
 * (whether it pauses orders or takes them: it is the platform's festival break).
 */
export async function getWorkingHolidays(): Promise<string[]> {
  const [texts, site] = await Promise.all([getSellingTexts(), getSiteSettings()])
  return workingHolidays(texts.holidays, site.maintenance)
}

/** Called by every writer of a selling setting (the admin's selling route and the tick). */
export function invalidateSellingSettings(): void {
  settingsCache = null
  textsCache = null
}

/**
 * The rates in force for one vendor: the default, the vendor's own override, every category rate.
 * Takes the caller's db so the checkout reads them inside its transaction (txDb). Not cached: a rate
 * is frozen on the order at the moment it is placed.
 */
export async function loadRates(vendorId: string, db: Db = prismaDb): Promise<Rates> {
  // One after another, not in parallel: inside a transaction they share one connection.
  const setting = await db.query(`SELECT value FROM app_settings WHERE key = $1`, [SELLING_KEYS.commissionBps])
  const vendor = await db.query(`SELECT commission_bps::int AS bps FROM vendors WHERE id = $1`, [vendorId])
  const categories = await db.query(`SELECT category_id, bps::int AS bps FROM category_commissions`)
  const raw = setting.rows[0]?.value
  const defaultBps = parseSellingSettings({ [SELLING_KEYS.commissionBps]: typeof raw === 'string' ? raw : undefined }).commissionBps
  const vb = vendor.rows[0]?.bps
  const categoryBps: Record<string, number> = {}
  for (const r of categories.rows) {
    if (typeof r.category_id === 'string' && r.bps != null) categoryBps[r.category_id] = Number(r.bps)
  }
  return { defaultBps, vendorBps: vb == null ? null : Number(vb), categoryBps }
}
