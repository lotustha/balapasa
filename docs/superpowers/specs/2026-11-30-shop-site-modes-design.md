# Store status: maintenance and holiday, for the whole website and for each shop

Date: 2026-11-30
Status: draft, awaiting owner approval
Fits between the marketplace look's Phase A and piece 4 (vendor selling), or alongside piece 4.
The owner's request (2026-11-30): "I also need maintenance mode and holiday mode for shop and
whole website."

## Where this sits

The website already has one mode: **Maintenance** in Settings (`MAINTENANCE_JSON`: `closed`,
`ordersPaused`, `title`, `message`, `backBy`). It closes the storefront behind a full-screen
notice (`MaintenanceGate`), lets staff through, and blocks `POST /api/orders` with a 503. The
WhatsApp bot can switch it with `maintenance on | pause | off`. It has no schedule and no
holiday form. `backBy` is a time with no time zone, so the browser reads it in its own zone.

A shop has three closed reasons from piece 3 (`limit`, `paused`, `stale`, in
`src/lib/catalog/shop-state.ts`). A closed shop leaves search, lists, home rows, the feed and
"From shops you follow", but its store page, product pages, wishlist entries, sitemap entries
and follow rows still work and say "Not taking orders right now". `PAUSED` is a shop status
that **also stops the Daraz order and catalog copy** (`scripts/daraz/connections.mjs` requires
`status = 'ACTIVE'`). After three days without a copy the shop goes `stale`. Both the admin and
the vendor owner can set `PAUSED`, and nothing records which of them set it.

Piece 4 (`2026-11-30-vendor-selling-design.md`, designed, not built) adds the `busy` reason,
seller deadlines counted in working time with an admin list of public holidays
(`VENDOR_HOLIDAYS`), a tick job, and a 60-day score. Its lifecycle section says: "A shop that
closes for longer pauses itself (piece 3's pause)." This design replaces that sentence (see
"Piece 4").

The standing rule for marketplace behaviour is "do as Daraz does".

## Intent

Four modes, each with one clear meaning:

| Mode | What it is for | Who sets it | When it starts and ends |
|---|---|---|---|
| **Site maintenance** | The whole store is closed or not taking orders, for work on the site | Admin (and the bot) | Now, or at a set time. It ends when switched off, or at a set time. |
| **Site holiday** | A festival break (Dashain, Tihar). The store stays open to browse. | Admin | Between two dates, with no one present. Orders are either paused or taken with a "sent from" date. |
| **Shop holiday** | A seller goes away (Daraz's Holiday Mode) | Shop owner; admin can end it | Between two dates, scheduled ahead, with no one present |
| **Shop maintenance** | A shop stops for a few hours, for example to fix its catalog | Shop owner or manager, for at most 72 hours in any 7 days. Admin as a hold the vendor cannot lift. | Now. The vendor ends it, or it ends by itself when its hours run out. An admin hold ends only when the admin ends it. |

## Goals

- A store with no mode set looks and behaves exactly as it does today, byte for byte, on every
  page and in every answer. Saved `MAINTENANCE_JSON` values keep their meaning.
- Every start and end is computed from dates when it is read, in Nepal time (UTC+5:45). No cron
  is needed for a mode to start or end. `POST /api/orders` is the real gate and is exact to the
  second.
- Cached pages catch up at each start and end without a cron. A cron and piece 4's tick can
  help, but nothing depends on them.
- A shop on holiday or in maintenance is **closed**, not hidden: it drops out of search and
  lists, and its store page and product pages say when it is back.
- Orders already placed are fulfilled. A holiday cannot be used to dodge deadlines or the score.
- Every customer-facing sentence is plain, in sentence case, and promises nothing the shop or
  the store cannot keep.

## Non-goals

- Closing hours or a weekly timetable for a shop ("closed on Saturdays"). Piece 4's working
  time already skips Saturdays for deadlines.
- A shop holiday message typed by the seller. The customer sees fixed wording and the return
  date only, as on Daraz. Piece 4 forbids showing seller text in the platform's voice.
- Holiday or maintenance for the till (POS) or for staff tools.
- Making the maintenance screen a server-side branch, so that the storefront is no longer sent
  inside the RSC payload while closed. This gap exists today and is listed under "Still owed".
- Changing who may set or lift `PAUSED`. This is owner question 6.

## Anti-goals

- Reusing `PAUSED` for holiday or maintenance. It stops the Daraz copy. A shop on holiday must
  keep copying its Daraz orders, which still have to be fulfilled, and its catalog, so it is
  not `stale` when it returns.
- A mode that hides a shop. Hidden means 404 store page, product pages gone from the sitemap
  and the wishlist, follows dropped, and the cart saying "no longer available". All of that is
  wrong for a shop that is coming back.
- Baking a shop's closed state into cached HTML (piece 3's `orderingFor` rule stands).
- A schedule read in the visitor's browser zone.

## Constraints

- Next.js 16.2 App Router. `revalidatePath` may be called from Route Handlers and Server
  Functions, not while rendering. `after()` in a static page runs at build or revalidate time,
  not on every request (`node_modules/next/dist/docs/01-app/03-api-reference/04-functions/after.md`).
  So the "first request after a boundary" check lives in route handlers that are already
  dynamic.
- Cached routes: `/` and `/products/[slug]` revalidate every 300 s, `/products` every 3600 s,
  `/deals` every 60 s. `/checkout`, `/shops`, `/shop/[slug]` (through `ShopView`), the state
  route, `cart-flags`, `store-config` (60 s public cache) and `POST /api/orders` are per
  request.
