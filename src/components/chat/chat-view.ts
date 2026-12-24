// The website chat bubble's pure pieces: when it shows, where the floating buttons sit, which
// links and pictures a card may carry, Nepal-time days and times, the polling rhythm and the
// merging of polled messages. Type-only imports, so it runs under node --test.
import type { ChatMessage } from '../../lib/app-chat.ts'

/** Whether the bubble is drawn: the switch is on, the page is not checkout or admin, the store is not closed. */
export function showChat(config: { CHATBOT_WEB?: unknown; mode?: { kind?: unknown } | null } | null | undefined, pathname: string | null): boolean {
  if (!config || config.CHATBOT_WEB !== true) return false
  if (config.mode?.kind === 'closed') return false
  const path = pathname ?? ''
  return !path.startsWith('/checkout') && !path.startsWith('/admin')
}

/** Whether the floating WhatsApp button is drawn: exactly when the chat bubble is not. */
export function whatsAppButtonShown(config: Parameters<typeof showChat>[0], pathname: string | null): boolean {
  return !showChat(config, pathname)
}

/** The bubble (56px) and a 12px gap: how far the WhatsApp button rises when both show. */
const ABOVE_BUBBLE = '4.25rem'

/**
 * The bottom offset of a floating button (the WhatsApp button's, and the bubble's under it).
 * mobile clears the 64px bottom navigation; desktop sits 1.5rem from the edge; the product page's
 * sticky add-to-cart bar lifts it; in the Marketplace layout --mk-bottom is whichever bar is fixed
 * to the bottom. `aboveBubble` stacks the WhatsApp button over the chat bubble.
 */
export function floatBottom(market: boolean, isMd: boolean, stickyBar: boolean, aboveBubble: boolean): string {
  const base = market
    ? `max(1.5rem, calc(var(--mk-bottom) + env(safe-area-inset-bottom) + ${stickyBar ? '5.5rem' : '0.75rem'}))`
    : isMd
    ? (stickyBar ? '6rem' : '1.5rem')
    : `calc(env(safe-area-inset-bottom) + ${stickyBar ? '9rem' : '4.5rem'})`
  return aboveBubble ? `calc(${base} + ${ABOVE_BUBBLE})` : base
}

/** A card's link as a same-site path, or null: only paths and URLs on the shop's own origin. */
export function allowedHref(raw: unknown, origin: string): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null
  let u: URL
  try {
    u = new URL(raw, origin)
  } catch {
    return null
  }
  if (u.origin !== origin || (u.protocol !== 'https:' && u.protocol !== 'http:')) return null
  // "/.//evil.com" or "https://<origin>//evil.com" normalise to a path the browser reads as another host.
  if (u.pathname.startsWith('//') || u.pathname.startsWith('/\\')) return null
  return `${u.pathname}${u.search}${u.hash}`
}

/** A card's picture: a site path or an http(s) URL; anything else draws the placeholder. */
export function cardImage(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw) return null
  if (raw.startsWith('/') && !raw.startsWith('//') && !raw.startsWith('/\\')) return raw
  return /^https?:\/\/[^/\\]/i.test(raw) ? raw : null
}

const NEPAL = 'Asia/Kathmandu'
const timeFmt = new Intl.DateTimeFormat('en-GB', { timeZone: NEPAL, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: NEPAL, year: 'numeric', month: '2-digit', day: '2-digit' })
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** HH:mm in Nepal time. */
export function nepalTime(iso: string | Date): string {
  return timeFmt.format(new Date(iso))
}

/** YYYY-MM-DD in Nepal time. */
export function nepalDay(iso: string | Date): string {
  return dayFmt.format(new Date(iso))
}

/** "Today", "Yesterday" or "10 Dec 2026" for a Nepal day key. */
export function dayLabel(day: string, now: Date): string {
  const today = nepalDay(now)
  if (day === today) return 'Today'
  const [y, m, d] = today.split('-').map(Number)
  if (day === new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10)) return 'Yesterday'
  const [dy, dm, dd] = day.split('-').map(Number)
  return `${dd} ${MONTHS[dm - 1]} ${dy}`
}

