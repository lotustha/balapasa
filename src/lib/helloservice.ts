/**
 * Hello Service Nepal API client: one function per call. No imports, so node --test can load it
 * (tests run it against scripts/vendor/fake-courier.mjs, never the real API).
 *
 * Every call sends X-API-KEY and X-API-SECRET, gives up after 15 s, and answers
 * `{ success, message, data }`. A failure throws `Error("HSN <call> <status>: <message>")`.
 * Parcel types and statuses wrap their list in an extra array (`data: [[...]]`); it is unwrapped.
 */

export interface HsnCfg { baseUrl: string; apiKey: string; apiSecret: string }

export interface HsnCityRow { id: number; name: string; nearbyLocations: string | null }
export interface HsnNamed { id: number; name: string }
export interface HsnComment { remarks: string; createdAt: string | null }

const TIMEOUT_MS = 15_000
const PREFIX = '/api/service/v1'

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
}

/** The strings inside an error's `data` (e.g. `{ api: '...' }` or `{ customer_phone: ['...'] }`). */
function details(data: unknown): string[] {
  if (typeof data === 'string') return data ? [data] : []
  if (Array.isArray(data)) return data.flatMap(details)
  if (data && typeof data === 'object') return Object.values(data).flatMap(details)
  return []
}

function errorText(json: unknown, fallback: string): string {
  const j = obj(json)
  const message = typeof j.message === 'string' && j.message ? j.message : fallback
  const more = details(j.data)
  return more.length ? `${message}: ${more.join('; ')}` : message
}

async function send(cfg: HsnCfg, call: string, method: 'GET' | 'POST', path: string, body?: unknown): Promise<Response> {
  const url = `${cfg.baseUrl.replace(/\/+$/, '')}${PREFIX}${path}`
  try {
    return await fetch(url, {
      method,
      headers: {
        'X-API-KEY': cfg.apiKey,
        'X-API-SECRET': cfg.apiSecret,
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: 'no-store',
    })
  } catch (e) {
    const name = (e as { name?: string })?.name
    if (name === 'TimeoutError' || name === 'AbortError') throw new Error(`HSN ${call} timeout: no answer in ${TIMEOUT_MS / 1000} s`)
    throw new Error(`HSN ${call} network: ${e instanceof Error ? e.message : String(e)}`)
  }
}

/** The `data` of a successful JSON answer, or a thrown "HSN <call> <status>: <message>". */
async function request(cfg: HsnCfg, call: string, method: 'GET' | 'POST', path: string, body?: unknown): Promise<unknown> {
  const res = await send(cfg, call, method, path, body)
  const text = await res.text()
  let json: unknown = null
  try { json = text ? JSON.parse(text) : null } catch { /* not JSON */ }
  if (!res.ok || json === null || obj(json).success === false) {
    const fallback = json === null ? (text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200) || res.statusText || 'no answer') : 'failed'
    throw new Error(`HSN ${call} ${res.status}: ${errorText(json, fallback)}`)
  }
  return obj(json).data
}

/** `data: [[...]]` → `[...]`; a plain list stays as it is; anything else is an empty list. */
export function unwrapList(data: unknown): unknown[] {
  if (Array.isArray(data) && data.length === 1 && Array.isArray(data[0])) return data[0]
  return Array.isArray(data) ? data : []
}

function named(list: unknown[]): HsnNamed[] {
  return list.flatMap(x => {
    const o = obj(x)
    const id = Number(o.id)
    const name = o.name ?? o.title ?? o.shop_name
    return Number.isInteger(id) && id > 0 ? [{ id, name: typeof name === 'string' ? name : String(id) }] : []
  })
}

/** One page of cities (100 per page, the API's maximum). */
export async function hsnGetCities(cfg: HsnCfg, page: number, search?: string): Promise<{ cities: HsnCityRow[]; hasMore: boolean }> {
  const q = new URLSearchParams({ page: String(page), per_page: '100' })
  if (search) q.set('search', search)
  const data = obj(await request(cfg, 'cities', 'GET', `/cities?${q}`))
  const rows = Array.isArray(data.data) ? data.data : []
  const cities = rows.flatMap(r => {
    const o = obj(r)
    const id = Number(o.id)
    if (!Number.isInteger(id) || typeof o.name !== 'string') return []
    const near = typeof o.nearby_locations === 'string' && o.nearby_locations.trim() ? o.nearby_locations : null
    return [{ id, name: o.name, nearbyLocations: near }]
  })
  const p = obj(data.pagination)
  const hasMore = typeof p.has_more === 'boolean'
    ? p.has_more
    : Number(p.current_page) < Number(p.last_page)
  return { cities, hasMore }
}