- Today the `(shop)` layout reads the sign-in cookie (through `getCurrentUser`) while a site
  switch is on, to let staff past the gate. On a cached route (`/` and `/products/[slug]` at
  300 s, `/products` at 3600 s) that is a dynamic API inside an ISR render. In production, when
  a regeneration of a static page ends with revalidate 0, Next 16 throws "Page changed from
  static to dynamic at runtime" (`E132`,
  `node_modules/next/dist/build/templates/app-page.js`, the `isSSG && revalidate === 0 &&
  !isDev` branch). The regeneration fails and the old page, with no gate, keeps being served.
  The development server skips this check. Today the switch is flipped by hand, so the risk
  stays hidden. A scheduled closing would trigger it unattended. **This design therefore takes
  every dynamic API out of the layout**: it never calls `getCurrentUser`, `cookies` or
  `headers`. Staff get past the gate through a client island (see "Site modes: where they
  act").
- Schema changes are additive and are applied with `prisma db push`.
- Tested logic is import-free `.ts` (type-only imports allowed), run by `node --test` from
  `.mjs` files. Time logic takes `now` as an argument.
- Piece 3's pinned precedence tests stay true without edits:
  - `'a paused and at its limit reports limit'`
  - `'a paused and stale shop reports paused'`
  - `'no shop is ever closed while listings are not live'`
  - `'a paused platform shop stays open'`

## Daraz as the reference, and what was not verified

Daraz's Seller Center is Lazada's (both are Alibaba's). Lazada documents Holiday Mode like this:
- The seller picks a start date and an end date.
- The earliest start is the next day.
- It starts at 00:00 on the start date and ends at 23:59 on the end date.
- The shop's products are taken offline for new orders.
- Orders placed before the holiday still follow the normal deadlines, so sellers are told to set
  it a few days ahead and clear pending orders first.

Daraz's own help pages were not found in a search on 2026-11-30. Every limit below that Lazada
does not state (the maximum length, the cool-down, the yearly cap, how far ahead an upcoming
holiday is announced) is a default chosen here. Each one is an owner question.

## Design

### Words used below

- **Nepal day**: a calendar date `YYYY-MM-DD` in Nepal time. A Nepal day runs from 00:00 to
  24:00 at UTC+5:45.
- **Nepal time string**: `YYYY-MM-DDTHH:mm`, read as Nepal time wherever it is read (the
  server, a browser in London, the VPS in any zone). Today's `backBy` takes this meaning. It
  is shown as written today, so for the owner, who sets it in Nepal, nothing changes. A
  `datetime-local` input can produce `YYYY-MM-DDTHH:mm:ss` (and a stored value may carry
  seconds or milliseconds), so the reader also accepts `:ss` and `:ss.sss`, ignores them, and a
  save normalizes the value to `YYYY-MM-DDTHH:mm`. A stored `backBy` with seconds therefore
  still shows and never blocks a later save.
- **In effect**: a mode's switch is on and `now` is inside its window.
- **Boundary**: an instant when some mode starts or ends.

### Site modes: the data

`MAINTENANCE_JSON` keeps every key it has and gains three optional keys. A missing key means
what the store does today.

```
closed:       boolean   // as today
ordersPaused: boolean   // as today
title:        string    // as today
message:      string    // as today
backBy:       string    // as today, now explicitly a Nepal time string
startsAt:     string    // new. Nepal time string. '' = from the moment it is switched on
endsAt:       string    // new. Nepal time string. '' = until switched off
holiday:      null | {  // new
  startsOn:   string    // Nepal day, from 00:00
  endsOn:     string    // Nepal day, to 24:00 (inclusive)
  orders:     'paused' | 'accepted'
  title:      string    // e.g. "Dashain", at most 40 characters
  message:    string    // optional, at most 300 characters
  noticeDays: number    // 0 to 14, default 3: the strip announces it this many days ahead
}
```

Why one key and not a new one:
- The bot writes `{ ...parseMaintenance(row), closed, ordersPaused }`. One key with a parser
  that knows every field is one place to keep correct.
- A new key starting `VENDOR_` would be refused by piece 4's `isRefusedSettingKey`.
- `MAINTENANCE_JSON` is already admin-only and public, and saving it already revalidates.

There is one site holiday at a time. A store sets Dashain, and when it is over, sets Tihar.
This is enough for the owner's case. A list is owner question 3.

### Site modes: what is in effect

One pure function decides, `effectiveSiteMode(m, now)`, in `src/lib/site-mode.ts`. The order
of precedence:

1. **Closed.** `closed` and `now` is in `[startsAt, endsAt)`. Full-screen notice for visitors,
   staff bypass, orders blocked, `noindex`.
2. **Orders paused.** `ordersPaused` (or `closed`, which implies it) and `now` is in the
   window. The store can be browsed, the strip shows, orders are blocked.
3. **Holiday.** `holiday` set and `now` is in
   `[startOf(startsOn), startOf(endsOn + 1 day))`. The store can be browsed and the strip
   shows. Orders are blocked when `orders = 'paused'`. Otherwise they are taken, and checkout,
   the confirmation mail and the app say "Orders placed now are sent from <endsOn + 1 day>."
4. **Holiday announced.** `holiday` set and `now` is within `noticeDays` before
   `startsOn`. Only the strip shows.
5. **Open.**

Its answer:

```ts
interface SiteMode {
  kind: 'open' | 'closed' | 'paused' | 'holiday'
  ordersBlocked: boolean
  title: string            // the admin's, or the fallback for the kind
  message: string          // the admin's, or the fallback for the kind
  backByLabel: string | null       // "Tuesday 20 October, 6:00 pm" (from endsAt, else backBy)
  dispatchFrom: string | null      // Nepal day, only for a holiday that takes orders
  strip: string | null             // the one-line strip text, null when none
  nextChangeAt: Date | null        // the next boundary after now, for the client clock
}
```

`ordersBlocked(m)` stays exported and unchanged, so a caller that was missed still compiles and
behaves as today. Every caller moves to `effectiveSiteMode(m, now)` in one task, and so does
every direct read of `maintenance.closed` or `maintenance.ordersPaused`. A missed direct read
would act on the raw switch: robots would `noindex` the store as soon as a closing is
scheduled for next week, and the admin strip would still say "closed" after `endsAt`. A source
test therefore holds that, outside `site-settings-shared.ts`, `site-mode.ts`, the admin
settings form and their tests, no file under `src/` contains `maintenance.closed`,
`maintenance.ordersPaused` or `ordersBlocked(`. The callers are:
- `(shop)/layout.tsx`
- `checkout/page.tsx`
- `api/orders/route.ts`
- `api/store-config`
- `(admin)/layout.tsx`
- `app/layout.tsx` (robots)
- `bot-commands.ts`
- the admin settings page

A saved value with only the old five keys gives exactly today's answers. A test pins this for
every combination of `closed` and `ordersPaused`, including the strip, the 503 text and the
apps' legacy `maintenance` object, with a normal and a whitespace-only message.

`site-mode.ts` is import-free like every tested module here. Under `node --test` a relative
import between two `.ts` files does not resolve: `tsconfig` uses `moduleResolution: "bundler"`
without `allowImportingTsExtensions`, so an extensionless import passes `tsc` but fails in
Node, and a `.ts` import fails `tsc`. `site-mode.ts` therefore keeps its own copies of
`MAINTENANCE_FALLBACK_TITLE`, `MAINTENANCE_FALLBACK_MESSAGE` and
`ORDERS_PAUSED_FALLBACK_MESSAGE` (exported), and a test that imports both modules holds that
they equal the values in `site-settings-shared.ts`. Type-only imports are allowed.

### Site modes: copy

All text is in sentence case. The admin's title and message replace the fallbacks where they
are set.

- **Closed.** As today: title "We'll be back soon" and today's message. "Back by" now shows
  `backByLabel`, which the server formats in Nepal time. The client no longer parses it, so
  `suppressHydrationWarning` goes.
- **Paused.** As today: "We are not taking new orders right now. Please check back shortly."
- **Holiday, orders paused.** Strip: "<title>: we are closed from <Tuesday 6 October> to
  <Friday 16 October> and are not taking orders. You can still browse and save items." The
  checkout page says "Ordering is paused", gives the message, and says "We take orders again on
  <Saturday 17 October>. Your cart is saved."
- **Holiday, orders taken.** Strip: "<title>: orders placed now are sent from
  <Saturday 17 October>." Checkout shows the same sentence above "Place order". The
  order-confirmed mail and the success page carry it as one line.
  - While `dispatchFrom` is set, nothing may promise faster delivery. Checkout treats
    `expressEligibility` as `{ expressAvailable: false, regularToday: false }`, so neither the
    paid "Today (Express)" option nor "Delivered today" is offered. The shipping coverage route
    (`src/app/api/shipping/coverage/route.ts`), which builds the express option, leaves it
    out. `POST /api/orders` refuses `express: true` with the existing 409 "Express same-day
    delivery is no longer available ..." (the server is the gate).
  - The success page decides the line from the order's own time:
    `effectiveSiteMode(settings.maintenance, order.createdAt).dispatchFrom`, shown only while
    that day is still in the future. An order placed before an accepted holiday never shows
    it, and an order placed during one keeps it until its dispatch day.
  - The admin's holiday form warns when `endsOn + 1` is a Saturday: "Sellers do not send
    parcels on Saturdays. Seller items are sent from the next working day." (piece 4's working
    time skips Saturdays; see "Piece 4").
- **Holiday announced.** Strip: "<title>: we are closed from <date> to <date>." With
  `orders = 'paused'` it adds "Orders placed before then are sent as usual."
- Dates are written "Tuesday 6 October" with no year. The year is added only when it is not
  the year of `now`. A pure formatter with fixed English month and weekday names does this, so
  the server and the browser always agree.

### Site modes: where they act

- **The (shop) layout and `StorefrontFrame`.** The look's Task 21 moves the body of
  `(shop)/layout.tsx` (providers, header, `main`, footer, the paused strip, the staff strip) into
  `src/components/layout/StorefrontFrame.tsx`, which `src/app/not-found.tsx` also renders under
  the Marketplace shell. So:
  - The layout computes `mode = effectiveSiteMode(settings.maintenance, now)` and passes `mode`
    and `nextChangeAt` to `StorefrontFrame` as props. It never reads the visitor: no
    `getCurrentUser`, `cookies` or `headers` (see Constraints, `E132`).
  - `StorefrontFrame` renders `SiteModeStrip` where today's paused `<p>` is, and `ModeClock`.
    `not-found.tsx` reads the site settings (one added call, Marketplace only), computes its own
    `effectiveSiteMode` and passes the same props, so a 404 page shows the same strip, and
    behind the same gate while closed.
  - For kind `closed`, the layout wraps the frame in `MaintenanceGate` **for everyone**. Inside
    the gate a client island, `StaffBypass`, calls `GET /api/auth/me` once. For a `STAFF`
    visitor it shows the children with today's staff strip ("Maintenance mode is on: ...",
    unchanged text). For everyone else the gate stays. The children are already in the RSC
    payload today (see "Still owed"), so nothing new leaks. Checkout and `POST /api/orders`
    still check staff on the server.
  - Cached pages are therefore identical for every visitor in every mode, and a regeneration
    after a boundary stays static.
  - The holiday and paused strips share today's `data-maintenance="orders-paused"` slot, which
    becomes `data-site-mode="<kind>"`. The old attribute stays on the paused strip.
  - The strip takes the marketplace look's colours: `--mk-warn-*` under the Marketplace shell,
    today's amber in Classic. It is not dismissible: it says something about every order.
