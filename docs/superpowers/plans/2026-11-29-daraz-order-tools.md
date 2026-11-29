# Daraz Order Tools Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let anyone who can see a shop's Daraz orders tick orders in the vendor panel and print their Daraz shipping labels, their Daraz invoices, and our own batch pick list, with each order remembering when each was last printed.

**Architecture:** Three nullable timestamps on `marketplace_orders` and one on `marketplace_order_items`. One print route answers a form post with a full HTML page served under `Content-Security-Policy: sandbox` plus a nonce-only script policy. Labels and invoices are fetched from Daraz inside the web process through two new modules in `scripts/daraz/`: a token reader that has no path to renewal, and a fetcher that makes only `GET /order/document/get`, counts an order as fetched only when the order's own identifier is in Daraz's answer, and works to one clock and one call budget per request. A small in-process gate lets one Daraz print job run per shop and two per process. The pick list is built from our own rows. Which items still count, which orders are due, and what is left out and why are decided by pure functions in `print-rules.ts`, used by the print, the list filter and the dialog alike. Every read and write goes through `requireVendor` and `src/lib/vendor/queries.ts`.

**Tech Stack:** Next.js 16.2 App Router, React 19, Prisma 7 (`@prisma/adapter-pg`), Tailwind v4, `jose` JWT sessions, Node 25 (`node --test`, runs `.mjs` tests that import `.ts` and `.mjs` directly), the Daraz scripts in `scripts/daraz/` used from a route through a Prisma-backed `db.query` adapter (as `src/app/api/admin/daraz/push-price/route.ts` does).

**Spec:** `docs/superpowers/specs/2026-11-29-daraz-order-tools-design.md`. Read it before any task. Piece 1's spec and plan (`2026-11-29-vendor-foundation*`) describe the access layer this builds on.

## Global Constraints

- Read `node_modules/next/dist/docs/` for any Next.js API before using it (`AGENTS.md`). `params` and `searchParams` are Promises. Do not rename `src/middleware.ts`.
- Work on branch `daraz-order-tools`. Do not deploy and do not touch the production database; deployment is the owner's step (Task 10).
- **Printing only.** The only Daraz endpoint new code may call is `GET /order/document/get`. No step in this plan calls a Daraz endpoint that changes anything, and no new file imports `darazPost`.
- **No new renewer.** New code never imports `scripts/daraz/tokens.mjs`, never reads `DARAZ_TOKEN_RENEW` or `DARAZ_TOKEN_FORCE_RENEW`, and never writes to `daraz_connections`. A Daraz token never appears in a response, a page, a log line or an error message.
- **Exactly one step in this plan talks to the real Daraz API:** Task 9 Step 1, read-only, marked MANUAL. Every other test uses fakes passed in as arguments. The isolation check never reaches Daraz. In Tasks 6 and 7 nobody presses a label or invoice print for an order of a connected shop, and nobody presses "Ask Daraz anyway".
- Vendor isolation: every route starts with `requireVendor('orders.view')`; every query takes `access: VendorAccess` first and filters by `access.shopsWith('orders.view')`. Item ids sent to Daraz come from our rows, never from the request. No new ability.
- Schema changes are additive only and reach a database with `npx prisma db push`. No migration files.
- Daraz's HTML is only ever sent in a response built by `printHeaders()` (Task 5), and only after `tidy()` (Task 3) has removed every `<meta>` tag from it. `allow-same-origin` is never added to that policy. Nothing writes Daraz HTML into a window with `document.write`.
- Every value put into our own HTML is escaped with `esc()` (Task 5). Do not copy the unescaped pattern of `src/lib/print/order-documents.ts`.
- One word list, `DONE_WORDS` in `print-rules.ts`, decides whether an item is still to go. Nothing else spells those words out: not the queries, not the page.
- Tested logic lives in files with no imports at all (`.ts`) or relative imports only (`.mjs`), with no Prisma import, so `node --test` can load them. Tests are `*.test.mjs` beside the code, in the flat `test('sentence', () => {})` style with `node:assert/strict`, fakes passed as arguments.
- **Running tests.** `node --test <directory>` does not work on this machine's Node (it treats the directory as a module and reports one failing test). Always use quoted globs: `node --test "scripts/daraz/*.test.mjs"` and `node --test "src/lib/vendor/*.test.mjs"`, or both in one command. Naming single files is fine. Before this plan the two globs give 143 and 50 passing tests.
- The saved Daraz samples contain a real customer's details. Never copy sample HTML, or any document fetched in Task 9, into the repository, a test, a commit message or a note. Test fixtures are invented fragments.
- Every UI task loads the `ecommerce:ui-ux-pro-max` and `frontend-design:frontend-design` skills first, reuses `src/components/vendor/ui.tsx`, shows real data only, and must work at 360px width.
- Exact strings. Print kinds: `label | invoice | pick-list`. Paper: `printer | 115x160 | a4`. Print states: `due | printed | waiting | none`. Daraz doc types: `shippingLabel | invoice`. Token read codes: `NOT_CONNECTED | REAUTH_NEEDED | EXPIRED`. Shop failure codes from the fetcher: those three plus `REFUSED | SETUP`. Skip reasons from the fetcher: `no-document | needs-daraz-page | busy | timeout`.
- Commit after each task with a message in the repo's style ("Daraz printing: ..."), ending with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## Review Focus

1. The cron renews a shop's token while a print is running, or the web process has `DARAZ_TOKEN_RENEW=1` in its environment: the print re-reads the stored token once and never posts to `/auth/token/refresh`; the stored row is untouched. (Tasks 2, 3)
2. One order in a batch of thirty has no document on Daraz (cancelled a minute ago, courier not assigned), and Daraz either fails the call or silently leaves that label out; or one of two ticked shops is not connected: the others still print, the odd ones are named on the page and on the paper with their reason, and only orders whose own identifier was found in Daraz's answer are marked. (Tasks 3, 4, 6)
3. A courier's label arrives with barcodes that Daraz's script is meant to draw (`cn-print-barcode`): it is never printed without its barcode; that order is left out with the Seller Center sentence. (Task 3)
4. Daraz answers `ApiCallLimit` or hangs in the middle of a 200-order job, with two shops in it: the request ends within 45 seconds measured once for the whole request, the job stops calling after the second `ApiCallLimit`, what was fetched prints, what was not is listed and not marked. A reload or second click does not start a second job for the same shop. (Tasks 3, 4, 6)
5. A buyer's address or a product name carries markup: in a Daraz document no script runs, the page has no session, and a `<meta http-equiv=refresh>` written in any case, quoting or attribute order does not survive; in the pick list it shows as text; an image address that is not `https:` is dropped. (Tasks 3, 5)
6. Two packers, or one packer ticking page after page, print the same order's label twice without choosing "Print again": the second print leaves it out and says when it was printed. An order with one parcel labelled and one still waiting stays due until the second label is printed. (Tasks 4, 6, 7)
7. The orders job has not copied a shop for three hours, or the seller packed in Seller Center five minutes ago: the dialog, the print view and the pick list say how old the copy is, a stale copy stops the automatic print dialog, and "Ask Daraz anyway" reaches Daraz without waiting for the next copy. (Tasks 4, 5, 6, 7)

## File structure

```
prisma/schema.prisma                              modify: three nullable columns on MarketplaceOrder, one on MarketplaceOrderItem
scripts/daraz/api.mjs                             modify: optional opts.signal and opts.delays
scripts/daraz/token-read.mjs                      create: access token for a shop, read only, no renewal
scripts/daraz/documents.mjs                       create: GET /order/document/get, grouping, presence check, halving, busy stop, one budget per job
scripts/daraz/read-only.test.mjs                  create: source-level guard for "printing only" and "no new renewer"
scripts/vendor/isolation-check.mjs                modify: print, mark, ticked and filter checks
src/lib/vendor/print-rules.ts                     create: request parsing, still-to-go rule, states, what to send, what to mark, sentences (pure)
src/lib/vendor/print-gate.ts                      create: one Daraz print job per shop, two per process (pure)
src/lib/vendor/print-html.ts                      create: headers, Daraz page, pick list page, message page (pure)
src/lib/vendor/queries.ts                         modify: ordersForPrint, marks, tickedState, unprinted filter
src/lib/vendor/print.ts                           create: the print service (DB + Daraz), access first
src/middleware.ts                                 modify: a signed-out print request gets a page, not JSON
src/app/api/vendor/orders/route.ts                modify: unprinted param, states, copy times
src/app/api/vendor/orders/print/route.ts          create
src/app/api/vendor/orders/print-marks/route.ts    create
src/app/api/vendor/orders/ticked/route.ts         create
src/app/(vendor)/vendor/orders/page.tsx           modify: ticks, marks, filter, reloads
src/components/vendor/PrintBar.tsx                create: ticked bar, print dialog, hidden form, result line
src/components/vendor/PrintedMarks.tsx            create: the three marks on an order
docs/daraz-order-tools-deploy.md                  create: deployment note
```

---

### Task 1: Schema and baseline

**Files:** Modify `prisma/schema.prisma`.

**Produces** on `MarketplaceOrder`, after `changedAt`:
- `labelPrintedAt DateTime? @map("label_printed_at")`
- `invoicePrintedAt DateTime? @map("invoice_printed_at")`
- `pickListPrintedAt DateTime? @map("pick_list_printed_at")`

and on `MarketplaceOrderItem`, after `productUrl`:
- `labelPrintedAt DateTime? @map("label_printed_at")`

No index, no other change. The orders job names every column it writes, for orders and for items (`scripts/daraz/orders-sync.mjs`, both `INSERT ... ON CONFLICT DO UPDATE SET` lists), so it does not need to know about these.

- [ ] **Step 1:** Before changing anything, run `npx tsc --noEmit` and `npm run lint` and keep both outputs (counts and file names) in the task notes as the baseline. "No new errors" in later tasks means against this baseline. If a stray `.next-build` folder floods lint, note it and exclude it from the comparison; do not edit the eslint config. Also run `node --test "scripts/daraz/*.test.mjs" "src/lib/vendor/*.test.mjs"` and note the count (193 passing expected).
- [ ] **Step 2:** Edit the schema as above.
- [ ] **Step 3:** Run `npx prisma validate` and `npx prisma generate`. Expected: both succeed.
- [ ] **Step 4:** Run `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` against the local dev database. Expected: exactly three `ADD COLUMN` lines on `marketplace_orders` and one on `marketplace_order_items`, no `DROP`.
- [ ] **Step 5:** Run `npx prisma db push` against the local dev database only (check `DATABASE_URL` in `.env.local` is not production first; if it is, stop and report). Expected: applied with no data-loss prompt.
- [ ] **Step 6:** Run `npx tsc --noEmit`. Expected: no new errors.
- [ ] **Step 7:** Commit.

### Task 2: Daraz client options and the read-only token reader

**Files:** Modify `scripts/daraz/api.mjs`, `scripts/daraz/api.test.mjs`. Create `scripts/daraz/token-read.mjs`, `scripts/daraz/token-read.test.mjs`.

