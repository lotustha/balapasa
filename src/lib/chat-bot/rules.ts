// Pure bot rules. Type-only import, so it runs under node --test.
import type { BotSettings } from './settings.ts'

export const HANDOVER_LINE = 'Thanks for your message. A person from Bala Pasa will reply here soon.'
export const RUN_STALE_MS = 90_000
export const CRON_PENDING_MS = 60_000

export type Skip = 'off' | 'human' | 'cap'

export function botMayAnswer(
  c: { platform: string; botState: string },
  s: BotSettings,
  spentMicros: number,
): { answer: true } | { answer: false; why: Skip } {
  const enabled = (c.platform === 'APP' && s.app) || (c.platform === 'WEB' && s.web)
  if (!enabled) return { answer: false, why: 'off' }
  if (c.botState === 'HUMAN') return { answer: false, why: 'human' }
  if (spentMicros >= s.dailyCapUsd * 1e6) return { answer: false, why: 'cap' }
  return { answer: true }
}

const PERSON_WORDS = ['agent', 'human', 'person', 'staff', 'operator']
const PERSON_WORDS_WITH_CONTEXT = [...PERSON_WORDS, 'manche', 'मान्छे']
const CONTEXT_WORDS = ['talk', 'speak', 'chat', 'call', 'connect', 'kura', 'कुरा', 'real', 'please']

export function wantsPerson(text: string): boolean {
  const words = text
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean)
  if (words.length === 0) return false
  if (words.length === 1 && PERSON_WORDS.includes(words[0])) return true
  return words.some((w) => PERSON_WORDS_WITH_CONTEXT.includes(w)) && words.some((w) => CONTEXT_WORDS.includes(w))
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
const PRICES: Record<string, { input: number; output: number }> = {
  'claude-opus-5-5': { input: 400, output: 2000 },
  'claude-sonnet-5-5': { input: 200, output: 1000 },
  'claude-haiku-5-5': { input: 10, output: 50 },
}

export function costMicros(
  model: string,
  u: { input: number; output: number; cacheRead: number; cacheWrite: number },
): number {
  const p = PRICES[model] ?? PRICES['claude-opus-5-5']
  // Integer maths: cacheRead = 0.1x input, cacheWrite = 1.25x input. Divisor 2000 undoes the scaling.
  const scaled = u.input * p.input * 20 + u.output * p.output * 20 + u.cacheRead * p.input * 2 + u.cacheWrite * p.input * 25
  return Math.ceil(scaled / 2000)
}
