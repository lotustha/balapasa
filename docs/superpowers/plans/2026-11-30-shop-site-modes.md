# Store Status (Maintenance and Holiday) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add maintenance and holiday modes for the whole website and for each shop:
- site maintenance gains an optional start and end time;
- a site holiday is a dated festival break that either pauses orders or takes them with a "sent from" date;
- a shop holiday is Daraz-style: scheduled ahead, starting and ending by itself, the shop closed and out of search;
- shop maintenance is an immediate close of up to 72 hours, or an admin hold the vendor cannot lift.

With no mode set, nothing a shopper or the apps see changes.

**Architecture:**
- **Site modes.** Three optional keys are added to the existing `MAINTENANCE_JSON`: `startsAt`, `endsAt`, `holiday`. One pure function, `effectiveSiteMode(m, now)`, decides what is in effect, and every gate calls it.
- **Shop modes.** Five nullable `shops` columns plus a `shop_holidays` history table. Piece 3's `shopState` gains two closed reasons, `maintenance` and `holiday`, before `limit`. The scope carries `closedUntil`. All existing filters then treat such a shop as closed: out of lists, store page kept.
- **Time.** Every start and end is computed at read time in Nepal time. Server gates are exact.
- **Cached pages.** They catch up through `settleModeBoundaries(now)`: an in-process marker plus `revalidatePath('/', 'layout')`, called through `after()` from four busy per-request routes and from a public settle route. A client `ModeClock` calls that route when its `nextChangeAt` passes.

**Tech Stack:** Next.js 16.2 App Router (`after`, `revalidatePath`, Route Handlers), React 19, Prisma 7 (`@prisma/adapter-pg`, `prisma db push`), Tailwind v4 and the theme system with the Marketplace shell, `jose` sessions, Node 25 (`node --test`, `.mjs` tests importing `.ts`). No new package.

**Spec:** `docs/superpowers/specs/2026-11-30-shop-site-modes-design.md`. Read it before any task. These are background:
- piece 3's spec and plan (`2026-11-29-vendor-catalog-storefront*`): the scope, the closed reasons, the wording functions;
- the look's spec and plan (`2026-11-30-marketplace-look*`): the shell, the strip, the store templates, the Classic check;
- piece 4's (`2026-11-30-vendor-selling*`): what this changes for later (section "Piece 4 hand-off" at the end of this plan).

## Where this plan sits

Branch `shop-site-modes`, created from the finished tip of the marketplace look's Phase A (its Task 26). Before Task 1 run `git branch --list vendor-selling` and `git log --oneline marketplace-look..vendor-selling`:
- **No piece 4 commits (expected):** build this plan. Piece 4 is then created from, or rebased onto, this plan's tip. Write that as the first line of `docs/shop-site-modes-deploy.md` (Task 12).
- **Piece 4 already has commits:** create this branch from piece 4's tip instead. Task 7 then merges the reasons into piece 4's rewritten `shopState` (order: admin-hold `maintenance`, `holiday`, vendor `maintenance`, `limit`, `paused`, `stale`, `busy`), with no change to its `checkout` argument. Task 9 passes piece 4's latest hand-over deadline to `holidayStartRefusal`.

The look's Phase B and C come after. Phase C's vendor-panel refresh restyles the Store status card of Task 9 like every other card.

## Global Constraints

**Safety**
- Read `node_modules/next/dist/docs/` before using a Next.js API (`AGENTS.md`). Specifically:
  - `01-app/03-api-reference/04-functions/after.md`: `after` in a static page runs at build or revalidate time only, so it is used in route handlers only;
  - `revalidatePath.md`: not callable while rendering;
  - `use-router.md`.

  `params` and `searchParams` are Promises. Do not rename `src/middleware.ts`.
- Do not start while another workflow is writing in this checkout. Do not touch the production database. Never push or merge to `master`: it deploys itself on a push, and that is the owner's step.

**What must not change**
- **Defaults identical.** With `MAINTENANCE_JSON` absent, or holding only its five old keys, and no shop mode set:
  - piece 3's storefront snapshot (`scripts/vendor/storefront-snapshot.mjs`) and the look's HTML pin (`scripts/look/pin.mjs`) compare clean, before and after each task that touches storefront code, using the look plan's "Classic check" procedure, with the switch off and with it on;
  - `GET /api/store-config` is byte-identical except for the added `mode` key.
- **Piece 3's pinned tests are never edited.** These must pass untouched:
  - `shop-state.test.mjs`: `'a paused and at its limit reports limit'`, `'a paused and stale shop reports paused'`, `'no shop is ever closed while listings are not live'`, `'a paused platform shop stays open'`;
  - the legacy tests of `order-gate.test.mjs`.

  New tests are added beside them.
- **`PAUSED` keeps its meaning** (stop the Daraz copy) and is never written by any code in this plan. `scripts/daraz/connections.mjs` is not edited.
- **The till and staff doors are never gated.** `src/app/api/admin/pos/route.ts` and `src/app/api/admin/orders/[id]/items/route.ts` gain no mode check. `src/lib/catalog/staff-doors.test.mjs` gains a source test that holds this.