- **Time in a cached render.** The marketplace look forbids reading the clock to decide what a
  cached page shows. The layout is a named exception, for these reasons:
  - Its output changes only at boundaries known in advance.
  - Each boundary revalidates the storefront (next section).
  - A client clock corrects a page served across a boundary.
  - No digits of the server's clock are printed: the dates shown come from settings.
  - `loadShopScope` already decides `limit` and `stale` from `new Date()` on cached pages.
- **Checkout page.** Blocked for non-staff when `mode.ordersBlocked`, with the holiday wording
  when the kind is `holiday`. For a holiday that takes orders, it passes `dispatchFrom` to the
  client for the notice.
- **`POST /api/orders`.** `mode.ordersBlocked` and not staff gives a 503
  `{ error, maintenance: true }`, as today. `error` is the admin's trimmed message (for a
  holiday, the holiday's), else the orders-paused fallback (also while closed, as today),
  followed by the "We take orders again on <date>." sentence when the kind is `holiday`. With
  only the five old keys this is exactly today's text, so the answer does not change. `CheckoutClient` learns
  that answer: it shows the message in place of the generic error. While `dispatchFrom` is set
  the route also refuses `express` (see "Site modes: copy").
- **`store-config` (apps).**
  - `maintenance.closed` and `maintenance.ordersPaused` are now the *effective* values, so the
    apps in the stores today pause during a paused holiday and keep selling during one that
    takes orders.
  - `closed` and `ordersPaused` always come from the effective mode, so a closing scheduled for
    next week does not close the old apps today.
  - The legacy `maintenance.title`, `message` and `backBy` follow the effective mode too. Old
    apps would otherwise show a stale maintenance message and "back by" time during Dashain,
    because "Switch off" keeps the words. While the kind is `holiday`: the holiday's title and
    message (or the strip sentence), `backBy: null`. While the kind is `closed` or `paused`:
    today's computation for title and message, and `backBy` is the ISO form (`+05:45`) of
    `endsAt` when set, else today's raw `backBy`. While the kind is `open`: computed exactly as
    today. So a store with only the five old keys gives byte-identical output.
  - A new `mode` object carries `{ kind, ordersBlocked, title, message, backBy (ISO with
    +05:45 or null), holiday: { title, startsOn, endsOn, orders, dispatchFrom } | null, strip,
    nextChangeAt }`.
  - The catch fallback gains `maintenance` with every value off.
  - The two mobile docs pages describe `mode`.
