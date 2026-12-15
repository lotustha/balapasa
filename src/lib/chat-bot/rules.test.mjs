import { test } from 'node:test'
import assert from 'node:assert/strict'
import { botMayAnswer, wantsPerson, handBackDue, claimable, nepalDay, costMicros, HANDOVER_LINE, RUN_STALE_MS, CRON_PENDING_MS, RUN_BUDGET_MS, requestTimeout } from './rules.ts'

const S = { app: true, web: true, name: 'x', greeting: 'x', facts: '', dailyCapUsd: 1, idleHours: 6, model: 'claude-opus-5-5', wa: false, orderUpdates: false, orderUpdatesSince: null }

test('constants', () => {
  assert.equal(HANDOVER_LINE, 'Thanks for your message. A person from Bala Pasa will reply here soon.')
  assert.equal(RUN_STALE_MS, 90_000)
  assert.equal(CRON_PENDING_MS, 60_000)
})

test('botMayAnswer', () => {
  assert.deepEqual(botMayAnswer({ platform: 'APP', botState: 'BOT' }, { ...S, app: false }, 0), { answer: false, why: 'off' })
  assert.deepEqual(botMayAnswer({ platform: 'WEB', botState: 'HUMAN' }, S, 0), { answer: false, why: 'human' })
  assert.deepEqual(botMayAnswer({ platform: 'WEB', botState: 'BOT' }, S, 1_000_000), { answer: false, why: 'cap' })
  assert.deepEqual(botMayAnswer({ platform: 'WEB', botState: 'BOT' }, { ...S, dailyCapUsd: 0 }, 0), { answer: false, why: 'cap' })
  assert.deepEqual(botMayAnswer({ platform: 'WHATSAPP', botState: 'BOT' }, S, 0), { answer: false, why: 'off' })
  assert.deepEqual(botMayAnswer({ platform: 'MESSENGER', botState: 'BOT' }, S, 0), { answer: false, why: 'off' })
  assert.deepEqual(botMayAnswer({ platform: 'APP', botState: 'BOT' }, S, 999_999), { answer: true })
  assert.deepEqual(botMayAnswer({ platform: 'WEB', botState: 'BOT' }, S, 0), { answer: true })
})

test('botMayAnswer on WhatsApp needs the switch and a jid', () => {
  const W = { ...S, wa: true }
  assert.deepEqual(botMayAnswer({ platform: 'WHATSAPP', botState: 'BOT', waJid: 'x@s.whatsapp.net' }, W, 0), { answer: true })
  assert.deepEqual(botMayAnswer({ platform: 'WHATSAPP', botState: 'BOT', waJid: null }, W, 0), { answer: false, why: 'off' })
  assert.deepEqual(botMayAnswer({ platform: 'WHATSAPP', botState: 'BOT', waJid: 'x@s.whatsapp.net' }, S, 0), { answer: false, why: 'off' })
})

test('an opted-out chat is never answered, whatever else holds', () => {
  const W = { ...S, wa: true }
  const jid = 'x@s.whatsapp.net'
  assert.deepEqual(botMayAnswer({ platform: 'WHATSAPP', botState: 'BOT', waJid: jid, optedOut: true }, W, 0), { answer: false, why: 'off' })
  // Before human and cap: a cap would otherwise send the hand-over line to someone who said stop.
  assert.deepEqual(botMayAnswer({ platform: 'WHATSAPP', botState: 'BOT', waJid: jid, optedOut: true }, W, 9e9), { answer: false, why: 'off' })
  assert.deepEqual(botMayAnswer({ platform: 'WHATSAPP', botState: 'HUMAN', waJid: jid, optedOut: true }, W, 0), { answer: false, why: 'off' })
  assert.deepEqual(botMayAnswer({ platform: 'WHATSAPP', botState: 'BOT', waJid: jid, optedOut: false }, W, 0), { answer: true })
})

