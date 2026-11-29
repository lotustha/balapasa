# Vendor foundation: vendors, shops, team roles, Daraz connect

Date: 2026-11-29
Status: draft, awaiting owner approval
Piece 1 of 5 in turning Bala Pasa into a multi-vendor platform.

## Where this sits

The owner runs two firms, Bala Pasa and TrendWave, each with a Daraz shop. The website
(balapasa.com.np) already mirrors the TrendWave Daraz catalog and copies both shops' Daraz
orders into the admin, read-only.

The goal of the whole programme is to let other Daraz sellers join. The pitch to them:

> Connect your Daraz shop once. Your catalog appears on our site and stays in sync by itself.
> You keep managing products in Daraz. You get a second sales channel that takes a much
> smaller cut than Daraz's 15 to 30%.

Decisions already made by the owner for the programme as a whole:

- Grow the current site into the platform. No separate new app.
- Daraz is the master copy of a vendor's catalog. Vendors do not get a product editor here.
- Vendor items sell cash on delivery only. Each vendor ships from their own warehouse with
  their own courier account and API key. The courier pays COD to the vendor directly.
- The platform's commission is taken from prepaid credit the vendor tops up.
- A cart with items from several vendors is split by seller at checkout, one parcel each.

The five pieces, in agreed order:

1. **Foundation (this document)**
2. Daraz order tools: invoice, joined AWB, batch pick list
3. Catalog mirror for any shop: price rule, stock write-back, seller pages
4. Selling: split checkout, vendor courier keys, credit and commission
5. AI features

Each later piece gets its own design. Nothing from pieces 2 to 5 is built here.

## Intent

Give the platform the concept of a vendor who owns shops, and let a vendor log in, add shops,
invite a team with per-shop roles, and connect each shop to its Daraz seller account by
authorizing on Daraz. Once connected, the shop's Daraz orders appear in the vendor's panel.

The owner's two firms become the first vendor, with two shops, so the platform's own
operations run on the same structure every other vendor will use.

## Goals

- A seller can apply, be approved by the platform admin, and reach a vendor panel.
- A vendor can add any number of shops.
- A vendor can invite team members and give each a role per shop, or one role across all
  shops.
- A shop can be connected to a Daraz seller account by pressing a button and authorizing on
  Daraz's own page. Vendors never see or paste app keys.
- A connected shop's Daraz orders are copied in on the existing 15 minute schedule and shown
  in the vendor panel, read-only.
- The platform admin can approve, reject and suspend vendors, and see each shop's connection
  and sync health.
- TrendWave and Bala Pasa keep working exactly as today, now as shops of the platform's own
  vendor.

## Non-goals

- Printing invoices, AWBs or pick lists, or changing an order's status on Daraz (piece 2).
- Products belonging to a shop, mirroring other vendors' catalogs, price rules, stock
  write-back, public seller pages (piece 3).
- Checkout changes, vendor courier keys, credit, commission (piece 4).
- Custom roles built from tick-boxes. Three fixed roles for now.
- Vendor notifications by WhatsApp or push, and any vendor mobile app work.
- Platform admins acting as a vendor ("view as"). Admins see vendors through the admin pages.

## Anti-goals

These make the work a failure even if everything else functions:

- Any way for one vendor's login to read or change another vendor's shops, orders, team or
  Daraz connection.
- Any change customers can notice on the live storefront, or any interruption to the three
  existing Daraz jobs for TrendWave and Bala Pasa.
- A second place that renews Daraz tokens. Renewing rotates the refresh token, so two
  renewers lock a shop out. The existing single-renewer rule (`DARAZ_TOKEN_RENEW=1` on the
  server only) stays.
- A vendor's Daraz tokens stored readable in the database, or ever sent to a browser.

## Constraints

- Next.js 16 App Router, React 19, Prisma 7 with the pg adapter, Tailwind v4. `AGENTS.md`
  requires reading `node_modules/next/dist/docs/` before writing Next.js code.
- Sessions are a JWT in the `auth-token` cookie (or a Bearer header for the mobile apps),
  carrying `sub`, `email`, `role`, `name`. `src/middleware.ts` gates `/admin` and
  `/api/admin` by role and cannot query the database.
