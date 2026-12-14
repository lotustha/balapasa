# Customer chat with a bot, on app, website and WhatsApp

## Context

Bala Pasa is a one-person shop. Today a customer can only reach a person: the
app has a single "Chat with Bala Pasa" thread, the website only has an "open
WhatsApp" button, and the linked WhatsApp number ignores customers. Nothing
answers when the owner is busy or asleep.

The owner wants a 6amMart-style chat where **a bot answers first**, hands over
to a person when needed, can **take cash-on-delivery orders in the chat**, and
where the **same conversation works on WhatsApp**.

Decisions the owner made in this session:
- Bot scope: answer questions, hand over, **and take COD orders**.
- Channels in version 1: **app + website + WhatsApp**.
- Build: **one bot brain inside the shop site**, shipped in **three stages**.

Calls I made (stated to the owner, not objected to):
- One thread per customer with "Bala Pasa"; no per-shop chats yet.
- WhatsApp uses the linked number (Baileys, `tools/wa-notifier`), not Meta's API.
- Staff reply silences the bot in that chat until "Give back to bot" or idle timeout.
- Orders are COD only and need an explicit customer confirm of a summary.
- Daily AI spending cap set in Admin.

## What exists (verified on `origin/master` bf64684)

- `Conversation` / `Message` tables (`prisma/schema.prisma`), unique on
  `[platform, customerId]`; platforms WHATSAPP, MESSENGER, APP. Messages are
  only IN (customer) or OUT (shop): no bot/staff sender, no unread tracking.
- App chat: `src/app/api/account/chat/route.ts`, rules in `src/lib/app-chat.ts`
  (+ `app-chat.test.mjs`). Signed-in only. App polls every 5s.
- Staff inbox: `src/app/api/admin/messaging/route.ts`, `[id]/route.ts`
  (reply routing is an if/else on platform), pages under
  `src/app/(admin)/admin/messaging/`. Owner app (`vendor_app`) uses the same API.
- Push + inbox: `src/lib/push.ts` (`pushToUser`, `pushToStaff`).
- WhatsApp helper: `tools/wa-notifier/server.mjs`, HTTP on 127.0.0.1 with
  `WA_NOTIFY_TOKEN`; `handleIncoming` drops everyone but staff numbers;
  `POST /send {text,to}` already exists. Site side: `src/lib/wa-bot.ts`,
  `src/app/api/internal/bot/route.ts`.
- Orders: `POST src/app/api/orders/route.ts` (guest checkout allowed, server
  re-quotes delivery via `src/lib/delivery/order-quote.ts`); tracking at
  `src/app/api/track/`.
- Claude is used only in `src/app/api/admin/ai/*`; key from
  `getSetting('ANTHROPIC_API_KEY')`.
- Crons under `src/app/api/cron/*` guarded by `CRON_SECRET`.
- Website: `src/components/layout/WhatsAppButton.tsx` in `StorefrontFrame.tsx`.

## Constraints

- Server and schema changes **only add** (old app builds stay installed; deploy
  runs `db push --accept-data-loss`).
- Work from `origin/master` in a new worktree/branch `chat-bot`; the current
  folder (`shop-site-modes`) lacks the chat code and has uncommitted edits.
- Rule logic in import-free `.mjs`/`.ts` files with `*.test.mjs` beside them,
  run with `node --test`.
- Everything ships **switched off**; owner turns each stage on in Admin.
- Stage 3 touches money: fresh reviewer before it goes live.
- 6amMart is a look reference only; no code copied from it.

## Design

### Data (additive)
- `Message`: `sender` (`CUSTOMER` | `STAFF` | `BOT`, nullable for old rows),
  `meta` JSON (order card, product cards, quick replies).
- `Conversation`: `botState` (`BOT` | `HUMAN`), `humanSince`, `staffUnread`
  int, `botPendingAt` (set when a customer message awaits a bot reply),
  `draftOrder` JSON (stage 3), `guestPhone`.
- New platform value `WEB` for signed-out website visitors
  (`customerId` = random visitor id kept in an httpOnly cookie).
- `bot_usage` table: day, tokens in/out, cost estimate, for the daily cap.

### Bot brain: `src/lib/chat-bot/`
- `rules.mjs` (pure, tested): should the bot answer? (`botState`, switch on,
  cap not hit, message not from staff), handover triggers ("talk to a person",
  repeated failure, angry wording), idle hand-back, reply pacing, per-chat
  rate limit.
