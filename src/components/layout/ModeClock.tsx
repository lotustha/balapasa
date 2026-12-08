'use client'

import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { shouldSettle, retryAfter, sleepFor } from '@/lib/modes-clock'

/**
 * Corrects a page that was cached before a mode started or ended. `nextChangeAt` is the next such
 * instant as the server knew it when it rendered. When that instant has passed (on load, or while
 * the page is open) this asks the server to rebuild the storefront (POST /api/modes/settle) and
 * refreshes the page. The rebuild is only marked by that call, so a refresh may still bring the
 * old page: then it refreshes again after 2 s and after 10 s, and stops. At most three refreshes
 * for one `nextChangeAt`, never a loop. Renders nothing.
 */
export default function ModeClock({ nextChangeAt }: { nextChangeAt: string }) {
  const router = useRouter()
  // The value already settled for, and the refreshes made for it. Refs, so that an effect that
  // runs again (React runs it twice in development) never settles or counts a second time.
  const settledFor = useRef<string | null>(null)
  const retries = useRef(0)
  // What the page shows now: a refresh that brings a new value ends the retries.
  const shown = useRef(nextChangeAt)
  const mounted = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const settling = useRef(false)

  useEffect(() => {
    mounted.current = true
    shown.current = nextChangeAt

    const retry = () => {
      const wait = retryAfter(shown.current, settledFor.current, retries.current)
      if (wait === null) return
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => {
        if (!mounted.current || retryAfter(shown.current, settledFor.current, retries.current) === null) return
        retries.current += 1
        router.refresh()
        retry()
      }, wait)
    }

    const look = () => {
      if (!mounted.current) return
      if (nextChangeAt === settledFor.current) return   // already handled; its retries run on their own
      if (!shouldSettle(nextChangeAt, Date.now(), settledFor.current)) {
        // Not yet: sleep until the instant, in steps a timer can hold.
        timer.current = setTimeout(look, Math.max(250, sleepFor(nextChangeAt, Date.now())))
        return
      }
      settledFor.current = nextChangeAt
      retries.current = 0
      settling.current = true
      fetch('/api/modes/settle', { method: 'POST', cache: 'no-store' })
        .catch(() => {})
        .finally(() => {
          settling.current = false
          if (!mounted.current || shown.current !== settledFor.current) return
          router.refresh()
          retry()
        })
    }

    // A value we settled for whose retries were cut short by a re-run of this effect picks them up.
    if (nextChangeAt !== settledFor.current) look()
    else if (!settling.current) retry()
    return () => {
      mounted.current = false
      if (timer.current) clearTimeout(timer.current)
      timer.current = undefined
    }
  }, [nextChangeAt, router])

  return null
}