- Platform roles are `CUSTOMER`, `STAFF`, `MANAGER`, `ADMIN` on `Profile.role`
  (`src/lib/admin-access.ts`). These stay as they are.
- The Daraz jobs are plain Node scripts in `scripts/daraz/`, run by cron on the VPS with raw
  `pg`. They share one app key and secret from the environment.
- Daraz answers bursts with `ApiCallLimit`; `api.mjs` already retries with backoff.
- The live site has real orders and customers. Schema changes must be additive and
  backfilled, with no window where the existing jobs or admin pages break.

### Unverified, must be checked before anything else is built

Whether Daraz lets sellers other than the owner authorize this app key. Research found an
ERP provider describing Daraz approving a third-party app within 3 to 5 working days, so a
path exists, but Daraz's own rules were not found.

The first task of the plan is to settle this: read the app's settings in the Daraz Open
Platform console, ask Daraz partner support if needed, and prove it by having a seller
account that is not TrendWave or Bala Pasa authorize the app.

If Daraz will not allow it, stop and return to the owner. The only fallback (each vendor
registering their own Daraz app and pasting keys) changes the signup design and breaks the
"never paste keys" goal, so it is the owner's decision, not the builder's.

This check needs the owner: only they have the Daraz Open Platform console login and can
arrange a third seller account. So the build is sequenced to not wait on it. Everything
except the vendor-facing "Connect Daraz" flow (data, the gate, the panel, team, admin
Vendors area, moving the two firms across, the generalized orders job) is built first and
is useful on its own. The connect flow is built once the check passes. Adding a callback
URL to the app must not disturb how the two existing shops are re-authorized today.

The authorize URL, the token-create call and the fields of its response (seller id, account
name) are also to be confirmed against Daraz's current documentation during that task. The
existing code only uses the refresh call.

## Approaches considered

How to keep vendors' data apart:

1. **One database, one gate in application code (chosen).** Every vendor-facing read or write
   goes through a single module that knows which shops the logged-in person may touch and
   with which abilities. Fits the current code, and is provable with tests of the form
   "vendor A tries to reach vendor B's data".
2. **Row rules enforced by Postgres.** A stronger guarantee, but it fights how this project
   connects to the database, and the Daraz jobs would need a bypass anyway.
3. **A database per vendor.** Strongest isolation, but the shared storefront that lists every
   vendor's products (piece 3) becomes very hard.

The owner chose the first.

## Design

### Data

New tables. Names and exact columns are the builder's to finalize; the shape is fixed.

**Vendor**: the business. Name, contact phone and email, PAN number, status
(`PENDING`, `ACTIVE`, `REJECTED`, `SUSPENDED`), a flag marking the platform's own vendor,
admin notes, timestamps for applied and approved.

**Shop**: belongs to one vendor. Name, unique slug, logo, pickup address, phone, status
(`ACTIVE`, `PAUSED`). The slug is what a public seller page will use in piece 3.

**Daraz connection**: at most one per shop. Daraz seller id and account name, access and
refresh tokens encrypted at rest, both expiry times, status (`CONNECTED`, `REAUTH_NEEDED`,
`DISCONNECTED`), the orders sync cursor, last sync time. A Daraz seller id can be connected
to only one shop at a time.

**Vendor member**: links a `Profile` to a vendor, with an owner flag. One profile can be a
member of more than one vendor.

**Shop role**: gives a member a role (`MANAGER` or `PACKER`) on one shop, or on all of the
vendor's shops, including shops added later. Owners need no rows here.

**Invite**: email, vendor, the role assignments to grant, a hashed single-use token, expiry.

Changes to existing tables:

- `marketplace_orders` gains a shop reference, backfilled from its current text label, and
  its uniqueness moves to shop reference plus external id.
- `sync_runs` gains an optional shop reference.

`Profile.role` is not touched. Being a vendor member is separate from platform staff roles,
and a vendor member is an ordinary `CUSTOMER` as far as the storefront and admin are
concerned.

### Roles and abilities

Checks are written against abilities, not role names, so custom roles can be added later
without rewriting them.

| Ability | Owner | Manager | Packer |
|---|---|---|---|
| View Daraz orders of the shop | yes | yes | yes |
| View the shop's sync log | yes | yes | no |
| Edit shop details (name, logo, pickup address) | yes | yes | no |
| Connect or disconnect Daraz | yes | no | no |
| Add, pause or remove shops | yes | no | no |
| Invite, change or remove team members | yes | no | no |
| Vendor account details | yes | no | no |