**Time**
- A `YYYY-MM-DDTHH:mm` value (including the old `backBy`) and a `YYYY-MM-DD` value are Nepal time (UTC+5:45), converted by fixed-offset arithmetic, never by the host's or the browser's zone.
- Dates shown to people come from `formatNepalDay` / `formatNepalTime` (Task 1), which use fixed English names, so the server and the browser agree. No `toLocaleString` and no `Intl` in this feature.
- Every rule takes `now`. The one place a cached render evaluates a schedule is the `(shop)` layout and its metadata (the spec's named exception). No other component reads the clock to decide what a cached page shows.

**Exact strings**
- Setting key `MAINTENANCE_JSON`. New keys `startsAt`, `endsAt`, `holiday`, and inside `holiday`: `startsOn`, `endsOn`, `orders` (`paused` | `accepted`), `title`, `message`, `noticeDays`.
- Site kinds `open closed paused holiday`. Attribute `data-site-mode`. The old `data-maintenance="orders-paused"` stays on the paused strip and `data-maintenance="closed"` on the gate.
- Closed reasons `maintenance holiday` (before `limit paused stale`). Precedence inside `shopState`: admin-hold `maintenance`, then `holiday`, then vendor `maintenance`, then `limit paused stale`. Columns `holiday_start`, `holiday_end`, `maintenance_since`, `maintenance_until`, `maintenance_by` (`VENDOR` | `ADMIN`), `maintenance_note`. Tables `shop_holidays`, `shop_maintenances` (`ended_by` `VENDOR` | `ADMIN` | `EXPIRED`).
- Constants: `HOLIDAY_MAX_DAYS = 30`, `HOLIDAY_COOLDOWN_DAYS = 7`, `HOLIDAY_YEAR_MAX_DAYS = 60`, `HOLIDAY_ANNOUNCE_DAYS = 7`, `VENDOR_MAINTENANCE_HOURS = 72` (the budget in any rolling `VENDOR_MAINTENANCE_WINDOW_DAYS = 7`), `VENDOR_MAINTENANCE_REST_HOURS = 24`, `SITE_HOLIDAY_MAX_DAYS = 30`, `NOTICE_DAYS_MAX = 14`.
- **Dates:** every `until` / `closedUntil` value is the first Nepal day back (`holiday_end + 1`). Every customer sentence names the last day, `addDays(until, -1)`. No sentence says "takes orders again on".
- Routes:
  - `PUT|DELETE /api/vendor/shops/[shopId]/holiday`
  - `PUT /api/vendor/shops/[shopId]/maintenance`
  - `POST /api/admin/shops/[shopId]/modes`
  - `POST /api/modes/settle`
  - `GET /api/cron/modes`
- Customer sentences: exactly the spec's tables "Site modes: copy" and "Shop modes: copy". Each one is a constant or a function in the pure module that owns it, never inlined in a component.

**Code and tests**
- Schema changes are additive and reach a database with `npx prisma db push`. Look first with `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script`. **If `db push` asks anything, stop**: answer no, change nothing, report. Never pass `--accept-data-loss`.
- Tested logic lives in import-free `.ts` (type-only imports allowed) with no Prisma and no React. Tests are `*.test.mjs` beside the code, in flat `test('sentence', () => {})` style with `node:assert/strict`, and fakes are passed in. No test calls a real API, sends mail, or writes to a database.
- **Why import-free, and what it means here.** `tsconfig` uses `moduleResolution: "bundler"` without `allowImportingTsExtensions`. An extensionless relative import between two `.ts` files passes `tsc` but does not resolve under `node --test`, and a `.ts` import fails `tsc`. So a pure module never imports a value from another one. Where two modules need the same value or helper, each keeps a copy, the copy is **exported** (named with a leading `_` and the comment "exported for the agreement test" when it is not otherwise public), and a test that imports both modules holds that they agree. A `.mjs` test may import any number of `.ts` modules.
- **Running tests.** `node --test <directory>` does not work on this machine. Use the look plan's quoted globs plus `src/lib`: `node --test "src/lib/*.test.mjs" "src/lib/catalog/*.test.mjs" "src/lib/vendor/*.test.mjs" "src/lib/market/*.test.mjs" "scripts/vendor/*.test.mjs" "scripts/theme/*.test.mjs" "scripts/look/*.test.mjs" "scripts/daraz/*.test.mjs" "scripts/catalog/*.test.mjs"`. `src/lib/*.test.mjs` matches no file until Task 1 creates `site-mode.test.mjs`, so leave it out of Task 1 Step 1's baseline run. Record the passing counts before Task 1: they only go up. The type gate is `npx tsc --noEmit` and `npm run lint`, with no new errors. `npm run build` does not check types (`next.config` has `typescript.ignoreBuildErrors: true`), so `tsc` is the only type check.
- **Source tests strip comments** (`//` lines and `/* */` blocks) before they grep, so a comment that names a function (for example `revalidatePath('/products')` in a comment in `src/app/(shop)/products/page.tsx`) never fails a test. Every allow-list names exact files.
- Checks that depend on caching run against a production build (`npm run build`, `npm run start`, local database), and only while no other workflow uses this checkout's `.next`.
- Before any step that places an order, run `node scripts/look/quiet.mjs park` (or piece 4's `scripts/vendor/quiet.mjs` if it exists), and `restore` after. Use only the seed customer (`seed-look-customer@example.invalid`). Seeds are invented (`SEED ...`, `seed-*`). Never copy a real customer, key or token into a file.

**UI**
- Every UI task loads the `ecommerce:ui-ux-pro-max` and `frontend-design:frontend-design` skills first.
- Storefront UI uses `mk:` and `--mk-warn-*` under the Marketplace shell and today's classes in Classic. Controls are at least 44px, no text is under 12px, and nothing scrolls sideways at 360px.
- The vendor panel reuses `src/components/vendor/ui.tsx`. The admin reuses its own components (`src/components/admin/ui.tsx` if Phase C has made it).

**Commits**
- Commit after each task in the repo's style ("Modes: ..."), ending with the `Co-Authored-By` line the executing session is given.

## Review Focus

1. **A schedule read in the wrong zone.** An admin in Kathmandu sets "closes 22:00". A VPS running in UTC closes the store at 03:45 the next morning. A visitor abroad sees "Back by" five hours off. A holiday ending "Friday" reopens at Friday 00:00 instead of Saturday 00:00, because `endsOn` was treated as exclusive. Tests pin Nepal midnight, an inclusive end, and a host-zone-independent result (Task 1 runs one test with `process.env.TZ` set to `America/New_York` in a child process).
2. **"Off" that does not stay off.** The bot's `maintenance off` or the admin's Switch off leaves `startsAt`/`endsAt` or the holiday in place, and the store closes again at the next boundary. Or the bot's spread drops `holiday` because `parseMaintenance` did not know it. Tests: `clearMaintenance` empties all three, and a round trip through `parseMaintenance` keeps every new key (Tasks 1, 3).
3. **A cached page that never catches up, or staff locked out.** A product page cached at 23:58 shows no holiday strip at 00:05. A regeneration after a scheduled closing fails with `E132` ("Page changed from static to dynamic at runtime") because something in the layout or `StorefrontFrame` read the cookie, so the stale page with no gate keeps being served (the dev server never shows this). Staff are let past the gate only by the `StaffBypass` client island. The proof is a production build with a boundary two minutes ahead and a clean server log (Task 12). `ModeClock` refreshes at most three times per `nextChangeAt`, never in a loop (Task 5).
4. **A holiday shop that tells the customer the wrong thing.** The cart says "Keep it in your cart for tomorrow" for a shop away for two weeks (including a product with no shop while the house shop is away). An old client gets an unknown reason and shows an empty notice. A shop that is on holiday and also at its limit says "opens again tomorrow". A vendor maintenance during a holiday hides the return date. An admin hold says "a short while". One surface names the 16th and another the 17th for the same holiday. Each of the four wording sites gets a test per new reason (Task 7), and precedence is tested (Task 7).
5. **A vendor who lifts what the admin imposed, or a packer who closes the shop.** The maintenance route lets the vendor switch off an `ADMIN` hold, or a vendor write that races the admin's hold overwrites it (the hold check must be in the write's `WHERE`). The holiday route accepts a manager, or an owner of vendor A passes `access.can('shops.manage', B1)` because vendor-wide abilities ignore the shop id. A route for another vendor's shop answers anything other than "not found". The isolation tests and the route tests cover each (Tasks 9, 10).
6. **A holiday or maintenance used as a shield, or the cool-down beaten.** The vendor removes a running holiday and schedules a new one tomorrow. A holiday ended on its first day counts for nothing. The end is moved to stretch a 30-day holiday to 60. Two holidays of 30 days are put back to back. The year's count uses planned days instead of the days actually held. Maintenance is switched off and on to reset its clock, or on again the moment it expires. The limit tests cover each (Task 7).
7. **The old app breaks.** `store-config` drops `maintenance.closed`/`ordersPaused` or changes their meaning. The catch fallback still has no `maintenance`. An app in the stores keeps selling through a paused holiday. Tested in Task 2.

---

## File structure

```
src/lib/site-settings-shared.ts           modify: Maintenance gains startsAt, endsAt, holiday; parseMaintenance learns them
src/lib/site-mode.ts (+ site-mode.test.mjs)   create: Nepal time helpers, effectiveSiteMode, siteModeSummary, validateMaintenance, clearMaintenance, siteBoundaries, workingHolidays, the bot's maintenanceNext/holidayNext/statusText, copies of the three fallback texts (pure)
src/lib/modes-settle.ts                    create: settleModeBoundaries (server only)
src/lib/catalog/shop-modes.ts (+ test)     create: validateHoliday, holidayStartRefusal, orderCutoff, endHoliday, heldDays, validateMaintenanceOn, maintenanceUntil (pure, import-free)
src/lib/catalog/shop-state.ts, shop-face.ts, scope.ts, admin.ts, shops.ts, public-product.ts, store-page.ts   modify: shopMode, shopBoundaries, reasons, closedUntil, held, wording, SELECTs, tags
src/app/(shop)/products/page.tsx           modify: NO_SHOPS literal (only if the new scope fields are required; they are optional, see Task 7)
prisma/schema.prisma                       modify: six Shop columns, ShopHoliday and ShopMaintenance models
src/lib/vendor/queries.ts                  modify: getStoreStatus, saveHoliday, endHolidayNow, setMaintenance
src/app/(shop)/layout.tsx, src/components/layout/StorefrontFrame.tsx (the look's Task 21), src/app/not-found.tsx   modify
src/app/(shop)/checkout/page.tsx, checkout/CheckoutClient.tsx, checkout/success/[orderId]/page.tsx   modify
src/components/layout/MaintenanceGate.tsx  modify: takes a formatted label; holds StaffBypass
src/components/layout/SiteModeStrip.tsx, ModeClock.tsx, StaffBypass.tsx   create
src/app/layout.tsx, (admin)/layout.tsx, (admin)/admin/settings/page.tsx   modify
src/app/api/orders/route.ts, store-config/route.ts, shipping/coverage/route.ts, admin/settings/route.ts, shops/[slug]/state/route.ts, products/cart-flags/route.ts, follows/route.ts, wishlist/route.ts   modify
src/app/api/modes/settle/route.ts, cron/modes/route.ts   create
src/app/api/vendor/shops/[shopId]/holiday/route.ts, maintenance/route.ts   create
src/app/api/admin/shops/[shopId]/modes/route.ts   create
src/lib/bot-commands.ts, abandoned-cart.ts, back-in-stock.ts   modify
src/lib/emails/dispatch-note.ts (+ test)   create: dispatchParagraph (pure)
src/lib/emails/order-confirmation.ts, emails/templates/order-confirmed/{compact,minimal}.ts   modify
src/app/(vendor)/vendor/shops/[shopId]/page.tsx; src/components/vendor/StoreStatusCard.tsx   modify / create
src/components/admin/VendorDetail.tsx, VendorsBoard.tsx   modify
src/components/shop/ShopView.tsx (+ the look's store templates' band), ShopTile, src/app/(shop)/account/following/page.tsx, account/wishlist/page.tsx   modify
src/app/docs/mobile/{flutter,react-native}/page.tsx   modify: the mode object
docs/shop-site-modes-deploy.md             create
```

---

### Task 1: Site mode rules and Nepal time

**Files:**
- Create `src/lib/site-mode.ts` and `src/lib/site-mode.test.mjs`.
- Modify `src/lib/site-settings-shared.ts` (the `Maintenance` interface, `MAINTENANCE_DEFAULTS`, `parseMaintenance`).

**Interfaces, produces:**
```ts
// site-settings-shared.ts
export interface SiteHoliday { startsOn: string; endsOn: string; orders: 'paused' | 'accepted'; title: string; message: string; noticeDays: number }
export interface Maintenance { closed; ordersPaused; title; message; backBy;   // as today
  startsAt: string; endsAt: string; holiday: SiteHoliday | null }
// MAINTENANCE_DEFAULTS gains startsAt: '', endsAt: '', holiday: null. parseMaintenance keeps a holiday only when startsOn/endsOn are YYYY-MM-DD; noticeDays clamped 0..14, default 3.

// site-mode.ts: import-free (type imports from site-settings-shared allowed; no value imports, see Global Constraints)
export const SITE_HOLIDAY_MAX_DAYS = 30, NOTICE_DAYS_MAX = 14
export const MAINTENANCE_FALLBACK_TITLE, MAINTENANCE_FALLBACK_MESSAGE, ORDERS_PAUSED_FALLBACK_MESSAGE   // copies of site-settings-shared's; a test holds they are equal
export function nepalInstant(local: string): Date | null        // 'YYYY-MM-DD' (00:00), 'YYYY-MM-DDTHH:mm', or with ':ss' / ':ss.sss' (ignored), Nepal time; null when malformed
export function normalizeNepalTime(local: string): string       // any accepted form -> 'YYYY-MM-DDTHH:mm' ('' stays ''); validateMaintenance stores this
export function nepalDayOf(at: Date): string
export function addDays(day: string, n: number): string
export function formatNepalDay(day: string, now: Date): string  // 'Tuesday 6 October'; ' 2027' appended when not now's Nepal year
export function formatNepalDate(day: string, now: Date): string // '6 October' (no weekday; ' 2027' as above), for tags
export function formatNepalTime(at: Date, now: Date): string    // 'Tuesday 6 October, 10:00 pm'
export type SiteModeKind = 'open' | 'closed' | 'paused' | 'holiday'
export interface SiteMode { kind: SiteModeKind; ordersBlocked: boolean; title: string; message: string; backByLabel: string | null; dispatchFrom: string | null; strip: string | null; nextChangeAt: Date | null }
export function effectiveSiteMode(m: Maintenance, now: Date): SiteMode
export function siteModeSummary(m: Maintenance, now: Date): string[]     // the admin strip and Store status lines: now, then scheduled
export function siteBoundaries(m: Maintenance): Date[]
export function latestBoundary(times: Date[], now: Date): Date | null
export function validateMaintenance(raw: unknown, now: Date, stored: Maintenance): { value: Maintenance } | { error: string }
export function clearMaintenance(m: Maintenance): Maintenance            // closed, ordersPaused false; startsAt, endsAt ''; holiday null; title/message/backBy kept
export function workingHolidays(listed: string[], m: Maintenance): string[]   // listed ∪ every day of m.holiday, sorted, unique (piece 4 Task 4)
export function legacyMaintenance(m: Maintenance, now: Date): { closed: boolean; ordersPaused: boolean; title: string; message: string; backBy: string | null }   // store-config's old object, from the effective mode (Task 2)
export function ordersRefusal(m: Maintenance, mode: SiteMode, now: Date): string   // the 503 text: trimmed admin/holiday message, else ORDERS_PAUSED_FALLBACK_MESSAGE, plus HOLIDAY_CHECKOUT_AGAIN for kind 'holiday'
export function saturdayAfter(m: Maintenance): boolean           // endsOn + 1 is a Saturday: the admin form's warning
// the bot's rules (Task 3) live here too, so the bot needs no second pure module
export function maintenanceNext(current: Maintenance, want: 'on' | 'pause' | 'off'): Maintenance   // on/pause: closed/ordersPaused set, startsAt and endsAt ''; off: clearMaintenance(current)
export function holidayNext(current: Maintenance, want: 'off'): Maintenance                         // holiday null, everything else kept
export function statusText(m: Maintenance, now: Date): string                                       // siteModeSummary joined by newlines
export const HOLIDAY_STRIP_PAUSED, HOLIDAY_STRIP_ACCEPTED, HOLIDAY_STRIP_ANNOUNCE, HOLIDAY_CHECKOUT_AGAIN, HOLIDAY_SATURDAY_WARNING   // (title, dates…) => string, the spec's copy
```

**Precedence in `effectiveSiteMode`:**
1. closed in window
2. paused in window
3. holiday in effect (`[start of startsOn, start of endsOn+1)`)
4. announced (within `noticeDays` before): kind `open` with `strip`
5. open

**Rules for the result:**
- `backByLabel` comes from `endsAt` when set, else from `backBy`, each through `formatNepalTime`.
- `nextChangeAt` is the smallest of `siteBoundaries(m)` after `now`.
- **Boundaries:**
  - `startsAt` and `endsAt` count only while `closed || ordersPaused`;
  - holiday start, holiday end + 1 day, and the announcement start count while a holiday is set.
- **Validation ranges:**
  - title ≤ 80 and message ≤ 400 characters (holiday title ≤ 40, holiday message ≤ 300);
  - `endsAt > startsAt` when both are set;
  - holiday `endsOn >= startsOn`, length ≤ 30 days;
  - a holiday with `endsOn < today` is **dropped to `null`**, not refused, when it is the same as the stored one. The form posts the whole value, and an ended Dashain must not block every later save. A new or changed holiday with `endsOn < today` is refused. `validateMaintenance` therefore takes the stored value as a third argument: `validateMaintenance(raw, now, stored: Maintenance)`;
  - unknown keys are refused;
  - `startsAt`, `endsAt` and `backBy` accept `:ss` and `:ss.sss` and are stored normalized to `YYYY-MM-DDTHH:mm`, so a stored value with seconds never refuses a later save.
- **`legacyMaintenance`:** `closed` and `ordersPaused` **always** come from the effective mode (`mode.kind === 'closed'`, `mode.ordersBlocked`), so a closing scheduled for next week gives `closed: false, ordersPaused: false` today. The words: kind `open` keeps today's untrimmed computation (`m.title || MAINTENANCE_FALLBACK_TITLE`, `m.message || (m.closed ? MAINTENANCE_FALLBACK_MESSAGE : ORDERS_PAUSED_FALLBACK_MESSAGE)`, `m.backBy || null`); kind `closed` or `paused` also keeps today's computation for `title` and `message` (so a five-key value, including a whitespace-only title or message, stays byte-identical), and `backBy` is the ISO `+05:45` form of `endsAt` when it is set, else today's `m.backBy || null`; kind `holiday` gives the holiday's title and its message (or the strip sentence), `backBy: null`.
- **`ordersRefusal`:** the admin's trimmed message (`m.message.trim()`; for kind `holiday`, the holiday's trimmed message), else `ORDERS_PAUSED_FALLBACK_MESSAGE`, even for kind `closed`, exactly as today's 503; plus `HOLIDAY_CHECKOUT_AGAIN` for kind `holiday`.

