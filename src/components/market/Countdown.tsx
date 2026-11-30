'use client'

import { useEffect, useEffectEvent, useState } from 'react'
import { Clock } from 'lucide-react'
import { countdownView } from '@/lib/market/time'

// The sale timer. Pages that carry it are cached for 60 to 300 seconds, so the server's clock and
// the shopper's differ by minutes. So what the server renders, and what the browser renders
// first, are the same and hold no digits: the line at its final height, the clock, "Ends in" and
// an empty slot. Digits are written only after mount, by one ticker shared by every timer on the
// page; it is the only code here that reads the clock. At zero the slot reads "Sale ended", the
// line keeps its height and the parent is told (onEnd). Countdowns are not announced.

/** Given the time now, a timer updates itself and answers how long until it next changes (null: done). */
type Listener = (now: number) => number | null

const listeners = new Set<Listener>()
let timer: ReturnType<typeof setTimeout> | null = null
let watchingVisibility = false

function schedule(ms: number) {
  if (timer) clearTimeout(timer)
  timer = setTimeout(tick, ms)
}

/** The shared ticker: reads the clock once for every timer, then sleeps until the next change. */
function tick() {
  timer = null
  const now = Date.now()
  let next = Infinity
  for (const listener of listeners) {
    const wait = listener(now)
    if (wait === null) listeners.delete(listener)
    else next = Math.min(next, wait)
  }
  // A few milliseconds past the change, so the next reading is on the far side of it.
  if (listeners.size > 0 && Number.isFinite(next)) schedule(next + 15)
}

function listen(listener: Listener): () => void {
  listeners.add(listener)
  if (!watchingVisibility) {
    watchingVisibility = true
    // A hidden tab's timers are slowed down by the browser: catch up when it is shown again.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && listeners.size > 0) schedule(0)
    })
  }
  schedule(0)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && timer) {
      clearTimeout(timer)
      timer = null
    }
  }
}

type Shown = { text: string; words: string; days: boolean } | 'ended' | null

export default function Countdown({ endsAt, onEnd, className }: {
  /** The sale's end, as the server sent it (an ISO time). */
  endsAt: string
  /** Called once, from the ticker, when the sale ends while the page is open (or was already over). */
  onEnd?: () => void
  className?: string
}) {
  const [shown, setShown] = useState<Shown>(null)
  const ended = useEffectEvent(() => onEnd?.())

  useEffect(() => {
    const end = Date.parse(endsAt)
    if (!Number.isFinite(end)) return
    return listen(now => {
      const view = countdownView(end - now)
      if (!view) {
        setShown('ended')
        ended()
        return null
      }
      setShown(prev => (prev && prev !== 'ended' && prev.text === view.text
        ? prev
        : { text: view.text, words: view.words, days: view.form === 'days' }))
      return view.nextTickMs
    })
  }, [endsAt])

  const over = shown === 'ended'
  // "Ends in" goes before digits. Days are already words ("2 days 4 hours"), long enough to fill
  // a 150px card's line on their own, so the clock alone leads them; the line's height is the same.
  const lead = !over && !(shown && shown.days)
  return (
    <span className={className ? `mk-timer ${className}` : 'mk-timer'}>
      <Clock size={14} strokeWidth={2} aria-hidden="true" />
      {lead && <span className="mk-timer-lead" aria-hidden="true">Ends in</span>}
      <span data-mk-live="" className="mk-timer-slot" aria-hidden="true">
        {over ? 'Sale ended' : shown ? shown.text : ''}
      </span>
      <span className="mk-sr">{over ? 'Sale ended' : shown ? shown.words : 'Sale ends soon'}</span>
    </span>
  )
}
