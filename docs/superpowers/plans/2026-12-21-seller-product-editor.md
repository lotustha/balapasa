# Seller Product Editor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A seller whose shop has `products.edit` switched on can add, edit, hide and delete their own products in the vendor panel; a new product, or a change to what customers read, waits for staff review unless the shop has `products.autopublish`.

**Architecture:** Three additive columns groups on `products`: `master` (who owns the row: the Daraz copy or the seller), `review_state` with its note and time, and `pending_edit` (a content change waiting for review while the approved version stays live). The Daraz copy job's scope gains `master = 'DARAZ'`. `review_state IS NULL` joins `blocked_at IS NULL` in the one family of storefront filters, so a product waiting for review is hidden everywhere a blacklisted one is. A pure rules file validates and whitelists the seller's input; vendor routes write through it; a staff queue approves or rejects.

**Tech Stack:** Next.js 16 App Router, React 19, Prisma 7 (`prisma db push`, additive), Postgres, node:test.

**Spec:** `docs/superpowers/specs/2026-12-21-seller-platform-design.md` (piece 3). Built on piece 1 (`docs/superpowers/plans/2026-12-21-shop-feature-switches.md`): `requireShopFeature`, `shopFeatures`, `FEATURES`.

## Global Constraints

- Read `node_modules/next/dist/docs/` before writing Next.js code (AGENTS.md). `params` is a Promise.
- Schema changes are additive only; the deploy runs `prisma db push --accept-data-loss` without asking, so nothing is renamed, retyped or dropped. New columns go in `REQUIRED_SCHEMA` (`scripts/vendor/selling-setup-plan.mjs`).
- `products.master` is exactly `'DARAZ'` or `'SITE'`. Column default `'DARAZ'`. A row is `DARAZ` when its SKU starts with `DZ-` or it has a `daraz_item_id`; every other row is `SITE`.
- `products.review_state` is exactly `NULL` (approved, or never needed review), `'PENDING'` or `'REJECTED'`. Every existing row stays `NULL`. The Daraz copy job never writes it.
- A product whose `review_state` is not `NULL` is treated everywhere exactly as a product whose `blocked_at` is set: not listed, not opened, not searched, not in feeds or the sitemap, not ranked, not counted, not orderable.
- The seller can never set, through any route in this piece: `shopId` (it comes from the gate), `master`, `reviewState`, `isFeatured`, `featuredByAdmin`, `isNew`, `isDealOfTheDay`, `costPrice`, `supplierId`, `kind`, `planId`, bundle components, `boughtTogetherIds`, `rating`, `reviewCount`, `rankScore`, `blockedAt`, `darazItemId`, `darazCategoryId`, `priceRule`, `priceRuleValue`, `aiFaqJson`, `freeDelivery`, `isTaxable`, `slug`, `sku`. The rules file builds the write from a whitelist; it never spreads the body.
- Every write route in this piece runs, in this order: `requireVendor('catalog.edit', shopId)`, then `requireShopFeature(access, shopId, 'products.edit')`. A product of another shop, a missing product and a `DARAZ` product answer a write with 404, 404 and 409.
- Limits, exactly: name 3 to 160 characters; description up to 20,000 characters; 1 to 8 pictures; price above 0 and at most 10,000,000; sale price above 0 and below price; stock a whole number 0 to 100,000; weight 0 to 100 kg; up to 10 tags of up to 30 characters; up to 3 options and 50 variants; 500 products per shop (`shops.product_limit`, `NULL` means 500).
- A picture address must start with `/uploads/`. A video address must pass `allowedVideoAddress`.
- SKU is made by the server: `SP-` plus 10 characters. A variant's SKU is the product's SKU plus `-` and its number. The seller's own code goes in `barcode`. Nothing in this piece writes a SKU starting with `DZ-`.
- Reviewed content, exactly: `name`, `description`, `images`, `videoUrl`, `categoryId`. A change to anything else (price, sale price and dates, stock, weight, size, tags, brand, barcode, options, variants, hidden or shown) never waits.
- Staff who may review: `requireRole('MANAGER')`, the floor the admin product routes use.
- Screen copy: plain, sentence case, no em dashes. Waiting state reads `Waiting for review`. A refused one reads `Not approved` with the reviewer's note.
- Tests: pure logic in `src/lib/**` with node:test `.test.mjs` importing the `.ts` file. Full suite `node --test "src/**/*.test.mjs" "scripts/**/*.test.mjs" "tools/**/*.test.mjs"`, then `npx next typegen && npx tsc --noEmit` (one known error in `src/lib/chat-bot/client.ts` comes from the linked SDK and is not yours), eslint on touched files.
- Local dev server: `npx next dev --webpack`.

