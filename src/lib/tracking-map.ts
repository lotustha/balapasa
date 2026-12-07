// Carrier status string -> our 0..4 internal stage (-1 = failed / cancelled / returned).
// Pure: no imports. Order matters: failed/cancel/return, then out for delivery, then delivered,
// so "delivery_failed" and "out_for_delivery" are never read as Delivered.
export const STAGE = {
  PLACED:     0,
  CONFIRMED:  1,
  PROCESSING: 2,
  SHIPPED:    3,
  DELIVERED:  4,
} as const

function isFailed(s: string): boolean {
  return s.includes('fail') || s.includes('cancel') || s.includes('return')
}
function isOutForDelivery(s: string): boolean {
  return s.includes('out for delivery') || s.includes('out_for_delivery') || s.includes('out-for-delivery')
}

export function mapPathaoStatus(raw: string): number {
  const s = raw.toLowerCase()
  if (isFailed(s))                                return -1
  if (isOutForDelivery(s))                        return STAGE.SHIPPED
  if (s.includes('deliver'))                      return STAGE.DELIVERED
  if (s.includes('transit'))                      return STAGE.SHIPPED
  if (s.includes('pickup') && (s.includes('done') || s.includes('completed') || s.includes('picked'))) return STAGE.PROCESSING
  return STAGE.CONFIRMED
}

export function mapPndStatus(raw: string): number {
  const s = raw.toLowerCase()
  if (isFailed(s))                                return -1
  if (isOutForDelivery(s))                        return STAGE.SHIPPED
  if (s.includes('deliver'))                      return STAGE.DELIVERED
  if (s.includes('transit'))                      return STAGE.SHIPPED
  if (s.includes('picked') || s.includes('pickup_success')) return STAGE.PROCESSING
  return STAGE.CONFIRMED
}
