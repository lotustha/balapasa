// Pure: what a new customer message does to its conversation. Type-only imports, so it runs
// under node --test; the rule itself (botMayAnswer from rules.ts) is passed in.
import type { BotSettings } from './settings.ts'
import type { botMayAnswer } from './rules.ts'

export type IncomingPlan = {
  /** New botPendingAt, or null to leave it as it is. */
  pendingAt: Date | null
  /** Start a bot run once the message is stored. */
  trigger: boolean
  /** Tell staff devices, as before the bot. */
  pushStaff: boolean
}

/**
 * `fresh` is the conversation as read under its row lock, not as the caller saw it earlier
 * (staff may have taken over a moment ago). When the bot answers, the new botPendingAt is
 * strictly later than the old one: a run that claimed the old value then sees a newer message
 * and sends nothing, and the next run answers both.
 */
export function planIncoming(
  fresh: { platform: string; botState: string; botPendingAt: Date | null },
  s: BotSettings,
  spentMicros: number,
  now: Date,
  mayAnswer: typeof botMayAnswer,
): IncomingPlan {
  if (!mayAnswer(fresh, s, spentMicros).answer) return { pendingAt: null, trigger: false, pushStaff: true }
  const after = (fresh.botPendingAt?.getTime() ?? 0) + 1
  return { pendingAt: new Date(Math.max(now.getTime(), after)), trigger: true, pushStaff: false }
}