- [ ] **Step 1: Run every test glob** of Global Constraints on the untouched branch (without `src/lib/*.test.mjs`, which has no file yet). Record the counts.
- [ ] **Step 2: Write the failing tests** in `site-mode.test.mjs`:

```js
test('every old five-key value gives today\'s answer', () => {
  for (const closed of [false, true]) for (const ordersPaused of [false, true]) {
    const m = parseMaintenance(JSON.stringify({ closed, ordersPaused, title: '', message: '', backBy: '' }))
    const now = new Date('2027-10-01T00:00:00Z')
    const s = effectiveSiteMode(m, now)
    assert.equal(s.ordersBlocked, ordersBlocked(m))
    assert.equal(s.kind, closed ? 'closed' : ordersPaused ? 'paused' : 'open')
    assert.equal(s.strip === null, !(ordersPaused && !closed))
    if (s.strip !== null) assert.equal(s.strip, m.message.trim() || ORDERS_PAUSED_FALLBACK_MESSAGE)
    if (s.ordersBlocked) assert.equal(ordersRefusal(m, s, now), m.message.trim() || ORDERS_PAUSED_FALLBACK_MESSAGE)   // the 503 text is today's, also when closed
    // legacyMaintenance(m, now) deep-equals today's store-config object for this value
  }
  // and once more with message 'Back at noon': the strip is exactly 'Back at noon'
  // and once more with title '  ' and message '  ' (whitespace only): legacyMaintenance and ordersRefusal still equal today's output
  // and once more with backBy '2027-10-06T22:00:00' (seconds): backByLabel is 'Wednesday 6 October, 10:00 pm', not null
})
test('the fallback texts copied into site-mode equal site-settings-shared', ...)   // imports both modules
test('during a paused holiday the legacy maintenance message is the holiday message, not a stale maintenance message', ...)   // stored message 'Back at noon', backBy set, holiday paused: legacyMaintenance gives the holiday's text and backBy null
test('a closing with endsAt gives the legacy backBy from endsAt in +05:45', ...)
test('a closing scheduled for next week gives the legacy object closed false and ordersPaused false', ...)
test('a time with seconds is accepted and saved without them', ...)   // validateMaintenance stores '2027-10-06T22:00'
test('the Saturday warning shows when the day after the holiday is a Saturday', ...)
test('a Nepal time string is 5:45 ahead of UTC whatever the host zone', ...)   // nepalInstant('2027-10-06T22:00').toISOString() === '2027-10-06T16:15:00.000Z'; also run in a child process with TZ=America/New_York
test('a holiday ending on the 16th is in effect until Nepal midnight starting the 17th', ...)   // 2027-10-16T18:14:59Z holiday, 18:15:00Z open
test('a holiday that takes orders does not block them and gives dispatchFrom the next day', ...)   // dispatchFrom '2027-10-17'
test('a paused holiday blocks orders and says when ordering returns', ...)
test('a holiday is announced noticeDays before and not earlier', ...)
test('closed in its window wins over a holiday', ...)
test('a scheduled closing is open before startsAt and closed after', ...)
test('endsAt in the past means open, and backByLabel comes from endsAt', ...)
test('nextChangeAt is the next boundary after now', ...)
test('a date in another year carries the year', ...)              // formatNepalDay('2028-01-02', now in 2027) === 'Sunday 2 January 2028'
test('parseMaintenance keeps every new key and a round trip loses nothing', ...)
test('a malformed holiday is dropped by the parser, not thrown', ...)
test('validateMaintenance refuses an end before the start, a 31-day holiday, a newly entered past holiday, a 401-character message and an unknown key', ...)
test('a stored holiday that has ended is dropped on save, not refused', ...)   // stored Dashain 2027-10-06..16, now 2027-10-20, posting it back with closed: true gives { value: { closed: true, holiday: null, … } }
test('clearMaintenance switches off the schedule and the holiday and keeps the words', ...)
test('workingHolidays adds every day of the site holiday once', ...)
test('siteModeSummary names what is in effect and what is scheduled', ...)   // ['Store open', 'Dashain holiday from Wednesday 6 October to Saturday 16 October (orders paused)']
test('site-mode.ts has no value import line', ...)                  // only `import type` is allowed
```

