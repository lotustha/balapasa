// Database side of linking a website or app chat to the customer's WhatsApp thread. The pure rules
// are in chat-link.ts. Nothing here throws at a customer: helper failures mean "no offer".
import { prisma } from '@/lib/prisma'
import { loadBotSettings } from '@/lib/chat-bot/run'
import { waChatInMode } from '@/lib/chat-bot/wa-rules'
import { waBot, type WaBotStatus } from '@/lib/wa-bot'
import { waLookup } from '@/lib/phone-auth-server'
import { HourlyCap } from '@/lib/hourly-cap'
import { blockedFor, recordAttempt } from '@/lib/rate-limit'
import { WEB_PLATFORM } from '@/lib/app-chat'
import {
  LINKED_REPLY, LINK_CODE_TTL_MS, LookupMemo, NO_MATCH_REPLY, codeUsable, linkDecision, linkState, newLinkCode, offerAllowed, waMeUrl,
} from '@/lib/chat-link'

/** Helper calls made while a customer waits give up after this long (waBot itself waits 40 s). */
const HELPER_WAIT_MS = 4000

async function bounded<T>(p: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), HELPER_WAIT_MS) })
  try {
    return await Promise.race([p.catch(() => null), timeout])
  } finally {
    clearTimeout(timer)
  }
}

// The bubble polls every few seconds while a code waits, so the helper's answer is kept for a minute
// (a failure for 15 seconds), and a slow or hanging helper does not hold up every poll.
const DIGITS_KEEP_MS = 60_000
const DIGITS_MISS_KEEP_MS = 15_000
let digitsCache: { value: string | null; until: number } | null = null

/** The linked bot account's own number (digits), or null when the helper is not connected or not reachable. */
export async function botDigits(): Promise<string | null> {
  const now = Date.now()
  if (digitsCache && digitsCache.until > now) return digitsCache.value
  const r = await bounded(waBot<WaBotStatus>('/status'))
  const me = r?.ok && r.data.connected === true && typeof r.data.me === 'string' ? r.data.me : ''
  const value = /^\d{8,15}$/.test(me) ? me : null
  digitsCache = { value, until: Date.now() + (value ? DIGITS_KEEP_MS : DIGITS_MISS_KEEP_MS) }
  return value
}

const last3 = (phone: string) => phone.slice(-3)

// Number lookups share phone sign-in's cap of 60 an hour, so the chat offer is held to a part of it:
// at most 20 lookups an hour from the chat, 5 an hour per address, and a thread re-sending the same
// number within 15 minutes reuses the last answer instead of asking WhatsApp again.
const CHAT_LOOKUPS = new HourlyCap(20)
const LOOKUPS_PER_IP_HOUR = 5
const HOUR = 60 * 60_000
const recentLookups = new LookupMemo(LINK_CODE_TTL_MS)

/** Whether the number is on WhatsApp: true, false, or null when it cannot be asked now. */
async function onWhatsApp(convId: string, phone10: string, ip: string): Promise<boolean | null> {
  const key = `${convId}:${phone10}`
  const known = recentLookups.get(key)
  if (known !== null) return known
  const ipKey = `chat-offer-lookup:${ip}`
  if (blockedFor(ipKey, LOOKUPS_PER_IP_HOUR)) {
    console.warn(`[chat-link] no WhatsApp offer for ...${last3(phone10)}: lookups for this address used up`)
    return null
  }
  if (!CHAT_LOOKUPS.take()) {
    console.warn(`[chat-link] no WhatsApp offer for ...${last3(phone10)}: chat lookup cap reached`)
    return null
  }
  recordAttempt(ipKey, HOUR)
  const found = await bounded(waLookup(phone10))
  if (!found?.ok) {
    console.warn(`[chat-link] no WhatsApp offer for ...${last3(phone10)}: number lookup failed`)
    return null
  }
  recentLookups.set(key, found.onWhatsApp === true)
  return found.onWhatsApp === true
}

/**
 * What the link from a website or app thread gives now (see `linkState`), read only: nothing is
 * cleared here, so the admin inbox can ask too. No link at all is `'none'`.
 */
