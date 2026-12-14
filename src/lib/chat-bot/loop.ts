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
export interface AskResult { content: any[]; stop_reason: string | null; usage: Usage }
export type Ask = (req: { system: string; tools: BotTool[]; messages: any[] }) => Promise<AskResult>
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
const TOOL_FAILED = 'That lookup failed. Tell the customer you could not check this and offer to hand over.'

type Card = NonNullable<MessageMeta['products']>[number]

function toCard(p: any): Card | null {
  if (!p || typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.url !== 'string') return null
  const price = Number.isFinite(p.salePrice) ? p.salePrice : p.price
  if (!Number.isFinite(price)) return null
  return { slug: p.slug, name: p.name, price, image: p.image ?? null, url: p.url }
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
): Promise<LoopResult> {
  const messages: any[] = [...turns]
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
    if (responseText.trim()) lastText = responseText

    if (res.stop_reason === 'end_turn') {
      const text = cutReply(lastText)
      if (!text.trim()) throw new BotFailed('empty reply', usage)
      const meta: MessageMeta = {}
      if (cards.length) meta.products = cards
      if (quickReplies.length) meta.quickReplies = quickReplies
      return { text, meta: cards.length || quickReplies.length ? meta : null, handOver: null, usage }
    }
    if (res.stop_reason !== 'tool_use') throw new BotFailed(`stopped: ${res.stop_reason}`, usage)

    const calls = res.content.filter((b) => b.type === 'tool_use')
    const handOver = calls.find((c) => c.name === 'hand_over')
    if (handOver) {
      const reason = String(handOver.input?.reason ?? '').trim().slice(0, MAX_REASON_CHARS)
      return { text: '', meta: null, handOver: reason || 'handover requested', usage }
    }
    if (turn === MAX_TURNS) throw new BotFailed('too many tool turns', usage)
    if (calls.length === 0) throw new BotFailed('tool_use without tool calls', usage)

    const results: any[] = []
    for (const call of calls) {
      try {
        const tool = tools.find((t) => t.name === call.name)
        if (!tool) throw new Error(`unknown tool ${call.name}`)
        const out = await tool.run(call.input, ctx)
        const json = JSON.stringify(out ?? null)
        if (call.name === 'search_products' && Array.isArray(out)) {
          for (const p of out) { const c = toCard(p); if (c) seen.set(c.slug, c) }
        } else if (call.name === 'get_product') {
          const c = toCard(out); if (c) seen.set(c.slug, c)
        } else if (call.name === 'show_products') {
          const slugs: unknown[] = Array.isArray(call.input?.slugs) ? call.input.slugs : []
          cards = slugs.map((s) => seen.get(String(s))).filter((c): c is Card => !!c).slice(0, MAX_CARDS)
        } else if (call.name === 'suggest_replies') {
          const opts: unknown[] = Array.isArray(call.input?.options) ? call.input.options : []
          quickReplies = opts
            .filter((o): o is string => typeof o === 'string' && o.trim() !== '')
            .map((o) => o.trim())
            .filter((o) => o.length <= QUICK_REPLY_MAX)
            .slice(0, MAX_QUICK_REPLIES)
        }
        results.push({ type: 'tool_result', tool_use_id: call.id, content: json })
      } catch (e) {
        results.push({ type: 'tool_result', tool_use_id: call.id, content: TOOL_FAILED, is_error: true })
      }
    }
    messages.push({ role: 'assistant', content: res.content }, { role: 'user', content: results })
  }
  throw new BotFailed('too many tool turns', usage)
}
