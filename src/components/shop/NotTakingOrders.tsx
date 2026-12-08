'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { Bookmark, Check, Loader2, PauseCircle } from 'lucide-react'
import FollowButton, { type FollowState } from '@/components/shop/FollowButton'
import { PENDING_KEY, rememberAction, takeAction } from '@/lib/catalog/pending-action'
import { NOT_TAKING_TITLE, notTakingLine, type NotTakingReason } from '@/lib/catalog/shop-face'

// What stands where the buy buttons would be while a shop is not taking orders. It is not a
// dead end: the shop can be followed and the product saved for later, and a visitor who is
// sent to sign in for either comes back to this page with it done.
//
// In the admin preview it only says that ordering is off there.

interface Props {
  reason: NotTakingReason
  shopName: string | null
  shopSlug: string | null
  productId: string
  /** What the shop's state route said about following: undefined while it is read, null when it gave no answer. */
  follow?: FollowState | null
  onFollowChange?: (state: FollowState) => void
  /** Whether the page already knows the product is in the wishlist (its heart). */
  saved?: boolean
  onSaved?: () => void
  /** The Marketplace form (the Marketplace product page passes it). */
  market?: boolean
  /** A holiday's first day back, an admin hold, and "closed before its holiday", as the shop's state route said. */
  extra?: { until?: string | null; held?: boolean; beforeHoliday?: boolean }
}

const SIGN_IN_DELAY_MS = 1200

function storage(): Storage | null {
  try { return window.sessionStorage } catch { return null }
}

/** Whether the product is in the signed-in customer's wishlist; 'signed-out' on 401, null when unknown. */
async function readSaved(productId: string): Promise<boolean | 'signed-out' | null> {
  try {
    const res = await fetch('/api/wishlist', { cache: 'no-store' })
    if (res.status === 401) return 'signed-out'
    if (!res.ok) return null
    const data = await res.json()
    return Array.isArray(data?.wishlist) && data.wishlist.some((w: { id?: unknown }) => w?.id === productId)
  } catch {
    return null
  }
}

/**
 * Puts the product in the wishlist. The route is a toggle, so the list is read first: a
 * product that is already saved must not be taken out by pressing "Save for later".
 */
async function save(productId: string): Promise<'saved' | 'signed-out' | 'failed'> {
  const already = await readSaved(productId)
  if (already === 'signed-out') return 'signed-out'
  if (already === true) return 'saved'
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await fetch('/api/wishlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId }),
      })
      if (res.status === 401) return 'signed-out'
      if (!res.ok) return 'failed'
      const data = await res.json()
      // false: it was saved in between (another tab) and this press took it out. Put it back.
      if (data?.wishlisted !== false) return 'saved'
    }
    return 'failed'
  } catch {
    return 'failed'
  }
}