test('order of checks: off, human, cap', () => {
  assert.equal(botMayAnswer({ platform: 'APP', botState: 'HUMAN' }, { ...S, app: false }, 9e9).why, 'off')
  assert.equal(botMayAnswer({ platform: 'APP', botState: 'HUMAN' }, S, 9e9).why, 'human')
})

test('wantsPerson true', () => {
  for (const t of ['talk to a person', 'HUMAN please', 'agent', 'can I speak to staff', 'real person', 'manche sanga kura garna', 'staff sanga kura', 'मान्छे सँग कुरा'])
    assert.equal(wantsPerson(t), true, t)
})

test('wantsPerson false', () => {
  for (const t of ['personal fan price', 'human hair wig price', 'do you have agent orange poster', 'staff uniform'])
    assert.equal(wantsPerson(t), false, t)
})

test('handBackDue', () => {
  const now = new Date('2026-12-14T12:00:00Z')
  const old = new Date(now.getTime() - 7 * 3600_000)
  assert.equal(handBackDue({ botState: 'HUMAN', humanSince: old, lastMessageAt: old }, 6, now), true)
  assert.equal(handBackDue({ botState: 'HUMAN', humanSince: old, lastMessageAt: new Date(now.getTime() - 5 * 60_000) }, 6, now), false)
  assert.equal(handBackDue({ botState: 'BOT', humanSince: old, lastMessageAt: old }, 6, now), false)
  assert.equal(handBackDue({ botState: 'HUMAN', humanSince: null, lastMessageAt: old }, 6, now), false)
})

test('claimable', () => {
  const now = new Date('2026-12-14T12:00:00Z')
  const ago = (ms) => new Date(now.getTime() - ms)
  assert.equal(claimable({ botPendingAt: ago(1000), botRunAt: null }, now), true)
  assert.equal(claimable({ botPendingAt: ago(60000), botRunAt: ago(30_000) }, now), false)
  assert.equal(claimable({ botPendingAt: ago(100000), botRunAt: ago(91_000) }, now), true)
  assert.equal(claimable({ botPendingAt: null, botRunAt: null }, now), false)
})

test('nepalDay', () => {
  assert.equal(nepalDay(new Date('2026-12-14T18:30:00Z')), '2026-12-15')
  assert.equal(nepalDay(new Date('2026-12-14T18:10:00Z')), '2026-12-14')
})

test('costMicros', () => {
  const u = (o) => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, ...o })
  assert.equal(costMicros('claude-opus-5-5', u({ input: 1e6 })), 4_000_000)
  assert.equal(costMicros('claude-opus-5-5', u({ output: 1e6 })), 20_000_000)
  assert.equal(costMicros('claude-sonnet-5-5', u({ input: 1e6 })), 2_000_000)
  assert.equal(costMicros('claude-sonnet-5-5', u({ output: 1e6 })), 10_000_000)
  assert.equal(costMicros('claude-haiku-5-5', u({ input: 1e6 })), 100_000)
  assert.equal(costMicros('claude-haiku-5-5', u({ output: 1e6 })), 500_000)
  // Cache reads: 0.05x input on Opus 5.5 and Sonnet 5.5, 0.1x on Haiku 5.5 (claude-api shared/prompt-caching.md).
  assert.equal(costMicros('claude-opus-5-5', u({ cacheRead: 1e6 })), 200_000)
  assert.equal(costMicros('claude-sonnet-5-5', u({ cacheRead: 1e6 })), 100_000)
  assert.equal(costMicros('claude-haiku-5-5', u({ cacheRead: 1e6 })), 10_000)
  assert.equal(costMicros('mystery', u({ cacheRead: 1e6 })), 200_000)
  assert.equal(costMicros('claude-opus-5-5', u({ cacheWrite: 1e6 })), 5_000_000)
  assert.equal(costMicros('mystery', u({ input: 1e6 })), 4_000_000)
  assert.equal(costMicros('claude-haiku-5-5', u({ input: 1 })), 1)
})

test('wantsPerson does not over-match shopping questions', () => {
  for (const t of ['is this real human hair', 'please send staff uniform', 'real human hair wig', 'कुराकानी मान्छेहरु'])
    assert.equal(wantsPerson(t), false, t)
})

