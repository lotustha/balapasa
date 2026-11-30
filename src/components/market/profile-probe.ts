// The account probe the Marketplace chrome shares. The header and the bottom navigation both
// ask, in the same commit after every route change, who is signed in; they share the one request
// that is in flight, so a page view costs one GET /api/account/profile, as in Classic. Nothing is
// kept once it answers, so the next route change asks again (a sign-in or sign-out shows).

export interface ProbedProfile { name: string | null; email: string }

let inFlight: Promise<ProbedProfile | null> | null = null

/** The signed-in shopper, or null when signed out or the probe fails. Browser only. */
export function probeProfile(): Promise<ProbedProfile | null> {
  if (inFlight) return inFlight
  const p: Promise<ProbedProfile | null> = fetch('/api/account/profile', { cache: 'no-store' })
    .then(r => (r.ok ? r.json() : null))
    .then(d => (d?.profile ? { name: d.profile.name ?? null, email: String(d.profile.email ?? '') } : null))
    .catch(() => null)
    .finally(() => { if (inFlight === p) inFlight = null })
  inFlight = p
  return p
}
