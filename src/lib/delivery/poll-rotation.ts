// Turn order for the delivery-status cron. Pure, relative imports only (unit-tested).
//
// A parcel stuck on a status the cron skips (a repeated word, a flagged word, no answer) writes
// no log row and does not touch the order's updatedAt, so ordering by updatedAt alone keeps it
// at the head of every run. The cron records carrierPolledAt each time it asks, and asks in this
// order: never asked first, then the longest since asked, then the least recently updated.

export interface PollCandidate {
  carrierPolledAt: Date | null
  updatedAt:       Date
}

export function pollOrder<T extends PollCandidate>(rows: readonly T[]): T[] {
  return rows
    .map((row, i) => ({ row, i }))
    .sort((a, b) => {
      const pa = a.row.carrierPolledAt, pb = b.row.carrierPolledAt
      if (pa === null && pb !== null) return -1
      if (pa !== null && pb === null) return 1
      if (pa !== null && pb !== null && pa.getTime() !== pb.getTime()) return pa.getTime() - pb.getTime()
      const ua = a.row.updatedAt.getTime(), ub = b.row.updatedAt.getTime()
      if (ua !== ub) return ua - ub
      return a.i - b.i
    })
    .map(x => x.row)
}

/** The first `max` rows in poll order: the ones a capped run asks. */
export function pickPollBatch<T extends PollCandidate>(rows: readonly T[], max: number): T[] {
  return pollOrder(rows).slice(0, Math.max(0, max))
}
