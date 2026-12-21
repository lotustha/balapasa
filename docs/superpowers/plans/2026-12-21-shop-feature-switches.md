# Shop Feature Switches Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An admin can switch a named feature on or off for one shop; the server refuses a switched-off feature; the seller sees it as locked.

**Architecture:** Two additive tables (`shop_features`, `shop_feature_changes`). One pure rules file lists the keys and decides what a change does (dependencies, refusals). One store file reads and writes. One gate function for vendor routes, one SQL helper for jobs. A card on the admin's vendor page and a list on the seller's shop page.

**Tech Stack:** Next.js 16 App Router, React 19, Prisma 7 (`prisma db push`, additive), Postgres, node:test.

**Spec:** `docs/superpowers/specs/2026-12-21-seller-platform-design.md` (piece 1). This is piece 1 of 7; it ships no seller feature by itself.

## Global Constraints

- Read `node_modules/next/dist/docs/` before writing Next.js code (AGENTS.md). `params` is a Promise.
- Schema changes are additive only; the deploy runs `prisma db push` then `assign-products`.
- A shop with no row in `shop_features` behaves exactly as it does today.
- Only a profile with role `ADMIN` may change a switch (`requireRole('ADMIN')`), on the website and through the owner app's routes.
- A banned (`bannedAt` set) or `ARCHIVED` shop has no feature on, whatever the rows say.
- Keys, exactly: `daraz.clone`, `products.edit`, `products.autopublish`, `daraz.publish`, `pos`, `stock`, `books`, `site.subdomain`, `site.domain`. All `built: false` in this piece.
- Dependencies, exactly: `products.autopublish` → `products.edit`; `daraz.publish` → `products.edit`; `pos` → `products.edit`; `stock` → `products.edit`; `site.domain` → `site.subdomain`.
- Seller's locked sentence, exactly: `Not switched on for this shop. Ask Bala Pasa to turn it on.`
- Screen copy: plain, sentence case, no em dashes.
- Tests: pure logic in `src/lib/**` with node:test `.test.mjs` importing the `.ts` file. Full suite `node --test "src/**/*.test.mjs" "scripts/**/*.test.mjs" "tools/**/*.test.mjs"`, then `npx next typegen && npx tsc --noEmit`, eslint on touched files.
- Local dev server: `npx next dev --webpack`.

## Decisions recorded after the final review

- A feature counts as on only while everything it depends on is on (`effectiveFeatures`, and `neededKeys` in `scripts/vendor/features.mjs`). This is stricter than the Task 2 test in this plan, which had `pos` on with no `products.edit` row. Switching off a key that is already off still switches off dependents left on. Pieces 2 to 7 are written against this rule.
- One change is one transaction that first locks the shop's row (`FOR NO KEY UPDATE`), so two admins changing one shop go one after the other. Every row of a change, in `shop_features` and in `shop_feature_changes`, carries the same actor, note and time; a cascaded row takes the note of the change that switched it off. The steps are `changeShopFeature` in `features.ts`, tested without a database.
- `getShop` carries `features`, and every shop save answers with `getShop`, so the save answers of `PATCH /api/vendor/shops/[shopId]`, its price rule and its selling routes carry `features` too, not only the `GET`.
- The admin's card is not shown for an `ARCHIVED` shop (nor inside a banned shop's block), like the other controls there. Such a shop has no feature on. Its stored rows are kept, so they count again if the shop comes back.
- The seller's tools list is not shown on a banned shop. To confirm before the first key is set to `built: true`.
- `shop_features` and `shop_feature_changes` are in `REQUIRED_SCHEMA`; the deployment note is `docs/shop-feature-switches-deploy.md`.

## Review Focus

- An admin turns off `products.edit` while `pos` and `daraz.publish` are on: all three go off in one write, and the history shows three rows with the same actor and time.
- Two admins flip the same switch at once: one row per (shop, key) survives (unique index), and neither request answers 500.
- A key that is `built: false` is sent as `enabled: true` straight to the route (not through the screen): refused with 400, nothing written.
- A seller who is a MANAGER on shop A asks for shop B's features: 404, as `getShop` answers today, never another shop's switches.
- A shop is banned after its switches were turned on: the gate and the job helper both answer off without any row changing, and they answer on again when the ban is lifted.

---

### Task 1: The tables

**Files:**
- Modify: `prisma/schema.prisma` (after `model ShopMaintenance`, and the `Shop` relations block)

**Interfaces:**
- Produces: Prisma models `ShopFeature` (`shopFeature`) and `ShopFeatureChange` (`shopFeatureChange`).

- [ ] **Step 1: Add the models**

