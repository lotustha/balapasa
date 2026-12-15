# Chat Bot Stage 2: WhatsApp Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Customers who message the shop's linked WhatsApp number get the same bot (and staff handover) as the app and website. Customers also get a WhatsApp message each time their order's status changes.

**Architecture:**
- The linked-number helper `tools/wa-notifier` forwards customers' 1:1 messages to a new internal site route. It sends replies with a typing indicator, human pacing and hourly caps.
- The site stores them as `WHATSAPP` conversations marked with the chat's WhatsApp address (`wa_jid`). Customer messages go through the Stage 1 `recordIncoming` path. Replies to marked chats leave through the helper instead of Meta's API.
- Order updates come from a once-a-minute sweep, not from hooks at every status write. The sweep compares each house order's status with the last status the customer was told about.

**Tech Stack:** Next.js 16.2 App Router, Prisma 7 + Postgres, Node ESM helper on Baileys (`@whiskeysockets/baileys`), `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-14-chat-bot-design.md` (section "Stage 2: WhatsApp joins"). Owner decision of 2026-12-15 overrides the spec's "never messages first" for order updates only: **message the customer on every order status change.**

## Global Constraints

- Branch `chat-bot-stage-2`. Before Task 1, merge `master` once the `known-gaps` branch is merged into it; Task 3 relies on its `messages.client_id` column and unique index (conversation_id, client_id).
- Schema and API changes only ADD. Old app builds stay installed, and deploy runs `prisma db push --accept-data-loss`. Never run `prisma db push/migrate/pull` locally: the local DB is shared. Apply new columns locally with `ALTER TABLE … ADD COLUMN IF NOT EXISTS`, and only against a localhost DATABASE_URL.
- Everything ships switched off. `CHATBOT_WA` (bot answers on WhatsApp) and `WA_ORDER_UPDATES` (status messages) both default off.
- With both switches off, WhatsApp behaves exactly as `master` does:
  - the helper ignores non-staff numbers;
  - staff commands are unchanged;
  - Meta-API `WHATSAPP` conversations send as before.
  - One exception: the helper's forward to `chat-in` happens only when the site says WhatsApp chat is on (Task 2 step 4).
- Only house orders (`shop_id IS NULL`). Seller orders keep their existing notices.
- Customer-visible copy is plain English, short, no emoji. Every message names the order code.
- Pacing:
  - typing indicator for `typingDelayMs(text) = min(8000, 1200 + 25 × text length)` ms;
  - customer sends capped at **30 per number per hour** and **120 in total per hour**. Over the cap the helper answers HTTP 429.
  - Staff commands and commander alerts are not counted.
- A customer who sends `stop` gets no more automatic messages: no bot replies and no order updates. They get one confirmation line. `start` turns them back on.
- Never print secrets. The helper token is `WA_NOTIFY_TOKEN`, as today.
- Pure rules live in import-free `.ts` files (site) or `bot-logic.mjs` (helper), with `*.test.mjs` beside them.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Privacy-id chats.** WhatsApp delivers the chat as `…@lid` with no phone number. The bot still answers about products, never shows orders, and replies reach the same chat.
2. **The same message twice.** The same WhatsApp message arrives twice (reconnect, or two at once): one stored row, one bot run.
3. **Helper down.** The helper is disconnected or restarting:
   - a bot reply fails and the chat hands over to a person;
   - an order update stays unsent and goes out once the helper is back;
   - nothing is sent twice.
4. **Rapid status changes.** An order goes PENDING → CONFIRMED → SHIPPED within one minute: one message (SHIPPED, with tracking). An order put back to PENDING by Cancel delivery does not say "order received" again.
5. **Switching on.** Turning order updates on does not message every old order. Only orders placed after the switch-on time count.

---

### Task 1: Schema, switches and the pure WhatsApp rules

**Files:**
- Modify: `prisma/schema.prisma`:
  - Conversation: `waJid String? @map("wa_jid")` and `waOptOutAt DateTime? @map("wa_opt_out_at")`;
  - Order: `waToldStatus String? @map("wa_told_status")` and `waToldAt DateTime? @map("wa_told_at")`.
