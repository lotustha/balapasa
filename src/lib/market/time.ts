// Sale timers, as pure rules. Nothing here reads the clock: a cached page is built minutes before
// a shopper opens it, so whether a card has a timer line is decided from its end time alone
// (the server and the browser always agree), and the time left is passed in by the one ticker
// that runs in the browser after mount (src/components/market/Countdown.tsx).

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** True for any end time that can be read, past or future. It never compares with now. */
export function hasTimer(saleEndsAt: string | null | undefined): boolean {
  return typeof saleEndsAt === 'string' && saleEndsAt !== '' && Number.isFinite(Date.parse(saleEndsAt))
}

export interface CountdownView {
  /** What the slot shows: "2 days 4 hours", "05:14" (hours and minutes) or "14:07" (minutes and seconds). */
  text: string
  /** The same, in words for a screen reader: "Ends in 5 hours 14 minutes". */
  words: string
  /** How long until the text changes. */
  nextTickMs: number
  /** Which of the three forms the text is in: days are words, the other two are digits. */
  form: 'days' | 'hours' | 'minutes'
}

const pad = (n: number) => String(n).padStart(2, '0')
const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const both = (a: number, aw: string, b: number, bw: string) => (b > 0 ? `${unit(a, aw)} ${unit(b, bw)}` : unit(a, aw))

/** What a timer shows with `msLeft` to go; null when the sale is over. */
export function countdownView(msLeft: number): CountdownView | null {
  if (!Number.isFinite(msLeft) || msLeft <= 0) return null
  if (msLeft < HOUR) {
    const m = Math.floor(msLeft / MINUTE)
    const s = Math.floor((msLeft % MINUTE) / SECOND)
    const words = m > 0 ? both(m, 'minute', s, 'second') : unit(s, 'second')
    return { text: `${pad(m)}:${pad(s)}`, words: `Ends in ${words}`, nextTickMs: msLeft % SECOND || SECOND, form: 'minutes' }
  }
  const nextTickMs = msLeft % MINUTE || MINUTE
  if (msLeft < DAY) {
    const h = Math.floor(msLeft / HOUR)
    const m = Math.floor((msLeft % HOUR) / MINUTE)
    return { text: `${pad(h)}:${pad(m)}`, words: `Ends in ${both(h, 'hour', m, 'minute')}`, nextTickMs, form: 'hours' }
  }
  const d = Math.floor(msLeft / DAY)
  const h = Math.floor((msLeft % DAY) / HOUR)
  const text = both(d, 'day', h, 'hour')
  return { text, words: `Ends in ${text}`, nextTickMs, form: 'days' }
}
