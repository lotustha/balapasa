// Order status stages a partner status can map onto, and the "never regress" rule.
// Pure: no imports, so node --test can load it.

export type MappedStatus = 'PENDING' | 'CONFIRMED' | 'PROCESSING' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED'

const STATUS_RANK: Record<MappedStatus, number> = {
  PENDING:    0,
  CONFIRMED:  1,
  PROCESSING: 2,
  SHIPPED:    3,
  DELIVERED:  4,
  CANCELLED:  4, // terminal; treated as same rank as DELIVERED for the "no regress" check
}

export function canAdvanceStatus(current: MappedStatus, next: MappedStatus): boolean {
  if (current === 'DELIVERED' || current === 'CANCELLED') return false
  return STATUS_RANK[next] >= STATUS_RANK[current]
}