- **robots.** `noindex` only while kind is `closed`. Never for a holiday or a pause.
- **Admin layout strip.**
  - Shows what is in effect now.
  - Also shows what is scheduled: "Store closes at Tuesday 6 October, 10:00 pm", "Dashain
    holiday from ... to ...".
  - One pure function, `siteModeSummary(m, now)`, gives these lines.
- **Bot.**
  - `maintenance` reports what is in effect and what is scheduled.
  - `maintenance off` clears `closed`, `ordersPaused`, `startsAt`, `endsAt` **and the
    holiday**, so no schedule closes the store again.
  - `maintenance on` and `pause` clear `startsAt` and `endsAt`, so they act now.
  - A new `holiday` command reports the site holiday. `holiday off` removes it, with the same
    "yes within 2 minutes" step.
  - Holidays are not created by chat: dates typed into WhatsApp are too easy to get wrong.
- **Crons.**
  - The abandoned-cart nudge does not run while `ordersBlocked`.
  - When it runs, it leaves out items whose shop the scope cannot order from (`blockFor` not
    null).
  - Back-in-stock mail uses `listWhere`, which covers shop modes, but not site modes. While
    `ordersBlocked`, `runBackInStockNotifications` returns `{ notified: 0, skipped:
    'orders-blocked' }` early, **without stamping `notifiedAt`**, so subscribers get the alert
    when ordering reopens rather than an invitation to buy now.
- **The till (POS) and the admin "add item" route are not gated by any mode.** Staff sell in
  person during maintenance and holidays. This is stated in a source test.

### Site modes: admin

Settings, tab "Close store or pause orders", becomes "Store status", with three blocks:

1. **Maintenance**, as today, plus:
   - "Starts" (Now / At a time: a date and a time, Nepal time);
   - "Ends" (When I switch it off / At a time).
   - The hint "The store does not reopen by itself" shows only when no end time is set.
2. **Holiday**:
   - title, first day, last day, orders ("Pause orders" / "Take orders and send them after the
     holiday"), message, and "Announce it ... days before" (0 to 14);
   - Save and Remove;
   - a preview line of the strip text and of the checkout notice.
3. **What customers see now**: the `siteModeSummary` lines.

The settings route validates `MAINTENANCE_JSON` on the server with `validateMaintenance(raw,
now)`:
- known keys only;
- title at most 80 characters, message at most 400;
- times well-formed, and `endsAt` after `startsAt`;
- holiday days well-formed, `endsOn >= startsOn`, and at most 30 days long;
- a holiday that has already ended is dropped (saved as `null`), not refused. The form posts
  the whole value, so after Dashain every later save would otherwise fail. A holiday that is
  newly entered with dates already in the past is refused;
- `noticeDays` 0 to 14.

A save the validator refuses returns 400 with the reason and writes nothing.

### Catching up without a cron

The server gates read settings per request, so they are exact. Cached pages are not, so:

1. **Boundaries are pure.**
   - `siteBoundaries(m)` gives the instants of `startsAt`, `endsAt`, the holiday's start and
     end, and its announcement start.
   - `shopBoundaries(facts)` gives a shop holiday's start and end (and, from piece 4, its
     order cutoff) and a vendor maintenance's `maintenance_until`.
   - `latestBoundary(times, now)` gives the last of them at or before `now`.
2. **`settleModeBoundaries(now)`** (server only, `src/lib/modes-settle.ts`):
   - It reads the site settings and the holiday and maintenance columns of the shops that have
     one (one small query).
   - It finds the latest boundary.
   - If that boundary is later than an in-process marker, it calls
     `revalidatePath('/', 'layout')` and moves the marker.
   - The marker starts empty when the process starts, so the first call after a restart
     revalidates once. That is harmless.
   - There is no database write from a GET.
3. **Who calls it:**
   - every per-request route a visitor or the app reaches often, through `after()` so the
     answer is not delayed: `GET /api/shops/[slug]/state`, `POST /api/products/cart-flags`,
     `GET /api/store-config`, `POST /api/orders`;
   - a public `POST /api/modes/settle` with no body. It revalidates only when a real boundary
     has passed, so it is safe to call;
   - an optional `GET /api/cron/modes` with `CRON_SECRET` (a line in the deployment note, every
     5 minutes);
   - piece 4's tick.
4. **`ModeClock`** (client island in the layout) gets `nextChangeAt` from the server render.
   When that instant has passed, on load or while the page is open:
   - it calls `POST /api/modes/settle` once;
   - then `router.refresh()`.

   `revalidatePath` from a Route Handler only marks the path; the regeneration happens on the
   next visit (`revalidatePath.md`), and that visit may be served stale while it regenerates.
   So if the refreshed page still carries the same past `nextChangeAt`, `ModeClock` refreshes
   at most twice more, after 2 s and after 10 s, and then stops. A visitor on a page cached
   across a boundary sees the right strip or gate a moment later. It never loops: at most three
   refreshes per `nextChangeAt` value.

The longest a list can show a shop that has just gone on holiday is the time to the first of
these calls after midnight. That is seconds on a busy store and at most the route's revalidate
window on an idle one. In that time the shop's product page, store page, cart and the order
gate are already right.

### Shop modes: the data

New nullable columns on `shops`. Nothing existing changes.

