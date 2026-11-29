// How many Daraz print jobs may run at once: one per shop, and a few in the whole web process.
// Pure and import-free. The count lives in the process that made the gate, so with several
// Node processes the limit holds per process (see the deployment note).
//
// This is what keeps a reload of the waiting tab, or a second click, from starting another burst
// of Daraz calls on the one app key that every vendor's prints and the orders job share.

export interface Entered { ok: true; shops: string[]; busy: string[]; leave(): void }
export interface Refused { ok: false; reason: 'shops' | 'total'; busy: string[] }

export function createGate(limits: { total?: number } = {}): { enter(shopIds: string[]): Entered | Refused } {
  const total = limits.total ?? 2
  /** shop id → the job holding it. The job object is the proof of ownership when leaving. */
  const held = new Map<string, object>()
  let running = 0

  function enter(shopIds: string[]): Entered | Refused {
    const asked = [...new Set(shopIds)]
    const shops = asked.filter(id => !held.has(id))
    const busy = asked.filter(id => held.has(id))
    if (shops.length === 0) return { ok: false, reason: 'shops', busy }
    if (running >= total) return { ok: false, reason: 'total', busy: [] }

    const job = {}
    for (const id of shops) held.set(id, job)
    running++
    let left = false
    return {
      ok: true,
      shops,
      busy,
      leave() {
        if (left) return
        left = true
        // Only what this job still holds: a late second call must not free a shop taken since.
        for (const id of shops) if (held.get(id) === job) held.delete(id)
        running--
      },
    }
  }

  return { enter }
}