export default function NotTakingOrders({
  reason, shopName, shopSlug, productId, follow, onFollowChange, saved = false, onSaved, market = false, extra }: Props) {
  const [savedHere, setSavedHere] = useState(false)
  const [busy, setBusy] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [message, setMessage] = useState<{ text: string; tone: 'ok' | 'info' | 'error' } | null>(null)
  const isSaved = saved || savedHere
  const preview = reason === 'preview'

  // Back from signing in: the save that was asked for is done once, without a second press.
  useEffect(() => {
    if (preview) return
    const store = storage()
    if (!store) return
    // Nothing was asked for before signing in: no request at all.
    try { if (!store.getItem(PENDING_KEY)) return } catch { return }
    ;(async () => {
      const already = await readSaved(productId)
      if (already === 'signed-out' || already === null) return // still signed out: the wish waits
      // Taken before the request, so a reload cannot save twice.
      const pending = takeAction(store, a => a.type === 'save' && a.productId === productId)
      if (!pending) return
      // Not tied to the effect's lifetime: the wish was taken, so its outcome must be shown
      // even when the effect ran twice (development) and this was the first run.
      const result = already === true ? 'saved' : await save(productId)
      if (result === 'saved') {
        setSavedHere(true)
        onSaved?.()
        setMessage({ text: 'Saved to your wishlist', tone: 'ok' })
      } else if (result === 'failed') {
        setMessage({ text: 'Could not save this. Press Save for later to try again.', tone: 'error' })
      }
    })()
    // Once per product: `onSaved` only reports upward and must not restart the read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId, preview])

  async function pressSave() {
    if (busy || leaving || isSaved) return
    setBusy(true)
    setMessage(null)
    const result = await save(productId)
    setBusy(false)
    if (result === 'saved') {
      setSavedHere(true)
      onSaved?.()
      setMessage({ text: 'Saved to your wishlist', tone: 'ok' })
      return
    }
    if (result === 'failed') {
      setMessage({ text: 'Could not save this. Try again.', tone: 'error' })
      return
    }
    // Signed out: remember the wish for this tab and go to sign in, to come back here.
    const path = window.location.pathname + window.location.search
    const store = storage()
    if (store) rememberAction(store, { type: 'save', productId, path })
    setMessage({ text: 'Sign in to save items', tone: 'info' })
    setLeaving(true)
    window.setTimeout(() => {
      window.location.assign(`/login?returnTo=${encodeURIComponent(path)}`)
    }, SIGN_IN_DELAY_MS)
  }

  // The Marketplace form: the warning notice (icon, title, the line), Follow and Save for later.
  if (market) {
    return (
      <section aria-label={NOT_TAKING_TITLE} data-not-taking={reason} className="mk-notice mk-pd-closed">
        <PauseCircle size={20} aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="mk-notice-title">{NOT_TAKING_TITLE}</p>
          <p>{notTakingLine(reason, shopName, extra)}</p>
          {!preview && (
            <>
              <div className="mk-notice-act">
                {shopSlug && follow === undefined && <span className="mk-pd-hold" aria-hidden="true" />}
                {shopSlug && follow && (
                  <FollowButton slug={shopSlug} shopName={shopName ?? 'this shop'} initial={follow} onChange={onFollowChange} followLabel="Follow this shop" />
                )}
                {isSaved ? (
                  <Link href="/account/wishlist" prefetch={false} className="mk-btn mk-btn-sec">
                    <Check size={16} aria-hidden="true" /> Saved. View wishlist
                  </Link>
                ) : (
                  <button type="button" onClick={pressSave} disabled={busy || leaving} aria-busy={busy || leaving} className="mk-btn mk-btn-sec">
                    {busy || leaving
                      ? <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                      : <Bookmark size={16} aria-hidden="true" />}
                    Save for later
                  </button>
                )}
              </div>
              <p role="status" aria-live="polite" className={message ? 'mk-pd-note' : 'mk-sr'}>{message?.text ?? ''}</p>
            </>
          )}
        </div>
      </section>
    )
  }

  const messageTone = message?.tone === 'error' ? 'text-red-700' : message?.tone === 'ok' ? 'text-primary' : 'text-slate-700'
  const quietButton = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full border border-slate-200 bg-surface px-5 text-sm font-bold text-slate-800 whitespace-nowrap transition-colors duration-200 hover:border-slate-300 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2'

  return (
    <section
      aria-label={NOT_TAKING_TITLE}
      data-not-taking={reason}
      className="rounded-2xl border border-amber-200 bg-amber-50 p-4 sm:p-5"
    >
      <div className="flex gap-3">
        <PauseCircle size={22} className="mt-0.5 shrink-0 text-amber-700" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="font-heading text-base font-bold leading-snug text-amber-900">{NOT_TAKING_TITLE}</p>
          <p className="mt-1 text-sm leading-relaxed text-amber-900">{notTakingLine(reason, shopName, extra)}</p>

          {!preview && (
            <>
              <div className="mt-4 flex flex-wrap items-start gap-2.5">
                {shopSlug && follow === undefined && (
                  // Holds the button's place while the shop's state is read, so nothing jumps.
                  <span className="inline-block min-h-11 w-40 animate-pulse rounded-full bg-amber-100 motion-reduce:animate-none" aria-hidden="true" />
                )}
                {shopSlug && follow && (
                  <FollowButton
                    slug={shopSlug}
                    shopName={shopName ?? 'this shop'}
                    initial={follow}
                    onChange={onFollowChange}
                    followLabel="Follow this shop"
                  />
                )}
                {isSaved ? (
                  <Link href="/account/wishlist" className={quietButton}>
                    <Check size={15} className="text-primary" aria-hidden="true" /> Saved. View wishlist
                  </Link>
                ) : (
                  <button type="button" onClick={pressSave} disabled={busy || leaving} aria-busy={busy || leaving}
                    className={`${quietButton} cursor-pointer disabled:cursor-default disabled:opacity-70`}>
                    {busy || leaving
                      ? <Loader2 size={15} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                      : <Bookmark size={15} aria-hidden="true" />}
                    Save for later
                  </button>
                )}
              </div>
              <p role="status" aria-live="polite" className={`mt-2 text-xs font-semibold leading-snug ${messageTone} ${message ? '' : 'sr-only'}`}>
                {message?.text ?? ''}
              </p>
            </>
          )}
        </div>
      </div>
    </section>
  )
}