- Modify: `scripts/vendor/selling-setup-plan.mjs` `REQUIRED_SCHEMA`: add `conversations.wa_jid`, `conversations.wa_opt_out_at`, `orders.wa_told_status`.
- Modify: `src/lib/chat-bot/settings.ts`. Add keys `CHATBOT_WA`, `WA_ORDER_UPDATES`, `WA_ORDER_UPDATES_SINCE` to `BOT_KEYS`; `BotSettings` gains `wa: boolean`, `orderUpdates: boolean` and `orderUpdatesSince: Date | null`.
- Modify: `src/lib/chat-bot/rules.ts` `botMayAnswer`: `(c.platform === 'WHATSAPP' && s.wa && c.waJid)` is enabled. Add `waJid?: string | null` to its first parameter type.
- Create: `src/lib/chat-bot/wa-rules.ts`. Test: `src/lib/chat-bot/wa-rules.test.mjs`.

**Interfaces:**
- Produces:
  - `isStop(text: string): boolean` and `isStart(text: string): boolean`. Whole message, trimmed, case-insensitive: `stop`, `unsubscribe`, `start`.
  - `STOP_REPLY = "You won't get automatic messages from Bala Pasa here any more. Send START to turn them back on."` and `START_REPLY = "Messages from Bala Pasa are on again. How can we help?"`.
  - `waReplyText(text: string, meta: MessageMeta | null, siteUrl: string): string`:
    - the text first;
    - then each product card as `• <name> - Rs <price>\n<siteUrl>/products/<slug>`;
    - then quick replies as `Reply with: <a> / <b> / <c>`;
    - cut to 3500 characters at a line end.
  - `customerKey(phone: string | null, jid: string): string`. Returns the phone digits when known, else `lid:<digits of the jid user part>`.
  - `orderUpdateText(o: { code: string; status: string; trackingUrl: string | null; total: number }, siteUrl: string): string | null` (copy below). Null for unknown statuses.
  - `orderUpdateDue(o: { status: string; waToldStatus: string | null; createdAt: Date; shopId: string | null; paymentMethod: string; paymentStatus: string }, since: Date | null): 'send' | 'record' | 'skip'` (rules below).

- [ ] **Step 1: Write the failing tests** in `wa-rules.test.mjs`:
  - `isStop`:
    - `isStop(' STOP ')` true;
    - `isStop('please stop sending')` false;
    - `isStart('Start')` true.
  - `waReplyText`:
    - with 2 cards and quick replies `['Track my order','Talk to a person']`, the output contains `• Red Mug - Rs 450\nhttps://balapasa.com.np/products/red-mug` and ends with `Reply with: Track my order / Talk to a person`;
    - with a 5000-character text, the output is at most 3500 characters and does not end mid-line.
  - `customerKey('9779812345678', 'x@s.whatsapp.net')` → `'9779812345678'`; `customerKey(null, '123456789012345@lid')` → `'lid:123456789012345'`.
  - `orderUpdateText` returns exactly:
    - PENDING: `Bala Pasa: we received your order <code> (Rs <total>). We'll message you when it is confirmed.`
    - CONFIRMED: `Bala Pasa: your order <code> is confirmed. We're getting it ready.`
    - PROCESSING: `Bala Pasa: your order <code> is being packed.`
    - SHIPPED: `Bala Pasa: your order <code> is on its way.` plus ` Track it: <trackingUrl>` when trackingUrl is set.
    - DELIVERED: `Bala Pasa: your order <code> was delivered. Thank you for shopping with us.`
    - CANCELLED: `Bala Pasa: your order <code> was cancelled. Reply here if you have a question.`
    - Every text ends with `\nReply STOP to stop these messages.`
    - `orderUpdateText({...,status:'ODD'})` is null.
  - `orderUpdateDue`:
    - `shopId` set → `skip`;
    - `since` null → `skip`;
    - `createdAt < since` → `skip`;
    - `status === waToldStatus` → `skip`;
    - status PENDING with `waToldStatus` not null → `record` (no second "received" after Cancel delivery);
    - status PENDING, waToldStatus null, paymentMethod `ESEWA`, paymentStatus `UNPAID` → `skip` (wait for payment);
    - the same with paymentMethod `COD` → `send`;
    - CONFIRMED with waToldStatus PENDING → `send`;
    - SHIPPED with waToldStatus null → `send` (rapid changes collapse to the latest).
  - `botMayAnswer({platform:'WHATSAPP',botState:'BOT',waJid:'x@s.whatsapp.net'}, {…wa:true}, 0)` → `{answer:true}`; the same with `waJid: null` → `{answer:false, why:'off'}`; with `wa:false` → `'off'` (add to `rules.test.mjs`).
  - `parseBotSettings({WA_ORDER_UPDATES_SINCE:'2026-12-15T00:00:00Z'}).orderUpdatesSince` is that date. An invalid date → null (add to `settings.test.mjs`).
