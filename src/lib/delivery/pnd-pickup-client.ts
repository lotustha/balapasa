// The one Pick & Drop call that asks a rider to collect parcels (logi360.api.pickup_notification,
// docs/reference/pickndrop-api/create-pickup-request-20060155e0.md). Relative imports only, so
// node --test can run it against the fake courier; the Pick & Drop adapter's requestPickup
// (adapters/pickndrop.ts, through pickup-partners.ts pndPickup) adds the account's config.

export interface PndPickupAccount { baseUrl: string; apiKey: string; apiSecret: string }

/**
 * POST {baseUrl}/api/v2/method/logi360.api.pickup_notification { vendor_address }. Throws
 * Error("PnD pickup <status>: <message>") on an HTTP failure or an answer whose message.status
 * is "error". Never logs the credentials.
 */
export async function postPickupNotification(
  cfg: PndPickupAccount,
  vendorAddress: string,
): Promise<{ ok: boolean; message: string }> {
  const res = await fetch(`${cfg.baseUrl}/api/v2/method/logi360.api.pickup_notification`, {
    method: 'POST',
    headers: { Authorization: `token ${cfg.apiKey}:${cfg.apiSecret}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ vendor_address: vendorAddress }),
  })
  const text = await res.text()
  let msg: { status?: string; message?: string } | undefined
  try { const j = JSON.parse(text); msg = j && typeof j.message === 'object' ? j.message : undefined } catch { /* non-JSON */ }
  if (!res.ok || msg?.status === 'error') {
    throw new Error(`PnD pickup ${res.status}: ${msg?.message || text.slice(0, 200) || `HTTP ${res.status}`}`)
  }
  return { ok: true, message: msg?.message || 'Pickup requested' }
}