```prisma
model ShopFeature {
  id      String   @id @default(cuid())
  shopId  String   @map("shop_id")
  key     String
  enabled Boolean  @default(false)
  note    String?  @db.Text
  setBy   String?  @map("set_by") // profile id of the admin
  setAt   DateTime @default(now()) @map("set_at")
  pausedReason String? @map("paused_reason") // null, or 'PLAN' (piece 7). Enabled but paused counts as off.

  shop Shop @relation(fields: [shopId], references: [id], onDelete: Cascade)

  @@unique([shopId, key])
  @@map("shop_features")
}

model ShopFeatureChange {
  id        String   @id @default(cuid())
  shopId    String   @map("shop_id")
  key       String
  enabled   Boolean
  note      String?  @db.Text
  actorId   String?  @map("actor_id")
  createdAt DateTime @default(now()) @map("created_at")

  shop Shop @relation(fields: [shopId], references: [id], onDelete: Cascade)

  @@index([shopId, createdAt])
  @@map("shop_feature_changes")
}
```

Add `features ShopFeature[]` and `featureChanges ShopFeatureChange[]` to `Shop`.

- [ ] **Step 2: Verify**

Run: `npx prisma validate && npx prisma generate && npx prisma db push` (local database).
Expected: "Your database is now in sync", no data-loss warning.

- [ ] **Step 3: Commit** `Features: the two tables`

### Task 2: The rules

**Files:**
- Create: `src/lib/vendor/features.ts` (pure, imports nothing)
- Test: `src/lib/vendor/features.test.mjs`

**Interfaces:**
- Produces:
  - `type FeatureKey` (the nine keys), `type FeatureGroup = 'Catalog' | 'Daraz' | 'Selling tools' | 'Website'`
  - `FEATURES: readonly { key: FeatureKey; group: FeatureGroup; label: string; forAdmin: string; forSeller: string; dependsOn: FeatureKey | null; built: boolean }[]`
  - `isFeatureKey(v: unknown): v is FeatureKey`
  - `LOCKED_SENTENCE: string`
  - `planChange(on: ReadonlySet<FeatureKey>, key: unknown, enabled: unknown): { ok: true; writes: { key: FeatureKey; enabled: boolean }[] } | { ok: false; error: string }`
  - `effectiveFeatures(rows: { key: string; enabled: boolean; pausedReason?: string | null }[], shop: { status: string; bannedAt: Date | null }): Record<FeatureKey, boolean>`

Groups: Catalog = `products.edit`, `products.autopublish`; Daraz = `daraz.clone`, `daraz.publish`; Selling tools = `pos`, `stock`, `books`; Website = `site.subdomain`, `site.domain`.

- [ ] **Step 1: Write the failing tests**

```js
test('the list holds exactly the nine keys, none built yet', () => {
  assert.deepEqual(FEATURES.map(f => f.key).sort(), ['books', 'daraz.clone', 'daraz.publish', 'pos', 'products.autopublish', 'products.edit', 'site.domain', 'site.subdomain', 'stock'])
  assert.ok(FEATURES.every(f => f.built === false))
})
test('an unknown key and a non-boolean are refused', () => {
  assert.equal(planChange(new Set(), 'nope', true).ok, false)
  assert.equal(planChange(new Set(), 'pos', 'yes').ok, false)
})
test('a key that is not built cannot be switched on, but can be switched off', () => {
  assert.match(planChange(new Set(), 'books', true).error, /not built yet/i)
  assert.deepEqual(planChange(new Set(['books']), 'books', false), { ok: true, writes: [{ key: 'books', enabled: false }] })
})
test('switching on needs the dependency on; the refusal names it', () => {
  const r = planChange(new Set(), 'pos', true, { built: () => true })
  assert.equal(r.ok, false); assert.match(r.error, /Product editor/)
})
test('switching a dependency off switches its dependents off in the same plan', () => {
  const r = planChange(new Set(['products.edit', 'pos', 'daraz.publish', 'books']), 'products.edit', false)
  assert.deepEqual(r.writes.map(w => w.key).sort(), ['daraz.publish', 'pos', 'products.edit'])
  assert.ok(r.writes.every(w => w.enabled === false))
})
test('no change is an empty plan, not an error', () => {
  assert.deepEqual(planChange(new Set(), 'books', false), { ok: true, writes: [] })
})
test('a banned or archived shop has nothing on; an unknown stored key is ignored', () => {
  const rows = [{ key: 'pos', enabled: true }, { key: 'old.key', enabled: true }]
  assert.equal(effectiveFeatures(rows, { status: 'ACTIVE', bannedAt: null }).pos, true)
  assert.equal(effectiveFeatures(rows, { status: 'ACTIVE', bannedAt: new Date() }).pos, false)
  assert.equal(effectiveFeatures(rows, { status: 'ARCHIVED', bannedAt: null }).pos, false)
  assert.equal('old.key' in effectiveFeatures(rows, { status: 'ACTIVE', bannedAt: null }), false)
})
test('an enabled row with a paused reason counts as off', () => {
  const rows = [{ key: 'pos', enabled: true, pausedReason: 'PLAN' }]
  assert.equal(effectiveFeatures(rows, { status: 'ACTIVE', bannedAt: null }).pos, false)
})
```