/** The merchant's pickup points. Answers 404 "Contact Hello Service Support" until Hello Service enables one. */
export async function hsnGetShops(cfg: HsnCfg): Promise<HsnNamed[]> {
  const data = await request(cfg, 'shops', 'GET', '/shops')
  const o = obj(data)
  return named(unwrapList(Array.isArray(data) ? data : (o.shops ?? o.data)))
}

export async function hsnGetParcelTypes(cfg: HsnCfg): Promise<HsnNamed[]> {
  return named(unwrapList(await request(cfg, 'parcelTypes', 'GET', '/parcel-types')))
}

export async function hsnCreateParcel(cfg: HsnCfg, body: unknown): Promise<{ trackingId: string; deliveryCharge: number; status: string }> {
  const parcel = obj(obj(await request(cfg, 'createParcel', 'POST', '/parcel/store', body)).parcel)
  const trackingId = typeof parcel.tracking_id === 'string' ? parcel.tracking_id : ''
  if (!trackingId) throw new Error('HSN createParcel 200: the answer has no tracking_id')
  const charge = Number(parcel.delivery_charge)
  return {
    trackingId,
    deliveryCharge: Number.isFinite(charge) ? charge : 0,
    status: typeof parcel.status === 'string' ? parcel.status : '',
  }
}

/** Status per tracking id asked; null for a parcel they do not know. No call for no ids. */
export async function hsnBulkStatus(cfg: HsnCfg, ids: string[]): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {}
  if (ids.length === 0) return out
  for (const id of ids) out[id] = null
  const data = obj(await request(cfg, 'bulkStatus', 'POST', '/parcel/bulk-status', { tracking_ids: ids }))
  for (const p of Array.isArray(data.parcels) ? data.parcels : []) {
    const o = obj(p)
    if (typeof o.tracking_id === 'string' && o.tracking_id in out) {
      out[o.tracking_id] = typeof o.status === 'string' && o.status ? o.status : null
    }
  }
  return out
}

/** Staff remarks on a parcel, newest first. */
export async function hsnGetComments(cfg: HsnCfg, trackingId: string): Promise<HsnComment[]> {
  const data = obj(await request(cfg, 'comments', 'GET', `/parcel/comments?tracking_id=${encodeURIComponent(trackingId)}`))
  return (Array.isArray(data.comments) ? data.comments : []).map(c => {
    const o = obj(c)
    return { remarks: typeof o.remarks === 'string' ? o.remarks : '', createdAt: typeof o.created_at === 'string' ? o.created_at : null }
  })
}

export async function hsnAddComment(cfg: HsnCfg, trackingId: string, remarks: string): Promise<void> {
  await request(cfg, 'addComment', 'POST', '/parcel/comment', { tracking_id: trackingId, remarks })
}

/** Registers (or, with null, clears) the webhook URL. Hello Service sends a test post that must get a 2xx. */
export async function hsnSetWebhook(cfg: HsnCfg, url: string | null): Promise<void> {
  await request(cfg, 'setWebhook', 'POST', '/parcel/webhook/setup', { webhook: url })
}

/** The printable label, as the HTML page Hello Service returns. */
export async function hsnFetchLabelHtml(cfg: HsnCfg, trackingId: string): Promise<string> {
  const res = await send(cfg, 'label', 'GET', `/parcel/get-label/${encodeURIComponent(trackingId)}`)
  const text = await res.text()
  if (!res.ok) {
    let json: unknown = null
    try { json = JSON.parse(text) } catch { /* HTML error page */ }
    const fallback = text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200) || res.statusText || 'no answer'
    throw new Error(`HSN label ${res.status}: ${json === null ? fallback : errorText(json, fallback)}`)
  }
  // A JSON body on 200 is an error in their envelope (e.g. success false), not a label.
  if (text.trimStart().startsWith('{')) {
    let json: unknown = null
    try { json = JSON.parse(text) } catch { /* not JSON after all */ }
    if (json !== null && obj(json).success === false) throw new Error(`HSN label ${res.status}: ${errorText(json, 'failed')}`)
  }
  return text
}
