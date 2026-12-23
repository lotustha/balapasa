// Pure tool-use loop. The model call is injected as `ask`, so this runs under node --test.
import type { MessageMeta } from '../app-chat.ts'
import type { Turn } from './turns.ts'

export interface ToolCtx { conversationId: string; platform: string; userId: string | null; phone: string | null }
export interface BotTool {
  name: string
  description: string
  input_schema: object
  run(input: unknown, ctx: ToolCtx): Promise<unknown>
}
export interface Usage { input: number; output: number; cacheRead: number; cacheWrite: number }
/** A content block as the API returns it; only the fields the loop reads are named, the rest pass through. */
export interface ContentBlock { type: string; text?: string; id?: string; name?: string; input?: unknown }
/** One message sent to the model: a stored turn, or the loop's own tool turns. */
export interface ModelMessage { role: 'user' | 'assistant'; content: string | readonly object[] }
export interface AskResult { content: ContentBlock[]; stop_reason: string | null; usage: Usage }
export type Ask = (req: { system: string; tools: BotTool[]; messages: ModelMessage[] }) => Promise<AskResult>
/** With `handOver` set, `text` is what the customer is told before the hand-over line, or empty. */
export interface LoopResult { text: string; meta: MessageMeta | null; handOver: string | null; usage: Usage[] }

export class BotFailed extends Error {
  usage: Usage[]
  constructor(message: string, usage: Usage[]) {
    super(message)
    this.name = 'BotFailed'
    this.usage = usage
  }
}

export const MAX_TURNS = 6
export const MAX_REPLY_CHARS = 1500
const MAX_CARDS = 4
const MAX_QUICK_REPLIES = 3
export const QUICK_REPLY_MAX = 24
const MAX_REASON_CHARS = 200
const DISPLAY_TOOLS = new Set(['show_products', 'suggest_replies'])
/** A tool call that has not answered in this long gets an error result, like a failed one. */
export const TOOL_TIMEOUT_MS = 15_000
/** Tool calls handled in one turn; any after these get an error result. */
export const MAX_TOOL_CALLS = 5
const TOO_MANY_CALLS = 'too many tool calls'

/** Timeout for the next tool call: its own cap, or what is left before the run deadline. Null once the deadline has passed. */
export function toolTimeout(deadline: number, now: number, cap: number): number | null {
  const left = deadline - now
  if (left <= 0) return null
  return Math.min(cap, left)
}

