// An order's status as the Marketplace layout prints it: a word, an icon (never colour alone)
// and its place on the four-step line. One rule for the three places that print a status
// (orders, order detail, track order). The words are the ones the account pages use today.

export type StatusIcon = 'clock' | 'check' | 'package' | 'truck' | 'home' | 'x'

export interface StatusView {
  label: string
  icon: StatusIcon
  /** Index into ORDER_STEPS, or null for a cancelled order or a status nobody knows. */
  step: 0 | 1 | 2 | 3 | null
}

export const ORDER_STEPS = ['Placed', 'Confirmed', 'Shipped', 'Delivered'] as const

const KNOWN: Record<string, StatusView> = {
  PENDING: { label: 'Pending', icon: 'clock', step: 0 },
  CONFIRMED: { label: 'Confirmed', icon: 'check', step: 1 },
  PROCESSING: { label: 'Processing', icon: 'package', step: 1 },
  SHIPPED: { label: 'Shipped', icon: 'truck', step: 2 },
  DELIVERED: { label: 'Delivered', icon: 'home', step: 3 },
  CANCELLED: { label: 'Cancelled', icon: 'x', step: null },
}

export function statusView(status: string): StatusView {
  if (Object.prototype.hasOwnProperty.call(KNOWN, status)) return { ...KNOWN[status] }
  return { label: status, icon: 'clock', step: null }
}