export type ListItem = { kind: 'day'; key: string; label: string } | { kind: 'message'; message: ChatMessage }

/** The thread with a day chip before the first message of each Nepal day. */
export function withDayChips(messages: ChatMessage[], now: Date): ListItem[] {
  const out: ListItem[] = []
  let last = ''
  for (const m of messages) {
    const day = nepalDay(m.createdAt)
    if (day !== last) {
      out.push({ kind: 'day', key: day, label: dayLabel(day, now) })
      last = day
    }
    out.push({ kind: 'message', message: m })
  }
  return out
}

/**
 * How long until the next poll, or null for none. Open: every 5s, sooner (at 1.5s and 3s) just after
 * a send, when the reply usually lands. Closed: every 30s, only when this browser has a thread.
 * Never while the tab is hidden.
 */
export function nextPollDelay(s: { open: boolean; hasThread: boolean; hidden: boolean; msSinceSend: number; botTyping?: boolean; offerWaiting?: boolean }): number | null {
  if (s.hidden) return null
  // A WhatsApp code is waiting: look every 5 seconds, closed too, so the link shows soon after the Verify message.
  if (!s.open) return s.offerWaiting ? 5000 : s.hasThread ? 30_000 : null
  if (s.msSinceSend < 1500) return 1500 - s.msSinceSend
  if (s.msSinceSend < 3000) return 3000 - s.msSinceSend
  // While the bot writes, look every 2 seconds so its reply shows soon after it is sent.
  return s.botTyping ? 2000 : 5000
}

/** Server messages merged by id (a later copy wins), oldest first. */
export function mergeMessages(current: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const byId = new Map<string, ChatMessage>()
  for (const m of current) byId.set(m.id, m)
  for (const m of incoming) byId.set(m.id, m)
  return [...byId.values()].sort((a, b) => a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0)
}

/**
 * A message on its way. `cursorAtSend`: the newest server message's time when it was sent.
 * `clientId`: the bubble's own id for it, sent with every try, so the server stores it once and
 * a saved message is known to be this one by the id it carries back (optional: an item without
 * one is matched by its words, as before).
 */
export interface Pending { localId: string; text: string; status: 'sending' | 'failed'; cursorAtSend: string | null; clientId?: string }

