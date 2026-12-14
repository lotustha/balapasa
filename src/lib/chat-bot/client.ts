// The only place the chat bot talks to Anthropic. Everything else sees an injected `Ask`.
import Anthropic from '@anthropic-ai/sdk'
import { prisma } from '@/lib/prisma'
import { costMicros, nepalDay, requestTimeout, retryAfterMs, shouldRetryCall, type CallFailure } from './rules'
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

/** What kind of failure this was, for the retry rule. Timeout is checked first: it is also a connection error. */
function callFailure(e: unknown, now: number): CallFailure & { retryAfterMs?: number | null } {
  if (e instanceof BotFailed) return { kind: 'deadline' }
  if (e instanceof Anthropic.APIConnectionTimeoutError) return { kind: 'timeout' }
  if (e instanceof Anthropic.APIConnectionError) return { kind: 'network' }
  if (e instanceof Anthropic.APIError) {
    const h = e.headers as Headers | undefined
    const after = h && typeof h.get === 'function' ? retryAfterMs({ ms: h.get('retry-after-ms'), after: h.get('retry-after') }, now) : null
    return { kind: 'http', status: e.status ?? undefined, retryAfterMs: after }
  }
  return { kind: 'other' }
}

/** The underlying network error's code or message, for the log (never the request or key). */
function cause(e: unknown): string {
  const c = (e as { cause?: { code?: unknown; message?: unknown } })?.cause
  const text = typeof c?.code === 'string' ? c.code : typeof c?.message === 'string' ? c.message : ''
  return text ? `: ${text.slice(0, 120)}` : ''
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/**
 * With a `deadline` (epoch ms) every request gets the budget that is left (at most 45s), and a request
 * with under 5s left is not made at all: the run ends before its claim goes stale. A call that timed out,
 * failed to connect, or got 429/5xx is tried once more if the rule in rules.ts allows (`shouldRetryCall`);
 * the SDK's own retries are off, so one model turn is at most two HTTP requests.
 */
export function makeAsk(model: string, apiKey: string, opts: { deadline?: number; now?: () => number } = {}): Ask {
  const client = new Anthropic({ apiKey, timeout: 45_000, maxRetries: 0 })
  const now = opts.now ?? Date.now
  return async ({ system, tools, messages }): Promise<AskResult> => {
    const params = {
      model,
      max_tokens: MAX_TOKENS,
      system,
      // Stored turns plus the API's own content blocks and our tool results, as the loop built them.
      messages: messages as unknown as Anthropic.MessageParam[],
      tools: toolParams(tools),
      output_config: { effort: 'low' as const },
      cache_control: { type: 'ephemeral' as const },
    }
    for (let attempt = 1; ; attempt++) {
      let request: { timeout: number; maxRetries: number } | undefined
      if (opts.deadline !== undefined) {
        const timeout = requestTimeout(opts.deadline, now())
        if (timeout === null) throw new BotFailed('run deadline reached', [])
        request = { timeout, maxRetries: 0 }
      }
      const started = now()
      try {
        if (FALLBACK_MODELS.includes(model)) {
          const res = await client.beta.messages.create({ ...params, betas: [FALLBACK_BETA], fallbacks: 'default' }, request)
          return { content: res.content, stop_reason: res.stop_reason, usage: toUsage(res.usage) }
        }
        const res = await client.messages.create(params, request)
        return { content: res.content, stop_reason: res.stop_reason, usage: toUsage(res.usage) }
      } catch (e) {
        const at = now()
        const f = callFailure(e, at)
        const msLeft = opts.deadline === undefined ? Infinity : opts.deadline - at
        const next = shouldRetryCall({ ...f, attempt, msLeft })
        const status = f.kind === 'http' ? ` ${f.status ?? '?'}` : ''
        console.warn(`[chat-bot] model call ${attempt} failed (${f.kind}${status}${cause(e)}) after ${at - started}ms; ${next.retry ? `retrying in ${next.waitMs}ms` : 'not retrying'}`)
        if (!next.retry) throw failure(e)
        await sleep(next.waitMs)
      }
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
