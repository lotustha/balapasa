// Pure rules for linking a website or app chat to the customer's WhatsApp thread.
// No runtime imports: database work lives in chat-link-server.ts.

export const LINK_CODE_TTL_MS = 15 * 60_000
export const LINK_TTL_MS = 30 * 24 * 60 * 60_000
export const NAME_MAX = 60
export const ADDRESS_MAX = 200

// 32 characters with no 0/O or 1/I look-alikes, so b % 32 picks one evenly.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const CODE_LENGTH = 6

/** `BP-` plus 6 alphabet characters, one per byte. Pass 6 random bytes. */
export function newLinkCode(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < CODE_LENGTH; i++) out += CODE_ALPHABET[(bytes[i] ?? 0) % CODE_ALPHABET.length]
  return `BP-${out}`
}

const VERIFY_RE = /^verify\s+(bp-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6})$/i

/** The upper-cased code from a whole `Verify BP-XXXXXX` message, or null. */
export function parseVerify(text: string): string | null {
  if (typeof text !== 'string') return null
  const m = VERIFY_RE.exec(text.trim())
  return m ? m[1].toUpperCase() : null
}

export function verifyText(code: string): string {
  return `Verify ${code}`
}

/** wa.me link to the bot account's own number, with the Verify message filled in. */
export function waMeUrl(botDigits: string, code: string): string {
  return `https://wa.me/${botDigits}?text=${encodeURIComponent(verifyText(code))}`
}

/** A code is usable strictly before its expiry. */
export function codeUsable(expiresAt: Date | null, now: Date): boolean {
  if (!expiresAt) return false
  return expiresAt.getTime() > now.getTime()
}

/** A link lasts 30 days after the shared thread's last message. */
export function linkFresh(sharedLastMessageAt: Date | null, now: Date): boolean {
  if (!sharedLastMessageAt) return false
  return now.getTime() - sharedLastMessageAt.getTime() < LINK_TTL_MS
}

/**
 * What a link to a WhatsApp thread gives the website or app now:
 * - `use`: the shared thread is shown and written;
 * - `stale`: 30 days without a message, or the row is gone or not a WhatsApp thread, so the link ends;
 * - `paused`: the customer sent STOP on WhatsApp, or the bot does not answer WhatsApp chats now
 *   (`mode` is not `'bot'`), so the customer's own thread is used and the link is kept for later.
 */
export function linkState(
  shared: { platform: string; lastMessageAt: Date | null; waOptOutAt: Date | null } | null,
  mode: string,
  now: Date,
): 'use' | 'stale' | 'paused' {
  if (!shared || shared.platform !== 'WHATSAPP' || !linkFresh(shared.lastMessageAt, now)) return 'stale'
  if (shared.waOptOutAt !== null || mode !== 'bot') return 'paused'
  return 'use'
}

/**
 * Stored rows without the customer's `Verify BP-XXXXXX` messages, which are never a question for the
 * bot (a linked website question moved in after one is the one to answer).
 */
export function withoutVerify<T extends { direction: string; content: string }>(rows: T[]): T[] {
  return rows.filter((r) => !(r.direction === 'IN' && parseVerify(r.content)))
}

/**
 * Whether the bot may send the automatic line after a Verify message: only while the bot answers
 * WhatsApp chats and holds this thread, and, for a refused code, only to a chat that has not sent
 * STOP (a link clears the opt-out, as START does).
 */
export function linkReplyAllowed(input: { mode: string; botState: string; optedOut: boolean; linked: boolean }): boolean {
  return input.mode === 'bot' && input.botState === 'BOT' && (input.linked || !input.optedOut)
}

export type ChatDetails =
  | { ok: true; name: string; phone: string; address: string }
  | { ok: false; error: string }

function field(raw: Record<string, unknown>, key: string): string {
  const v = raw[key]
  return typeof v === 'string' ? v.trim() : ''
}