test('wantsPerson short polite requests', () => {
  for (const t of ['human please', 'a real person', 'staff please'])
    assert.equal(wantsPerson(t), true, t)
})

test('costMicros never returns NaN', () => {
  assert.equal(costMicros('constructor', { input: 1e6, output: 0, cacheRead: 0, cacheWrite: 0 }), 4_000_000)
  assert.equal(costMicros('toString', { input: 1e6, output: 0, cacheRead: 0, cacheWrite: 0 }), 4_000_000)
  const zeros = costMicros('claude-opus-5-5', { input: 1e6, output: 0, cacheRead: 0, cacheWrite: 0 })
  assert.equal(costMicros('claude-opus-5-5', { input: 1e6, output: 0, cacheRead: null, cacheWrite: undefined }), zeros)
  assert.equal(costMicros('claude-opus-5-5', { input: NaN, output: undefined, cacheRead: null, cacheWrite: 0 }), 0)
})

test('a run fits inside its claim', () => {
  assert.equal(RUN_BUDGET_MS, 75_000)
  assert.ok(RUN_BUDGET_MS < RUN_STALE_MS)
})

test('requestTimeout: remaining budget, capped at 45s, none under 5s', () => {
  const t0 = 1_000_000
  assert.equal(requestTimeout(t0 + 75_000, t0), 45_000)
  assert.equal(requestTimeout(t0 + 30_000, t0), 30_000)
  assert.equal(requestTimeout(t0 + 5_000, t0), 5_000)
  assert.equal(requestTimeout(t0 + 4_999, t0), null)
  assert.equal(requestTimeout(t0 - 1, t0), null)
})

test('price per million tokens, in US$, from the same table costMicros uses', async () => {
  const { pricePerMillion } = await import('./rules.ts')
  assert.deepEqual(pricePerMillion('claude-haiku-5-5'), { input: 0.1, output: 0.5 })
  assert.deepEqual(pricePerMillion('claude-sonnet-5-5'), { input: 2, output: 10 })
  assert.deepEqual(pricePerMillion('claude-opus-5-5'), { input: 4, output: 20 })
  assert.equal(pricePerMillion('gpt-4'), null)
  assert.equal(pricePerMillion('toString'), null)
  // A million output tokens on Haiku costs what the table says.
  assert.equal(costMicros('claude-haiku-5-5', { input: 0, output: 1e6, cacheRead: 0, cacheWrite: 0 }), 0.5 * 1e6)
})

test('shouldRetryCall: one retry for a timed-out, failed or busy call, inside the budget', async () => {
  const { shouldRetryCall, RETRY_WAIT_MS } = await import('./rules.ts')
  const ok = { retry: true, waitMs: RETRY_WAIT_MS }
  // Timeout and network failure: retried once.
  assert.deepEqual(shouldRetryCall({ kind: 'timeout', attempt: 1, msLeft: 30_000 }), ok)
  assert.deepEqual(shouldRetryCall({ kind: 'network', attempt: 1, msLeft: 30_000 }), ok)
  // 429 and 5xx (overloaded 529 included) are passing troubles too.
  assert.deepEqual(shouldRetryCall({ kind: 'http', status: 429, attempt: 1, msLeft: 30_000 }), ok)
  assert.deepEqual(shouldRetryCall({ kind: 'http', status: 500, attempt: 1, msLeft: 30_000 }), ok)
  assert.deepEqual(shouldRetryCall({ kind: 'http', status: 529, attempt: 1, msLeft: 30_000 }), ok)
  // Never a second retry.
  assert.deepEqual(shouldRetryCall({ kind: 'timeout', attempt: 2, msLeft: 30_000 }), { retry: false })
  assert.deepEqual(shouldRetryCall({ kind: 'network', attempt: 3, msLeft: 30_000 }), { retry: false })
  // Other 4xx: the same request would fail the same way.
  for (const status of [400, 401, 403, 404, 413, 422]) {
    assert.deepEqual(shouldRetryCall({ kind: 'http', status, attempt: 1, msLeft: 30_000 }), { retry: false }, String(status))
  }
  assert.deepEqual(shouldRetryCall({ kind: 'http', attempt: 1, msLeft: 30_000 }), { retry: false })
  // The run's own deadline and unknown errors are not retried.
  assert.deepEqual(shouldRetryCall({ kind: 'deadline', attempt: 1, msLeft: 30_000 }), { retry: false })
  assert.deepEqual(shouldRetryCall({ kind: 'other', attempt: 1, msLeft: 30_000 }), { retry: false })
})

