# Admin Blacklist (Products, Shops, Sellers) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let admins blacklist:
- one product (a house product or a seller's), so that it disappears from the storefront everywhere and the Daraz sync never brings it back;
- a whole shop: hidden, its Daraz copy stopped, and the vendor unable to lift it;
- a whole seller: every shop banned, and their phone, email, PAN and Daraz seller id refused for new applications.

Each comes with a reason, an audit trail, a lift, an admin list page, bulk blocking, and a vendor "Ask for a review".

**Architecture:**
- **Tables and columns.** Four new tables (`product_blocks`, `shop_bans`, `vendor_bans`, `blocked_identities`) are the source of truth and the audit log. Three nullable cache columns (`products.blocked_at`, `shops.banned_at`, `vendors.banned_at`) feed the storefront predicates.
- **Products.** `blockedAt: null` is folded into every scope filter (`listWhere`, `listShopWhere`, `visibleWhere`, `pageWhere`, `orderableWhere`) and into `listSql`/`visibleSql`. `canOpen` refuses a blocked product. The few readers outside the scope are changed by hand. A source test classifies every products reader in `src/` and `scripts/`.
- **Shops.** `ShopFacts.banned` makes a shop `hidden` as the first check in `shopState`, so every scope list drops it.
- **The Daraz sync.** It skips blocked skus (including merged-family item ids) and reconciles `blocked_at` after each run. It never moves rows out of a banned shop, and the connection SQLs skip banned shops.

**Tech Stack:** Next.js 16.2 App Router (Route Handlers, `revalidatePath`), React 19, Prisma 7 (`@prisma/adapter-pg`, `prisma db push`), Tailwind v4 with the admin and vendor UI kits, `jose` sessions, Node 25 (`node --test`, `.mjs` tests importing `.ts`). No new package.

**Spec:** `docs/superpowers/specs/2026-12-01-admin-blacklist-design.md`. Read it before any task. Background:
- piece 3's spec and plan (`2026-11-29-vendor-catalog-storefront*`): the scope, `canOpen` and the catalog sync;
- the modes spec and plan (`2026-11-30-shop-site-modes*`): the same files and its branch rule;
- piece 4's (`2026-11-30-vendor-selling*`): Task 33 is replaced (see "Hand-offs" at the end of this plan).

## Where this plan sits

Branch `admin-blacklist`. Before Task 1 run `git branch --list shop-site-modes vendor-selling`, then `git log --oneline marketplace-look..shop-site-modes` and `git log --oneline marketplace-look..vendor-selling`:
- **Modes built and piece 4 not started (expected):** create this branch from the modes tip. Task 3 adds the ban to the hidden check above the modes' closed reasons. Task 7 also adds `AND banned_at IS NULL` to the modes' vendor holiday and maintenance writes. Task 9 places the ban controls beside the hold on the `VendorDetail` shop card.
- **Modes not built:** create this branch from the finished tip of the look's Phase A (its Task 26). The modes plan then takes in the lines listed in "Hand-offs".
- **Piece 4 already has commits:** create this branch from piece 4's tip. Task 3 keeps piece 4's `orderBlock` and `blockFor` and puts the ban first. Task 6 calls `cancelBookingsFor({ productId }, adminId)` (and, with `cancelOpenOrders`, piece 4's admin cancel path), and Task 7 calls `cancelShopOrders(shopId, adminId)` (wrapping `suspendVendorOrders`) and `cancelBookingsFor({ shopId }, adminId)`. Task 33's `takenDownAt` is migrated: every row with `taken_down_at` gets a `product_blocks` row with reason `other` and note "Moved from takedown", and the column is then no longer read.

Write the branch decision as the first line of `docs/admin-blacklist-deploy.md` (Task 10).

## Global Constraints

**Safety**
- Read `node_modules/next/dist/docs/` before using a Next.js API (`AGENTS.md`): `revalidatePath.md` (route handlers only, never while rendering) and the route handler guide. `params` and `searchParams` are Promises. Do not rename `src/middleware.ts`.
- Do not start while another workflow is writing in this checkout. Do not touch the production database. Never push or merge to `master`: it deploys itself on a push, and that is the owner's step.
- **No Daraz writes.** No file this plan creates or edits may import `darazPost`, `push-price.mjs` or any `mirror-*.mjs`, or name a Daraz path that changes anything. In `scripts/daraz/catalog-read-only.test.mjs` and `scripts/daraz/read-only.test.mjs` every existing assertion stays as it is; Task 5 only appends `blocks.mjs` to their file lists (`CATALOG_FILES` and its twin), and both must pass.
- **A banned shop's Daraz connection is never set to `DISCONNECTED`, and its tokens are never cleared.** The partial unique index on `seller_id` relies on it.

**What must not change**
- **Defaults identical.** With no blacklist row, piece 3's storefront snapshot (`scripts/vendor/storefront-snapshot.mjs`) and the look's HTML pin (`scripts/look/pin.mjs`) compare clean, before and after every task that touches storefront code, using the look plan's "Classic check" procedure, with the listings switch off and with it on.
- **Pinned tests are never edited.** `shop-state.test.mjs`, `staff-doors.test.mjs`, `public-scope.test.mjs`, `order-gate.test.mjs`, `catalog-rules.test.mjs`, `house-characterization.test.mjs` and `access.test.mjs` keep every existing test as it is. New tests are added beside them. `canOpen` called without `blockedAt` must behave exactly as today.
- **Unchanged helpers.** `platformProductWhere`, `platformSql`, `houseSql`, `nextStatus` and `mapProduct`'s output do not change. `isActive` is never written by any new code in this plan (the catalog sync keeps writing it as today). `ShopStatus` and `VendorStatus` gain no value, and no code in this plan writes them.
- **The house shop and platform shops cannot be banned, and the platform vendor cannot be seller-banned.**

**Exact strings**
- Tables `product_blocks`, `shop_bans`, `vendor_bans`, `blocked_identities`. Columns `products.blocked_at`, `shops.banned_at`, `vendors.banned_at`.
- Identity kinds `PHONE EMAIL PAN DARAZ_SELLER`. Active keys: product `sku` (or `id:<productId>` when the sku is null); shop `shopId`; vendor `vendorId`; identity `<KIND>:<value>`.
- Product reasons `prohibited counterfeit misleading unsafe rights other`. Shop and seller reasons `prohibited-items counterfeit fraud customer-harm rights other`. Labels and vendor sentences are exactly the spec's tables "The reasons".
- Constants: `BULK_BLOCK_MAX = 200`, `NOTE_MIN = 10`, `NOTE_MAX = 500`, `VENDOR_NOTE_MAX = 300`, `REVIEW_MAX = 500`, `REVIEW_COOLDOWN_DAYS = 7`, `REVIEW_VENDOR_DAILY_MAX = 5`, `REVIEW_BATCH_MAX = 50`, `LIFT_NOTE_MIN = 10`, `LIFT_NOTE_MAX = 500`, `ANSWER_MIN = 10`, `ANSWER_MAX = 500`, `BLACKLIST_PAGE_SIZE = 50`.
- Sentences (constants in `src/lib/catalog/blacklist.ts`):
  - `BLOCK_PREFIX = { product: 'Blocked by Bala Pasa.', shop: 'Bala Pasa has banned this shop.', seller: 'Bala Pasa has closed your seller account.' }`
  - `PLATFORM_BAN_REFUSAL = "The website's own shops cannot be banned. Block their products one by one instead."`
  - `SHOP_BANNED_VENDOR = 'Bala Pasa has banned this shop. Contact us if you think this is a mistake.'`
  - `IDENTITY_MATCH_ADMIN = 'These details match a blacklisted seller.'` (admin only)
  - `REVIEW_DAILY_REFUSAL = 'You can ask for 5 reviews a day. Try again tomorrow.'`
  - `REVIEW_KEPT_LINE = 'We looked at your request and the block stays.'`
  - `LIFT_BODY = 'It shows on Bala Pasa again once it is active and copied from Daraz.'`
  - `IDENTITY_REFUSAL_APPLY = 'We cannot accept an application with these details. Contact us if you think this is a mistake.'`
  - `IDENTITY_REFUSAL_INVITE = 'We cannot accept an invite with these details. Contact us if you think this is a mistake.'`
  - `IDENTITY_REFUSAL_ACCOUNT = 'These details cannot be used. Contact us if you think this is a mistake.'`
  - `LIFT_BAN_FIRST = 'Lift the ban first.'`
  - `LIFT_SELLER_BAN_FIRST = 'Lift the seller ban first.'`
  - `TILL_BLOCKED = 'This product is blacklisted and cannot be sold.'`
  - `NOT_COPIED_BLOCKED = 'blocked by Bala Pasa'`
  - `NOT_COPIED_LOOKALIKE = 'looks like a blocked item'`
- Routes:
  - `GET /api/admin/blacklist`
  - `POST /api/admin/blacklist/products`
  - `POST /api/admin/blacklist/products/lift`
  - `POST /api/admin/blacklist/keep` (`{ kind, id, answer }`: "Keep the block")
  - `GET /api/admin/blacklist/open-orders?productIds=` (the dialog's count)
  - `POST /api/admin/blacklist/shops`
  - `POST /api/admin/blacklist/shops/[banId]/lift`
  - `GET /api/admin/blacklist/sellers?vendorId=` (the ban dialog's owners and matching sellers)
  - `POST /api/admin/blacklist/sellers`
  - `POST /api/admin/blacklist/sellers/[banId]/lift`
  - `POST /api/vendor/blacklist/review`
  - Admin page `/admin/blacklist`.

**Code and tests**
- Schema changes are additive and reach a database with `npx prisma db push`. Run `npx prisma validate` first, then look with `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script`: it must show only `CREATE TABLE`, `ALTER TABLE ... ADD COLUMN`, `CREATE (UNIQUE) INDEX` and the three `ALTER TABLE ... ADD CONSTRAINT ... FOREIGN KEY` of `product_blocks.product_id`, `shop_bans.shop_id` and `vendor_bans.vendor_id`; no `DROP` and no change to an existing column. **If `db push` asks anything, stop**: answer no, change nothing, report. Never pass `--accept-data-loss`.
- Tested logic lives in import-free `.ts` (type-only imports allowed), with no Prisma and no React. A pure module never imports a value from another one: where two modules need the same value, each keeps an exported copy and an agreement test holds them equal. This is the modes plan's rule, for the same `tsconfig` reason. Scripts are `.mjs` and follow the same rule against `.ts`.
- Tests are `*.test.mjs` beside the code, in flat `test('sentence', () => {})` style with `node:assert/strict`. Fakes are passed in. No test calls a real API, sends mail, or writes to a database.
- **Running tests.** Use the quoted globs: `node --test "src/lib/*.test.mjs" "src/lib/catalog/*.test.mjs" "src/lib/vendor/*.test.mjs" "src/lib/market/*.test.mjs" "scripts/vendor/*.test.mjs" "scripts/theme/*.test.mjs" "scripts/look/*.test.mjs" "scripts/daraz/*.test.mjs" "scripts/catalog/*.test.mjs"`. Drop any glob that matches no file on the branch, and record that. Record the passing counts before Task 1: they only go up. The type gate is `npx tsc --noEmit` and `npm run lint`, with no new errors (`npm run build` does not check types).
- **Source tests strip comments** (`//` lines and `/* */` blocks) before they grep. Every allow-list names exact files, each with a one-line reason.
- Seeds are invented (`SEED ...`, `seed-*`). Never copy a real customer, vendor, key or token into a file. Before any step that places an order, run `node scripts/look/quiet.mjs park`, and `restore` after.

**UI**
- Every UI task loads the `ecommerce:ui-ux-pro-max` and `frontend-design:frontend-design` skills first.
- The admin reuses `src/components/admin` (and `src/components/admin/ui.tsx` if the look's Phase C has made it). The vendor panel reuses `src/components/vendor/ui.tsx`. Colours come from the `globals.css` tokens only.
- Controls are at least 44px, no text is under 12px, and nothing scrolls sideways at 360px. Copy is plain sentence case.

**Commits**
- Commit after each task in the repo's style ("Blacklist: ..."), ending with the `Co-Authored-By` line the executing session is given.

## Review Focus

1. **A blocked product that leaks through a door nobody listed.** Examples:
   - The search fallback (`findMany`) lists it when the ranked statement fails.
   - An abandoned-cart email shows its picture.
   - A bundle containing it can still be ordered.
   - The till sells a blocked house product.
   - The rank job counts it in `shops.product_count`.
   - A new route added next month reads `prisma.product.findMany` with only `isActive: true`.

   - A blocked house product is deleted and imported again by CSV, and the new row has no `blocked_at`.
   - The category tile shows a blocked product's picture.

   Tests:
   - `blacklist-source.test.mjs` checks every product query, per call and per SQL statement, against an exact-count allow map, so a new unfiltered query in an already-filtered file fails (Task 4);
   - every product insert calls `applyBlocks` (Task 4);
   - `priceOrderLines` refuses a blocked line, and the bundle branch of `deductStock` carries `blocked_at IS NULL` (Task 4);
   - the till refusal has a source test (Task 4).
2. **A block undone by the Daraz sync.** The next run clears `blocked_at`. Deleting the row and running again creates it afresh with no `blocked_at`. A house family merged around a different base item comes back under a new sku. A relist comes back under a new item id. The product moves to the vendor's new shop through `splitConflicts`. Tests:
   - `blockedSkus` matches on the sku, a variant sku, any item id (variants through `itemOfSku`), a `SellerSku` of the same vendor and a `TW-` mirror code, on fixtures built from raw items (Task 5);
   - a blocked row still takes Daraz's content changes, and `blocked_at` stays set (Task 5);
   - `splitConflicts` never moves out of a banned shop (Task 5);
   - the fixture run deletes the row and checks it is not re-created (Task 10);
   - `RECONCILE_BLOCKED_SQL` sets the column on a re-created row (Task 5 agreement plus Task 10 run).
3. **A ban the vendor can slip.** Each of these must fail:
   - the vendor resumes, archives or deletes the banned shop;
   - edits its appearance;
   - creates a new shop under a seller ban;
   - re-applies with the same phone written as `+977-98…`, the same email in capitals, with a `+tag` or with Gmail dots;
   - an application from the same person, made before the ban, is approved;
   - accepts an invite to another vendor;
   - changes its account email to a blocked one;
   - a request that races the ban overwrites it (the check must be in the write's `WHERE`), or archives the shop and so disconnects its Daraz account.

   Tests: the source test that every vendor shop write carries `banned_at IS NULL` and every connection write to `DISCONNECTED` carries the ban condition (Task 7); the `normalizeIdentity` and `identityHit` cases (Task 1); the approve identity check (Task 7); the `access.ts` view-only tests (Task 7).
4. **A ban that reaches the wrong thing, or is undone by an admin control.** Examples:
   - The house shop is banned, so `noShop` is false and the store goes empty.
   - "Reinstate" or "Approve" on a seller-banned vendor makes it look active while its shops stay banned.
   - Banning a suspended vendor makes its shops public for a moment (it must not need a reinstate first).
   - A MANAGER sees Blacklist or Lift buttons, or the private note, on the products pages.
   - "Delete catalog" frees the banned shop's skus for another shop.
   - Lifting a seller ban lifts a shop ban placed separately before it, or lifts an identity that a second ban still covers.
   - The admin preview opens a banned shop publicly.

   Tests: `banRefusal`, `sellerBanRefusal` and `banActionRefusal` (Task 1); the vendor route refusals (Task 7); the lift rules in `liftPlan` (Task 1); `buildScope` with `alsoVisible` (Task 3); the ADMIN-only controls (Task 9).
5. **The private note shown to the vendor, or the identity hit explained.** Examples:
   - The vendor's products API, the vendor email or the review route echoes `note`.
   - A refusal says "this phone number is blocked", which tells the person which detail to change.

   Tests:
   - the vendor queries and emails select and send no `note` (source test, Task 8);
   - the three identity refusals are the same sentence whichever kind matched (Task 1).
6. **A review request nobody answers, or a flood of them.** Tests: open requests and the per-vendor cap in `reviewRefusal`/`reviewOpen` (Task 1); "Keep the block" fills the answer columns (Task 6).

---

## File structure

```
src/lib/catalog/blacklist.ts (+ blacklist.test.mjs)        create: reasons, sentences, constants, validateBlockInput, validateLiftInput, validateKeepInput, normalizeIdentity, identitiesOf, identityHit, banRefusal, sellerBanRefusal, banActionRefusal, vendorMayEnter, reviewRefusal, reviewOpen, vendorBlockLine, liftEmail, liftPlan, BLOCK_MATCH_SQL, RECONCILE_BLOCKED_SQL, _phoneDigits (pure)
src/lib/catalog/blacklist-store.ts                          create: applyBlocks, blockProducts, liftProductBlocks, banShop, liftShopBan, banSeller, liftSellerBan, keepBlock, requestReview, isIdentityBlocked, matchingVendors, openOrderCount, listBlacklist (server only)
src/lib/catalog/blacklist-source.test.mjs                   create: the classification of every products reader; predicate pins
prisma/schema.prisma                                        modify: three columns, four models
src/lib/catalog/shop-state.ts, scope.ts, admin.ts           modify: banned fact, canOpen, NOT_BLOCKED, notBlockedSql, loadShopScope SQL, stampPublicSince
every caller of canOpen / callerCanOpen (the BY_ID files of public-scope.test.mjs, plus ProductView, layout, page, opengraph-image)   modify: select blockedAt
src/lib/order-pricing.ts, src/app/api/orders/route.ts, src/lib/product-search.ts, src/lib/abandoned-cart.ts, src/app/api/admin/pos/route.ts, src/app/api/admin/orders/[id]/items/route.ts   modify
scripts/daraz/blocks.mjs                                    create: loadActiveBlocks, RECONCILE_BLOCKED_SQL copy
scripts/daraz/catalog-rules.mjs, catalog-lib.mjs, connections.mjs, reviews-sync.mjs; scripts/catalog/rank-refresh-lib.mjs   modify
src/lib/admin-access.ts; src/components/admin/admin-nav-items.ts    modify: 'blacklist'
src/app/api/admin/blacklist/route.ts, products/route.ts, products/lift/route.ts, keep/route.ts, open-orders/route.ts, shops/route.ts, shops/[banId]/lift/route.ts, sellers/route.ts (GET + POST), sellers/[banId]/lift/route.ts   create
src/app/api/admin/vendors/[id]/route.ts                     modify: refusals while banned, approve identity check (admin-rules.ts unchanged)
src/app/api/products/route.ts (POST), src/app/api/admin/products/import/route.ts, scripts/daraz/store.mjs, scripts/daraz/category-art.mjs   modify: applyBlocks on insert; category art
src/lib/vendor/access.ts, context.ts, queries.ts, apply.ts, team.ts, emails.ts, catalog-view.ts   modify
src/app/api/vendor/shops/[shopId]/** routes; src/app/api/vendor/blacklist/review/route.ts   modify / create
src/components/vendor/ProductsBoard.tsx, VendorShell.tsx, ui.tsx; src/app/(vendor)/vendor/shops/[shopId]/page.tsx; src/components/vendor/BlacklistCard.tsx   modify / create
src/app/(admin)/admin/blacklist/page.tsx; src/components/admin/BlacklistBoard.tsx, BlacklistDialog.tsx   create
src/app/(admin)/admin/products/page.tsx, the product edit page; src/components/admin/VendorDetail.tsx   modify
docs/admin-blacklist-deploy.md                              create
```

---

### Task 1: The rules, reasons and sentences

**Files:**
- Create `src/lib/catalog/blacklist.ts` and `src/lib/catalog/blacklist.test.mjs`.

**Interfaces, produces:**
```ts
export type ProductReason = 'prohibited' | 'counterfeit' | 'misleading' | 'unsafe' | 'rights' | 'other'
export type ShopReason = 'prohibited-items' | 'counterfeit' | 'fraud' | 'customer-harm' | 'rights' | 'other'
export type BlacklistKind = 'product' | 'shop' | 'seller'
export type IdentityKind = 'PHONE' | 'EMAIL' | 'PAN' | 'DARAZ_SELLER'
export const PRODUCT_REASONS: Record<ProductReason, { label: string; sentence: string }>
export const SHOP_REASONS: Record<ShopReason, { label: string; shopSentence: string; sellerSentence: string }>   // the spec's table, both sentence sets
export const BULK_BLOCK_MAX, NOTE_MIN, NOTE_MAX, VENDOR_NOTE_MAX, REVIEW_MAX, REVIEW_COOLDOWN_DAYS, REVIEW_VENDOR_DAILY_MAX, REVIEW_BATCH_MAX, LIFT_NOTE_MIN, LIFT_NOTE_MAX, ANSWER_MIN, ANSWER_MAX, BLACKLIST_PAGE_SIZE
export const BLOCK_PREFIX, PLATFORM_BAN_REFUSAL, SHOP_BANNED_VENDOR, IDENTITY_REFUSAL_APPLY, IDENTITY_REFUSAL_INVITE, IDENTITY_REFUSAL_ACCOUNT, IDENTITY_MATCH_ADMIN, LIFT_BAN_FIRST, LIFT_SELLER_BAN_FIRST, TILL_BLOCKED, NOT_COPIED_BLOCKED, NOT_COPIED_LOOKALIKE, REVIEW_DAILY_REFUSAL, REVIEW_KEPT_LINE, LIFT_BODY

export interface BlockInput { ids: string[]; reason: ProductReason | ShopReason; note: string; vendorNote: string | null; confirmName: string | null; ownerProfileIds: string[] | null; cancelOpenOrders: boolean }
//   ownerProfileIds: seller only, the owners whose email and phone are blocked (null = all owners);
//   cancelOpenOrders: product only, allowed only for prohibited, unsafe and counterfeit (acted on once piece 4 exists)
export function validateBlockInput(raw: unknown, kind: BlacklistKind): { value: BlockInput } | { error: string }
//   product: `productIds` 1..200 unique non-empty strings; shop: `shopId`; seller: `vendorId` (each into ids[0]).
//   reason must be in the kind's table; note trimmed NOTE_MIN..NOTE_MAX; vendorNote trimmed, '' -> null, <= VENDOR_NOTE_MAX; unknown keys refused.
//   confirmName is required for shop and seller; the caller compares it with typedNameMatches.
export function validateLiftInput(raw: unknown): { value: { ids: string[]; liftNote: string } } | { error: string }   // `blockIds` (products, 1..200) or none (shop/seller ban id comes from the path); liftNote required, trimmed LIFT_NOTE_MIN..LIFT_NOTE_MAX (a bulk lift shares one)
export function validateKeepInput(raw: unknown): { value: { kind: BlacklistKind; id: string; answer: string } } | { error: string }   // answer trimmed ANSWER_MIN..ANSWER_MAX

export function _phoneDigits(raw: string): string   // digits only, last 10; copy of buyerKeyOf's rule, exported for the agreement test
export function normalizeIdentity(kind: IdentityKind, value: string | null | undefined): string | null
//   PHONE: _phoneDigits, null when fewer than 7 digits; EMAIL: trim+lowercase, null without '@', '+tag' removed from the local part,
//   and for gmail.com/googlemail.com the local part's dots removed and the domain written gmail.com; PAN: uppercase [A-Z0-9] only, null when empty; DARAZ_SELLER: digits, null when empty
export function identitiesOf(x: { phones?: (string|null)[]; emails?: (string|null)[]; pans?: (string|null)[]; sellerIds?: (string|null)[] }): { kind: IdentityKind; value: string; key: string }[]   // normalised, empties dropped, unique by key
export function identityHit(candidates: { key: string }[], blockedKeys: ReadonlySet<string>): boolean   // boolean on purpose: callers never learn which kind matched

export function banRefusal(shop: { isPlatform: boolean; bannedAt: Date | null }): string | null        // PLATFORM_BAN_REFUSAL | 'This shop is already banned.' | null
export function sellerBanRefusal(vendor: { isPlatform: boolean; bannedAt: Date | null }): string | null   // "The website's own seller account cannot be banned." | 'This seller is already banned.' | null. A SUSPENDED vendor is accepted and stays SUSPENDED.
export function banActionRefusal(vendor: { bannedAt: Date | null }, action: string): string | null   // LIFT_SELLER_BAN_FIRST for approve, reject, suspend or reinstate while banned; else null. Called before nextStatus, which is unchanged.
export function vendorMayEnter(v: { status: string; bannedAt: Date | null }): boolean   // ACTIVE, or SUSPENDED and banned (so the panel shows the ban)
export function reviewRefusal(entry: { liftedAt: Date | null; reviewRequestedAt: Date | null }, vendorRequestsToday: number, now: Date): string | null
//   lifted -> 'This is no longer blocked.'; vendorRequestsToday >= REVIEW_VENDOR_DAILY_MAX -> REVIEW_DAILY_REFUSAL;
//   within REVIEW_COOLDOWN_DAYS -> `You asked for a review on ${day}. We will reply by email.` (day from a fixed-name formatter, Nepal time, e.g. 'Tuesday 1 December')
export function reviewOpen(entry: { reviewRequestedAt: Date | null; reviewAnsweredAt: Date | null }): boolean   // requested after the last answer
export function vendorBlockLine(kind: BlacklistKind, reason: string, vendorNote: string | null): string
//   `${BLOCK_PREFIX[kind]} ${sentence}` + (vendorNote ? ` ${vendorNote}` : ''); product -> PRODUCT_REASONS sentence, shop -> shopSentence, seller -> sellerSentence; unknown reason -> the 'other' sentence
export function liftEmail(kind: BlacklistKind, name: string, stillHiddenBecause: string | null): { subject: string; body: string }
//   subjects: 'The block on <name> was lifted' | 'The ban on your shop <name> was lifted' | 'The ban on your seller account was lifted'; body LIFT_BODY, plus the remaining reason when given; never the word 'back'
export const BLOCK_MATCH_SQL: string   // the match fragment over aliases p and b (below), shared by the reconcile and by listProducts
export function liftPlan(sellerBanId: string, shopBans: { id: string; vendorBanId: string | null; liftedAt: Date | null }[], identities: { id: string; key: string; vendorBanId: string | null; shopBanId: string | null; liftedAt: Date | null }[], keysCoveredElsewhere: ReadonlySet<string>): { shopBanIds: string[]; identityIds: string[] }
//   shop bans: only active ones with vendorBanId === sellerBanId. Identities: only active ones created by this seller ban or by one of those shop bans,
//   and whose key is not in keysCoveredElsewhere (the store computes it: the identity keys of every OTHER active shop ban's connection and every other active seller ban's vendor)
export const RECONCILE_BLOCKED_SQL: readonly [string, string]   // [set, clear]; exact text below
```

`RECONCILE_BLOCKED_SQL` matches a product to an active block (`BLOCK_MATCH_SQL`, used in both statements) on `p.id = b.product_id`, on `(b.sku IS NOT NULL AND p.sku = b.sku)`, on `p.daraz_item_id = ANY(b.daraz_item_ids)`, or through `EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = p.id AND (v.sku = b.sku OR v.daraz_item_id = ANY(b.daraz_item_ids)))`. The two statements are:
1. **Set:** `UPDATE products p SET blocked_at = b.created_at FROM product_blocks b WHERE b.lifted_at IS NULL AND p.blocked_at IS NULL AND (<match>)`.
2. **Clear:** `UPDATE products p SET blocked_at = NULL WHERE p.blocked_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM product_blocks b WHERE b.lifted_at IS NULL AND (<match>))`.

Before writing them, read the column names from `prisma/schema.prisma` (`daraz_item_id` on both tables, `product_id` on variants).

- [ ] **Step 1: Run every test glob** on the untouched branch. Record the counts.
- [ ] **Step 2: Write the failing tests** in `blacklist.test.mjs`:

```js
test('every product and shop reason has a label and a sentence ending in a full stop', ...)
test('the vendor line has its own prefix and sentence for each kind', () => {
  assert.equal(vendorBlockLine('product', 'counterfeit', 'Please remove the logo pictures.'),
    'Blocked by Bala Pasa. This item looks like a copy of a branded product. Please remove the logo pictures.')
  assert.equal(vendorBlockLine('shop', 'nonsense', null), "Bala Pasa has banned this shop. This shop broke Bala Pasa's selling rules.")
  assert.equal(vendorBlockLine('seller', 'fraud', null), 'Bala Pasa has closed your seller account. We found fraud or fake orders linked to your account.')
  assert.doesNotMatch(vendorBlockLine('seller', 'prohibited-items', null), /this shop/i)
})
test('the customer-harm reason reads as repeated complaints', ...)     // label 'Repeated customer complaints'; shop sentence as the spec
test('a product block needs 1 to 200 ids, a known reason and a note of at least 10 characters', ...)   // 201 ids refused; 'Too short' refused; reason 'fraud' refused for product
test('cancelling open orders is offered only for prohibited, unsafe and counterfeit', ...)
test('a lift needs a note of 10 to 500 characters', ...)              // missing or 'ok' refused; one note for a bulk lift
test('keep the block needs an answer of 10 to 500 characters', ...)
test('a shop or seller ban needs the name typed back', ...)            // confirmName missing -> error
test('unknown keys are refused', ...)
test('an empty vendor message is stored as null and a 301-character one is refused', ...)
test('a phone written three ways normalises to one value', () => {
  for (const p of ['+977 9812345678', '00977-981-234-5678', '9812345678']) assert.equal(normalizeIdentity('PHONE', p), '9812345678')
  assert.equal(normalizeIdentity('PHONE', '123'), null)
})
test('an email is lower-cased and an empty PAN never matches', () => {
  assert.equal(normalizeIdentity('EMAIL', '  Seller@Example.INVALID '), 'seller@example.invalid')
  assert.equal(normalizeIdentity('PAN', ''), null)
  assert.deepEqual(identitiesOf({ pans: ['', null] }), [])
})
test('an email tag and gmail dots reach the same inbox', () => {
  assert.equal(normalizeIdentity('EMAIL', 'Seller+2@Example.invalid'), 'seller@example.invalid')
  assert.equal(normalizeIdentity('EMAIL', 's.eller@googlemail.com'), 'seller@gmail.com')
  assert.equal(normalizeIdentity('EMAIL', 's.eller@example.invalid'), 's.eller@example.invalid')   // dots kept off gmail
})
test('identityHit says only yes or no', ...)                           // returns a boolean for each kind
test('the three identity refusals never name a kind', ...)             // none of them matches /phone|email|PAN|Daraz/i
test('the phone rule agrees with buyerKeyOf', ...)                     // imports shop-state.ts: buyerKeyOf(null, x) === `phone:${_phoneDigits(x)}` for 5 inputs
test('the house shop and platform shops cannot be banned', ...)        // banRefusal({ isPlatform: true, bannedAt: null }) === PLATFORM_BAN_REFUSAL
test('a seller ban refuses the platform vendor and a banned one, and accepts a suspended one', ...)   // platform refused; already banned refused; SUSPENDED unbanned -> null; ACTIVE unbanned -> null
test('status actions are refused while a seller ban stands', ...)       // banActionRefusal for approve, reject, suspend, reinstate -> LIFT_SELLER_BAN_FIRST; unbanned -> null
test('a suspended vendor may enter only while banned', ...)             // vendorMayEnter: SUSPENDED+banned true; SUSPENDED unbanned false; ACTIVE true; PENDING false
test('a review can be asked once in seven days and not after a lift', ...)   // 6 days 23 h later refused with the day; 7 days later null
test('a vendor can ask for at most five reviews a day', ...)           // vendorRequestsToday 5 -> REVIEW_DAILY_REFUSAL
test('a request is open until it is answered', ...)                    // reviewOpen: requested after answered -> true; answered after -> false; never requested -> false
test('the lift email never says back and names what still hides the shop', ...)   // each kind's subject; stillHiddenBecause 'This shop is paused.' appended; no /\bback\b/
test('lifting a seller ban lifts only its own shop bans', ...)         // a shop ban with vendorBanId null stays
test('lifting a seller ban keeps an identity another active ban covers', ...)   // its key in keysCoveredElsewhere -> not in identityIds
test('the reconcile statements match on id, sku, item id and variant item id', ...)   // each RECONCILE_BLOCKED_SQL string contains BLOCK_MATCH_SQL, which holds those four conditions, and no 'now()'
test('a block with no sku matches by product id only', ...)            // BLOCK_MATCH_SQL contains 'b.sku IS NOT NULL AND p.sku = b.sku'
test('blacklist.ts has no value import line', ...)
```

- [ ] **Step 3: Run** `node --test "src/lib/catalog/blacklist.test.mjs"`. Expected: FAIL (module missing).
- [ ] **Step 4: Implement** `blacklist.ts`.
- [ ] **Step 5: Run** the test (expected PASS), then every glob, then `npx tsc --noEmit` (no new errors).
- [ ] **Step 6: Commit** `Blacklist: rules, reasons and sentences`.

### Task 2: Schema and the store

**Files:**
- Modify `prisma/schema.prisma`.
- Create `src/lib/catalog/blacklist-store.ts`.

**Schema** (exact names):
- `Product.blockedAt DateTime? @map("blocked_at")`, `Shop.bannedAt DateTime? @map("banned_at")`, `Vendor.bannedAt DateTime? @map("banned_at")`.
- Back-relations, named: `Product.blocks ProductBlock[]`, `Shop.bans ShopBan[]`, `Vendor.bans VendorBan[]`.
- **`ProductBlock`** (`@@map("product_blocks")`):
  - `id String @id @default(cuid())`
  - `productId String? @map("product_id")`, a relation with `onDelete: SetNull`
  - `sku String?` (null for a product with no sku; it then matches by `productId` only), `darazItemIds String[] @map("daraz_item_ids")`, `sellerSkus String[] @default([]) @map("seller_skus")` (filled by the catalog run), `contentHash String? @map("content_hash")` (the product's at block time)
  - `shopId String? @map("shop_id")` (no relation), `shopName String @default("") @map("shop_name")`, `productName String @map("product_name")`
  - `reason String`, `note String @db.Text`, `vendorNote String? @map("vendor_note")`
  - `activeKey String? @unique @map("active_key")`
  - `createdBy String @map("created_by")`, `createdAt DateTime @default(now()) @map("created_at")`
  - `liftedAt DateTime? @map("lifted_at")`, `liftedBy String? @map("lifted_by")`, `liftNote String? @map("lift_note")`
  - `reviewRequestedAt DateTime? @map("review_requested_at")`, `reviewMessage String? @map("review_message")`
  - `reviewAnsweredAt DateTime? @map("review_answered_at")`, `reviewAnsweredBy String? @map("review_answered_by")`, `reviewAnswer String? @map("review_answer")`
  - `@@index([sku])`, `@@index([shopId, liftedAt])`
- **`ShopBan`** (`shop_bans`): `shopId String?` (relation, `SetNull`), `vendorId String`, `shopName`, `vendorBanId String?`, then the same reason, note, active, created, lift, review and review-answer fields; `@@index([vendorId])`.
- **`VendorBan`** (`vendor_bans`): `vendorId String?` (relation, `SetNull`), `vendorName`, then the same fields.
- **`BlockedIdentity`** (`blocked_identities`): `kind String`, `value String`, `shopBanId String?`, `vendorBanId String?`, `activeKey String? @unique`, `createdAt`, `liftedAt DateTime?`; `@@index([kind, value])`.

**Interfaces, produces** (server only; each write function runs in one `prisma.$transaction` and calls both `RECONCILE_BLOCKED_SQL` statements through `$executeRawUnsafe` with no parameters):
```ts
export async function applyBlocks(tx: Prisma.TransactionClient, productIds: string[]): Promise<void>   // the 'set' statement of RECONCILE_BLOCKED_SQL limited to p.id = ANY($1); called in every product insert's transaction
export async function blockProducts(input: BlockInput, adminId: string): Promise<{ blocked: { id: string; productId: string; shopId: string | null }[]; skipped: { productId: string; why: string }[] }>
//   per product: reads sku, darazItemId, contentHash, variants' sku/darazItemId, shop name; activeKey = sku ?? `id:${id}`; an existing active key -> skipped 'already blocked'; a missing product -> skipped 'not found'.
//   In the same transaction, clears categories.image where it equals a blocked product's images[1], so category-art picks again.
export async function liftProductBlocks(blockIds: string[], liftNote: string, adminId: string): Promise<{ lifted: string[] }>   // sets lifted_*, active_key NULL, and answers an open review with the lift note
export async function banShop(shopId: string, input: BlockInput, adminId: string, vendorBanId?: string, tx?: Prisma.TransactionClient): Promise<{ banId: string } | { status: number; error: string }>   // banRefusal; sets shops.banned_at; adds the connection's DARAZ_SELLER identity (ON CONFLICT on active_key: keep the existing row); clears category images taken from its products
export async function liftShopBan(banId: string, liftNote: string, adminId: string): Promise<{ ok: true } | { status: number; error: string }>   // refuses a ban with vendorBanId while that seller ban is active: LIFT_SELLER_BAN_FIRST
export async function banSeller(vendorId: string, input: BlockInput, adminId: string): Promise<{ banId: string; shopBanIds: string[] } | { status: number; error: string }>
//   sellerBanRefusal (a SUSPENDED vendor is accepted; status is never written); owner identities only for input.ownerProfileIds (null = every owner)
export async function liftSellerBan(banId: string, liftNote: string, adminId: string): Promise<{ ok: true } | { status: number; error: string }>   // uses liftPlan
export async function keepBlock(kind: BlacklistKind, id: string, answer: string, adminId: string, now: Date): Promise<{ ok: true; vendorEmail: string | null; names: string[] } | { status: number; error: string }>   // 409 unless reviewOpen; fills review_answered_*
export async function isIdentityBlocked(candidates: { key: string }[]): Promise<boolean>   // SELECT active_key FROM blocked_identities WHERE active_key IN (...) -> identityHit
export async function matchingVendors(vendorId: string, ownerProfileIds: string[] | null): Promise<{ id: string; name: string; status: string }[]>   // other PENDING or ACTIVE vendors sharing a normalised identity, for the ban dialog
export async function openOrderCount(productIds: string[]): Promise<number>   // order items of these products on NEW, ACCEPTED or PACKED orders
export async function requestReview(kind: BlacklistKind, ids: string[], vendorId: string, message: string, now: Date): Promise<{ ok: true; asked: string[]; tooSoon: string[]; names: string[] } | { status: number; error: string }>
//   404 unless every entry belongs to vendorId; counts the vendor's requests today across the three tables (one request = one distinct review_requested_at); reviewRefusal per entry; writes the same message to eachq: { tab: 'products' | 'shops' | 'sellers' | 'identities'; state: 'active' | 'lifted' | 'review'; search: string; reason: string | null; page: number }): Promise<{ rows: unknown[]; total: number }>
```

- [ ] **Step 1: Validate and preview.** Run `npx prisma validate` (expected: valid), then `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script`. Expected: only `CREATE TABLE` (four), `ADD COLUMN` (three), `CREATE ... INDEX` and three `ADD CONSTRAINT ... FOREIGN KEY` (`product_blocks_product_id_fkey`, `shop_bans_shop_id_fkey`, `vendor_bans_vendor_id_fkey`). No `DROP`, no `ALTER COLUMN`.
- [ ] **Step 2: Push** with `npx prisma db push` against the local database, then `npx prisma generate`. If it asks anything, stop (Global Constraints).
- [ ] **Step 3: Implement** `blacklist-store.ts`. It takes its rules from Task 1, and its queries bind JavaScript `Date` values, never `now()`.
- [ ] **Step 4: Run** `npx tsc --noEmit` and every glob. Expected: no new errors, counts unchanged.
- [ ] **Step 5: Commit** `Blacklist: schema and store`.

### Task 3: The predicate in the scope

**Files:**
- Modify `src/lib/catalog/shop-state.ts`, `src/lib/catalog/scope.ts` and `src/lib/catalog/admin.ts` (`stampPublicSince`).
- Modify every caller `tsc` names after the `canOpen` change: the `BY_ID` files of `public-scope.test.mjs`, plus `src/app/(shop)/products/[slug]/layout.tsx`.
- Test: `src/lib/catalog/shop-state.test.mjs` (new tests only), `src/lib/catalog/blacklist-source.test.mjs` (created here, first part).

**Interfaces, produces:**
```ts
// shop-state.ts
export interface ShopFacts { /* as today */ banned?: boolean }
// shopState: `if (shop.banned) return { state: 'hidden', reason: null }` is the first line
// buildScope: the alsoVisible loop also skips facts[id].banned
export function canOpen(scope: ShopScope, product: { shopId: string | null; isActive: boolean; blockedAt: Date | null }): boolean
//   first line: if (product.blockedAt) return false   (undefined at run time = not blocked)
// scope.ts
export const NOT_BLOCKED: Prisma.ProductWhereInput   // { blockedAt: null }
export function notBlockedSql(alias?: string): Prisma.Sql   // (p.blocked_at IS NULL); same alias check as shopSql
// listWhere, listShopWhere, visibleWhere, pageWhere, orderableWhere: { ...NOT_BLOCKED, ... } (the AND of both)
// listSql, visibleSql: (shop part AND notBlockedSql(alias))
export async function callerCanOpen(product: { shopId: string | null; isActive: boolean; blockedAt: Date | null }, scope?: ShopScope): Promise<boolean>
// loadShopScope SQL selects (s.banned_at IS NOT NULL OR v.banned_at IS NOT NULL) AS banned
```

- [ ] **Step 1: Write the failing tests.** In `shop-state.test.mjs`, appended:

```js
test('a banned shop is hidden before every other rule', ...)          // banned + ACTIVE + listed + live -> hidden; banned platform shop -> hidden (the route refuses it; the rule does not care)
test('a banned shop is in no scope list and the preview cannot open it', ...)   // buildScope with alsoVisible: [bannedId] -> not in pageShopIds
test('a blocked product does not open, a house product included', () => {
  // canOpen(scope, { shopId: 'house', isActive: true, blockedAt: new Date() }) === false; same for shopId null and a seller shop
})
test('a product with no blockedAt key opens exactly as before', ...)   // the same rows as the pinned canOpen test, with blockedAt: null
```

In `blacklist-source.test.mjs` (the first part):

```js
test('every scope filter excludes blocked products', ...)   // the bodies of listWhere, listShopWhere, visibleWhere, pageWhere, orderableWhere each contain NOT_BLOCKED
test('the raw list and visible twins exclude blocked products, the staff twins do not', ...)   // listSql and visibleSql bodies call notBlockedSql; platformSql and houseSql do not
test('every caller of listSql and visibleSql reads products', ...)   // each call site's statement has FROM products or JOIN products with that alias
test('every canOpen caller selects blockedAt', ...)          // each BY_ID file contains 'blockedAt: true' (or PUBLIC_DETAIL_SELECT includes it)
test('the scope reads the ban', ...)                         // loadShopScope's SQL has 'banned_at'; stampPublicSince's SQL has 'banned_at'
```

- [ ] **Step 2: Run** `node --test "src/lib/catalog/shop-state.test.mjs" "src/lib/catalog/blacklist-source.test.mjs"`. Expected: FAIL.
- [ ] **Step 3: Implement.** Then run `npx tsc --noEmit`. Its errors list every `canOpen`/`callerCanOpen` caller missing `blockedAt`, and each is fixed by one of two rules:
  - **A gate lookup that selects only `{ shopId, isActive }`** (the product layout, view, questions, notify-restock, reviews, cart-flags) adds `blockedAt: true` to that select. These rows are never sent anywhere.
  - **A reader whose row goes into a response or into client props** (`/api/products/[id]` GET, `/api/products/slug/[slug]`, `ProductView`'s `readProduct`, the product page metadata, `opengraph-image`) selects `{ ...PUBLIC_*_SELECT, blockedAt: true }` into the variable it uses today (`product`), so the gate call keeps its pinned text (`callerCanOpen(product, scope)`, `canOpen(await getShopScope(), product)`). After the gate it strips the key into a new name and uses that from then on: `const { blockedAt: _blocked, ...shown } = product`. Do not name it `row`: the `[id]` route already has `const row: DetailRow = { ...product, ...staffOnly }` at `:74`, which becomes `{ ...shown, ...staffOnly }`. The `PUBLIC_*_SELECT` constants in `src/lib/catalog/public-product.ts` **do not change**.

  Read these pins before editing: `staff-doors.test.mjs:100-106` (`callerCanOpen(product, scope)` and one `getShopScope()` in each GET of the `[id]` and `slug` routes) and the `public-scope.test.mjs` pins on the product layout (`canOpen(await getShopScope(), product)`).

  `blockedAt` never appears in a public response body or in RSC props. A `blockedAt: null` key would break the "defaults identical" snapshot, which therefore proves this rule. Staff answers (`admin=true`, the staff select at `/api/products/[id]:74`) may include it.

  Add to `blacklist-source.test.mjs`: `test('no public select carries blockedAt', ...)`, checking that no `PUBLIC_*_SELECT` body in `public-product.ts` contains `blockedAt`.
- [ ] **Step 4: Run** every glob (the pinned tests pass unedited), `npx tsc --noEmit`, `npm run lint`, then the storefront snapshot and the HTML pin with no blacklist rows. Expected: clean.
- [ ] **Step 5: Commit** `Blacklist: one predicate in the scope`.

### Task 4: The readers outside the scope, and the pin

**Files:**
- Modify `src/lib/order-pricing.ts`, `src/app/api/orders/route.ts` (`deductStock`, product and bundle branches, and its failure messages), `src/lib/product-search.ts`, `src/lib/abandoned-cart.ts`, `src/app/api/products/[id]/route.ts` (the bundle part list, `:50`), `src/app/api/admin/pos/route.ts` and `src/app/api/admin/orders/[id]/items/route.ts`.
- Modify the product inserts: `src/app/api/products/route.ts` (POST) and `src/app/api/admin/products/import/route.ts` (both `create` calls) run the insert and `applyBlocks(tx, [id])` in one transaction.
- Test: `src/lib/catalog/blacklist-source.test.mjs` (the second part), plus a pure test beside `order-pricing` if one exists (else in `order-gate.test.mjs`, new tests only).

**Before editing, read the pinned tests that grep these files:**
- `src/lib/catalog/public-scope.test.mjs`. It pins `/WHERE is_active\s+AND \$\{shopSql\}/` and `/isActive: true,\s+\.\.\.shopWhere/` in `product-search.ts`.
- `order-gate.test.mjs`, `staff-doors.test.mjs` and `public-product.test.mjs`.
- `src/lib/catalog/store-page.test.mjs` and `home-rows.test.mjs`.

Place every edit so no pinned pattern stops matching:
- **In `product-search.ts`,** the raw condition goes **after** `${shopSql}` (`WHERE is_active\n          AND ${shopSql}\n          AND blocked_at IS NULL`). The fallback's `blockedAt: null` goes **after** `...shopWhere`.
- **In `order-pricing.ts`,** `blockedAt: true` is appended at the end of the existing select, and the condition is widened in place (`!p || !p.isActive || p.blockedAt`).
- **The till refusal** is a new early `if` after the existing `isPlatformProduct` check, so the pinned staff-door assertions still match.

If a pin cannot be kept by placement alone, stop and report. Do not edit the pin.

**Interfaces:**
- **Consumes:** `NOT_BLOCKED` and `notBlockedSql` (Task 3); `ITEM_UNAVAILABLE` (shop-state.ts); `TILL_BLOCKED` (Task 1).
- **Produces, `priceOrderLines`:** its select gains `blockedAt`. `if (!p || !p.isActive || p.blockedAt) fail(409, ITEM_UNAVAILABLE)`.
- **Produces, bundles:**
  - display needs no new field: `getBundleComponents` already returns `missing: true` for a part the scope drops (`bundle.ts:74-80`), and `listShopWhere` now drops a blocked part, so `bundle.ts` does not change;
  - `priceOrderLines` has no bundle code and is not given any. The order-time gate is `deductStock`: bundle parts are expanded in `orders/route.ts` (`getBundleItemRows`, `:271`), and the bundle branch's UPDATE (`:343-357`) gains `AND blocked_at IS NULL`, so a blocked part fails with `StockRaceError` (409), as an inactive part does today.
- **Produces, the till:** the POS and add-item routes select `blockedAt` and answer 409 `TILL_BLOCKED`.
- **Produces, abandoned carts:** `parseCartItems` keeps the item `id`. Before composing, `abandoned-cart.ts` reads `prisma.product.findMany({ where: { id: { in: ids }, AND: visibleWhere(scope) }, select: { id: true } })` and keeps only the lines that come back, so a blocked product and a banned or hidden shop's product are both dropped. An empty result sends nothing.
- **Produces, inserts:** each product insert calls `applyBlocks` in its own transaction, so a re-imported `DZ-<itemId>` of a blocked, deleted house product is blocked at once.

- [ ] **Step 1: Write the failing tests.**

```js
// blacklist-source.test.mjs, second part
test('every product query in src and scripts is filtered or counted', () => {
  // walk src/ and scripts/ (skip node_modules, .next, *.test.mjs, docs); strip comments.
  // Per QUERY, not per file: find each /\b(prisma|tx|db)\.product\.(find\w*|count|aggregate|groupBy)\(/ call and take its
  // argument up to the matching ')' (a small bracket counter that skips strings and template literals); find each
  // template literal or string that contains FROM products / JOIN products and take the whole literal.
  // A query is filtered if its own text matches
  // /\b(listWhere|listShopWhere|visibleWhere|pageWhere|orderableWhere|listSql|visibleSql|NOT_BLOCKED|notBlockedSql)\b|blocked_at IS NULL|blockedAt: null/
  // or it selects `blockedAt: true` and the result variable is passed to canOpen/callerCanOpen in the same function (gate lookups).
  // Count the unfiltered queries per file and compare with ALLOWED: { [file]: { unfiltered: n, reason } } (or a prefix rule).
  // A file with unfiltered queries and no entry fails; a count that differs from the entry, up or down, fails.
  // Every ALLOWED key must still exist.
})
test('every read of products through a relation is filtered or counted', () => {
  // same walk and the same per-query rule and count map, for product data reached from another model:
  // /\bproducts?: \{\s*(some|every|none|select|include|where)\b|include: \{[^}]*\bproducts?\b/
  // (wishlist items, reviews, questions, restock requests, flash or promo items, category pictures).
  // A read that only follows a product id the caller already passed through canOpen is counted in ALLOWED with that reason.
})
test('every product insert applies the blocks', () => {
  // every file containing product.create, product.createMany, product.upsert or INSERT INTO products
  // also calls applyBlocks or reconcileBlocked, or is in INSERT_ALLOWED (exact files: the seed scripts, each with its reason)
})
test('the order gate refuses a blocked line', ...)              // order-pricing.ts contains 'p.blockedAt' in the fail condition and selects blockedAt
test('stock is never taken from a blocked product', ...)        // both deductStock statements in orders/route.ts (the product branch and the bundle-part branch) contain 'blocked_at IS NULL'
test('search excludes blocked products in both branches', ...)  // product-search.ts: raw WHERE has 'blocked_at IS NULL'; fallback has 'blockedAt: null'
test('the till and add-item refuse a blocked product with a product check, not a mode check', ...)   // both files contain TILL_BLOCKED; neither imports shop-modes or names maintenance/holiday
test('the abandoned-cart reminder keeps only visible products', ...)   // abandoned-cart.ts contains visibleWhere (not only blockedAt) and parseCartItems keeps id
```

**The allow rules** are of two kinds. Neither is a glob:
- **Three prefix rules,** written as constants in the test with their reasons (every query under them is allowed, uncounted):
  - `ALLOWED_PREFIXES = { 'src/app/api/admin/': 'staff tools see blocked products', 'src/app/(admin)/': 'staff tools see blocked products', 'scripts/vendor/': 'admin command-line tools' }`.
- **Exact files in `ALLOWED`,** each with its unfiltered count and reason. The first entries are listed below. Fill each count from the walk's own report on the branch, and check by reading each counted query that it really is one of the stated kind.

This is the one exception to the Global Constraint "every allow-list names exact files", and the constraint is read with it.

**`ALLOWED` starts with these files** (counts from the walk):
- `src/lib/coupons.ts`, `order-code.ts`, `order-package.ts`, `restore-stock.ts`, `print/order-documents.ts`, `shop-day.ts` (orders already placed);
- `src/lib/bot-commands.ts` (reads by id after `searchProductIds`, which now hides blocked products, so the staff bot no longer finds them by name; accepted);
- `src/lib/daraz-admin.ts` (admin held prices);
- `src/lib/vendor/queries.ts` (the vendor's own list shows blocks);
- `src/lib/catalog/admin.ts` (admin catalog);
- `src/lib/catalog/blacklist-store.ts` (admin writes: reads products to build blocks);
- `src/app/api/products/[id]/route.ts` (the staff-only select; the bundle part list is filtered by `listShopWhere` and so is not counted);
- `src/app/(preview)/preview/products/[slug]/page.tsx` (the admin preview; decide on reading it: if it is reachable without a staff check, add `canOpen` instead of an entry);
- `scripts/daraz/store.mjs` and `scripts/daraz/plan-sync.mjs` (the sync's own rows; Task 5 pins the creation skip);
- `scripts/daraz/connections.mjs` (`refuseOnOtherShops`, a single-shop safety check);
- `scripts/daraz/catalog-lib.mjs`, `scripts/catalog/rank-refresh-lib.mjs`, `scripts/daraz/reviews-sync.mjs` and `scripts/daraz/category-art.mjs`, each with the reason "until Task 5"; Task 5 adds the predicate and removes these entries (catalog-lib keeps an entry for its own sync reads, with the count the walk then reports);
- the one-off scripts that exist on the branch: `scripts/check_variants.mjs`, `scripts/seed-products.mjs`, `scripts/import-sastogadgets.mjs`, `scripts/look/seed-look.mjs`, `scripts/look/quiet.mjs` (one-off import, seed or check tools run by staff, never serving customers).

Any other query found by the walk is changed to use the predicate, or added to `ALLOWED` with its count and reason. Write in the commit message which files went which way.

In a new test of `order-gate.test.mjs` (or the existing order-pricing test file), with a fake `prisma.product.findMany`:

```js
test('a blocked product in the cart is refused as no longer available', ...)
```

If `priceOrderLines` cannot take a fake, the case is a source test plus a Task 10 run. A bundle with a blocked part is held by the `deductStock` source test above and by the Task 10 run, not by `priceOrderLines`.

- [ ] **Step 2: Run** the two files. Expected: FAIL.
- [ ] **Step 3: Implement** the changes, and classify every file the walk reports.
- [ ] **Step 4: Run** every glob, `npx tsc --noEmit`, `npm run lint`, and the snapshot and pin. Expected: all clean.
- [ ] **Step 5: Commit** `Blacklist: the order gate, search, bundles, the till, inserts and the query pin`.

### Task 5: The Daraz jobs

**Files:**
- Create `scripts/daraz/blocks.mjs`.
- Modify `scripts/daraz/catalog-rules.mjs` (+ `catalog-rules.test.mjs`, new tests only), `scripts/daraz/catalog-lib.mjs`, `scripts/daraz/store.mjs` (`insertProduct` runs `APPLY_BLOCKS_SQL` from `blocks.mjs` for the new id inside its own transaction, so Task 4's insert test passes with no exception), `scripts/daraz/connections.mjs` (+ `connections.test.mjs`, new tests only), `scripts/daraz/reviews-sync.mjs`, `scripts/daraz/category-art.mjs` and `scripts/catalog/rank-refresh-lib.mjs`.
- Modify `scripts/daraz/catalog-read-only.test.mjs` and `read-only.test.mjs`: append `blocks.mjs` to the file lists they scan. No existing assertion changes.
- Modify `src/lib/catalog/blacklist-source.test.mjs`: remove the "until Task 5" entries of Task 4.

**Interfaces, produces:**
```js
// blocks.mjs
export const RECONCILE_BLOCKED_SQL   // [set, clear]: the same two strings as blacklist.ts (agreement test)
export const APPLY_BLOCKS_SQL        // the set statement limited to p.id = ANY($1) (agreement test with blacklist-store's)
export async function loadActiveBlocks(db)   // -> [{ id, sku, darazItemIds: string[], sellerSkus: string[], vendorId: string | null }]
                                             //    (FROM product_blocks b LEFT JOIN shops s ON s.id = b.shop_id WHERE b.lifted_at IS NULL)
export async function reconcileBlocked(db)    // runs both statements
export async function fillSellerSkus(db, fills)   // fills: [{ blockId, sellerSkus }]; UPDATE product_blocks SET seller_skus = $2 WHERE id = $1 AND cardinality(seller_skus) = 0
// catalog-rules.mjs
export function blockedSkus(mapped, blocks, itemOfSku, sellerSkusOf, vendorId)
//   -> { blocked: Set<string>, lookalike: Set<string>, fills: [{ blockId, sellerSkus }] }
//   product item id = m.sku.replace(/\D/g, ''); variant item id = itemOfSku.get(v.sku) (mapped objects carry no item ids);
//   blocked: m.sku or a variant sku is a block's sku, or an item id is in a block's darazItemIds,
//            or a SellerSku 'TW-<SkuId>' of m names 'DZ-<SkuId>' that is a block's sku (a mirror copy synced back);
//   lookalike: not blocked, and a case-folded SellerSku of m is in the sellerSkus of a block with the same vendorId (a relist);
//   fills: for each block matched by sku or item id whose sellerSkus is empty, sellerSkusOf(m)
export function sellerSkusOfRaw(raw)   // -> (m) => case-folded SellerSku values of the raw item(s) behind m (via the same item ids)
// splitConflicts: `&& !from.shopBanned` joins `movable`
```

**`catalog-lib.mjs` changes:**
- `loadOwners` selects `s.banned_at IS NOT NULL AS shop_banned` and maps it to `shopBanned`.
- `itemOfSku` (today built at `:323`, inside the write branch) is built once above the `skip` line (`:273`) from `darazIds(raw, all).variants`, and the write branch uses that one.
- `syncShopCatalog` reads `loadActiveBlocks` once and calls `blockedSkus(all, blocks, itemOfSku, sellerSkusOfRaw(raw), shop.vendorId)`.
- **Only creation is skipped.** Blocked and lookalike skus do **not** join `skip`, and `planShop` is not changed. After `planShop`, `create` drops them the way `bad` is dropped today (`:288-289`). A blocked sku with an existing row is planned like any other row: content refresh (`planContent`), prices, variants, stock and `isActive` follow Daraz as today, and the row stays hidden by `blocked_at`.
- It adds one report line per product dropped from `create`: ``  NOT COPIED  ${name}: ${NOT_COPIED_BLOCKED}`` or ``  NOT COPIED  ${name}: ${NOT_COPIED_LOOKALIKE}`` (copies of the constants, exported and agreed).
- Outside a dry run, it calls `fillSellerSkus(db, fills)` and then `reconcileBlocked(db)` after the write transaction, before `syncStock`.
- `refreshFlags`'s SQL gains `AND blocked_at IS NULL`.

**`connections.mjs` changes:**
- The shared `SELECT` (`:12-17`) gains `s.banned_at IS NOT NULL AS shop_banned, v.banned_at IS NOT NULL AS vendor_banned`; `loadConnection` maps them to `shopBanned` and `vendorBanned`.
- `syncable({ connectionStatus, shopStatus, vendorStatus, shopBanned, vendorBanned })` and `catalogCopyable` take the two flat inputs and return false when either is true (a missing value counts as false, so existing callers and tests behave as today).
- Four SQLs gain `AND s.banned_at IS NULL AND v.banned_at IS NULL`: `CATALOG_SHOPS_SQL`, `CATALOG_SHOP_BY_SLUG_SQL`, `listSyncableShops`'s (exported as `SYNCABLE_SHOPS_SQL`) and `listReauthShops`'s (exported as `REAUTH_SHOPS_SQL`).
- `HOUSE_SHOP_SQL` is unchanged.

**Other jobs:**
- `rank-refresh-lib.mjs`: the score input (`:71-74`) and the shop counts join (`:97`) gain `AND p.blocked_at IS NULL`.
- `reviews-sync.mjs`'s product query (`:53-54`) gains `AND p.blocked_at IS NULL`.
- `category-art.mjs`: `VISIBLE_PRODUCT_SQL` gains `AND p.blocked_at IS NULL AND (p.shop_id IS NULL OR (s.banned_at IS NULL AND v.banned_at IS NULL))`. A picture already taken from a now-blocked product is cleared by `blockProducts`/`banShop` (Task 2), so the next run picks again.

- [ ] **Step 1: Write the failing tests:**

```js
// catalog-rules.test.mjs
// Fixtures are raw Daraz items run through mergeFamilies/mapShop and darazIds, never hand-made mapped objects.
test('a blocked row still takes Daraz content and stays blocked', ...)   // existing row with blocked sku: planContent includes its new name; it is not in create
test('a merged family is caught when any of its Daraz items is blocked', ...)   // house raw items 111 and 222 merged; block darazItemIds ['222']; itemOfSku from darazIds -> DZ-111 in blocked
test('a product re-created under its old sku is not created', ...)       // existing [] and mapped has the blocked sku: dropped from create, reported NOT COPIED ... blocked by Bala Pasa
test('a relisted item with the same SellerSku is reported as a lookalike', ...)   // new item id, same SellerSku as a block of the same vendor -> lookalike; another vendor -> not
test('a mirror copy synced back is caught', ...)                         // raw item with SellerSku 'TW-555' and a block with sku 'DZ-555' -> blocked
test('a block without seller skus is filled from the raw answer', ...)   // fills holds the case-folded SellerSku values
test('rows are never moved out of a banned shop', ...)                    // splitConflicts with from.shopBanned true -> conflicts, not move
test('the reconcile statements agree with the website copy', ...)        // imports blocks.mjs and src/lib/catalog/blacklist.ts: deepEqual
test('the not-copied wording agrees with the website copy', ...)
// connections.test.mjs
test('a banned shop or a banned seller is neither syncable nor copyable', ...)   // flat shopBanned / vendorBanned inputs; missing -> as today
test('the four shop SQLs carry the ban condition and the house SQL does not', ...)   // CATALOG_SHOPS_SQL, CATALOG_SHOP_BY_SLUG_SQL, SYNCABLE_SHOPS_SQL, REAUTH_SHOPS_SQL; and the shared SELECT names banned_at
// source, in catalog-lib or blacklist-source
test('refreshFlags, the rank job, the reviews job and category art leave out blocked products', ...)   // category-art's VISIBLE_PRODUCT_SQL also has s.banned_at and v.banned_at
test('the catalog run reconciles and never adds blocked skus to skip', ...)   // catalog-lib calls reconcileBlocked; the skip Set's construction does not name blocked
```

- [ ] **Step 2: Run** `node --test "scripts/daraz/*.test.mjs" "scripts/catalog/*.test.mjs"`. Expected: the new tests FAIL; `house-characterization.test.mjs` and every golden test PASS.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** every glob, including `catalog-read-only.test.mjs` and `read-only.test.mjs` (they must pass), and `npx tsc --noEmit`.
- [ ] **Step 5: Commit** `Blacklist: the Daraz jobs skip blocked products and banned shops`.

### Task 6: Admin API: product blocks and the list

**Files:**
- Create `src/app/api/admin/blacklist/route.ts`, `src/app/api/admin/blacklist/products/route.ts`, `src/app/api/admin/blacklist/products/lift/route.ts`, `src/app/api/admin/blacklist/keep/route.ts` and `src/app/api/admin/blacklist/open-orders/route.ts`.
- Modify `src/lib/admin-access.ts` (`ADMIN_API` and `ADMIN_PAGES` gain `'blacklist'`).
- Modify `src/lib/vendor/emails.ts`: `sendBlacklistEmail` and `sendReviewAnswerEmail`.
- `src/app/api/products/[id]/route.ts`: DELETE of a blocked house product is allowed; the block row keeps its sku, and a later re-import is blocked at once by Task 4's `applyBlocks`. No change unless `tsc` asks.
- Test: `src/lib/catalog/blacklist-source.test.mjs` (the third part); `src/lib/admin-access` test if one exists (new test only).

**Interfaces:**
- **Consumes:** Task 1's `validateBlockInput` and `validateLiftInput`; Task 2's `blockProducts`, `liftProductBlocks` and `listBlacklist`.
- **Produces:**
  - `GET /api/admin/blacklist?tab&state&q&reason&page` → `{ rows, total, pageSize: 50 }`.
  - `POST /api/admin/blacklist/products` `{ productIds, reason, note, vendorNote?, cancelOpenOrders? }` → `{ blocked: number, skipped: { productId, why }[] }`.
  - `POST /api/admin/blacklist/products/lift` `{ blockIds, liftNote }` → `{ lifted: number }`. `liftNote` is required (Task 1).
  - `POST /api/admin/blacklist/keep` `{ kind, id, answer }` → `keepBlock`, then `sendReviewAnswerEmail` to the vendor owner. 409 "There is no open review request." when `reviewOpen` is false.
  - `GET /api/admin/blacklist/open-orders?productIds=a,b` → `{ count }` from `openOrderCount`.
  - Every handler starts with `requireRole('ADMIN')`, ends a write with `revalidatePath('/', 'layout')`, and then sends one email per vendor (house products email no one). Once piece 4 exists, the block route calls `cancelBookingsFor({ productId }, adminId)` per blocked product, and, when `cancelOpenOrders` is set, piece 4's admin cancel path for each open order holding it (see "Where this plan sits"). Before piece 4, `cancelOpenOrders` is accepted and ignored, and the dialog does not show the box.
- **Produces, the emails** (neither has a parameter for the private note):
  - `sendBlacklistEmail(to: string, m: { kind: BlacklistKind; names: string[]; reason: string; vendorNote: string | null; lifted: boolean; stillHiddenBecause?: string | null }): Promise<void>`. A block uses the spec's subjects and `vendorBlockLine`; a lift uses `liftEmail` (Task 1), with the remaining reason from `shopState` for a shop that is still not public. Up to 20 names, then "and N more".
  - `sendReviewAnswerEmail(to: string, m: { kind: BlacklistKind; names: string[]; answer: string }): Promise<void>`: `${REVIEW_KEPT_LINE} ${answer}`.

- [ ] **Step 1: Write the failing tests:**

```js
test('every blacklist route is for admins only', ...)          // each file under src/app/api/admin/blacklist contains requireRole('ADMIN'); admin-access: apiMinRole('/api/admin/blacklist/products') === 'ADMIN', pageMinRole('/admin/blacklist') === 'ADMIN'
test('every blacklist write revalidates the storefront', ...)  // each POST handler contains revalidatePath('/', 'layout')
test('no blacklist file talks to Daraz', ...)                  // no file under api/admin/blacklist, blacklist-store.ts or blacklist.ts names darazPost, /product/ or mirror-
test('the blacklist email cannot carry the private note', ...) // sendBlacklistEmail's and sendReviewAnswerEmail's parameter types have no `note` key (source)
test('keep the block answers the request and lifting answers it too', ...)   // blacklist-store: keepBlock and the lift functions write review_answered_at
```

- [ ] **Step 2: Run** the tests. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** every glob and `npx tsc --noEmit`. Then, locally, block one seed house product with `curl` as the seed admin and check:
  - `/products/<slug>` answers 404;
  - `/api/products/cart-flags` lists it as missing;
  - the admin products list still shows it.

  Then lift it and check all three are back.
- [ ] **Step 5: Commit** `Blacklist: admin API for products and the list`.

### Task 7: Shop bans, seller bans, and every write that must respect them

**Files:**
- Create `src/app/api/admin/blacklist/shops/route.ts`, `shops/[banId]/lift/route.ts`, `sellers/route.ts` and `sellers/[banId]/lift/route.ts`.
- Modify:
  - `src/app/api/admin/vendors/[id]/route.ts` (`src/lib/vendor/admin-rules.ts` is not changed);
  - `src/lib/catalog/shop-state.ts`: `catalogDeleteRefusal` gains a `banned` input and returns `LIFT_BAN_FIRST`'s wording for a banned shop (a copy of the constant, agreed in a test), so `deleteArchivedCatalog` never frees a banned shop's skus;
  - `src/lib/vendor/access.ts` (+ `access.test.mjs`, new tests only), `src/lib/vendor/context.ts` and `src/lib/vendor/queries.ts`;
  - `src/app/api/vendor/shops/route.ts` and every route under `src/app/api/vendor/shops/[shopId]/`.

**Interfaces:**
- **Consumes:** Task 2's `banShop`, `liftShopBan`, `banSeller` and `liftSellerBan`; Task 1's sentences.
- **Produces, the admin routes:**
  - `POST /api/admin/blacklist/shops` `{ shopId, reason, note, vendorNote?, confirmName }`. It checks `typedNameMatches(confirmName, shop.name)` (400 "Type the shop's name to confirm.") and `banRefusal` (409).
  - `POST /api/admin/blacklist/sellers` `{ vendorId, ... confirmName, ownerProfileIds? }` checks the vendor's name the same way, then `sellerBanRefusal` (a SUSPENDED vendor is accepted). `GET /api/admin/blacklist/sellers?vendorId=` returns the dialog's data: the owner profiles (name only) and `matchingVendors`.
  - The lift routes take `{ liftNote }`, required (Task 1).
  - All of them: `requireRole('ADMIN')`, `stampPublicSinceQuietly()`, `revalidatePath('/', 'layout')`, `sendBlacklistEmail`.
  - Once piece 4 exists, the ban routes call `cancelShopOrders(shopId, adminId)` and `cancelBookingsFor({ shopId }, adminId)` per shop.
- **`admin-rules.ts`:** `nextStatus` is **unchanged** (`nextStatus(vendor: { status; isPlatform }, action)` returning a status or null; its callers and `admin-rules.test.mjs` stay as they are). The route calls Task 1's `banActionRefusal(vendor, action)` first and answers 409 with its sentence; only then `nextStatus`.
- **A SUSPENDED and banned vendor can read its panel.** Three places gate on ACTIVE today, and all three change together:
  - `requireVendor` (`src/lib/vendor/context.ts:63`): the status check becomes `!vendorMayEnter({ status, bannedAt })` (Task 1);
  - `access.ts:84` (`const active = vendor.status === 'ACTIVE'`, which empties `shopsWith`): `active` becomes `vendorMayEnter(vendor)`. The banned-vendor rule below still limits every shop to `VIEW_ABILITIES`;
  - `VendorShell.tsx:113` (the suspended screen): the seller ban card is checked first, so a banned vendor sees the ban card and its read-only pages instead of the suspended screen.

  Its shops stay hidden and its jobs stay off (`syncable` still needs ACTIVE). A lift leaves it SUSPENDED, and the suspended screen comes back.
- **Produces, the admin vendor route:**
  - the `shopStatus`, `catalog`, `appearance` and `deleteCatalog` branches answer 409 `LIFT_BAN_FIRST` for a banned shop;
  - the `approve` branch runs `isIdentityBlocked` on the vendor's phone, email and PAN and its owner profiles' email and phone, and on a hit answers 409 `IDENTITY_MATCH_ADMIN`;
  - its GET returns `bannedAt` and the active ban (reason, note, vendorNote, createdAt, createdBy name) per shop and for the vendor.
- **Produces, `access.ts`:**
  - `VendorInput` gains `bannedAt?: Date | null`, and each shop gains `bannedAt?: Date | null`.
  - `VendorAccess` gains `vendorBanned: boolean` and `bannedShopIds: string[]`.
  - `VIEW_ABILITIES = new Set(['orders.view', 'synclog.view', 'catalog.view'])`.
  - `can(ability, shopId)`:
    - vendor banned → vendor-wide abilities are false, and shop abilities are true only for `VIEW_ABILITIES`;
    - shop banned → for that shop, only `VIEW_ABILITIES`;
    - `shopsWith` follows the same rule.
  - Banned shops stay in `shopIds`, so the panel can show them.
- **Produces, `context.ts`:** `accessForProfile` reads `banned_at` for the vendor and its shops.
- **Produces, `queries.ts`:**
  - `updateShop` (`:158`, `where: { id, vendorId, bannedAt: null }`), `setShopStatus`, the appearance and image writes, and the price rule write each add `bannedAt: null` to their `where` (or `AND banned_at IS NULL` in raw SQL). No row updated means 403 `SHOP_BANNED_VENDOR`.
  - `removeShop` (`:253-272`) becomes an interactive `prisma.$transaction(async tx => …)`: first `UPDATE shops SET status = 'ARCHIVED' WHERE id = $1 AND vendor_id = $2 AND banned_at IS NULL`; if no row was updated it returns 403 `SHOP_BANNED_VENDOR` before touching `daraz_connections`. The connection statement itself also carries `AND EXISTS (SELECT 1 FROM shops WHERE id = $1 AND banned_at IS NULL)`. The delete branch's `shop.deleteMany` gains `bannedAt: null`.
  - `createShop` (`prisma.shop.create`, no `WHERE`) refuses while `access.vendorBanned` (the ability already does), and runs the insert in a transaction that first does `SELECT 1 FROM vendors WHERE id = $1 AND banned_at IS NULL FOR UPDATE`; no row means 403.
  - If the modes plan is built: `saveHoliday`, `endHolidayNow` and `setMaintenance` get the same condition.

- [ ] **Step 1: Write the failing tests:**

```js
// access.test.mjs
test('a banned shop is view-only for its owner', ...)          // can('shop.edit', banned) false; can('orders.view', banned) true; another shop of the vendor unaffected
test('a banned seller keeps view abilities and loses every vendor-wide one', ...)   // can('shops.manage') false; can('team.manage') false; can('catalog.view', s1) true
test('a banned shop is still listed so the panel can show the ban', ...)
// blacklist-source.test.mjs, fourth part (banActionRefusal itself is tested in Task 1; admin-rules.test.mjs is not touched)
test('the admin vendor route checks the seller ban before nextStatus', ...)   // the action branch calls banActionRefusal before nextStatus
test('approve checks blocked identities', ...)                // the approve branch calls isIdentityBlocked and names IDENTITY_MATCH_ADMIN
test('requireVendor lets a banned suspended vendor in', ...)  // context.ts and access.ts use vendorMayEnter; VendorShell checks the ban before the SUSPENDED screen
// access.test.mjs (new): a SUSPENDED and banned vendor gets view abilities only; a SUSPENDED unbanned vendor gets none, as today
test('every vendor write to a shop carries the ban in its where', ...)   // updateShop, setShopStatus, removeShop (both branches), appearance, image, price rule bodies contain bannedAt: null or banned_at IS NULL; createShop locks the vendor row with banned_at IS NULL
test('no connection is disconnected while its shop is banned', ...)   // every darazConnection write or SQL that sets DISCONNECTED in src/ carries the banned_at IS NULL condition
test('the admin vendor route refuses shop changes on a banned shop', ...)   // the four branches reference LIFT_BAN_FIRST
test('no ban code disconnects a Daraz connection', ...)       // blacklist-store.ts and the ban routes never contain 'DISCONNECTED' or clear tokens
test('the seller ban never writes vendor status', ...)        // blacklist-store.ts contains no 'SUSPENDED' and no `status:` on vendor updates
```

- [ ] **Step 2: Run** the tests. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** every glob, `npx tsc --noEmit` and `npm run lint`. Then, locally on the seed shop:
  - ban it and check that its store page answers 404;
  - as the seed owner, check that pause, appearance and delete each answer 403 with the sentence;
  - check that `node scripts/daraz/catalog-sync.mjs --shop <seed> --fixture <its fixture>` reports the shop as not copyable;
  - lift the ban and check all of it is back.

  Then seller-ban the seed vendor, check that its shops are all banned and the panel opens read-only, and lift it. Suspend the seed vendor, seller-ban it directly (no reinstate), check that its store page 404s throughout and its panel opens read-only with the reason; lift it and check it is still SUSPENDED.
- [ ] **Step 5: Commit** `Blacklist: shop and seller bans, and the writes that respect them`.

### Task 8: Identity checks and Ask for a review

**Files:**
- Modify `src/lib/vendor/apply.ts` (`submitApplication`, `markSubmittedIfVerified`), `src/lib/vendor/team.ts` (invite accept), `src/lib/vendor/queries.ts` (`updateAccount`, `listProducts`) and `src/lib/vendor/catalog-view.ts` (`PRODUCT_STATES` gains `blocked`; the summary counts blocked products; `REASONS` gains copies of `NOT_COPIED_BLOCKED` and `NOT_COPIED_LOOKALIKE`, agreed with `blacklist.ts` in a test).
- Modify `src/lib/vendor/emails.ts`: `notifyAdminsOfReview`.
- Create `src/app/api/vendor/blacklist/review/route.ts`.
- Test: `src/lib/vendor/catalog-view.test.mjs` (new tests only), `blacklist-source.test.mjs` (the fifth part).

**Interfaces:**
- **Consumes:** `identitiesOf` and `isIdentityBlocked` (Tasks 1–2); `requestReview` (Task 2); `pushToStaff` (`src/lib/push.ts`).
- **Produces, the identity checks:**
  - `submitApplication` builds the candidates from the application's phone, email and PAN and the profile's email and phone. A hit answers 403 `IDENTITY_REFUSAL_APPLY`.
  - `markSubmittedIfVerified` checks the same candidates before it notifies admins. On a hit it leaves the application unsubmitted and notifies no one.
  - Invite accept checks the profile's email and phone and answers 403 `IDENTITY_REFUSAL_INVITE`.
  - `updateAccount` accepts only contact name, phone and email (the PAN is admin-approved and not editable, `queries.ts:524-525`). It checks the new phone and email and answers 403 `IDENTITY_REFUSAL_ACCOUNT`.
- **Produces, `listProducts`:**
  - accepts `state: 'blocked'` (`blockedAt: { not: null }`);
  - each row gains `blocked: { blockId, reason, vendorNote, since, reviewRequestedAt, reviewAnswer, reviewAnsweredAt } | null`, from the active `product_blocks` row found with `BLOCK_MATCH_SQL` (product id, sku, own item id or a variant's item id: the reconcile's match), so a row blocked through its sku or family still shows its block; one raw query over the page's ids, not one per row;
  - it selects no `note`;
  - the existing `visible`/`hidden` states add `blockedAt: null`, so a blocked row is only under "Blocked".
- **Produces, the review route:** `POST /api/vendor/blacklist/review` `{ kind, ids, message }`.
  - `requireVendor` first, then 403 unless `access.isOwner`.
  - `ids`: 1..`REVIEW_BATCH_MAX` for `product`, exactly one otherwise. `message` is trimmed to 1..`REVIEW_MAX` characters.
  - It calls `requestReview(kind, ids, access.vendorId, message, new Date())`, which applies the per-entry 7 days (409 with the day when every entry is too soon) and the per-vendor `REVIEW_VENDOR_DAILY_MAX` (429 `REVIEW_DAILY_REFUSAL`).
  - Then one `notifyAdminsOfReview({ kind, names, message })` for the request, and one `pushToStaff` with "A seller asked for a blacklist review." (no names, no message).
- **Produces, the admin email:** `notifyAdminsOfReview(m: { kind: BlacklistKind; names: string[]; message: string }): Promise<void>`, sent to `ORDER_NOTIFICATION_EMAIL` as `notifyAdminsOfApplication` is; up to 20 names, then "and N more".

- [ ] **Step 1: Write the failing tests:**

```js
// catalog-view.test.mjs
test('blocked is a product state and the summary counts it apart', ...)   // summary line 'N blocked by Bala Pasa'
test('a blocked line in the catalog note groups under its own reason', ...)   // notCopied: '  NOT COPIED  Seed lamp: blocked by Bala Pasa' -> group reason 'blocked by Bala Pasa', name 'Seed lamp'
test('the not-copied reasons agree with blacklist.ts', ...)
// blacklist-source.test.mjs, fifth part
test('apply, verify, invite accept and account update check blocked identities', ...)   // each function body calls isIdentityBlocked
test('listProducts finds a block with the shared match', ...)   // queries.ts listProducts uses BLOCK_MATCH_SQL
test('the vendor side never reads the private note', ...)
//   scoped to blacklist reads only: under src/lib/vendor, src/app/api/vendor and src/components/vendor, every
//   prisma.(productBlock|shopBan|vendorBan).find* select has no `note: true`, and every SQL that reads FROM product_blocks|shop_bans|vendor_bans
//   selects no bare `note` column (b.note, note,). Sync-run notes (catalog-view failureMessage/notCopied) and sendDecisionEmail's note are not blacklist reads and are not matched.
//   The files that read blocks are listed in the test: queries.ts, the review route, /api/vendor/me, context.ts.
test('the review route starts with requireVendor and checks the owner', ...)
test('the staff ping carries no name and no message', ...)   // the pushToStaff call's text is the fixed sentence
```

- [ ] **Step 2: Run** the tests. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** every glob and `npx tsc --noEmit`. Then, locally, with the seed vendor seller-banned:
  - a new seed profile applies with the same phone written as `+977-98…`: refused with the application sentence;
  - the same email in capitals, or with a `+tag`: refused;
  - a seed application made before the ban with the same phone: the admin's approve answers 409 `IDENTITY_MATCH_ADMIN`;
  - lift the ban, then apply again: accepted.

  Remove the test application.
- [ ] **Step 5: Commit** `Blacklist: identity checks and Ask for a review`.

### Task 9: Admin and vendor screens

Load `ecommerce:ui-ux-pro-max` and `frontend-design:frontend-design` first.

**Files:**
- Create:
  - `src/app/(admin)/admin/blacklist/page.tsx`;
  - `src/components/admin/BlacklistBoard.tsx` (the tabs Products, Shops, Sellers and Identities; search; the state and reason filters; Lift);
  - `src/components/admin/BlacklistDialog.tsx`;
  - `src/components/vendor/BlacklistCard.tsx` (the ban or block line and "Ask for a review" with its 500-character box).
- Modify:
  - `src/components/admin/admin-nav-items.ts` ("Blacklist", ADMIN, beside Vendors);
  - `src/app/(admin)/admin/products/page.tsx`;
  - the house product edit page (the block strip and Lift);
  - `src/components/admin/VendorDetail.tsx`;
  - `src/components/vendor/ProductsBoard.tsx`, `src/components/vendor/VendorShell.tsx` and `src/components/vendor/ui.tsx` (the `danger` tone and the "Banned" chip);
  - `src/app/(vendor)/vendor/shops/[shopId]/page.tsx` and the vendor shops list.

**Interfaces:**
- **Consumes:** every route of Tasks 6–8; `PRODUCT_REASONS`, `SHOP_REASONS` and `vendorBlockLine` (Task 1).
- **Produces, `BlacklistDialog`:**
  ```ts
  BlacklistDialog(props: { kind: BlacklistKind; targets: { id: string; name: string }[]; confirmName?: string; onDone(): void; onClose(): void })
  ```
  - a reason `<select>`, the private note (counter `n/500`) and the vendor message (counter `n/300`);
  - the preview "The vendor will read: <vendorBlockLine>" ("No vendor is told" for house products);
  - for products: "N open orders contain this product" (from `/api/admin/blacklist/open-orders`), and, once piece 4's admin cancel exists, a "Cancel the open orders" checkbox for prohibited, unsafe and counterfeit;
  - for a seller: the owner profiles whose email and phone will be blocked, each with a checkbox (on by default), and "N other sellers share these details" with links;
  - a name field for a shop or a seller;
  - the submit button reads "Blacklist N products", "Ban shop" or "Ban seller", and is disabled until the input is valid by `validateBlockInput`.
- **`LiftDialog`** (in `BlacklistBoard.tsx`): a required note with counter `n/500`, disabled until `validateLiftInput` passes; and **"Keep the block"** on an open request: an answer box, counter `n/500`.
- **Blacklist rows** show the review message and answer, the lift and its note, and "Listing changed on Daraz since the block" when the product's `content_hash` differs from the block's.
- **Products page** (`/admin/products`, a MANAGER page; the server page passes the caller's role to the client board):
  - `selectable` allows every row;
  - for ADMIN only, the bulk bar gains "Blacklist (N)", and "Lift (N)" when every selected row is blocked;
  - "Delete" posts only platform ids and shows "N seller products skipped";
  - the status filter gains `blocked`, and a blocked row shows the chip "Blacklisted" and the reason label (every role);
  - the admin `GET /api/products?admin=true` returns `blockedAt` and the block's reason (add them to its select; never the note).
- **The house product edit page:** the block strip shows the chip and reason label to every role; the private note and Lift only to ADMIN.
- **VendorDetail:**
  - on each shop card, "Ban this shop", or when banned the red ban block (reason label, note, vendor message, who and when) with "Lift ban";
  - pause, catalog and delete are hidden on a banned card;
  - in the header, "Ban this seller" or "Lift seller ban";
  - neither ban button exists for the platform vendor.
- **Vendor panel:**
  - the shop page of a banned shop shows `BlacklistCard` (`vendorBlockLine('shop', …)` alone, no second title) and no write controls;
  - `ProductsBoard` gains the "Blocked" filter, `BlacklistCard` inline on blocked rows (`vendorBlockLine('product', …)`), and a select box on blocked rows with "Ask for a review (N)";
  - `VendorShell` shows the seller ban card (`vendorBlockLine('seller', …)` alone, no extra title) above every page while `vendorBanned`;
  - every `BlacklistCard` shows the last review answer when there is one;
  - `/api/vendor/me` returns `vendorBan: { banId, reason, vendorNote, since, reviewRequestedAt, reviewAnswer, reviewAnsweredAt } | null`, never `note`.

- [ ] **Step 1: Write the failing source tests** in `src/lib/vendor/pages-source.test.mjs` (new tests only) and `blacklist-source.test.mjs`:

```js
test('the admin nav shows Blacklist to admins only', ...)
test('the products bulk bar can blacklist seller products and delete only platform ones', ...)
test('Blacklist, Lift and the private note are shown to admins only', ...)   // in the products board and the product edit page, each is inside a role === 'ADMIN' (or hasRole(role, 'ADMIN')) check
test('every vendor card uses the kind line alone', ...)       // BlacklistCard and VendorShell call vendorBlockLine and render no other ban title
test('a banned shop card hides pause, catalog and delete', ...)
test('the vendor panel renders the ban card on a banned shop and in the shell', ...)
test('vendor me never returns the private note', ...)
```

- [ ] **Step 2: Run** the tests. Expected: FAIL.
- [ ] **Step 3: Implement** the screens.
- [ ] **Step 4: Run** every glob, `npx tsc --noEmit` and `npm run lint`. Then check by hand at 360px and 1280px, in the light and dark admin themes:
  - the blacklist page, the dialog for each kind, the products bulk bar and the VendorDetail cards;
  - as the seed owner, the shop ban card, the blocked product row and the seller ban shell, with a review request sent and its repeat refused with the day.

  At both widths nothing scrolls sideways, every control is at least 44px and no text is under 12px.
- [ ] **Step 5: Commit** `Blacklist: admin and vendor screens`.

### Task 10: Proof on seeds, and the deployment note

**Files:**
- Create `docs/admin-blacklist-deploy.md`.
- Modify `scripts/vendor/isolation-check.mjs`:
  - vendor A cannot request a review on B's block (404);
  - `GET /api/vendor/products` for A never contains a `note` key;
  - `/api/admin/blacklist` answers 403 to a MANAGER;
  - a MANAGER's `/admin/products` HTML has no `Blacklist (` button and no private note;
  - a vendor's sixth review request in a day answers 429 with `REVIEW_DAILY_REFUSAL`.

- [ ] **Step 1: Run the fixture proof** on a local production build (`npm run build`, `npm run start`, local database), only while no other workflow uses this checkout's `.next`. It makes no Daraz call. Record each result in the deploy note:
  1. Run the seed shop's fixture sync once.
  2. Block one of its products. Run the fixture again: it stays blocked, and the report has `NOT COPIED … blocked by Bala Pasa`.
  3. Delete that product row with SQL on the local database. Run again: it is not created.
  4. Lift the block. Run again: it is created and visible.
  4a. Block a house product, delete its row, and import the same `DZ-<itemId>` row through the admin CSV import: the new row has `blocked_at` set at once and its page 404s.
  4b. Block a seed vendor product, change its name in the fixture, run again: the row's name changes, `blocked_at` stays set, and the blacklist page shows "Listing changed on Daraz since the block".
  4c. Give the fixture a relist of the blocked item (new item id, same `SellerSku`): it is not created and the report says `looks like a blocked item`.
  4d. A seed bundle with a blocked part: the order POST fails 409 at `deductStock`.
  5. Block a merged house family by one variant's item. Run `daily-sync.mjs` against its fixture or dry run if one exists. If none exists, record that and rely on the Task 5 test.
  6. Ban the seed shop. Check:
     - its store page 404s;
     - the name search and `/shops` leave it out;
     - the sitemap and the feed have none of its products;
     - cart-flags reports its product missing;
     - a POST to `/api/orders` with it fails with `ITEM_UNAVAILABLE` (after `quiet.mjs park`, with the seed customer, then `restore`);
     - the rank job's `product_count` drops.
  7. Lift the ban: all of it returns.
- [ ] **Step 2: Run** every glob, `npx tsc --noEmit`, `npm run lint`, the storefront snapshot and HTML pin with no blacklist rows (clean), and the isolation check. The passing counts are higher than those recorded in Task 1.
- [ ] **Step 3: Write the deploy note.** It covers:
  - the branch decision line;
  - the schema preview output;
  - that `prisma db push` adds four tables and three columns;
  - that no cron changes;
  - that Daraz is never written;
  - how to block, ban and lift;
  - what the vendor sees;
  - the hand-offs below, for the modes plan and piece 4.

  Do not push to `master`.
- [ ] **Step 4: Commit** `Blacklist: proof on seeds and the deployment note`.

---

## Hand-offs

**Piece 4 (`2026-11-30-vendor-selling`)**, when it is rebased onto this branch:
- **Task 33 is dropped.** No `takenDownAt`, no `sellerProductPatch { takenDown }` and no "Hidden by the platform". Its sponsored refund moves into this plan's product block route as one call, `cancelBookingsFor({ productId }, adminId)` (the ban routes call it with `{ shopId }` and `{ vendorId }`), added in piece 4's Task 30/31 commit. `products.blocked_at`, `shops.banned_at`, `vendors.banned_at` and the tables `product_blocks`, `shop_bans`, `vendor_bans`, `blocked_identities` join `REQUIRED_SCHEMA`.
- **Task 2:** its rule "Every later task that edits `schema.prisma` adds its tables and columns to this list in the same commit (Tasks 19, 28, 30, 33)" is rewritten to name Tasks 19, 28 and 30, plus this plan's columns and tables in place of Task 33, and its test's list of tables gains the four blacklist tables.
- **Task 14** adds `cancelShopOrders(shopId, adminId)` beside `suspendVendorOrders`. It cancels NEW, ACCEPTED and PACKED website orders as admin cancellations; HANDED_OVER orders keep being followed. The shop ban and seller ban routes call it. Its admin cancel path is also what the product block route calls, per order, when "Cancel the open orders" is ticked (spec owner question 13).
- **Task 5** keeps the ban as the first hidden check in `shopState`. `vendorOrderShopIds` drops banned shops by construction.
- **The vendor package stock statement** (`shop_id = <that shop>`) gains `AND blocked_at IS NULL`. `blacklist-source.test.mjs` classifies it.
- **Task 11** keeps the banned-shop view-only rule in `access.ts`.
- **Task 27** leaves banned shops out of scoring while banned.
- A banned seller keeps read-only credit access and may request a withdrawal. Under a seller ban with reason `fraud` or `customer-harm`, the request is accepted but held for an admin decision until every order of the vendor is closed and its return window has passed (spec owner question 14); piece 4's withdrawal task takes this in.

**Shop and site modes (`2026-11-30-shop-site-modes`)**, if it is built after this plan:
- Task 7: the ban stays first in `shopState`; its new closed reasons come after the hidden check.
- Task 8: the scope SQL keeps the `banned` column beside the mode columns.
- Task 9: every vendor mode write adds `AND banned_at IS NULL`. The source test of this plan's Task 7 is extended to those functions.
- Task 10: the `VendorDetail` shop card shows no mode controls on a banned shop.
- Task 11: nothing changes.
- Its staff-doors pin ("no mode check at the till") stays true: the till's blacklist refusal is a product check.

**Piece 5 (`2026-11-30-ai-features`):**
- Every AI reader of products takes the scope filters, and so excludes blocked products. Its Global Constraints gain this line.
- `PRODUCT` and `SHOP_NAME` flags link to a block or ban by id.
- The vendor's "Ask for a review" for a blocked listing is this plan's button.
- `MODERATION_WORDS` flags are the keyword rules this plan left out.
