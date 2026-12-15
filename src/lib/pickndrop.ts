// Pick & Drop Nepal client — wraps the logi360.api.* endpoints documented at
// the apidog spec (site 755693). Field names below match the live API exactly
// (camelCase for create_order, snake_case for query/rate endpoints).
//
// Configuration (baseUrl, auth, pickup branch/area/location) is loaded per call
// via getPicknDropConfig() so admin saves take effect without a restart.
//
// Accounts are per shop: every function that reads the config takes a trailing optional
// `shopId` (null or omitted = the house account, exactly as before; a vendor shop id = that
// shop's own account). The branch and rate caches are keyed by account, so one shop's answers
// are never served to another.

import { getPicknDropConfig } from '@/lib/logistics-config'
import { matchBranchForAddress, rankBranches, normPnd, branchForCity, addressAtoms } from '@/lib/pndBranchMatch'
import {
  DEFAULT_PKG, pndRateCacheKey, pndBranchCacheKey, livePndOption, fallbackPndOption, type PndServiceOption,
} from '@/lib/pickndrop-rates'

import { branchCacheUsable, branchCacheAfterFetch, BRANCH_FETCH_TIMEOUT_MS, type BranchCacheEntry } from '@/lib/pnd-branch-cache'

export { legacyPndOption, type PndServiceOption } from '@/lib/pickndrop-rates'

function authHeader(apiKey: string, apiSecret: string) { return `token ${apiKey}:${apiSecret}` }

// ── Branches ──────────────────────────────────────────────────────────────────

export interface PndBranch {
  name: string
  branch_name: string
  branch_code: string
  area: string[]
  status: string
  branch_type: string
}

const branchCache = new Map<string, BranchCacheEntry<PndBranch>>()

// The list is kept an hour in memory (pnd-branch-cache.ts). A stalled, non-OK or empty answer
// is never stored as the list: the last good one keeps answering and the next try waits a
// minute. The request itself is bounded, since the checkout quote waits on it.
export async function getBranches(force = false, shopId?: string | null): Promise<PndBranch[]> {
  let key: string | null = null
  try {
    const cfg = await getPicknDropConfig(shopId ?? null)
    key = pndBranchCacheKey(cfg.accountKey, cfg.baseUrl)
    const hit = branchCache.get(key)
    if (!force && hit && branchCacheUsable(hit, Date.now())) return hit.branches
    let fetched: PndBranch[] | null = null
    try {
      const res = await fetch(`${cfg.baseUrl}/api/method/logi360.api.get_branches`, {
        headers: { Authorization: authHeader(cfg.apiKey, cfg.apiSecret), 'Content-Type': 'application/json' },
        cache: 'no-store',
        signal: AbortSignal.timeout(BRANCH_FETCH_TIMEOUT_MS),
      })
      if (res.ok) {
        const json = await res.json()
        const list = json?.message?.data?.branches
        if (Array.isArray(list)) fetched = list
      } else {
        console.warn('[pnd] branch list', res.status)
      }
    } catch (e) {
      console.warn('[pnd] branch list failed', e instanceof Error ? e.message : String(e))
    }
    const next = branchCacheAfterFetch(hit, fetched, Date.now())
    branchCache.set(key, next)
    return next.branches
  } catch {
    return (key && branchCache.get(key)?.branches) || []
  }
}

// Bust branch cache when admin changes baseUrl/credentials (any account)
export function invalidatePndBranchCache() { branchCache.clear() }

// Reverse-lookup for a city alone (estimate, chat bot): which branch prices it. See branchForCity.
/** City names a quote prices as another place (quote only; booking keeps its own rules). */
const QUOTE_AS: Record<string, string> = { chapagaun: 'Lalitpur' }

export async function resolveBranchForArea(cityOrArea: string, shopId?: string | null): Promise<PndBranch | null> {
  if (!cityOrArea) return null
  // A valley municipality is priced as its district (Kirtipur as Kathmandu): some far branches list
  // a tole named after a valley town (AMARGADHI in Dadeldhura lists KIRTIPUR).
  // Chapagaun has its own hub (Rs 150) but Lalitpur's SATDOBATO covers it and books it at Rs 100.
  const city = cityOrArea.trim()
  const asCity = QUOTE_AS[city.toLowerCase().replace(/[\s_-]/g, '')] ?? cityToDistrict(city)
  return branchForCity(await getBranches(false, shopId), asCity)
}

function norm(s: string) { return s.toLowerCase().replace(/\s+/g, '') }

