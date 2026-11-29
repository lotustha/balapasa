# Vendor Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the platform vendors who own shops, a vendor panel with per-shop team roles, an admin Vendors area, and Daraz connect per shop, with TrendWave and Bala Pasa moved onto the same structure.

**Architecture:** New tables (vendor, shop, Daraz connection, member, shop role, invite) added beside the existing ones. All vendor-facing reads and writes pass through one access module that resolves the caller's vendor, shops and abilities from the database on every request. The Daraz jobs read tokens from the connection table and the orders job loops over every connected shop.

**Tech Stack:** Next.js 16.2 App Router, React 19, Prisma 7 (`@prisma/adapter-pg`), Tailwind v4, `jose` JWT sessions, Node 25 (`node --test`, runs `.ts` and `.mjs` test files directly), raw `pg` in `scripts/daraz/`, Resend email via `src/lib/email.ts`.

**Spec:** `docs/superpowers/specs/2026-11-29-vendor-foundation-design.md`. Read it before any task.

## Global Constraints

- Read `node_modules/next/dist/docs/` for any Next.js API before using it (`AGENTS.md`). `params` and `searchParams` are Promises.
- Work on branch `vendor-foundation`, never on `master`. Do not deploy and do not touch the production database; deployment is the owner's step (Task 14).
- Schema changes are additive only. No column or table that exists today is dropped or renamed in this plan. `marketplace_orders.shop` (text) stays and keeps being written.
- Schema reaches a database with `npx prisma db push` (no migration files have been written since May; `prisma/migrations` is stale). Do not add migration files.
- `Profile.role` and the platform roles `CUSTOMER`, `STAFF`, `MANAGER`, `ADMIN` are not changed.
- Vendor membership is never put in the JWT. It is read from the database per request.
- Daraz tokens are stored only encrypted (AES-256-GCM, key from env `DARAZ_TOKEN_KEY`, 32 bytes, base64) and are never returned by any API route.
- Only a process with `DARAZ_TOKEN_RENEW=1` renews tokens. No new renewer.
- Shop slugs `trendwave` and `balapasa` are fixed for the platform vendor's shops.
- Statuses, exact strings: vendor `PENDING | ACTIVE | REJECTED | SUSPENDED`; shop `ACTIVE | PAUSED | ARCHIVED`; connection `CONNECTED | REAUTH_NEEDED | DISCONNECTED`; shop role `MANAGER | PACKER`.
- Tested logic lives in files with relative imports only and no Prisma import, so `node --test` can load them. Database access is passed in or lives in a thin wrapper.
- Every UI task loads the `ecommerce:ui-ux-pro-max` and `frontend-design:frontend-design` skills first, reuses the admin's existing components and theme tokens (`src/components/admin/`, `globals.css`, `design-system/`), shows real data only, and must work at 360px width.
- Commit after each task with a message in the repo's style ("Vendors: ..."), ending with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## Review Focus

1. An owner demotes or removes themselves while they are the only owner: refused with "A vendor needs at least one owner". (Task 8)
2. An invite link opened by a logged-in account whose email is not the invited email: refused, membership not created. (Task 8)
3. A Daraz callback with a replayed, expired or tampered state, or a state for a shop the caller may not connect: refused, no tokens stored. (Task 13)
4. A vendor suspended, or a member removed, while their session is still valid: the very next request is refused; the orders job skips that vendor's shops on its next run. (Tasks 3, 5)
5. `DARAZ_TOKEN_KEY` missing or wrong: the affected shop's sync fails with a clear message, other shops still sync, and no stored token is overwritten or cleared. (Tasks 2, 5)

## File structure

```
prisma/schema.prisma                         modify: new models, three additive changes
scripts/daraz/secretbox.mjs                  create: encrypt/decrypt token JSON
scripts/daraz/connections.mjs                create: read/write daraz_connections with pg
scripts/daraz/tokens.mjs                     modify: tokens come from connections, legacy fallback
scripts/daraz/orders-sync.mjs                modify: loop over connected shops
scripts/daraz/orders-lib.mjs                 modify: drop fixed SHOPS list
scripts/daraz/runs.mjs                       modify: optional shopId
scripts/daraz/oauth.mjs                      create: authorize URL, code exchange (Task 13)
scripts/vendor/migrate-platform.mjs          create: move the two firms across, idempotent
scripts/vendor/isolation-check.mjs           create: cross-vendor checks against a dev server
src/lib/vendor/abilities.ts                  create: abilities per role (pure)
src/lib/vendor/access.ts                     create: resolveAccess (pure)
src/lib/vendor/context.ts                    create: getVendorAccess / requireVendor (DB)
src/lib/vendor/queries.ts                    create: every vendor data read/write, access first
src/lib/vendor/slug.ts                       create: shop slug rules (pure)
src/lib/vendor/team-rules.ts                 create: owner and invite rules (pure)
src/lib/vendor/state.ts                      create: signed OAuth state (Task 13)
src/lib/admin-access.ts, src/middleware.ts   modify: vendors area, /vendor gate
src/app/(shop)/sell/                         create: application page
src/app/(shop)/invite/[token]/               create: accept invite page
src/app/(vendor)/vendor/...                  create: panel layout and pages
src/app/api/vendor/...                       create: panel API
src/app/api/daraz/connect, callback          create (Task 13)
src/app/(admin)/admin/vendors/...            create: admin Vendors area
src/app/api/admin/vendors/...                create
src/components/vendor/...                    create: panel components
src/lib/emails/templates/                    add: vendor-decision, vendor-invite, daraz-reauth
```

