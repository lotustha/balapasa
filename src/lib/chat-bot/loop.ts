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
  let lastText = ''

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
      const text = cutReply(responseText.trim() ? responseText : lastText)
      if (!text.trim()) throw new BotFailed('empty reply', usage)
      const meta: MessageMeta = {}
      if (cards.length) meta.products = cards
      if (quickReplies.length) meta.quickReplies = quickReplies
      return { text, meta: cards.length || quickReplies.length ? meta : null, handOver: null, usage }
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
      return { text: '', meta: null, handOver: reason || 'handover requested', usage }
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
