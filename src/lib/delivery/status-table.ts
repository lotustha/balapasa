// Maps a partner's raw status through a table of exact status codes (the shape of the
// Pick & Drop webhook's PND_STATUS_MAP). Pure: types only, so node --test can load it.
// A status that is not in the table maps to no stage, so it changes nothing.

import type { MappedStatus } from './status'

export interface StatusTableEntry {
  mappedStatus: MappedStatus | null
  emailKind?: string
}

const FAILURE_KINDS = new Set(['PICKUP_FAILED', 'DELIVERY_ATTEMPT_FAILED', 'REATTEMPTS_FAILED', 'CANCELLED'])

export function mapFromTable(
  raw: string,
  table: Record<string, StatusTableEntry>,
): { stage: MappedStatus | null; label: string; failed?: boolean } {
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, '_')
  const label = raw.trim().replace(/_/g, ' ')
  const entry = Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined
  if (!entry) return { stage: null, label }
  const failed = entry.mappedStatus === 'CANCELLED' || (entry.emailKind !== undefined && FAILURE_KINDS.has(entry.emailKind))
  return failed ? { stage: entry.mappedStatus, label, failed: true } : { stage: entry.mappedStatus, label }
}
