// In-app chat between a signed-in customer and Bala Pasa. A thread is a Conversation with
// platform 'APP' and customerId = the user's id, so it shows in the admin inbox beside
// WhatsApp and Messenger. IN = from the customer, OUT = from the shop. Pure helpers.

export const CHAT_PLATFORM = 'APP'
export const CHAT_MAX_CHARS = 2000

export function chatText(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().slice(0, CHAT_MAX_CHARS) : ''
}

/**
 * Only a photo this site stored (/uploads/....webp|jpg|jpeg|png|gif), never an outside link, a
 * path that climbs out, or another file type: the upload route keeps what it is sent, and an SVG
 * opened from our own domain can run script in front of staff.
 */
export function chatMediaUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  return /^\/uploads\/[A-Za-z0-9._\/-]+\.(webp|jpe?g|png|gif)$/i.test(raw) && !raw.includes('..') && !raw.startsWith('//') ? raw : null
}

export function chatAfter(raw: string | null): Date | null {
  if (!raw) return null
  const d = new Date(raw)
  return Number.isNaN(d.getTime()) ? null : d
}

export interface ChatRow {
  id: string
  direction: string
  content: string
  mediaUrl: string | null
  mediaType: string | null
  createdAt: Date
  [other: string]: unknown
}

export interface ChatMessage {
  id: string
  fromMe: boolean
  text: string
  mediaUrl: string | null
  mediaType: string | null
  createdAt: string
}

export function chatMessageJson(m: ChatRow): ChatMessage {
  return {
    id: m.id,
    fromMe: m.direction === 'IN',
    text: m.content,
    mediaUrl: m.mediaUrl,
    mediaType: m.mediaType,
    createdAt: m.createdAt.toISOString(),
  }
}

/** The push a customer gets when the shop replies. */
export function replyPushBody(text: string): string {
  return text ? text.slice(0, 140) : 'Sent you a photo'
}