/** The tool's answer, or a rejection once `ms` have passed. */
async function inTime<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('tool timed out')), ms)
  })
  try {
    return await Promise.race([work, late])
  } finally {
    clearTimeout(timer)
  }
}
/** Asked once when the model ends its turn without writing anything. */
export const NUDGE_EMPTY = '[Note from the shop system: you have not written a reply yet, and the customer never sees your thinking. Write your full answer to the customer now, as text.]'
/** Asked once when a reply names an amount the run never saw. */
export function nudgePrice(amounts: number[]): string {
  return `[Note from the shop system: your reply names ${amounts.map((a) => `Rs ${a}`).join(', ')}, which no tool result or shop fact gives. Never guess an amount. Look it up with a tool, or write the reply again without it.]`
}
/** The hand-over reason when a reply keeps naming amounts nothing supports. */
export const NUDGE_CODE = '[Note from the shop system: your reply gave a CONFIRM code. Only show_order_summary makes one, and the shop system shows it to the customer itself. Write the reply again without any confirm code. If the customer wants to order, call show_order_summary.]'
export const FAKE_CODE = 'The assistant gave an order confirm code it did not have'
/** True when the reply holds "CONFIRM 1234" with a code other than the one this run's summary carries. */
export function fakeConfirmCode(reply: string, real: string | null): boolean {
  for (const m of asciiDigits(reply).matchAll(/confirm\s*#?\s*(\d{4})(?!\d)/gi)) if (m[1] !== real) return true
  return false
}
export const UNVERIFIED_PRICE = 'The assistant named a price it could not confirm'
/** The reply when the model showed an order summary but wrote nothing: the summary itself follows it. */
export const SUMMARY_LINE = 'Please check your order below.'
const NAME_CHARS = 60

/** A reply made only from the product cards, for a model that showed products but wrote nothing. */
export function cardsReply(cards: readonly Card[]): string {
  const lines = cards.map((c, i) => {
    const name = c.name.length > NAME_CHARS ? c.name.slice(0, NAME_CHARS).replace(/\s+\S*$/, '') + '...' : c.name
    return `${i + 1}. ${name}: Rs ${c.price}`
  })
  return ['Here is what I found:', ...lines, 'Tap a product to see it and order.'].join('\n')
}

/**
 * The model's words for the customer before a hand-over, or '' when they may not be sent. They are
 * held to the same checks as a reply, but never asked for again: the person taking over matters more.
 */
function beforeHandOver(raw: unknown, seen: string): string {
  if (typeof raw !== 'string' || !raw.trim()) return ''
  const text = cutReply(raw.trim())
  if (unverifiedAmounts(text, numbersIn(seen)).length > 0 || fakeConfirmCode(text, null)) {
    console.warn('[chat-bot] hand-over message dropped')
    return ''
  }
  const clean = scrub(text, seen)
  // A message with a hole in it reads as broken; the hand-over line alone is better.
  return clean.removed.length > 0 ? '' : clean.text
}

/** The last message with a note added as its own text block (the last message is always the customer's side). */
function withNote(messages: ModelMessage[], note: string): ModelMessage[] {
  const last = messages[messages.length - 1]
  const blocks = typeof last.content === 'string' ? [{ type: 'text', text: last.content }] : [...last.content]
  return [...messages.slice(0, -1), { role: 'user', content: [...blocks, { type: 'text', text: note }] }]
}

const TOOL_FAILED = 'That lookup failed. Tell the customer you could not check this and offer to hand over.'

type Card = NonNullable<MessageMeta['products']>[number]

function toCard(raw: unknown): Card | null {
  if (!raw || typeof raw !== 'object') return null
  const p = raw as Record<string, unknown>
  if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.url !== 'string') return null
  const price = Number.isFinite(p.salePrice) ? p.salePrice : p.price
  if (typeof price !== 'number' || !Number.isFinite(price)) return null
  return { slug: p.slug, name: p.name, price, image: (p.image as string | null | undefined) ?? null, url: p.url }
}

/** A field of a tool call's input, whatever the model sent. */
function field(input: unknown, key: string): unknown {
  return input && typeof input === 'object' ? (input as Record<string, unknown>)[key] : undefined
}

function cutReply(text: string): string {
  if (text.length <= MAX_REPLY_CHARS) return text
  const head = text.slice(0, MAX_REPLY_CHARS)
  const end = Math.max(head.lastIndexOf('.'), head.lastIndexOf('?'), head.lastIndexOf('!'), head.lastIndexOf('।'))
  if (end >= 0) return head.slice(0, end + 1)
  const space = head.search(/\s\S*$/)
  return space > 0 ? head.slice(0, space) : head
}

export async function converse(
  ask: Ask,
  tools: BotTool[],
  system: string,
  turns: Turn[],
  ctx: ToolCtx,
  opts: { toolTimeoutMs?: number; deadline?: number; now?: () => number } = {},
): Promise<LoopResult> {
  const toolTimeoutMs = opts.toolTimeoutMs ?? TOOL_TIMEOUT_MS
  const clock = opts.now ?? Date.now
  const messages: ModelMessage[] = [...turns]
  const usage: Usage[] = []
  const seen = new Map<string, Card>()
  let cards: Card[] = []
  let quickReplies: string[] = []
  // Chat ordering: the summary show_order_summary made this run, written by the shop system. It goes
  // under the reply as it is, after the checks on the model's own words.
  let summary: { code: string; text: string } | null = null
  let lastText = ''
  // Everything the run has seen: the prompt (shop facts, the customer's details), the chat and every
  // tool result. Amounts, phones and emails in the reply must come from here.
  const corpus: string[] = [system, ...turns.map((t) => t.content)]
  // A hand-over message may state the shop's policy, so it is only used once shop_info has answered.
  let sawShopInfo = false
  let nudgedEmpty = false
  let nudgedPrice = false
  let nudgedCode = false

  for (let turn = 1; turn <= MAX_TURNS; turn++) {
    let res: AskResult
    try {
      res = await ask({ system, tools, messages })
    } catch (e) {
      throw new BotFailed(`ask failed: ${(e as Error)?.message ?? e}`, usage)
    }
    usage.push(res.usage)

    const responseText = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('')

    if (res.stop_reason === 'end_turn') {
      let text = cutReply(responseText.trim() ? responseText : lastText)
      if (!text.trim()) {
        // Seen live: after show_products and suggest_replies the model sometimes ends with nothing.
        // Ask once more for the words; failing that, cards alone make a reply from shop data.
        if (!nudgedEmpty && turn < MAX_TURNS) {
          nudgedEmpty = true
          messages.splice(0, messages.length, ...withNote(messages, NUDGE_EMPTY))
          continue
        }
        if (cards.length === 0 && !summary) throw new BotFailed('empty reply', usage)
        text = summary ? SUMMARY_LINE : cardsReply(cards)
      }
      const all = corpus.join('\n')
      const unverified = unverifiedAmounts(text, numbersIn(all))
      if (unverified.length > 0) {
        if (!nudgedPrice && turn < MAX_TURNS) {
          nudgedPrice = true
          console.warn('[chat-bot] reply named unverified amounts', unverified)
          messages.push(
            { role: 'assistant', content: res.content.length ? res.content : [{ type: 'text', text }] },
            { role: 'user', content: [{ type: 'text', text: nudgePrice(unverified) }] },
          )
          lastText = ''
          continue
        }
        return { text: '', meta: null, handOver: UNVERIFIED_PRICE, usage }
      }
      // Only the shop system hands out a confirm code. One in the model's own words that is not this
      // run's summary code is made up (or planted by text it read), and the customer could act on it.
      const fake = fakeConfirmCode(text, summary?.code ?? null)
      if (fake) {
        if (!nudgedCode && turn < MAX_TURNS) {
          nudgedCode = true
          console.warn('[chat-bot] reply named a confirm code it was not given')
          messages.push(
            { role: 'assistant', content: res.content.length ? res.content : [{ type: 'text', text }] },
            { role: 'user', content: [{ type: 'text', text: NUDGE_CODE }] },
          )
          lastText = ''
          continue
        }
        return { text: '', meta: null, handOver: FAKE_CODE, usage }
      }
      const clean = scrub(text, all)
      if (clean.removed.length > 0) console.warn('[chat-bot] reply scrubbed', clean.removed)
      text = clean.text
      const meta: MessageMeta = {}
      if (cards.length) meta.products = cards
      if (quickReplies.length) meta.quickReplies = quickReplies
      if (summary) {
        text = `${text}\n\n${summary.text}`
        meta.orderSummary = { code: summary.code }
      }
      return { text, meta: cards.length || quickReplies.length || summary ? meta : null, handOver: null, usage }
    }
    if (res.stop_reason !== 'tool_use') throw new BotFailed(`stopped: ${res.stop_reason}`, usage)

    const calls = res.content.filter((b) => b.type === 'tool_use')
    // Text sent beside display-only calls can stand as the answer if the last turn is empty. Beside a
    // data lookup it is only a preamble ("let me check"): the lookup's result still needs answering.
    if (calls.every((c) => DISPLAY_TOOLS.has(c.name ?? ''))) {
      if (responseText.trim()) lastText = responseText
    } else {
      lastText = ''
    }
    const handOver = calls.find((c) => c.name === 'hand_over')
    if (handOver) {
      const reason = String(field(handOver.input, 'reason') ?? '').trim().slice(0, MAX_REASON_CHARS)
      const said = sawShopInfo ? beforeHandOver(field(handOver.input, 'message'), corpus.join('\n')) : ''
      return { text: said, meta: null, handOver: reason || 'handover requested', usage }
    }
    if (turn === MAX_TURNS) throw new BotFailed('too many tool turns', usage)
    if (calls.length === 0) throw new BotFailed('tool_use without tool calls', usage)

    const results: { type: 'tool_result'; tool_use_id: string | undefined; content: string; is_error?: true }[] = []
    for (const [i, call] of calls.entries()) {
      if (i >= MAX_TOOL_CALLS) {
        results.push({ type: 'tool_result', tool_use_id: call.id, content: TOO_MANY_CALLS, is_error: true })
        continue
      }
      // No tool work starts after the run deadline, and none runs past it: the run ends like a model call would.
      const limit = opts.deadline === undefined ? toolTimeoutMs : toolTimeout(opts.deadline, clock(), toolTimeoutMs)
      if (limit === null) throw new BotFailed('ask failed: run deadline reached', usage)
      try {
        const tool = tools.find((t) => t.name === call.name)
        if (!tool) throw new Error(`unknown tool ${call.name}`)
        const out = await inTime(Promise.resolve().then(() => tool.run(call.input, ctx)), limit)
        const json = JSON.stringify(out ?? null)
        corpus.push(json)
        if (call.name === 'shop_info') sawShopInfo = true
        if (call.name === 'search_products' && Array.isArray(out)) {
          for (const p of out) { const c = toCard(p); if (c) seen.set(c.slug, c) }
        } else if (call.name === 'get_product') {
          const c = toCard(out); if (c) seen.set(c.slug, c)
        } else if (call.name === 'show_products') {
          const given = field(call.input, 'slugs')
          const slugs: unknown[] = Array.isArray(given) ? given : []
          cards = slugs.map((s) => seen.get(String(s))).filter((c): c is Card => !!c).slice(0, MAX_CARDS)
        } else if (call.name === 'suggest_replies') {
          const given = field(call.input, 'options')
          const opts: unknown[] = Array.isArray(given) ? given : []
          quickReplies = opts
            .filter((o): o is string => typeof o === 'string' && o.trim() !== '')
            .map((o) => o.trim())
            .filter((o) => o.length <= QUICK_REPLY_MAX)
            .slice(0, MAX_QUICK_REPLIES)
        } else if (call.name === 'show_order_summary') {
          const code = field(out, 'code')
          const shownText = field(out, 'summaryText')
          summary = field(out, 'ok') === true && typeof code === 'string' && /^\d{4}$/.test(code) && typeof shownText === 'string' && shownText
            ? { code, text: shownText }
            : null
        } else if (call.name === 'set_order_items' || call.name === 'set_delivery') {
          // The draft changed: a summary made earlier in this run no longer describes it.
          summary = null
        }
        results.push({ type: 'tool_result', tool_use_id: call.id, content: json })
      } catch {
        results.push({ type: 'tool_result', tool_use_id: call.id, content: TOOL_FAILED, is_error: true })
      }
    }
    if (opts.deadline !== undefined && toolTimeout(opts.deadline, clock(), toolTimeoutMs) === null) {
      throw new BotFailed('ask failed: run deadline reached', usage)
    }
    messages.push({ role: 'assistant', content: res.content }, { role: 'user', content: results })
  }
  throw new BotFailed('too many tool turns', usage)
}

// ── Checks on the bot's reply before a customer sees it ──────────────────────
//
// The model is told to answer only from its tools; these checks hold it to that in code:
// - every money amount in the reply must be a figure the run actually saw (a tool result, the shop
//   facts in the prompt, or the customer's own words), or a simple sum, difference or small multiple
//   of such figures (a price plus delivery, a saving, two of an item);
// - secrets (API keys, database URLs, tokens) never leave, whatever produced them;
// - a phone number or an email address is shown only if the run saw it, so the bot cannot make up a
//   contact or repeat one from nowhere.

const DEVANAGARI_DIGITS = '०१२३४५६७८९'

/** Devanagari digits to ASCII, so "रु १५०" and "Rs 150" read the same. */
export function asciiDigits(s: string): string {
  return s.replace(/[०-९]/g, (d) => String(DEVANAGARI_DIGITS.indexOf(d)))
}

function toNumber(raw: string): number | null {
  const n = Number(asciiDigits(raw).replace(/,/g, ''))
  return Number.isFinite(n) ? n : null
}

// "Rs 1,250", "Rs.150", "NPR 99", "रु १५०", "रू. 150", "1250 rupees", "१५० रुपैयाँ".
const D = '[0-9०-९]'
const AMOUNT = `${D}[0-9०-९,]*(?:\\.${D}+)?`
const BEFORE = new RegExp(`(?:\\bRs\\.?|\\bNPR\\.?|\\bNRs\\.?|रु\\.?|रू\\.?)\\s*(${AMOUNT})`, 'giu')
const AFTER = new RegExp(`(${AMOUNT})\\s*(?:/-\\s*)?(?:rupees?|rupaiya[an]?|rupiya|रुपैयाँ|रुपैया|रूपैयाँ)`, 'giu')

/** The money amounts a text names, as numbers. */
export function moneyAmounts(text: string): number[] {
  const out: number[] = []
  for (const re of [BEFORE, AFTER]) {
    for (const m of text.matchAll(re)) {
      const n = toNumber(m[1])
      if (n !== null && n > 0) out.push(n)
    }
  }
  return out
}

/** Every number a text contains (JSON included), commas and Devanagari digits read. */
export function numbersIn(text: string): number[] {
  const out: number[] = []
  for (const m of asciiDigits(text).matchAll(/\d[\d,]*(?:\.\d+)?/g)) {
    const n = Number(m[0].replace(/,/g, ''))
    if (Number.isFinite(n) && n > 0) out.push(n)
  }
  return out
}

const close = (a: number, b: number) => Math.abs(a - b) < 0.5
const MAX_KNOWN = 400

/** Is `amount` one of the known figures, or a sum, difference or 2-5x multiple of them? */
export function grounded(amount: number, known: readonly number[]): boolean {
  const k = [...new Set(known)].slice(0, MAX_KNOWN)
  for (const a of k) {
    if (close(amount, a)) return true
    for (let m = 2; m <= 5; m++) if (close(amount, a * m)) return true
  }
  for (let i = 0; i < k.length; i++) {
    for (let j = i; j < k.length; j++) {
      if (close(amount, k[i] + k[j]) || close(amount, Math.abs(k[i] - k[j]))) return true
    }
  }
  return false
}

/** Money amounts in the reply that no known figure accounts for. */
export function unverifiedAmounts(reply: string, known: readonly number[]): number[] {
  return [...new Set(moneyAmounts(reply))].filter((a) => !grounded(a, known))
}

// ── Secrets and contact details ──────────────────────────────────────────────

const SECRETS: RegExp[] = [
  /sk-ant-[A-Za-z0-9_-]{6,}/g,
  /\bsk-[A-Za-z0-9_-]{20,}/g,
  /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/\S+/gi,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi,
  /\b(?:AKIA|ghp_|gho_|xox[bap]-)[A-Za-z0-9_-]{10,}/g,
  /\b(?:CRON_SECRET|ANTHROPIC_API_KEY|DATABASE_URL|JWT_SECRET|NEXTAUTH_SECRET)\b\s*[:=]?\s*\S*/g,
]

// Nepal numbers: mobiles 9[678]x xxxxxxx, landlines 0x-xxxxxxx, either with +977 / 977 in front.
const PHONE = /(?:\+?977[\s-]?)?(?:9[678]\d[\s-]?\d{3}[\s-]?\d{4}|0\d{1,2}[\s-]?\d{6,7})\b/g
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g

/** The last 10 digits (or fewer) of a phone, to compare numbers written in different ways. */
function phoneKey(s: string): string {
  const d = asciiDigits(s).replace(/\D/g, '').replace(/^977/, '')
  return d.replace(/^0+/, '').slice(-10)
}

export interface Scrubbed { text: string; removed: string[] }

/**
 * The reply with secrets taken out, and with phone numbers and email addresses taken out unless the
 * run saw them (`seen`: tool results, the prompt and the customer's own messages).
 */
export function scrub(reply: string, seen: string): Scrubbed {
  const removed: string[] = []
  let text = reply
  for (const re of SECRETS) {
    text = text.replace(re, () => { removed.push('secret'); return '[removed]' })
  }
  const seenLower = seen.toLowerCase()
  const seenPhones = new Set([...asciiDigits(seen).matchAll(PHONE)].map((m) => phoneKey(m[0])))
  text = text.replace(PHONE, (m) => {
    if (seenPhones.has(phoneKey(m))) return m
    removed.push('phone')
    return '[removed]'
  })
  text = text.replace(EMAIL, (m) => {
    if (seenLower.includes(m.toLowerCase())) return m
    removed.push('email')
    return '[removed]'
  })
  return { text, removed }
}