export async function linkTarget(linkedToId: string | null, now: Date = new Date()): Promise<'none' | 'use' | 'stale' | 'paused'> {
  if (!linkedToId) return 'none'
  const shared = await prisma.conversation.findUnique({
    where: { id: linkedToId },
    select: { platform: true, lastMessageAt: true, waOptOutAt: true },
  })
  // The WhatsApp mode is read only for a link worth keeping.
  if (linkState(shared, 'bot', now) === 'stale') return 'stale'
  return linkState(shared, waChatInMode(await loadBotSettings()), now)
}

/**
 * The thread the customer sees: the linked WHATSAPP thread while the link is fresh (30 days after
 * that thread's last message), or else their own. A stale link (or one pointing at a row that is
 * gone or not a WhatsApp thread) is cleared, together with the own thread's address, so the details
 * form shows again; then the answer is `{ id: null, expired: true }`.
 * A paused link (STOP on WhatsApp, or the bot not answering WhatsApp chats now) shows the own thread,
 * where the website bot answers, and is kept for when WhatsApp answers again.
 */
export async function shownThread(
  own: { id: string; linkedToId: string | null },
  now: Date = new Date(),
): Promise<{ id: string; linked: boolean } | { id: null; expired: true }> {
  if (!own.linkedToId) return { id: own.id, linked: false }
  const state = await linkTarget(own.linkedToId, now)
  if (state === 'use') return { id: own.linkedToId, linked: true }
  if (state === 'paused') return { id: own.id, linked: false }
  // Only the link that was read is cleared, so two requests at once cannot clear a newer one.
  await prisma.conversation.updateMany({
    where: { id: own.id, linkedToId: own.linkedToId },
    data: { linkedToId: null, customerAddress: null },
  })
  return { id: null, expired: true }
}

/**
 * Offers WhatsApp for this thread when the bot answers WhatsApp chats, the helper is connected and
 * the number has a WhatsApp account. Then a new code replaces any older one on `convId`, and the
 * answer is the code with its wa.me link. Any failure is null (logged with the last 3 digits only).
 * `ip` is the visitor's address, for the per-address lookup limit.
 */
export async function whatsappOffer(convId: string, phone10: string, ip: string): Promise<{ code: string; url: string } | null> {
  try {
    const mode = waChatInMode(await loadBotSettings())
    if (mode !== 'bot') return null
    // In order, stopping at the first no: the number lookup counts against the hourly cap.
    const digits = await botDigits()
    if (!digits) {
      console.warn(`[chat-link] no WhatsApp offer for ...${last3(phone10)}: helper not connected`)
      return null
    }
    const on = await onWhatsApp(convId, phone10, ip)
    const lookup = on === null ? { ok: false } : { ok: true, onWhatsApp: on }
    if (!offerAllowed(mode, { ok: true, connected: true }, lookup)) return null
    const code = newLinkCode(crypto.getRandomValues(new Uint8Array(6)))
    await prisma.conversation.update({
      where: { id: convId },
      data: { linkCode: code, linkCodeExpiresAt: new Date(Date.now() + LINK_CODE_TTL_MS) },
    })
    return { code, url: waMeUrl(digits, code) }
  } catch (e) {
    // A code clash on the unique index lands here too: no offer this time.
    console.warn(`[chat-link] no WhatsApp offer for ...${last3(phone10)}:`, e instanceof Error ? e.message : 'error')
    return null
  }
}

/**
 * The still-valid code on the own thread with its wa.me link, re-read on every poll so a reload keeps
 * the offer. Null when there is no usable code or the helper cannot give the bot's number.
 */
export async function currentOffer(
  own: { linkCode: string | null; linkCodeExpiresAt: Date | null },
  now: Date = new Date(),
): Promise<{ code: string; url: string } | null> {
  if (!own.linkCode || !codeUsable(own.linkCodeExpiresAt, now)) return null
  try {
    const digits = await botDigits()
    return digits ? { code: own.linkCode, url: waMeUrl(digits, own.linkCode) } : null
  } catch {
    return null
  }
}

