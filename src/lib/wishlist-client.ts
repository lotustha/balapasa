// The shopper's saved products, as every Marketplace card on a page sees them. One read of
// GET /api/wishlist per page load, made only after the account probe says somebody is signed in;
// a press on one card's heart is shown on every card of the same product (setSaved). Browser
// only: nothing here runs on the server, and a card's first render never depends on it.

import { probeProfile } from '@/components/market/profile-probe'

type Listener = () => void

let saved = new Set<string>()
/** The page the set was read for: a new page (a client navigation included) reads it again. */
let readFor: string | null = null
let reading: Promise<Set<string>> | null = null
/** What the last read found: somebody signed in, nobody, or not read yet. */
let signedIn: boolean | null = null
const listeners = new Set<Listener>()
/** Presses made while the read is in flight. */
const pressedOn = new Set<string>()
const pressedOff = new Set<string>()

function emit() {
  for (const l of listeners) l()
}

function pageKey(): string {
  return window.location.pathname + window.location.search
}

/** The ids of the saved products; an empty set when signed out or when the read fails. */
export function savedIds(): Promise<Set<string>> {
  const key = pageKey()
  if (reading && readFor === key) return reading
  readFor = key
  reading = probeProfile()
    .then(async who => {
      signedIn = who !== null
      if (!who) return new Set<string>()
      const res = await fetch('/api/wishlist', { cache: 'no-store' })
      if (!res.ok) return new Set<string>()
      const data = await res.json()
      const ids = Array.isArray(data?.wishlist) ? data.wishlist.map((w: { id?: unknown }) => w?.id).filter((id: unknown): id is string => typeof id === 'string') : []
      return new Set<string>(ids)
    })
    .catch(() => new Set<string>())
    .then(ids => {
      // Presses made while the read was in flight win over what it found.
      if (readFor === key) {
        saved = new Set([...ids, ...pressedOn])
        for (const id of pressedOff) saved.delete(id)
        pressedOn.clear()
        pressedOff.clear()
        emit()
      }
      return saved
    })
  return reading
}

let mounted = 0

/**
 * Called by each card while it is on the page. When the last one goes (the shopper left the
 * page), what was read is forgotten, so a return by a client navigation (the sign-in page sends
 * the shopper back with router.push, and Back keeps this module too) reads again and sees a
 * sign-in or a save made elsewhere.
 */
export function retain(): () => void {
  mounted++
  return () => {
    mounted = Math.max(0, mounted - 1)
    if (mounted === 0) {
      reading = null
      readFor = null
      signedIn = null
    }
  }
}

/** Whether the last read found somebody signed in (null before the first read answers). */
export function knownSignedIn(): boolean | null {
  return signedIn
}

/** Whether a product is saved, as last known on this page. */
export function isSaved(id: string): boolean {
  return saved.has(id)
}

/** For useSyncExternalStore: called whenever any product's saved state changes. */
export function subscribe(listener: Listener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function mark(id: string, on: boolean) {
  if (on) { saved.add(id); pressedOn.add(id); pressedOff.delete(id) } else { saved.delete(id); pressedOff.add(id); pressedOn.delete(id) }
  saved = new Set(saved)
  emit()
}

/**
 * Saves or removes a product. Every card of it on the page follows at once, and goes back if the
 * request fails. 'signed-out' when there is no session (the card then offers to sign in).
 */
export async function setSaved(id: string, on: boolean): Promise<'ok' | 'signed-out' | 'failed'> {
  const before = saved.has(id)
  mark(id, on)
  try {
    if (!on) {
      const res = await fetch(`/api/wishlist?productId=${encodeURIComponent(id)}`, { method: 'DELETE' })
      if (res.status === 401) { mark(id, before); return 'signed-out' }
      if (!res.ok) { mark(id, before); return 'failed' }
      return 'ok'
    }
    // The route toggles. An answer of "not saved" means it was saved in between (another tab)
    // and this press took it out: press again to put it back.
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await fetch('/api/wishlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId: id }),
      })
      if (res.status === 401) { mark(id, before); return 'signed-out' }
      if (!res.ok) break
      const data = await res.json().catch(() => null)
      if (data?.wishlisted !== false) return 'ok'
    }
    mark(id, before)
    return 'failed'
  } catch {
    mark(id, before)
    return 'failed'
  }
}