| Column | Type | Meaning |
|---|---|---|
| `holiday_start` | `varchar(10)` | Nepal day the holiday starts. Null means no holiday set. |
| `holiday_end` | `varchar(10)` | Nepal day it ends, inclusive |
| `maintenance_since` | `timestamp(3)` (the repo's `DateTime`, UTC, no time zone, like every other column here) | When maintenance was switched on. Null means off. |
| `maintenance_until` | `timestamp(3)` | When a vendor maintenance ends by itself: switch-on time plus what is left of the 72-hour budget (below). Null for an admin hold. |
| `maintenance_by` | `text` | `VENDOR` or `ADMIN`. An `ADMIN` value is a hold the vendor cannot lift. |
| `maintenance_note` | `text` | The admin's note to the vendor. Shown in the panel only, never to customers. |

A new table `shop_holidays` keeps the history that the limits and piece 4's score need:

| Column | Meaning |
|---|---|
| `id`, `shop_id` | |
| `start_day`, `end_day` | Planned dates. `end_day` is rewritten to the Nepal day it was ended when the holiday ends early (never earlier than `start_day`). |
| `cancelled_at` | Set only when a holiday is removed **before its start day begins** (then it counts for nothing). A holiday whose start day has begun is never cancelled: ending it counts at least one held day. |
| `set_by`, `profile_id` | `VENDOR` or `ADMIN`, and who |
| `ended_by` | `VENDOR` or `ADMIN` when ended early, else null |
| `created_at` | |

A new table `shop_maintenances` records every maintenance, so the vendor limit can be checked
and the admin can see a pattern:

| Column | Meaning |
|---|---|
| `id`, `shop_id` | |
| `started_at`, `ended_at` | When it was switched on, and when it actually ended (switched off, expired, or ended by the admin). `ended_at` is null while running; an expired one is closed lazily at the next write or read of the history, using `maintenance_until`. |
| `set_by`, `profile_id` | `VENDOR` or `ADMIN`, and who |
| `ended_by` | `VENDOR`, `ADMIN` or `EXPIRED` |

The `shops` columns hold the one current or upcoming holiday and the current maintenance, so the
scope query reads them without a join. Every write sets both in one transaction.

Times are compared with bound JavaScript `Date` values, never with SQL `now()`, because a
column without a time zone compared with `now()` depends on the database session's zone.

### Shop modes: the rules

`shopMode(facts, now)` lives in `src/lib/catalog/shop-state.ts`, which stays import-free.
The save-time limits live in a new import-free `shop-modes.ts`.

- **Maintenance in effect:**
  - `maintenance_by = 'ADMIN'` and `maintenance_since` is set (an **admin hold**); or
  - `maintenance_by = 'VENDOR'` and `now < maintenance_until` (a **vendor maintenance**).
- **Holiday in effect:** `holiday_start <= nepalDay(now) <= holiday_end`.
- **Holiday upcoming:** `holiday_start` is after today. The store page announces it from 7 days
  before its start.

Holiday limits, checked by `validateHoliday` when a vendor saves. These are assumed defaults
(see "Daraz as the reference"):
- **Earliest start: tomorrow** (Lazada's rule). Immediate stops are what maintenance is for.
- **Length: 1 to 30 days.**
- **Cool-down:** a new holiday may not start within **7 days** after the end of the last one
  that was held. Its actual end counts, so ending early does not shorten the cool-down.
- **Yearly cap:** at most **60 holiday days** held per calendar year (Nepal days, actual).
- A running holiday may be ended now ("I'm back"). The shop reopens at once (the `shops`
  columns are cleared), and the history row keeps `end_day` = today's Nepal day (at least
  `start_day`), `ended_by` set, `cancelled_at` null. Today counts as a held day, and the
  cool-down runs from today. So scheduling a one-day holiday for tomorrow and ending it late
  that day, again and again, still meets the cool-down and the yearly cap. It may not be moved
  or lengthened: to go away longer, end it and wait out the cool-down.
- An upcoming holiday (start day not yet begun) may be changed or removed. Only then is the
  history row marked `cancelled_at`.
- **Open orders** (piece 4): saving is refused while the shop has a website order whose
  hand-over deadline falls on or after the chosen start. Text: "You have website orders to
  hand over by <date>. Start your holiday after that, or finish them first."
  `holidayStartRefusal(start, latestHandOverBy)` is pure and is built now. Before piece 4 the
  caller passes `null`, so it never refuses.
- **New orders stop before the holiday** (piece 4). The save-time refusal covers only orders
  that already exist. A holiday may be saved days ahead, and orders placed between the save
  and the start could have their hand-over deadline inside the holiday. So from the
  **order cutoff** the shop is closed for new website orders with reason `holiday`:
  `orderCutoff(holidayStart, windows, holidays)` is the last instant at which a new order's
  latest hand-over (accept window plus hand-over days, in piece 4's working time) still ends
  before 00:00 on `holiday_start`. It is pure and built now. Before piece 4, `windows` is null
  and the cutoff is the start itself: the only orders then are house orders, which have no
  seller deadlines. The test "an order placed after a holiday is scheduled can never be due
  inside it" holds this in piece 4. The vendor card says "New website orders stop on <date>
  so you can send them before your holiday." The store page between the cutoff and the start
  says "<shop> is not taking new orders before its holiday. It is on holiday until <last
  day>."

**Vendor maintenance limits.** Maintenance is for short fixes. Without limits a vendor could
switch it off and on, or on again when it runs out, and stay closed for weeks while skipping
every holiday limit and the open-orders refusal.
- A vendor maintenance may use **at most 72 hours in any rolling 7 days** (summed over
  `shop_maintenances`, actual durations). Switching on sets `maintenance_until = now + (72 h −
  hours used in the last 7 days)`.
- After a vendor maintenance **expires by itself**, it cannot be switched on again for
  **24 hours**.
- `validateMaintenanceOn(history, now)` is pure. Its refusal: "Maintenance is for short fixes.
  To close for longer, schedule a holiday."
- Switching on is refused with 409 while a holiday is in effect: "Your shop is already closed
  for your holiday."
- An admin hold has no limit, and is recorded in the same history.

**Who may set what:**

| Action | Vendor owner | Manager | Packer | Admin |
|---|---|---|---|---|
| Schedule, change, remove or end a holiday | yes (`shops.manage`) | no | no | end only |
| Maintenance on or off | yes (`shop.edit`) | yes (`shop.edit`) | no | yes |
| Place or lift an admin hold | no | no | no | yes |

- Existing abilities are used, so `access.ts` does not change.
- A holiday is a decision about the business, like Pause, so it is owner-only.
- Maintenance is day-to-day catalog work, which managers do.
- The guard on the vendor routes is written out in full, because `access.can` returns
  `seat.isOwner` for a vendor-wide ability such as `shops.manage` and ignores the shop id:
  404 unless `access.shopIds.includes(shopId)`; then 403 unless `access.can('shops.manage')`
  (holiday) or `access.can('shop.edit', shopId)` (maintenance). Every write uses
  `where: { id: shopId, vendorId: access.vendorId }`, as `setShopStatus` and `removeShop` do.
- While an admin hold is on, the vendor's maintenance and holiday routes answer 403 "Bala Pasa
  has closed this shop. Contact us to reopen it.", and the panel shows the admin's note.
- The hold check is not a read followed by a write. Every vendor write to the mode columns is
  conditional in the same statement (`... WHERE id = $1 AND vendor_id = $2 AND maintenance_by
  IS DISTINCT FROM 'ADMIN'`), inside `saveHoliday`'s transaction too. No row updated gives the
  403 hold sentence. So a vendor request that races an admin's hold can neither clear it nor
  turn it into a vendor maintenance that expires.

### Shop modes: the state they give

Two closed reasons are added: `ClosedReason = 'limit' | 'paused' | 'stale' | 'maintenance' |
'holiday'`. In `shopState`:

1. The hidden checks, as today.
2. A platform shop with listings not live is `open`, as today. **No shop mode reaches the house
   shop while listings are off**: in that state the website is the house shop, so the site
   modes are the tool. The admin and vendor controls say so (below).
3. **`maintenance` for an admin hold**, for any shop (platform shops too, while listings are
   live). The scope marks it in `held: Record<shopId, true>`.
4. **`holiday`**: in effect, or past its order cutoff (piece 4), for any shop (platform shops
   too, while listings are live).
5. **`maintenance` for a vendor maintenance** in effect.
6. `limit`, `paused`, `stale`, as today. Piece 4 adds `busy` after `stale`.

Why this order:
- These modes carry the truth about when the shop is back.
- A shop on holiday that also hit its limit must not say "opens again tomorrow".
- The admin's hold must always show, so it is first.
- A holiday outranks a vendor maintenance, so a vendor who switches maintenance on during a
  14-day holiday cannot turn "on holiday until 16 October" into "closed for a short while".
  The maintenance route also refuses that switch (409), so this is a second guard.

The order of the existing three does not change, so their pinned tests stay true.

**Hidden or closed: closed.** This is the Daraz behaviour: the shop is out of search, and its
store page says it is on holiday.
- Out of: product search, `/products`, home rows, deals, "From shops you follow", the feed
  (platform shops), back-in-stock mail.
- Still there: the store page, product pages reached directly, the wishlist, the sitemap,
  `/shops`, follow rows, and the header's "Shops" name search (`searchPublicShops`, the look's
  `GET /api/shops`). A name search is a lookup for one shop, like the `/shops` directory, so
  the suggestion stays and carries the same tag as the tile ("On holiday until 16 October", or
  "Not taking orders right now"). Products are what leave search, as on Daraz.

All of this is what `closed` already does through `listShopIds` and `pageShopIds`, so no
filter changes.

The scope gains two optional maps (optional, so existing `ShopScope` literals such as
`NO_SHOPS` in `src/app/(shop)/products/page.tsx` still compile; readers use `?.`):
- `closedUntil?: Record<shopId, string>`: for holidays only, the first Nepal day back
  (`holiday_end + 1`). Maintenance has no date to promise.
- `held?: Record<shopId, true>`: shops closed by an admin hold.

**One convention for dates:** every `until` in code is the first Nepal day back. Every
customer sentence names the **last day of the holiday**, rendered as `addDays(until, -1)`.
`until` travels through:
- `shopTaking` (as `until`, plus `held`);
- `GET /api/shops/[slug]/state`;
- `ShopLive` / `readShopLive`;
- `cartFlagBlock` (`until`, `why`);
- `cartNotice`;
- `/api/follows`, `/api/wishlist`, `listPublicShops` and `searchPublicShops`;
- the store page.

A product with no shop resolves to the house shop (`r.shopId ?? scope.houseShopId`) before
these maps are read, so a house-shop holiday gives products with no shop the holiday wording
too, in cart-flags, `shopTaking` and the product page's live state.

Product answers for the apps (`takingOrders`) do not change.

### Shop modes: copy

| Place | Holiday | Vendor maintenance | Admin hold |
|---|---|---|---|
| Notice title (`NOT_TAKING_TITLE`, unchanged) | Not taking orders right now | Not taking orders right now | Not taking orders right now |
| Notice line (`notTakingLine`) | "<shop> is on holiday until Friday 16 October." | "This shop is closed for a short while." | "This shop is not taking orders right now." |
| Cart (`cartNotice`) | "<shop> is on holiday until Friday 16 October. Remove its items to check out the rest, or keep them for when it is back." | "<shop> is closed for a short while. Remove its items to check out the rest, or try again later." | "<shop> is not taking orders right now. Remove its items to check out the rest." |
| Order refusal (`orderRefusal`, unchanged) | "<shop> is not taking orders right now. Please remove its items and try again." | same | same |
| Follow and wishlist tag | "On holiday until 16 October" | "Not taking orders right now" (unchanged) | same |
| `/shops` tile chip and header shop search (look) | "On holiday until 16 October" | "Not taking orders right now" | same |
| Store page, between the order cutoff and the start (piece 4) | "<shop> is not taking new orders before its holiday. It is on holiday until Friday 16 October." | none | none |
| Store page, upcoming holiday (7 days before) | "<shop> will be on holiday from Tuesday 6 October to Friday 16 October." | none | none |

- **One form everywhere:** "on holiday until <last day>", Lazada's inclusive end date. No
  sentence says "takes orders again on <date>": on that day the shop may be at its limit,
  short of credit, paused or held, and the site may still be paused for its own holiday. The
  site strip and the checkout block carry the site's own dates, so a shop holiday that ends
  inside a paused site holiday never contradicts it.
- "A short while" is said only for a vendor maintenance, which really is capped at 72 hours.
  An admin hold has no end and may be a sanction, so it gets today's plain line.
- Tags use a day-and-month form ("16 October"), sentences the weekday form ("Friday 16
  October"). Both come from fixed-name formatters.

- Wording for an unknown reason falls back to the plain "not-open" line, as `readShopLive` does
  today, so an old cached client never shows an empty notice.
- The store page lists its products with no add buttons (look spec, "Closed shop").
- On a product page, `NotTakingOrders` replaces the buy block, from the live state fetch
  (Marketplace and Classic with listings on).
- A product page's JSON-LD `availability` stays stock-based. The page is cached for 5 minutes,
  and piece 3's rule never bakes a shop's closed state into shared HTML.

### Shop modes: vendor panel

On `/vendor/shops/[shopId]`, one card "Store status" sits above "Pause this shop". It uses the
panel's `ui.tsx` pieces, 44px controls, no text under 12px, and fits 360px:

- **Now:** "Open", "On holiday until <date>", "Closed for maintenance until <time>", or
  "Closed by Bala Pasa", with the admin's note.
- **Holiday:**
  - two date fields;
  - the limits shown as plain lines before saving: "Up to 30 days. Starts tomorrow at the
    earliest. 7 days between holidays. N of 60 days used this year.";
  - Save, Remove (upcoming), "I'm back" (running);
  - after saving: "Your shop is hidden from search from <start>. Website orders placed before
    then must still be handed over on time." This is Lazada's rule, so it is said.
- **Maintenance:** one switch. "Customers can still see your shop but cannot order. It reopens
  by itself at <time>." (the computed `maintenance_until`, in Nepal time). Under it, the hours left: "Up to 72 hours in any 7 days. N hours
  left." When refused, the route's sentence shows beside the switch.
- **"Pause this shop" keeps its card, with a corrected explanation:** "Pausing stops copying
  your Daraz orders and products. To take a break, use holiday mode instead."
- For the platform vendor while listings are off, the card reads: "While the website shows
  only your own shop, close the whole store instead: Admin, Settings, Store status." It has no
  controls.

Routes. All start with `requireVendor`, so a foreign shop is "not found":
- `PUT /api/vendor/shops/[shopId]/holiday` `{ start, end }`
- `DELETE /api/vendor/shops/[shopId]/holiday` (remove upcoming, or end running)
- `PUT /api/vendor/shops/[shopId]/maintenance` `{ on: boolean }`

**Which writes revalidate:**
- A vendor's maintenance switch does **not** call `revalidatePath`. Lists catch up within their
  window, as when a shop reaches its daily limit today. The order gate, the store page, the
  state route and the cart are exact. This also stops a seller from flushing the store's cache
  with a switch.
- A holiday's start and end are boundaries, and settling handles them.
- Admin writes revalidate, as every admin vendor write does today.

### Shop modes: admin

On the vendor detail shop card (`VendorDetail`):
- the current mode and the history (the last 5 holidays and the last 10 maintenances, with
  hours used in the last 7 days);
- "Close this shop", an admin hold that requires a note to the vendor;
- "Reopen" (lifts the hold);
- "End holiday" and "End maintenance".

The route is `POST /api/admin/shops/[shopId]/modes` `{ action: 'hold' | 'release' |
'end-holiday' | 'end-maintenance', note?, confirmName? }`, with `ADMIN` only.

For a platform shop:
- While listings are off, the route refuses with 409 "While seller listings are off, use
  Settings, Store status." The card shows that line with a link.
- While listings are on, `hold` needs the shop's name typed, as unlisting or limiting the house
  shop does today (`parseShopCatalogPatch`).

A house-shop holiday with listings on closes the products that have no shop too (`noShop`
follows the house state), which is what "the house shop is on holiday" means.

If listings are turned off while the house shop has a mode, the mode is ignored. The admin's
listings switch (`src/components/admin/VendorsBoard.tsx`, the "Vendor listings" switch and its
"Turn vendor listings on" dialog) says so in one line.

### The house shop and the listings switch

| | Listings off (today's live site) | Listings on |
|---|---|---|
| Site maintenance and holiday | Act on the whole store | Act on the whole store, every shop included |
| House shop holiday or maintenance | Cannot be set (refused with a pointer to site modes); cannot occur (`shopState` step 2) | Closes the house shop and products with no shop; sellers keep selling |
| Seller shop modes | Seller shops are hidden anyway | As above |

### Piece 4

This design is built first (after the look's Phase A). Piece 4 then extends it. Its tasks gain
the following, which its plan must take in when it is rebased:

- **Global Constraints:** the closed reasons list becomes `maintenance holiday limit paused
  stale busy`.
- **Task 4 (working time):**
  - The holidays list that deadlines skip becomes `VENDOR_HOLIDAYS` plus every day of the site
    holiday (whether it pauses orders or not: it is the platform's festival break).
  - The helper is `workingHolidays(getSellingTexts().holidays, maintenance)`, in
    `site-mode.ts` (piece 4 names the type `SellingTexts`).
- **Task 14 (after `saveSellingSettings` exists; Task 5 has shut the generic settings route to
  `VENDOR_*` keys):** there is one site holiday at a time, so replacing Dashain with Tihar would
  erase Dashain's days, which 60-day deadlines and the score still need. On every save of
  `MAINTENANCE_JSON`, the settings route calls `saveSellingSettings` to rewrite the **future**
  part of `VENDOR_HOLIDAYS`: it removes every day on or after today that came from the previous
  stored site holiday and is not in the new one, adds the new holiday's days, and keeps every
  past day. Test: "removing an upcoming site holiday leaves no future day in
  VENDOR_HOLIDAYS".
- **Task 16 (tick), for the score:** each run appends today's Nepal day to a
  `VENDOR_SITE_BLOCKED_DAYS` list (written by the tick only, like `VENDOR_TICK_AT`) when
  `effectiveSiteMode(settings.maintenance, now).ordersBlocked` is true. This records paused
  site holidays, closings and pauses as they actually happen.
- **Task 5 (`shopState`):** the reasons become admin-hold `maintenance`, `holiday`, vendor
  `maintenance`, `limit`, `paused`, `stale`, `busy`. Its `checkout` argument comes after this
  design's signature. Its cart sentence for `busy` sits beside the ones added here. Its
  `toCard` change (`canOrder` true for any shop in `sellingShopIds`) keeps `canOrder: false` on
  the store page for a shop whose `scope.closed` reason is `maintenance` or `holiday`, with the
  test "a selling shop on holiday has no add buttons on its store page".
- **Task 9 (deadlines):**
  - A shop holiday does **not** pause deadlines of orders already placed (Lazada's rule). Two
    rules together keep those deadlines out of the holiday: the save refusal covers orders
    that exist when the holiday is saved, and the order cutoff covers orders placed after
    that (the shop is closed with reason `holiday` from `orderCutoff(...)`).
  - The holiday route calls `holidayStartRefusal(start, latestHandOverBy)` with the shop's
    latest `handOverBy` among `NEW`, `ACCEPTED` and `PACKED` orders.
  - For a `NEW` order, `latestHandOverBy` is `acceptBy` plus the hand-over days.
  - `shopMode` receives the cutoff from `orderCutoff(holidayStart, { acceptHours,
    handoverDays }, workingHolidays(...))`. `POST /api/orders` refuses a vendor item of a shop
    past its cutoff (`SHOP_NOT_TAKING_ORDERS`). Test: "an order placed after a holiday is
    scheduled can never be due inside it".
  - For seller items, the accepted-holiday `dispatchFrom` is the first working day after
    `endsOn` (working-time helpers and `workingHolidays()`). Test: "a holiday ending on a
    Friday gives a dispatch date of Sunday".
- **Task 11 or 13 (panel):** the Store status card stays on the shop page. Its "orders to hand
  over" line reads piece 4's open orders, and it shows the order cutoff line.
- **Task 13 ("Start selling" confirmation):** "To close for a holiday or a break, pause the
  shop: ..." becomes "To close for a holiday or a break, schedule a holiday: new orders stop
  before it starts, and orders you already have must still be handed over on time."
- **Task 14 (admin):** "why a shop is closed" lists maintenance (vendor or admin) and holiday,
  with dates.
- **Task 16 (tick):** calls `settleModeBoundaries(now)`.
- **Task 27 (score):** the 60-day window is lengthened by two separate counts:
  - the shop's held holiday days inside it, at most 30. The cap and the cool-down stop this
    from shielding a score for long;
  - the days the site blocked orders (a paused site holiday, a closing or a pause), with no
    cap: the platform imposed them and a vendor cannot use them.
  The union of the two is used, so a day is never counted twice. A Dashain pause does not walk
  a shop down the tiers through a low `d`. Test: "a 30-day paused site holiday does not lower
  a Trusted shop's tier".
- **Task 30/31 (Sponsored):** the deadline job's "Hours shown" classification:
  - a shop's own `holiday` or vendor `maintenance` is the seller's own state (not refunded);
  - an admin hold is refunded through the same path as an admin takedown or suspension;
  - an hour where `effectiveSiteMode(...).ordersBlocked` is true is the platform's reason
    (refunded);
  - the booking dialog refuses days that overlap the shop's scheduled holiday, and saving a
    holiday that overlaps running or upcoming bookings lists them and offers the existing
    owner cancel-for-refund.
- **The lifecycle sentence** "A shop that closes for longer pauses itself (piece 3's pause),
  which the 'Start selling' confirmation says." becomes "A shop that goes away schedules a
  holiday, which the 'Start selling' confirmation says."

## What is proved and how

- Pure tests for every rule: time helpers, `effectiveSiteMode` (including every old-shape
  value), validation, boundaries, `shopMode`, the holiday limits, `shopState` precedence, scope
  `closedUntil`, every sentence.
- Source tests: every caller of the old `ordersBlocked` and every direct read of the two
  switches moved; the `(shop)` layout and `StorefrontFrame` use no dynamic API; POS and "add
  item" not gated; `settleModeBoundaries` called from the four routes; the vendor routes start
  with `requireVendor`; every vendor mode write carries `maintenance_by` in its `WHERE`.
- With no mode set: piece 3's storefront snapshot and the look's HTML pin compare clean.
- A production build on the local database proves catching up at a boundary: a closing
  starting two minutes ahead, a product page loaded before and after, the order gate exact at
  the second, and no `E132` ("Page changed from static to dynamic at runtime") in the server
  log after the boundary.

## Still owed

- The maintenance screen still sends the storefront inside its RSC payload. A server-side
  branch needs the path in the layout, which needs a middleware change. Left as found. The
  `StaffBypass` island relies on this: it reveals children that are already in the payload.
- `PAUSED` can be lifted by a vendor owner after an admin set it (owner question 6).

## Questions for the owner

Each has the default the plan uses, so work does not wait.

1. **Shop holiday limits** (Daraz's own figures were not found; Lazada's start rule is used):
   - start tomorrow at the earliest;
   - 1 to 30 days;
   - 7 days between holidays;
   - at most 60 holiday days a year.

   Default: as stated.
2. **A shop on holiday is closed, not hidden.** Its store page and product links still open and
   say when it is back, but it is out of search and lists, as on Daraz. Default: as stated.
3. **One site holiday at a time.** You set Tihar after Dashain ends. The alternative is a list
   of holidays for the year. Default: one.
4. **Orders placed before a shop's holiday keep their deadlines** (Lazada's rule), and a seller
   cannot start a holiday before the open orders' hand-over date. The alternative is pausing
   the deadlines, which leaves the customer waiting up to 30 days. Default: as stated.
5. **Who may set what:**
   - holiday by the shop owner only;
   - maintenance by the owner or a manager, at most 72 hours;
   - your hold cannot be lifted by the vendor.

   Default: as stated.
6. **Today a vendor owner can resume a shop you paused.** The default leaves Pause as it is and
   gives you the new hold, which they cannot lift. The alternative records who paused and stops
   the vendor resuming yours. Default: leave Pause as is.
7. **Site holiday days count as public holidays for seller deadlines** in piece 4, whether
   orders are paused or taken. Default: yes.
8. **A product page's search-engine "in stock" mark is not changed** while its shop is on
   holiday, because the page is cached. Default: as stated.
9. **A seller's maintenance switch does not refresh the store's cached lists.** They catch up
   within five minutes on the home page and up to an hour on the products list. The order gate
   and the shop's own page are exact. Default: as stated.
10. **Seller maintenance limits:** at most 72 hours in any 7 days, and not again for 24 hours
    after it runs out by itself. Default: as stated.
11. **New website orders stop before a shop's holiday** (piece 4), at the last moment an order
    could still be handed over before the holiday starts. The vendor card says so. The
    alternative is pushing those orders' deadlines past the holiday. Default: stop new orders.
12. **During a paused site holiday or a site closing, sponsored days are refunded** (the
    platform stopped the orders). The alternative is hiding sponsored cards while orders are
    blocked. Default: refund.
13. **Days the site blocked orders lengthen every seller's score window, with no cap.** A
    seller's own holiday days still count at most 30. Default: as stated.
14. **The header's shop name search still shows a shop on holiday**, with "On holiday until
    <date>", as the shops directory does. Its products leave search. The alternative removes
    the shop from name search too. Default: shown with the tag.
15. **A shop you hold shows customers the plain "Not taking orders right now"**, never "closed
    for a short while". Default: as stated.
