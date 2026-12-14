// Pure: what to do once a bot run is over, given the conversation as re-read afterwards.
// Type-only imports, so it runs under node --test.
import type { MessageMeta } from '../app-chat.ts'
import type { LoopResult } from './loop.ts'

export type Ended = LoopResult | 'failed' | 'cap' | 'nokey' | 'asked'
export type Plan =
  | { do: 'send'; text: string; meta: MessageMeta | null }
  | { do: 'handover'; say: boolean }
  | { do: 'drop' }

export function planAfterRun(
  before: { botPendingAt: Date },
  after: { botState: string; botPendingAt: Date | null },
  ended: Ended,
): Plan {
  // Staff took the chat while we ran: they answer, and the bot says nothing.
  if (after.botState === 'HUMAN') return { do: 'drop' }
  // A newer customer message arrived during the run: the next run answers both.
  if (after.botPendingAt && after.botPendingAt.getTime() > before.botPendingAt.getTime()) return { do: 'drop' }
  if (typeof ended === 'string') return { do: 'handover', say: true }
  if (ended.handOver || !ended.text.trim()) return { do: 'handover', say: true }
  return { do: 'send', text: ended.text, meta: ended.meta }
}