**Consumes:** `loadConnection` from `./connections.mjs` (returns `{ id, shopId, slug, name, status, tokens | null, ... }`, tokens opened with `DARAZ_TOKEN_KEY`; throws on a wrong key); `seal` from `./secretbox.mjs` (tests only).

**Produces:**
```js
// api.mjs: both optional; with neither, behaviour is unchanged.
darazGet(apiPath, params = {}, opts = {})   // opts.signal → passed to fetch; opts.delays → replaces the ApiCallLimit wait list for this call

// token-read.mjs: imports ./connections.mjs only (loadConnection). No other import.
export const EXPIRY_MARGIN_MS = 60_000
export function readableToken(connection, now)
//   → { ok: true, accessToken } | { ok: false, code: 'NOT_CONNECTED' | 'REAUTH_NEEDED' | 'EXPIRED' }
export async function readAccessToken(db, shopId, now = Date.now())   // → Promise<string>; throws Error with .code set to one of the three codes
```
Rules for `readableToken`: no connection, no tokens, or status `DISCONNECTED` → `NOT_CONNECTED`; status `REAUTH_NEEDED` → `REAUTH_NEEDED`; `tokens.expiresAt - now <= EXPIRY_MARGIN_MS` → `EXPIRED`; otherwise the access token, however close to expiry. `readAccessToken` runs exactly one `SELECT` (through `loadConnection`) and nothing else. Errors from `loadConnection` (`DARAZ_TOKEN_KEY is missing or not 32 bytes`, `Daraz tokens could not be decrypted`) pass through unchanged. The file's comments must not contain the strings the guard test in Task 3 forbids; write "the renew flag" in prose.

- [ ] **Step 1: Failing tests.**
  `api.test.mjs` (stub `globalThis.fetch`, set `DARAZ_APP_KEY` / `DARAZ_APP_SECRET` in the test, restore after):
  - `'darazGet hands opts.signal to fetch'`: the stub records its second argument; `assert.equal(init.signal, controller.signal)`.
  - `'darazGet with opts.delays [] gives up on the first ApiCallLimit'`: the stub answers `{ code: 'ApiCallLimit' }`; `assert.rejects(..., /ApiCallLimit/)` and the stub was called exactly once.
  - `'darazGet sends GET with the params in the query string'`: the recorded URL starts with `https://api.daraz.com.np/rest/order/document/get?` and `init?.method` is not `'POST'`. (This one passes before the change; it pins that a document read can never become a POST.)

  `token-read.test.mjs` (`NOW = 1_800_000_000_000`, `DAY` as in `tokens.test.mjs`):
  - `'no connection, no tokens, or a disconnected shop reads as not connected'`: `readableToken(null, NOW)`, `{ status: 'CONNECTED', tokens: null }`, `{ status: 'DISCONNECTED', tokens }` each `deepEqual` `{ ok: false, code: 'NOT_CONNECTED' }`.
  - `'a shop that must re-authorize says so'`: code `REAUTH_NEEDED`.
  - `'an expired token, or one inside the last minute, is expired'`: `expiresAt: NOW - 1` and `expiresAt: NOW + 30_000` → `EXPIRED`.
  - `'a token three days from expiry is used as it is'`: `deepEqual` `{ ok: true, accessToken: 'a' }` (the existing reader would renew here; this one must not).
  - `'readAccessToken reads once, writes nothing and calls nothing, even where renewal is switched on'` (Review Focus 1): set `process.env.DARAZ_TOKEN_KEY` to a fresh 32-byte base64 key, set the two renew variables to `'1'`, stub `globalThis.fetch` to throw `new Error('network used')`; fake `db.query` records each SQL and returns one row whose `tokens_enc` is `seal(JSON.stringify({ accessToken: 'a', refreshToken: 'r', expiresAt: NOW + 3 * DAY, refreshExpiresAt: NOW + 100 * DAY }))`, `status: 'CONNECTED'`. Assert the result is `'a'`, `calls.length === 1`, `/^\s*SELECT/i` matches the one SQL.
  - `'readAccessToken on an expired token fails with its code and still writes nothing'`: `assert.rejects` with `err.code === 'EXPIRED'`; one SELECT; fetch never called.
  - `'a wrong key is loud, not "not connected"'`: row sealed with one key, env holds another; rejects `/could not be decrypted/`.
- [ ] **Step 2:** Run `node --test scripts/daraz/api.test.mjs scripts/daraz/token-read.test.mjs`. Expected: new tests FAIL (module missing, options ignored).
- [ ] **Step 3:** Implement. In `api.mjs` the change is two lines in `darazGet`/`darazCall`; `darazPost` is not touched.
- [ ] **Step 4:** Run `node --test "scripts/daraz/*.test.mjs"`. Expected: all PASS, including every test that passed before.
- [ ] **Step 5:** Commit.

### Task 3: Document fetcher

**Files:** Create `scripts/daraz/documents.mjs`, `scripts/daraz/documents.test.mjs`, `scripts/daraz/read-only.test.mjs`.

**Consumes:** `darazGet` from `./api.mjs` (as the default for the injected `get`). Nothing else.