---

## Phase A: everything that does not need outside sellers to authorize

### Task 1: Schema

**Files:** Modify `prisma/schema.prisma`.

**Produces** (Prisma model → table, fields with their column maps in snake_case like the rest of the file):

- `Vendor` → `vendors`: `id` cuid, `name`, `contactName`, `phone`, `email`, `pan`, `status VendorStatus @default(PENDING)`, `isPlatform Boolean @default(false)`, `notes String? @db.Text`, `decisionNote String? @db.Text`, `submittedAt DateTime?` (set when the applicant's email is verified), `approvedAt DateTime?`, `createdAt`, `updatedAt`.
- `Shop` → `shops`: `id`, `vendorId`, `name`, `slug @unique`, `logo String?`, `pickupAddress String? @db.Text`, `phone String?`, `status ShopStatus @default(ACTIVE)`, `createdAt`, `updatedAt`. Index on `vendorId`.
- `DarazConnection` → `daraz_connections`: `id`, `shopId @unique`, `sellerId String?` (set at first connect, never changed after), `accountName String @default("")`, `tokensEnc String? @db.Text`, `expiresAt DateTime?`, `refreshExpiresAt DateTime?`, `status DarazConnectionStatus @default(DISCONNECTED)`, `ordersCursor DateTime?`, `ordersFrom DateTime?` (orders placed before this are not copied), `lastSyncAt DateTime?`, `reauthEmailedAt DateTime?`, `connectedAt DateTime?`, `updatedAt`. Index on `sellerId`.
- `VendorMember` → `vendor_members`: `id`, `vendorId`, `profileId`, `isOwner Boolean @default(false)`, `createdAt`. `@@unique([vendorId, profileId])`.
- `ShopRole` → `shop_roles`: `id`, `memberId`, `shopId String?` (null means every shop of the vendor, including future ones), `role ShopRoleName`. Index on `memberId`. Cascade delete with member and with shop.
- `VendorInvite` → `vendor_invites`: `id`, `vendorId`, `email`, `grants Json` (array of `{ shopId: string | null, role: 'MANAGER' | 'PACKER' }`), `tokenHash @unique`, `expiresAt`, `acceptedAt DateTime?`, `invitedBy` (profile id), `createdAt`.
- Enums `VendorStatus`, `ShopStatus`, `DarazConnectionStatus`, `ShopRoleName` with the strings in Global Constraints.
- `MarketplaceOrder`: add `shopId String? @map("shop_id")` with relation to `Shop`, `@@unique([shopId, externalId])`, `@@index([shopId, status])`. Keep `shop` and its existing unique.
- `MarketplaceOrderItem`: remove `@unique` from `externalItemId`, add `@@unique([orderId, externalItemId])`.
- `SyncRun`: add `shopId String? @map("shop_id")`, `@@index([shopId, startedAt])`.

- [ ] **Step 1:** Create branch `vendor-foundation`. Edit the schema as above.
- [ ] **Step 2:** Run `npx prisma validate` and `npx prisma generate`. Expected: both succeed.
- [ ] **Step 3:** Run `npx prisma db push` against the local dev database only (check `DATABASE_URL` in `.env.local` is not production first; if it is, stop and report). Expected: applied with no data-loss prompt other than the item uniqueness change.
- [ ] **Step 4:** Run `npx tsc --noEmit`. Expected: no new errors.
- [ ] **Step 5:** Commit.

### Task 2: Token encryption and the connection store

**Files:** Create `scripts/daraz/secretbox.mjs`, `scripts/daraz/secretbox.test.mjs`, `scripts/daraz/connections.mjs`, `scripts/daraz/connections.test.mjs`.

**Produces:**
- `seal(plainText: string, keyB64 = process.env.DARAZ_TOKEN_KEY): string` returns `v1.<iv b64>.<tag b64>.<cipher b64>`; `open(sealed: string, keyB64?): string`. Both throw `Error('DARAZ_TOKEN_KEY is missing or not 32 bytes')` for a bad key; `open` throws `Error('Daraz tokens could not be decrypted')` on a wrong key or altered text.
- `loadConnection(db, { shopId?, slug? }): Promise<{ id, shopId, slug, sellerId, status, tokens | null, ordersCursor, ordersFrom } | null>` where `tokens` is `{ accessToken, refreshToken, expiresAt, refreshExpiresAt }` (ms numbers, same record `tokens.mjs` uses).
- `saveTokens(db, shopId, tokens): Promise<void>` (encrypts, sets `expires_at`, `refresh_expires_at`, status `CONNECTED`).
- `markReauthNeeded(db, shopId): Promise<void>`; `saveOrdersCursor(db, shopId, date): Promise<void>` (also sets `last_sync_at`).
- `listSyncableShops(db): Promise<{ shopId, slug, name, isPlatform }[]>`: connection `CONNECTED`, shop `ACTIVE`, vendor `ACTIVE`, ordered by slug.
- Pure helper `syncable(row: { connectionStatus, shopStatus, vendorStatus }): boolean` used by the SQL's test.

- [ ] **Step 1: Failing tests.** `secretbox.test.mjs`: round trip returns the input; two seals of the same text differ; `open` with another key throws `/could not be decrypted/`; a key of 16 bytes throws `/32 bytes/`; changing one character of the sealed text throws. `connections.test.mjs`: `syncable` is true only for `CONNECTED`/`ACTIVE`/`ACTIVE`, false for each of `REAUTH_NEEDED`, `PAUSED`, `ARCHIVED`, `SUSPENDED`, `PENDING`.
- [ ] **Step 2:** Run `node --test scripts/daraz/secretbox.test.mjs scripts/daraz/connections.test.mjs`. Expected: FAIL, modules missing.
- [ ] **Step 3:** Implement with `node:crypto` `aes-256-gcm`, 12 byte random IV.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit.

### Task 3: Abilities and access resolution

**Files:** Create `src/lib/vendor/abilities.ts`, `src/lib/vendor/access.ts`, `src/lib/vendor/access.test.ts`.

**Produces:**
```ts
// abilities.ts
export type Ability = 'orders.view' | 'synclog.view' | 'shop.edit' | 'daraz.connect' | 'shops.manage' | 'team.manage' | 'account.manage'
export type ShopRoleName = 'MANAGER' | 'PACKER'
export function abilitiesFor(role: 'OWNER' | ShopRoleName): ReadonlySet<Ability>
// MANAGER: orders.view, synclog.view, shop.edit. PACKER: orders.view. OWNER: all seven.
export const VENDOR_WIDE: ReadonlySet<Ability> // shops.manage, team.manage, account.manage: owner only, no shop needed

// access.ts
export interface MembershipInput { vendorId: string; isOwner: boolean; shopRoles: { shopId: string | null; role: ShopRoleName }[] }
export interface VendorInput { id: string; name: string; status: 'PENDING' | 'ACTIVE' | 'REJECTED' | 'SUSPENDED'; isPlatform: boolean; shops: { id: string; status: 'ACTIVE' | 'PAUSED' | 'ARCHIVED' }[] }
export interface VendorAccess {
  profileId: string; vendorId: string; vendorName: string; vendorStatus: VendorInput['status']
  isOwner: boolean; isPlatform: boolean
  shopIds: string[]                       // every non-archived shop the caller has any ability on
  otherVendors: { id: string; name: string }[]
  can(ability: Ability, shopId?: string): boolean
  shopsWith(ability: Ability): string[]
}
export function resolveAccess(input: {
  profileId: string; platformRole: string
  memberships: MembershipInput[]; vendors: VendorInput[]   // vendors the caller could belong to, incl. the platform vendor
  wantedVendorId?: string | null
}): VendorAccess | null
```
Rules: platform role `ADMIN` is an owner of the vendor with `isPlatform`, with no membership row needed. `can()` is false for every ability unless `vendorStatus === 'ACTIVE'`. A shop-scoped ability with no `shopId` is true if it holds on at least one shop. Archived shops are never in `shopIds`. `wantedVendorId` the caller does not belong to is ignored. With no wanted id, the first vendor by name is chosen.

- [ ] **Step 1: Failing tests** in `access.test.ts` (node:test), each one assertion group:
  - owner of A: `can('team.manage')` true, `can('orders.view', shopOfA)` true, `can('orders.view', shopOfB)` false, `shopIds` has only A's shops.
  - packer on shop 1 of A: `can('orders.view', shop1)` true; `can('orders.view', shop2)` false; `can('synclog.view', shop1)` false; `can('daraz.connect', shop1)` false; `can('team.manage')` false.
  - manager with `shopId: null`: holds `shop.edit` on a shop added to the vendor input afterwards.
  - same person manager of shop 1 and packer of shop 2: `shopsWith('shop.edit')` is `[shop1]`, `shopsWith('orders.view')` is both.
  - platform role `ADMIN`, no memberships: owner of the platform vendor. Platform role `MANAGER`, no memberships: `null`.
  - vendor `SUSPENDED` or `PENDING`: access is returned with that status and every `can()` is false.
  - `wantedVendorId` of a vendor the caller is not in: resolves to their own vendor.
  - no membership anywhere and not admin: `null`.
- [ ] **Step 2:** Run `node --test src/lib/vendor/access.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement both files. No imports other than `./abilities`.
- [ ] **Step 4:** Run the test. Expected: PASS.
- [ ] **Step 5:** Commit.

### Task 4: Request context, middleware, and the query module

**Files:** Create `src/lib/vendor/context.ts`, `src/lib/vendor/queries.ts`. Modify `src/middleware.ts`, `src/lib/admin-access.ts`.

**Consumes:** `resolveAccess`, `VendorAccess`, `Ability` (Task 3); `getCurrentUser` from `src/lib/auth.ts`.

**Produces:**
```ts
// context.ts
export const VENDOR_COOKIE = 'vendor-id'
export async function getVendorAccess(): Promise<VendorAccess | null>   // session + DB, reads VENDOR_COOKIE
export async function requireVendor(ability?: Ability, shopId?: string):
  Promise<{ access: VendorAccess } | { error: Response }>
// 401 not logged in; 403 { error: 'No vendor access' }; 403 { error: 'Vendor is not active', status } ; 403 { error: 'Forbidden' }

// queries.ts: every export takes `access: VendorAccess` first and returns null / [] when not allowed.
listShops(access)                       // shops in access.shopIds with connection status, lastSyncAt, order counts (today, open)
getShop(access, shopId)
createShop(access, { name, phone?, pickupAddress?, logo? })     // shops.manage
updateShop(access, shopId, patch)       // shop.edit
setShopStatus(access, shopId, 'ACTIVE' | 'PAUSED')              // shops.manage
removeShop(access, shopId)              // shops.manage: ARCHIVED if it has orders, deleted if none
listOrders(access, { shopId?, state?: 'open' | 'closed', q?, page? })   // orders.view; same filters and page size (25) as api/admin/daraz/orders
getOrder(access, orderId)
listRuns(access, { shopId? })           // synclog.view, last 40
```
`middleware.ts`: add `/vendor/:path*` and `/api/vendor/:path*` to the matcher. For those paths only require a valid session (401 JSON for API, redirect to `/login?redirect=` for pages). `admin-access.ts`: add `'vendors'` to `ADMIN_PAGES` and `ADMIN_API`.

- [ ] **Step 1:** Implement `context.ts`. It loads the caller's memberships, their vendors with shops, and the platform vendor when the session role is `ADMIN`, then calls `resolveAccess`.
- [ ] **Step 2:** Implement `queries.ts`. Every query's `where` is built from `access.vendorId` and `access.shopsWith(...)`; no query accepts an id without also filtering by those.
- [ ] **Step 3:** Update the middleware and `admin-access.ts`. Add to `src/lib/admin-access` nothing else.
- [ ] **Step 4:** Run `npx tsc --noEmit` and `npm run lint`. Expected: clean.
- [ ] **Step 5:** Commit.

### Task 5: Daraz jobs read from connections

**Files:** Modify `scripts/daraz/tokens.mjs`, `tokens.test.mjs`, `orders-sync.mjs`, `orders-lib.mjs`, `orders-lib.test.mjs`, `runs.mjs`.

**Consumes:** Task 2 exports.

**Produces:**
- `getAccessToken(db, shop = 'trendwave', now)` keeps its signature; `shop` is a shop slug. Order of lookup: connection row with tokens; else the legacy `app_settings` key `daraz.tokens.<slug>`; else env (as today). A renewed token is saved to wherever it was read from. Outcome `reauthorize` calls `markReauthNeeded` when the token came from a connection, then throws as today.
- `getAccessTokenForShop(db, shopId, now)`: same, by shop id, connection only.
- `orders-lib.mjs`: remove `SHOPS`; `mapOrder(o, shop)` unchanged; add `afterFloor(orders, ordersFrom: Date | null)` dropping orders placed before the floor.
- `recordRun(db, { job, status, changes, summary, startedAt, shopId })`: `shopId` optional.
- `orders-sync.mjs`: iterates `listSyncableShops(db)`. Per shop: cursor from the connection (first run: `DAYS` back, or `ordersFrom` if later, no alerts), writes `shop_id` and `shop` (slug) on each order, upserts items on `(order_id, external_item_id)`, saves the cursor on the connection, records one `sync_runs` row per shop that changed with its `shopId`. WhatsApp alerts only when `isPlatform`. A shop that throws is reported and the loop continues. Before starting, take `pg_try_advisory_lock(hashtext('daraz-orders-sync'))`; if not obtained, log "another run is in progress" and exit 0.
- Legacy fallback for the two platform slugs: if a platform shop has no row yet (before Task 6 has run in an environment), the job still syncs `balapasa` and `trendwave` from legacy tokens and the `app_settings` cursor, honouring `ordersBalapasa` / `ordersTrendwave`.

- [ ] **Step 1: Failing tests.** `tokens.test.mjs`: existing tests keep passing; add `pickSource` tests for a new pure `pickSource({ connection, legacyRow, env })` returning `'connection' | 'legacy' | 'env' | null` in that priority. `orders-lib.test.mjs`: `afterFloor` keeps an order placed at the floor, drops one a second earlier, returns all when floor is null.
- [ ] **Step 2:** Run `node --test scripts/daraz/`. Expected: new tests FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `node --test scripts/daraz/`. Expected: all PASS.
- [ ] **Step 5:** Run `node scripts/daraz/orders-sync.mjs --dry-run` against the dev database. Expected: one line per shop, exit 0, nothing written.
- [ ] **Step 6:** Review Focus 5: with `DARAZ_TOKEN_KEY` unset and one connection row holding sealed tokens, a dry run reports that shop as `FAILED DARAZ_TOKEN_KEY is missing or not 32 bytes`, other shops proceed, and the row's `tokens_enc` is unchanged. Add this as a test of the per-shop error path in `orders-lib.test.mjs` if it can be expressed purely; otherwise record the manual check in the commit message.
- [ ] **Step 7:** Commit.

### Task 6: Move the two firms across

**Files:** Create `scripts/vendor/migrate-platform.mjs`, `scripts/vendor/migrate-platform.test.mjs`.

**Produces:** `node scripts/vendor/migrate-platform.mjs [--dry-run]`, safe to run any number of times:
1. Vendor named from site settings' store name (fallback `Bala Pasa`), `is_platform = true`, status `ACTIVE`, if no platform vendor exists.
2. Shops `trendwave` (name `TrendWave`) and `balapasa` (name `Bala Pasa`) under it if missing.
3. For each: if `app_settings` has `daraz.tokens.<slug>` (or env tokens) and the connection has none, seal and save them, status `CONNECTED`, `connected_at = now()`. Copy `daraz.orders.cursor.<slug>` into `orders_cursor`. Try `/seller/get` to fill `seller_id` and `account_name`; a failure is logged and leaves them empty.
4. `UPDATE marketplace_orders SET shop_id = <shop id> WHERE shop = <slug> AND shop_id IS NULL`.
5. A shop whose `ordersBalapasa` / `ordersTrendwave` control is off becomes `PAUSED`.
6. Create the partial unique index `daraz_connections_live_seller` on `daraz_connections (seller_id) WHERE status <> 'DISCONNECTED' AND seller_id IS NOT NULL` if missing.
7. Prints what it did. Legacy `app_settings` rows are left in place; `--drop-legacy` deletes `daraz.tokens.*` and `daraz.orders.cursor.*` and refuses unless both connections are `CONNECTED` with a `last_sync_at` after their `connected_at`.

No platform admins are written as members: admin ownership is derived (Task 3).

- [ ] **Step 1: Failing test** for the pure planner `planMigration(state): Action[]` where `state` describes what exists; assert: empty state yields create vendor, two shops, two connections, backfill; a fully migrated state yields `[]`; `dropLegacyAllowed(state)` false when either `lastSyncAt` is null.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement planner and script.
- [ ] **Step 4:** Run the test (PASS), then the script twice on the dev database. Expected: second run prints "nothing to do".
- [ ] **Step 5:** Run `node scripts/daraz/orders-sync.mjs --dry-run`. Expected: both shops read from their connections.
- [ ] **Step 6:** Commit.

### Task 7: Existing admin Daraz surfaces follow shops

**Files:** Modify `src/app/api/admin/daraz/orders/route.ts`, `src/app/api/admin/daraz/route.ts`, `src/app/(admin)/admin/daraz/page.tsx`, `src/lib/bot-commands.ts` (around line 179), `src/app/(admin)/admin/settings/page.tsx` (lines near 1856), `scripts/daraz/controls.mjs`.

**Produces:** The admin Daraz page and WhatsApp bot show the platform vendor's non-paused shops, taking labels from `shops.name`, not from fixed lists. The two per-shop switches leave Settings; their place says "Pause a shop's Daraz orders from Vendors → shop". `ordersBalapasa` / `ordersTrendwave` stay in `CONTROL_DEFAULTS` (read only by Task 5's legacy fallback).

- [ ] **Step 1:** Change the queries to filter by the platform vendor's shop ids and return `{ slug, name }` pairs.
- [ ] **Step 2:** Run `node --test scripts/daraz/controls.test.mjs`, `npx tsc --noEmit`, `npm run lint`. Expected: clean.
- [ ] **Step 3:** Start `npm run dev`, open `/admin/daraz` as an admin. Expected: same orders and counts as before the change.
- [ ] **Step 4:** Commit.

### Task 8: Applications, shops and team API

**Files:** Create `src/lib/vendor/slug.ts`, `slug.test.ts`, `team-rules.ts`, `team-rules.test.ts`, `src/lib/vendor/team.ts`, `src/lib/vendor/apply.ts`, and routes under `src/app/api/vendor/`: `apply/route.ts`, `me/route.ts`, `switch/route.ts`, `shops/route.ts`, `shops/[shopId]/route.ts`, `orders/route.ts`, `orders/[orderId]/route.ts`, `sync-log/route.ts`, `team/route.ts`, `team/invites/route.ts`, `team/invites/[inviteId]/route.ts`, `team/members/[memberId]/route.ts`, `invites/accept/route.ts`, `account/route.ts`. Add email templates `vendor-decision`, `vendor-invite` following `src/lib/emails/registry.ts`. Modify `src/app/api/auth/verify-email` handler to call `markSubmittedIfVerified`.

**Consumes:** `requireVendor`, queries (Task 4).

**Produces:**
```ts
// slug.ts
export const RESERVED_SLUGS: ReadonlySet<string>   // admin, vendor, api, sell, shop, shops, cart, checkout, login, register, account, products, invite, trendwave, balapasa
export function shopSlug(name: string, taken: (slug: string) => boolean): string   // lower-case, a-z0-9 and hyphens, 3 to 40 chars, suffix -2, -3 on collision or reserved
// team-rules.ts
export function canChangeOwner(members: { id: string; isOwner: boolean }[], targetId: string, makeOwner: boolean): { ok: true } | { ok: false; error: string }
export function canRemoveMember(members, targetId): { ok: true } | { ok: false; error: string }
export function validGrants(grants: unknown, vendorShopIds: string[]): { shopId: string | null; role: 'MANAGER' | 'PACKER' }[] | null
export function inviteMatches(invite: { email: string; expiresAt: Date; acceptedAt: Date | null }, sessionEmail: string, now: Date): { ok: true } | { ok: false; error: string }
```
Route behaviour:
- `POST /api/vendor/apply` (logged in; the page registers first if needed): body `{ name, contactName, phone, email, pan }`, all required. Creates a `PENDING` vendor and an owner membership. One open application per profile. `submittedAt` is set now if the profile's `emailVerifiedAt` is set, else left null and a verification email is sent. `markSubmittedIfVerified(profileId)` sets it when the email is later verified and notifies admins with the existing admin notification helper.
- `GET /api/vendor/me`: `{ vendor: { id, name, status, isPlatform, submitted: boolean }, isOwner, abilities per shop, shops, otherVendors }`. Works for `PENDING`, `REJECTED`, `SUSPENDED` so the panel can show the right screen.
- `POST /api/vendor/switch`: sets `VENDOR_COOKIE` if the caller belongs to that vendor.
- Team: `GET /team` (members with roles per shop, pending invites); `POST /team/invites` `{ email, grants }` creates an invite valid 7 days and emails `<store url>/invite/<token>` (store only the SHA-256 of the token); `DELETE /team/invites/[inviteId]`; `PATCH /team/members/[memberId]` `{ grants?, isOwner? }`; `DELETE /team/members/[memberId]`. All need `team.manage`.
- `POST /api/vendor/invites/accept` `{ token }`: logged in, `inviteMatches` must pass, creates the membership and its shop roles in one transaction, marks the invite accepted.
- Error strings, exact: `A vendor needs at least one owner`; `This invite was sent to a different email address`; `This invite has expired`; `This invite has already been used`.

- [ ] **Step 1: Failing tests.** `slug.test.ts`: `"Ram's Gadgets!"` → `rams-gadgets`; taken once → `rams-gadgets-2`; `"Admin"` → `admin-2`; `"ab"` → padded to a valid slug of at least 3 chars; a 60 character name is cut to 40. `team-rules.test.ts`: removing or demoting the only owner fails with the exact owner string (Review Focus 1); demoting one of two owners passes; `validGrants` rejects a shop id from another vendor, an unknown role, and an empty array, and accepts `shopId: null`; `inviteMatches` fails with the exact strings for a different email (case-insensitive match passes), an expired invite, a used invite (Review Focus 2).
- [ ] **Step 2:** Run `node --test src/lib/vendor/`. Expected: FAIL.
- [ ] **Step 3:** Implement the pure files, then the thin DB wrappers and routes. Every route starts with `requireVendor(...)` except `apply`, `me`, `switch` and `invites/accept`, which use `getCurrentUser()`.
- [ ] **Step 4:** Run the tests (PASS), `npx tsc --noEmit`, `npm run lint`.
- [ ] **Step 5:** Commit.

### Task 9: Admin Vendors API and pages

**Files:** Create `src/app/api/admin/vendors/route.ts`, `src/app/api/admin/vendors/[id]/route.ts`, `src/app/(admin)/admin/vendors/page.tsx`, `src/app/(admin)/admin/vendors/[id]/page.tsx`, `src/components/admin/VendorsBoard.tsx`, `src/lib/vendor/admin-rules.ts`, `admin-rules.test.ts`. Modify `src/components/admin/admin-nav-items.ts`.

**Produces:**
- `nextStatus(current: VendorStatus, action: 'approve' | 'reject' | 'suspend' | 'reinstate'): VendorStatus | null`. Allowed: `PENDING`→approve→`ACTIVE`, `PENDING`→reject→`REJECTED`, `ACTIVE`→suspend→`SUSPENDED`, `SUSPENDED`→reinstate→`ACTIVE`, `REJECTED`→approve→`ACTIVE`. Everything else null. The platform vendor can never be rejected or suspended.
- `GET /api/admin/vendors?status=`: list with shop count, plus `pendingCount` (only vendors with `submittedAt` set count as pending for review).
- `GET /api/admin/vendors/[id]`: application details, shops with connection status and last sync, team, notes. Never includes tokens.
- `PATCH /api/admin/vendors/[id]` `{ action, note? }` or `{ notes }` or `{ shopId, shopStatus: 'ACTIVE' | 'PAUSED' }`. Approve and reject email the applicant with the `vendor-decision` template.
- Nav item "Vendors" (admin only) with the pending count as a badge.

- [ ] **Step 1: Failing test** for `nextStatus`: each allowed move, each disallowed move returns null, platform vendor suspend returns null.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement rules and routes (`requireRole('ADMIN')`).
- [ ] **Step 4:** Load the two UI skills, then build the list and detail pages in the admin's existing look.
- [ ] **Step 5:** Tests PASS, `npx tsc --noEmit`, `npm run lint`. In the browser: a pending application can be approved and its status changes.
- [ ] **Step 6:** Commit.

### Task 10: Vendor panel shell, Shops and Account

**Files:** Create `src/app/(vendor)/layout.tsx`, `src/app/(vendor)/vendor/page.tsx`, `vendor/shops/[shopId]/page.tsx`, `vendor/account/page.tsx`, `src/components/vendor/VendorNav.tsx`, `VendorMobileNav.tsx`, `ShopCard.tsx`, `ShopForm.tsx`, `VendorStateScreen.tsx`, `VendorSwitcher.tsx`.

**Consumes:** `GET /api/vendor/me`, shops and account routes (Task 8).

**Produces:** The panel layout. Menu: Shops, Daraz orders, Sync log, Team, Account; an item is shown only if the caller has an ability behind it (`orders.view`, `synclog.view`, `team.manage`, `account.manage`). `VendorStateScreen` replaces the whole panel for: no email verification yet ("Confirm your email to submit your application", resend button), `PENDING` ("We are reviewing your application"), `REJECTED` (shows the decision note), `SUSPENDED` ("Your vendor account is suspended. Contact us."). Shops page: a card per shop (name, connection state, last sync, today's and open Daraz order counts), "Add shop", empty state prompting the first shop. Shop page: details form, pause button with the sentence "Pausing stops copying this shop's Daraz orders. It does not change your products.", remove button, and a Daraz section showing the connection state (the Connect button itself arrives in Task 13; until then it reads "Daraz connection is coming soon" for non-platform vendors).

- [ ] **Step 1:** Load the two UI skills. Read `src/app/(admin)/layout.tsx`, `AdminNav.tsx`, `AdminMobileNav.tsx` and reuse their structure and tokens.
- [ ] **Step 2:** Build the layout, state screens and pages.
- [ ] **Step 3:** `npx tsc --noEmit`, `npm run lint`.
- [ ] **Step 4:** In the browser as an admin: `/vendor` shows TrendWave and Bala Pasa with real counts. At 360px wide nothing scrolls sideways.
- [ ] **Step 5:** Commit.

### Task 11: Daraz orders, Sync log, Team, Sell and Invite pages

**Files:** Create `src/app/(vendor)/vendor/orders/page.tsx`, `vendor/sync-log/page.tsx`, `vendor/team/page.tsx`, `src/components/vendor/OrdersTable.tsx`, `OrderDetail.tsx`, `TeamBoard.tsx`, `InviteDialog.tsx`, `src/app/(shop)/sell/page.tsx`, `src/components/vendor/ApplyForm.tsx`, `src/app/(shop)/invite/[token]/page.tsx`.

**Produces:** Orders: shop filter, open/closed filter, search, 25 per page, a detail view with customer, address, items and tracking codes, read-only. Extract the order row and detail from `src/app/(admin)/admin/daraz/page.tsx` into shared components only if that leaves the admin page's behaviour identical; otherwise copy. Sync log: recent runs for permitted shops. Team: members with a role per shop or "All shops", pending invites, invite dialog, role changes, remove, make owner. `/sell`: what the platform offers in three short lines taken from the spec's pitch, then the application form; a visitor who is not logged in registers in the same form. `/invite/[token]`: shows the vendor name and roles offered, asks the visitor to log in or set a password, then accepts.

- [ ] **Step 1:** Load the two UI skills.
- [ ] **Step 2:** Build the pages.
- [ ] **Step 3:** `npx tsc --noEmit`, `npm run lint`.
- [ ] **Step 4:** In the browser: apply as a new seller, approve as admin, add a shop, invite a second account as Packer on that shop, accept, and confirm the Packer sees Daraz orders only and no Team, Sync log or Account menu.
- [ ] **Step 5:** Commit.

### Task 12: Cross-vendor isolation check

**Files:** Create `scripts/vendor/isolation-check.mjs`.

**Produces:** `node scripts/vendor/isolation-check.mjs --base http://localhost:3000`. Refuses to run unless `DATABASE_URL` host is `localhost` or `127.0.0.1`. Seeds vendor A (owner, one packer on shop A1, shops A1 and A2) and vendor B (owner, shop B1, one order, one invite, one member), mints session tokens with the app's `JWT_SECRET`, and asserts over HTTP:
- A's owner gets 403 or 404 for every `/api/vendor/...` route addressed at B's shop id, order id, member id and invite id, for each method the route supports, and B's rows are unchanged afterwards.
- A's packer is refused: `PATCH /shops/A1`, `GET /sync-log`, `GET /team`, `POST /team/invites`, `POST /shops`, `GET /account`, and `GET /orders?shopId=A2` returns no A2 orders.
- A logged-in customer with no membership gets 403 from every `/api/vendor` route except `apply`, `me`, `switch`, `invites/accept`.
- After A is set `SUSPENDED` directly in the database, A's owner's next `GET /api/vendor/shops` is 403 with the same token (Review Focus 4). After the packer's membership is deleted, the packer's next request is 403.
- No response body anywhere contains the strings `tokensEnc`, `tokens_enc`, `accessToken` or `refreshToken`.
Removes its seed rows at the end. Exit code 1 on any failed assertion, printing each.

- [ ] **Step 1:** Write the script.
- [ ] **Step 2:** Run it against `npm run dev`. Expected: every assertion passes. Fix any route that fails, never the assertion.
- [ ] **Step 3:** Commit.

---

## Gate: Daraz third-party authorization (owner)

Phase A is complete and shippable without this. Phase B must not start until the owner confirms all three:

- [ ] The app in the Daraz Open Platform console may be authorized by sellers other than its owner (or Daraz has approved it for that).
- [ ] The callback URL `https://balapasa.com.np/api/daraz/callback` is registered on the app, without removing whatever is registered today.
- [ ] A seller account that is neither TrendWave nor Bala Pasa is available to test with.

Also confirm against Daraz's current documentation, and write the findings at the top of Task 13 before coding: the authorize URL and its parameters, the path and parameters of the token-create call, and which response fields carry the seller id and account name.

If Daraz refuses third-party authorization, stop and return to the owner. Do not build a paste-your-own-keys flow.

## Phase B

### Task 13: Connect, disconnect and re-authorize

**Files:** Create `scripts/daraz/oauth.mjs`, `oauth.test.mjs`, `src/lib/vendor/state.ts`, `state.test.ts`, `src/lib/vendor/connect-rules.ts`, `connect-rules.test.ts`, `src/app/api/daraz/connect/route.ts`, `src/app/api/daraz/callback/route.ts`, `src/app/api/vendor/shops/[shopId]/daraz/route.ts`, `src/components/vendor/DarazConnection.tsx`, email template `daraz-reauth`. Modify `scripts/daraz/tokens.mjs` (send the re-authorize email once), `vendor/shops/[shopId]/page.tsx`.

**Produces:**
```ts
// oauth.mjs
export function authorizeUrl({ appKey, redirectUri, state }): string
export async function exchangeCode(code, { post = darazPost } = {}): Promise<{ tokens, sellerId: string, accountName: string }>
// state.ts: HS256 via jose with JWT_SECRET, 10 minute expiry, payload { shopId, profileId, nonce }
export async function createState(shopId: string, profileId: string): Promise<{ state: string; nonce: string }>
export async function readState(state: string): Promise<{ shopId: string; profileId: string; nonce: string } | null>
// connect-rules.ts
export function canBind(input: { shopSellerId: string | null; incomingSellerId: string; liveShopIdForSeller: string | null; shopId: string }): { ok: true } | { ok: false; error: string }
export function ordersFloor(sellerSeenBefore: boolean, now: Date): Date | null   // now when the seller id was ever connected to another shop, else null
```
Flow: `GET /api/daraz/connect?shopId=` needs `daraz.connect` on that shop, sets the nonce in an httpOnly cookie, redirects to Daraz. `GET /api/daraz/callback?code=&state=` requires a session whose profile id equals the state's, a nonce equal to the cookie's (the cookie is cleared, so a state works once), and `daraz.connect` on the shop again; then exchanges the code, applies `canBind`, saves sealed tokens, `connected_at`, `orders_from` from `ordersFloor`, and redirects to the shop page with `?connected=1`. Any failure redirects to the shop page with `?daraz_error=<code>` and stores nothing. `DELETE /api/vendor/shops/[shopId]/daraz` clears tokens and sets `DISCONNECTED`. Exact messages: `This Daraz account is already connected to another shop`; `This shop is linked to a different Daraz account. Add a new shop for that account.`; `The Daraz connection link expired. Try again.`

- [ ] **Step 1: Failing tests.** `state.test.ts`: a fresh state reads back; an altered state is null; a state older than 10 minutes is null. `connect-rules.test.ts`: a shop with no seller id and a free seller passes; a seller live on another shop fails with the first message; a shop bound to seller X receiving seller Y fails with the second; same seller reconnecting passes; `ordersFloor(true, now)` is `now`, `ordersFloor(false, now)` is null. `oauth.test.mjs`: `authorizeUrl` contains the app key, the encoded redirect URI and the state; `exchangeCode` with a fake `post` maps the response fields recorded in the Gate findings.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement. Extend `scripts/vendor/isolation-check.mjs` (Review Focus 3): a callback with a state for B's shop while logged in as A, a state with a wrong nonce cookie, and a second use of a consumed state each redirect with `daraz_error` and leave `daraz_connections` unchanged.
- [ ] **Step 4:** Load the two UI skills and build `DarazConnection.tsx`: states connected (account name, last sync, Disconnect), not connected (Connect Daraz), re-authorize needed (banner and Reconnect).
- [ ] **Step 5:** Tests PASS; isolation check PASS; `npx tsc --noEmit`; `npm run lint`.
- [ ] **Step 6:** With the test seller from the Gate: connect, see the first sync bring orders in with no alerts, disconnect, reconnect.
- [ ] **Step 7:** Commit.

### Task 14: Deployment notes for the owner

Do this right after Task 12 so Phase A can ship while the Gate is pending. Phase B needs no extra deployment step beyond pull, build and restart.

**Files:** Create `docs/vendor-foundation-deploy.md`.

**Produces:** The exact order for production, each step with its command and what to see:
1. Back up the database (`scripts/ops/backup-db.sh`).
2. Add `DARAZ_TOKEN_KEY` (generated with `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`) to the server's `.env.local`, and keep a copy somewhere safe: losing it means every shop must reconnect.
3. Pull the code, `npx prisma generate`, `npx prisma db push`.
4. `node scripts/vendor/migrate-platform.mjs --dry-run`, then without the flag.
5. `node scripts/daraz/orders-sync.mjs --dry-run`: both shops listed.
6. Build and restart. Check `/admin/daraz` and `/vendor`.
7. After a day of clean runs: `node scripts/vendor/migrate-platform.mjs --drop-legacy`.
Rollback: the previous build still works at any point before step 7, because the legacy settings rows are untouched and every schema change is additive.

- [ ] **Step 1:** Write the document, verifying each command by running it against the dev database.
- [ ] **Step 2:** Commit.