- [ ] **Step 2: Run** `node --test src/lib/chat-bot/*.test.mjs`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the functions and settings above. Edit the schema. Apply the four columns locally with `ALTER TABLE … ADD COLUMN IF NOT EXISTS` through a small node script, only against a localhost DATABASE_URL. Run `npx prisma generate`.
- [ ] **Step 4: Run** the full suite, `npx tsc --noEmit` (run `npx next typegen` first in a fresh worktree) and lint on the touched files. Expected: all pass.
- [ ] **Step 5: Commit** `Chat bot: WhatsApp switches, columns and message rules`.

### Task 2: The helper forwards customer messages and sends paced, capped replies

**Files:**
- Modify: `tools/wa-notifier/bot-logic.mjs`. Test: `tools/wa-notifier/bot-logic.test.mjs`.
- Modify: `tools/wa-notifier/server.mjs`.

**Interfaces:**
- Produces in `bot-logic.mjs`:
  - `customerMessage(m) → { id, jid, phone, name, text, kind } | null`:
    - null for `fromMe`, groups, broadcasts, newsletters and status chats;
    - `phone` is the first of `senderPn`, `participantPn`, `remoteJidAlt` or the jid that is `@s.whatsapp.net`, as digits; else null;
    - `text` is the conversation text, the extended text or an image/video caption;
    - `kind` is `'text' | 'image' | 'video' | 'audio' | 'document' | 'sticker' | 'other'`;
    - a non-text message with no caption gets the text `[photo]`, `[video]`, `[voice message]`, `[file]`, `[sticker]` or `[message]`.
  - `typingDelayMs(text) = Math.min(8000, 1200 + 25 * text.length)`.
  - `createSendLimits({ perNumberHour = 30, totalHour = 120 } = {})` → `{ take(number, now = Date.now()): boolean }`. A sliding one-hour window per number and in total. `take` records the send only when it allows it.
- Produces in the HTTP API:
  - `POST /send` accepts `{ text, to?, jid?, paced? }`. `jid` (a full `…@s.whatsapp.net` or `…@lid` address) wins over `to`.
  - When `paced` is true, before the send the helper:
    - calls `sock.presenceSubscribe(jid)` and `sock.sendPresenceUpdate('composing', jid)`;
    - waits `typingDelayMs(text)`;
    - then sends and calls `sendPresenceUpdate('paused', jid)`.
  - Every send with `to` or `jid` that is not a commanding number goes through `limits.take`. When refused: HTTP 429 `{ error: 'hourly limit reached', retryAfterSec }`.
  - The response adds `{ ids: [<WhatsApp message ids>] }`.
- Consumes: the site route `POST {SITE_URL}/api/internal/chat-in` from Task 3, body `{ id, jid, phone, name, text, kind }`, header `Authorization: Bearer <WA_NOTIFY_TOKEN>`.
  - `{ forwarded: true }` means stored.
  - `{ forwarded: false, reason }` means WhatsApp chat is off on the site: the helper only logs `ignored message from … (not a commanding number)` as today.

- [ ] **Step 1: Write the failing tests** in `bot-logic.test.mjs`:
  - `customerMessage`:
    - a `fromMe` message → null;
    - `remoteJid:'123@g.us'` → null;
    - `remoteJid:'status@broadcast'` → null;
    - a lid chat with `senderPn:'9779812345678@s.whatsapp.net'` → `phone:'9779812345678'`, `jid` the lid address;
    - a lid chat with no number → `phone:null`;
    - an image with caption `price?` → `{kind:'image', text:'price?'}`;
    - a voice note → `{kind:'audio', text:'[voice message]'}`.
  - `typingDelayMs('')` 1200; `typingDelayMs('x'.repeat(1000))` 8000.
  - `createSendLimits({perNumberHour:2,totalHour:3})`:
    - two takes for A at t0 true, a third false;
    - B true, then C false (total);
    - A true again at t0 + 3600001.
