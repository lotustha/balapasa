# Website chat: details first and WhatsApp hand-off — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The website chat starts with name, mobile and address. A customer on WhatsApp can link the chat to
their WhatsApp thread by sending a `Verify BP-XXXXXX` message. After that, one shared thread is shown on the
website and answered on WhatsApp. The floating WhatsApp button is hidden while the chat bubble shows.

**Architecture:**
- **Conversation columns.** New nullable columns on `conversations` hold:
  - the address,
  - a one-use link code with its expiry,
  - a pointer (`linkedToId`) from a `WEB`/`APP` thread to the customer's `WHATSAPP` thread.
- **Routes follow the pointer.** `/api/chat` and `/api/account/chat` resolve that pointer while it is fresh
  (30 days after the shared thread's last message), so the bubble reads and writes the WhatsApp thread.
- **Linking happens on the WhatsApp side.** The helper already forwards every customer message to
  `handleWaIncoming`. A Verify message is matched there by code and sender number, and the link is made.
- **Pure rules live in `src/lib/chat-link.ts`** (node:test), and database work lives in
  `src/lib/chat-link-server.ts`.

**Tech Stack:** Next.js 16.2.4 App Router, React 19, Prisma 7 (Postgres), node:test `.test.mjs` importing
`.ts`, tools/wa-notifier (Baileys 7.2.4).

**Spec:** `docs/superpowers/specs/2026-12-21-web-chat-whatsapp-handoff-design.md`

## Global Constraints

- **Code format.** A link code is `BP-` plus 6 characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`. It is
  one-use, tied to one `WEB`/`APP` conversation, and valid 15 minutes. The Verify message is
  `Verify BP-XXXXXX`, matched case-insensitively with surrounding spaces ignored.
- **Link lifetime.** A link lasts 30 days after the linked `WHATSAPP` thread's `lastMessageAt`. The guest's
  "Start a new chat" ends it for that browser at once (the cookie goes).
- **Name** is trimmed and capped at 60 characters. **Address** is trimmed and capped at 200 characters. Both are
  required, and the address must have at least 3 characters. **Phone** goes through `normaliseNepalMobile`
  (10 digits `9[78]XXXXXXXX`).
- **When the WhatsApp offer shows.** It is offered only when all three hold:
  - `waChatInMode(await loadBotSettings()) === 'bot'`,
  - `/status` of the helper says `connected: true`,
  - `waLookup(phone)` says `onWhatsApp: true`.
  Any failure means no offer, never an error to the customer.
- **The offer URL** is `https://wa.me/<helper status .me digits>?text=Verify%20BP-XXXXXX`. It uses the
  linked bot account's own number, never the `WHATSAPP_NUMBER` setting.
- **Never block chatting on WhatsApp.** A filled form always opens the website chat. The offer is optional.
- **Verify counts as START.** It clears `waOptOutAt`. On a `HUMAN` thread the link is made but no bot
  confirmation is sent. A `CLOSED` thread is reopened (`status: 'OPEN'`).
- **Copy, used verbatim:**
  - linked confirmation: `Linked. Your website chat now continues here. How can we help?`
  - no-match reply: `That code didn't work. Please carry on chatting on the website.`
  - bubble banner after link: `Linked to your WhatsApp. Replies go there and show here too.`
  - offer text: `Chat with us on WhatsApp instead?`
  - button: `Continue on WhatsApp`
  - under the button: `Or just keep typing here.`
- **Floating button.** The WhatsApp button is hidden exactly when the chat bubble shows: same
  `showChat(config, pathname)` from `src/components/chat/chat-view.ts`. The other WhatsApp links (product
  page, contact page) are unchanged.
- **Commit trailer:** `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`
- **Next.js 16:** read `node_modules/next/dist/docs/` before writing route code. `params` are Promises.
- **Tests:** full suite with
  `node --test "src/**/*.test.mjs" "scripts/**/*.test.mjs" "tools/**/*.test.mjs"`, run from the worktree
  root. Lint is `npx eslint <files>`. Type check is `npx tsc --noEmit`, where one known error remains in
  `src/lib/chat-bot/client.ts(93,94)`.

## Review Focus

1. **Someone else's code or number:** a Verify message from a number other than the form's must not link.
   It must also say nothing about whose chat it was. (Task 3 test `refuses a code from another number`.)
2. **Sender with no phone:** a Verify message arriving with only a privacy id and no `phone` gets the
   no-match reply and makes no link. (Task 3 test `no phone means no link`.)
3. **Expired or reused code:** a second use or one after 15 minutes does nothing. (Task 1 tests
   `code expires after 15 minutes` and Task 3 `code is single use`.)
4. **Stale link:** 30 days after the shared thread's last message, the bubble shows the details form
   again instead of the old thread. (Task 1 test `link ends 30 days after last message`.)
5. **Helper down mid-flow:** offer lookup failures (status 503, timeout) give `whatsapp: null` and the
   chat still opens. (Task 2 test `offer is null when the helper fails`.)

---

### Task 1: Columns and pure link rules

**Files:**
- Modify: `prisma/schema.prisma` (model `Conversation`)
- Create: `src/lib/chat-link.ts`
- Test: `src/lib/chat-link.test.mjs`

**Interfaces:**
- Produces, in `Conversation`:
  - `customerAddress String? @map("customer_address")`
  - `linkCode String? @unique @map("link_code")`
  - `linkCodeExpiresAt DateTime? @map("link_code_expires_at")`
  - `linkedToId String? @map("linked_to_id")`, with an `@@index([linkedToId])`
- Produces, in `src/lib/chat-link.ts` (pure, no runtime imports):
  - `LINK_CODE_TTL_MS = 15 * 60_000`
  - `LINK_TTL_MS = 30 * 24 * 60 * 60_000`
  - `NAME_MAX = 60`
  - `ADDRESS_MAX = 200`
  - `newLinkCode(bytes: Uint8Array): string`: 6 bytes in, `BP-` plus 6 alphabet characters, each `alphabet[b % 32]`.
  - `parseVerify(text: string): string | null`: the upper-cased code, or null.
  - `verifyText(code: string): string`: `Verify ${code}`.
  - `waMeUrl(botDigits: string, code: string): string`
  - `codeUsable(expiresAt: Date | null, now: Date): boolean`
  - `linkFresh(sharedLastMessageAt: Date | null, now: Date): boolean`: false for null.
  - `chatDetails(raw: unknown, normalise: (s: string) => string | null): { ok: true; name: string; phone: string; address: string } | { ok: false; error: string }`
    - Errors, verbatim: `Enter your name`, `Enter your mobile number (98XXXXXXXX)`,
      `Enter your address (area, city)`.
  - `sameMobile(formPhone10: string | null, waDigits: string | null): boolean`
    - Compares `977${formPhone10}` with the WhatsApp digits. False when either is missing.

- [ ] **Step 1: Write the failing tests** in `src/lib/chat-link.test.mjs`:

```js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { newLinkCode, parseVerify, verifyText, waMeUrl, codeUsable, linkFresh, chatDetails, sameMobile } from './chat-link.ts'
const norm = (s) => (/^9[78]\d{8}$/.test(s) ? s : null)

test('newLinkCode makes BP- plus 6 safe characters', () => {
  const c = newLinkCode(new Uint8Array([0, 1, 31, 32, 255, 100]))
  assert.match(c, /^BP-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/)
  assert.equal(c, 'BP-AB9A9E')
})
test('parseVerify reads the code in any case and spacing', () => {
  assert.equal(parseVerify('  verify   bp-ab9a9e '), 'BP-AB9A9E')
  assert.equal(parseVerify('Verify BP-AB9A9E please'), null)
  assert.equal(parseVerify('BP-AB9A9E'), null)
  assert.equal(parseVerify('Verify BP-AB9A9'), null)
})
test('verifyText and waMeUrl', () => {
  assert.equal(verifyText('BP-AB9A9E'), 'Verify BP-AB9A9E')
  assert.equal(waMeUrl('9779765346535', 'BP-AB9A9E'), 'https://wa.me/9779765346535?text=Verify%20BP-AB9A9E')
})
test('code expires after 15 minutes', () => {
  const now = new Date('2026-12-21T10:00:00Z')
  assert.equal(codeUsable(new Date('2026-12-21T10:00:01Z'), now), true)
  assert.equal(codeUsable(new Date('2026-12-21T10:00:00Z'), now), false)
  assert.equal(codeUsable(null, now), false)
})
test('link ends 30 days after last message', () => {
  const now = new Date('2026-12-31T00:00:00Z')
  assert.equal(linkFresh(new Date('2026-12-01T00:00:01Z'), now), true)
  assert.equal(linkFresh(new Date('2026-12-01T00:00:00Z'), now), false)
  assert.equal(linkFresh(null, now), false)
})
test('chatDetails trims, caps and checks', () => {
  assert.deepEqual(chatDetails({ name: ' Ram ', phone: '9812345678', address: ' Lakeside, Pokhara ' }, norm),
    { ok: true, name: 'Ram', phone: '9812345678', address: 'Lakeside, Pokhara' })
  assert.equal(chatDetails({ name: 'x'.repeat(80), phone: '9812345678', address: 'abc' }, norm).name.length, 60)
  assert.equal(chatDetails({ name: 'R', phone: '9812345678', address: 'a'.repeat(300) }, norm).address.length, 200)
  assert.deepEqual(chatDetails({ name: '', phone: '9812345678', address: 'abc' }, norm), { ok: false, error: 'Enter your name' })
  assert.deepEqual(chatDetails({ name: 'R', phone: '12', address: 'abc' }, norm), { ok: false, error: 'Enter your mobile number (98XXXXXXXX)' })
  assert.deepEqual(chatDetails({ name: 'R', phone: '9812345678', address: 'ab' }, norm), { ok: false, error: 'Enter your address (area, city)' })
  assert.equal(chatDetails(null, norm).ok, false)
})
test('sameMobile matches the 977 form only', () => {
  assert.equal(sameMobile('9843742374', '9779843742374'), true)
  assert.equal(sameMobile('9843742374', '9779843742375'), false)
  assert.equal(sameMobile(null, '9779843742374'), false)
  assert.equal(sameMobile('9843742374', null), false)
})
```

- [ ] **Step 2: Run** `node --test src/lib/chat-link.test.mjs`. Expect FAIL (module missing).
- [ ] **Step 3: Implement `src/lib/chat-link.ts`, and add the four columns and the index to `Conversation`.**
  Then run `npx prisma generate`.
- [ ] **Step 4: Run** `node --test src/lib/chat-link.test.mjs`. Expect PASS. Then run `npx tsc --noEmit`: no new errors.
- [ ] **Step 5: Commit** `Chat link: columns and pure rules`.

### Task 2: Details step, offer and linked-thread reading for the bubble routes

**Files:**
- Create: `src/lib/chat-link-server.ts`
- Create: `src/app/api/chat/details/route.ts`
- Modify: `src/app/api/chat/route.ts`
- Modify: `src/app/api/account/chat/route.ts`
- Modify: `src/lib/app-chat-server.ts` (`openAppChat` keeps working; its `select` gains `linkedToId`)
- Test: `src/lib/chat-link.test.mjs`, which covers the pure pieces this task adds to `chat-link.ts`. The
  routes themselves are checked by the local browser run in Task 5.

**Interfaces:**
- Consumes: Task 1 names.
- Produces, in `chat-link-server.ts`:
  - `shownThread(own: { id: string; linkedToId: string | null }, now?: Date): Promise<{ id: string; linked: boolean } | { id: null; expired: true }>`
    - Answers the linked `WHATSAPP` thread while `linkFresh`, or else the own thread.
    - On expiry it clears `linkedToId` and answers `{ id: null, expired: true }`.
  - `whatsappOffer(convId: string, phone10: string): Promise<{ code: string; url: string } | null>`
    - Checks the three offer conditions from Global Constraints.
    - Writes `linkCode` and `linkCodeExpiresAt` on `convId`, replacing any older code.
    - Answers null on any failure, and logs the failure with the last 3 digits only.
- Produces, as the `GET /api/chat` answer:
  - `{ enabled, signedIn, needsDetails, details: { name, phone, address } | null, linked, whatsapp: { code, url } | null, messages, botTyping }`
  - `needsPhone` is removed and replaced by `needsDetails`.
  - `details` pre-fills the form for signed-in users from the profile and the default saved address.
  - `whatsapp` is the still-valid code on the own thread, re-read on every GET, so a reload keeps the offer.
- Produces, as `POST /api/chat/details { name, phone, address }`:
  - It answers `{ ok: true, whatsapp }`, or 400 `{ error }`.
  - **Guest:** it creates the `WEB` thread and cookie, as the old first-message path did, with the same IP
    limits. It stores `customerName` (the form name), `customerPhone` and `customerAddress`.
  - **Signed in:** it calls `openAppChat`, then writes `customerAddress`, and `customerPhone` when the
    profile has none.
- Changes to `POST /api/chat`:
  - A guest without a thread gets 400 `{ error: 'Fill in your details first', needsDetails: true }`. The
    old `phone` body field is ignored.
  - With a fresh link, the message is recorded on the linked `WHATSAPP` thread through `recordIncoming`.
    The bot then answers there and `deliver` sends it to WhatsApp.
- `/api/account/chat` GET and POST follow the same `shownThread` rule for the APP thread.

- [ ] **Step 1: Write failing tests.**
  - Put the decision of what GET shows into a pure function in `chat-link.ts`:
    `bubbleState(input: { hasThread: boolean; linkedFresh: boolean; codeValid: boolean }): { needsDetails: boolean; offer: boolean }`.
  - Test it in `src/lib/chat-link.test.mjs`. Cases:
    - no thread gives `{ needsDetails: true, offer: false }`;
    - thread with a valid code and no link gives `{ needsDetails: false, offer: true }`;
    - a linked thread gives `offer: false`.
  - Add the test `offer is null when the helper fails` against a pure
    `offerAllowed(mode: string, status: { ok: boolean; connected?: boolean } , lookup: { ok: boolean; onWhatsApp?: boolean }): boolean`.
    Assert false for `ok: false`, `connected: false`, `onWhatsApp: false`, and for mode `inbox`. Assert true
    only for `bot` with all three ok.
- [ ] **Step 2: Run** the test file. Expect FAIL.
- [ ] **Step 3: Implement** `bubbleState`, `offerAllowed`, `chat-link-server.ts`, the details route, and the
  two chat routes as described above.
- [ ] **Step 4: Run** the full suite, `npx tsc --noEmit` and lint on the touched files. Expect PASS, with no
  new type errors.
- [ ] **Step 5: Commit** `Website chat: details first, WhatsApp offer, linked threads`.

### Task 3: Linking from WhatsApp (Verify message)

**Files:**
- Modify: `src/lib/chat-bot/wa-incoming.ts`
- Modify: `src/lib/chat-link-server.ts` (add `linkFromWhatsApp`)
- Test: `src/lib/chat-link.test.mjs` (pure decision), plus a new `src/lib/chat-bot/wa-link-plan.test.mjs`
  only if a separate pure planner file is made.

**Interfaces:**
- Consumes: `parseVerify`, `codeUsable` and `sameMobile` from Task 1, and the `ChatInBody` fields `phone`
  and `jid`.
- Produces, in `chat-link.ts`:
  - `linkDecision(input: { code: string | null; row: { customerPhone: string | null; linkCodeExpiresAt: Date | null } | null; senderPhone: string | null; now: Date }): 'link' | 'refuse' | 'none'`
    - `'none'` when the text is not a Verify message.
- Produces, in `chat-link-server.ts`:
  - `linkFromWhatsApp(waConvId: string, code: string, senderPhone: string | null): Promise<{ linked: boolean; reply: string | null }>`
    - It finds the row by `linkCode` and applies `linkDecision`.
    - **On `'link'`, in one transaction:**
      1. set `linkedToId` on the website thread;
      2. clear its `linkCode` and `linkCodeExpiresAt`;
      3. move every `messages` row of the website thread to `waConvId` (`updateMany conversationId`);
      4. copy `customerName` and `customerAddress` onto the WhatsApp thread when it has none;
      5. set `status: 'OPEN'` and `waOptOutAt: null` there.
    - **After the transaction:**
      - If the WhatsApp thread is `HUMAN`, the reply is null.
      - If the moved messages end with an unanswered customer message (direction IN last), set
        `botPendingAt = now` on the WhatsApp thread and answer reply null, so the bot answers it.
      - Otherwise reply with the linked confirmation copy.
    - On `'refuse'` it answers the no-match copy. The code is not consumed, so its owner can still use it.
- In `handleWaIncoming`:
  - Before the normal STOP/START handling, `parseVerify(body.text)`. When it gives a code:
    - record the message with `noBot: true`;
    - call `linkFromWhatsApp(conv.id, code, body.phone)`;
    - send any reply through the existing `sendConfirmation`, then return `{ forwarded: true }`.
  - A Verify message from a commanding number never reaches here (the helper handles commanders), so no
    change is made in tools/wa-notifier.

- [ ] **Step 1: Write failing tests** for `linkDecision`:
  - `links a fresh code from the same number`
  - `refuses a code from another number`
  - `no phone means no link` (gives `'refuse'`)
  - `unknown code refuses` (`row: null`)
  - `expired code refuses`
  - `plain text is none`

  Then add `code is single use` in the same file. After a link the row's `linkCodeExpiresAt` is null, so
  `linkDecision` with `linkCodeExpiresAt: null` gives `'refuse'`.
- [ ] **Step 2: Run.** Expect FAIL.
- [ ] **Step 3: Implement** `linkDecision`, `linkFromWhatsApp` and the `handleWaIncoming` branch.
- [ ] **Step 4: Run** the full suite, tsc and lint. Expect PASS.
- [ ] **Step 5: Commit** `WhatsApp: link a website chat from a Verify message`.

### Task 4: The bot knows who it is talking to

**Files:**
- Modify: `src/lib/chat-bot/turns.ts` (`systemPrompt`)
- Modify: `src/lib/chat-bot/run.ts:163-164`
- Test: `src/lib/chat-bot/turns.test.mjs`

**Interfaces:**
- Changes `systemPrompt(s, who)`: `who` gains `phone: string | null` and `address: string | null`.
  - When both a name and an address are known, whatever the platform, the customer line ends with
    ` Name: <cleanName(name)>. Mobile: <phone>. Delivery address: <address>. Do not ask for these again.`.
  - The address goes through the same cleaning as the name (`cleanName`-style: control characters and
    newlines are removed), capped at 200.
  - `run.ts` passes `conv.customerPhone` and `conv.customerAddress`.

- [ ] **Step 1: Write failing tests** in `turns.test.mjs`:
  - `systemPrompt includes the form details`: assert the exact sentence above with
    `name: 'Ram'`, `phone: '9812345678'`, `address: 'Lakeside, Pokhara'`, platform `'WHATSAPP'`.
  - `address newlines are flattened`: the input `'A\nB'` appears as `'A B'`.
- [ ] **Step 2: Run.** Expect FAIL.
- [ ] **Step 3: Implement.** The `select`/`include` used by `run.ts` must load `customerAddress`.
- [ ] **Step 4: Run** the full suite. Expect PASS.
- [ ] **Step 5: Commit** `Chat bot: use the customer's form details`.

### Task 5: Bubble UI and the hidden WhatsApp button

**Files:**
- Modify: `src/components/chat/ChatBubble.tsx`
- Modify: `src/components/chat/ChatComposer.tsx` (remove the phone field)
- Create: `src/components/chat/ChatDetailsForm.tsx`
- Create: `src/components/chat/ChatWhatsAppOffer.tsx`
- Modify: `src/components/chat/chat.css`
- Modify: `src/components/layout/WhatsAppButton.tsx`
- Modify: `src/components/chat/chat-view.ts`, plus its test `chat-view.test.mjs`

**Interfaces:**
- Consumes: the Task 2 GET fields (`needsDetails`, `details`, `linked`, `whatsapp`) and
  `POST /api/chat/details`.
- Produces, in `chat-view.ts`: `whatsAppButtonShown(config, pathname): boolean`, which is `!showChat(config, pathname)`.

**Behaviour:**
- **When `needsDetails`, the panel shows `ChatDetailsForm`** in place of the composer.
  - Fields: Name, Mobile (`98XXXXXXXX`), Address (placeholder `Area, city`), and a `Start chat` button.
  - Pre-filled from `details`.
  - On submit it posts to `/api/chat/details`. On 400 it shows the `error` under the form. On ok it sets
    `needsDetails=false` and stores `whatsapp`, then focuses the message box.
- **When `whatsapp` is set and not `linked`,** `ChatWhatsAppOffer` sits above the composer. It shows the
  offer text, a button-styled link (`target="_blank" rel="noopener"`) to `whatsapp.url`, and the line under
  it. It needs no dismiss action, because it disappears once linked.
- **When `linked`,** a one-line banner with the banner copy sits under the header. While an offer is open
  (code waiting), polls run every 5 s.
- **"Start a new chat"** stays for guests. After it, `needsDetails=true` and the form shows.
- **`WhatsAppButton`** renders nothing when `showChat(config, pathname)` is true. It uses the same config
  object it already loads, plus `usePathname`.

- [ ] **Step 1: Write the failing test** in `chat-view.test.mjs`, named `whatsapp button hides exactly when chat shows`:
  - `{ CHATBOT_WEB: true }` with `/` gives false;
  - `{ CHATBOT_WEB: true }` with `/checkout` gives true;
  - `{ CHATBOT_WEB: false }` with `/` gives true;
  - `{ CHATBOT_WEB: true, mode: { kind: 'closed' } }` with `/` gives true.
- [ ] **Step 2: Run.** Expect FAIL.
- [ ] **Step 3: Implement** the components, the CSS (reuse the `bp-chat-*` tokens) and the button change.
- [ ] **Step 4: Run** the full suite, tsc and lint. Then do a local browser run:
  - Run `npx next dev --webpack -p 3341` against the local DB, with CHATBOT_WEB on.
  - Check the green WhatsApp button is absent on `/` and present on `/checkout`.
  - Check the form shows, and that its validation errors are the verbatim copy.
  - Submit valid details and check the composer appears.
  - With the helper unreachable locally, check there is no offer and that chatting works.
  - Screenshots go to the scratchpad.
- [ ] **Step 5: Commit** `Website chat: details form, WhatsApp offer, one floating button`.
