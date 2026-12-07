// What an order's status-log row says, and to whom. Pure: no imports, so node --test loads it.
//
// The log is read by three audiences: staff (the admin order page), the signed-in customer
// (their own order page) and anyone holding an order code (GET /api/track, no login). Staff
// actions therefore write a fixed comment with no personal data and no staff identity; the
// before/after values, the reason and who did it live in `payload`, which only the admin
// route returns. The readers below also blank comments of rows written before that rule.

/** The fixed comments of the staff actions. Nothing personal: these reach the public track page. */
export const ADDRESS_CORRECTED_COMMENT = 'Delivery details corrected'
export const CHARGE_CHANGED_COMMENT = 'Delivery charge updated'

export interface LogRowText { source: string; rawStatus: string | null; comment: string | null }

/** Rows whose comment holds the customer's full address: never shown by order code alone. */
const ADDRESS_IN_COMMENT = new Set(['address_edited_by_customer'])
const FIXED_STAFF_COMMENT: Record<string, string> = {
  delivery_address_corrected: ADDRESS_CORRECTED_COMMENT,
  delivery_charge_changed:    CHARGE_CHANGED_COMMENT,
}

/**
 * The comment a non-staff reader may see. A staff row (source ADMIN) shows only its fixed
 * wording, never free text typed by staff. `byCodeOnly` (the public track endpoint) also hides
 * the rows that quote the customer's own address, which that endpoint masks everywhere else.
 */
export function customerLogComment(log: LogRowText, byCodeOnly: boolean): string | null {
  if (log.source === 'ADMIN') return FIXED_STAFF_COMMENT[log.rawStatus ?? ''] ?? null
  if (byCodeOnly && ADDRESS_IN_COMMENT.has(log.rawStatus ?? '')) return null
  return log.comment
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})

/** For staff only: the detail of a staff action, from the row's payload. Null for any other row. */
export function staffLogDetail(rawStatus: string | null, payload: unknown): string | null {
  const p = obj(payload)
  const by = str(p.by)
  if (rawStatus === 'delivery_address_corrected') {
    const b = obj(p.before)
    if (!p.before) return null
    return `Corrected${by ? ` by ${by}` : ''}. Before: name "${str(b.name)}", phone "${str(b.phone)}", address "${str(b.address)}"`
  }
  if (rawStatus === 'delivery_charge_changed') {
    if (typeof p.from !== 'number' || typeof p.to !== 'number') return null
    const reason = str(p.reason)
    return `Changed from Rs ${p.from} to Rs ${p.to}${by ? ` by ${by}` : ''}${reason ? `: ${reason}` : ''}`
  }
  return null
}