**Produces:**
```js
export const DOC_TYPE = { label: 'shippingLabel', invoice: 'invoice' }
export const CHUNK_ITEMS = 20
export const WEB_DELAYS = [1500, 3000]          // ApiCallLimit waits inside one call made from a web request
export const BUSY_COOL_OFF_MS = 5000            // the one wait after the job's first busy answer
export const MAX_CALLS = 40                     // Daraz calls per print job
export const SEPARATOR = "\n<hr style='page-break-after: always;border-top: 3px dashed;'/>\n"   // Daraz's own

// An order to fetch: { orderId, itemIds: string[], mustContain: string[] }
export function chunkOrders(orders, maxItems = CHUNK_ITEMS)      // → groups; never splits an order
export function decodeDocument(response)                          // → html string; throws 'Daraz returned no document' | 'Daraz returned a document that is not HTML'
export function tidy(html)                                        // removes <script>…</script>, <base …> and EVERY <meta …> tag; nothing else
export function needsDarazScript(html)                            // true when an element has the class token cn-print-barcode
export function containsToken(html, token)                        // true when token appears with no letter or digit directly before or after it
export function found(html, order)                                // order.mustContain is not empty and every entry containsToken
export function failureKind(err)                                  // 'token' | 'busy' | 'other'
export function newBudget({ deadline = Infinity, maxCalls = MAX_CALLS, now = Date.now } = {})
//   → { deadline, maxCalls, now, calls: 0, busy: 0, stopped: false }; one per print job, shared by every shop in it
export async function fetchDocument(accessToken, kind, itemIds, { get = darazGet, signal } = {})   // → tidied html
export async function fetchDocuments(accessToken, kind, orders, { get = darazGet, pause = 300, sleep, signal, budget = newBudget() } = {})
//   → { parts: string[], done: string[], unchecked: string[], skipped: { orderId, reason }[] }   (ids are orderIds)
//   throws only when failureKind is 'token' (err.kind = 'token')
export async function fetchWithToken(readToken, run)              // readToken(): Promise<string>; run(token): Promise<T>
export async function fetchJob(kind, shops, { readToken, get = darazGet, pause = 300, sleep, signal, budget = newBudget() } = {})
//   shops: { shopId, orders }[]; readToken(shopId): Promise<string>
//   → { parts, done, unchecked, skipped, failed: { shopId, code, message? }[] }; never throws
```
Rules:
- `fetchDocument` calls `get('/order/document/get', { doc_type: DOC_TYPE[kind], order_item_ids: '[' + itemIds.join(',') + ']' }, { accessToken, signal, delays: WEB_DELAYS })`. Every item id must match `/^\d+$/` or it throws `'Not a Daraz item id'` before calling. Ids are joined as text, never through `Number`. The answer goes through `decodeDocument` and then `tidy`.
- `tidy` is a security control for `<meta>` (spec, approach (b) 1): under `allow-scripts` nothing else stops a meta refresh. It removes every tag whose name is `meta`, matched case-insensitively, whatever its attributes, their order and their quoting, and also a `<meta` that is never closed before the end of the string (it would otherwise swallow the separator we append and become a tag). The same for `<base`. `<script>` elements are removed with their content. Everything else is left byte for byte.
- `failureKind`: message matching `/AccessToken|access token/i` → `'token'`; `/ApiCallLimit|HTTP 5\d\d/` or an abort/timeout error → `'busy'`; anything else (including the two `decodeDocument` errors) → `'other'`.
- `fetchDocuments` asks each group from `chunkOrders` in turn. To **ask** a group:
  1. If `budget.stopped`: the group's orders are skipped `busy`, no call. If `budget.now() >= budget.deadline` or `budget.calls >= budget.maxCalls`: skipped `timeout`, no call.
  2. Otherwise `budget.calls++`, wait `pause` (not before the budget's first call), and make one call for all the group's item ids.
  3. Failure `'token'`: throw at once.
  4. Failure `'busy'`: `budget.busy++`. When this is the budget's first busy answer and `budget.now() + BUSY_COOL_OFF_MS < budget.deadline`: `sleep(BUSY_COOL_OFF_MS)` and ask the same group once more. Otherwise set `budget.stopped = true` and skip the group's orders `busy`. So the first busy answer of a job costs one wait and one more call; the second ends all Daraz calls for the job.
  5. Failure `'other'`: a group of one order → skipped `no-document`. A larger group → split it in half (the first half takes the odd order) and ask each half.
  6. Success, for a group of one order: `needsDarazScript` → skipped `needs-daraz-page`, HTML discarded; `found` → a part, the order `done`; otherwise → a part, the order `unchecked` (printed, never marked).
  7. Success, for a larger group: when `needsDarazScript(html)` or any order of the group is not `found` → discard the HTML, split in half and ask each half. Otherwise one part and all its orders `done`.
  A group answer is therefore used only when every order in it was found in it. One bad order in a group of 20 costs at most 11 calls (1 + 2 per halving, five halvings), not 21.
- `fetchWithToken`: `run(await readToken())`; if it throws with `kind === 'token'`, read again; if the token differs from the first, `run` once more with it; otherwise rethrow. Never more than two runs.
- `fetchJob` goes through the shops in order with the one `budget` and the one `signal` it was given. Per shop: when `budget.stopped`, every order of the shop is skipped `busy`; when the deadline has passed or the calls are used up, `timeout`; in both cases the token is not even read. Otherwise `fetchWithToken(() => readToken(shop.shopId), token => fetchDocuments(token, kind, shop.orders, { get, pause, sleep, signal, budget }))` and its lists are appended. An error is caught per shop and recorded in `failed`: an error with `.code` (the token reader's three codes) → that code; `kind === 'token'` after the second run → `REFUSED`; anything else → `SETUP` with `message: err.message`. A second shop can never extend the job: there is no clock but the budget's.

- [ ] **Step 1: Failing tests** in `documents.test.mjs`. Fixtures are invented fragments such as `'<div class="cn-html-body">Tracking Number:TRK-o1</div>'`; `ok(html)` builds `{ data: { document: { file: Buffer.from(html).toString('base64'), mime_type: 'text/html' } } }`; the fake `get` records `(path, params, opts)`; orders are `{ orderId: 'o1', itemIds: ['11'], mustContain: ['TRK-o1'] }`; `sleep` is a fake that records its argument and returns at once.
  - `'chunkOrders keeps whole orders together'`: 45 one-item orders → group sizes `[20, 20, 5]`; orders of 15 and 10 items → two groups; one order of 30 items → one group of its own.
  - `'fetchDocument asks for exactly the given ids, as text'`: path `'/order/document/get'`; params `deepEqual` `{ doc_type: 'shippingLabel', order_item_ids: '[11,9007199254740993123]' }`; `opts.accessToken === 'T'`; `kind 'invoice'` sends `doc_type: 'invoice'`.
  - `'fetchDocument refuses an id that is not digits, without calling Daraz'`: rejects `/Not a Daraz item id/`, `get` call count 0.
  - `'decodeDocument rejects an empty or non-HTML answer'`: `/no document/`, `/not HTML/`.
  - `'tidy removes scripts and base and leaves the rest byte for byte'`: input with `<script src="https://x/a.js"></script><script defer src="https://x/b.js"></script><base href="//x">` before a body fragment → output `equal` to the body fragment; `!/<script/i.test(out)`.
  - `'tidy removes every meta tag, however it is written'` (Review Focus 5): each of these, placed before and inside a body fragment, leaves an output with `!/<meta/i.test(out)` and the fragment's other bytes unchanged: `<meta http-equiv="refresh" content="0;url=//x">`, `<meta http-equiv=refresh content=0;url=//x>`, `<meta http-equiv='refresh' content='0;url=//x'>`, `<META HTTP-EQUIV=Refresh CONTENT="0; URL=//x">`, `<meta content="0;url=//x" http-equiv="refresh">`, `<meta\nhttp-equiv="refresh"\ncontent="0;url=//x">`, `<meta/http-equiv=refresh content=0;url=//x>`, and the harmless `<meta http-equiv="Content-Type" content="text/html; charset=utf-8" />` that real labels carry.
  - `'a meta tag left open at the end of a part is removed too'`: `tidy('<div>a</div><meta http-equiv=refresh content="0;url=//x"')` equals `'<div>a</div>'`; so `tidy(a) + SEPARATOR + tidy(b)` contains no `<meta`.
  - `'needsDarazScript looks at the class token, not the substring'`: true for `class="cn-print-barcode"` and `class="a cn-print-barcode b"`; false for `class="cn-print-imgbarcode"`.
  - `'containsToken matches whole tokens only'`: `containsToken('<p>Tracking Number:AB123</p>', 'AB123')` true; false for the token `'AB12'`, for html `'XAB123'` and `'AB1234'`, and for an empty token.
  - `'an order with nothing to look for is never found'`: `found(html, { mustContain: [] })` false; with two entries both must be present.
  - `'failureKind sorts Daraz errors'`: `'Daraz /order/document/get: IllegalAccessToken x'` → `'token'`; `'…: ApiCallLimit'` → `'busy'`; `'Daraz /x: HTTP 502'` → `'busy'`; `'…: E0001 no such item'` → `'other'`; `'Daraz returned no document'` → `'other'`.
  - `'one group, one call, one part'`: three orders, the answer holds all three identifiers → `parts.length === 1`, `done` is the three ids in order, `unchecked` and `skipped` `[]`, `get` called once.
  - `'an order Daraz silently left out is not marked'` (Review Focus 2): three orders; every answer holds only the identifiers of the asked orders other than o2, and the call for o2 alone answers an empty document → `done` `['o1','o3']`, `skipped` `[{ orderId: 'o2', reason: 'no-document' }]`, and no part contains `TRK-o2`.
  - `'a document that cannot be matched to its order is printed but not done'`: the call for o2 alone answers HTML without `TRK-o2` → `unchecked` `['o2']`, o2 not in `done`, its HTML is among the parts.
  - `'one failing order does not take the group with it'` (Review Focus 2): calls that include o2's item id throw `'other'`; the rest succeed → `done` holds every order but o2, `skipped` is o2 `no-document`.
  - `'one bad order in a group of 20 costs at most 11 calls'`: 20 one-item orders, the 20th bad → `get` called at most 11 times, 19 orders `done`.
  - `'a label that needs Daraz\'s script is left out, never printed'` (Review Focus 3): answers that include o2 contain `class="cn-print-barcode"` → `skipped` `[{ orderId: 'o2', reason: 'needs-daraz-page' }]`, the others `done`, and `parts.join('')` does not contain o2's fragment.
  - `'a busy Daraz gets one more try after a wait, then the job stops calling'` (Review Focus 4): `get` always throws `ApiCallLimit`, two groups → `sleep` was called once with `BUSY_COOL_OFF_MS`, `get` called exactly twice, every order of both groups skipped `busy`, `budget.stopped === true`.
  - `'one busy answer followed by success carries on'`: `get` throws `ApiCallLimit` once, then succeeds → all orders `done`, `get` called twice for the first group.
  - `'past the deadline no more calls are made'` (Review Focus 4): `budget.now` returns a value past `deadline` after the first group → second group's orders skipped `timeout`, `get` called once.
  - `'after the call budget is spent no more calls are made'`: `newBudget({ maxCalls: 1 })`, two groups → second group skipped `timeout`.
  - `'a refused token stops everything'`: group call throws `IllegalAccessToken` → rejects with `err.kind === 'token'`, `get` called once.
  - `'fetchWithToken retries once, only with a different token'` (Review Focus 1): `readToken` returns `'T1'` then `'T2'`, `run` throws token-kind on `'T1'` → `run` called with `['T1','T2']`, result returned. With `'T1'` twice → rejects, `run` called once. With an `'other'` error → rethrown, `readToken` called once.
  - `'a second shop cannot extend the job'` (Review Focus 4): `fetchJob` with two shops and a budget whose `now` passes the deadline while the first shop is fetched → every order of the second shop is skipped `timeout`, `readToken` was called for the first shop only, and every `get` call received the very same `signal` object.
  - `'one shop that is not connected does not stop the other'`: `readToken('s1')` throws an error with `code: 'NOT_CONNECTED'` → `failed` `[{ shopId: 's1', code: 'NOT_CONNECTED' }]`, the orders of `s2` are `done`.
  - `'a key problem is SETUP, a token refused twice is REFUSED'`: `readToken` throws `new Error('Daraz tokens could not be decrypted')` → code `SETUP` with that message; `get` always throws `IllegalAccessToken` and `readToken` always returns `'T'` → code `REFUSED`.
  - `'after Daraz was busy twice the next shop is not called'`: first shop ends with `budget.stopped` → second shop's orders skipped `busy`, `readToken` not called for it.

  `read-only.test.mjs` (reads source text with `node:fs`, paths from `import.meta.url`):
  - `'the print modules cannot renew a token or change an order'`: for `token-read.mjs` and `documents.mjs`, the text contains none of `darazPost`, `tokens.mjs`, `/auth/`, `saveTokens`, `markReauthNeeded`, `saveOrdersCursor`, `DARAZ_TOKEN_RENEW`, `DARAZ_TOKEN_FORCE_RENEW`, `INSERT`, `UPDATE`, `DELETE`.
  - `'the only Daraz path in documents.mjs is the document read'`: every match of ``/['"`]\/[a-z_]+(?:\/[a-z_]+)+['"`]/g`` in `documents.mjs` equals `'/order/document/get'`.
  - `'the orders job does not write the printed marks'`: `orders-sync.mjs` does not contain `printed_at`.
- [ ] **Step 2:** Run `node --test scripts/daraz/documents.test.mjs scripts/daraz/read-only.test.mjs`. Expected: FAIL, module missing.
- [ ] **Step 3:** Implement `documents.mjs`.
- [ ] **Step 4:** Run `node --test "scripts/daraz/*.test.mjs"`. Expected: all PASS.
- [ ] **Step 5:** Commit.

### Task 4: Print rules and the print gate

**Files:** Create `src/lib/vendor/print-rules.ts`, `src/lib/vendor/print-rules.test.mjs`, `src/lib/vendor/print-gate.ts`, `src/lib/vendor/print-gate.test.mjs`.

**Produces** in `print-rules.ts` (no imports):
```ts
export type PrintKind = 'label' | 'invoice' | 'pick-list'
export type Paper = 'printer' | '115x160' | 'a4'
export type PrintState = 'due' | 'printed' | 'waiting' | 'none'
export const MAX_PRINT_ORDERS = 200
export const LABEL_PER_TRACKING_CODE = false   // Task 9 decides; true sends one item id per tracking code
export const STALE_AFTER_MS = 30 * 60_000
/** An item whose status contains one of these has left the shop or never will. The one list; see Global Constraints. */
export const DONE_WORDS = ['cancel', 'return', 'fail', 'lost', 'damage', 'shipped', 'deliver'] as const

export interface PrintRequest { kind: PrintKind; orderIds: string[]; paper: Paper; reprint: boolean; ask: boolean }
export function parsePrintRequest(input: { kind?: unknown; ids?: unknown; paper?: unknown; reprint?: unknown; ask?: unknown }):
  { ok: true; data: PrintRequest } | { ok: false; error: string }
//   ids: an array of strings or one comma-joined string; trimmed, de-duplicated, each /^[a-z0-9]{8,40}$/i;
//   paper defaults to 'printer'; reprint and ask are true only for '1' or true

export interface PrintItem { externalItemId: string; name: string; sku: string; variation: string; image: string | null; status: string; trackingCode: string; labelPrintedAt: Date | null }
export interface PrintOrder {
  id: string; shopId: string; shopName: string; externalId: string; customerName: string; city: string
  labelPrintedAt: Date | null; invoicePrintedAt: Date | null; pickListPrintedAt: Date | null; items: PrintItem[]
}
export interface PrintShop { id: string; name: string; status: string; connectionStatus: string | null; lastSyncAt: Date | null }

export function cancelled(status: string): boolean        // contains 'cancel' (any case)
export function pickable(status: string): boolean         // "still to go": contains none of DONE_WORDS (any case)
export function printState(kind: PrintKind, order: PrintOrder): PrintState
export function inToDo(kind: PrintKind, order: PrintOrder): boolean       // printState is 'due' and some item is pickable
export function unprintedWhere(kind: PrintKind): Record<string, unknown>  // inToDo as a Prisma where for MarketplaceOrder

export function labelItems(order: PrintOrder, opts?: { reprint?: boolean; perTrackingCode?: boolean }): { itemIds: string[]; codes: string[]; markItemIds: string[] }
export function askItems(order: PrintOrder): string[]     // pickable items with no tracking code
export function invoiceItemIds(order: PrintOrder): string[]

export interface SendOrder { orderId: string; shopId: string; externalId: string; itemIds: string[]; mustContain: string[]; markItemIds: string[]; asked: boolean }
export interface OrderNotice { orderId: string; text: string }
export function planDocuments(kind: 'label' | 'invoice', orders: PrintOrder[], opts: { reprint: boolean; ask: boolean; perTrackingCode?: boolean }):
  { send: SendOrder[]; notices: OrderNotice[] }
export function planPickList(orders: PrintOrder[], opts: { reprint: boolean }): { list: PrintOrder[]; notices: OrderNotice[] }
export function settle(kind: 'label' | 'invoice', send: SendOrder[],
  result: { done: string[]; unchecked: string[]; skipped: { orderId: string; reason: string }[]; failed: { shopId: string; code: string }[] },
  busyShops: string[]): { markOrderIds: string[]; markItems: { orderId: string; externalItemIds: string[] }[]; notices: OrderNotice[] }

export interface PickLine { key: string; sku: string; name: string; variation: string; image: string | null; quantity: number; orders: string[] }
export function pickLines(orders: PrintOrder[]): PickLine[]
export function orderLines(order: PrintOrder): { name: string; variation: string; quantity: number }[]   // one order's pickable items, grouped the same way
export function trackingCodes(order: PrintOrder): string[]                                               // distinct, non-empty, of pickable items
export function markColumn(kind: PrintKind): 'labelPrintedAt' | 'invoicePrintedAt' | 'pickListPrintedAt'
export function printKind(value: unknown): PrintKind | null
export function crossSite(secFetchSite: string | null): boolean     // true only for 'cross-site'

export function nepalTime(at: Date): string                         // '29 Nov 2026, 10:12' in Asia/Kathmandu
export function ageText(from: Date | null, now: Date): string       // 'Never' | 'Just now' | '9 min ago' | '3 h ago' | '2 days ago' (as ago() in ui.tsx)
export function copyLine(shop: PrintShop, now: Date): { text: string; stale: boolean }
//   text: 'TrendWave: Daraz orders as copied at 10:02 (9 min ago)', or '…: Daraz orders have never been copied here'
//   stale: no lastSyncAt, or older than STALE_AFTER_MS, or status is not 'ACTIVE', or connectionStatus is not 'CONNECTED'

export const SAY: Readonly<Record<
  'nothingTicked' | 'tooMany' | 'notFound' | 'noLabelYet' | 'alreadyShipped' | 'allCancelled' | 'partial' | 'askedNotMarked' | 'unchecked' |
  'notConnected' | 'reconnect' | 'busy' | 'slow' | 'noDocument' | 'needsDarazPage' | 'setup' | 'nothingToPick' |
  'alreadyRunning' | 'serverBusy' | 'signedOut' | 'forbidden' | 'crossSite', string>>
export function sayAlreadyPrinted(at: Date): string                 // 'Already printed at 10:02. Choose "Print again" to reprint it.' (Nepal time)
export function sayStale(shopName: string, age: string): string     // 'Orders for TrendWave were last copied from Daraz 3 h ago. Cancellations since then …'
export function sayForSkip(reason: 'no-document' | 'needs-daraz-page' | 'busy' | 'timeout'): string
export function sayForTokenCode(code: string): string               // NOT_CONNECTED → notConnected; REAUTH_NEEDED, EXPIRED, REFUSED → reconnect; anything else → setup
```
`SAY`, `sayAlreadyPrinted` and `sayStale` hold, word for word, the sentences in the spec's "Errors and empty states" table (`tooMany` is `Print up to 200 orders at a time.`).

Rules, all from the spec's "Which items count" and "Fetching Daraz documents":
- `printState`, label: no pickable item → `none`; some pickable item has a tracking code and `labelPrintedAt` null → `due`; some pickable item has a tracking code and none is unprinted → `printed`; otherwise (pickable items, no tracking code at all) → `waiting`. Invoice: every item cancelled (or no items) → `none`; `invoicePrintedAt` set → `printed`; otherwise `due`. Pick list: no pickable item → `none`; `pickListPrintedAt` set → `printed`; otherwise `due`.
- `unprintedWhere` uses `stillToGo = { NOT: DONE_WORDS.map(w => ({ status: { contains: w, mode: 'insensitive' } })) }`. `label` → `{ items: { some: { trackingCode: { not: '' }, labelPrintedAt: null, ...stillToGo } } }`; `invoice` → `{ invoicePrintedAt: null, items: { some: stillToGo } }`; `pick-list` → `{ pickListPrintedAt: null, items: { some: stillToGo } }`. It must agree with `inToDo` for every order; the test below and Task 8 hold it to that.
- `labelItems` keeps pickable items that have a tracking code, and, unless `reprint`, whose `labelPrintedAt` is null. With `perTrackingCode` it keeps the first item id of each distinct tracking code. `codes` are the distinct tracking codes of the kept items. `markItemIds` are the external ids of every pickable item of the order whose tracking code is among `codes` (all of them, also when only one id per code is sent). A shipped, delivered, returned or cancelled item is never in any of the three.
- `invoiceItemIds` keeps items that are not cancelled.
- `planDocuments`, label, per order by `printState`: `none` → notice `SAY.allCancelled` when every item is cancelled, else `SAY.alreadyShipped`; `printed` without `reprint` → notice `sayAlreadyPrinted(order.labelPrintedAt)`; `waiting` without `ask` → notice `SAY.noLabelYet`; `waiting` with `ask` → send `{ itemIds: askItems(order), mustContain: [order.externalId], asked: true, markItemIds: askItems(order) when there is exactly one, else [] }`; `due`, or `printed` with `reprint` → send `{ ...labelItems(order, opts), mustContain: codes, asked: false }`, plus the notice `SAY.partial` when `askItems(order)` is not empty (the order is still sent). Invoice: `none` → `SAY.allCancelled`; `printed` without `reprint` → `sayAlreadyPrinted(order.invoicePrintedAt)`; otherwise send `{ itemIds: invoiceItemIds(order), mustContain: [order.externalId], markItemIds: [], asked: false }`. `send` keeps the orders' given order, with asked orders moved after the others within each shop.
- `planPickList`: `none` → notice `SAY.nothingToPick`; `printed` without `reprint` → `sayAlreadyPrinted(order.pickListPrintedAt)`; the rest are the list.
- `settle`: an order in `done` and not asked → in `markOrderIds`, and for labels in `markItems` with its `markItemIds`. An order in `done` and asked → marked the same way when its `markItemIds` is not empty, otherwise notice `SAY.askedNotMarked`. In `unchecked` → notice `SAY.unchecked` (`SAY.askedNotMarked` when asked), never marked. In `skipped` → `sayForSkip(reason)`. Orders of a shop in `failed` → `sayForTokenCode(code)`. Orders of a shop in `busyShops` → `SAY.alreadyRunning`. Nothing else is ever marked.
- `pickLines` groups pickable items by lower-cased trimmed SKU plus variation (name plus variation when the SKU is empty), `quantity` is the row count, `orders` the distinct external order ids, `image` the first non-empty image, sorted by SKU then variation.

**Produces** in `print-gate.ts` (no imports):
```ts
export interface Entered { ok: true; shops: string[]; busy: string[]; leave(): void }
export interface Refused { ok: false; reason: 'shops' | 'total'; busy: string[] }
export function createGate(limits?: { total?: number }): { enter(shopIds: string[]): Entered | Refused }
```
One job per shop and `total` jobs (default 2) at once, counted in this process. `enter` takes the shops no running job holds: those are `shops`, the held ones are `busy`. No free shop → `{ ok: false, reason: 'shops' }`; `total` jobs already running → `{ ok: false, reason: 'total' }`. `leave()` frees the shops and the slot; a second call does nothing.

- [ ] **Step 1: Failing tests** in `print-rules.test.mjs` (import `./print-rules.ts`; a helper `item(status, trackingCode, labelPrintedAt = null)` and `order(items, marks = {})` build fixtures):
  - `'a print request is read from a form or from JSON'`: `{ kind: 'label', ids: 'ckaaaaaaaa1, ckaaaaaaaa2,ckaaaaaaaa1' }` → `orderIds` of the two distinct ids, `paper: 'printer'`, `reprint: false`, `ask: false`; `{ kind: 'pick-list', ids: ['ckaaaaaaaa1'], paper: 'a4', reprint: '1' }` → ok with `reprint: true`; `ask: 'yes'` → `ask: false`.
  - `'a bad print request is refused with the seller\'s sentence'`: unknown kind → `ok: false`; no ids → `error === SAY.nothingTicked`; 201 ids → `error === SAY.tooMany`; an id containing `'` or `/` → `ok: false`; unknown paper (also the old value `'label'`) → `ok: false`.
  - `'cancelled and pickable read Daraz statuses'`: `pickable('pending')`, `pickable('ready_to_ship')`, `pickable('')` true; `pickable` false for `canceled`, `returned`, `shipped`, `shipped_back_success`, `delivered`, `failed`; `cancelled('Canceled')` true, `cancelled('shipped')` false.
  - `'a label is asked for items that are still to go, have a tracking code and are not printed yet'`: order with items (tracking, ready_to_ship), (no tracking, pending), (tracking, canceled) → `itemIds` has only the first, `codes` its code.
  - `'a shipped item of a partly shipped order is not asked for again'`: items (tracking A, shipped) and (tracking B, ready_to_ship) → `itemIds` holds only the second, `codes` `['B']`; an order whose items are all shipped or delivered → `itemIds` `[]` and `printState('label', …) === 'none'`.
  - `'an item whose label was printed is left out unless this is a reprint'`: items (A, ready_to_ship, printed) and (B, ready_to_ship, not printed) → one id; with `reprint: true` → two.
  - `'with the per-package switch, one id per tracking code, and every item of that code is marked'`: three pickable items, two sharing a code → two `itemIds`, three `markItemIds`.
  - `'an invoice is asked for every item that is not cancelled'`.
  - `'printState follows the table in the spec'`: label `due` / `printed` / `waiting` / `none` for the four fixtures above; an order with one parcel printed and a second item pending without a code is `printed`, and becomes `due` when that item gets a tracking code; invoice `none` only when every item is cancelled, `due` for a shipped order with no mark; pick list `none` for a shipped order.
  - `'the to-do filter and the rule agree'` (Review Focus 6): for each kind, `unprintedWhere(kind)` `deepEqual`s the object written in the rules above; and for the fixtures (ready with code; shipped with code; one cancelled item plus one ready item; one printed parcel plus one ready unprinted; everything printed; pending without code) `inToDo` is: label → true, false, true, true, false, false; pick-list (no marks) → true, false, true, true, true, true; invoice the same as pick-list.
  - `'planDocuments leaves out what should not be printed and says why'`: a shipped order → `SAY.alreadyShipped`; all cancelled → `SAY.allCancelled`; printed without reprint → a notice starting `Already printed at`; waiting without ask → `SAY.noLabelYet`; none of them in `send`.
  - `'with "ask anyway" a waiting order is sent with its order number to look for'`: `send[0]` has `asked: true`, `mustContain: [externalId]`, `itemIds` = its pickable items; `markItemIds` has one id for a one-item order and is empty for a two-item order.
  - `'a partly labelled order is sent and says so'`: `send` has it with only the coded item, notices hold `SAY.partial`.
  - `'an invoice looks for the Daraz order number'`: `mustContain` `deepEqual` `[externalId]`.
  - `'settle marks only what was found'` (Review Focus 2): orders a (done), b (unchecked), c (skipped busy), d (asked, done, two items), e (asked, done, one item), f (shop in `failed` with `EXPIRED`), g (shop in `busyShops`) → `markOrderIds` `['a','e']`; `markItems` holds a's and e's `markItemIds`; notices: b `SAY.unchecked`, c `SAY.busy`, d `SAY.askedNotMarked`, f `SAY.reconnect`, g `SAY.alreadyRunning`.
  - `'planPickList leaves out orders with nothing to pick and orders already listed'`.
  - `'the pick list adds up rows by SKU and variation'`: two orders with the same SKU and variation three times in total, the same SKU in another variation once, one cancelled row, one shipped row → two lines, quantities 3 and 1, the first line's `orders` holds both order numbers, cancelled and shipped rows are counted nowhere.
  - `'items without a SKU are grouped by name'` and `'SKU matching ignores case and spaces'`.
  - `'an order\'s own lines and tracking codes'`: an order with the same item twice, another once and one cancelled → `orderLines` gives quantities 2 and 1; `trackingCodes` gives each code once and no empty string.
  - `'markColumn names the right column'` for the three kinds; `'printKind accepts only the three kinds'`.
  - `'crossSite is true only for a browser\'s cross-site mark'`: `'cross-site'` true; `'same-origin'`, `'same-site'`, `'none'`, `null` false.
  - `'times are written in Nepal time'`: `nepalTime(new Date('2026-11-29T04:27:00Z'))` is `'29 Nov 2026, 10:12'`; `sayAlreadyPrinted` of that date contains `10:12`.
  - `'a copy line says how old the copy is and when it is stale'`: 9 minutes old, ACTIVE, CONNECTED → text contains `(9 min ago)`, `stale: false`; 31 minutes → `stale: true`; `status: 'PAUSED'` → `stale: true`; `connectionStatus: 'REAUTH_NEEDED'` → `stale: true`; `lastSyncAt: null` → `stale: true` and the "never been copied" text.
  - `'every skip reason and token code has a sentence'`: `sayForSkip('needs-daraz-page') === SAY.needsDarazPage`, `sayForSkip('timeout') === SAY.slow`, `sayForTokenCode('EXPIRED') === SAY.reconnect`, `sayForTokenCode('REFUSED') === SAY.reconnect`, `sayForTokenCode('SETUP') === SAY.setup`, `sayForTokenCode('whatever') === SAY.setup`; `SAY.signedOut`, `SAY.forbidden`, `SAY.crossSite`, `SAY.alreadyRunning`, `SAY.serverBusy` are non-empty.

  `print-gate.test.mjs`:
  - `'one job per shop'`: `enter(['s1'])` ok; a second `enter(['s1'])` → `{ ok: false, reason: 'shops', busy: ['s1'] }`.
  - `'a job with one busy shop enters with the free one'`: s1 held; `enter(['s1','s2'])` → ok, `shops: ['s2']`, `busy: ['s1']`.
  - `'at most two jobs at once'`: jobs on s1 and s2 running; `enter(['s3'])` → `{ ok: false, reason: 'total' }`.
  - `'leaving frees the shop and the slot, and leaving twice is harmless'`.
- [ ] **Step 2:** Run `node --test src/lib/vendor/print-rules.test.mjs src/lib/vendor/print-gate.test.mjs`. Expected: FAIL.
- [ ] **Step 3:** Implement both files.
- [ ] **Step 4:** Run `node --test "src/lib/vendor/*.test.mjs"`. Expected: all PASS. `npx tsc --noEmit`: no new errors.
- [ ] **Step 5:** Commit.

### Task 5: Print pages

**Files:** Create `src/lib/vendor/print-html.ts`, `src/lib/vendor/print-html.test.mjs`.

**Produces** (no imports; shapes are declared locally and match Task 4's structurally):
```ts
export function esc(value: unknown): string                       // & < > " '
export function httpsUrl(value: string | null | undefined): string | null
export function printHeaders(nonce: string): Record<string, string>
export interface Notice { order: string; text: string }           // order: the Daraz order number, or '' for a general line (a stale copy)
export const DARAZ_DOCTYPE = ''                                    // Task 9 decides whether this becomes '<!DOCTYPE html>'
export function darazPage(input: {
  kind: 'label' | 'invoice'; paper: 'printer' | '115x160' | 'a4'; nonce: string
  title: string; summary: string; copyLines: string[]; parts: string[]; notices: Notice[]
}): string
export function pickListPage(input: {
  nonce: string; vendorName: string; shopNames: string[]; printedAt: string; copyLines: string[]
  lines: { sku: string; name: string; variation: string; image: string | null; quantity: number }[]
  orders: { externalId: string; shopName: string; customerName: string; city: string; trackingCodes: string[]; items: { name: string; variation: string; quantity: number }[] }[]
  notices: Notice[]
}): string
export function messagePage(input: { title: string; text: string; notices?: Notice[] }): string
```
`printHeaders` returns exactly:
- `Content-Type: text/html; charset=utf-8`
- `Content-Security-Policy: sandbox allow-scripts allow-modals; default-src 'none'; script-src 'nonce-<nonce>'; style-src 'unsafe-inline'; img-src data: https:; font-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'`
- `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store`, `X-Robots-Tag: noindex`

These headers stop script, cookies, forms, connections and frames. They do not stop a `<meta http-equiv=refresh>` while `allow-scripts` is on; that is `tidy()`'s job (Task 3), and `darazPage` is only ever given parts that went through it.

`darazPage` order of output: `DARAZ_DOCTYPE`, `<meta charset>` and `<meta name="viewport" content="width=device-width, initial-scale=1">` (the only two `<meta` on the page, both ours and neither `http-equiv`; the viewport was added in review, because without it a phone shrinks the bar past reading), escaped `<title>`, our `<style>`, our `<script nonce data-auto>`, our bar `<div class="bp-bar">` (title, `summary`, Print button `#bp-print`, "If nothing happens, press Ctrl+P", the paper line, the `copyLines`, the notices), then the parts joined with Daraz's separator, then, only when there are notices, `<div class="bp-leftout">`: the heading "Not in this print" and each notice with its order number and text, all escaped. Our classes and ids start with `bp-`.

- **Automatic print.** The script tag carries `data-auto="1"` when `notices` is empty and `data-auto="0"` otherwise. The script wires `#bp-print` to `window.print()` and calls `window.print()` on load only for `data-auto="1"`. With any notice the seller reads the bar first and presses Print.
- **Print rules.** `.bp-bar` hidden in print; `.bp-leftout` hidden on screen, shown in print, starting on a new page; `body` margin 0 in print; `hr` invisible and zero-height but still breaking the page. Paper `printer` → `@page { margin: 0 }` with no `size` (the seller's own label stock is picked in the browser's print dialog); paper `115x160` → `@page { size: 115mm 160mm; margin: 0 }`; paper `a4` and all invoices → `@page { size: A4; margin: … }`. The paper line in the bar: `printer` → "Choose your label size in the print dialog."; `115x160` → "Page size is set to 115 by 160 mm."; `a4` → "Prints on A4."
- The parts are inserted as given, not escaped and not altered.

`pickListPage` and `messagePage` start with `<!DOCTYPE html>`; the pick list follows the look of `packingSlipCompact()` in `src/lib/print/order-documents.ts` (Segoe UI 12px, mm units, `#16A34A`, `.psc-*`-style rows that never split across pages, `print-color-adjust: exact`) with its own copy of the few rules it needs, a thumbnail cell of fixed mm size, the `copyLines` printed under the header, the same nonce'd script with the same `data-auto` rule, the notices in a screen-only bar, and the same printed "Not in this print" page when there are notices. `messagePage` has no script.

- [ ] **Step 1: Failing tests** in `print-html.test.mjs`:
  - `'esc turns the five characters into entities'`.
  - `'httpsUrl keeps https and drops everything else'`: `https://x/a.png` kept; `http://x/a.png`, `javascript:alert(1)`, `data:text/html,x`, `//x/a.png`, `''`, `null` → `null`.
  - `'the print headers lock the page down'` (Review Focus 5): with `csp = printHeaders('abc')['Content-Security-Policy']`: `csp.startsWith('sandbox allow-scripts allow-modals;')`; none of `allow-same-origin`, `allow-forms`, `allow-popups`, `allow-top-navigation` appear; the `script-src` directive is exactly `script-src 'nonce-abc'`; `default-src 'none'`, `connect-src 'none'`, `form-action 'none'`, `base-uri 'none'` are present; `Cache-Control` is `no-store`; `Referrer-Policy` is `no-referrer`.
  - `'our script comes before anything Daraz wrote, and only ours has the nonce'`: `darazPage` with parts `['<div id="p1">one</div>', '<div id="p2">two</div>']` → `indexOf('nonce="abc"') < indexOf('id="p1"')`; `nonce=` occurs exactly once.
  - `'the page has exactly two meta tags, both ours, and neither can send the tab elsewhere'`: `out.match(/<meta[^>]*>/gi)` is exactly the charset tag and the viewport tag, and `!/http-equiv/i.test(out)`. (One tag before the review; the viewport tag is ours and is not `http-equiv`, so the control is unchanged: `tidy()` still removes every `<meta>` of Daraz's.)
  - `'Daraz parts are passed through untouched and joined with Daraz\'s separator'`: output contains `'<div id="p1">one</div>\n<hr style=\'page-break-after: always;border-top: 3px dashed;\'/>\n<div id="p2">two</div>'`.
  - `'the title, the summary, the copy lines and the notices are text, never markup'`: each given `<img src=x onerror=alert(1)>` appears only as `&lt;img …`.
  - `'a page with nothing to say prints by itself; a page with a notice waits'`: no notices → contains `data-auto="1"` and no `bp-leftout`; one notice → contains `data-auto="0"`.
  - `'what was left out is also on the last printed page'`: notices `[{ order: '2145', text: 'x' }]` → the output contains `class="bp-leftout"` after the last part, with `2145` inside it.
  - `'paper sets the page rule'`: `printer` → an `@page` rule with `margin: 0` and no `size:` anywhere in the style; `115x160` → contains `115mm 160mm`; `a4` → contains `size: A4` and not `115mm`; `kind: 'invoice'` with paper `printer` → still A4.
  - `'the Daraz page starts with whatever DARAZ_DOCTYPE says'`: `out.startsWith(DARAZ_DOCTYPE + '<meta')`.
  - `'the pick list shows hostile names as text'` (Review Focus 5): a line named `<script>alert(1)</script>` and a customer named `"><b>x` → `!out.includes('<script>alert')`, `out.includes('&lt;script&gt;')`, `!out.includes('<b>x')`.
  - `'the pick list only loads https thumbnails'`: image `javascript:alert(1)` → no `<img` for that line; `https://x/a.png` → `<img src="https://x/a.png"`.
  - `'the pick list carries quantities, order numbers, a box per row and the age of the copy'`: quantity `4` in its line, each order's `externalId` present, the copy line present, starts with `<!DOCTYPE html>`.
  - `'a message page is plain and has no script'`.
- [ ] **Step 2:** Run `node --test src/lib/vendor/print-html.test.mjs`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `node --test "src/lib/vendor/*.test.mjs"`. Expected: all PASS. `npx tsc --noEmit`, `npm run lint`: no new errors.
- [ ] **Step 5:** Commit.

### Task 6: Queries, the print service, the routes and the middleware

**Files:** Modify `src/lib/vendor/queries.ts`, `src/app/api/vendor/orders/route.ts`, `src/middleware.ts`, `scripts/daraz/read-only.test.mjs`. Create `src/lib/vendor/print.ts`, `src/app/api/vendor/orders/print/route.ts`, `src/app/api/vendor/orders/print-marks/route.ts`, `src/app/api/vendor/orders/ticked/route.ts`.

**Consumes:** `requireVendor`, `VendorAccess` (piece 1; `access.vendorName` is the pick list's header); `readAccessToken` (Task 2); `fetchJob`, `newBudget` (Task 3); everything from Tasks 4 and 5; `body`, `notFound` from `src/lib/vendor/http.ts`.

**Produces:**
```ts
// queries.ts: access first, WHERE built from it, as every function there.
export interface OrderFilters { shopId?: string | null; state?: string | null; q?: string | null; page?: number; unprinted?: string | null }
export async function ordersForPrint(access: VendorAccess, orderIds: string[]): Promise<{ orders: PrintOrder[]; shops: PrintShop[] }>
//   where { id: { in: orderIds }, shopId: { in: access.shopsWith('orders.view') } }; select only what PrintOrder needs
//   (items with their labelPrintedAt) plus, per shop involved: name, status, connection.status, connection.lastSyncAt.
//   ordered by shop name, then placedAt ascending, then externalId. Empty when the caller has no shops.
//   tokensEnc is never selected.
export async function markPrinted(access: VendorAccess, orderIds: string[], kind: 'invoice' | 'pick-list', at: Date | null): Promise<number>
//   updateMany with the same where; data { [markColumn(kind)]: at }; returns count.
export async function markLabels(access: VendorAccess, labels: { orderId: string; externalItemIds: string[] }[], at: Date): Promise<number>
//   first narrows the order ids with the same where; then, in one transaction, sets labelPrintedAt = at on those orders and on
//   their items whose externalItemId is in the given lists (where orderId in the narrowed ids). Returns the order count.
export async function markLabelsByHand(access: VendorAccess, orderIds: string[], at: Date | null): Promise<number>
//   narrows the same way. at set: the orders and every item of them that is still to go (NOT DONE_WORDS, from print-rules).
//   at null: the orders and every item of them. Returns the order count.
export async function tickedState(access: VendorAccess, orderIds: string[], now = new Date()): Promise<{
  now: string
  orders: { id: string; shopId: string; externalId: string; labelPrintedAt: string | null; invoicePrintedAt: string | null; pickListPrintedAt: string | null
            print: { label: PrintState; invoice: PrintState; pickList: PrintState } }[]
  shops: { id: string; name: string; copy: string; age: string; warning: string | null }[]
  //   copy from copyLine().text, age from ageText(), warning = sayStale(...) when copyLine().stale, else null
}>
//   built from ordersForPrint and printState; orders that are not the caller's are simply absent.

// print.ts: server only. Imports prisma, ./queries, ./print-rules, ./print-html, ./print-gate and, by relative path,
// scripts/daraz/token-read.mjs and documents.mjs. Nothing else from scripts/daraz.
export const PRINT_BUDGET_MS = 45_000
export async function printResponse(access: VendorAccess, request: PrintRequest): Promise<Response>
```
`listOrders`: when `printKind(filters.unprinted)` is set, add `unprintedWhere(kind)` to the `AND` array (build the array so it works with and without `q`) and **leave the `state` clause out**: the joined order status would hide an order with one cancelled item and one item still to go. Without `unprinted`, `state` works as today. Each order returned gains `print: { label, invoice, pickList }` from `printState` (its items are already loaded). The route passes `sp.get('unprinted')` and returns each shop as `{ id, name, status, lastSyncAt }` (`listShops` already selects `status` and `connection.lastSyncAt`).

`printResponse`, in this order:
1. `start = Date.now()`. `ordersForPrint`; none → `messagePage(SAY.notFound)`, 404.
2. General notices: for each shop involved whose `copyLine(shop, now).stale` is true, `{ order: '', text: sayStale(shop.name, ageText(shop.lastSyncAt, now)) }`. `copyLines` for the page are every involved shop's `copyLine(...).text`.
3. `pick-list`: `planPickList(orders, { reprint })`; nothing in the list → message page with the notices, 409. Otherwise `pickLines`, `pickListPage` (vendor name from `access.vendorName`, `printedAt` from `nepalTime`), `markPrinted(access, ids, 'pick-list', now)`, 200.
4. `label` / `invoice`: `planDocuments(kind, orders, { reprint, ask, perTrackingCode: LABEL_PER_TRACKING_CODE })`. Nothing to send → message page with the notices, 409.
5. Group `send` by `shopId`, dropping any shop for which `access.can('orders.view', shopId)` is false. `gate.enter(shopIds)` on a module-level `createGate()`: `reason: 'shops'` → message page `SAY.alreadyRunning`, 409; `reason: 'total'` → message page `SAY.serverBusy`, 429. Shops in `busy` are not fetched and go to `settle` as `busyShops`.
6. **One clock for the request.** Create `budget = newBudget({ deadline: start + PRINT_BUDGET_MS })` and `signal = AbortSignal.timeout(PRINT_BUDGET_MS)` once, here, before any shop is touched, and pass those two objects to the one `fetchJob(kind, shops, { readToken: shopId => readAccessToken(db, shopId), budget, signal })` call, with `db` the same Prisma adapter as the price-push route. Nothing inside the shop loop creates a deadline or a signal. `gate.leave()` runs in a `finally`.
7. `settle(kind, send, result, busyShops)` gives the marks and the per-order notices. Log each `failed` entry's `message` with the shop slug via `console.error`; never log or return a token, `err.cause` or `err.stack`.
8. Mark: labels → `markLabels(access, markItems, now)`; invoices → `markPrinted(access, markOrderIds, 'invoice', now)`.
9. At least one part → `darazPage` (`summary` such as "35 orders ready, 5 left out"; notices carry the Daraz order number, not our id), 200. No part → `messagePage` listing the notices; status 409 when every reason is the seller's to fix (no label yet, shipped, cancelled, already printed, not connected, reconnect, already running), 503 for `setup`, 504 when every reason is `slow`, otherwise 502.
10. Every response is `new Response(html, { status, headers: printHeaders(nonce) })` with a fresh `nonce` from `crypto.randomUUID()`.

Routes (all `export const dynamic = 'force-dynamic'`):
- `POST /api/vendor/orders/print`: `requireVendor('orders.view')`; on refusal answer a `messagePage` with the gate's status and `printHeaders`, not the gate's JSON: 401 → `SAY.signedOut`, 403 → `SAY.forbidden`. `crossSite(req.headers.get('sec-fetch-site'))` → 403 message page `SAY.crossSite`. Read the fields from `req.formData()` when the content type is a form, else from `body(req)` (`ids` or `orderIds`, `reprint`, `ask`). `parsePrintRequest`; bad → 400 message page with its sentence. Then `printResponse`.
- `POST /api/vendor/orders/print-marks`: gate (JSON refusals as usual); `body(req)` → `{ orderIds, kind, printed }`; validate ids with `parsePrintRequest`'s rules and `printed` as a boolean, else 400 `{ error }`; `label` → `markLabelsByHand(access, ids, printed ? new Date() : null)`, the other two → `markPrinted(...)`; 0 → `notFound()`; else `Response.json({ updated })`.
- `POST /api/vendor/orders/ticked`: gate (JSON refusals as usual); `body(req)` → `{ orderIds }`, validated the same way (at most `MAX_PRINT_ORDERS` × 5 ids, else 400); `Response.json(await tickedState(access, ids))`. A read: it writes nothing. Ids that are not the caller's give no row and no error.

Middleware (`src/middleware.ts`, the `/api/vendor/` branch): when there is no role and `pathname === '/api/vendor/orders/print'`, return `new NextResponse(messagePage({ title: 'Signed out', text: SAY.signedOut }), { status: 401, headers: printHeaders(crypto.randomUUID()) })` in place of the JSON. Every other vendor path keeps the JSON 401. The middleware still refuses the request itself; nothing is passed through to the route without a session. `print-html.ts` and `print-rules.ts` have no imports, so the middleware can import them.

- [ ] **Step 1: Failing test.** Extend `scripts/daraz/read-only.test.mjs` with `'the web print code reaches Daraz only through the two read-only modules'`: the text of `src/lib/vendor/print.ts`, `src/app/api/vendor/orders/print/route.ts`, `.../print-marks/route.ts` and `.../ticked/route.ts` contains none of `tokens.mjs`, `darazPost`, `getAccessToken`, `push-price`, `tokensEnc`, `DARAZ_TOKEN_RENEW`, `document.write`; `print.ts` contains both `token-read.mjs` and `documents.mjs`; and `print.ts` contains `AbortSignal.timeout(` exactly once. Add `'the still-to-go words are written in one place'`: `src/lib/vendor/queries.ts` contains `DONE_WORDS` and does not contain the exact text `'shipped'` or `'deliver'` (quotes included). The existing `CLOSED_WORDS` list there (`'delivered'`, `'shipped_back'`, …) serves the Open / Closed chips and is left as it is. Run `node --test scripts/daraz/read-only.test.mjs`. Expected: FAIL, files missing.
- [ ] **Step 2:** Implement the queries, then `print.ts`, then the routes, then the middleware change.
- [ ] **Step 3:** Run `node --test "scripts/daraz/*.test.mjs" "src/lib/vendor/*.test.mjs"`. Expected: all PASS. `npx tsc --noEmit`, `npm run lint`: no new errors.
- [ ] **Step 4:** With `npm run dev` against the local database, signed in as an admin, in the browser console on `/vendor/orders`: post `kind=pick-list` with one real local order id to `/api/vendor/orders/print` (`fetch` with a JSON body). Expected: status 200, `content-security-policy` starts with `sandbox`, the body contains the order number and a "Daraz orders as copied at" line, and the order's `pick_list_printed_at` is now set. Post the same again: 409 and "Already printed at". Again with `reprint: '1'`: 200. Post a made-up id: 404 and the "could not be found" sentence. Post the order id to `/api/vendor/orders/ticked`: its `print.pickList` is `printed`. Post a pick list for one order whose items are all shipped together with one good order (`reprint: '1'`): 200, the body names the shipped order with "Nothing in this order is waiting to be picked", contains `data-auto="0"` and a `bp-leftout` block, and the shipped order's mark stays null. In a private window with no session, post the form to `/api/vendor/orders/print`: status 401, a readable page saying "You are signed out", `content-type` `text/html`. This step makes no Daraz call.
- [ ] **Step 5:** Commit.

### Task 7: Orders page: ticks, print bar, marks, filter

**Files:** Modify `src/app/(vendor)/vendor/orders/page.tsx`. Create `src/components/vendor/PrintBar.tsx`, `src/components/vendor/PrintedMarks.tsx`.

**Consumes:** `GET /api/vendor/orders?unprinted=`, `POST /api/vendor/orders/print` (form post), `POST /api/vendor/orders/print-marks`, `POST /api/vendor/orders/ticked` (Task 6); `Button`, `Dialog`, `Pill`, `ErrorNote`, `OkNote`, `api`, `ago`, `card`, `when` from `src/components/vendor/ui.tsx`.

**Produces:**
- Each order row gets a tick box that is a sibling of the row's expand button (a button cannot hold a checkbox), with a label naming the order, and a 44px touch target. A tick box above the list ticks or clears everything on the page. Ticks live in a `Map<orderId, { externalId: string }>` in the page and survive paging, searching and filter changes. Nothing about an order's label or marks is kept in the Map: that always comes fresh from the server (`ticked` route), so it cannot go stale at tick time.
- `PrintedMarks({ label, invoice, pickList, print })`: the three marks for an order, each either printed (with the time from `when()` readable without hovering) or not printed; for labels, "more labels to print" when the order has a label time and `print.label` is `due`. Colour is never the only signal.
- A filter group "Not printed" with Labels, Invoices, Pick list (one at a time, pressing the active one clears it), in the existing chip row, sending `unprinted`. While one is active the Open / All / Closed chips are shown switched off (`aria-disabled`, not pressed) and `state` is not sent, because the server ignores it then. Its empty state for Labels: "No orders are waiting for a label. Orders appear here once Daraz gives them a tracking number."
- The list reloads (`reload()` from `useLoad`) on window `focus`, on `visibilitychange` to visible, and every 60 seconds while the document is visible. The page header's sub-text becomes: "Orders placed in your Daraz shops, copied every 15 minutes. Print labels, invoices and pick lists here; pack and mark them ready in Daraz Seller Center." followed by, per shop, "TrendWave copied 9 min ago" from the shops' `lastSyncAt` and `ago()`.
- `PrintBar({ ticked, visibleIds, onTicked, onReload })`: shown while anything is ticked, fixed to the bottom above the phone's tab bar and clear of the safe-area inset, not covering the pager on desktop. Shows "N ticked", and "M not on this page" whenever M > 0, **Print**, Clear.
- **The dialog.** Opening it posts the ticked ids to `/api/vendor/orders/ticked` and shows a short loading state. Ticks whose id did not come back are dropped. Then, from the answer:
  - a line per shop with its `copy` text; for a shop with a `warning`, that sentence in a warning block above the choices (the server's own words, not rebuilt on the client);
  - **Shipping labels**: "14 ticked: 3 new, 9 already printed, 2 with nothing to print (shipped or cancelled)" (counts of `print.label` `due`, `printed` and `none`), with **Print the 3 new ones** (sends the `due` ids) and, when any are `printed`, **Print all 12 again** (sends `due` and `printed` ids with `reprint=1`). Orders in state `none` are never sent. When some are `waiting`: "8 of 12 have a label in our copy (copied from Daraz 9 min ago)" (the age from the shop's `age`, left out when more than one shop is involved) and **Ask Daraz for the other 4 anyway** (sends the `due` and `waiting` ids with `ask=1`). The label choices are never disabled because of what our copy says; they are disabled only when there is nothing at all to send. The paper choice: "My label printer's own size" (`printer`, the default), "115 × 160 mm" (`115x160`), "A4" (`a4`), remembered in `localStorage`.
  - **Invoices** and **Pick list**: the same "new / already printed" line and the same two buttons, without paper and without "ask".
  - then "Mark as printed" / "Mark as not printed" for a chosen paper, for all ticked orders.
  - More than 200 ids to send: that button is disabled with "Print up to 200 orders at a time."
- Printing submits a real hidden `<form method="post" action="/api/vendor/orders/print" target="_blank" rel="noopener">` with inputs `kind`, `ids` (comma-joined), `paper`, `reprint`, `ask`, from the click handler (`requestSubmit()`), so the answer opens as its own page with its own headers. No `fetch` of the document, no `window.open('')`, no `document.write`.
- **After a print is sent** the bar remembers the kind, the ids sent and each one's mark from the `ticked` answer. The print buttons stay disabled until the window has focus again, and for 15 seconds at most. The dialog says "Opening in a new tab. A large batch can take up to a minute." The bar then asks `/ticked` again when the window or tab regains focus and every 5 seconds for up to 90 seconds; the first answer in which a sent order's mark for that kind has changed, or the last answer, ends the wait and produces the **result line**:
  - "Labels: 35 marked as printed, 5 not marked. The print tab says why. The 5 are still ticked." The newly marked orders are unticked; the others stay ticked, so pressing Print again sends only those.
  - "Did they print?" with **Yes** (dismisses the line) and **No, unmark them** (one call to `print-marks` with `printed: false` for exactly the newly marked ids, which are then ticked again).
  - When nothing was marked: "No order was marked as printed. The print tab says why."
  The list is reloaded when the result line appears and after every "Mark as…".
- The page's `Order` type gains `labelPrintedAt`, `invoicePrintedAt`, `pickListPrintedAt` (`string | null`) and `print`; the page's shop type gains `status` and `lastSyncAt`.

- [ ] **Step 1:** Load the `ecommerce:ui-ux-pro-max` and `frontend-design:frontend-design` skills. Read `src/components/vendor/ui.tsx` and `VendorShell.tsx` (the fixed top and bottom bars and their z-index) and reuse their pieces and tokens. No new colours, no new dialog.
- [ ] **Step 2:** Build the row tick boxes, `PrintedMarks`, the filter, the reloads and `PrintBar`.
- [ ] **Step 3:** `npx tsc --noEmit`, `npm run lint`: no new errors.
- [ ] **Step 4:** In the browser as an admin on the local database, pressing only **Pick list** and the "Mark as…" buttons (Shipping labels, Invoices and "Ask Daraz anyway" would call Daraz, which is Task 9's step alone; open the dialog and read their lines, do not press them):
  - tick orders on two pages: the count holds and "M not on this page" shows;
  - print a pick list: a new tab opens with the list (and with the print dialog when the shop's copy is fresh; on a local database that is not being synced the stale warning shows and Print must be pressed); back on the orders tab the result line appears, the printed orders are unticked and the marks show; "No, unmark them" clears the marks and ticks them again;
  - print the same orders again: the dialog says they are already printed and offers "Print all again";
  - the "Not printed, Pick list" filter no longer shows printed orders and the Open / All / Closed chips are switched off while it is on; "Mark as not printed" brings the orders back;
  - tick an order whose items are all shipped together with a good one: the dialog's Pick list line says "1 with nothing to print", and the printed list holds only the good order;
  - with a shop whose `last_sync_at` is older than 30 minutes (true of any local database that is not being synced): the dialog shows the stale-copy warning, the pick list's print tab shows it too and does not open the print dialog by itself, and the print preview's last page is "Not in this print";
  - tick only orders with no tracking code: the Shipping labels line reads "0 of N have a label in our copy" with the age of the copy, and "Ask Daraz for the other N anyway" is offered and enabled (do not press it);
  - in a second browser window as another member, mark an order as printed: within a minute, or on focus, the first window shows the mark without a manual reload;
  - at 360px wide nothing scrolls sideways, the bar does not cover the bottom tabs, and every control is reachable with the keyboard. As a packer the same works for their shop.
- [ ] **Step 5:** Commit.

### Task 8: Isolation check

**Files:** Modify `scripts/vendor/isolation-check.mjs`.

**Consumes:** The routes of Task 6.

**Produces:** New checks in the existing script. Nothing in it can reach Daraz: A's shops have no connection and B's holds an unopenable marker, so every label or invoice request must end before a Daraz call. No check sends `ask`.

Changes to the helpers:
- `call()` also returns `headers` (the response's `Headers`), and takes an optional fifth argument of extra request headers.
- `callForm(profile, path, fields)`: the same, posting `application/x-www-form-urlencoded`.
- `order(shop, externalId, { status = 'ready_to_ship', items } = {})` seeds its item with `sku 'ISO-SKU'`, `variation 'Red'`, `tracking_code` `${externalId}-TRK` and the given status; `items` (a list of `{ status }`) seeds several items, each with its own tracking code, and sets the order's `status` to the item statuses joined with `, `.
- `snapshotB()` orders query becomes `SELECT id, status, label_printed_at, invoice_printed_at, pick_list_printed_at FROM marketplace_orders WHERE shop_id = $1`, and it also reads `label_printed_at` of B's items.
- `marks(orderId)` reads the three columns of one order directly; `itemMarks(orderId)` the `label_printed_at` of its items.

Checks to add, with these names:
- Section 1: `signed-out print gets a readable page, not JSON`: `POST /api/vendor/orders/print` with no session → status 401 AND `content-type` starts with `text/html` AND `content-security-policy` starts with `sandbox` AND the body contains "signed out". `signed-out caller gets 401` for `/print-marks` and `/ticked` (JSON). `a customer with no vendor is refused POST /api/vendor/orders/print` (three kinds, 403, a page), `.../print-marks` and `.../ticked` (403), appended to the existing loop.
- Section 2 (owner of A reaching for B):
  - `owner of A cannot print B's order` for each of `label`, `invoice`, `pick-list` with `ids: [oB1.id]`: status 404 and the body does not contain `ISO-B1-1`.
  - `owner of A printing a mixed pick list gets only A's orders`: ids `[oA1.id, oA2.id, oB1.id]` → 200, body contains `ISO-A1-1` and `ISO-A2-1`, not `ISO-B1-1`, not `ISO Street`.
  - `a pick list is served locked down`: its `content-security-policy` starts with `sandbox`, does not contain `allow-same-origin`, contains `script-src 'nonce-`; `cache-control` is `no-store`; the body contains exactly one `<meta`.
  - `printing marks only the caller's orders`: `marks(oA1.id).pick_list_printed_at` is set; B's are null.
  - `an order already printed is left out unless "print again" is chosen`: the same pick list for `[oA1.id]` again → 409 and the body contains "Already printed at"; with `reprint: '1'` → 200.
  - `a pick list by form post works the same` (through `callForm`, with `reprint=1`).
  - `owner of A cannot mark B's order`: `POST /print-marks` `{ orderIds: [oB1.id], kind: 'label', printed: true }` → 404. With `[oA2.id, oB1.id]` → 200 `{ updated: 1 }`, `itemMarks(oA2.id)` set, and B's order and items still null.
  - `owner of A asking about ticked orders sees only their own`: `POST /ticked` `{ orderIds: [oA1.id, oB1.id] }` → 200, `orders` has exactly `oA1.id`, the body does not contain `ISO-B1-1` or B's shop name.
  - `owner of A filtering "not printed" by B's shop gets nothing`: `GET /api/vendor/orders?unprinted=label&shopId=${B1.id}` → total 0.
  - `"not printed" is a to-do list` (seed these two orders just before this check so earlier counts are untouched: `oA1s = order(A1, 'ISO-A1-SHIPPED', { status: 'shipped' })` and `oA1m = order(A1, 'ISO-A1-MIXED', { items: [{ status: 'ready_to_ship' }, { status: 'canceled' }] })`; clear A1's marks first): `GET ...?unprinted=label&shopId=${A1.id}` lists `ISO-A1-1` and `ISO-A1-MIXED` and not `ISO-A1-SHIPPED`; the same with `&state=open` added gives the same list (the mixed order's status contains "cancel", so `state=open` alone would hide it); `unprinted=pick-list` and `unprinted=invoice` also leave `ISO-A1-SHIPPED` out.
  - `marking a label by hand takes the order off the to-do list and unmarking brings it back`: `print-marks` `{ orderIds: [oA1.id], kind: 'label', printed: true }` → `unprinted=label` no longer lists `ISO-A1-1`; `printed: false` → it is listed again and `itemMarks(oA1.id)` are null.
  - `a label for a shop that is not connected ends before Daraz`: owner of A, `kind: 'label'`, `[oA1.id]` → 409, body contains "not connected to Daraz", `marks(oA1.id).label_printed_at` null.
  - `a label for an order that already shipped is not asked for`: owner of A, `kind: 'label'`, `[oA1s.id]` → 409, body contains "already been shipped".
  - `a shop whose tokens cannot be opened fails closed`: owner of B, `kind: 'label'`, `[oB1.id]` → 503, body contains "not set up on this server" and not `SECRET_MARK`, B's label mark null. Place it before the `nothing of B changed` check: it must leave B unchanged.
  - `a print request from another site is refused`: owner of A with header `Sec-Fetch-Site: cross-site` → 403 and the body contains "not started from the orders list". If Node's fetch will not send that header, drop this check and rely on Task 4's test; say so in the commit message.
  - The existing `nothing of B changed` check now also proves no mark reached B's orders or items.
- Section 3 (packer on A1):
  - `packer can print a pick list for their shop` → 200 and `marks(oA1.id).pick_list_printed_at` set (clear A1's marks first).
  - `packer can mark their shop's order` → 200 `{ updated: 1 }`.
  - `packer cannot print an order of the other shop` for the three kinds with `[oA2.id]` → 404.
  - `packer printing a mixed pick list gets only their shop` → body contains `ISO-A1-1`, not `ISO-A2-1` (send `reprint: '1'`).
  - `packer cannot mark an order of the other shop` → 404, and `marks(oA2.id)` unchanged from before the packer's requests.
  - `packer asking about a ticked order of the other shop gets nothing` → `POST /ticked` `{ orderIds: [oA2.id] }` → 200 with `orders` empty.
- Section 8: `a suspended vendor's packer cannot print`, `... cannot mark` and `... cannot ask about ticked orders` → 403 while A is suspended; `a removed member cannot print` → 403 after removal.
- Section 10's token scan already covers the new HTML and JSON bodies.

- [ ] **Step 1:** Add the helpers and checks.
- [ ] **Step 2:** Run `node scripts/vendor/isolation-check.mjs` against `npm run dev` on the local database. Expected: `all N checks passed` with N larger than before; note N for Task 10. Fix any route that fails, never the assertion.
- [ ] **Step 3:** Commit.

### Task 9: Manual verification against Daraz (read-only)

This is the only place in the plan where the real Daraz API is called. It needs the owner's go-ahead, because it shows real customers' labels in a browser on a developer machine and puts a few of them through the owner's printer. It reads documents and changes nothing on Daraz. Nothing fetched here is saved to disk, pasted into a file, or committed; paper printed here is the owner's to keep or destroy.

**Files:** Modify `docs/superpowers/specs/2026-11-29-daraz-order-tools-design.md` (the "Unverified" list), and the constants named below if a finding requires it.

- [ ] **Step 1: MANUAL, READ-ONLY, REAL DARAZ.** On a machine whose local database holds the platform's two shops with their sealed tokens, with `DARAZ_TOKEN_RENEW` and `DARAZ_TOKEN_FORCE_RENEW` absent from `.env.local` and from the shell (check with `node -e "console.log(process.env.DARAZ_TOKEN_RENEW)"` and by reading `.env.local`), run `npm run dev`, sign in as an admin, open `/vendor/orders`, and through the panel only (no scripts, no direct API calls). A local copy is usually more than 30 minutes old, so every print would carry the stale-copy warning and wait for the Print button. To see the automatic print dialog as a seller will, do this check right after the local database was refreshed from production, or set `last_sync_at` to now on the two local `daraz_connections` rows by hand first (local database only; write it down, it is not one of the fields item 11 compares). Then:
  1. Tick two ready-to-ship orders of one shop and print Shipping labels, then Invoices. The new tab shows both documents and opens the print dialog. Compare each on screen, and as "Save as PDF", with the same order printed from Daraz Seller Center: same layout, barcodes present and scannable from the PDF with a phone. Both orders show "Label printed" and "Invoice printed" afterwards, which also confirms the presence check found the tracking numbers in the labels and the order numbers in the invoices (Unverified 11). If either order came back "could not be matched", look at what text the document does carry and record it.
  2. In the print tab's developer tools: the console shows no script from `g.alicdn.com` running; `document.cookie` is empty; `fetch('/api/vendor/me')` fails or answers 401; the response header is the one from Task 5; `document.querySelectorAll('meta').length` is 2 (ours: the charset and the viewport), so no `<meta` of Daraz's reached the page.
  3. Paper, on screen: Save as PDF with paper "My label printer's own size" and with "115 × 160 mm": exactly one page per label, nothing spilling onto a second page. With "A4": one label per sheet. If the layout is off, try `DARAZ_DOCTYPE = '<!DOCTYPE html>'` and keep whichever matches Seller Center.
  4. Paper, for real: on the owner's actual label printer, print two labels with "My label printer's own size", picking the stock in the browser's print dialog. Nothing is cropped, and a phone scans the barcode from the paper. Write the stock size down (Unverified 15). If the stock is 100 by 150 mm and the label is cropped or shrunk badly, add the fourth paper choice "100 × 150 mm, scaled to fit" (a print-only scale of about 0.87 on the label boxes), print again and scan again before keeping it.
  5. From an Android phone signed in as a packer: tick two orders, print a pick list and one label to whatever printer or "Save as PDF" the phone offers. The print tab opens, the Print button works, and the orders tab shows the result line on return.
  6. Tick an order with two or more items packed together: note whether one label or several identical ones come back (Unverified 2).
  7. Tick as many ready-to-ship orders as exist, up to 60: note whether groups of 20 are accepted, how long the job takes, and whether the labels come back in the order of the pick list's checklist. Then watch the next orders-sync run (the panel's Sync log, or the cron's output): it is not FAILED and does not mention `ApiCallLimit` (Unverified 13). While that 60-order print is still loading, press Print for the same shop once more: the second tab says "A print for this shop is already running."
  8. Tick an order that has no tracking code together with one that has: the first is named as left out, the second prints, the print dialog does not open by itself, and the last printed page lists the first.
  9. **An id without a document, really sent** (Unverified 4 and 12). Find an order that was cancelled on Daraz after it got a tracking code and whose items our copy still shows as ready to ship (a developer machine's copy is not being refreshed, so any order cancelled on Daraz since that copy was taken qualifies). If none can be found, write down that this case could not be exercised and rely on item 10, which also sends Daraz an id that has no label. Tick it together with a good ready-to-ship order and print Shipping labels. Record what happened: the good one printed and was marked; the bad one was left out ("no document") or printed but not marked. Record from the server log whether Daraz failed the group call or answered with one label missing.
  10. **A pending item, really sent** (Unverified 6 and 12). Tick a still-pending order together with a ready-to-ship one and print Invoices; then, for labels, press "Ask Daraz for the other 1 anyway" with the same two ticked. Record Daraz's answer for the pending order in each case, and whether an asked label that did print carries the Daraz order number (it is then marked for a one-item order; if labels do not carry the order number, write that down: asked orders will always need marking by hand, and asked orders should then be fetched one per call).
  11. Afterwards, check `daraz_connections` for both shops: `updated_at`, `expires_at` and `tokens_enc` are what they were before this step.
- [ ] **Step 2:** Record each finding beside its number in the spec's "Unverified" list (verified on the date, with the answer). Apply what follows from them: `CHUNK_ITEMS`, `MAX_CALLS`, `LABEL_PER_TRACKING_CODE`, `DARAZ_DOCTYPE`, the default paper and the print rules per paper, the pick list's order, the group size for asked orders. Update the affected tests first, then the code; run `node --test "scripts/daraz/*.test.mjs" "src/lib/vendor/*.test.mjs"`, `npx tsc --noEmit`, `npm run lint`. If a constant that changes what is sent to Daraz was altered, repeat the relevant part of Step 1 once.
- [ ] **Step 3:** If any browser will not print from the sandboxed page, switch to the spec's fallback (no `allow-scripts`, no `allow-modals`, no script, a "Press Ctrl+P to print" line), update Task 5's header test to match, and say so in the spec. `tidy()` keeps removing `<meta>` tags either way.
- [ ] **Step 4:** Commit. The commit contains no fetched document and no customer detail.

### Task 10: Deployment note for the owner

**Files:** Create `docs/daraz-order-tools-deploy.md`, in the style of `docs/vendor-foundation-deploy.md`.

**Produces:** The exact order for production, each step with its command and what to see:
1. Back up the database (`scripts/ops/backup-db.sh`).
2. Find where `DARAZ_TOKEN_RENEW=1` is set: `grep -n DARAZ_TOKEN_RENEW .env.local`, `crontab -l | grep -n DARAZ`, `pm2 env <id> | grep DARAZ`. What it should be: on the cron lines of the Daraz jobs only. If it is in `.env.local` or in pm2's environment, the website's own "update price on Daraz" button can renew tokens too; say how to move it (prefix the cron commands with `DARAZ_TOKEN_RENEW=1`, remove it from `.env.local`, restart) and that printing does not depend on this either way.
3. Pull, `npm install`, `npx prisma generate`. Look at the schema change first (`npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script`): three `ADD COLUMN` on `marketplace_orders` and one on `marketplace_order_items`, nothing else. Then `npx prisma db push`. The orders job does not need switching off: the columns are new and nullable and the job names the columns it writes.
4. `npm run build`, `pm2 restart balapasa`.
5. Check the proxy lets a request run for a minute (`proxy_read_timeout` in the site's Nginx config, 60s or more).
6. Check how many processes serve the site (`pm2 describe balapasa`, "instances"). The limit of one Daraz print job per shop and two at once is counted inside each process; with more than one process, say so here and note the real ceiling.
7. Try it: as an admin open `/vendor/orders`, tick one ready-to-ship order, print its label and its invoice and compare with Seller Center; print a pick list; see the marks; use the "Not printed" filter; after the print, look at the next orders-sync run in the Sync log and see that it is not FAILED.
8. What sellers will see when something is wrong, copied from the spec's table, and which of them mean "call us" (`Printing Daraz documents is not set up on this server` means `DARAZ_TOKEN_KEY` is missing from the web server's environment; a stale-copy warning that does not go away means the orders job has stopped).
Rollback: redeploy the previous commit, build, restart. The four columns stay and are ignored. No data is lost and the orders job is unaffected at every point.
Also: the isolation check's new count (`all N checks passed`), and that Daraz labels and invoices only work for connected shops, which until Daraz connect opens means TrendWave and Bala Pasa.

- [ ] **Step 1:** Write the document, verifying each command that can be run against the dev database or a local build. Commands that only exist on the server (`pm2`, `crontab`, the Nginx file) are written from `docs/vendor-foundation-deploy.md` and marked as the owner's to run.
- [ ] **Step 2:** Commit.