- [ ] **Step 3: Run** `node --test "src/lib/site-mode.test.mjs"`. Expected: FAIL (module missing).
- [ ] **Step 4: Implement** both files.
- [ ] **Step 5: Run** the test again (expected PASS), then all globs, then `npx tsc --noEmit` (expected no new errors: `Maintenance` gains fields, so object literals typed `Maintenance` elsewhere, such as the bot's spread, still compile because they spread a parsed value).
- [ ] **Step 6: Commit** `Modes: site mode rules and Nepal time`.

### Task 2: Site gates use the effective mode

**Files:** Modify:
- `src/app/(shop)/layout.tsx`
- `src/components/layout/StorefrontFrame.tsx` (created by the look's Task 21: it now holds the body of the layout, including today's paused `<p data-maintenance="orders-paused">`, the staff strip and the slot under `<main>`)
- `src/app/not-found.tsx` (renders `StorefrontFrame` under Marketplace since the look's Task 21)
- `src/components/layout/MaintenanceGate.tsx`
- `src/app/(shop)/checkout/page.tsx`
- `src/app/(shop)/checkout/CheckoutClient.tsx`
- `src/app/api/orders/route.ts` (the gate block, and the express check)
- `src/app/api/shipping/coverage/route.ts` (no express option while `dispatchFrom` is set)
- `src/app/api/store-config/route.ts`
- `src/app/layout.tsx` (robots)
- `src/app/(admin)/layout.tsx`
- `src/app/docs/mobile/flutter/page.tsx`, `src/app/docs/mobile/react-native/page.tsx`

Create:
- `src/components/layout/SiteModeStrip.tsx`
- `src/components/layout/StaffBypass.tsx`
- `src/lib/site-gates.test.mjs` (source-reading)

**Interfaces, consumes:** `effectiveSiteMode`, `siteModeSummary`, `formatNepalDay`, `legacyMaintenance`, `ordersRefusal` (Task 1).

**Interfaces, produces:**
- `SiteModeStrip({ mode: SiteMode })`, a server component. It renders nothing when `mode.strip` is null. Otherwise it renders `<p role="status" data-site-mode={kind}>`, plus `data-maintenance="orders-paused"` when the kind is `paused`.
- `StorefrontFrame` gains the props `mode: SiteMode | null` and `nextChangeAt: string | null` (no `isStaff`: nothing on the server reads the visitor). It renders `SiteModeStrip` in place of today's paused `<p>`, and (from Task 5) `ModeClock`. It no longer renders the staff strip; `StaffBypass` does.
- `MaintenanceGate` takes `backByLabel: string | null` in place of `backBy`, and drops `suppressHydrationWarning`. Inside the gate it renders `StaffBypass`.
- `StaffBypass({ children })`, a client island: on mount it fetches `GET /api/auth/me` once (`cache: 'no-store'`); for a `STAFF` role (the route answers `{ role }`, or `{ role: null }` signed out; `hasRole` from `src/lib/admin-access.ts` has no imports and is safe in a client component) it renders today's staff strip ("Maintenance mode is on: customers see a closed store. You see the site because you are signed in as staff.", unchanged) followed by `children`; otherwise, while loading and on any error, it renders nothing, so the gate stays.
- `store-config` answers with `mode: { kind, ordersBlocked, title, message, backBy: string | null /* ISO, +05:45 */, holiday: { title, startsOn, endsOn, orders, dispatchFrom } | null, strip, nextChangeAt: string | null }`.

**Rules:**
- **Layout and frame.**
  - `const mode = effectiveSiteMode(settings.maintenance, new Date())`.
  - The layout imports neither `getCurrentUser` nor `cookies`/`headers`, in any mode. In production a regeneration of an ISR page that reads the cookie throws `E132` (`node_modules/next/dist/build/templates/app-page.js`, skipped in dev) and the stale page keeps being served, so the gate would never appear at a scheduled closing. `hasRole` and the `getCurrentUser` import leave the layout.
  - For `mode.kind === 'closed'` the layout wraps `StorefrontFrame` in `MaintenanceGate` for every visitor; `StaffBypass` inside the gate lets staff through.
  - `StorefrontFrame` receives `mode` and `nextChangeAt` and renders `<SiteModeStrip mode={mode} />` in place of today's paused `<p>`. Its Classic classes are today's (`bg-amber-100 text-amber-900 text-xs font-semibold text-center px-4 py-2`), plus `mk:` classes on `--mk-warn-*`. In Classic with a paused mode, its HTML must equal today's paused strip apart from the added `data-site-mode` attribute: add `data-site-mode` to the look pin's ignored attributes **only if** the pin flags it, with its own pin-rules test, since it appears only while a mode is set.
  - `not-found.tsx` (which today reads no site settings) adds one `getSiteSettings()` call under Marketplace and passes `effectiveSiteMode(settings.maintenance, new Date())` and its `nextChangeAt` to the frame. For kind `closed` it wraps the frame in `MaintenanceGate` like the layout, so a 404 never shows the open storefront while the store is closed. The Classic 404 is untouched.
- **Checkout page.**
  - The block renders when `mode.ordersBlocked` and the visitor is not staff (the checkout page is per request and may read the visitor, as today).
  - With kind `holiday` it adds `HOLIDAY_CHECKOUT_AGAIN`.
  - With `mode.dispatchFrom`, it passes `dispatchNote` (the accepted-holiday strip sentence) to `CheckoutClient`, which shows it above the place-order button.
- **CheckoutClient.**
  - A 503 with `maintenance: true` shows the "Ordering is paused" panel with `error` as its message, and keeps the cart.
  - With `dispatchNote` set, `expressEligibility` is treated as `{ expressAvailable: false, regularToday: false }`: no "Today (Express)" option, no "Delivered today" label, and `express` is never posted.
- **Shipping coverage route.** While `effectiveSiteMode(...).dispatchFrom` is set, it builds no express option and no "today" ETA.
- **Orders route.**
  - `const mode = effectiveSiteMode(m, new Date())`; `mode.ordersBlocked` replaces `ordersBlocked(m)`.
  - The 503 body's `error` is `ordersRefusal(m, mode, now)` (Task 1): the trimmed admin or holiday message, else `ORDERS_PAUSED_FALLBACK_MESSAGE`, plus `HOLIDAY_CHECKOUT_AGAIN` for kind `holiday`. With only the five old keys it equals today's text (Task 1's test).
  - While `mode.dispatchFrom` is set, `expressOk` is false, so `express: true` gets the existing 409 "Express same-day delivery is no longer available for this address or time. Please reselect a delivery option."
  - Nothing else in the handler changes.
- **store-config.**
  - `maintenance` is `legacyMaintenance(m, now)` (Task 1): `closed = mode.kind === 'closed'`, `ordersPaused = mode.ordersBlocked`, and `title`, `message`, `backBy` from the effective mode while one is in effect, so an old app never shows a stale maintenance message or "back by" during a holiday. With no mode in effect the object is computed exactly as today.
  - `mode` is added.
  - The catch fallback gains `maintenance: { closed: false, ordersPaused: false, title: MAINTENANCE_FALLBACK_TITLE, message: '', backBy: null }` and `mode: null`.
- **Root layout robots.** `noindex` only while the kind is `closed`.
- **Admin layout strip.** Shows `siteModeSummary(m, now)` when it has more than the single line "Store open".

- [ ] **Step 1: Write the failing source tests** in `site-gates.test.mjs` (comments stripped before each grep):
  - `'only the mode modules read the raw maintenance switches'`: greps every `.ts`/`.tsx`/`.mjs` file under `src/` for `maintenance.closed`, `maintenance.ordersPaused` and `ordersBlocked(`, and allows exactly `src/lib/site-settings-shared.ts`, `src/lib/site-mode.ts`, `src/app/(admin)/admin/settings/page.tsx` (the form edits the raw switches), `src/lib/site-mode.test.mjs`, `src/lib/site-gates.test.mjs` and `src/lib/catalog/staff-doors.test.mjs`;
  - `'the shop layout and StorefrontFrame use no dynamic API'`: neither `src/app/(shop)/layout.tsx` nor `src/components/layout/StorefrontFrame.tsx` contains `getCurrentUser`, `cookies(` or `headers(`. (`getActiveTheme` in `src/lib/theme/server.ts` reads `draftMode()` and, only inside an admin's Draft Mode preview, the visitor; that is today's behaviour, outside these two files, and unchanged.);
  - `'the staff bypass is a client island that asks /api/auth/me'`;
  - `'POST /api/orders checks the effective mode before its try block, and its 503 text is ordersRefusal'`;
  - `'POST /api/orders and the coverage route refuse express while dispatchFrom is set'`;
  - `'store-config builds maintenance with legacyMaintenance'`;
  - `'the store-config fallback has a maintenance object'`;
  - `'robots noindex depends on kind closed only'`;
  - `'MaintenanceGate no longer parses a date'`: no `new Date(` in the file;
  - `'the till and the add-item route have no mode check'`: added to `src/lib/catalog/staff-doors.test.mjs`. It holds that neither `api/admin/pos/route.ts` nor `api/admin/orders/[id]/items/route.ts` names `effectiveSiteMode`, `ordersBlocked` or `shopMode`.

  Run: FAIL.
- [ ] **Step 2: Implement.** Then run all globs (expected PASS), `npx tsc --noEmit` and `npm run lint`.
- [ ] **Step 3: Classic check.** Before and after this task's code change, with no mode set: snapshot and pin compare clean, switch off and on. `curl -s localhost:3000/api/store-config` before and after: identical except for the added `"mode"` key.
- [ ] **Step 4: Local check** (development server, local database; put the original `MAINTENANCE_JSON` back after). Set the value through the admin settings route:
  1. a holiday from today to tomorrow with `orders: 'paused'`: the home page shows the strip; signed out, `/checkout` shows "Ordering is paused" and "We take orders again on ..."; `POST /api/orders` gives 503 `maintenance: true`; `store-config` gives `ordersPaused: true` and `mode.kind: 'holiday'`;
  2. the same with `orders: 'accepted'`: the checkout shows the "sent from" sentence and no "Today (Express)" option, `store-config` gives `ordersPaused: false`;
  3. `closed: true` with `startsAt` two minutes ahead: open now, the gate after the start (dev renders per request); signed in as staff, `StaffBypass` shows the site with the staff strip.

  The development server skips the `E132` check, so this step cannot prove the gate on a cached page. Task 12 does.
- [ ] **Step 5: Commit** `Modes: every site gate reads the effective mode`.

### Task 3: The bot knows schedules and holidays

**Files:** Modify `src/lib/bot-commands.ts` and `src/app/(admin)/admin/whatsapp-bot/page.tsx` (the help rows). Add tests to `src/lib/site-mode.test.mjs`. No new pure module: `maintenanceNext`, `holidayNext` and `statusText` live in `site-mode.ts` (Task 1's interface), because a second pure module could not import `clearMaintenance` or `siteModeSummary` under `node --test` (Global Constraints). If they were not written in Task 1, add them to `site-mode.ts` now.

**Interfaces, consumes:** `maintenanceNext`, `holidayNext`, `statusText` (all in `site-mode.ts`). `bot-commands.ts` is a server module and imports them normally.

**Rules:**
- `maintenanceCommand` uses `maintenanceNext` and reports `statusText`.
- A new `holidayCommand(arg, confirmed)`:
  - `holiday` reports;
  - `holiday off` removes the site holiday after the existing "Send "yes" within 2 minutes" step, then calls `revalidatePath('/', 'layout')`.
- Add it to `BOT_HELP` ("holiday / holiday off") and to the dispatch.

- [ ] **Step 1: Write the failing tests:**
  - `'maintenance off clears the schedule and the holiday'`;
  - `'maintenance on acts now even when a start time was set'`;
  - `'holiday off keeps the maintenance switches'`;
  - `'the status names a scheduled closing'`.

  Run `node --test "src/lib/site-mode.test.mjs"`: the new tests FAIL (unless Task 1 already built the functions, in which case they PASS and this step only wires the bot).
- [ ] **Step 2: Implement.** Run: PASS. Then all globs and `npx tsc --noEmit`.
- [ ] **Step 3: Commit** `Modes: the bot reports and clears schedules and holidays`.

### Task 4: Admin Store status and server validation

**Files:** Modify:
- `src/app/(admin)/admin/settings/page.tsx` (`MaintenanceSection`, the tab label)
- `src/app/api/admin/settings/route.ts`
- `src/components/admin/admin-nav-items.ts` (keywords "holiday", "store status")

Create `src/lib/settings-modes.test.mjs` (source-reading).

**Interfaces, consumes:** `validateMaintenance`, `siteModeSummary`, `HOLIDAY_STRIP_*`, `formatNepalDay`.

**Rules:**
- The tab label becomes "Store status". `TabId` stays `'maintenance'`, so links keep working.
- **Maintenance block**, as today, plus:
  - "Starts": radio Now / At a time, with `<input type="date">` and `<input type="time">` composed into `startsAt`;
  - "Ends": When I switch it off / At a time;
  - the hint "The store does not reopen by itself" only without an end;
  - a "Switch off" button that saves `clearMaintenance(m)`.
- **Holiday block:** title, first day, last day, orders radio ("Pause orders" / "Take orders and send them after the holiday"), message, "Announce it N days before" (0 to 14), Save and Remove, and a live preview of the strip and checkout sentences. When `saturdayAfter(m)` is true with orders taken, the preview shows `HOLIDAY_SATURDAY_WARNING` ("Sellers do not send parcels on Saturdays. Seller items are sent from the next working day.").
- **"What customers see now":** the `siteModeSummary` lines.
- **Settings route:**
  - before any write, a body holding `MAINTENANCE_JSON` is parsed and passed to `validateMaintenance(JSON.parse(raw), new Date(), stored)`, where `stored` is `parseMaintenance` of the current row (bad JSON in the body is a 400);
  - a refusal returns 400 `{ error }` and saves nothing in that body;
  - the stored value is `JSON.stringify(value)` (normalized);
  - `MAINTENANCE_JSON` stays admin-only and keeps revalidating.

- [ ] **Step 1: Write the failing source tests:**
  - `'the settings route validates MAINTENANCE_JSON before its first write'`;
  - `'a refused maintenance value saves nothing else in the body'` (the validation runs before the upsert loop).

  Run: FAIL.
- [ ] **Step 2: Implement.** Run all globs, `npx tsc --noEmit` and `npm run lint`.
- [ ] **Step 3: Check with an `ADMIN` token on the local database:**
  - posting `{ MAINTENANCE_JSON: '{"holiday":{"startsOn":"2027-10-16","endsOn":"2027-10-06",...}}', STORE_NAME: '<current>' }` gives 400, and `app_settings` is unchanged;
  - a valid holiday saves.

  In the browser at 360 and 1440, signed in as the local admin: fill and save both blocks. Each control is at least 44px, the preview lines match the storefront strip, and Switch off empties the schedule.
- [ ] **Step 4: Commit** `Modes: Store status in settings, validated on the server`.

### Task 5: Catching up at boundaries without a cron

**Files:**
- Create `src/lib/modes-settle.ts`, `src/app/api/modes/settle/route.ts`, `src/app/api/cron/modes/route.ts`, `src/components/layout/ModeClock.tsx`, and `src/lib/modes-clock.ts` with `src/lib/modes-clock.test.mjs`.
- Modify `src/app/(shop)/layout.tsx` (passes `nextChangeAt` as an ISO string), `src/components/layout/StorefrontFrame.tsx` (renders `ModeClock`), `src/app/api/store-config/route.ts`, `src/app/api/shops/[slug]/state/route.ts`, `src/app/api/products/cart-flags/route.ts` and `src/app/api/orders/route.ts` (one `after()` line each).

**Interfaces, consumes:** `siteBoundaries`, `latestBoundary` (Task 1). Shop boundaries come in Task 8: until then `settleModeBoundaries` reads only site boundaries, and Task 8 adds `shopBoundaries`.

**Interfaces, produces:**
```ts
// modes-settle.ts (server only)
export async function settleModeBoundaries(now: Date): Promise<{ revalidated: boolean }>
// modes-clock.ts (import-free)
export function shouldSettle(nextChangeAt: string | null, nowMs: number, lastSettledFor: string | null): boolean   // true once per nextChangeAt value, when it has passed
export const REFRESH_RETRY_MS = [2000, 10000]
export function retryAfter(renderedNextChangeAt: string | null, settledFor: string | null, retriesDone: number): number | null   // ms to wait before another refresh, or null: only while the freshly rendered value still equals the past one we settled for, and at most REFRESH_RETRY_MS.length times
export function settleDecision(latest: Date | null, marker: number | null): { revalidate: boolean; marker: number | null }
```

**Rules:**
- **`settleModeBoundaries`:**
  - reads settings (and, from Task 8, the shops with a mode);
  - `latest = latestBoundary(all, now)`;
  - `settleDecision(latest, marker)` against a module-level `let marker: number | null = null`;
  - on `revalidate` it calls `revalidatePath('/', 'layout')`;
  - it catches every error and returns `{ revalidated: false }`: a settle never fails a request.
- **`POST /api/modes/settle`:** `dynamic = 'force-dynamic'`, no body, no auth; answers `{ revalidated }` with `Cache-Control: no-store`.
- **`GET /api/cron/modes`:** checks `CRON_SECRET` exactly as `/api/cron/billing` does, then calls the same function.
- **The four routes** add `after(() => settleModeBoundaries(new Date()))`.
- **`ModeClock({ nextChangeAt })`:** a client island rendered by `StorefrontFrame` only when `nextChangeAt` is not null.
  - It sets one `setTimeout` to that instant (capped at 2^31−1 ms; on load it checks at once).
  - When `shouldSettle` is true it POSTs the settle route, then calls `router.refresh()`, and remembers the value in a ref so it never settles twice for that value.
  - `revalidatePath` from a Route Handler only marks the path, and the next visit may be served stale while it regenerates (`revalidatePath.md`). So when the refreshed render brings the same past `nextChangeAt`, `retryAfter` allows another `router.refresh()` after 2 s, then after 10 s, then stops. At most three refreshes per value.
  - It renders nothing.

- [ ] **Step 1: Write the failing tests:**
  - `'no marker and a boundary in the past revalidates once'`;
  - `'a marker at the latest boundary does nothing'`;
  - `'a newer boundary revalidates and moves the marker'`;
  - `'no boundary at all does nothing'`;
  - `'the clock settles once per nextChangeAt and never for a future one'`;
  - `'a refresh that still shows the past nextChangeAt is retried after 2 s and 10 s, then never again'`;
  - `'a refresh that shows a new nextChangeAt is not retried'`;
  - source tests (comments stripped):
    - `'the four busy routes call settleModeBoundaries through after()'`;
    - `'no page or layout calls revalidatePath'` (greps `src/app/**/page.tsx` and `layout.tsx` for an import of `revalidatePath` or a call outside comments; the comment in `src/app/(shop)/products/page.tsx` does not count).

  Run: FAIL.
- [ ] **Step 2: Implement.** Run all globs, `npx tsc --noEmit` and `npm run lint`. Run the Classic check: no mode set means no `ModeClock` in the HTML, so the pin is clean.
- [ ] **Step 3: Commit** `Modes: cached pages catch up at each boundary`.

### Task 6: The dispatch line in the mail and on the success page, and quiet crons

**Files:** Modify:
- `src/lib/emails/order-confirmation.ts` (`OrderConfirmationData` gains optional `dispatchNote`; `renderOrderConfirmation`, which `branded.ts` re-exports, renders the paragraph)
- `src/lib/emails/templates/order-confirmed/{compact,minimal}.ts` (they build their own HTML: render the paragraph from `dispatchNote`). `branded.ts` needs no change beyond passing the data through.
- `src/app/api/orders/route.ts` (the `renderEmail('order-confirmed', …)` call passes `dispatchNote`)
- `src/app/(shop)/checkout/success/[orderId]/page.tsx`
- `src/lib/abandoned-cart.ts` and `src/app/api/cron/abandoned-carts/route.ts`
- `src/lib/back-in-stock.ts` (and `src/app/api/cron/back-in-stock/route.ts` if it reports the result)

Create `src/lib/emails/dispatch-note.ts` (import-free) with `src/lib/emails/dispatch-note.test.mjs`, and `src/lib/modes-mail.test.mjs` (source-reading).

The templates start with `import 'server-only'` and import `../../layout` and `../../order-confirmation` without extensions, so no `.mjs` test can load them. The testable part is therefore the pure paragraph, and the templates are held by source tests.

**Interfaces, consumes:** `effectiveSiteMode`, `HOLIDAY_STRIP_ACCEPTED`, `getShopScope`, `blockFor`.

**Interfaces, produces:**
```ts
// dispatch-note.ts: import-free
export function dispatchParagraph(note: string | null | undefined, escape: (s: string) => string): string   // '' when note is empty; else one <p> with the escaped sentence
export function dispatchLineFor(dispatchFrom: string | null, todayNepal: string): boolean                 // show only while dispatchFrom is still in the future
```

**Rules:**
- **The mail.** `dispatchNote` is the accepted-holiday sentence when `mode.dispatchFrom` is set at the moment the order is written, else absent. Each look appends `dispatchParagraph(data.dispatchNote, escapeHtml)` under the order summary. Absent gives `''`, so the HTML is byte-identical to today's.
- **The success page** decides from the order's own time: `effectiveSiteMode(settings.maintenance, order.createdAt).dispatchFrom`, shown only while `dispatchLineFor(dispatchFrom, nepalDayOf(now))` is true. An order placed before an accepted holiday never shows the line; an order placed during one keeps it until its dispatch day, even after the holiday ends.
- **Abandoned carts.** `runAbandonedCartRecovery` returns `{ skipped: 'orders-blocked' }` without sending when the effective mode blocks orders. Otherwise it drops cart lines whose product's shop gives `blockFor(scope, shopId) !== null`, and skips a cart left with no line.
- **Back in stock.** `runBackInStockNotifications` returns `{ notified: 0, productsInStock: 0, skipped: 'orders-blocked' }` before its first query when `effectiveSiteMode(settings.maintenance, new Date()).ordersBlocked`, so no mail is sent and no `notifiedAt` is stamped: subscribers are told when ordering reopens.

- [ ] **Step 1: Write the failing tests:**
  - `dispatch-note.test.mjs`: `'no note gives an empty string'`; `'a note gives one escaped paragraph'`; `'the line shows before the dispatch day and not on or after it'`;
  - `modes-mail.test.mjs` (source-reading, comments stripped): `'each order-confirmed look appends dispatchParagraph'`; `'the success page passes the order createdAt to effectiveSiteMode'`; `'back-in-stock returns before stamping notifiedAt while orders are blocked'` (the check sits before the first `prisma` call);
  - `'abandoned-cart recovery does not run while orders are blocked'` (fake settings and a fake sender passed in, if `runAbandonedCartRecovery` takes them; otherwise extract a pure `cartsToNudge(carts, isBlocked, blockOf)` and test that).
  - The byte-identical claim is proved through the app's own loader, not a `.mjs` test (the repo has no `tsx`, and `server-only` resolves only inside Next): with the development server and a local `ADMIN` token, save `GET /api/admin/emails/preview?event=order-confirmed&variant=<branded|compact|minimal>` for each look into the scratchpad before the change and again after it, then `diff`. The registry's sample data has no `dispatchNote`. Expected: no difference.

  Run: FAIL.
- [ ] **Step 2: Implement.** Run all globs. With mail capture (`EMAIL_CAPTURE_DIR`, if piece 4's Task 1 exists; otherwise only the render tests), place no real order.
- [ ] **Step 3: Commit** `Modes: the dispatch line, and no nudges while ordering is paused`.

### Task 7: Shop mode rules, reasons and wording

**Files:**
- Create `src/lib/catalog/shop-modes.ts` and `src/lib/catalog/shop-modes.test.mjs`.
- Modify `src/lib/catalog/shop-state.ts`, `src/lib/catalog/shop-face.ts`, and add tests to `shop-state.test.mjs`, `order-gate.test.mjs` and `shop-face.test.mjs` (additions only).
- `src/app/(shop)/products/page.tsx` needs no change **because** the two new `ShopScope` fields are optional (`closedUntil?`, `held?`). Its `NO_SHOPS: ShopScope` literal is the only one in the repo. If a builder makes them required, add `closedUntil: {}, held: {}` to `NO_SHOPS` in this task.

**Module rule.** `shop-state.ts`, `shop-face.ts` and `shop-look.ts` have no imports today, and every pure catalog `.ts` stays that way, so `shop-state.ts` cannot import `shop-modes.ts`:
- `shopMode`, its facts type and the constants live **in `shop-state.ts`**, beside `nepalDay`. They come with copies of `addDays` and `formatNepalDay`, exported as `_addDays` and `_formatNepalDay` ("exported for the agreement test").
- `shop-face.ts` gets its own copies `_addDays`, `_formatNepalDay` and `_formatNepalDate` (day and month only, for tags), exported the same way, for `notTakingLine` and `modeTag`.
- `shop-modes.ts` (the save-time rules) has no imports either. It carries its own copies of `nepalDay`, `addDays` and the in-effect test, exported as `_nepalDay`, `_addDays`.
- One test imports all four modules and holds that every copy agrees with `site-mode.ts` for every day of 2027 and 2028.

**Interfaces, consumes:** Task 1's behaviour for `addDays` and `formatNepalDay` (by copy, see above).

**Interfaces, produces:**
```ts
// shop-state.ts (added)
export const HOLIDAY_ANNOUNCE_DAYS = 7
export interface ShopModeFacts { holidayStart?: string | null; holidayEnd?: string | null; holidayCutoff?: Date | null /* piece 4: orderCutoff; null before */; maintenanceSince?: Date | null; maintenanceUntil?: Date | null; maintenanceBy?: 'VENDOR' | 'ADMIN' | null }
export function shopMode(f: ShopModeFacts, now: Date): { mode: 'maintenance' | 'holiday' | null; until: string | null; adminHold: boolean; beforeHoliday: boolean /* past the cutoff, holiday not yet started */; upcoming: { start: string; end: string } | null }
  // order: admin hold, then holiday (in effect, or now >= holidayCutoff), then vendor maintenance (now < maintenanceUntil)
export function shopBoundaries(f: ShopModeFacts): Date[]
export const _addDays, _formatNepalDay   // exported for the agreement test
// shop-modes.ts: import-free, save-time rules
export const HOLIDAY_MAX_DAYS = 30, HOLIDAY_COOLDOWN_DAYS = 7, HOLIDAY_YEAR_MAX_DAYS = 60
export const VENDOR_MAINTENANCE_HOURS = 72, VENDOR_MAINTENANCE_WINDOW_DAYS = 7, VENDOR_MAINTENANCE_REST_HOURS = 24
export interface HeldHoliday { startDay: string; endDay: string; cancelledAt: Date | null }
export interface MaintenanceRun { startedAt: Date; endedAt: Date | null; until: Date | null; setBy: 'VENDOR' | 'ADMIN'; endedBy: 'VENDOR' | 'ADMIN' | 'EXPIRED' | null }
export function heldDays(rows: HeldHoliday[], year: string, today: string): number      // actual days held in that Nepal year, a running one counted to today
export function validateHoliday(input: unknown, ctx: { now: Date; current: ShopModeFacts; history: HeldHoliday[] }): { start: string; end: string } | { error: string }
export function holidayStartRefusal(start: string, latestHandOverBy: Date | null, now: Date): string | null
export function orderCutoff(holidayStart: string, windows: { acceptHours: number; handoverDays: number } | null, holidays: string[]): Date   // windows null (before piece 4): 00:00 Nepal on holidayStart. Piece 4 passes its working-time helpers' result.
export function endHoliday(f: ShopModeFacts, now: Date): { holidayStart: null; holidayEnd: null; history: { endDay: string; cancel: false } | { cancel: true } }
  // start day not begun: cancel the history row. Start day begun: end_day = today's Nepal day (>= start_day), never cancelled. ShopModeFacts redeclared structurally here (no import).
export function validateMaintenanceOn(history: MaintenanceRun[], now: Date, ctx: { holidayInEffect: boolean }): { until: Date } | { error: string }
  // refuses during a holiday (409 text), within 24 h of an expiry, and when no hours are left in the rolling 7 days; until = now + hours left (at most 72)
export const HOLIDAY_REFUSALS: { past: string; tooLong: string; coolDown: (date: string) => string; yearCap: (left: number) => string; running: string; badDate: string }
export const MAINTENANCE_REFUSALS: { shortFixes: 'Maintenance is for short fixes. To close for longer, schedule a holiday.'; onHoliday: 'Your shop is already closed for your holiday.' }
// shop-state.ts
export type ClosedReason = 'limit' | 'paused' | 'stale' | 'maintenance' | 'holiday'
export interface ShopFacts { /* as today, plus */ holidayStart?: string | null; holidayEnd?: string | null; holidayCutoff?: Date | null; maintenanceSince?: Date | null; maintenanceUntil?: Date | null; maintenanceBy?: 'VENDOR' | 'ADMIN' | null }
export interface ShopScope { /* as today, plus, both optional so existing literals compile */ closedUntil?: Record<string, string>; held?: Record<string, true> }
export function shopTaking(scope, shopId): { takingOrders: boolean; reason: ClosedReason | 'not-open' | null; until: string | null; held: boolean } | null
export function cartFlagBlock(block, shopName, detail?: { reason?: ClosedReason; until?: string | null; held?: boolean }): { reason: 'not-open' | 'closed'; shopName: string; why?: 'holiday' | 'maintenance' | 'hold'; until?: string } | null
export function cartNotice(v: { reason?: unknown; shopName?: unknown; why?: unknown; until?: unknown } | null | undefined, now?: Date): string | null
// shop-face.ts
export type NotTakingReason = 'limit' | 'paused' | 'stale' | 'maintenance' | 'holiday' | 'not-open' | 'preview'
export interface ShopLive { /* as today, plus */ until: string | null; held: boolean }
export function notTakingLine(reason: NotTakingReason, shopName: string | null | undefined, extra?: { until?: string | null; held?: boolean; beforeHoliday?: boolean; now?: Date }): string
export function modeTag(reason: string | null, until: string | null, now: Date): string    // 'On holiday until 16 October' | NOT_TAKING_TAG
export const _addDays, _formatNepalDay, _formatNepalDate   // exported for the agreement test
```

**One date convention.** `until` (and `scope.closedUntil[id]`) is always the first Nepal day back, `holidayEnd + 1`. `notTakingLine`, `cartNotice` and `modeTag` all render `addDays(until, -1)`, the last day: the sentences with `_formatNepalDay` ("Friday 16 October"), the tag with `_formatNepalDate` ("16 October"). The tests pin the 16th/17th example: a holiday `2027-10-06`..`2027-10-16` gives `until = '2027-10-17'` and every sentence names the 16th.

**Rules:**
- **`shopState`:** insert after the line that returns `open` for a platform shop with listings not live, and before `limit`:
  - `const sm = shopMode(shop, now)`;
  - `if (sm.mode) return { state: 'closed', reason: sm.mode }`.

  `shopMode` already orders admin hold, holiday, vendor maintenance, so a vendor maintenance switched on during a holiday still reports `holiday` with its date. This applies to platform shops too.
- **`buildScope`:**
  - for a closed shop whose reason is `holiday`, `closedUntil[id] = addDays(holidayEnd, 1)`;
  - for a shop closed by an admin hold, `held[id] = true`;
  - legacy mode gives `closedUntil: {}` and `held: {}`.
- **Wording:**
  - `readShopLive` knows the two reasons, reads `until` only when it is a `YYYY-MM-DD` string, and `held` only when it is `true`;
  - `notTakingLine`: holiday gives "<shop> is on holiday until Friday 16 October." (with `beforeHoliday`: "<shop> is not taking new orders before its holiday. It is on holiday until Friday 16 October."); maintenance gives "This shop is closed for a short while." only when not `held`, and "This shop is not taking orders right now." when `held`;
  - `cartNotice` gives the spec's three cart sentences for `why` `holiday`, `maintenance` and `hold`, and today's sentence otherwise. An old cart-flags answer keeps today's text;
  - no sentence contains "takes orders again".
- **Holiday validation, in this order:**
  1. well-formed dates;
  2. a holiday already running cannot be replaced (`running`: "Your holiday has started. End it first to change it.");
  3. `start >= tomorrow`;
  4. `end >= start` and length ≤ 30;
  5. `start > lastHeldEnd + 7 days`, using the latest actual `endDay` of a non-cancelled row that has started;
  6. `heldDays(year of start) + length` ≤ 60 (a holiday crossing a new year counts each part in its own year).
- **`holidayStartRefusal`:** gives the spec's sentence when `latestHandOverBy` is not null and `nepalDayOf(latestHandOverBy) >= start`. It covers orders that exist at save time only; `orderCutoff` covers orders placed after (piece 4).
- **`endHoliday`:** before the start day begins, the history row is cancelled. From 00:00 on the start day on, it is never cancelled: `end_day` becomes today's Nepal day (at least `start_day`), so today counts as held and the cool-down runs from today.
- **`validateMaintenanceOn`:** refuses with `MAINTENANCE_REFUSALS.onHoliday` while a holiday is in effect; refuses with `shortFixes` when the vendor runs in the last 7 days (actual `startedAt`..`endedAt ?? min(now, until)`) add up to 72 hours, or when the last vendor run ended `EXPIRED` less than 24 hours ago; otherwise `until = now + (72 h − used)`. Admin runs do not count against the vendor's budget.

- [ ] **Step 1: Write the failing tests.**

  `shop-modes.test.mjs`:
  - `'a holiday is in effect from 00:00 on its first day to 24:00 on its last, Nepal time'`;
  - `'an admin hold has no end and a vendor maintenance ends at its maintenanceUntil'`;
  - `'switching maintenance off and on does not reset the 72 hours in 7 days'`;
  - `'maintenance cannot be switched on again within 24 hours of running out'`;
  - `'maintenance cannot be switched on during a holiday'`;
  - `'with 10 hours used this week, maintenance runs for at most 62 hours'`;
  - `'before piece 4 the order cutoff is the holiday start'` (`orderCutoff(start, null, [])` is 00:00 Nepal on `start`);
  - `'past the cutoff and before the start the shop is closed with reason holiday and beforeHoliday'`;
  - `'a holiday more than 7 days ahead is not announced, and at 7 days it is'`;
  - `'a holiday cannot start today'`;
  - `'31 days are refused, 30 accepted'`;
  - `'a holiday 6 days after the last one ended is refused and 8 days after is accepted'`;
  - `'ending early moves the cool-down to the real end'`;
  - `'a removed holiday that never started counts for nothing'`;
  - `'60 days in a year: a holiday that would make 61 is refused'`;
  - `'a running holiday cannot be moved'`;
  - `'open orders due on or after the start refuse it, and none never refuses'`;
  - `'ending a running holiday records today as its last day'`;
  - `'ending a holiday on its first day reopens the shop now and counts one held day'` (and the cool-down runs from that day);
  - `'removing a holiday whose start day has not begun cancels it'`;
  - `'the boundaries are the first day's midnight, the day after the last, the cutoff when set, and a vendor maintenance's until'`;
  - `'the exported date helper copies in shop-state, shop-face and shop-modes agree with site-mode for every day of 2027 and 2028'`;
  - `'shop-state.ts, shop-face.ts and shop-modes.ts have no import line'`.

  `shop-state.test.mjs` (added):
  - `'a shop on holiday is closed with reason holiday'`;
  - `'a shop on holiday and at its limit reports holiday'`;
  - `'an admin hold wins over a holiday'`;
  - `'a vendor maintenance during a holiday still reports holiday with its date'`;
  - `'an admin hold closes a platform shop while listings are live'`;
  - `'an admin hold is marked held in the scope, a vendor maintenance is not'`;
  - `'no shop mode reaches the house shop while listings are not live'`;
  - `'a holiday shop stays on the page list and leaves the browsing list'`;
  - `'closedUntil is the day after the holiday's last day, and absent for maintenance'`;
  - `'a holiday house shop closes products with no shop'`;
  - `'legacy mode ignores every shop mode'`;
  - `'shopTaking gives until for a holiday'`.

  `order-gate.test.mjs` (added):
  - `'a holiday shop's cart sentence names the last day, not tomorrow'` (until `2027-10-17` gives "is on holiday until Saturday 16 October"; 16 October 2027 is a Saturday);
  - `'a vendor maintenance shop's cart sentence says try again later'`;
  - `'an admin hold's cart sentence is the plain one, never "a short while"'`;
  - `'a cart-flags answer without why keeps today's sentence'`;
  - `'a product with no shop gives the holiday cart sentence when the house shop is on holiday'` (the caller resolves `shopId ?? scope.houseShopId`; this test drives `cartFlagBlock` with the house shop's reason and until).

  `shop-face.test.mjs` (added):
  - `'holiday and maintenance are known reasons with their own lines'`;
  - `'the holiday line names the last day and never says takes orders again'`;
  - `'a held maintenance gives the plain line'`;
  - `'an until that is not a date is ignored'`;
  - `'an unknown reason still gives the not-open line'`;
  - `'the follow tag names the holiday's last day in day-and-month form'` (until `2027-10-17` gives "On holiday until 16 October").

  Run `node --test "src/lib/catalog/*.test.mjs"`: the new tests FAIL, every existing test PASSES.
- [ ] **Step 2: Implement.** All catalog tests PASS, including every piece-3 test unedited. Then run `npx tsc --noEmit` before Task 8: expected no new error (the new scope fields are optional, so `NO_SHOPS` in `src/app/(shop)/products/page.tsx` still compiles; `npm run build` would not catch this, since it ignores type errors).
- [ ] **Step 3: Commit** `Modes: shop holiday and maintenance as closed reasons`.

### Task 8: Schema and loading the modes

**Files:** Modify:
- `prisma/schema.prisma` (Shop's six columns, `ShopHoliday`, `ShopMaintenance`)
- `src/lib/catalog/scope.ts` (the raw SELECT and the ShopRow-to-facts mapping)
- `src/lib/catalog/admin.ts` (the SELECT used by `stampPublicSince`)
- `src/lib/modes-settle.ts` (add shop boundaries)
- `src/app/api/shops/[slug]/state/route.ts` (`until`, `held`)
- `src/app/api/products/cart-flags/route.ts` (`why`, `until`)
- `src/app/api/follows/route.ts` (`until`, `reason`)

Add a source test to `src/lib/catalog/public-scope.test.mjs`.

**Interfaces, produces:**
```prisma
// on model Shop
holidayStart     String?   @map("holiday_start") @db.VarChar(10)
holidayEnd       String?   @map("holiday_end") @db.VarChar(10)
maintenanceSince DateTime? @map("maintenance_since")   // timestamp(3), UTC, like every DateTime in this schema (no Timestamptz is used)
maintenanceUntil DateTime? @map("maintenance_until")   // vendor maintenance only
maintenanceBy    String?   @map("maintenance_by")       // VENDOR | ADMIN
maintenanceNote  String?   @map("maintenance_note") @db.Text
holidays         ShopHoliday[]
maintenances     ShopMaintenance[]

model ShopHoliday {
  id          String    @id @default(cuid())
  shopId      String    @map("shop_id")
  startDay    String    @map("start_day") @db.VarChar(10)
  endDay      String    @map("end_day") @db.VarChar(10)
  cancelledAt DateTime? @map("cancelled_at")
  setBy       String    @map("set_by")        // VENDOR | ADMIN
  profileId   String?   @map("profile_id")
  endedBy     String?   @map("ended_by")
  createdAt   DateTime  @default(now()) @map("created_at")
  shop        Shop      @relation(fields: [shopId], references: [id], onDelete: Cascade)
  @@index([shopId, startDay])
  @@map("shop_holidays")
}

model ShopMaintenance {
  id        String    @id @default(cuid())
  shopId    String    @map("shop_id")
  startedAt DateTime  @map("started_at")
  endedAt   DateTime? @map("ended_at")
  setBy     String    @map("set_by")        // VENDOR | ADMIN
  profileId String?   @map("profile_id")
  endedBy   String?   @map("ended_by")      // VENDOR | ADMIN | EXPIRED
  shop      Shop      @relation(fields: [shopId], references: [id], onDelete: Cascade)
  @@index([shopId, startedAt])
  @@map("shop_maintenances")
}
```
- `settleModeBoundaries` adds (bound values only, never SQL `now()`, because the columns have no time zone):
  ```ts
  const since = new Date(now.getTime() - 73 * 3600e3)
  const yesterday = addDays(nepalDayOf(now), -1)
  await prisma.$queryRaw`SELECT holiday_start, holiday_end, maintenance_since, maintenance_until, maintenance_by FROM shops
    WHERE holiday_end >= ${yesterday} OR maintenance_until > ${since}`
  ```
  and passes each row to `shopBoundaries`.
- The state route answers `{ takingOrders, reason, until, held, followers, following }`.
- Cart-flags resolves `const sid = r.shopId ?? scope.houseShopId` and passes `{ reason: scope.closed[sid], until: scope.closedUntil?.[sid], held: scope.held?.[sid] === true }` to `cartFlagBlock`, so a product with no shop gives the house shop's holiday wording. `shopTaking` and the product page's live state resolve the same way.
- `/api/follows` rows gain `until`.

- [ ] **Step 1: Write the failing source tests:**
  - `'both raw shop SELECTs read the five mode columns'` (scope.ts and admin.ts: `holiday_start`, `holiday_end`, `maintenance_since`, `maintenance_until`, `maintenance_by`);
  - `'the state route answers until and held'`;
  - `'cart-flags resolves a product with no shop to the house shop and passes the closed reason, until and held'`;
  - `'the settle query binds its times and never uses now()'`.

  Run: FAIL.
- [ ] **Step 2: Schema.** Run `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script`. Expected: only `ALTER TABLE "shops" ADD COLUMN` ×6, `CREATE TABLE "shop_holidays"` and `CREATE TABLE "shop_maintenances"`, each with its index and foreign key. Then run `npx prisma db push` (stop on any question) and `npx prisma generate`.
- [ ] **Step 3: Implement the loading.** Run all globs, `npx tsc --noEmit` and `npm run lint`. Run the Classic check: snapshot and pin clean with no mode set, switch off and on.
- [ ] **Step 4: Local check** with seeds present (`scripts/vendor/seed-catalog.mjs`) and listings on. In `psql`:
  - set a seed shop's `holiday_start` to today and `holiday_end` to today + 3 days;
  - `GET /api/shops/<slug>/state` gives `reason: 'holiday'`, `until: <today+4>`;
  - the shop's products are absent from `/products?search=<one of its names>` and present on `/shop/<slug>`;
  - cart-flags for one of its products gives `why: 'holiday'`.

  Undo the `psql` change.
- [ ] **Step 5: Commit** `Modes: shop mode columns, holiday history, and the live answers`.

### Task 9: Vendor panel: Store status

**Files:**
- Create `src/app/api/vendor/shops/[shopId]/holiday/route.ts`, `src/app/api/vendor/shops/[shopId]/maintenance/route.ts` and `src/components/vendor/StoreStatusCard.tsx`.
- Modify `src/lib/vendor/queries.ts`, `src/app/(vendor)/vendor/shops/[shopId]/page.tsx`, `src/lib/vendor/catalog-view.ts` (the corrected Pause text: `PAUSE_VENDOR` becomes "Pausing stops copying your Daraz orders and products. To take a break, use holiday mode instead."; `PAUSE_PLATFORM` is unchanged), `src/lib/vendor/catalog-view.test.mjs` (line 168, the exact `PAUSE_VENDOR` assertion, updated to the new sentence; this test is not one of piece 3's pinned tests, so editing it is allowed) and `scripts/vendor/isolation-check.mjs` (its cross-vendor checks, lines 352-392 today). `scripts/vendor/isolation-rules.mjs` holds pure helpers and no route list, so it does not change.

**Interfaces, consumes:** `validateHoliday`, `holidayStartRefusal`, `endHoliday`, `validateMaintenanceOn`, `shopMode`, `heldDays` (Task 7); `requireVendor`, `access.shopIds`, `access.can(ability, shopId?)`.

**Interfaces, produces (queries.ts, `access` first as every query there):**
```ts
export function getStoreStatus(access: VendorAccess, shopId: string): Promise<{ mode: 'maintenance' | 'holiday' | null; adminHold: boolean; adminNote: string | null; holiday: { start: string; end: string } | null; maintenanceEndsAt: string | null; maintenanceHoursLeft: number; usedThisYear: number; listingsLive: boolean; isPlatform: boolean } | null>
export function saveHoliday(access: VendorAccess, shopId: string, input: unknown, profileId: string, now: Date): Promise<{ ok: true } | { ok: false; status: 400 | 403 | 404 | 409; error: string }>
export function endHolidayNow(access: VendorAccess, shopId: string, profileId: string, now: Date): Promise<{ ok: true } | { ok: false; status: number; error: string }>
export function setMaintenance(access: VendorAccess, shopId: string, on: boolean, now: Date): Promise<{ ok: true } | { ok: false; status: number; error: string }>
```

**Rules:**
- **The guard, in full.** `access.can` returns `seat.isOwner` for a vendor-wide ability and ignores the shop id (`if (VENDOR_WIDE.has(ability)) return seat.isOwner`; `shops.manage` is vendor-wide), so `can('shops.manage', shopId)` alone would let the owner of vendor A pass for B's shop. Every query, in this order:
  1. 404 unless `access.shopIds.includes(shopId)`;
  2. 403 unless `access.can('shops.manage')` (holiday) or `access.can('shop.edit', shopId)` (maintenance);
  3. every read and write uses `where: { id: shopId, vendorId: access.vendorId }`, as `setShopStatus` and `removeShop` do.
- **While an admin hold is on,** all three routes give 403 "Bala Pasa has closed this shop. Contact us to reopen it." The check is **in the write itself**, not a read before it: every vendor write to the mode columns is a conditional statement (`UPDATE shops SET ... WHERE id = $1 AND vendor_id = $2 AND maintenance_by IS DISTINCT FROM 'ADMIN'`, or Prisma `updateMany` with `maintenanceBy: { not: 'ADMIN' }` plus an `OR maintenanceBy null`), and 0 rows updated gives the 403. The same guard is used inside `saveHoliday`'s transaction. So a vendor request racing an admin's hold can neither clear it nor turn it into a vendor maintenance.
- **A platform shop while listings are off:** 409 with the spec's pointer sentence.
- **`saveHoliday`:**
  - one transaction: replace an upcoming holiday (its history row gets `cancelled_at`), insert the new history row, set the two columns (guarded as above);
  - `holidayStartRefusal(start, null, now)` until piece 4 provides the latest hand-over;
  - no `revalidatePath`.
- **`endHolidayNow`:** applies `endHoliday` (Task 7): before the start day, cancel; from the start day, clear the columns and set the history row's `end_day` to today, `ended_by 'VENDOR'`, `cancelled_at` null.
- **`setMaintenance(on)`:** reads the shop's `shop_maintenances` rows of the last 7 days (closing an expired open row with `ended_at = maintenance_until`, `ended_by 'EXPIRED'`), calls `validateMaintenanceOn(history, now, { holidayInEffect })` and on success sets `maintenance_since = now`, `maintenance_until = until`, `maintenance_by = 'VENDOR'` and inserts the history row, in one transaction. A refusal is 409 with its sentence. `off` clears the three columns and closes the history row (`ended_by 'VENDOR'`). No `revalidatePath`.
- **The card** (spec "Shop modes: vendor panel"):
  - placed above "Pause this shop";
  - built from `ui.tsx` pieces only;
  - date inputs are `type="date"` with `min` = tomorrow;
  - errors are the route's text, shown beside the field.

- [ ] **Step 1: Write the failing tests** in `src/lib/vendor/store-status.test.mjs` (source-reading plus the pure parts):
  - `'every new vendor route starts with requireVendor'`;
  - `'the holiday routes need shops.manage and maintenance needs shop.edit'`;
  - `'no vendor mode route calls revalidatePath'`;
  - `'the vendor mode queries check access.shopIds before any ability'`;
  - `'every vendor mode write is guarded by maintenance_by in its WHERE clause'` (reads `saveHoliday`, `endHolidayNow` and `setMaintenance` in `queries.ts`).

  In `isolation-check.mjs`, beside the existing cross-vendor checks: "owner of A cannot set holiday or maintenance on B1" (404), "packer of A1" (403), "manager of A1 cannot set a holiday" (403).

  The catalog-view test's `PAUSE_VENDOR` assertion is edited to the new sentence in this step.

  Run: FAIL.
- [ ] **Step 2: Implement.** Run all globs, `npx tsc --noEmit` and `npm run lint`.
- [ ] **Step 3: Isolation and browser checks.**
  - Run `node scripts/vendor/isolation-check.mjs` (local only): PASS.
  - In the browser as a seed shop's owner, at 360 and 1440:
    1. schedule a holiday from tomorrow for 3 days;
    2. the card says when it starts;
    3. remove it;
    4. switch maintenance on, and the store page shows the notice;
    5. switch it off, and on again: the card's hours left went down, not back to 72;
    6. switch it off.
  - As a seed manager: the holiday controls are absent and maintenance works.
- [ ] **Step 4: Commit** `Modes: Store status in the vendor panel`.

### Task 10: Admin: holds and ending a mode

**Files:**
- Create `src/app/api/admin/shops/[shopId]/modes/route.ts` and `src/lib/catalog/admin-modes.ts` with `admin-modes.test.mjs`.
- Modify `src/components/admin/VendorDetail.tsx`, `src/app/api/admin/vendors/[id]/route.ts` (the GET includes each shop's mode, note, last 5 holidays, last 10 maintenances and vendor hours used in the last 7 days), and `src/components/admin/VendorsBoard.tsx` (the "Vendor listings" switch: one line under it, "Shop holidays and maintenance of your own shop do not apply while seller listings are off.").

**Interfaces, produces:**
```ts
// admin-modes.ts: import-free
export function parseModeAction(raw: unknown, ctx: { isPlatform: boolean; listingsLive: boolean; shopName: string }):
  | { action: 'hold'; note: string } | { action: 'release' } | { action: 'end-holiday' } | { action: 'end-maintenance' }
  | { error: string; status: 400 | 409 }
export function _typedNameMatches(typed: unknown, name: string): boolean   // a copy of shop-state.ts's typedNameMatches (no import possible); exported for the agreement test
```

**Rules:**
- `hold` needs a note of 3 to 500 characters.
- A platform shop:
  - with listings off: 409 "While seller listings are off, use Settings, Store status.";
  - with listings on: `hold` needs `confirmName` equal to the shop's name, as `parseShopCatalogPatch` does.
- The route requires `ADMIN`.
- Each action is one write:
  - `hold`: `maintenance_by 'ADMIN'`, `maintenance_since now`, `maintenance_until null`, the note; closes any open vendor history row (`ended_by 'ADMIN'`) and inserts an `ADMIN` row;
  - `release`: clears the four maintenance columns and closes the `ADMIN` row;
  - `end-holiday`: `endHoliday` (Task 7: never cancelled once the start day has begun), the history row's `end_day` and `ended_by 'ADMIN'`;
  - `end-maintenance`: clears the columns of a `VENDOR` maintenance only (`WHERE maintenance_by = 'VENDOR'`), closing its row with `ended_by 'ADMIN'`.

  Each is followed by `revalidatePath('/', 'layout')`.

- [ ] **Step 1: Write the failing tests:**
  - `'a hold without a note is refused'`;
  - `'the house shop cannot be held while listings are off'`;
  - `'the house shop needs its name typed to be held while listings are live'`;
  - `'release, end-holiday and end-maintenance need nothing else'`;
  - `'the typed-name copy agrees with shop-state's typedNameMatches'` (imports both modules);
  - source test `'the modes route requires ADMIN and revalidates'`.

  Run: FAIL.
- [ ] **Step 2: Implement.** Run all globs, `npx tsc --noEmit` and `npm run lint`.
- [ ] **Step 3: Browser check as the local admin.**
  - Hold a seed shop with a note. As its owner, the card shows "Closed by Bala Pasa" with the note, and every control is gone.
  - Posting the vendor maintenance route with `on: false` gives 403.
  - Release it.
  - On the house shop with listings off, the card shows the pointer line.
- [ ] **Step 4: Commit** `Modes: admin holds and ending a shop's mode`.

### Task 11: Storefront: the store page, tiles, follows and the wishlist

**Files:** Modify:
- `src/components/shop/ShopView.tsx` and the look's store templates' notice band (`src/components/shop/templates/*`, whichever renders the band)
- `src/components/shop/ShopTile.tsx` (the closed chip)
- `src/app/(shop)/account/following/page.tsx`
- `src/app/(shop)/account/wishlist/page.tsx`
- `src/components/shop/NotTakingOrders.tsx` and its Marketplace form (pass `until`)
- `src/components/shop/SoldBy.tsx` (pass `until` and `held` from `readShopLive`)
- `src/lib/catalog/shops.ts` (`listPublicShops` and `searchPublicShops` return `closedReason` and `until` from the scope; the look's `src/app/api/shops/route.ts` passes them through to the header's shop suggestions, which show `modeTag`. That route is still being written on the look branch: edit it only once the look has committed it)
- `src/lib/catalog/public-product.ts` (`toCard`, line ~299: an option `closedForMode?: boolean` sets `canOrder = false`), and `src/lib/catalog/store-page.ts` (the store page rules: pass `closedForMode` when `scope.closed[shopId]` is `maintenance` or `holiday`)
- `src/app/api/wishlist/route.ts` (each product gains `closedReason` and `until` from `shopTaking(scope, p.shopId ?? scope.houseShopId)` beside `takingOrders`)

**Interfaces, consumes:** `notTakingLine(reason, name, until, now)`, `modeTag`, `shopMode(...).upcoming`, `shopTaking(...).until`, `HOLIDAY_ANNOUNCE_DAYS`.

**Rules:**
- **The store page band** uses `notTakingLine` with `until`.
- **An upcoming holiday** within 7 days shows one plain line under the header, in both shells and every template: "<shop> will be on holiday from <date> to <date>." `ShopView` renders per request, so it may compute this from `now`.
- **No add buttons on a holiday or maintenance store page**, in both shells (the look spec's rule). On the store page only, `toCard`'s `canOrder` is false for a shop whose `scope.closed` reason is `maintenance` or `holiday`. Today a house shop closed by `limit`, `paused` or `stale` with listings on keeps its add buttons. That is left alone here, so the switch-on Classic check stays clean.
- **The `/shops` tile chip, the header shop suggestions, the follow tag and the wishlist tag** all use `modeTag` ("On holiday until 16 October", else `NOT_TAKING_TAG`). The wishlist page reads the new `closedReason` and `until` from `/api/wishlist`.

- [ ] **Step 1: Write the failing tests** (additions to `store-page.test.mjs` and `shop-face.test.mjs`):
  - `'the store page of a holiday shop draws no add button'` (`store-page.ts` passes `closedForMode`, and `toCard` with it gives `canOrder: false`);
  - `'the announcement shows from 7 days before and not after the start'`;
  - `'the tile chip for a holiday names its last day'`;
  - source test `'the wishlist route and searchPublicShops return until'`.

  Run: FAIL.
- [ ] **Step 2: Implement.** Run all globs, `npx tsc --noEmit` and `npm run lint`. Run the Classic check: clean with no mode set.
- [ ] **Step 3: Look check**, per the look plan's procedure and only for these pages: `/shop/<seed slug>` (holiday, maintenance, upcoming), `/shops`, `/account/following` as the seed customer, and one seed product page of the holiday shop.
  - Use Marketplace and Classic, aurora and midnight, at 360 and 1440.
  - `scripts/look/page-audit.js` gives an empty list.
  - Look at every picture.
  - Put the `psql` changes and the theme back.
- [ ] **Step 4: Commit** `Modes: holiday and maintenance on store pages, tiles and follows`.

### Task 12: Proof at a boundary, and the deployment note

**Files:** Create `docs/shop-site-modes-deploy.md`.

- [ ] **Step 1: Run every glob.** The counts are at least Task 1's plus this plan's tests. Then `npx tsc --noEmit` and `npm run lint`.
- [ ] **Step 2: Production build** (`npm run build`, `npm run start`), local database, no other workflow using `.next`. The route list still shows `/` and `/products/[slug]` with their revalidate times (no new `force-dynamic`).
  1. **Scheduled closing boundary.** A holiday starts only at Nepal midnight, so the timed proof uses the same boundary code through `closed: true` with `startsAt` two minutes ahead and `endsAt` six minutes ahead, saved through the admin settings route. Load `/` and a product page twice, so they are cached. After the start:
     - signed out, `POST /api/modes/settle` gives `revalidated: true` (cart-flags settles inside `after()` and answers only `{ flags, taxable, validity }`, so it cannot show this; when it is the first caller, check only that the next load of `/` shows the gate);
     - the next load of `/` and of the product page shows the gate (allow one more load if the first is served stale while it regenerates);
     - the `npm run start` log has **no** `E132` / "Page changed from static to dynamic at runtime" line, before or after the boundary;
     - `POST /api/orders` gives 503 at the exact second, before any revalidation;
     - signed in as staff, `StaffBypass` shows the site and the staff strip.
  2. **ModeClock.** With a page open across `endsAt`, the network panel shows one settle POST and at most three refreshes, and the gate goes. The server log still has no `E132`.
  3. **Shop holiday boundary.** Using `psql`, set a seed shop's holiday to start today with listings on. Restart `npm run start`: the boundary (today's midnight) is earlier than the marker that step 1 moved, and a fresh process starts with an empty marker. Then call the settle route. On the next load the shop's products have left `/` rows and `/products`, the store page says when it is back, and `POST /api/orders` for its product is refused.

  Put every value back.
- [ ] **Step 3: Write `docs/shop-site-modes-deploy.md`:**
  - the branch line (piece 4 builds on this tip);
  - that `db push` adds six columns and two tables (additive);
  - the optional cron line `*/5 * * * * curl -s -H "Authorization: Bearer $CRON_SECRET" https://<site>/api/cron/modes`;
  - what the owner sees in Settings, Store status, and the vendor card;
  - the owner questions of the spec, with their defaults.
- [ ] **Step 4: Commit** `Modes: proof at a boundary and the deployment note`.

---

## Piece 4 hand-off

Piece 4's plan (`2026-11-30-vendor-selling.md`) is rebased onto this tip. These changes go into its tasks. This plan does not edit that file. The owner or the piece-4 builder applies them.

- **Global Constraints.** "Closed reasons `limit paused stale busy`" becomes "Closed reasons `maintenance holiday limit paused stale busy`".
- **Task 4 (working time).** The `holidays` passed to `addWorkingHours`/`addWorkingDays` becomes `workingHolidays(getSellingTexts().holidays, maintenance)` (Task 1 of this plan; piece 4's type is `SellingTexts`). Add the test `'a day of the site holiday is skipped like a listed holiday'`.
- **Task 14, as a step after `saveSellingSettings` exists** (Task 5 has shut the generic settings route to `VENDOR_*` keys, so nothing can write `VENDOR_HOLIDAYS` before Task 14). There is one site holiday at a time, so on every save of `MAINTENANCE_JSON` the settings route calls `saveSellingSettings` to rewrite the **future** part of `VENDOR_HOLIDAYS`: remove every day on or after today that came from the previous stored site holiday and is not in the new one; add the new holiday's days; keep every past day (oldest past days dropped first beyond 60 dates). Replacing Dashain with Tihar therefore keeps Dashain's past days, which 60-day deadlines and the score need, and correcting or removing an upcoming holiday leaves no stray future day. The bot's `holiday off` and `maintenance off` go through the same save path. Test `'removing an upcoming site holiday leaves no future day in VENDOR_HOLIDAYS'`.
- **Task 5 (`shopState`).**
  - Reason order: admin-hold `maintenance`, `holiday`, vendor `maintenance`, `limit`, `paused`, `stale`, `busy`.
  - `ClosedReason` keeps this plan's two reasons.
  - The `busy` cart sentence is added beside `cartNotice`'s `why` branches.
  - `KNOWN_REASONS` keeps `maintenance` and `holiday`.
  - Its test `'with checkout off every answer … is what it was'` loops facts that include this plan's mode facts.
  - Its `toCard` change (`canOrder` true for any shop in `sellingShopIds`) keeps this plan's `closedForMode`: on the store page a shop whose `scope.closed` reason is `maintenance` or `holiday` has `canOrder: false`. Test `'a selling shop on holiday has no add buttons on its store page'`.
- **Task 9 (deadlines).**
  - A shop holiday does not pause deadlines. `saveHoliday` passes `latestHandOverBy`: the latest of `handOverBy`, or `acceptBy + handoverDays` working days for a `NEW` order, over the shop's `NEW ACCEPTED PACKED` orders. Add `'a holiday that starts before an open order's hand-over date is refused'`.
  - The save refusal covers only orders that exist when the holiday is saved. For orders placed later, `buildScope` passes `holidayCutoff = orderCutoff(holidayStart, { acceptHours, handoverDays }, workingHolidays(...))` into the shop facts, so the shop is closed with reason `holiday` (`beforeHoliday`) from the cutoff, and `POST /api/orders` refuses its vendor items (`SHOP_NOT_TAKING_ORDERS`). Add `'an order placed after a holiday is scheduled can never be due inside it'` and `'an order placed the day before a holiday is refused'`.
  - The accepted-holiday `dispatchFrom` for seller items is the first working day after `endsOn`, from the working-time helpers and `workingHolidays()`. Add `'a holiday ending on a Friday gives a dispatch date of Sunday'`.
- **Tasks 11 and 13 (panel).** The Store status card shows "You have N website orders to hand over by <date>" from `openOrderCount` and the same deadline, and, for an upcoming holiday, "New website orders stop on <date> so you can send them before your holiday."
- **Task 13 ("Start selling" confirmation).** "To close for a holiday or a break, pause the shop: orders that arrive while you are away and are not accepted in time are cancelled and count against the shop." becomes "To close for a holiday or a break, schedule a holiday: new orders stop before it starts, and orders you already have must still be handed over on time."
- **Task 14 (admin).** "Why a shop is closed" lists `maintenance` (vendor or Bala Pasa) and `holiday` with its dates, and the shop's maintenance hours in the last 7 days.
- **Task 16 (tick).** `runTick` calls `settleModeBoundaries(now)`. Each run also appends today's Nepal day to `VENDOR_SITE_BLOCKED_DAYS` (written by the tick only, like `VENDOR_TICK_AT`; refused by the generic route like every `VENDOR_*` key) when `effectiveSiteMode(settings.maintenance, now).ordersBlocked`.
- **Task 27 (score).**
  - The 60-day window is lengthened by the union of two counts: the shop's held holiday days inside it (`shop_holidays`, actual days, not cancelled), at most 30; and the days in `VENDOR_SITE_BLOCKED_DAYS` inside it, with no cap (the platform imposed them). A day in both counts once.
  - Test `'a shop back from a 14-day holiday is scored over 74 days'`.
  - Test `'holiday lengthening stops at 30 days'`.
  - Test `'a 30-day paused site holiday does not lower a Trusted shop's tier'`.
- **Tasks 30 and 31 (Sponsored), "Hours shown".**
  - A shop's own `holiday` or vendor `maintenance` is the seller's own state: not refunded.
  - An admin hold is refunded through the same path as an admin takedown or suspension.
  - An hour where `effectiveSiteMode(...).ordersBlocked` is true is the platform's reason: refunded.
  - The booking dialog refuses days that overlap the shop's scheduled holiday. Saving a holiday that overlaps running or upcoming bookings lists them and offers the existing owner cancel-for-refund.
- **Spec sentence** (lifecycle defaults): "A shop that closes for longer pauses itself (piece 3's pause), which the 'Start selling' confirmation says." becomes "A shop that goes away schedules a holiday, which the 'Start selling' confirmation says."
