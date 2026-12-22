# Chat Ordering Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A customer orders cash-on-delivery inside the chat (website, app, WhatsApp): the bot fills a draft, the server shows a summary, the customer sends `CONFIRM <code>`, the server places a normal order.

**Architecture:** The bot's three new tools only write `Conversation.draftOrder`. `recordIncomingResult` recognises `CONFIRM <code>` and calls `confirmDraft`, which claims the draft atomically, re-quotes, and calls the existing `/api/shipping/quote` and `/api/orders` `POST` handlers in-process. No checkout code is edited.

**Tech Stack:** Next.js 16 route handlers, Prisma 7 (`db push` on deploy), `node --test` for pure modules.

**Spec:** `docs/superpowers/specs/2026-12-22-chat-ordering-design.md`

## Global Constraints

- Ships off: `CHATBOT_ORDERS` default false. With it off, nothing below changes any behaviour.
- The model never places an order and never supplies a price, charge or total.
- COD only, house products only, at most 5 lines, at most 5 per line.
- `CHAT_ORDER_MAX_TOTAL` default 10000; `CHAT_ORDER_MAX_PER_DAY` default 2 (Nepal day).
- A summary is valid 15 minutes. A total that moved by Rs 1 or more is refused with a new summary.
- `src/app/api/orders/route.ts` and `src/app/api/shipping/quote/route.ts` are not edited.
- Pure modules (`*.test.mjs` targets) have no value imports with a `.ts` extension and no `@/` imports.
- Orders placed in chat carry `deliveryNote` starting `Ordered in chat`.

## Review Focus

- Double `CONFIRM` (two taps, WhatsApp redelivery): one order. Test: claim is one conditional SQL update; `canConfirm` refuses a claimed or placed draft (Task 1).
- `CONFIRM 4821` typed with the switch off, or with no draft: treated as an ordinary message / a plain "no order waiting" line, never an error (Task 4).
- Price or delivery changes between summary and confirm: refused, new summary (Task 1 `totalMoved`, Task 3).
- Customer text forging a summary or an order card: only server-written messages carry `meta.orderSummary`/`meta.order`; `chatMeta` keeps only a 4-digit code and a `/track` url (Task 2).
- A product with variants ordered without naming one: refused with the variant names (Task 3).

---

### Task 1: Draft rules (pure)

**Files:** Create `src/lib/chat-bot/order-draft.ts`, `src/lib/chat-bot/order-draft.test.mjs`. Modify `prisma/schema.prisma` (Conversation: `draftOrder Json? @map("draft_order")`).

**Produces:**
```ts
export const MAX_LINES = 5, MAX_QTY = 5, SUMMARY_TTL_MS = 15 * 60_000, CHAT_ORDER_NOTE = 'Ordered in chat'
export interface DraftLine { productId: string; variantId: string | null; slug: string; name: string; quantity: number }
export interface Shown { code: string; total: number; subtotal: number; delivery: number; discount: number; deliveryLabel: string; at: string }
export interface Draft { lines: DraftLine[]; name: string; phone: string; address: string; pick: string | null; shown: Shown | null; claimedAt: string | null; placedOrderId: string | null }
export function parseDraft(raw: unknown): Draft            // anything malformed becomes the empty draft
export function confirmCode(text: string): string | null   // /^\s*confirm\s+#?(\d{4})\s*$/i
export function newCode(rand?: () => number): string       // 1000-9999
export type Refusal = 'none' | 'code' | 'expired' | 'claimed' | 'placed' | 'max_total' | 'max_day'
export function canConfirm(d: Draft, code: string, now: Date, limits: { maxTotal: number; maxPerDay: number }, ordersToday: number): { ok: true } | { ok: false; why: Refusal }
export function totalMoved(shownTotal: number, freshTotal: number): boolean   // |diff| >= 1
export function pickOption<T extends { id: string; provider: string; finalCharge: number }>(options: T[]): T | null  // not 'pnd-express', not STORE_PICKUP; lowest finalCharge
export interface SummaryView { lines: { name: string; quantity: number; lineTotal: number }[]; subtotal: number; delivery: number; deliveryLabel: string; discount: number; total: number; name: string; phone: string; address: string; code: string }
export function summaryText(s: SummaryView): string        // ends "Reply CONFIRM <code> to place this order."
export function refusalText(why: Refusal, limits: { maxTotal: number; maxPerDay: number }): string
export function nepalDayStart(now: Date): Date             // UTC instant of 00:00 Nepal time (+05:45)
```

- [ ] Tests: `confirmCode('confirm 4821')==='4821'`, `' CONFIRM #4821 '` ok, `'confirm 48211'`, `'please confirm 4821'`, `'confirm'` null; `canConfirm` each refusal (no shown → none; other code → code; 16 min old → expired; claimedAt set → claimed; placedOrderId → placed; total 10001 with max 10000 → max_total; ordersToday 2 with max 2 → max_day; else ok); `totalMoved(775, 775.4)` false, `(775, 776)` true; `pickOption` skips express and pickup, null on empty; `parseDraft(null)` empty, drops lines with quantity 0 or over 5 and keeps at most 5; `summaryText` contains each line, `Rs 775`, `Cash on delivery`, `Reply CONFIRM 4821`; `nepalDayStart(2026-12-22T20:00Z)` is `2026-12-22T18:15:00Z`.
- [ ] Implement, run `node --test src/lib/chat-bot/order-draft.test.mjs`, commit.