`planChange` takes an optional fourth argument `{ built?: (key: FeatureKey) => boolean }` (default: the list's `built`) so the dependency rule is testable while every key is unbuilt. A `PAUSED` shop keeps its features (pausing is the seller's own act).

- [ ] **Step 2: Run** `node --test src/lib/vendor/features.test.mjs` → FAIL (module not found)
- [ ] **Step 3: Implement `features.ts`.** Labels: `products.edit` "Product editor", `products.autopublish` "Publish without review", `daraz.clone` "Clone to another Daraz shop", `daraz.publish` "Send products to Daraz", `pos` "Counter sales (POS)", `stock` "Stock control", `books` "Expenses and invoices", `site.subdomain` "Own website address", `site.domain` "Own domain". `LOCKED_SENTENCE` as in Global Constraints.
- [ ] **Step 4: Run** the test → PASS
- [ ] **Step 5: Commit** `Features: keys, dependencies and the change plan`

### Task 3: The store and the gate

**Files:**
- Create: `src/lib/vendor/features-store.ts` (`import 'server-only'`)
- Modify: `src/lib/vendor/context.ts` (add `requireShopFeature`)
- Test: `src/lib/vendor/features-source.test.mjs` (reads source text, like `pages-source.test.mjs`)

**Interfaces:**
- Consumes: Task 1 models; Task 2 `planChange`, `effectiveFeatures`, `FeatureKey`.
- Produces:
  - `shopFeatures(shopId: string): Promise<Record<FeatureKey, boolean> | null>` (null = no such shop)
  - `shopFeatureRows(shopId: string): Promise<{ key: string; enabled: boolean; note: string | null; setBy: string | null; setAt: Date }[]>`
  - `shopFeatureHistory(shopId: string, take?: number): Promise<{ key: string; enabled: boolean; note: string | null; actorName: string | null; createdAt: Date }[]>` (default 30, newest first)
  - `setShopFeature(shopId: string, input: { key: unknown; enabled: unknown; note?: unknown }, actorId: string): Promise<{ ok: true; features: Record<FeatureKey, boolean> } | { ok: false; status: 400 | 404; error: string }>`
  - in `context.ts`: `requireShopFeature(access: VendorAccess, shopId: string, key: FeatureKey): Promise<{ ok: true } | { error: Response }>`; the refusal is 403 `{ error: LOCKED_SENTENCE, feature: key, locked: true }`; a shop the caller cannot see is 404.

- [ ] **Step 1: Write the failing source test**: `context.ts` exports `requireShopFeature`; `features-store.ts` calls `planChange` and writes inside `prisma.$transaction`; no file under `src/app/api/vendor/` imports `setShopFeature`.
- [ ] **Step 2: Run** → FAIL
- [ ] **Step 3: Implement.** `setShopFeature` reads the shop's rows and plans inside one transaction, upserts each planned write on (`shopId`, `key`) and inserts one `shopFeatureChange` per write; a unique-constraint race is retried once. `note` is trimmed to 500 characters. `requireShopFeature` uses `access.shopIds`/`getShop`'s visibility rule, then `shopFeatures`.
- [ ] **Step 4: Run** the test and `npx tsc --noEmit` → PASS
- [ ] **Step 5: Commit** `Features: store and the vendor gate`

### Task 4: The job helper

**Files:**
- Create: `scripts/vendor/features.mjs`
- Test: `scripts/vendor/features.test.mjs`

**Interfaces:**
- Produces: `shopFeatureOn(db, shopId, key): Promise<boolean>` (one SQL query joining `shops`: enabled, `paused_reason IS NULL`, `banned_at IS NULL`, `status <> 'ARCHIVED'`); `JOB_FEATURE_KEYS: string[]`.

- [ ] **Step 1: Write the failing tests**: with a fake `db.query` returning no row → false, one row → true; the SQL text names `banned_at` and `ARCHIVED`; **agreement test**: every string in `JOB_FEATURE_KEYS` is a key in `src/lib/vendor/features.ts` (read as text, as `access.test.mjs` does for its twin rule).
- [ ] **Step 2: Run** → FAIL
- [ ] **Step 3: Implement** (`JOB_FEATURE_KEYS = ['daraz.clone', 'daraz.publish']`).
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** `Features: the jobs' check`