/** A message's client id: 16 random bytes as 22 url-safe base64 characters (what /api/chat accepts). */
export function newClientId(bytes: Uint8Array): string {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** A send that went through: its pending copy leaves and the server's message joins (once). */
export function settleSent(
  state: { messages: ChatMessage[]; pending: Pending[] },
  localId: string,
  message: ChatMessage,
): { messages: ChatMessage[]; pending: Pending[] } {
  return {
    messages: mergeMessages(state.messages, [message]),
    pending: state.pending.filter((p) => p.localId !== localId),
  }
}

/** The `after` for the next poll: the newest server message's time. */
export function pollCursor(messages: ChatMessage[]): string | null {
  let max: string | null = null
  for (const m of messages) if (max === null || m.createdAt > max) max = m.createdAt
  return max
}

/** The quick replies under the newest message, when that is a shop message with some and nothing is waiting to send. */
export function newestQuickReplies(messages: ChatMessage[], pendingCount = 0): { id: string; replies: string[] } | null {
  if (pendingCount > 0) return null
  const last = messages[messages.length - 1]
  if (!last || last.sender === 'me' || !last.meta?.quickReplies?.length) return null
  return { id: last.id, replies: last.meta.quickReplies }
}

/** What the "Change" button under an order summary sends. */
export const CHANGE_ORDER_TEXT = 'Change my order'
/** What "Confirm order" sends: a plain yes, which the server reads as the answer to the summary (plainYes). */
export const CONFIRM_ORDER_TEXT = 'Yes, confirm my order'

/**
 * The confirm code of the order summary in the newest message, when that is a shop message and
 * nothing is waiting to send: the bubble then shows "Confirm order" (sends CONFIRM_ORDER_TEXT) and "Change".
 */
export function newestOrderSummary(messages: ChatMessage[], pendingCount = 0): { id: string; code: string } | null {
  if (pendingCount > 0) return null
  const last = messages[messages.length - 1]
  if (!last || last.sender === 'me' || !last.meta?.orderSummary) return null
  return { id: last.id, code: last.meta.orderSummary.code }
}

/** Whether a shop message (bot or staff) arrived after the last one this browser showed. */
export function hasUnreadReply(messages: ChatMessage[], lastSeen: string | null): boolean {
  return messages.some((m) => m.sender !== 'me' && (lastSeen === null || m.createdAt > lastSeen))
}

/**
 * Which pending messages reached the server after all, each with the saved message that is its.
 * An item with a client id is the saved message carrying that id, and nothing else. An item
 * without one (the old way) is matched by its words: in send order it takes the oldest unclaimed
 * message of mine with its words that is newer than its cursor and carries no client id, so two
 * identical sends never share one saved message. Only the items `settleable` picks (failed ones,
 * by default) are settled; the rest just hold their match, since their own POST will answer. An
 * item with neither an id nor a cursor (sent before the history loaded) cannot be told from an
 * older identical message: it is never settled, and it holds the oldest identical one.
 * `claimed`: ids already settled (returned by a successful POST, or used for another item).
 */
export function settleArrived(
  pending: Pending[],
  messages: ChatMessage[],
  claimed: readonly string[],
  settleable: (p: Pending) => boolean = (p) => p.status === 'failed',
): { localId: string; messageId: string }[] {
  const taken = new Set(claimed)
  const mine = messages.filter((m) => m.sender === 'me').sort((a, b) => a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0)
  const out: { localId: string; messageId: string }[] = []
  for (const p of pending) {
    if (p.clientId) {
      const own = mine.find((m) => !taken.has(m.id) && m.clientId === p.clientId)
      if (!own) continue
      taken.add(own.id)
      if (settleable(p)) out.push({ localId: p.localId, messageId: own.id })
      continue
    }
    const match = mine.find((m) => !taken.has(m.id) && !m.clientId && m.text === p.text && (p.cursorAtSend === null || m.createdAt > p.cursorAtSend))
    if (!match) continue
    taken.add(match.id)
    if (p.cursorAtSend !== null && settleable(p)) out.push({ localId: p.localId, messageId: match.id })
  }
  return out
}

/** Whether this one failed message reached the server after all (settleArrived for it alone). */
export function arrivedAlready(p: Pending, messages: ChatMessage[], claimed: readonly string[] = []): boolean {
  return settleArrived([p], messages, claimed, () => true).length > 0
}

/** Failed messages that arrived after all leave (their "Not sent. Retry" goes); the rest stay. */
export function dropArrived(pending: Pending[], messages: ChatMessage[], claimed: readonly string[] = []): Pending[] {
  const settled = new Set(settleArrived(pending, messages, claimed).map((x) => x.localId))
  return settled.size ? pending.filter((p) => !settled.has(p.localId)) : pending
}

/** An abort signal that fires after `ms`, and the way to cancel it (AbortSignal.timeout is missing in older browsers). */
export function timeoutSignal(ms: number): { signal: AbortSignal; clear: () => void } {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  return { signal: controller.signal, clear: () => clearTimeout(timer) }
}

export type ThreadItem = ListItem | { kind: 'pending'; pending: Pending }

/**
 * The thread with day chips and the messages on their way, each before the server messages that
 * came after it was sent, so a reply never shows above the question still "Sending…".
 */
export function withPending(messages: ChatMessage[], pending: Pending[], now: Date): ThreadItem[] {
  const out: ThreadItem[] = []
  const waiting = [...pending]
  for (const item of withDayChips(messages, now)) {
    if (item.kind === 'message') {
      while (waiting.length && (waiting[0].cursorAtSend === null || item.message.createdAt > waiting[0].cursorAtSend)) {
        out.push({ kind: 'pending', pending: waiting.shift()! })
      }
    }
    out.push(item)
  }
  for (const p of waiting) out.push({ kind: 'pending', pending: p })
  return out
}
