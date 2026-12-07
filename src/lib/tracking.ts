import 'server-only'
import { getParcel as getPathaoParcel } from '@/lib/pathao'
import { getProvider } from '@/lib/delivery/registry'
import type { CarrierStatus } from '@/lib/tracking-shared'
import { STAGE, mapPathaoStatus, mapPndStatus } from '@/lib/tracking-map'
export { ACTIVE_STATES } from '@/lib/tracking-shared'
export type { CarrierStatus, TrackingEvent } from '@/lib/tracking-shared'

// ── In-memory cache (60s) — avoids hammering carrier APIs on auto-refresh ──
const cache = new Map<string, { at: number; data: CarrierStatus }>()
const TTL_MS = 60 * 1000

export interface FetchCarrierInput {
  shippingProvider: string | null
  pathaoHash: string | null
  pathaoOrderId: string | null
  trackingUrl: string | null
  internalStatus: string  // current OrderStatus enum value
  shippingProviderTrackingId?: string | null
  /** The partner's id written by the delivery-partner layer; read before the old columns. */
  carrierTrackingId?: string | null
  /** A seller's order (shopId set) answers its stored state and never calls the platform's courier. */
  shopId?: string | null
}

// The stored state only: no courier, no cache. A seller's parcel is read with the seller's own
// courier account (Phase B), never the platform's.
function storedStatus(input: FetchCarrierInput): CarrierStatus {
  return {
    provider:    null,
    label:       null,
    liveStatus:  null,
    mappedStage: internalStatusToStage(input.internalStatus),
    eta:         null,
    rider:       null,
    events:      [],
    trackingUrl: null,
    fetchedAt:   new Date().toISOString(),
    error:       null,
    isMock:      false,
  }
}

export async function fetchCarrierStatus(orderId: string, input: FetchCarrierInput): Promise<CarrierStatus> {
  if (input.shopId != null) return storedStatus(input)

  const cached = cache.get(orderId)
  if (cached && Date.now() - cached.at < TTL_MS) return cached.data

  const out: CarrierStatus = {
    provider:    null,
    label:       null,
    liveStatus:  null,
    mappedStage: internalStatusToStage(input.internalStatus),
    eta:         null,
    rider:       null,
    events:      [],
    trackingUrl: input.trackingUrl ?? null,
    fetchedAt:   new Date().toISOString(),
    error:       null,
    isMock:      false,
  }

  try {
    // Pathao keeps its own read: the parcel answer also carries the rider, the ETA and the event
    // log, which the partner layer's fetchStatus (a status string only) does not.
    const pathaoHash = input.carrierTrackingId || input.pathaoHash
    if (input.shippingProvider === 'PATHAO' && pathaoHash) {
      out.provider = 'PATHAO'
      out.label    = 'Pathao'
      // Detect mock by hash prefix; getParcel itself throws when called against the live API in mock mode
      const isMockHash = pathaoHash.startsWith('mock-')
      out.isMock = isMockHash
      if (isMockHash) {
        // Synthesise a plausible status based on internal order status
        out.liveStatus  = humanForStage(out.mappedStage)
        out.events      = []
      } else {
        const res = await getPathaoParcel(pathaoHash) as { data?: Record<string, unknown> } | null
        const data = res?.data ?? {}
        const raw = String(data.parcel_status ?? data.status ?? '')
        if (raw) {
          out.liveStatus  = raw.replace(/_/g, ' ')
          out.mappedStage = mapPathaoStatus(raw)
        }
        const rider = (data.rider ?? {}) as Record<string, unknown>
        const rn = data.rider_name  ?? rider.name
        const rp = data.rider_phone ?? rider.phone_number
        if (rn && rp) out.rider = { name: String(rn), phone: String(rp) }
        const eta = data.delivery_eta ?? data.eta
        if (eta) out.eta = String(eta)
        // Extract event log if present (Pathao sometimes returns `parcel_logs` or `tracking_logs`)
        const logs = (data.parcel_logs ?? data.tracking_logs ?? []) as unknown[]
        if (Array.isArray(logs)) {
          out.events = logs.flatMap(l => {
            const e = l as Record<string, unknown>
            const at = String(e.created_at ?? e.timestamp ?? e.time ?? '')
            const label = String(e.status ?? e.event ?? e.message ?? '')
            return at && label ? [{ at, label }] : []
          })
        }
      }
    } else if (input.shippingProvider === 'PICKNDROP' || input.shippingProvider === 'HELLOSERVICE') {
      // Through the partner layer: the house account (seller orders returned above).
      const key = input.shippingProvider
      const id = input.carrierTrackingId || (key === 'PICKNDROP' ? input.shippingProviderTrackingId : null)
      const provider = getProvider(key)
      if (id && provider) {
        out.provider = key
        out.label    = key === 'PICKNDROP' ? 'Pick & Drop Nepal' : 'Hello Service'
        const raw = (await provider.fetchStatus([id], { shopId: null }))[id]
        if (raw) {
          const mapped = provider.mapStatus(raw)
          out.liveStatus  = key === 'PICKNDROP' ? raw : mapped.label
          out.mappedStage = mapped.stage !== null
            ? internalStatusToStage(mapped.stage)
            // Pick & Drop's polled strings are not all in its webhook table: keep the old word match.
            : key === 'PICKNDROP' ? mapPndStatus(raw) : out.mappedStage
        }
      }
    }
  } catch (e) {
    out.error = e instanceof Error ? e.message : String(e)
  }

  cache.set(orderId, { at: Date.now(), data: out })
  return out
}

function internalStatusToStage(status: string): number {
  switch (status) {
    case 'PENDING':    return STAGE.PLACED
    case 'CONFIRMED':  return STAGE.CONFIRMED
    case 'PROCESSING': return STAGE.PROCESSING
    case 'SHIPPED':    return STAGE.SHIPPED
    case 'DELIVERED':  return STAGE.DELIVERED
    case 'CANCELLED':  return -1
    default:           return STAGE.PLACED
  }
}

function humanForStage(stage: number): string {
  switch (stage) {
    case STAGE.DELIVERED:  return 'Delivered'
    case STAGE.SHIPPED:    return 'Out for delivery'
    case STAGE.PROCESSING: return 'Picked up'
    case STAGE.CONFIRMED:  return 'Pickup requested'
    case STAGE.PLACED:     return 'Order placed'
    default:               return 'In progress'
  }
}

