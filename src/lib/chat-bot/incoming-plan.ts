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
  /**
   * The bot is on for this platform but cannot answer (today's limit reached, or no key saved):
   * say the handover line now and give the chat to a person, instead of starting a run.
   */
  handover: 'cap' | 'nokey' | null
}

/**
 * `fresh` is the conversation as read under its row lock, not as the caller saw it earlier
 * (staff may have taken over a moment ago). When the bot answers, the new botPendingAt is
 * strictly later than the old one: a run that claimed the old value then sees a newer message
 * and sends nothing, and the next run answers both.
 *
 * With the platform's switch off, or the chat already a person's, nothing changes from before the
 * bot: staff are pushed. Once a handover has made the chat HUMAN, later messages land there, so the
 * line is said at most once.
 */
export function planIncoming(
  fresh: { platform: string; botState: string; botPendingAt: Date | null },
  s: BotSettings,
  spentMicros: number,
  now: Date,
  mayAnswer: typeof botMayAnswer,
  keySet: boolean,
): IncomingPlan {
  const may = mayAnswer(fresh, s, spentMicros)
  if (!may.answer) {
    if (may.why === 'cap') return { pendingAt: null, trigger: false, pushStaff: false, handover: 'cap' }
    return { pendingAt: null, trigger: false, pushStaff: true, handover: null }
  }
  if (!keySet) return { pendingAt: null, trigger: false, pushStaff: false, handover: 'nokey' }
  const after = (fresh.botPendingAt?.getTime() ?? 0) + 1
  return { pendingAt: new Date(Math.max(now.getTime(), after)), trigger: true, pushStaff: false, handover: null }
}
