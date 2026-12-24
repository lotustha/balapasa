// Pure pieces of the bot, kept apart from the WhatsApp socket so they can be tested.

/** "Order  DZ-12-0001 " → { command: 'order', arg: 'DZ-12-0001' } */
export function parseMessage(text) {
  const [first = '', ...rest] = String(text ?? '').trim().split(/\s+/)
  return { command: first.toLowerCase(), arg: rest.join(' ') }
}

/** Actions waiting for a "yes", one per chat, each valid for `ttlMs`. */
export function createPending(ttlMs = 2 * 60 * 1000) {
  const waiting = new Map()
  return {
    set(chat, action, now = Date.now()) { waiting.set(chat, { ...action, expires: now + ttlMs }) },
    /** Returns and removes the action for this chat, or null if there is none or it is too old. */
    take(chat, now = Date.now()) {
      const action = waiting.get(chat)
      waiting.delete(chat)
      return action && action.expires >= now ? { command: action.command, arg: action.arg } : null
    },
    clear(chat) { waiting.delete(chat) },
  }
}

const NPT_OFFSET_MS = (5 * 60 + 45) * 60_000

/** The Nepal date (YYYY-MM-DD) to send the daily summary for, or null if it is not due.
 *  Due from `hour`:00 until midnight Nepal time, once per date, so a restart at 20:30 still sends it. */
export function summaryDue(now, lastSentDate, hour = 20) {
  const npt = new Date(now.getTime() + NPT_OFFSET_MS)
  const date = npt.toISOString().slice(0, 10)
  return npt.getUTCHours() >= hour && lastSentDate !== date ? date : null
}

/**
 * Remembers the last `limit` messages the bot sent, by message id. WhatsApp asks for a message
 * again when the receiving phone could not decrypt it; the bot can only answer from here.
 */
export function createSentStore(limit = 500, { initial = [], onChange = () => {} } = {}) {
  // `initial` is what entries() returned before a restart; `onChange` is told after each addition.
  const byId = new Map(Array.isArray(initial) ? initial.slice(-limit) : [])
  return {
    remember(msg) {
      if (!msg?.key?.id || !msg.message) return msg
      byId.set(msg.key.id, msg.message)
      if (byId.size > limit) byId.delete(byId.keys().next().value)
      onChange()
      return msg
    },
    get: id => byId.get(id),
    entries: () => [...byId],
  }
}

const digitsOf = j => String(j ?? '').split('@')[0].split(':')[0].replace(/\D/g, '')

const PLACEHOLDER = { image: '[photo]', video: '[video]', audio: '[voice message]', document: '[file]', sticker: '[sticker]', other: '[message]' }

/**
 * The same unwrapping as Baileys' normalizeMessageContent (6.7.x): disappearing, view-once and
 * captioned-document wrappers, and edits, at most 5 levels. The server passes Baileys' own; this
 * copy keeps the module free of the Baileys import so the tests run without it.
 */
export function unwrapMessage(content) {
  if (!content) return undefined
  for (let i = 0; i < 5; i++) {
    const inner = content?.ephemeralMessage || content?.viewOnceMessage || content?.documentWithCaptionMessage ||
      content?.viewOnceMessageV2 || content?.viewOnceMessageV2Extension || content?.editedMessage
    if (!inner) break
    content = inner.message
  }
  return content
}

// Parts of a message that carry nothing the customer wrote: delivery and encryption bookkeeping.
const BOOKKEEPING = new Set(['messageContextInfo', 'senderKeyDistributionMessage'])
// Messages that are not something to answer: reactions, edits and deletes, poll votes.
const NOT_A_MESSAGE = ['reactionMessage', 'encReactionMessage', 'protocolMessage', 'pollUpdateMessage']

/**
 * A WhatsApp message from a customer, reduced to what the store needs, or null when it is not a
 * one-to-one chat message from someone else, or carries nothing the customer wrote. `phone` is null
 * when WhatsApp gave only a privacy id.
 *
 * A message that could not be decrypted arrives as a stub (messageStubType CIPHERTEXT) with the
 * real message's id; Baileys asks the phone again and the real message comes later with the same
 * id. The stub is dropped here, so the store's duplicate check (by id) does not swallow the real one.
 * `normalize` unwraps the content (Baileys' normalizeMessageContent in the server).
 */