/** Checks the details step: name, mobile and address, trimmed and capped. */
export function chatDetails(raw: unknown, normalise: (s: string) => string | null): ChatDetails {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const name = field(obj, 'name').slice(0, NAME_MAX).trim()
  if (!name) return { ok: false, error: 'Enter your name' }
  const phoneRaw = field(obj, 'phone')
  const phone = phoneRaw ? normalise(phoneRaw) : null
  if (!phone) return { ok: false, error: 'Enter your mobile number (98XXXXXXXX)' }
  const address = field(obj, 'address')
  if (address.length < 3) return { ok: false, error: 'Enter your address (area, city)' }
  return { ok: true, name, phone, address: address.slice(0, ADDRESS_MAX).trim() }
}

/** True when the WhatsApp digits are exactly `977` plus the form's 10-digit mobile. */
export function sameMobile(formPhone10: string | null, waDigits: string | null): boolean {
  if (!formPhone10 || !waDigits) return false
  return `977${formPhone10}` === waDigits
}

/**
 * What the bubble shows: the details form while there is no thread with details, and the WhatsApp
 * offer only on such a thread that is not linked yet and still has a usable code.
 */
export function bubbleState(input: { hasThread: boolean; linkedFresh: boolean; codeValid: boolean }): { needsDetails: boolean; offer: boolean } {
  const needsDetails = !input.hasThread
  return { needsDetails, offer: !needsDetails && !input.linkedFresh && input.codeValid }
}

/**
 * The WhatsApp offer shows only when the bot answers WhatsApp chats, the helper says it is
 * connected and WhatsApp says the number has an account. Anything else, failures included, is no.
 */
export function offerAllowed(
  mode: string,
  status: { ok: boolean; connected?: boolean },
  lookup: { ok: boolean; onWhatsApp?: boolean },
): boolean {
  return mode === 'bot' && status.ok && status.connected === true && lookup.ok && lookup.onWhatsApp === true
}

/**
 * The one mobile a signed-in customer's offer is made for and later checked against: the profile's
 * phone when it is a Nepal mobile (in any spelling), or else the mobile from the form.
 */
export function offerPhone(profilePhone: string | null, formPhone: string, normalise: (s: string) => string | null): string {
  return (profilePhone ? normalise(profilePhone) : null) ?? formPhone
}

/**
 * Recent "is this number on WhatsApp" answers, kept for `ttlMs` per key (thread and number), so
 * re-sending the details form does not ask WhatsApp again. At most `max` entries; the oldest go first.
 */
export class LookupMemo {
  private entries = new Map<string, { onWhatsApp: boolean; until: number }>()
  readonly ttlMs: number
  readonly max: number

  constructor(ttlMs: number, max = 5000) {
    this.ttlMs = ttlMs
    this.max = max
  }

  /** The remembered answer for `key`, or null when there is none or it is too old. */
  get(key: string, now = Date.now()): boolean | null {
    const e = this.entries.get(key)
    if (!e) return null
    if (e.until <= now) { this.entries.delete(key); return null }
    return e.onWhatsApp
  }

  set(key: string, onWhatsApp: boolean, now = Date.now()): void {
    this.entries.delete(key)
    if (this.entries.size >= this.max) {
      for (const [k, v] of this.entries) if (v.until <= now) this.entries.delete(k)
      while (this.entries.size >= this.max) this.entries.delete(this.entries.keys().next().value as string)
    }
    this.entries.set(key, { onWhatsApp, until: now + this.ttlMs })
  }
}

export const LINKED_REPLY = 'Linked. Your website chat now continues here. How can we help?'
export const NO_MATCH_REPLY = "That code didn't work. Please carry on chatting on the website."

/**
 * What a WhatsApp message does to a link code. `'none'` when it is not a Verify message; `'link'`
 * only for a known, unexpired code sent from the same mobile the website form gave; anything else
 * (unknown, used or expired code, another number, no sender phone) is `'refuse'`, which says
 * nothing about whose chat the code belonged to.
 */
export function linkDecision(input: {
  code: string | null
  row: { customerPhone: string | null; linkCodeExpiresAt: Date | null } | null
  senderPhone: string | null
  now: Date
}): 'link' | 'refuse' | 'none' {
  if (!input.code) return 'none'
  if (!input.row) return 'refuse'
  if (!codeUsable(input.row.linkCodeExpiresAt, input.now)) return 'refuse'
  return sameMobile(input.row.customerPhone, input.senderPhone) ? 'link' : 'refuse'
}