// Multi-atom branch resolver — mirrors the scoring match used by checkout's
// coverage endpoint so an order that successfully quoted a PnD rate can always
// be dispatched to the same branch. The single-atom resolveBranchForArea()
// above fails for valley addresses whose `city` is just "Kathmandu" (no branch
// is named that, nor lists it in area[]); this resolver scores the full address
// (Sitapaila → Kalanki, etc.).
//
// Returns the best branch *only* when it clears `minScore` (an exact area-token
// hit scores 5, an exact branch-name hit 10 — so a floor of 3 keeps real
// matches while rejecting weak single-substring noise that could mis-route a
// parcel). When nothing clears the floor, `branch` is null and `candidates`
// holds ranked suggestions for an admin to pick from.
export async function resolveBranchForAddress(
  atoms: Array<string | null | undefined>,
  minScore = 3,
  shopId?: string | null,
): Promise<{ branch: PndBranch | null; score: number; candidates: PndBranch[] }> {
  const clean = atoms.filter((s): s is string => typeof s === 'string' && !!s.trim())
  const active = (await getBranches(false, shopId)).filter(b => b.status === 'Active')
  if (clean.length === 0 || active.length === 0) return { branch: null, score: 0, candidates: [] }

  const m = matchBranchForAddress(active, clean)
  if (m && m.score >= minScore) return { branch: m.branch, score: m.score, candidates: [m.branch] }

  const candidates = rankBranches(active, clean.join(' '), 5)
  return { branch: null, score: m?.score ?? 0, candidates }
}

// addressAtoms (tokenise a free-text address into matching atoms) lives in the
// dependency-free pndBranchMatch.ts so pure code and tests can use it.
export { addressAtoms }

// Maps municipality names to the PnD branch/district name used as
// `destination_branch` in the create_order API call. Valley municipalities map
// to their parent district (Kirtipur → "Kathmandu", Godawari → "Lalitpur",
// etc.) so the branch matcher finds the right pick-up hub. All other cities are
// returned capitalised as-is — PnD typically names branches after the city
// (e.g. "Biratnagar", "Pokhara", "Butwal").
const _KTM_MUNI = new Set([
  'kathmandu','kirtipur','nagarjun','tokha','budhanilkantha','tarakeshwor',
  'shankharapur','gokarneshwor','kageshworimanohara','chandragiri','dakshinkali',
])
const _LAL_MUNI = new Set(['lalitpur','godawari','mahalaxmi','bagmati'])
const _BHK_MUNI = new Set(['bhaktapur','madhyapurthimi','suryabinayak','changunarayan'])

export function cityToDistrict(city: string): string {
  const key = city.toLowerCase().replace(/[\s-_]/g, '')
  if (_KTM_MUNI.has(key)) return 'Kathmandu'
  if (_LAL_MUNI.has(key)) return 'Lalitpur'
  if (_BHK_MUNI.has(key)) return 'Bhaktapur'
  return city.charAt(0).toUpperCase() + city.slice(1)
}

// ── Live delivery rate ────────────────────────────────────────────────────────

export interface PndRateInput {
  destinationBranch: string             // PnD branch name (e.g. "Lalitpur")
  cityArea:          string             // customer's city/area free text
  location?:         string             // customer's neighbourhood (location field)
  pickupBranch?:     string             // defaults to config.pickupBranch
  weightKg?:         number             // default 1
  lengthCm?:         number             // default 1
  widthCm?:          number             // default 1
  heightCm?:         number             // default 1
}

export interface PndRateResult {
  delivery_amount:    number
  surge_price:        number
  total_delivery_sum: number
}

const rateCache = new Map<string, { at: number; data: PndRateResult }>()
const RATE_TTL = 60 * 60 * 1000   // 1h

