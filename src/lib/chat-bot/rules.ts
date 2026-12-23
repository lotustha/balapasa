// Pure bot rules. Type-only import, so it runs under node --test.
import type { BotSettings } from './settings.ts'

export const HANDOVER_LINE = 'Thanks for your message. A person from Bala Pasa will reply here soon.'
/** One message: what the customer is told first (if anything), then the hand-over line. */
export function handoverText(first?: string): string {
  return first ? `${first}\n\n${HANDOVER_LINE}` : HANDOVER_LINE
}
export const RUN_STALE_MS = 90_000
// A run must finish inside its claim, or the cron would start a second, paying run beside it.
export const RUN_BUDGET_MS = 75_000
const REQUEST_MAX_MS = 45_000
const REQUEST_MIN_MS = 5_000

/** Timeout for the next model request, or null when too little of the run's budget is left. */
export function requestTimeout(deadline: number, now: number): number | null {
  const left = deadline - now
  if (left < REQUEST_MIN_MS) return null
  return Math.min(REQUEST_MAX_MS, left)
}
export const CRON_PENDING_MS = 60_000

// One retry for a model call that failed in passing (timeout, network, 429, 5xx), never more.
export const RETRY_WAIT_MS = 1_000
export type CallFailure =
  | { kind: 'timeout' | 'network' | 'deadline' | 'other' }
  | { kind: 'http'; status?: number }

/**
 * Whether a failed model call is tried again. `attempt` is the attempt that just failed (1 = first).
 * The retry waits `retry-after` when the server sent one, else RETRY_WAIT_MS, and must still have
 * REQUEST_MIN_MS of the run's budget left after that wait; otherwise the run hands over as before.
 */
export function shouldRetryCall(
  f: CallFailure & { attempt: number; msLeft: number; retryAfterMs?: number | null },
): { retry: false } | { retry: true; waitMs: number } {
  if (f.attempt !== 1) return { retry: false }
  const passing =
    f.kind === 'timeout' ||
    f.kind === 'network' ||
    (f.kind === 'http' && f.status !== undefined && (f.status === 429 || f.status >= 500))
  if (!passing) return { retry: false }
  const waitMs = typeof f.retryAfterMs === 'number' && Number.isFinite(f.retryAfterMs) && f.retryAfterMs >= 0
    ? f.retryAfterMs
    : RETRY_WAIT_MS
  if (f.msLeft - waitMs < REQUEST_MIN_MS) return { retry: false }
  return { retry: true, waitMs }
}

/** The wait a 429/5xx response asks for, from `retry-after-ms` or `retry-after` (seconds or a date). */
export function retryAfterMs(h: { ms: string | null; after: string | null }, now: number): number | null {
  if (h.ms !== null && h.ms.trim() !== '') {
    const ms = Number(h.ms)
    if (Number.isFinite(ms) && ms >= 0) return ms
  }
  if (h.after !== null && h.after.trim() !== '') {
    const secs = Number(h.after)
    if (Number.isFinite(secs)) return secs >= 0 ? Math.round(secs * 1000) : null
    const at = Date.parse(h.after)
    if (Number.isFinite(at)) return Math.max(0, at - now)
  }
  return null
}

export type Skip = 'off' | 'human' | 'cap'

export function botMayAnswer(
  c: { platform: string; botState: string; waJid?: string | null; optedOut?: boolean },
  s: BotSettings,
  spentMicros: number,
): { answer: true } | { answer: false; why: Skip } {
  const enabled = (c.platform === 'APP' && s.app) || (c.platform === 'WEB' && s.web) ||
    (c.platform === 'WHATSAPP' && s.wa && !!c.waJid)
  // A customer who sent STOP gets nothing automatic, not even the hand-over line a cap would send.
  if (!enabled || c.optedOut) return { answer: false, why: 'off' }
  if (c.botState === 'HUMAN') return { answer: false, why: 'human' }
  if (spentMicros >= s.dailyCapUsd * 1e6) return { answer: false, why: 'cap' }
  return { answer: true }
}