Manager and Packer abilities apply only to the shops the member has been given.

Owners (builder's call, recorded here): a vendor has at least one owner and may have more.
An owner can make another existing member an owner, and can step down if another owner
remains. Invites never grant ownership directly.

The platform vendor is the exception. Owner ability on it is not stored as membership: it is
derived from the platform `ADMIN` role at request time. A newly made admin gains it and a
demoted admin loses it at once, so nobody keeps control of the two live shops' Daraz
connections after losing admin rights. Platform `STAFF` and `MANAGER` get no vendor panel
access unless invited like anyone else.

### The gate

One module, for example `src/lib/vendor/access.ts`, is the only way vendor pages and
`/api/vendor/*` routes learn who the caller is. Given the session it returns the vendor, the
shops the caller may touch, and the abilities on each. Membership is read from the database
on every request and is not stored in the JWT, so removing a member or suspending a vendor
takes effect at once.

Vendor data queries live beside it and take that result as a required argument. A route
cannot fetch a shop, order, member or connection by id alone.

`src/middleware.ts` gains `/vendor` and `/api/vendor`: it only confirms the caller is logged
in. The real decision is the gate's, since middleware cannot reach the database.

Required tests: for every vendor route, a member of vendor A requesting vendor B's shop,
order, member, invite and connection is refused, and a Packer is refused each ability the
table denies.

### Becoming a vendor

1. A public "Sell with us" page takes business name, contact name, phone, email and PAN. If
   the person is not logged in it also creates their account. The application is only
   submitted to the admin once the email address is verified. Today's registration logs the
   person in without enforcing verification, so this check is new: an unverified applicant
   sees "confirm your email to submit your application" with a resend button.
2. This creates a `PENDING` vendor with that person as owner. The platform admin gets the
   existing admin notification.
3. Until approved, `/vendor` shows only a "waiting for approval" screen.
4. The admin approves or rejects with an optional note. The applicant is told by email.
5. An approved owner lands on an empty panel that prompts them to add their first shop.

### Team

The owner invites by email, choosing for each shop a role, or one role for all shops. The
invitee gets an email link. If they have no account, the existing set-password flow creates
one. Accepting creates the membership. The owner can change roles, remove members and cancel
pending invites. An owner cannot remove themselves, and a vendor always has one owner.

### Connecting Daraz

1. On a shop's page the owner presses "Connect Daraz".
2. They are sent to Daraz's authorization page with a signed, single-use state naming the
   shop.
3. Daraz returns them to a callback route with a code. The server checks the state, exchanges
   the code for tokens, encrypts and stores them with the seller id and account name, and
   marks the connection `CONNECTED`.
4. If that seller id is already connected to another shop, the connection is refused with a
   clear message.
5. The first orders sync for the shop goes back 30 days and sends no alerts, as it does today.

Disconnecting stops the syncs and deletes the tokens. Orders already copied stay.

Rules that keep order history with the right vendor (builder's calls, recorded here):

- A shop is never deleted once it has copied orders. "Remove" archives it: hidden from the
  panel's main list, syncs stopped, tokens deleted, history kept. A shop with no orders can
  be deleted outright.
- A shop remembers the Daraz seller id it was first connected to. Reconnecting is only
  allowed to that same seller account. A different Daraz account needs a new shop.
- If a seller account that was once connected to one shop is later connected to a different
  shop, the new shop copies only orders placed after its own connection time, with no 30 day
  look-back. The earlier shop keeps the orders it handled and gains no new ones.
- Order items become unique per shop plus Daraz item id, not by Daraz item id alone, so a
  later import can never attach to another shop's rows.

When Daraz reports the refresh token dead, the connection becomes `REAUTH_NEEDED`, the vendor
sees a banner on the shop with a "Reconnect" button, and the owner is emailed once.

Tokens are encrypted with a key held in the server environment, never in the database or the
repository.

### The Daraz jobs

`tokens.mjs` reads and writes tokens through the new connection table and keeps its rules:
renew within seven days of expiry, only where `DARAZ_TOKEN_RENEW=1`, and keep a renewed token
even if the surrounding work fails.

`orders-sync.mjs` stops iterating the fixed `SHOPS` list and iterates every shop whose
connection is `CONNECTED`, whose status is `ACTIVE` and whose vendor is `ACTIVE`. One shop
failing does not stop the others. The cursor moves from `app_settings` to the connection. A
run that is still going when the next is due must not be joined by a second one.

WhatsApp alerts for new orders keep going to the platform owner, and only for the platform
vendor's shops. Other vendors get no alerts in this piece.

The website sync, the shop mirror and the price push keep their behaviour. They only change
where they get the TrendWave and Bala Pasa tokens from. They remain features of the platform
vendor alone until piece 3.

The per-shop switches in Settings, Daraz (`ordersBalapasa`, `ordersTrendwave`) are replaced
by each shop's `PAUSED` status. The other switches stay.

In this piece `PAUSED` stops the orders copy for that shop and nothing else. Pausing
TrendWave or Bala Pasa does not touch the website sync, the shop mirror or the price push,
which keep their own switches in Settings. The shop page says so in plain words next to the
button. Piece 3 decides what pausing means once other vendors have catalogs on the site.

### Moving the two firms across

One migration, safe to run twice:

- Create the platform vendor, flagged as the platform's own and `ACTIVE`.
- Create shops with slugs `trendwave` and `balapasa`, matching the labels already used across
  the scripts and stored on existing orders.
- Move each shop's tokens and orders cursor from `app_settings` into its connection,
  encrypting on the way. The old settings rows are removed only after the jobs have run
  cleanly from the new location.
- Point existing `marketplace_orders` rows at their shop.
- Make every current platform `ADMIN` an owner-level member of the platform vendor, so the
  owner can use the vendor panel for their own shops.

The order of deployment must leave no moment where a job looks for tokens in a place they
are not.

### Vendor panel

At `/vendor`, its own layout, separate from `/admin`. It follows the visual language of the
existing admin (the project's `design-system/` folder and admin components) and works on a
phone, since packers will use it standing up.

```
/vendor
┌──────────────┬────────────────────────────────────────────┐
│ Shops        │  TrendWave        ● Daraz connected        │
│ Daraz orders │  Last sync 12 min ago                      │
│ Sync log     │  Today: 18 Daraz orders · 7 open           │
│ Team         │                                            │
│ Account      │  Bala Pasa        ▲ Reconnect Daraz        │
│              │  [ + Add shop ]                            │
└──────────────┴────────────────────────────────────────────┘
```

- **Shops**: a card per shop with connection state, last sync, today's and open order counts.
  Add shop. A shop page with details and the Daraz connection.
- **Daraz orders**: the list the admin Daraz page shows today, limited to the caller's shops,
  with shop and status filters, search, and an order detail view. Read-only.
- **Sync log**: recent order sync runs for the caller's shops.
- **Team**: members, their roles per shop, pending invites.
- **Account**: business details.

Menu entries a member has no ability for are not shown, and the routes behind them refuse
regardless.

A person who belongs to more than one vendor gets a switcher. Most will never see it.

### Platform admin

A new Vendors area under `/admin`, `ADMIN` role only:

- A list with status, shop count and a pending-applications count.
- A vendor page: application details, approve, reject, suspend, reinstate, notes, its shops
  with connection state and last sync, its team.

Suspending a vendor stops the jobs for its shops and replaces its panel with a "suspended,
contact us" screen. Nothing is deleted.

The existing admin Daraz page keeps showing the platform vendor's two shops as it does now.

## Left to the builder

- Table and column names, index choices, and how the migration is delivered. The
  `prisma/migrations` folder stops in May while the schema has moved on, so find out how
  schema changes actually reach production before choosing.
- The encryption scheme for tokens, provided the key lives only in the server environment.
- Whether the orders list and detail are shared components with the admin Daraz page or
  copies.
- How the "one run at a time" rule for the orders job is enforced.
- Pacing between shops in the orders job as the number of shops grows.
- The exact wording of emails and empty states.
- Where the old `shop` text column on `marketplace_orders` is still read (the admin Daraz
  page, its orders route, the WhatsApp bot commands, the admin menu) and whether it is
  dropped in this piece or after.