### Task 5: The admin route

**Files:**
- Create: `src/app/api/admin/shops/[shopId]/features/route.ts`
- Test: `src/lib/vendor/features-source.test.mjs` (extend)

**Interfaces:**
- Consumes: Task 3 store functions; `requireRole` from `@/lib/auth`; `body` from `@/lib/vendor/http`.
- Produces:
  - `GET` → `{ features: { key, group, label, description, dependsOn, built, enabled, pausedReason, note, setByName, setAt }[], history: [...] }`.
  - `PATCH { key, enabled, note? }` → `{ ok: true, features }` or `{ error }` with the store's status.
  - Both start with `requireRole('ADMIN')`. The middleware only holds `/api/admin/shops/*` to the STAFF floor (`src/lib/admin-access.ts`), so the route is the gate.

- [ ] **Step 1: Extend the source test**: `GET` and `PATCH` each call `requireRole('ADMIN')` before anything else; the file exports `dynamic = 'force-dynamic'`.
- [ ] **Step 2: Run** → FAIL
- [ ] **Step 3: Implement**, following `src/app/api/admin/shops/[shopId]/modes/route.ts`.
- [ ] **Step 4: Check by hand** on the dev server, signed in as an admin: `PATCH {"key":"pos","enabled":true}` → 400 "not built yet"; `PATCH {"key":"nope","enabled":true}` → 400; as a MANAGER profile → 403 on both `GET` and `PATCH`; as an admin `GET` → nine features, all off.
- [ ] **Step 5: Commit** `Features: the admin route`

### Task 6: The admin card

**Files:**
- Create: `src/components/admin/ShopFeatures.tsx` (`'use client'`)
- Modify: `src/components/admin/VendorDetail.tsx` (render `<ShopFeatures shopId={shop.id} shopName={shop.name} />` in each shop's block, after `StoreControls`)

**Interfaces:**
- Consumes: Task 5 route.

- [ ] **Step 1: Build the card.** Heading "Features". Four groups in the order Catalog, Daraz, Selling tools, Website. Each row: label, the admin description, a switch (the page's existing `Switch`), and under it "Turned on by {name}, {date}" when on. A `built: false` row is greyed, its switch disabled, with the tag "Coming". A row whose dependency is off shows "Needs {dependency label}" and is disabled. A row with a `pausedReason` shows "Paused: plan not paid" beside its switch. A "History" disclosure lists the last 30 changes ("{name} turned {label} on, {date}"). After a change, show the store's message and reload the card; a switch that turned dependents off says so ("Counter sales (POS) and Send products to Daraz were turned off too.").
- [ ] **Step 2: Check by hand** at 360 and 1440 wide in two themes: the card reads cleanly, nothing can be switched on (all "Coming"), the history is empty with "No changes yet."
- [ ] **Step 3: Run** eslint on the two files and `npx tsc --noEmit` → clean
- [ ] **Step 4: Commit** `Features: the admin's card`

### Task 7: The seller's view

**Files:**
- Modify: `src/lib/vendor/queries.ts` (`getShop` returns `features`), `src/app/(vendor)/vendor/shops/[shopId]/page.tsx`
- Create: `src/components/vendor/ShopTools.tsx`
- Test: `src/lib/vendor/features.test.mjs` (extend)

**Interfaces:**
- Consumes: Task 3 `shopFeatures`; Task 2 `FEATURES`, `LOCKED_SENTENCE`.
- Produces: `GET /api/vendor/shops/[shopId]` gains `features: Record<FeatureKey, boolean>`; pure `toolRows(features: Record<FeatureKey, boolean>): { key: FeatureKey; label: string; forSeller: string; state: 'on' | 'locked' }[]` in `features.ts`, which leaves out every `built: false` key.

- [ ] **Step 1: Write the failing test**: `toolRows` with every key unbuilt returns `[]`; with `{ built: k => k === 'pos' }` and `pos` off returns one row with state `locked`.
- [ ] **Step 2: Run** → FAIL
- [ ] **Step 3: Implement.** `ShopTools` renders nothing when `toolRows` is empty (so the seller's shop page is unchanged by this piece); otherwise a "Tools for this shop" section, locked rows showing `LOCKED_SENTENCE`.
- [ ] **Step 4: Run** the full suite, `npx next typegen && npx tsc --noEmit`, eslint on touched files → all pass. Open a seller's shop page: it looks exactly as before.
- [ ] **Step 5: Commit** `Features: the seller's tools list`

## After this plan

Nothing here is visible to sellers and nothing can be switched on, so it is safe to deploy by itself. Piece 2 (clone a Daraz shop into another) flips `daraz.clone` to `built: true` in its own change.