## Decisions in this plan that go beyond the spec's words

- The spec says the admin's product form is reused. `ProductForm.tsx` is 1,776 lines, posts admin-only fields and calls ten `/api/admin/*` routes a seller cannot reach. This plan writes a smaller seller form and reuses the parts that are separate files (`VariantsEditor`, `RichTextEditor`, the picture and video pickers).
- The spec lists name, pictures and category as reviewed. Description and video are added: otherwise an approved product can be rewritten into anything.
- A reviewed change to an approved product is held in `pending_edit` and the approved version stays on sale. A product is never taken off the store because its seller fixed a typo.
- Delete is real only for a product no order names. Otherwise the answer is 409 `This product has orders. Hide it instead.`
- Not built: a preview page of a waiting product for its seller, a message to the seller when a review is decided (they see the state and the note in their list), bulk import.

## Review Focus

- A waiting product's address is opened directly, searched by exact name, added to a cart by id, and ordered through `POST /api/orders` with a hand-written body: each answers as for a product that does not exist or is unavailable.
- The Daraz copy runs on a shop that holds seller-made products: none is hidden, reactivated, repriced, re-flagged, has `track_inventory` changed, or is counted by the half-catalog guard.
- A seller sends `shopId` of another shop, `isFeatured: true`, `reviewState: null` and `master: 'DARAZ'` in the body: none is written.
- The switch is turned off while the seller has the form open: the save answers 403 with the locked sentence, and their products stay on sale.
- An approved product gets a new name while an earlier new name still waits: one `pending_edit` holds the latest of each field, and approving applies exactly what the reviewer was shown.

---

### Task 1: Columns and the kind of every existing row

**Files:**
- Modify: `prisma/schema.prisma` (model `Product`, model `Shop`)
- Modify: `scripts/vendor/selling-setup-plan.mjs`, `scripts/vendor/selling-setup.mjs`, their tests
- Modify: `scripts/daraz/store.mjs` (the product insert)
- Modify: `src/app/api/products/route.ts` (staff POST)
- Create: `docs/seller-product-editor-deploy.md`

**Interfaces:**
- Produces, on `Product`: `master String @default("DARAZ")`, `reviewState String? @map("review_state")`, `reviewNote String? @map("review_note") @db.Text`, `reviewedAt DateTime? @map("reviewed_at")`, `reviewedBy String? @map("reviewed_by")`, `submittedAt DateTime? @map("submitted_at")`, `pendingEdit Json? @map("pending_edit")`, `@@index([reviewState])`. On `Shop`: `productLimit Int? @map("product_limit")`.

- [ ] **Step 1:** Add the columns. Run `npx prisma validate`, `npx prisma generate`, then `npx prisma db push` against the local database: no data-loss question.
- [ ] **Step 2: failing tests** in the selling-setup plan test: the seven `products` columns and `shops.product_limit` are in `REQUIRED_SCHEMA`; a new planned action `site-masters` appears when the state says rows need it and not otherwise.
- [ ] **Step 3:** The action runs `UPDATE products SET master = 'SITE' WHERE master = 'DARAZ' AND sku IS DISTINCT FROM NULL AND sku NOT LIKE 'DZ-%' AND daraz_item_id IS NULL`, and the same for rows with no SKU and no `daraz_item_id`. It is safe to run on every deploy. `selling-setup.mjs` never blocks a deploy; keep that.
- [ ] **Step 4:** `store.mjs` insert names `master` with `'DARAZ'`. The staff POST sets `master: 'SITE'`. Tests: the insert's text carries the column; a source assertion holds the POST's value.
- [ ] **Step 5:** Write the deploy note: what the push adds, that the `site-masters` step follows it, and how to check (`SELECT master, count(*) FROM products GROUP BY 1`).
- [ ] **Step 6:** Full suite, typecheck, eslint. Commit `Products: who owns a row, and the review columns`.