/**
 * Whether the bot can answer a chat on this platform right now, whoever holds it: the platform's
 * switch, today's spending under the limit (the rule above) and a saved key. Shown in the inbox.
 */
export function botOn(platform: string, s: BotSettings, keySet: boolean, spentMicros: number): boolean {
  return keySet && botMayAnswer({ platform, botState: 'BOT' }, s, spentMicros).answer
}

const PERSON_WORDS = ['agent', 'human', 'person', 'staff', 'operator']
const PERSON_WORDS_WITH_CONTEXT = [...PERSON_WORDS, 'manche', 'मान्छे']
const CONTEXT_WORDS = ['talk', 'speak', 'chat', 'call', 'connect', 'kura', 'कुरा']
const FILLER_WORDS = ['please', 'a', 'an', 'the', 'real', 'to']

export function wantsPerson(text: string): boolean {
  const words = text
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean)
  if (words.length === 0) return false
  if (words.length === 1 && PERSON_WORDS.includes(words[0])) return true
  const hasPerson = words.some((w) => PERSON_WORDS_WITH_CONTEXT.includes(w))
  if (hasPerson && words.some((w) => CONTEXT_WORDS.includes(w))) return true
  if (words.length <= 3 && words.some((w) => PERSON_WORDS_WITH_CONTEXT.includes(w))) {
    return words.every((w) => PERSON_WORDS_WITH_CONTEXT.includes(w) || FILLER_WORDS.includes(w))
  }
  return false
}

export function handBackDue(
  c: { botState: string; humanSince: Date | null; lastMessageAt: Date | null },
  idleHours: number,
  now: Date,
): boolean {
  if (c.botState !== 'HUMAN' || !c.humanSince) return false
  const cutoff = now.getTime() - idleHours * 3600_000
  const last = c.lastMessageAt ? c.lastMessageAt.getTime() : 0
  return c.humanSince.getTime() <= cutoff && last <= cutoff
}

export function claimable(c: { botPendingAt: Date | null; botRunAt: Date | null }, now: Date): boolean {
  if (!c.botPendingAt) return false
  if (!c.botRunAt) return true
  return now.getTime() - c.botRunAt.getTime() > RUN_STALE_MS
}

// Nepal time is UTC+5:45.
export function nepalDay(now: Date): string {
  return new Date(now.getTime() + (5 * 60 + 45) * 60_000).toISOString().slice(0, 10)
}

// Prices in hundredths of a micro-dollar per token (= USD per million tokens x 100).
// cacheRead is the cache-read rate in twentieths of input: 1 = 0.05x (Opus 5.5, Sonnet 5.5), 2 = 0.1x.
const PRICES: Record<string, { input: number; output: number; cacheRead: number }> = {
  'claude-opus-5-5': { input: 400, output: 2000, cacheRead: 1 },
  'claude-sonnet-5-5': { input: 200, output: 1000, cacheRead: 1 },
  'claude-haiku-5-5': { input: 10, output: 50, cacheRead: 2 },
}

/** A model's price per million tokens in US$ (in and out), from the table above; null for an unknown model. */
export function pricePerMillion(model: string): { input: number; output: number } | null {
  if (!Object.hasOwn(PRICES, model)) return null
  return { input: PRICES[model].input / 100, output: PRICES[model].output / 100 }
}

export function costMicros(
  model: string,
  u: { input: number; output: number; cacheRead: number; cacheWrite: number },
): number {
  const p = Object.hasOwn(PRICES, model) ? PRICES[model] : PRICES['claude-opus-5-5']
  const n = (v: number) => (Number.isFinite(v) ? v : 0)
  const input = n(u.input), output = n(u.output), cacheRead = n(u.cacheRead), cacheWrite = n(u.cacheWrite)
  // Integer maths: cacheRead = 0.05x or 0.1x input, cacheWrite = 1.25x input. Divisor 2000 undoes the scaling.
  const scaled = input * p.input * 20 + output * p.output * 20 + cacheRead * p.input * p.cacheRead + cacheWrite * p.input * 25
  return Math.ceil(scaled / 2000)
}