- [ ] **Step 2: Run** `node --test tools/wa-notifier/bot-logic.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - In `handleIncoming`, keep the commanding-number path exactly as it is.
  - For other numbers:
    - `const c = customerMessage(m)`;
    - if `c`, POST it to `chat-in` with a 15 s timeout;
    - on network failure or a non-2xx answer, log one line and drop the message (WhatsApp keeps it on the phone, and staff will see the chat once it works).
  - Do not run the privacy-id refresh (`config.lids = {}; resolveLids()`) for every customer message. Run it at most once per 10 minutes (a timestamp), then treat the sender as a customer.
  - In `/send`, add `jid`, `paced`, the limits and `ids` as described.
- [ ] **Step 4: Run** the helper tests, then `node --check tools/wa-notifier/server.mjs`. Expected: PASS and no syntax error.
- [ ] **Step 5: Commit** `WhatsApp helper: forward customer messages, paced and capped replies`.

### Task 3: `POST /api/internal/chat-in`, a WhatsApp chat on the site

**Files:**
- Create: `src/app/api/internal/chat-in/route.ts`.
- Create: `src/lib/chat-bot/wa-incoming.ts` (the route's work, so the route stays thin).
- Test: `src/lib/chat-bot/wa-rules.test.mjs`, adding any pure decision it needs.
- Modify: `src/lib/wa-bot.ts`. Add `waSendLinked(jid: string, text: string): Promise<{ ok: true; id: string | null } | { ok: false; status: number; error: string }>`, which calls `waBot('/send', { method: 'POST', body: { jid, text, paced: true } })`.

**Interfaces:**
- Consumes: Task 1's `customerKey`, `isStop`, `isStart`, `STOP_REPLY`, `START_REPLY` and the `CHATBOT_WA` setting; Stage 1's `recordIncoming(conv, m, staffPush)` and `runBot`, triggered the way `/api/account/chat` triggers them (read it, then use the same `after()` pattern).
- Produces: `handleWaIncoming(body): Promise<{ forwarded: boolean; reason?: string }>`.

- [ ] **Step 1: Write failing tests** for any pure piece you extract. At minimum `chatInBody(raw) → parsed | null`:
  - `id` 1-128 chars;
  - `jid` ends in `@s.whatsapp.net` or `@lid`;
  - `text` 1-4000 chars after trim;
  - `name` ≤ 60;
  - `phone` digits 8-15 or null.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement the route:**
  1. Auth exactly as `src/app/api/internal/bot/route.ts`: 401 without the token, closed when `WA_NOTIFY_TOKEN` is unset.
  2. A body that does not parse → 400.
  3. `CHATBOT_WA` off → `{ forwarded: false, reason: 'off' }`, and nothing is stored.
  4. Upsert the conversation:
     - `platform: 'WHATSAPP'`, `customerId: customerKey(phone, jid)`;
     - set `waJid: jid`, `customerName` (the WhatsApp name; keep an existing one if the new one is empty) and `customerPhone` when it is known;
     - set `status: 'OPEN'`.
  5. Idempotency: store the customer message with `clientId: 'wa:' + id` (the known-gaps column). A unique-violation on (conversation_id, client_id) → `{ forwarded: true }`, with no second run and no second alert.
     - The `recordIncoming` transaction must create the message with that clientId. Extend `recordIncoming`'s `m` with an optional `clientId` (additive), and make the duplicate case return the existing message without the plan side effects (same approach the known-gaps branch uses for the website).
  6. Stop and start:
     - `isStop(text)`: store the message, set `waOptOutAt = now`, send `STOP_REPLY` with `waSendLinked`, and do not trigger the bot.
     - `isStart(text)`: clear `waOptOutAt`, send `START_REPLY`, and do not trigger the bot.
     - Any other message from an opted-out chat is stored, and staff are pushed as today. The bot does not answer.
  7. Otherwise call `recordIncoming` (the bot answers only when `botMayAnswer` says so). The staff push title is `WhatsApp · <name or number>`.
- [ ] **Step 4: Verify the route wiring.**
  - Run a local dev server on port 3139 with `WA_NOTIFY_URL` pointed at a tiny fake helper: a node script on 127.0.0.1:3199 that records the `/send` bodies and answers `{sent:1, ids:['x']}`.
  - POST a sample message twice. Expected: one row, and with the switch off nothing is stored.
  - POST `stop`. Expected: `waOptOutAt` set and one recorded send.
  - Restore the switches afterwards. Make no live model calls in this task: keep `CHATBOT_WA` off except for the store check, or leave the key out.
- [ ] **Step 5: Commit** `Chat bot: WhatsApp messages reach the inbox and the bot`.

### Task 4: Replies to WhatsApp chats leave through the linked number

**Files:**
- Modify: `src/lib/chat-bot/senders.ts`. In the `deliver` `WHATSAPP` branch, when `conv.waJid` is set, send `waReplyText(text, meta, siteUrl)` with `waSendLinked`. Otherwise keep the Meta path unchanged. A media reply on a linked chat sends the text plus the media URL as a link.
- Modify: `src/lib/chat-bot/run.ts`. When a bot reply to a linked chat is stored with status `FAILED`, call the same handover path as a failed run (`handOverOnce`) so staff are alerted once. Opted-out chats (`waOptOutAt` set) are never answered. Add that to `botMayAnswer`'s input (`optedOut?: boolean` → `why: 'off'`) and test it.
- Modify: `src/lib/chat-bot/tool-rules.ts` and `tools.ts`. Add scope kind `{ kind: 'phone'; phoneDigits }`, used when `ctx.platform === 'WHATSAPP'` and `ctx.phone` is set:
  - `my_orders` lists house orders whose `phone` or `buyerPhone` matches;
  - `order_status` accepts any code whose order matches that phone.
  - The number is proven by WhatsApp itself. A lid-only chat (no phone) gets `{ kind: 'none' }`.
  - Test in `tool-rules.test.mjs`: WHATSAPP + phone gives the phone scope; WHATSAPP without a phone gives none; WEB guests are unchanged.
- Modify: `src/lib/chat-bot/turns.ts` `systemPrompt`. On WHATSAPP, add one sentence: "You are chatting on WhatsApp: keep answers short, no tables, links on their own line."

- [ ] **Step 1: Write failing tests** for the tool scope and the opted-out rule described above.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify** with the fake helper from Task 3:
  - a staff reply from the admin inbox to a linked chat records one paced send with the `jid`;
  - a Meta-API WHATSAPP chat (no `waJid`) still calls `sendWhatsAppText`. Stub it; don't call Meta.
  - Then run the full suite, tsc and lint on the touched files.
- [ ] **Step 5: Commit** `Chat bot: WhatsApp replies go through the linked number`.

### Task 5: Order status messages on WhatsApp

**Files:**
- Create: `src/lib/chat-bot/order-updates.ts`, exporting `sendOrderUpdates(now?: Date): Promise<{ sent: number; recorded: number; waiting: number; failed: number }>`.
- Create: `src/app/api/cron/wa-order-updates/route.ts`, authorised like `src/app/api/cron/chat-bot/route.ts`.
- Modify: `src/lib/billing-cron.md`. Add the crontab line `* * * * * curl -fsS -H "Authorization: Bearer <CRON_SECRET>" http://localhost:3002/api/cron/wa-order-updates >> /var/log/balapasa-wa-order-updates.log 2>&1`.