test('shouldRetryCall: the retry must still get 5s of request after its wait', async () => {
  const { shouldRetryCall, RETRY_WAIT_MS } = await import('./rules.ts')
  assert.deepEqual(shouldRetryCall({ kind: 'timeout', attempt: 1, msLeft: 5_000 + RETRY_WAIT_MS }), { retry: true, waitMs: RETRY_WAIT_MS })
  assert.deepEqual(shouldRetryCall({ kind: 'timeout', attempt: 1, msLeft: 4_999 + RETRY_WAIT_MS }), { retry: false })
  assert.deepEqual(shouldRetryCall({ kind: 'network', attempt: 1, msLeft: 0 }), { retry: false })
  assert.deepEqual(shouldRetryCall({ kind: 'network', attempt: 1, msLeft: -10 }), { retry: false })
  // retry-after is honoured when it fits, and means no retry when it does not.
  assert.deepEqual(shouldRetryCall({ kind: 'http', status: 429, attempt: 1, msLeft: 30_000, retryAfterMs: 20_000 }), { retry: true, waitMs: 20_000 })
  assert.deepEqual(shouldRetryCall({ kind: 'http', status: 429, attempt: 1, msLeft: 30_000, retryAfterMs: 25_000 }), { retry: true, waitMs: 25_000 })
  assert.deepEqual(shouldRetryCall({ kind: 'http', status: 429, attempt: 1, msLeft: 30_000, retryAfterMs: 25_001 }), { retry: false })
  assert.deepEqual(shouldRetryCall({ kind: 'http', status: 503, attempt: 1, msLeft: 30_000, retryAfterMs: 60_000 }), { retry: false })
  // A zero or nonsense retry-after falls back to the normal short wait.
  assert.deepEqual(shouldRetryCall({ kind: 'http', status: 429, attempt: 1, msLeft: 30_000, retryAfterMs: 0 }), { retry: true, waitMs: 0 })
  assert.deepEqual(shouldRetryCall({ kind: 'http', status: 429, attempt: 1, msLeft: 30_000, retryAfterMs: null }), { retry: true, waitMs: RETRY_WAIT_MS })
  assert.deepEqual(shouldRetryCall({ kind: 'http', status: 429, attempt: 1, msLeft: 30_000, retryAfterMs: NaN }), { retry: true, waitMs: RETRY_WAIT_MS })
})

test('retryAfterMs: reads retry-after-ms, retry-after seconds or date', async () => {
  const { retryAfterMs } = await import('./rules.ts')
  const now = Date.parse('2026-12-14T10:00:00Z')
  assert.equal(retryAfterMs({ ms: '1500', after: '9' }, now), 1500)
  assert.equal(retryAfterMs({ ms: null, after: '3' }, now), 3000)
  assert.equal(retryAfterMs({ ms: null, after: '0.5' }, now), 500)
  assert.equal(retryAfterMs({ ms: null, after: 'Mon, 14 Dec 2026 10:00:04 GMT' }, now), 4000)
  assert.equal(retryAfterMs({ ms: null, after: 'Mon, 14 Dec 2026 09:59:00 GMT' }, now), 0)
  assert.equal(retryAfterMs({ ms: null, after: null }, now), null)
  assert.equal(retryAfterMs({ ms: 'x', after: 'soon' }, now), null)
  assert.equal(retryAfterMs({ ms: '-5', after: null }, now), null)
})
