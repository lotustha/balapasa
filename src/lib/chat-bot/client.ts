// The only place the chat bot talks to Anthropic. Everything else sees an injected `Ask`.
import Anthropic from '@anthropic-ai/sdk'
import { prisma } from '@/lib/prisma'
import { costMicros, nepalDay, requestTimeout } from './rules'
import { BotFailed, type Ask, type AskResult, type BotTool, type Usage } from './loop'

const MAX_TOKENS = 4000
// Opus and Sonnet can decline a benign request; server-side fallback re-runs it instead of failing.
const FALLBACK_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5']
const FALLBACK_BETA = 'server-side-fallback-2026-07-01'

// Exactly what the API needs from each tool; `run` stays on our side.
function toolParams(tools: BotTool[]): Anthropic.Tool[] {
  return tools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.input_schema as Anthropic.Tool.InputSchema,
    strict: true,
  }))
}

function toUsage(u: { input_tokens: number | null; output_tokens: number | null; cache_read_input_tokens: number | null; cache_creation_input_tokens: number | null }): Usage {
  return {
    input: u.input_tokens ?? 0,
    output: u.output_tokens ?? 0,
    cacheRead: u.cache_read_input_tokens ?? 0,
    cacheWrite: u.cache_creation_input_tokens ?? 0,
  }
}

function failure(e: unknown): BotFailed {
  if (e instanceof BotFailed) return e
  if (e instanceof Anthropic.APIConnectionTimeoutError) return new BotFailed('Anthropic request timed out', [])
  if (e instanceof Anthropic.APIConnectionError) return new BotFailed('Anthropic connection failed', [])
  if (e instanceof Anthropic.AuthenticationError) return new BotFailed('Anthropic key was rejected', [])
  if (e instanceof Anthropic.RateLimitError) return new BotFailed('Anthropic rate limit', [])
  if (e instanceof Anthropic.APIError) return new BotFailed(`Anthropic error ${e.status ?? '?'}: ${e.message}`, [])
  return new BotFailed(`Anthropic call failed: ${(e as Error)?.message ?? e}`, [])
}

/**
 * With a `deadline` (epoch ms) every request gets the budget that is left (at most 45s) and no retry,
 * and a request with under 5s left is not made at all: the run ends before its claim goes stale.
 */
export function makeAsk(model: string, apiKey: string, opts: { deadline?: number; now?: () => number } = {}): Ask {
  const client = new Anthropic({ apiKey, timeout: 45_000, maxRetries: 1 })
  const now = opts.now ?? Date.now
  return async ({ system, tools, messages }): Promise<AskResult> => {
    let request: { timeout: number; maxRetries: number } | undefined
    if (opts.deadline !== undefined) {
      const timeout = requestTimeout(opts.deadline, now())
      if (timeout === null) throw new BotFailed('run deadline reached', [])
      request = { timeout, maxRetries: 0 }
    }
    const params = {
      model,
      max_tokens: MAX_TOKENS,
      system,
      messages,
      tools: toolParams(tools),
      output_config: { effort: 'low' as const },
      cache_control: { type: 'ephemeral' as const },
    }
    try {
      if (FALLBACK_MODELS.includes(model)) {
        const res = await client.beta.messages.create({ ...params, betas: [FALLBACK_BETA], fallbacks: 'default' }, request)
        return { content: res.content, stop_reason: res.stop_reason, usage: toUsage(res.usage) }
      }
      const res = await client.messages.create(params, request)
      return { content: res.content, stop_reason: res.stop_reason, usage: toUsage(res.usage) }
    } catch (e) {
      throw failure(e)
    }
  }
}

export async function recordUsage(model: string, usage: Usage[], replied: boolean, now: Date): Promise<void> {
  if (usage.length === 0 && !replied) return
  const t = usage.reduce(
    (a, u) => ({ input: a.input + u.input, output: a.output + u.output, cacheRead: a.cacheRead + u.cacheRead, cacheWrite: a.cacheWrite + u.cacheWrite }),
    { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  )
  const cost = usage.reduce((sum, u) => sum + costMicros(model, u), 0)
  const add = {
    inputTokens: t.input,
    outputTokens: t.output,
    cacheReadTokens: t.cacheRead,
    cacheWriteTokens: t.cacheWrite,
    costMicros: cost,
    replies: replied ? 1 : 0,
  }
  const day = nepalDay(now)
  const update = {
    inputTokens: { increment: add.inputTokens },
    outputTokens: { increment: add.outputTokens },
    cacheReadTokens: { increment: add.cacheReadTokens },
    cacheWriteTokens: { increment: add.cacheWriteTokens },
    costMicros: { increment: add.costMicros },
    replies: { increment: add.replies },
  }
  try {
    await prisma.botUsage.upsert({ where: { day }, create: { day, ...add }, update })
  } catch (e) {
    // Two runs creating the day's row at once: the loser adds to the winner's row.
    if ((e as { code?: string })?.code !== 'P2002') throw e
    await prisma.botUsage.update({ where: { day }, data: update })
  }
}

/** What the bot has cost today (Nepal day), in USD millionths. */
export async function spentToday(now: Date): Promise<number> {
  const row = await prisma.botUsage.findUnique({ where: { day: nepalDay(now) }, select: { costMicros: true } })
  return row?.costMicros ?? 0
}