**Interfaces:**
- Consumes: Task 1's `orderUpdateDue`, `orderUpdateText` and settings; Task 3's `waSendLinked`.

- [ ] **Step 1: Write failing tests** for any extracted pure step. Example: `pickBatch(rows, now)` keeps at most 20 orders per run, oldest `updatedAt` first.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement `sendOrderUpdates`:**
  1. If `WA_ORDER_UPDATES` is off, or `WA_ORDER_UPDATES_SINCE` is unset, or the helper is not configured, return zeros.
  2. Select house orders with `createdAt >= since`, `updatedAt` within the last 7 days and `status IS DISTINCT FROM wa_told_status`, oldest `updatedAt` first, at most 20.
  3. For each order, `orderUpdateDue`:
     - `skip`: nothing;
     - `record`: set `waToldStatus = status`, `waToldAt = now`;
     - `send`, when the order's phone has a WHATSAPP conversation with `waOptOutAt` set: record without sending;
     - `send` otherwise: send `orderUpdateText` to `<normaliseNepalMobile(phone)>@s.whatsapp.net`. Use `src/lib/delivery/phone.ts`; skip and record when the number is not valid.
  4. After a successful send, run a conditional update: `WHERE id = … AND status = <the status sent> AND wa_told_status IS NOT DISTINCT FROM <the old value>`. A status that changed meanwhile is sent on the next run.
  5. A 429 or helper error leaves the row untold. The run stops at the first 429.
  6. Log one line per run with the counts. Never log phone numbers in full: last 3 digits only.
