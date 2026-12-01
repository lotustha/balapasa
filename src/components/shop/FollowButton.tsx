'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Loader2, Plus } from 'lucide-react'
import { rememberAction, takeAction } from '@/lib/catalog/pending-action'
import { followsNote } from '@/lib/catalog/home-market-rules'

// Follow or unfollow a shop. Everything about the viewer comes from the state route, read in
// the browser, so the page around this button stays shared cached HTML.
//
// A signed-out press is not lost: the wish is remembered for this tab, the visitor is sent
// to sign in, and the button on the page they come back to follows once and says so.

export interface FollowState {
  /** null: signed out. */
  following: boolean | null
  followers: number
}

interface Props {
  slug: string
  shopName: string
  /** What the page already knows (a list of followed shops, a state it read itself); skips the button's own read. */
  initial?: FollowState
  /** Told after every read and every change, so a follower count beside the button stays true. */
  onChange?: (state: FollowState) => void
  /** What the button says while the shop is not followed (default "Follow"). */
  followLabel?: string
  /** `manage` words the button for a list of followed shops: "Unfollow" / "Follow again". */
  variant?: 'follow' | 'manage'
  size?: 'sm' | 'md'
  /** Where the message sits relative to the button. */
  align?: 'start' | 'end'
  className?: string
  /** Fills its cell (the Marketplace "Sold by" box, where it sits beside "Visit store"). */
  block?: boolean
}

const SIGN_IN_DELAY_MS = 1200

function storage(): Storage | null {
  try { return window.sessionStorage } catch { return null }
}

function noteStore(): Storage | null {
  try { return window.localStorage } catch { return null }
}