### Task 2: Settings, meta, prompt, WhatsApp text

**Files:** Modify `src/lib/chat-bot/settings.ts` (+test), `admin-view.ts` (+test), `src/app/(admin)/admin/chat-bot/page.tsx`, `src/lib/app-chat.ts` (+test if one exists), `src/lib/chat-bot/turns.ts` (+test).

**Produces:** `BotSettings.orders: boolean`, `orderMaxTotal: number` (100-100000, default 10000), `orderMaxPerDay: number` (1-10, default 2); keys `CHATBOT_ORDERS`, `CHAT_ORDER_MAX_TOTAL`, `CHAT_ORDER_MAX_PER_DAY`. `MessageMeta.orderSummary?: { code: string }` (4 digits only), `MessageMeta.order?: { code: string; url: string }` (url must start `/track`). `systemPrompt(s, who)`: when `s.orders`, the line "You cannot place or change orders…" is replaced by the ordering rules: collect only what is missing; `set_order_items`, `set_delivery`, then `show_order_summary`; after it write one short line and no amounts (the shop system adds the summary); never say an order is placed; only COD; changes to a placed order go to a person.

- [ ] Tests for each, implement, run, commit.

### Task 3: Draft tools and confirm (server)

**Files:** Create `src/lib/chat-bot/order-draft-server.ts`. Modify `src/lib/chat-bot/tools.ts`, `loop.ts` (+test), `run.ts`.

**Produces:**
```ts
export async function setItems(conversationId: string, items: unknown): Promise<object>      // tool result
export async function setDelivery(conversationId: string, input: unknown, ctx: ToolCtx): Promise<object>
export async function buildSummary(conversationId: string): Promise<{ ok: true; view: SummaryView; token: string; items: {id,variantId,quantity}[] } | { ok: false; result: object }>
export async function showSummary(conversationId: string): Promise<object>   // stores shown; returns { ok, summary: SummaryView } or the refusal
export async function confirmDraft(conversationId: string, code: string): Promise<{ text: string; meta: MessageMeta | null; alert?: string }>
```
`botTools(opts?: { orders?: boolean })` adds `set_order_items`, `set_delivery`, `show_order_summary` only when `opts.orders`. In `converse`, a `show_order_summary` result with `ok: true` sets `orderSummary`; the returned text gets `\n\n` + `summaryText(view)` appended after `scrub`, and `meta.orderSummary = { code }`. A later `set_order_items`/`set_delivery` in the same run clears it.

`confirmDraft`: load draft → `canConfirm` (ordersToday = house orders with the draft phone or chat phone, note starts `Ordered in chat`, since `nepalDayStart`) → claim with one raw `UPDATE … SET draft_order = jsonb_set(draft_order,'{claimedAt}',…) WHERE id = $1 AND draft_order->'shown'->>'code' = $2 AND draft_order->>'claimedAt' IS NULL AND draft_order->>'placedOrderId' IS NULL` → `buildSummary` → `totalMoved` ⇒ release claim, store new `shown`, return new summary → call orders `POST` with `{ items, subtotal, quoteToken, paymentMethod: 'COD', name, phone, address, deliveryNote }` → 201: store `placedOrderId`, clear lines, return order card text + `meta.order`; 4xx/409/503: release claim, return its `error`; thrown or 5xx: keep claim, return "a person will check" + `alert`.

- [ ] loop tests: summary appended and meta set; cleared by a later `set_delivery`; tools absent when orders off (`botTools().length` unchanged).
- [ ] Implement, typecheck, run full suite, commit.

### Task 4: Confirm on every channel, and the buttons

**Files:** Modify `src/lib/chat-bot/incoming.ts`, `src/components/chat/ChatBubble.tsx`, `src/lib/chat-bot/senders.ts` only if needed.

In `recordIncomingResult`: when `settings.orders` and `confirmCode(m.text)` is not null, the message is stored with `noBot`, and after it is stored (only when `created`) `confirmDraft` runs and its answer is delivered with `deliver(conv, { sender: 'BOT', … })` (WhatsApp: inside `after()`), plus `alertStaff` when `alert` is set. `ChatBubble`: under a bot message with `meta.orderSummary`, buttons "Confirm order" (sends `CONFIRM <code>`) and "Change" (sends `Change my order`), shown only on the newest message; with `meta.order`, a "Track order" link.

- [ ] Typecheck, full suite, commit.

### Task 5: Review, deploy off, live test

- [ ] Fresh reviewer on the money path (`order-draft*.ts`, `incoming.ts` change). Fix findings.
- [ ] Push, wait for deploy, confirm `draft_order` column exists and the site answers with the switch off.
- [ ] With the owner's go-ahead only: switch on, place one test order per channel, cancel them.
