// Hello Service status → what it does to our order (spec §4). Pure: no imports, so node --test
// can load it. The four groups are the 27 statuses their live /statuses call answered:
//   - no change: the order is left alone and nothing is flagged;
//   - SHIPPED / DELIVERED: the order moves forward (forward-only; COD paid on DELIVERED);
//   - flagged: logged for staff with no automatic status, payment or stock change.
// Any status not listed is flagged with its raw text as the label, never guessed.

export const HSN_STATUS_GROUPS = {
  noChange:  ['pending', 'assigned-for-pickup', 'pickup_rescheduled', 'unhold', 'unknown'],
  shipped:   ['picked_up', 'received_warehouse', 'dispatched', 'in-transit', 'at-central-hub', 'in-destination-hub', 'rescheduled_delivery'],
  delivered: ['delivered'],
  flagged: [
    'partial_delivered', 'hold', 'damaged', 'exchanged', 'exchange_requested', 'cancel', 'return-requested',
    'follow-up-for-return', 'confirm-for-return', 'in-return-process', 'return-to-hub', 'return-processed',
    'returned', 'return-received-by-merchant',
  ],
}

export interface HsnMapped {
  stage: 'SHIPPED' | 'DELIVERED' | null
  flag:  boolean
  label: string
}

// Their list mixes dashes and underscores; compare on one spelling so either is understood.
const key = (s: string) => s.trim().toLowerCase().replace(/[\s-]+/g, '_')

const TABLE = new Map<string, Omit<HsnMapped, 'label'>>([
  ...HSN_STATUS_GROUPS.noChange.map(s => [key(s), { stage: null, flag: false }] as const),
  ...HSN_STATUS_GROUPS.shipped.map(s => [key(s), { stage: 'SHIPPED', flag: false }] as const),
  ...HSN_STATUS_GROUPS.delivered.map(s => [key(s), { stage: 'DELIVERED', flag: false }] as const),
  ...HSN_STATUS_GROUPS.flagged.map(s => [key(s), { stage: null, flag: true }] as const),
])

export function mapHsnStatus(raw: string): HsnMapped {
  const hit = TABLE.get(key(raw ?? ''))
  if (!hit) return { stage: null, flag: true, label: raw }
  return { ...hit, label: raw.trim().toLowerCase().replace(/[-_]+/g, ' ') }
}