export async function getDeliveryRate(input: PndRateInput, force = false, shopId?: string | null): Promise<PndRateResult> {
  const cfg    = await getPicknDropConfig(shopId ?? null)
  const pickup = input.pickupBranch ?? cfg.pickupBranch
  const length = input.lengthCm ?? DEFAULT_PKG.lengthCm
  const width  = input.widthCm  ?? DEFAULT_PKG.widthCm
  const height = input.heightCm ?? DEFAULT_PKG.heightCm
  const weight = input.weightKg ?? DEFAULT_PKG.weightKg
  const dims   = `${length}x${width}x${height}@${weight}`
  const key    = pndRateCacheKey({
    pickup, destinationBranch: input.destinationBranch, cityArea: input.cityArea, location: input.location,
    lengthCm: length, widthCm: width, heightCm: height, weightKg: weight,
  }, cfg.baseUrl, cfg.accountKey)

  // `force` skips the read (admin "Get rates" always wants a live quote). The
  // key includes baseUrl, so a rate cached on the demo server never answers
  // after a switch to production.
  if (!force) {
    const hit = rateCache.get(key)
    if (hit && Date.now() - hit.at < RATE_TTL) return hit.data
  }

  const res = await fetch(`${cfg.baseUrl}/api/method/logi360.api.get_delivery_rate`, {
    method: 'POST',   // OAS marks GET but the real endpoint accepts POST with JSON body
    headers: { Authorization: authHeader(cfg.apiKey, cfg.apiSecret), 'Content-Type': 'application/json', Accept: '*/*' },
    body: JSON.stringify({
      pickup_branch:      pickup,
      destination_branch: input.destinationBranch,
      // Per PnD, `location` and `city_area` describe the destination drop-off
      // context (customer's street/road and tole). Fall back to vendor pickup
      // config only when the caller didn't supply either.
      location:           input.location  ?? cfg.pickupLocation,
      city_area:          input.cityArea  ?? cfg.pickupArea,
      package_width:      width,
      package_height:     height,
      package_length:     length,
      package_weight:     weight,
      size_uom:           'cm',
      weight_uom:         'kg',
    }),
  })
  if (!res.ok) throw new Error(`PnD rate ${res.status}: ${(await res.text()).slice(0, 200)}`)
  const json = await res.json()
  const msg  = json?.message ?? {}
  const data: PndRateResult = {
    delivery_amount:    Number(msg?.data?.delivery_amount ?? 0),
    surge_price:        Number(msg?.surge_price ?? 0),
    total_delivery_sum: Number(msg?.total_delivery_sum ?? msg?.data?.delivery_amount ?? 0),
  }
  // Visibility: when a quote looks wrong (e.g. 250 for Pokhara when the base is
  // 150), this line in the server log shows exactly which server answered and
  // how the number breaks down — base vs surge vs the test env (app-t.*) which
  // zeroes surge. Without it the rate is a black box.
  console.info('[pnd] rate', {
    baseUrl: cfg.baseUrl,
    pickup, destinationBranch: input.destinationBranch,
    cityArea: input.cityArea, location: input.location ?? cfg.pickupLocation, dims,
    delivery_amount: data.delivery_amount,
    surge_price: data.surge_price,
    total_delivery_sum: data.total_delivery_sum,
  })
  rateCache.set(key, { at: Date.now(), data })
  return data
}

export function invalidatePndRateCache() { rateCache.clear() }

// ── Quote builder for the checkout UI ────────────────────────────────────────

