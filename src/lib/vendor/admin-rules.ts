// What the platform admin may do to a vendor's status. Pure and import-free.

export type VendorStatusName = 'PENDING' | 'ACTIVE' | 'REJECTED' | 'SUSPENDED'
export type VendorAction = 'approve' | 'reject' | 'suspend' | 'reinstate'

const MOVES: Record<VendorAction, Partial<Record<VendorStatusName, VendorStatusName>>> = {
  approve: { PENDING: 'ACTIVE', REJECTED: 'ACTIVE' },
  reject: { PENDING: 'REJECTED' },
  suspend: { ACTIVE: 'SUSPENDED' },
  reinstate: { SUSPENDED: 'ACTIVE' },
}

/** The status an action leads to, or null when it is not allowed from here. */
export function nextStatus(vendor: { status: VendorStatusName; isPlatform: boolean }, action: string): VendorStatusName | null {
  // The platform's own vendor runs the website's Daraz jobs: it is never switched off this way.
  if (vendor.isPlatform && (action === 'suspend' || action === 'reject')) return null
  return MOVES[action as VendorAction]?.[vendor.status] ?? null
}
