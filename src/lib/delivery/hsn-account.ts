// Which Hello Service account a call uses, and the settings that come with it. Pure: no
// imports, so node --test can load it; logistics-config.ts reads the rows and calls this.
//
// Accounts are per shop: an order with no shop (a house order) uses the house
// LogisticsSettings row; a vendor shop uses its own active ShopCourierAccount and is
// inactive without one. A vendor shop never ships on the house account. The base rates and
// the ETA text are shared by all accounts and always come from the house row.
//
// The row choice is pickCourierAccount (pick-account.ts), passed in by the caller: a pure file
// cannot import another's values (node needs the .ts extension, tsc refuses it).

import type { CourierAccountChooser } from './pick-account'

export const HSN_DEFAULTS = {
  baseUrl:     'https://helloservicenepal.com',
  serviceType: 1 as const,      // door to door
  valleyRate:  75,
  outsideRate: 150,
  etaText:     '2-4 days',
}

export interface HelloServiceConfig {
  /** 'house' or the vendor shop's id: the cache and account key. */
  accountKey:    string
  isActive:      boolean
  baseUrl:       string
  apiKey:        string
  apiSecret:     string
  webhookSecret: string | null
  /** Hello Service's pickup point id (their `shop_id`), not our shop id. */
  shopId:        number | null
  parcelTypeId:  number | null
  serviceType:   1 | 2 | 3
  valleyRate:    number
  outsideRate:   number
  etaText:       string
}

/** The house LogisticsSettings row (provider HELLOSERVICE), as far as this needs it. */
export interface HsnHouseRow {
  isActive:      boolean
  baseUrl:       string | null
  apiKey:        string | null
  apiSecret:     string | null
  webhookSecret: string | null
  extra:         unknown
}

/** A vendor shop's ShopCourierAccount row (provider HELLOSERVICE). */
export interface HsnShopAccountRow {
  isActive:      boolean
  baseUrl:       string | null
  apiKey:        string | null
  apiSecret:     string | null
  webhookSecret: string | null
  extra:         unknown
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
}

/** A positive whole number from a number or a numeric string, else null. */
export function positiveInt(v: unknown): number | null {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : null
}

function positiveNumber(v: unknown, fallback: number): number {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : fallback
}

function serviceType(v: unknown): 1 | 2 | 3 {
  const n = positiveInt(v)
  return n === 1 || n === 2 || n === 3 ? n : HSN_DEFAULTS.serviceType
}

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

/**
 * The config for `shopId` (null = a house order): the house row for null, the shop's own
 * account when it is active, otherwise an inactive config that carries no keys at all.
 * `choose` is pickCourierAccount.
 */
export function pickHsnAccount(
  houseRow: HsnHouseRow | null,
  shopAccount: HsnShopAccountRow | null,
  shopId: string | null,
  choose: CourierAccountChooser,
): HelloServiceConfig {
  const houseExtra = obj(houseRow?.extra)
  const shared = {
    valleyRate:  positiveNumber(houseExtra.valleyRate, HSN_DEFAULTS.valleyRate),
    outsideRate: positiveNumber(houseExtra.outsideRate, HSN_DEFAULTS.outsideRate),
    etaText:     text(houseExtra.etaText) || HSN_DEFAULTS.etaText,
  }

  const row = choose<HsnHouseRow>(houseRow, shopAccount, shopId)
  if (!row) {
    return {
      accountKey: shopId ?? 'house', isActive: false, baseUrl: HSN_DEFAULTS.baseUrl, apiKey: '', apiSecret: '',
      webhookSecret: null, shopId: null, parcelTypeId: null, serviceType: HSN_DEFAULTS.serviceType, ...shared,
    }
  }

  const extra = obj(row.extra)
  return {
    accountKey:    shopId ?? 'house',
    isActive:      row.isActive,
    baseUrl:       text(row.baseUrl) || HSN_DEFAULTS.baseUrl,
    apiKey:        text(row.apiKey),
    apiSecret:     text(row.apiSecret),
    webhookSecret: row.webhookSecret || null,
    shopId:        positiveInt(extra.shopId),
    parcelTypeId:  positiveInt(extra.parcelTypeId),
    serviceType:   serviceType(extra.serviceType),
    ...shared,
  }
}
