// "Sync with Daraz now" for one shop: who may press it and when. The run itself is the same
// catalog-sync.mjs --shop <slug> the daily cron runs, so the rules here are only the gate.

/** At most one requested run per shop per hour: they share one Daraz app key with every shop. */
export const SYNC_NOW_GAP_MS = 60 * 60 * 1000

/**
 * Why this shop cannot be synced now, in words for the seller, or null when it can. The house shop
 * (TrendWave) is copied by the website job on the admin's Daraz page, never by this button.
 */
export function syncNowRefusal({ connectionStatus, shopStatus, vendorStatus, shopBanned, vendorBanned, catalogSync, isHouse }) {
  if (isHouse) return 'TrendWave is copied by the website job: use Sync now on the Daraz page in Settings.'
  if (connectionStatus === 'REAUTH_NEEDED') return 'Daraz needs this shop reconnected first.'
  if (connectionStatus !== 'CONNECTED') return 'Connect this shop to Daraz first.'
  if (shopBanned || vendorBanned || shopStatus !== 'ACTIVE' || vendorStatus !== 'ACTIVE') return 'This shop cannot be synced right now.'
  if (!catalogSync) return "Copying this shop's Daraz catalog is switched off. Ask Bala Pasa to switch it on."
  return null
}

/** When the next requested run is allowed, or null when it is allowed now. */
export function syncNowNextAt(requestedAt, now) {
  const t = requestedAt instanceof Date ? requestedAt.getTime() : NaN
  if (!Number.isFinite(t)) return null
  const next = t + SYNC_NOW_GAP_MS
  return next > now.getTime() ? new Date(next) : null
}
