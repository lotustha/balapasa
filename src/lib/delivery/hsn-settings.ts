// What the Hello Service settings panel reads and saves, for the house row or a vendor shop's
// account. Pure: no value imports, so node --test can load it.
//
// The panel calls Hello Service's pickup point `pickupShopId` (their `shop_id`, kept in
// extra.shopId) so it is never confused with our own shop id. Rates and ETA text exist on the
// house row only: they are shared by all accounts.

import type { HelloServiceConfig } from './hsn-account'

/** The columns a save may write, and the keys it merges into `extra`. */
export interface HsnSettingsPatch {
  columns: { isActive?: boolean; baseUrl?: string | null; apiKey?: string; apiSecret?: string }
  extra: { shopId?: number | null; parcelTypeId?: number | null; serviceType?: 1 | 2 | 3; valleyRate?: number; outsideRate?: number; etaText?: string }
}

const MASK = '••••'

function idOrNull(v: unknown): number | null | undefined | 'bad' {
  if (v === undefined) return undefined
  if (v === null || v === '') return null
  const n = typeof v === 'string' ? Number(v.trim()) : v
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : 'bad'
}

function rate(v: unknown): number | undefined | 'bad' {
  if (v === undefined) return undefined
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) && n > 0 && n <= 100_000 ? n : 'bad'
}

/** Validates a PATCH body. A secret that still carries the mask means "unchanged" and is dropped. */
export function parseHsnSettingsPatch(body: unknown, isHouse: boolean): HsnSettingsPatch | { error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'Send the settings as a JSON object' }
  const b = body as Record<string, unknown>
  const out: HsnSettingsPatch = { columns: {}, extra: {} }

  if (b.isActive !== undefined) {
    if (typeof b.isActive !== 'boolean') return { error: 'isActive must be true or false' }
    out.columns.isActive = b.isActive
  }
  if (b.baseUrl !== undefined) {
    const u = typeof b.baseUrl === 'string' ? b.baseUrl.trim().replace(/\/+$/, '') : b.baseUrl === null ? '' : null
    if (u === null || (u !== '' && !/^https?:\/\/[^\s/]+/i.test(u))) return { error: 'Base URL must start with http:// or https://' }
    out.columns.baseUrl = u || null
  }
  for (const f of ['apiKey', 'apiSecret'] as const) {
    const v = b[f]
    if (v === undefined || (typeof v === 'string' && v.startsWith(MASK))) continue
    if (typeof v !== 'string') return { error: `${f} must be text` }
    out.columns[f] = v.trim()
  }

  const pickup = idOrNull(b.pickupShopId)
  if (pickup === 'bad') return { error: 'The Hello Service shop ID must be a whole number' }
  if (pickup !== undefined) out.extra.shopId = pickup
  const parcelType = idOrNull(b.parcelTypeId)
  if (parcelType === 'bad') return { error: 'The parcel type must be a whole number' }
  if (parcelType !== undefined) out.extra.parcelTypeId = parcelType
  if (b.serviceType !== undefined) {
    const s = Number(b.serviceType)
    if (s !== 1 && s !== 2 && s !== 3) return { error: 'Service type must be 1, 2 or 3' }
    out.extra.serviceType = s
  }

  if (isHouse) {
    const valley = rate(b.valleyRate)
    const outside = rate(b.outsideRate)
    if (valley === 'bad' || outside === 'bad') return { error: 'Rates must be numbers above 0' }
    if (valley !== undefined) out.extra.valleyRate = valley
    if (outside !== undefined) out.extra.outsideRate = outside
    if (b.etaText !== undefined) {
      if (typeof b.etaText !== 'string' || !b.etaText.trim() || b.etaText.trim().length > 60) {
        return { error: 'ETA text must be 1 to 60 characters' }
      }
      out.extra.etaText = b.etaText.trim()
    }
  }
  return out
}

/** The extra JSON after a save: the old keys kept, the patched ones replaced. */
export function mergeHsnExtra(prev: unknown, patch: HsnSettingsPatch['extra']): Record<string, unknown> {
  const base = prev && typeof prev === 'object' && !Array.isArray(prev) ? prev as Record<string, unknown> : {}
  return { ...base, ...patch }
}

export interface HsnSettingsView {
  isActive: boolean
  baseUrl: string
  apiKey: string
  /** '••••' + last 4, or '' when none is saved. */
  apiSecret: string
  hasWebhookSecret: boolean
  pickupShopId: number | null
  parcelTypeId: number | null
  serviceType: 1 | 2 | 3
  /** House only. */
  valleyRate?: number
  outsideRate?: number
  etaText?: string
}

function masked(v: string): string {
  if (!v) return ''
  return v.length > 4 ? MASK + v.slice(-4) : MASK
}

/**
 * What the panel shows. `cfg` is the account as pickHsnAccount reads it, but with the row's own
 * keys and switch even when it is switched off, so the owner can edit an inactive account.
 */
export function hsnSettingsView(cfg: HelloServiceConfig, isHouse: boolean): HsnSettingsView {
  const view: HsnSettingsView = {
    isActive: cfg.isActive,
    baseUrl: cfg.baseUrl,
    apiKey: cfg.apiKey,
    apiSecret: masked(cfg.apiSecret),
    hasWebhookSecret: Boolean(cfg.webhookSecret),
    pickupShopId: cfg.shopId,
    parcelTypeId: cfg.parcelTypeId,
    serviceType: cfg.serviceType,
  }
  if (isHouse) {
    view.valleyRate = cfg.valleyRate
    view.outsideRate = cfg.outsideRate
    view.etaText = cfg.etaText
  }
  return view
}