// Resolves the destination branch from the customer's address (multi-atom
// match against each branch's area[] tokens — highest overlap wins), then
// asks PnD for the live delivery rate. Falls back to the hand-tuned table when
// no branch matches or the API call fails, so checkout never breaks; that
// option is marked `estimated: true` and the reason is returned in `error`.
//
// `opts.destinationAtoms` — list of customer address fragments (province,
//    district, municipality, ward, street, tole, landmark). Used for branch
//    matching. The toCity string is folded into this list as a fallback.
// `opts.destinationBranchOverride` — explicit branch name (skips matching).
// `opts.location` / `opts.cityArea` — strings sent in the rate-API body's
//    `location` and `city_area` fields. Per integration spec these carry the
//    customer's street/road and tole respectively.
export async function calculatePndRates(
  _fromCity: string,
  toCity: string,
  opts?: {
    weightKg?: number; lengthCm?: number; widthCm?: number; heightCm?: number
    location?: string
    cityArea?: string
    destinationAtoms?: string[]
    destinationBranchOverride?: string
    force?: boolean
  },
  shopId?: string | null,
): Promise<{ options: PndServiceOption[]; error?: string }> {
  let branch: PndBranch | null = null
  let error: string

  try {
    const cfg    = await getPicknDropConfig(shopId ?? null)
    const isTest = /app-t\.pickndropnepal\.com/i.test(cfg.baseUrl)

    if (opts?.destinationBranchOverride) {
      const all = await getBranches(false, shopId)
      const needle = normPnd(opts.destinationBranchOverride)
      branch = all.find(b => b.status === 'Active' && normPnd(b.branch_name) === needle) ?? null
    }

    if (!branch && opts?.destinationAtoms && opts.destinationAtoms.length > 0) {
      const all = await getBranches(false, shopId)
      const active = all.filter(b => b.status === 'Active')
      const atoms = [...opts.destinationAtoms, toCity].filter(Boolean)
      const m = matchBranchForAddress(active, atoms)
      branch = m?.branch ?? null
    }

    if (!branch) branch = await resolveBranchForArea(toCity, shopId)

    if (!branch) {
      error = `no branch covers "${toCity}"`
    } else {
      const rate = await getDeliveryRate({
        destinationBranch: branch.branch_name,
        cityArea:  opts?.cityArea ?? toCity,
        location:  opts?.location,
        weightKg:  opts?.weightKg,
        lengthCm:  opts?.lengthCm,
        widthCm:   opts?.widthCm,
        heightCm:  opts?.heightCm,
      }, opts?.force, shopId)
      // Test env (app-t.*): drop surge — the test API returns synthetic surge
      // on every request (e.g. 100 + 69 = 169 for KTM→KTM), which doesn't
      // reflect actual peak-traffic conditions.
      const liveSurge = isTest ? 0 : rate.surge_price
      // Base = delivery_amount. total_delivery_sum already INCLUDES surge, so
      // when delivery_amount is missing, subtract surge back out to recover it.
      const base = rate.delivery_amount || Math.max(0, rate.total_delivery_sum - rate.surge_price)
      // Customer pays the BASE rate only; Pick & Drop's peak surge is absorbed by
      // the store. surge is still reported in meta + logs for visibility, and the
      // admin can override the final charge per order.
      if (base) {
        // ETA bands come from the branch name, its area[] list and the typed
        // city: real branch names don't always contain the city ("Capital").
        return { options: [livePndOption({ branchName: branch.branch_name, branchAreas: branch.area ?? [], toCity, charge: base, surge: liveSurge })] }
      }
      error = `no price in the rate answer for branch "${branch.branch_name}"`
    }
  } catch (e) {
    error = e instanceof Error ? e.message : String(e)
  }

  console.warn('[pnd] rate fallback', { toCity, error })
  return { options: [fallbackPndOption(toCity, branch?.area ?? [])], error }
}

// ── Order creation ────────────────────────────────────────────────────────────

export interface CreatePndOrderParams {
  // Required by API
  customerName:      string
  primaryMobileNo:   string             // 10 digits
  destinationBranch: string             // resolved branch name from getBranches/resolveBranchForArea
  codAmount:         number             // 0 if pre-paid; else product + delivery
  orderDescription:  string

  // Optional
  secondaryMobileNo?:   string
  destinationCityArea?: string
  landmark?:            string
  weightKg?:            number
  dimWeight?:           { lengthCm: number; widthCm: number; heightCm: number }
  instruction?:         string
  businessAddress?:     string          // only if vendor has multiple pickup addresses
  customerLatitude?:    number | string
  customerLongitude?:   number | string
  vendorTrackingNumber: string          // our internal order id (used as PnD reference)
  orderType?:           'Regular'
  expressDelivery?:     boolean          // paid same-day (inside valley) → express_delivery:"1"
}

export interface PndOrderResult {
  trackingId:  string                   // PnD orderID e.g. "XGAC-17"
  trackingUrl: string
  charge:      number
  status:      string
  raw:         unknown
}