export function customerMessage(m, normalize = unwrapMessage) {
  if (!m?.key || m.key.fromMe) return null
  if (m.messageStubType) return null
  const jid = m.key.remoteJid ?? ''
  if (!jid || jid.endsWith('@g.us') || jid.endsWith('@broadcast') || jid.endsWith('@newsletter') || jid.startsWith('status@')) return null
  const body = normalize(m.message)
  if (!body || typeof body !== 'object') return null
  const parts = Object.keys(body).filter(k => body[k] != null && !BOOKKEEPING.has(k))
  if (parts.length === 0) return null
  if (NOT_A_MESSAGE.some(k => body[k] != null)) return null
  let kind = 'other'
  let caption = ''
  if (typeof body.conversation === 'string' || body.extendedTextMessage) { kind = 'text'; caption = body.conversation ?? body.extendedTextMessage?.text ?? '' }
  else if (body.imageMessage) { kind = 'image'; caption = body.imageMessage.caption ?? '' }
  else if (body.videoMessage) { kind = 'video'; caption = body.videoMessage.caption ?? '' }
  else if (body.audioMessage) kind = 'audio'
  else if (body.documentMessage) { kind = 'document'; caption = body.documentMessage.caption ?? '' }
  else if (body.stickerMessage) kind = 'sticker'
  const text = String(caption).trim() || PLACEHOLDER[kind === 'text' ? 'other' : kind]
  const numberJid = [m.key.senderPn, m.key.participantPn, m.key.remoteJidAlt, jid].find(j => typeof j === 'string' && j.endsWith('@s.whatsapp.net'))
  const phone = numberJid ? digitsOf(numberJid) || null : null
  return { id: m.key.id ?? null, jid, phone, name: m.pushName || null, text, kind }
}

/** The last 3 digits of a customer number or chat id, for logs: never the whole number. */
export const lastDigits = v => { const d = String(v ?? '').split('@')[0].split(':')[0].replace(/\D/g, ''); return d ? `...${d.slice(-3)}` : '?' }

/** How long to show "typing" before a reply of this text goes out. */
export const typingDelayMs = text => Math.min(8000, 1200 + 25 * String(text ?? '').length)

/** Sliding one-hour caps on customer sends, per number and in total. `take` records only an allowed send. */
export function createSendLimits({ perNumberHour = 30, totalHour = 120 } = {}) {
  const HOUR = 3_600_000
  const byNumber = new Map()
  let all = []
  const fresh = (list, now) => list.filter(t => now - t <= HOUR)
  return {
    take(number, now = Date.now()) {
      all = fresh(all, now)
      const mine = fresh(byNumber.get(number) ?? [], now)
      if (mine.length >= perNumberHour || all.length >= totalHour) { byNumber.set(number, mine); return false }
      mine.push(now); all.push(now)
      byNumber.set(number, mine)
      return true
    },
    /** Seconds until a send for this number could be allowed again. */
    retryAfterSec(number, now = Date.now()) {
      const mine = fresh(byNumber.get(number) ?? [], now)
      const all2 = fresh(all, now)
      const waits = []
      if (mine.length >= perNumberHour) waits.push(mine[0] + HOUR - now)
      if (all2.length >= totalHour) waits.push(all2[0] + HOUR - now)
      return Math.max(1, Math.ceil(Math.max(...waits, 0) / 1000))
    },
  }
}

/** A sliding one-hour cap on one kind of request in total (e.g. number checks). `take` records only an allowed use. */
export function createHourCap(limit = 60) {
  const HOUR = 3_600_000
  let uses = []
  return {
    take(now = Date.now()) {
      uses = uses.filter(t => now - t <= HOUR)
      if (uses.length >= limit) return false
      uses.push(now)
      return true
    },
  }
}

/**
 * Where to send to a staff (commanding) number. WhatsApp now refuses some sends addressed by phone
 * number ("bad-request") once an account has moved to privacy ids, so the privacy id is used when
 * it is known, and the phone-number address only when it is not.
 */
export function staffJid(number, lids = {}) {
  const lid = String(lids[number] ?? '').replace(/\D/g, '')
  return lid ? `${lid}@lid` : `${number}@s.whatsapp.net`
}

/**
 * A "Verify BP-XXXXXX" message: the customer side of linking a website chat to WhatsApp.
 * Staff numbers send it too (when they test the website chat), so it goes to the site, never to commands.
 * Same shape the site checks (src/lib/chat-link.ts parseVerify).
 */
export function isVerifyText(text) {
  return /^(?:verify|sign\s*in)\s+bp-[a-z0-9]{6}$/i.test(String(text ?? '').trim())
}