export default function FollowButton({
  slug, shopName, initial, onChange, followLabel = 'Follow', variant = 'follow', size = 'md', align = 'start', className = '', block = false,
}: Props) {
  // undefined: not read yet. The button holds its place meanwhile, so nothing jumps.
  const [state, setState] = useState<FollowState | undefined>(initial)
  const [gone, setGone] = useState(false)
  const [busy, setBusy] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [message, setMessage] = useState<{ text: string; tone: 'ok' | 'info' | 'error' } | null>(null)
  const [changed, setChanged] = useState(false)
  const onChangeRef = useRef(onChange)
  useEffect(() => { onChangeRef.current = onChange }, [onChange])

  const apply = useCallback((next: FollowState) => {
    setState(next)
    // Remembered in this browser, so the home page holds a place for the followed-shops row.
    if (next.following === true) followsNote.write(noteStore(), true)
    onChangeRef.current?.(next)
  }, [])

  /** Asks the server to follow or unfollow; resolves to the new state, 'signed-out', or null on failure. */
  const send = useCallback(async (want: boolean): Promise<FollowState | 'signed-out' | null> => {
    try {
      const res = await fetch(`/api/shops/${encodeURIComponent(slug)}/follow`, { method: want ? 'POST' : 'DELETE' })
      if (res.status === 401) return 'signed-out'
      if (!res.ok) return null
      const data = await res.json()
      return { following: data.following === true, followers: Number(data.followers) || 0 }
    } catch {
      return null
    }
  }, [slug])

  const askSignIn = useCallback(() => {
    const path = window.location.pathname + window.location.search
    const store = storage()
    if (store) rememberAction(store, { type: 'follow', slug, path })
    setMessage({ text: 'Sign in to follow shops', tone: 'info' })
    setLeaving(true)
    window.setTimeout(() => {
      window.location.assign(`/login?returnTo=${encodeURIComponent(path)}`)
    }, SIGN_IN_DELAY_MS)
  }, [slug])

  // The first read, and the follow that was asked for before signing in.
  useEffect(() => {
    let active = true
    ;(async () => {
      let current = initial
      if (!current) {
        try {
          const res = await fetch(`/api/shops/${encodeURIComponent(slug)}/state`, { cache: 'no-store' })
          if (!active) return
          if (res.status === 404) { setGone(true); return }
          if (!res.ok) return
          const data = await res.json()
          if (!active) return
          current = {
            following: typeof data.following === 'boolean' ? data.following : null,
            followers: Number(data.followers) || 0,
          }
          apply(current)
        } catch {
          return
        }
      }
      if (current.following === null) return // signed out: a remembered wish waits for sign-in
      const store = storage()
      // Taken before the request, so a reload cannot follow twice.
      const pending = store ? takeAction(store, a => a.type === 'follow' && a.slug === slug) : null
      if (!pending) return
      const before = current
      apply({ following: true, followers: before.followers + (before.following ? 0 : 1) })
      // Not tied to `active`: the wish was already taken, so its outcome must be shown even
      // when the effect ran twice (development) and this was the first run.
      const result = await send(true)
      if (result && result !== 'signed-out') {
        apply(result)
        setChanged(true)
        setMessage({ text: `You now follow ${shopName}`, tone: 'ok' })
      } else {
        apply(before)
        setMessage({ text: `Could not follow ${shopName}. Press Follow to try again.`, tone: 'error' })
      }
    })()
    return () => { active = false }
    // `initial` is read once, on mount: a parent that re-renders must not restart the read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, shopName, apply, send])

  async function press() {
    if (busy || leaving || !state) return
    if (state.following === null) { askSignIn(); return }
    const before = state
    const want = !before.following
    // Flip at once; put it back if the server says no.
    apply({ following: want, followers: Math.max(0, before.followers + (want ? 1 : -1)) })
    setMessage(null)
    setBusy(true)
    const result = await send(want)
    setBusy(false)
    if (result === 'signed-out') { apply({ following: null, followers: before.followers }); askSignIn(); return }
    if (!result) {
      apply(before)
      setMessage({ text: `Could not ${want ? 'follow' : 'unfollow'} ${shopName}. Try again.`, tone: 'error' })
      return
    }
    apply(result)
    setChanged(true)
  }

  if (gone) return null

  const following = state?.following === true
  const label = variant === 'manage'
    ? (following ? 'Unfollow' : changed ? 'Follow again' : 'Follow')
    : (following ? 'Following' : followLabel)
  const spoken = following ? `Unfollow ${shopName}` : `Follow ${shopName}`
  // Quiet when there is nothing left to ask for; the strong fill is the invitation.
  const quiet = following
  const sizing = size === 'sm' ? 'min-h-11 px-3.5 text-xs' : 'min-h-11 px-5 text-sm'
  // The mk: classes are the Marketplace layout's colours (held to 4.5:1 by its tokens); in Classic
  // they match nothing, so the button is what it always was.
  const tone = quiet
    ? 'border border-slate-200 bg-surface text-slate-700 hover:border-slate-300 hover:bg-slate-50 mk:border-mk-line-strong mk:bg-mk-surface mk:text-mk-ink mk:hover:border-mk-line-strong mk:hover:bg-mk-sunk'
    : 'border border-transparent bg-primary text-white hover:bg-primary-dark mk:bg-mk-action mk:text-mk-on-action mk:hover:bg-mk-action'
  const Icon = busy || leaving ? Loader2 : following && variant === 'follow' ? Check : !following ? Plus : null
  const messageTone = message?.tone === 'error' ? 'text-red-600 mk:text-mk-danger' : message?.tone === 'ok' ? 'text-primary mk:text-mk-accent' : 'text-slate-600 mk:text-mk-muted'

  return (
    <span className={block
      ? `flex min-w-0 flex-col gap-1 items-stretch ${className}`
      : `inline-flex flex-col gap-1 ${align === 'end' ? 'items-end' : 'items-start'} ${className}`}>
      <button
        type="button"
        onClick={press}
        disabled={!state || busy || leaving}
        aria-pressed={state ? following : undefined}
        aria-label={spoken}
        aria-busy={busy || leaving || !state}
        className={`inline-flex items-center justify-center gap-1.5 rounded-full mk:rounded-mk-md font-bold whitespace-nowrap transition-colors duration-200 cursor-pointer disabled:cursor-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2 ${sizing} ${tone} ${!state ? 'opacity-60' : ''}`}
      >
        {Icon && <Icon size={size === 'sm' ? 13 : 15} className={busy || leaving ? 'animate-spin motion-reduce:animate-none' : ''} aria-hidden="true" />}
        {label}
      </button>
      <span role="status" aria-live="polite" className={`text-xs font-semibold leading-snug ${messageTone} ${message ? '' : 'sr-only'}`}>
        {message?.text ?? ''}
      </span>
    </span>
  )
}