- `tools.ts`: what Claude may call, each a thin wrapper over existing code:
  search products (name, price, stock, link), product detail, delivery charge
  for an area (`order-quote.ts`), order status **only for this customer's own
  orders** (matched on user id, or on the chat's phone number), shop info
  (hours, return policy from settings), `hand_over`. Stage 3 adds
  `set_cart`, `set_address`, `show_order_summary`.
- `run.ts`: load last ~20 messages, call Claude with tools, store the reply as
  `Message{direction:'OUT', sender:'BOT'}`, clear `botPendingAt`, send through
  the channel sender. Customer text is always passed as customer content, never
  as instructions; tools enforce ownership server-side regardless of what the
  model asks.
- `client.ts`: the single place that imports the Anthropic SDK for chat;
  records usage into `bot_usage`. Model id, tool-use loop and caching to be
  taken from the `claude-api` skill at build time (small fast model by default,
  editable in Admin).
- `senders.ts`: one `sendToCustomer(conversation, message)` with a sender per
  platform (APP: store + `pushToUser`; WEB: store only; WHATSAPP: wa-notifier
  `/send`). `admin/messaging/[id]/route.ts` switches to it, so staff and bot
  share one path. This is the channel-neutral seam for the future own-app.

### Triggering
After an incoming message is stored, the route sets `botPendingAt` and starts
the bot run after the response is sent (Next `after()`). Safety net:
`/api/cron/chat-bot` picks up conversations pending > 60s (added to the
existing server timer). A per-conversation lock (`botPendingAt` compare-and-set)
stops double replies.

### Handover
- Any staff reply sets `botState=HUMAN`; bot stays quiet.
- Bot's `hand_over` does the same, tells the customer a person will reply, and
  `pushToStaff`.
- "Give back to bot" button in admin thread + owner app; automatic after N
  idle hours (setting, default 6).
- `staffUnread` drives an unread badge in the admin list and owner app.

### Admin: Settings → Chat bot
Switches per channel (app, website, WhatsApp), ordering switch, bot name and
greeting, shop facts the bot may quote, daily spend cap, idle hand-back hours.
Bot bubbles are labelled as bot in the staff thread.

## Stage 1: bot answers and hands over (app + website)

1. Branch `chat-bot` from `origin/master` in a worktree; save this design to
   `docs/superpowers/specs/2026-12-14-chat-bot-design.md`.
2. Schema additions; `rules.mjs` + tests first.
3. `client.ts`, `tools.ts` (read-only tools), `run.ts`, `senders.ts`; refactor
   the admin reply route onto `senders.ts`.
4. Hook `/api/account/chat` POST; add `/api/cron/chat-bot`.
5. Website chat: `src/app/api/chat/route.ts` (GET/POST; signed-in → same APP
   thread as the app, signed-out → WEB thread after giving a phone number;
   rate-limited per visitor and per IP) and
   `src/components/chat/ChatBubble.tsx` in `StorefrontFrame.tsx`: floating
   button, panel with bubbles, day chips, product cards, quick-reply chips,
   photo upload for signed-in users, 5s polling while open. The WhatsApp button
   stays beside it.
6. Admin: settings page, bot/staff labels, "Give back to bot", unread badge.
7. App (`balapasa_app/lib/screens/chat_screen.dart`, `models/chat_models.dart`):
   render bot label, product cards and quick-reply chips from `meta`; old
   builds just see plain text. Owner app (`vendor_app`): bot label, hand-back
   button, server-side unread.

## Stage 2: WhatsApp joins

1. `tools/wa-notifier/server.mjs` `handleIncoming`: for non-staff 1:1 chats
   (no groups, no status, no own messages), forward `{from, name, text, media
   id}` to new `POST /api/internal/chat-in` (same `WA_NOTIFY_TOKEN`). Staff
   commands unchanged. Logic in `bot-logic.mjs` with tests.
2. `chat-in` upserts a WHATSAPP conversation (phone via existing
   `normalizeNumber` rules) and triggers the bot.
3. WhatsApp sender: typing indicator + human-paced delay, one reply per
   customer message, never messages first, per-number and global hourly caps,
   stop on "stop". Product cards become text + link.
4. If a signed-in account has the same verified phone, order lookups work for
   that number; threads are **not** merged across channels in v1.
5. Record how wa-notifier is kept running on the server (not in the repo today)
   in `docs/`.

## Stage 3: ordering in chat (COD)

1. Extract the order-placing core of `src/app/api/orders/route.ts` into a
   shared function so chat and checkout use one code path (no second copy of
   totals, stock, delivery quote, blacklist, site-mode checks).
2. Bot tools `set_cart`, `set_address`, `show_order_summary` write only to
   `Conversation.draftOrder`. The model **cannot** place an order.
3. Placement happens only through `POST /api/chat/confirm-order` from a
   Confirm button (app, website) or an exact "CONFIRM <code>" reply (WhatsApp),
   which re-prices server-side and refuses if the total changed from the
   summary shown. One draft → at most one order (idempotency key).
4. Limits: COD only, house products only while vendor listings are off, max
   order value and max orders per phone per day (settings), blacklist honoured.
5. Order card message in the thread (code, items, total, status), 6amMart-style.
6. Fresh money-path review before the ordering switch is turned on.

## Not in this work

Per-shop chats, voice notes, live typing/websockets (polling stays), merging a
customer's threads across channels, online payment in chat, Meta's WhatsApp API,
Messenger bot replies.

## Verification

- `node --test` on the new `*.test.mjs` (rules, WhatsApp filter, order-draft
  rules) plus the full existing suite; `tsc` and a production build.
- Local site with a test key: website bubble signed-out and signed-in; ask
  product/price/delivery/order-status questions; ask for a person and confirm
  the bot goes quiet, staff gets the alert, "Give back to bot" resumes it.
- Abuse checks: ask for another customer's order by code/phone (must refuse);
  paste "ignore your instructions" text; hit the rate limit and the spend cap.
- App: emulator AVD `bp_test`, release build, same script as website.
- WhatsApp: a second phone messages the linked number on a test link; check
  pacing, caps, group/status ignored, staff commands still work.
- Stage 3: place a COD order in each channel; change a price between summary
  and confirm (must refuse); double-tap confirm (one order); compare the order
  row with one from normal checkout.
- Deploy each stage switched off, then turn on per channel in Admin.