/** The fields recordIncoming and the bubble need from a thread, by id. */
export function threadRow(id: string) {
  return prisma.conversation.findUnique({
    where: { id },
    select: { id: true, platform: true, botState: true, botPendingAt: true, status: true },
  })
}

/**
 * A `Verify BP-XXXXXX` message on the WhatsApp thread `waConvId`. The code is looked up and checked
 * with `linkDecision` against the sender's phone (null for a privacy id only, which never links).
 *
 * On a match, in one transaction: the website or app thread points at the WhatsApp thread and its
 * code is used up; a website (WEB) thread's messages move into the WhatsApp thread (an APP thread's
 * stay where they are, so staff keep that history); the name and address are copied over when the
 * WhatsApp thread has none; and that thread is reopened with its opt-out cleared (Verify counts as START).
 *
 * The reply is null on a HUMAN thread (staff have it), and null when the moved messages end with a
 * customer message still unanswered: then `answer` is true and the bot answers that question
 * (only when `botOn`). Otherwise the reply is the linked confirmation. A refused code answers the
 * no-match line and is not used up, so its owner can still send it.
 */
export async function linkFromWhatsApp(
  waConvId: string,
  code: string,
  senderPhone: string | null,
  opts: { botOn?: boolean } = {},
): Promise<{ linked: boolean; reply: string | null; answer: boolean }> {
  const botOn = opts.botOn ?? true
  const refused = { linked: false, reply: NO_MATCH_REPLY, answer: false }
  const now = new Date()
  const row = await prisma.conversation.findUnique({
    where: { linkCode: code },
    select: { id: true, platform: true, customerPhone: true, customerName: true, customerAddress: true, linkCodeExpiresAt: true },
  })
  const own = row && (row.platform === WEB_PLATFORM || row.platform === 'APP') && row.id !== waConvId ? row : null
  if (linkDecision({ code, row: own, senderPhone, now }) !== 'link' || !own) return refused

  const moveMessages = own.platform === WEB_PLATFORM
  const done = await prisma.$transaction(async (tx) => {
    // Uses the code only if it is still unused and unexpired, so two Verify messages at once link once.
    const used = await tx.conversation.updateMany({
      where: { id: own.id, linkCode: code, linkCodeExpiresAt: { gt: now } },
      // A bot run already writing an answer on this thread drops it (its guard needs botPendingAt
      // unchanged): the question moves to the WhatsApp thread and is answered there once. The thread
      // is emptied too, so nothing is left unread on it in the inbox.
      data: { linkedToId: waConvId, linkCode: null, linkCodeExpiresAt: null, botPendingAt: null, staffUnread: 0 },
    })
    if (used.count !== 1) return null
    let lastMovedIn = false
    if (moveMessages) {
      const last = await tx.message.findFirst({
        where: { conversationId: own.id },
        orderBy: { createdAt: 'desc' },
        select: { direction: true },
      })
      lastMovedIn = last?.direction === 'IN'
      await tx.message.updateMany({ where: { conversationId: own.id }, data: { conversationId: waConvId } })
    }
    const wa = await tx.conversation.findUnique({
      where: { id: waConvId },
      select: { customerName: true, customerAddress: true },
    })
    const shared = await tx.conversation.update({
      where: { id: waConvId },
      data: {
        status: 'OPEN',
        waOptOutAt: null,
        ...(!wa?.customerName && own.customerName ? { customerName: own.customerName } : {}),
        ...(!wa?.customerAddress && own.customerAddress ? { customerAddress: own.customerAddress } : {}),
      },
      select: { botState: true },
    })
    return { botState: shared.botState, lastMovedIn }
  })
  if (!done) return refused
  if (done.botState === 'HUMAN') return { linked: true, reply: null, answer: false }

  // A website question still waiting for an answer: the bot answers it on WhatsApp instead of the confirmation.
  if (done.lastMovedIn && botOn) {
    await prisma.conversation.updateMany({ where: { id: waConvId, botState: 'BOT' }, data: { botPendingAt: new Date() } })
    return { linked: true, reply: null, answer: true }
  }
  return { linked: true, reply: LINKED_REPLY, answer: false }
}