### Task 2: The Daraz copy leaves seller-made products alone

**Files:**
- Modify: `scripts/daraz/catalog-lib.mjs` (`scopeOf`, `refreshFlags`, the stock-follow-off update, `loadOwners`)
- Modify: `scripts/daraz/blocks.mjs` only if its shop-scoped statement does not go through `scopeOf`
- Test: `scripts/daraz/catalog-lib.test.mjs`, `scripts/daraz/plan-sync.test.mjs`

**Interfaces:**
- Consumes: `products.master` from Task 1.

- [ ] **Step 1: failing tests.** With the test file's fake database: every statement the run sends that reads or writes `products` by shop carries `master = 'DARAZ'` (assert on the SQL text, the style of the existing tests near line 382). `planSync` given an existing vendor-shop row with SKU `SP-ABC` and Daraz returning nothing: `plan.deactivate` is empty. The half-catalog guard's count is taken from Daraz rows only.
- [ ] **Step 2:** `scopeOf` adds `master = 'DARAZ'` to all three scopes (keep the house shop's `sku LIKE 'DZ-%'`). Add it by name to `refreshFlags` and to the stock-follow-off `track_inventory` update wherever they do not use the scope's predicate.
- [ ] **Step 3:** Run `node scripts/daraz/catalog-sync.mjs --help` or the job's dry run against the local database if one is set up; otherwise say in the report that only the fake-database tests ran.
- [ ] **Step 4:** Full suite, eslint. Commit `Daraz copy: a seller-made product is not its to touch`.

### Task 3: A waiting product is hidden everywhere a blocked one is

**Files:**
- Modify: `src/lib/catalog/scope.ts` (`NOT_BLOCKED`, `notBlockedSql`, `callerCanOpen`), `src/lib/catalog/shop-state.ts` (`canOpen`)
- Modify: every inline reader the source test names, at least: `src/lib/product-search.ts`, `src/lib/order-pricing.ts`, `src/app/api/orders/route.ts`, `src/lib/vendor-orders/place.ts`, `src/lib/happy-hour-settle.ts`, `scripts/catalog/rank-refresh-lib.mjs`, `scripts/catalog/category-art.mjs`, `scripts/daraz/reviews-sync.mjs`, and the `select`s of every caller of `canOpen` / `callerCanOpen`
- Modify: `src/lib/catalog/blacklist-source.test.mjs`, the scope tests

**Interfaces:**
- Produces: `NOT_BLOCKED = { blockedAt: null, reviewState: null }`; `notBlockedSql` yields `blocked_at IS NULL AND review_state IS NULL` with the same alias handling; `canOpen` and `callerCanOpen` take `reviewState` beside `blockedAt` and refuse when it is set.

- [ ] **Step 1: extend the source test first.** `blacklist-source.test.mjs` passes a read that names a filter function or the literal `blocked_at IS NULL` / `blockedAt: null`. Change it so a literal only passes when the same statement also carries `review_state IS NULL` / `reviewState: null`. Run it: it must fail, and its failures are the work list.
- [ ] **Step 2: failing tests** in the scope tests: each of `listWhere`, `listShopWhere`, `visibleWhere`, `pageWhere`, `orderableWhere` carries `reviewState: null`; `canOpen({ ..., reviewState: 'PENDING' })` refuses for a customer; the staff filters (`platformProductWhere` and its raw twins) do not carry it.
- [ ] **Step 3:** Change `NOT_BLOCKED`, `notBlockedSql`, `canOpen`, `callerCanOpen`, then every reader on the work list until the source test passes. The stock `UPDATE`s of the two order paths carry `review_state IS NULL`. `order-pricing.ts` answers `ITEM_UNAVAILABLE` for a waiting product.
- [ ] **Step 4:** Do not touch the allow-listed staff readers, the Daraz copy's own reads, or `src/lib/vendor/queries.ts` (a seller must still see their waiting products).
- [ ] **Step 5:** Full suite, typecheck, eslint. Commit `Storefront: a product waiting for review is hidden like a blocked one`.

### Task 4: The rules of a seller's product

**Files:**
- Create: `src/lib/vendor/product-edit.ts` (pure, imports nothing)
- Test: `src/lib/vendor/product-edit.test.mjs`

**Interfaces:**
- Produces:
  - `PRODUCT_LIMITS` (the numbers in Global Constraints) and `REVIEWED_FIELDS = ['name','description','images','videoUrl','categoryId'] as const`.
  - `type SellerProductInput` (the whitelisted, checked shape: `name, description, images, videoUrl, categoryId, price, salePrice, salePriceStartsAt, salePriceExpiresAt, stock, weight, length, width, height, tags, brand, barcode, isActive, options, variants`).
  - `readProductInput(body: unknown, opts: { partial: boolean }): { ok: true; input: Partial<SellerProductInput> } | { ok: false; status: 400; error: string; field: string }`. Unknown keys are dropped silently; a forbidden key is dropped, never an error.
  - `planCreate(input, opts: { autopublish: boolean; now: Date }): { data: SellerProductInput & { master: 'SITE'; reviewState: 'PENDING' | null; submittedAt: Date | null } }`.
  - `planUpdate(current: { reviewState: string | null; pendingEdit: unknown } & Pick<SellerProductInput, typeof REVIEWED_FIELDS[number]>, input, opts: { autopublish: boolean; now: Date }): { direct: Partial<SellerProductInput>; pendingEdit: Record<string, unknown> | null; reviewState: 'PENDING' | 'REJECTED' | null; submittedAt: Date | null; waiting: boolean }`.
  - `planApprove(current): { apply: Partial<SellerProductInput> }` and `planReject(current): { keepLive: boolean }`.
  - `newSku(random: () => string): string`, `variantSku(sku: string, n: number): string`, `slugFor(name: string, suffix: string): string`.
  - `sellerProductState(p: { isActive: boolean; blockedAt: Date | null; reviewState: string | null; pendingEdit: unknown }): 'pending' | 'rejected' | 'blocked' | 'visible' | 'hidden'` and `hasPendingEdit(p): boolean`.

- [ ] **Step 1: failing tests**, one per rule:
  - Each limit, at its edge and one past it, names the right `field`.
  - A body carrying every forbidden key from Global Constraints: none appears in `input`.
  - A picture `https://evil.example/x.png` is refused; `/uploads/images/a.webp` passes.
  - `planCreate` with `autopublish: false` gives `reviewState: 'PENDING'` and `submittedAt: now`; with `true` gives `null`.
  - `planUpdate` on an approved product (`reviewState: null`), not autopublish, changing `price` and `name`: `direct` holds `price` only, `pendingEdit` holds `name`, `reviewState` stays `null`, `waiting` is true.
  - The same with an earlier `pendingEdit: { name: 'A' }` and a new `images`: the result holds the earlier name and the new pictures.
  - Sending a reviewed field back to its approved value removes it from `pendingEdit`; an empty `pendingEdit` becomes `null`.
  - `planUpdate` on a `PENDING` or `REJECTED` product (never approved): every field is `direct`, `reviewState` becomes `'PENDING'`, `submittedAt: now`.
  - `planUpdate` with `autopublish: true`: everything is `direct`, `pendingEdit` is `null`, `reviewState` unchanged for an approved product and `null` for a waiting one.
  - `planApprove` of a never-approved product applies nothing and clears the state; of one with a `pendingEdit` applies exactly those fields.
  - `planReject` of a never-approved product: `keepLive: false`; of one with a `pendingEdit`: `keepLive: true`.
  - `newSku` starts with `SP-`, is 13 characters, and never starts with `DZ-`.
  - `sellerProductState`: `blocked` wins over `pending`, `pending` over `hidden`.
- [ ] **Step 2:** Run them: all fail on the missing module.
- [ ] **Step 3:** Write `product-edit.ts`.
- [ ] **Step 4:** Tests pass, eslint. Commit `Seller products: what may be written and what waits`.

### Task 5: The seller's routes

**Files:**
- Modify: `src/lib/vendor/access.ts`, `src/lib/vendor/access.test.mjs` (ability `catalog.edit`: Owner and Manager, per shop, not in `VIEW_ABILITIES`)
- Create: `src/lib/vendor/product-edit-store.ts`
- Modify: `src/app/api/vendor/products/route.ts` (add `POST`), create `src/app/api/vendor/products/[id]/route.ts` (`GET`, `PATCH`, `DELETE`), create `src/app/api/vendor/categories/route.ts` (`GET`)
- Modify: `src/lib/vendor/queries.ts` (`listProducts`: `master`, the five-value state, `reviewNote`, `hasPendingEdit`), `src/lib/vendor/product-price.ts` or `price-save.mjs` (`setProductPrice` refuses a `SITE` product with 409 `Set this product's price in its editor.`)
- Test: `src/lib/vendor/product-edit-source.test.mjs`, existing tests of the files above

**Interfaces:**
- Consumes: Task 4's functions; `requireVendor`, `requireShopFeature` (`src/lib/vendor/context.ts`); `shopFeatures` (`features-store.ts`); `applyBlocks` (as the staff POST calls it); `allowedVideoAddress`, `videoColumnsFor`.
- Produces:
  - `createSellerProduct(shopId: string, input, actorId: string): Promise<{ ok: true; id: string; waiting: boolean } | { ok: false; status: 400 | 404 | 409; error: string }>`
  - `updateSellerProduct(shopId: string, productId: string, input, actorId: string)`: same result shape.
  - `deleteSellerProduct(shopId: string, productId: string)`: `{ ok: true } | { ok: false; status: 404 | 409; error: string }`.
  - `getSellerProduct(shopId: string, productId: string)`: the editable fields, options, variants, `master`, state, `reviewNote`, and `pendingEdit` merged over the approved values as `draft`.
  - `POST /api/vendor/products` body `{ shopId, ...fields }` answers `201 { id, waiting }`. `PATCH` and `DELETE` take `shopId` in the body or query; `GET /api/vendor/products/[id]?shopId=`.

- [ ] **Step 1: failing tests.** Access: Owner has sixteen abilities, Manager's list gains `catalog.edit`, Packer does not hold it, a banned shop loses it. Source test: every write handler in the two route files has `requireVendor('catalog.edit'` before `requireShopFeature(` before any store call; no route under `src/app/api/vendor/products` spreads the request body into a Prisma call; the store's create runs inside `prisma.$transaction` and calls `applyBlocks`; the store never writes a SKU from input.
- [ ] **Step 2:** Add the ability. Write the store. One transaction per write: lock the shop row (`FOR NO KEY UPDATE`, as `features-store.ts` does), count the shop's `SITE` products against the limit on create, check the category exists, write the product, options and variants, `applyBlocks`. Slug and SKU: generate, and on a unique clash (`P2002`) generate again, at most three times, then 409.
- [ ] **Step 3:** `autopublish` is read from `shopFeatures(shopId)` inside the store, never from the body.
- [ ] **Step 4:** Delete: 409 when any `order_items` row names the product; else remove what the staff DELETE removes, in one transaction.
- [ ] **Step 5:** After a write that changes what customers see, `revalidatePath('/products/<slug>')`, as the staff PATCH does.
- [ ] **Step 6:** `GET /api/vendor/categories` (`requireVendor('catalog.view')`): every category as `{ id, name, parentId }`.
- [ ] **Step 7: by hand**, on `npx next dev --webpack` with a seller account and the switch set on in the local database for one shop (insert the `shop_features` row directly; the key is not `built` until Task 8): create (201, waiting), read it back, change price (not waiting) and name, delete; the same calls for a second shop the seller does not hold (404), with the switch off (403 and the locked sentence), as a Packer (403), and on a `DZ-` product (409). Record each status in the report.
- [ ] **Step 8:** Full suite, typecheck, eslint. Commit `Seller products: create, edit, hide, delete`.

### Task 6: The review queue

**Files:**
- Modify: `src/lib/vendor/product-edit-store.ts` (or a new `src/lib/catalog/product-review-store.ts` if the file passes 300 lines)
- Create: `src/app/api/admin/product-reviews/route.ts` (`GET`), `src/app/api/admin/product-reviews/[id]/route.ts` (`POST`)
- Create: `src/components/admin/ProductReviewQueue.tsx`; modify `src/components/admin/AdminProductsBoard.tsx` (third tab `Waiting for review` with its count)
- Test: `src/lib/vendor/product-edit-source.test.mjs`, a view test if wording moves into a pure file

**Interfaces:**
- Consumes: `planApprove`, `planReject` (Task 4).
- Produces:
  - `listWaiting(): Promise<Array<{ id, name, shop: { id, name, slug }, kind: 'new' | 'edit', submittedAt, approved: Record<string, unknown> | null, proposed: Record<string, unknown> }>>`: products with `reviewState = 'PENDING'`, and approved products whose `pendingEdit` is not null.
  - `decideReview(productId: string, decision: { approve: boolean; note?: string }, actorId: string): Promise<{ ok: true } | { ok: false; status: 400 | 404 | 409; error: string }>`. Rejecting needs a note of 3 to 500 characters. Approving writes exactly the `pendingEdit` the reviewer could see: the request carries `submittedAt`, and a product resubmitted since answers 409 `This product changed. Load it again.`
  - `GET /api/admin/product-reviews` and `POST /api/admin/product-reviews/[id]` `{ approve, note?, submittedAt }`, both `requireRole('MANAGER')` first.

- [ ] **Step 1: failing tests.** Source: both handlers' first statement is the role guard; the decide function runs in one transaction; an approval runs `applyBlocks` (a newly approved name can match a blacklist rule). Rules already tested in Task 4.
- [ ] **Step 2:** Write the store functions and routes. Approving a new product: `reviewState = NULL`, `reviewedAt`, `reviewedBy`, note cleared. Approving an edit: apply `pendingEdit`, clear it. Rejecting a new product: `reviewState = 'REJECTED'` with the note. Rejecting an edit: clear `pendingEdit`, keep the note, product stays on sale. `revalidatePath` of the product after each.
- [ ] **Step 3:** The tab. Each row: shop, product name, `New product` or `Change`, when it was sent; opening it shows the proposed values, and for a change the approved value beside each changed field, pictures as pictures; `Approve` and `Not approved` with a required note.
- [ ] **Step 4: by hand** on the dev server: approve a new product and open its address as a signed-out visitor (200); reject one (still 404); approve a change and see the new name; a Staff-role account gets 403 on both routes. Check the tab at 360 and 1440 wide.
- [ ] **Step 5:** Full suite, typecheck, eslint. Commit `Products: the review queue`.

### Task 7: The seller's screens

**Files:**
- Create: `src/app/(vendor)/vendor/products/new/page.tsx`, `src/app/(vendor)/vendor/products/[id]/edit/page.tsx`, `src/components/vendor/SellerProductForm.tsx`
- Modify: the products board the vendor page renders (`ProductsBoard`), `src/components/admin/ImageUploader.tsx` and `VideoUploader.tsx` only to take the upload address as a prop that defaults to today's
- Test: `src/lib/vendor/pages-source.test.mjs`, `src/lib/vendor/panel-nav.test.mjs` if a nav entry is added (prefer none: the entry point is a button on `/vendor/products`)

**Interfaces:**
- Consumes: Task 5's routes; `POST /api/upload/image` (signed in, raw bytes, 10 MB, answers `{ url }`); the seller video route under `src/app/api/vendor/product-video/`; `shop.features` on the shop the panel already loads; `LOCKED_SENTENCE`; `sellerProductState`, `PRODUCT_LIMITS`.

- [ ] **Step 1: failing source tests.** The form's save sends only keys of `SellerProductInput` plus `shopId`; the form imports nothing from `src/app/api/admin` and fetches no `/api/admin/` address; the board shows `Add product` only when the chosen shop's `features['products.edit']` is true.
- [ ] **Step 2:** The form, top to bottom: name; pictures (up to 8, first is the cover); description; category; price and sale price with dates; stock; options and variants; weight and size; barcode, brand, tags; `Show on the store`. One primary button: `Send for review`, or `Save` when the shop has `products.autopublish` or nothing reviewed changed. Field errors come from the route's `field`.
- [ ] **Step 3:** The board: a `Made here` mark on `SITE` rows with `Edit`; `Waiting for review`, `Not approved` (with the note) and `Change waiting for review` states; Daraz rows unchanged. When the switch is off and the shop has `SITE` products, they stay listed and `Edit` shows the locked sentence.
- [ ] **Step 4: by hand** on the dev server at 360 and 1440 wide: add a product with two options and four variants and three pictures, see it waiting, approve it as staff (Task 6), open it on the store, change its price (live at once) and its name (waiting, old name still on the store). Screenshot the form and the board at both widths into the report folder.
- [ ] **Step 5:** Full suite, typecheck, eslint. Commit `Seller products: the editor and the list`.

### Task 8: Switch the two features to built

**Files:**
- Modify: `src/lib/vendor/features.ts` (`products.edit` and `products.autopublish`: `built: true`, each with the `href` `toolRows` uses), `scripts/vendor/features.mjs` only if a job key changes
- Modify: `docs/seller-product-editor-deploy.md`
- Test: `src/lib/vendor/features.test.mjs`, `features-view.test.mjs`, `features-source.test.mjs`

- [ ] **Step 1: failing tests:** exactly two keys are built; `planChange` now lets an admin switch `products.edit` on and refuses `pos` (still unbuilt) with the same words as before; `ShopTools` renders a row for the product editor, locked when off.
- [ ] **Step 2:** Set the flags. Confirm the decision recorded in piece 1's plan: the seller's tools list stays hidden on a banned shop.
- [ ] **Step 3: by hand:** as an admin on the dev server, switch `Product editor` on for a shop from the Features card, see the history row, see `Add product` appear for its seller; switch it off, see the locked sentence; switch `Publish without review` on and add a product that is on the store at once.
- [ ] **Step 4:** Finish the deploy note: the order of steps, and that every shop starts with both switches off.
- [ ] **Step 5:** Full suite, typecheck, eslint. Commit `Features: the product editor can be switched on`.

## Decisions recorded after the final review

- A seller's description is cleaned when it is saved (`cleanSellerHtml`, `scripts/daraz/clean-html.mjs`), not only when the page renders it. The rules are the same as for a Daraz description, with one change: a picture in it must be one uploaded here (`/uploads/`). A picture from another address, including `//host`, is removed. Links (http, https, mailto) stay. The review queue lists every picture and link address the description holds, under its plain text, so approving shows the reviewer everything that goes live.
- Video: the seller form takes an https YouTube or Vimeo link. It counts as reviewed content and is sent only when it differs from the one the form opened with. Uploading a video file for a product made here still needs a gated upload route for the seller, and is left for a later piece. Until then, the row's video tool stays off for a product made here, as before.
- A refused change to a product on sale keeps the reviewer's note. The seller's list and the form show it as `Change not approved`, with the note, until a save sends something new for review or a shop that publishes on its own writes reviewed content directly. Either of those clears the note.
- A seller cannot delete a product Bala Pasa has blocked. The answer is 409 `Bala Pasa has hidden this product. It cannot be deleted.` A block matches by product id, SKU or Daraz id, and a product made again gets a new SKU, so deleting it would lift the block.
- The staff create (`POST /api/products`) writes `master: 'DARAZ'` when staff type a SKU starting with `DZ-`, the same rule `SITE_MASTERS_SQL` applies to existing rows. It refuses a `DZ-` variant SKU on any other product with 400.
- `Publish without review` has no page of its own (`href: null`). Its row in the shop's tools shows On without a second `Open products` link.
- Kept as planned: variant pictures and titles, options, tags and brand are not reviewed content (Global Constraints: reviewed content is exactly name, description, images, videoUrl, categoryId). A variant picture must still be a file uploaded here. Showing them in the queue for a new product is a possible later improvement.