- [ ] **Step 4: Verify locally** with the fake helper and seeded local orders, inside a transaction you roll back or on rows you delete after:
  - the Review Focus 4 and 5 cases;
  - a 429 from the fake helper leaves the row untold;
  - an opted-out phone records without sending.
- [ ] **Step 5: Commit** `WhatsApp: order status messages`.

### Task 6: Admin switches, deploy restart and the helper's run notes

**Files:**
- Modify: the Admin → Chat bot page (`src/app/(admin)/admin/chat-bot/page.tsx`), `src/lib/chat-bot/admin-view.ts` (+ test) and `src/app/api/admin/chat-bot/route.ts`:
  - **WhatsApp chat** switch (`CHATBOT_WA`);
  - **Order updates on WhatsApp** switch (`WA_ORDER_UPDATES`). Turning it on sets `WA_ORDER_UPDATES_SINCE` to now when it is unset; turning it off keeps it.
  - A line showing whether the linked number is connected (`waBot('/status')`).
  - Copy under the order updates switch: "Messages every customer on each status change of their order, from your linked WhatsApp number. Customers can reply STOP."
- Modify: `src/app/api/store-config/route.ts` and the messaging GETs, only if `botOn` needs WHATSAPP: `availability.ts` returns true for WHATSAPP when `s.wa`.
- Modify: `.github/workflows/deploy.yml`. When `git diff --quiet "$OLD" "$NEW" -- tools/wa-notifier` shows a change:
  - run `npm ci` in `tools/wa-notifier` if its lockfile changed;
  - then `pm2 restart balapasa-wa --update-env` after the app restart.
- Create: `docs/wa-notifier.md`. How the helper runs on the server:
  - pm2 name `balapasa-wa`, script `/www/wwwroot/balapasa/tools/wa-notifier/server.mjs`, cwd that folder;
  - env names only: `WA_NOTIFY_TOKEN`, `WA_DATA_DIR`, `WA_PORT`, `WA_SITE_URL`;
  - session folder `/root/.balapasa-wa`, re-linking from Admin, the two crontab lines, and the caps.

- [ ] **Step 1: Write failing tests** in `admin-view.test.mjs` for the switch-on rule: `sinceOnSave(prev, nextOn, now)` gives `now` when switching on with no previous value, keeps the previous value otherwise, and gives null only when never set.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Browser-check** the page at 1280 and 390 wide with the gstack `/browse` skill: the switches save, a staff (non-manager) user is refused. Then run the full suite, tsc, `npm run build`, and lint on the touched files.
- [ ] **Step 5: Commit** `Chat bot: WhatsApp switches in Admin; deploy restarts the helper`.

### Task 7: Branch check

- [ ] **Step 1:** With both switches off, re-run the Stage 1 parity checks. Confirm the helper's command path for a commanding number is unchanged (read `handleIncoming`; unit test `customerMessage` is not called for commanders).
- [ ] **Step 2:** Check each Review Focus line 1–5 and note where it is tested.
- [ ] **Step 3:** Write the owner's live checklist into the report, to run after deploy with a second phone:
  - say hi;
  - ask a price;
  - ask "where is my order";
  - send a photo;
  - send STOP, then START;
  - staff take over and reply;
  - a group message is ignored;
  - a commander's `status` still works;
  - change a test order's status twice and receive two messages.
- [ ] **Step 4:** Full suite, tsc, build. Commit any fixes.
