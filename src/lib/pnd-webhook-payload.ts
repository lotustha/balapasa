// Reading a Pick & Drop webhook body. The documented body (docs/reference/pickndrop-api/
// webhook-integration.md) is flat: { orderID, status, timestamp, tracking_number, comments, epod,
// package_type }. The live sender is Frappe (it sends an x-frappe-webhook-signature header), and
// every live post was refused with "Missing tracking_number or status" until 2026-12-10, so the
// body is also read when wrapped (data / doc / message, as an object or a JSON string) and with
// the id or status under other names. Both ids are kept: an order is booked under Pick & Drop's
// order ID (stored as pndOrderId), while tracking_number is the parcel's tracking code.
//
// No imports: tested with plain objects (pnd-webhook-payload.test.mjs).

export interface PndEventRead {
  /** Ids to find the order by, order ID first, without blanks or repeats. */
  ids:             string[]
  status:          string
  timestamp:       string
  tracking_number: string
  comments:        string | null
  epod:            string | null
  package_type:    string | null
}

type Obj = Record<string, unknown>

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '')

function first(o: Obj, keys: string[]): string {
  for (const k of keys) {
    const v = str(o[k])
    if (v) return v
  }
  return ''
}

const ORDER_ID_KEYS = ['orderID', 'order_id', 'orderId', 'name']
const TRACKING_KEYS = ['tracking_number', 'trackingNumber', 'tracking_no']
const STATUS_KEYS = ['status', 'workflow_state', 'order_status']
const WRAPPERS = ['data', 'doc', 'message']

/** The body itself, then each wrapper in it (an object, or a JSON string holding one). */
function candidates(body: Obj): Obj[] {
  const out: Obj[] = [body]
  for (const w of WRAPPERS) {
    let v = body[w]
    if (typeof v === 'string') {
      try { v = JSON.parse(v) } catch { continue }
    }
    if (isObj(v)) out.push(v)
  }
  return out
}

/** The event in a parsed webhook body, or null when it has no status or no id. */
export function readPndEvent(body: unknown): PndEventRead | null {
  if (!isObj(body)) return null
  for (const o of candidates(body)) {
    const status = first(o, STATUS_KEYS)
    const orderId = first(o, ORDER_ID_KEYS)
    const tracking = first(o, TRACKING_KEYS)
    const ids = [...new Set([orderId, tracking].filter(Boolean))]
    if (!status || ids.length === 0) continue
    return {
      ids,
      status,
      timestamp: first(o, ['timestamp', 'modified', 'creation']),
      tracking_number: tracking || orderId,
      comments: first(o, ['comments', 'comment']) || null,
      epod: first(o, ['epod']) || null,
      package_type: first(o, ['package_type']) || null,
    }
  }
  return null
}

/** The key names of a body, one level into objects ('data{a,b},event'), never a value. */
export function pndPayloadShape(body: unknown): string {
  if (Array.isArray(body)) return '[array]'
  if (!isObj(body)) return `(${body === null ? 'null' : typeof body})`
  return Object.keys(body).map(k => {
    const v = body[k]
    return isObj(v) ? `${k}{${Object.keys(v).join(',')}}` : k
  }).join(',')
}

/**
 * What kind of value sits under each id and status key of a body (and of its wrappers), never
 * the value: 'status=string,tracking_number=null'. A refused body that has the keys still says
 * nothing in pndPayloadShape; this says which of them was empty or not text.
 */
export function pndPayloadKinds(body: unknown): string {
  if (!isObj(body)) return ''
  const kind = (v: unknown) =>
    v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v === 'string' ? (v.trim() ? 'string' : 'empty') : typeof v
  const out: string[] = []
  candidates(body).forEach((o, i) => {
    for (const k of [...ORDER_ID_KEYS, ...TRACKING_KEYS, ...STATUS_KEYS]) {
      if (k in o) out.push(`${i === 0 ? '' : 'wrapped.'}${k}=${kind(o[k])}`)
    }
  })
  return out.join(',')
}