export async function createPndOrder(p: CreatePndOrderParams, shopId?: string | null): Promise<PndOrderResult> {
  const cfg = await getPicknDropConfig(shopId ?? null)
  const body: Record<string, unknown> = {
    customerName:      p.customerName,
    primaryMobileNo:   p.primaryMobileNo,
    destinationBranch: p.destinationBranch,
    codAmount:         p.codAmount,
    orderDescription:  p.orderDescription,
    orderType:         p.orderType ?? 'Regular',
    vendorTrackingNumber: p.vendorTrackingNumber,
    ref:               'balapasa-ecommerce',
  }
  // Paid same-day inside the valley — PnD expects the string "1".
  if (p.expressDelivery) body.express_delivery = '1'
  if (p.secondaryMobileNo)   body.secondaryMobileNo   = p.secondaryMobileNo
  if (p.destinationCityArea) body.destinationCityArea = p.destinationCityArea
  if (p.landmark)            body.landmark            = p.landmark
  if (p.weightKg)            body.weight              = p.weightKg
  if (p.instruction)         body.instruction         = p.instruction
  if (p.businessAddress)     body.businessAddress     = p.businessAddress
  if (p.customerLatitude  != null) body.customerLatitude  = String(p.customerLatitude)
  if (p.customerLongitude != null) body.customerLongitude = String(p.customerLongitude)
  if (p.dimWeight) {
    body.dimWeight = {
      length: p.dimWeight.lengthCm,
      width:  p.dimWeight.widthCm,
      height: p.dimWeight.heightCm,
      unit:   'cm',
    }
  }

  const res = await fetch(`${cfg.baseUrl}/api/method/logi360.api.create_order`, {
    method: 'POST',
    headers: { Authorization: authHeader(cfg.apiKey, cfg.apiSecret), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`PnD create ${res.status}: ${(await res.text()).slice(0, 300)}`)
  const json = await res.json()
  // Frappe APIs sometimes return `message` as a plain success STRING rather than
  // the documented object — in that case json.message.data is undefined and the
  // real payload sits at the root (or under json.data). Probe every shape so we
  // don't fall through to the internal order id as a fake tracking number.
  const msgObj = json && typeof json.message === 'object' && json.message !== null ? json.message : null
  const data   = (msgObj?.data ?? json?.data ?? msgObj ?? json ?? {}) as Record<string, unknown>

  const orderId = (data.orderID ?? data.order_id ?? data.vendor_tracking_number ?? '') as string | number
  const tracking = (data.tracking_url ?? '') as string

  console.info('[pnd] create', {
    status: res.status,
    orderID: data.orderID, vendor_tracking_number: data.vendor_tracking_number,
    tracking_url: data.tracking_url,
    dataKeys: Object.keys(data ?? {}),
  })

  return {
    // Only use our internal order id as an absolute last resort — and flag it so
    // it's obvious in logs that PnD returned no real tracking id.
    trackingId:  orderId ? String(orderId) : p.vendorTrackingNumber,
    trackingUrl: tracking ? String(tracking) : (orderId ? `${cfg.baseUrl}/tracking/${orderId}` : ''),
    charge:      Number(data.delivery_charge ?? 0),
    status:      String(data.status ?? 'Open'),
    raw:         json,
  }
}

// Cancel an order on Pick & Drop's side (PUT cancel_order). `orderId` must be
// the PnD orderID (e.g. "ZEAD-850") — NOT our internal order id / vendor
// reference. Throws on a real failure so the caller can record a warning;
// callers should treat this as best-effort and still clear local state.
export async function cancelPndOrder(orderId: string, shopId?: string | null): Promise<{ ok: boolean; message: string }> {
  if (!orderId) return { ok: false, message: 'No Pick & Drop order id to cancel' }
  const cfg = await getPicknDropConfig(shopId ?? null)
  const res = await fetch(`${cfg.baseUrl}/api/method/logi360.api.cancel_order`, {
    method: 'PUT',
    headers: { Authorization: authHeader(cfg.apiKey, cfg.apiSecret), 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderID: orderId }),
  })
  const text = await res.text()
  let msg: { status?: string; message?: string } | undefined
  try { const j = JSON.parse(text); msg = typeof j?.message === 'object' ? j.message : undefined } catch { /* non-JSON */ }
  console.info('[pnd] cancel', { orderId, httpStatus: res.status, body: text.slice(0, 200) })
  if (!res.ok || msg?.status === 'error') {
    throw new Error(`PnD cancel ${orderId}: ${msg?.message || `HTTP ${res.status}`}`)
  }
  return { ok: true, message: msg?.message || 'Order cancelled' }
}

// ── Order status / details ────────────────────────────────────────────────────

export interface PndOrderDetails {
  order_name:        string
  status:            string
  delivery_amount:   string
  cod_amount:        string
  customer_name:     string
  primary_mobile_no: string
  pickup_branch:     string
  destination_branch:string
  status_logs:       Array<{ timestamp: string; status: string; log?: string }>
  [key: string]: unknown
}

export async function getPndOrderDetails(orderId: string, shopId?: string | null): Promise<PndOrderDetails | null> {
  if (!orderId) return null
  try {
    const cfg = await getPicknDropConfig(shopId ?? null)
    const url = `${cfg.baseUrl}/api/method/logi360.api.get_order_details?order_id=${encodeURIComponent(orderId)}`
    const res = await fetch(url, { headers: { Authorization: authHeader(cfg.apiKey, cfg.apiSecret) } })
    if (!res.ok) return null
    const json = await res.json()
    const msg  = json?.message ?? json
    const arr  = Array.isArray(msg?.data) ? msg.data : (msg?.data ? [msg.data] : [])
    return (arr[0] as PndOrderDetails) ?? null
  } catch {
    return null
  }
}

// Backward-compat alias for existing tracking.ts; thin wrapper that returns
// the same first-detail object getPndOrderDetails returns.
export const getPndOrderStatus = getPndOrderDetails

// The pickup request lives behind the adapter: delivery/adapters/pickndrop.ts requestPickup.

// ── Vendor business addresses (for dropdown when multiple pickup points) ─────

export interface PndBusinessAddresses { vendor_name: string; addresses: string[] }

export async function getBusinessAddresses(shopId?: string | null): Promise<PndBusinessAddresses | null> {
  try {
    const cfg = await getPicknDropConfig(shopId ?? null)
    const res = await fetch(`${cfg.baseUrl}/api/method/logi360.api.business_address`, {
      headers: { Authorization: authHeader(cfg.apiKey, cfg.apiSecret), 'Content-Type': 'application/json' },
      next: { revalidate: 3600 },
    })
    if (!res.ok) return null
    const json = await res.json()
    const data = json?.message?.data
    if (!data) return null
    return { vendor_name: String(data.vendor_name ?? ''), addresses: data.addresses ?? [] }
  } catch {
    return null
  }
}

// Variant that takes overrides — used during admin save before the new
// credentials have been flushed through getPicknDropConfig()'s 30s cache.
export async function fetchBusinessAddressesWithCreds(
  cfg: { baseUrl: string; apiKey: string; apiSecret: string },
): Promise<PndBusinessAddresses | null> {
  if (!cfg.apiKey || !cfg.apiSecret || !cfg.baseUrl) return null
  try {
    const res = await fetch(`${cfg.baseUrl}/api/method/logi360.api.business_address`, {
      headers: { Authorization: authHeader(cfg.apiKey, cfg.apiSecret), 'Content-Type': 'application/json' },
    })
    if (!res.ok) return null
    const json = await res.json()
    const data = json?.message?.data
    if (!data) return null
    return { vendor_name: String(data.vendor_name ?? ''), addresses: data.addresses ?? [] }
  } catch {
    return null
  }
}

// Same as the cached version of getBranches() but accepts overridden creds so
// the admin save flow can resolve a branch from freshly-saved API keys before
// the in-memory cache rotates.
export async function fetchBranchesWithCreds(
  cfg: { baseUrl: string; apiKey: string; apiSecret: string },
): Promise<PndBranch[]> {
  if (!cfg.apiKey || !cfg.apiSecret || !cfg.baseUrl) return []
  try {
    const res = await fetch(`${cfg.baseUrl}/api/method/logi360.api.get_branches`, {
      headers: { Authorization: authHeader(cfg.apiKey, cfg.apiSecret), 'Content-Type': 'application/json' },
    })
    if (!res.ok) return []
    const json = await res.json()
    return json?.message?.data?.branches ?? []
  } catch {
    return []
  }
}

// Parse a vendor address string into the three structured atoms PnD's rate
// API expects. The address is human-typed ("Balaju, Kathmandu") so we use the
// branch list as ground truth: any segment that matches a branch's area[] is
// our city_area; the branch covering it is the pickup_branch; the segment to
// the left (or the whole string before the matched area) is the location.
export function parseVendorAddress(
  address: string,
  branches: PndBranch[],
): { pickupBranch?: string; pickupArea?: string; pickupLocation?: string } {
  if (!address) return {}
  const segments = address.split(',').map(s => s.trim()).filter(Boolean)
  if (segments.length === 0) return {}

  // Walk segments right-to-left looking for a branch.area[] match — the area
  // is usually the city at the tail of the string (e.g. "..., Kathmandu").
  for (let i = segments.length - 1; i >= 0; i--) {
    const seg = segments[i]
    const segN = norm(seg)
    for (const b of branches) {
      if (b.status !== 'Active') continue
      const hit = b.area.some(a => norm(a) === segN || norm(a).includes(segN) || segN.includes(norm(a)))
        || norm(b.branch_name) === segN
      if (hit) {
        const before = segments.slice(0, i).join(', ').trim()
        return {
          pickupBranch:   b.branch_name,
          pickupArea:     seg,
          pickupLocation: before || seg,
        }
      }
    }
  }

  // No branch matched — best-effort split: last segment = area, rest = location.
  const area     = segments[segments.length - 1]
  const location = segments.slice(0, -1).join(', ') || area
  return { pickupArea: area, pickupLocation: location }
}
