# Blacklist: products, shops and sellers, for admins

Date: 2026-12-01
Status: draft, awaiting owner approval
Fits after the marketplace look's Phase A, beside or after the shop and site modes plan, and
before piece 4 (vendor selling).
The owner's request (2026-12-01): "I need option to blacklist products, or shop as well, for
full admin"

## Where this sits

Bala Pasa copies each vendor's catalog from Daraz (piece 3). Daraz is the master copy, and
vendors have no product editor here. The admin today has these levers:

| Lever | Who sets it | What it does | Why it is not a blacklist |
|---|---|---|---|
| Product `isActive = false` | The catalog sync, or staff on house products | Drops the product from lists | The sync turns it back on for anything Daraz still sells (`scripts/daraz/plan-sync.mjs:40`, `catalog-lib.mjs:340-346`, `store.mjs:37-41`). A house product's page still opens while inactive (`canOpen`, `src/lib/catalog/shop-state.ts:400-405`). Staff use it to mean "draft". |
| Out of stock | Stock count | Product stays listed, sorted last | Not a decision at all |
| Shop `PAUSED` | Vendor owner or admin | Shop closed (out of lists, page kept); Daraz order and catalog copy stop | The vendor can resume it, even after the admin set it |
| Admin hold (modes plan, not built) | Admin | Shop closed with reason `maintenance`, store page and products still shown | Visible on purpose: it is a temporary close |
| Vendor `SUSPENDED` | Admin | All of the vendor's shops hidden, panel locked with a 403, jobs stop | Reinstated in one click, with no reason, no audit trail and no identity check, so the same person can apply again under a new vendor |
| Unlisting a shop (`listed = false`) | Admin | Shop hidden | The vendor is not told why. The catalog copy continues. |

A seller's single product cannot be hidden at all today: `sellerProductPatch` accepts only
`featuredByAdmin`. Piece 3's spec lists "A way to take down a single vendor product" as still
owed (`2026-11-29-vendor-catalog-storefront-design.md:1334`). Piece 4's Task 33 plans
`Product.takenDownAt` for it. That column is keyed on the row id, covers no house product,
keeps no reason and leaves the `canOpen` leak open. **This design replaces piece 4's Task 33**
(see "Hand-offs").

The standing rule is "do as Daraz does". Daraz's Seller Center can deactivate a listing for a
policy breach ("QC rejected" or "banned product", shown to the seller with a reason). It can
also suspend or close a seller account, and a closed seller cannot simply register again with
the same identity. Daraz's own policy pages were not checked for exact wording on 2026-12-01.
The behaviour below follows that shape, and every limit is an owner question.

## Intent

Three blacklists, one meaning each:

| Blacklist | What it is for | Effect | Who can lift it |
|---|---|---|---|
| **Product block** | One product breaks the rules: prohibited, counterfeit, misleading, unsafe, a rights complaint | Gone from the storefront everywhere, as if it did not exist. The Daraz sync never brings it back. The vendor sees it marked "Blocked by Bala Pasa" with the reason. | An admin |
| **Shop ban** | A whole shop is removed from Bala Pasa | The shop and all its products are hidden everywhere. Its store page and product pages answer 404. The Daraz copy stops. The vendor sees the ban and the reason and cannot lift it, archive the shop or delete it. The shop's Daraz seller account cannot be used for another shop. | An admin |
| **Seller ban** | The person or business behind the vendor is removed | Every shop of the vendor is banned at once. The vendor panel shows the ban, read-only. The vendor's phone, email, PAN and Daraz seller ids cannot be used to apply again, to accept an invite, or as new account details. | An admin |

All three share these rules:
- a required reason, picked from a list, which is shown to the vendor;
- a required private note for the admins;
- an optional message to the vendor;
- an audit trail of who did it, when and why, and who lifted it, when and why;
- a lift action, which needs a lift note (10 to 500 characters);
- an admin list page with search and filters;
- a vendor "Ask for a review" button that notifies the admins, and an admin answer ("Keep the
  block" with a reason, or a lift) that closes the request and is shown to the vendor.

## Goals

- **One predicate.** No storefront, feed, order or job path can show or sell a blocked product
  or a banned shop because one filter was missed. Every storefront query goes through one
  predicate. A source test checks every single product query (each call and each SQL
  statement, not each file) in `src/` and `scripts/`, and fails when a new query carries no
  filter and is not on an exact-count allow map. A second source test checks that every place
  that inserts a product applies the blocks in the same transaction.
- **Blocks survive.** A product block survives a re-sync, the row being deleted and copied
  again, the product moving to another shop of the same vendor, and a house family merging
  differently. A shop ban survives anything the vendor can do in the panel.
- **Nothing changes on Daraz.** Blacklisting never calls a Daraz endpoint and never changes
  anything there.
- **No change without a blacklist.** With no blacklist entry, every page and every answer is
  exactly what it is today. Piece 3's storefront snapshot and the look's HTML pin compare
  clean.
- **Orders already placed keep working.** Order pages, printing, stock restore and refunds read
  order rows, not the storefront.
- **Plain copy.** Every sentence a vendor reads is plain and in sentence case. It names the
  category and never the private note.

## Non-goals

- **Automatic blocking by keyword, brand or category.** Piece 5's moderation (Feature 4,
  Phase C) already designs the rule-first `MODERATION_WORDS` list and the `ai_flags` queue,
  with `source = 'rule'` and the categories `prohibited-item` and `counterfeit-hint`. That
  queue flags and never hides; a person then acts through this design's controls. A keyword
  table here would be a second queue that piece 5 would have to merge. Until then the admin
  finds candidates with the admin product search (which searches seller products too) and
  blocks them in bulk. Owner question 5 offers to bring the rule part forward.
- **Deactivating anything on Daraz**, and stopping the mirror of a blocked house product to the
  second Daraz shop (owner question 4). The mirror scripts write to Daraz, and this design edits
  no file that does. The read side is covered instead: a mirror copy synced back is matched to
  its block (see "The Daraz catalog sync").
- **A threaded appeal conversation.** "Ask for a review" is one message per request (it may
  cover several blocked products), at most one every 7 days per entry and 5 per vendor per day.
  The admin answers once: "Keep the block" with a short answer, or a lift. Either answer closes
  the request, is emailed to the vendor and is kept on the row.
- **Blocking customers.** This design covers sellers only.

## Anti-goals

- **Storing the blacklist in `isActive`.** That column is shared by the sync, staff,
  `hide-vendor-products.mjs` and the house "draft" toggle. Any one of them would undo a block.
- **Storing a ban as a `ShopStatus` value.** The vendor's `setShopStatus` and the admin's
  `shopStatus` branch both overwrite status. A ban lives in its own columns, and every vendor
  write is conditional on it in the same statement.
- **Reusing `SUSPENDED` for a seller ban.** `requireVendor` answers 403 for a suspended vendor,
  so the panel could not show the reason, and "Reinstate" lifts it in one click.
- **Disconnecting a banned shop's Daraz connection or clearing its tokens.** The partial unique
  index on `daraz_connections.seller_id WHERE status <> 'DISCONNECTED'`
  (`scripts/vendor/migrate-platform.mjs:113`) is what stops the same Daraz account being
  attached to a second shop. A banned shop's connection stays `CONNECTED`. The jobs skip it
  because of the ban.
- **A ban that a missed filter undoes.** The ban is a hidden check in `shopState`, so every
  list of shops the scope builds drops the shop at once.

## Constraints

- Next.js 16.2 App Router. Read `node_modules/next/dist/docs/` before using an API
  (`AGENTS.md`). `revalidatePath` is called from route handlers only.
- Prisma 7, schema changes additive only, applied with `prisma db push`. A partial unique index
  cannot be declared there, so "one active entry" is enforced by a nullable `active_key`
  column with `@unique` (Postgres treats NULLs as distinct). A lift sets it to NULL.
- Tested logic is import-free `.ts` (type imports only), run by `node --test` from `.mjs`
  files. Scripts are `.mjs` and keep their own copy of any shared value, with an agreement
  test.
- Piece 3's pinned tests pass unedited. In particular, `canOpen` is called in
  `shop-state.test.mjs:371-381` and `staff-doors.test.mjs:40-47` with objects that have no
  `blockedAt`. So the new field is required in the TypeScript type, which lets `tsc` find
  every caller, and a missing value counts as "not blocked" at run time.
- The `ShopScope` and `ShopFacts` additions are optional fields, so existing literals compile.
  One example is `NO_SHOPS` in `src/app/(shop)/products/page.tsx`.

## Design

### Words used below

- **Blocked product**: a product with an active product block.
- **Banned shop**: a shop with an active shop ban, from a shop ban or from a seller ban.
- **Banned seller**: a vendor with an active seller ban.
- **Blocked identity**: a normalised phone, email, PAN or Daraz seller id with an active entry.
- **Platform shop**: a shop of the platform vendor. The house shop (`trendwave`) is one.

### The data

All new columns are nullable and all new tables are new. Nothing existing changes.

**Columns on existing tables:**

| Table | Column | Meaning |
|---|---|---|
| `products` | `blocked_at timestamp(3)` | Set while an active product block matches this row. It is a cache of `product_blocks`, kept in step by the admin routes, by every catalog run and by every product insert (`applyBlocks`, below). Every storefront predicate reads it. |
| `shops` | `banned_at timestamp(3)` | Set while an active shop ban names this shop |
| `vendors` | `banned_at timestamp(3)` | Set while an active seller ban names this vendor |

**`product_blocks`** (`ProductBlock`). This table is the source of truth: it survives a deleted
row.

| Column | Meaning |
|---|---|
| `id` | cuid |
| `product_id` | Relation, `onDelete: SetNull`. Null once the row is deleted. |
| `sku` | Nullable. The product's sku at block time (`DZ-<itemId>` for Daraz products), or null for a product with no sku, which then matches by `product_id` only (SQL `NULL = NULL` never matches, and the statements also say `b.sku IS NOT NULL`). Product skus are globally unique, so this key follows the Daraz item into any shop. |
| `daraz_item_ids` | `text[]`: the Daraz item ids of the product and of every variant at block time, so that a house family that merges differently is still caught |
| `seller_skus` | `text[]`, default empty: the Daraz `SellerSku` values of the item, case-folded. The admin route cannot fill it, because it makes no Daraz call and the website does not store `SellerSku`. The next catalog run fills it from the raw Daraz answer for any active block that matches by sku or item id and has none yet. A local write, never a Daraz call. It lets the sync catch a listing the seller deleted and listed again under a new item id. |
| `content_hash` | The product's `content_hash` at block time, so the admin list can say "Listing changed on Daraz since the block" |
| `shop_id`, `shop_name`, `product_name` | A snapshot for the list page, kept after a delete |
| `reason` | A product reason code (below) |
| `note` | The admin's private note, 10 to 500 characters, required |
| `vendor_note` | An optional message to the vendor, up to 300 characters |
| `active_key` | `@unique`. It equals `sku` (or `id:<productId>` for a product without a sku) while the block is active, and is null once lifted. |
| `created_by`, `created_at` | Profile id and time |
| `lifted_at`, `lifted_by`, `lift_note` | The lift; `lift_note` is required, 10 to 500 characters (a bulk product lift shares one note) |
| `review_requested_at`, `review_message` | The vendor's last "Ask for a review", up to 500 characters |
| `review_answered_at`, `review_answered_by`, `review_answer` | The admin's answer to that request: "Keep the block" with an answer of up to 500 characters shown to the vendor, or a lift (which fills these with the lift note). A request is open while `review_requested_at > coalesce(review_answered_at, 'epoch')`. |

**`shop_bans`** (`ShopBan`): `id`, `shop_id` (relation, `onDelete: SetNull`), `vendor_id`,
`shop_name`, `vendor_ban_id` (set when the ban came from a seller ban), `reason`, `note`,
`vendor_note`, `active_key` (`@unique`, equal to `shop_id` while active), `created_by`,
`created_at`, `lifted_at`, `lifted_by`, `lift_note`, `review_requested_at`, `review_message`,
`review_answered_at`, `review_answered_by`, `review_answer`.

**`vendor_bans`** (`VendorBan`): `id`, `vendor_id` (relation, `onDelete: SetNull`),
`vendor_name`, `reason`, `note`, `vendor_note`, `active_key` (`@unique`, equal to `vendor_id`
while active), `created_by`, `created_at`, `lifted_at`, `lifted_by`, `lift_note`,
`review_requested_at`, `review_message`, `review_answered_at`, `review_answered_by`,
`review_answer`.

The three relations need back-relation fields: `Product.blocks ProductBlock[]`,
`Shop.bans ShopBan[]` and `Vendor.bans VendorBan[]`. They emit three `ADD CONSTRAINT ... FOREIGN
KEY` statements, which are additive.

**`blocked_identities`** (`BlockedIdentity`):
- `id`
- `kind`: `PHONE`, `EMAIL`, `PAN` or `DARAZ_SELLER`
- `value`: normalised
- `shop_ban_id` or `vendor_ban_id`: what put it there
- `active_key`: `@unique`, `<kind>:<value>` while active
- `created_at`, `lifted_at`

There is one active row per identity. If a second ban covers an identity that is already
blocked, the existing row is kept, and the ban counts it as covered.

**Audit.** The rows themselves are the audit log. Nothing is ever deleted:
- a lift fills `lifted_*`;
- blocking the same product again creates a new row;
- the list page shows the history per product, shop and seller.

There is no separate log table.

### The reasons

Each code has one vendor-facing sentence, a constant in the pure module
`src/lib/catalog/blacklist.ts`.

**Product reasons:**

| Code | Picklist label | Sentence the vendor reads |
|---|---|---|
| `prohibited` | Prohibited item | This item is not allowed on Bala Pasa. |
| `counterfeit` | Counterfeit or copy | This item looks like a copy of a branded product. |
| `misleading` | Misleading listing | The title, pictures or price do not match the item. |
| `unsafe` | Unsafe item | This item is not safe to sell. |
| `rights` | Brand or rights complaint | The owner of a brand or design has complained about this item. |
| `other` | Other | This item breaks Bala Pasa's selling rules. |

**Shop and seller reasons** (one code list, two sentence sets):

| Code | Picklist label | Shop sentence | Seller sentence |
|---|---|---|---|
| `prohibited-items` | Prohibited items | This shop sold items that are not allowed on Bala Pasa. | Your shops sold items that are not allowed on Bala Pasa. |
| `counterfeit` | Counterfeit goods | This shop sold copies of branded products. | Your shops sold copies of branded products. |
| `fraud` | Fraud or fake orders | We found fraud or fake orders linked to this shop. | We found fraud or fake orders linked to your account. |
| `customer-harm` | Repeated customer complaints | Customers kept reporting serious problems with this shop's orders. | Customers kept reporting serious problems with your orders. |
| `rights` | Brand or rights complaints | Owners of brands or designs have complained about this shop. | Owners of brands or designs have complained about your shops. |
| `other` | Other | This shop broke Bala Pasa's selling rules. | Your account broke Bala Pasa's selling rules. |

The vendor sees one line, with a prefix per kind, then the sentence, then the `vendor_note` if
there is one:
- product: "Blocked by Bala Pasa. <product sentence>";
- shop: "Bala Pasa has banned this shop. <shop sentence>";
- seller: "Bala Pasa has closed your seller account. <seller sentence>".

The cards use this line alone, with no second title, so a card never says "closed", "blocked"
and "banned" together. The private `note` never leaves the admin pages, the admin API and the
admin emails.

### The one storefront predicate

**Products.**

`src/lib/catalog/scope.ts` gains:
- `NOT_BLOCKED: Prisma.ProductWhereInput = { blockedAt: null }`;
- `notBlockedSql(alias?)`: `(<alias>.blocked_at IS NULL)`.

They are folded into the filters every storefront reader already uses:
- `listWhere`, `listShopWhere`, `visibleWhere`, `pageWhere` and `orderableWhere` each include
  `NOT_BLOCKED`.
- `listSql` and `visibleSql` include `notBlockedSql(alias)`. Every one of their callers reads
  `products`; the source test pins that.
- `platformProductWhere`, `platformSql` and `houseSql` **do not change**. They mean "what staff
  tools may write", and staff must still see blocked house products. `houseSql` is also used on
  `price_history`.

`canOpen(scope, product)` takes `{ shopId, isActive, blockedAt }`, and returns `false` when
`blockedAt` is set, before any other rule. So a blocked house product no longer opens either.
`blockedAt` is required in the type and treated as null when missing at run time (see
Constraints).

**Staff and blocked products.**
- The product page's layout uses plain `canOpen` and is cached. A blocked product's page
  therefore answers 404 for staff too. Adding a staff bypass there would read the cookie in a
  cached layout (the modes spec's `E132` trap).
- Staff see blocked products in the admin products list, the admin edit page, and the staff
  answers of the products API (`admin=true`, and `callerCanOpen`'s staff bypass on
  `/api/products/[id]`).

**`blockedAt` stays out of public responses.**
- It never appears in a public response body or in props sent to the browser.
- The `PUBLIC_*_SELECT` constants do not change.
- A reader that needs the column for `canOpen` selects it beside the public select and removes
  it before answering.
- With no block, every answer is byte-identical to today's, and the storefront snapshot proves
  it.

**Shops.** `ShopFacts` gains `banned?: boolean`, read in `loadShopScope`'s SQL as
`s.banned_at IS NOT NULL`. In `shopState`, a banned shop is `hidden`; this is the first check,
before ARCHIVED. So `pageShopIds`, `listShopIds` and `orderShopIds` all drop it. Through those
lists the shop also drops out of:
- every product filter, `canOpen`, `blockFor` and `shopTaking`;
- `getPublicShop`, `listPublicShops` and `searchPublicShops`;
- follow and state routes, the sitemap and the feed.

Two more places need the ban:
- `buildScope`'s admin preview list (`alsoVisible`) leaves out a banned shop. The admin opens
  it through the vendor detail page instead.
- `stampPublicSince` (`src/lib/catalog/admin.ts:92-132`) reads `banned_at`, so a banned shop is
  never stamped public.

The ban comes before every closed reason, including the modes plan's admin hold, because
hidden is decided before closed.

**Where the predicate must be written by hand.** These readers do not go through a scope
filter. Each is changed, and the source test names each one:

| Reader | Change |
|---|---|
| `src/lib/order-pricing.ts` (`priceOrderLines`) | Select `blockedAt`. A blocked line fails 409 with `ITEM_UNAVAILABLE`, beside the `!isActive` check. This is the order gate. |
| `src/app/api/orders/route.ts` `deductStock` UPDATE | Add `AND blocked_at IS NULL` to the statement itself, because `platformSql` is not changed. The failure branch treats it like inactive. |
| `src/lib/product-search.ts` | The raw statement gains `AND blocked_at IS NULL` after its shop condition, and the `findMany` fallback gains `blockedAt: null` after `...shopWhere`. Both go after the existing text so piece 3's pinned patterns still match. It builds its own shop SQL from ids, so `listSql` does not reach it. |
| `src/lib/abandoned-cart.ts` | Today it renders the stored `cartJson` and reads no product. `parseCartItems` keeps the item `id`. Before the reminder it reads `prisma.product.findMany({ where: { id: { in: ids }, AND: visibleWhere(scope) }, select: { id: true } })`, which carries `NOT_BLOCKED` and drops a banned or hidden shop's products through the scope. It keeps only the lines that come back, and sends nothing when none are left. |
| Bundles (`src/lib/bundle.ts`, `src/app/api/products/[id]/route.ts:50`) | `listShopWhere` now drops a blocked part, so the bundle has a part missing. Display uses the existing `missing: true` that `getBundleComponents` already returns (`bundle.ts:74-80`), which the page and cart-flags show as "Not available". `priceOrderLines` has no bundle code. The order-time gate is `deductStock`: the bundle parts are expanded in `orders/route.ts` (`getBundleItemRows`), and the part's UPDATE, which gains `AND blocked_at IS NULL`, fails with `StockRaceError` (409). A source test pins that the bundle branch's statement carries it. |
| `scripts/daraz/category-art.mjs` (run by `daily-sync.mjs`) | Picks the public category picture from a product. `VISIBLE_PRODUCT_SQL` gains `AND p.blocked_at IS NULL AND (p.shop_id IS NULL OR (s.banned_at IS NULL AND v.banned_at IS NULL))`. `blockProducts` and `banShop` clear any `categories.image` equal to one of the blocked products' first images, so the next run picks again (the script only fills empty pictures). |
| POS and admin "add item" (`src/app/api/admin/pos/route.ts`, `src/app/api/admin/orders/[id]/items/route.ts`) | Refuse a blocked product: "This product is blacklisted and cannot be sold." This is a product check, not a shop or mode check, so the modes plan's pin "the till has no mode gate" still holds. |
| `scripts/daraz/catalog-lib.mjs` `refreshFlags` | `AND blocked_at IS NULL`, so a blocked product never wins "new" or "featured" |
| `scripts/catalog/rank-refresh-lib.mjs` (score input `:71-74`, shop counts `:97`) | Leave out blocked products. `shops.product_count` and the rating are public. |
| `scripts/daraz/reviews-sync.mjs:53-54` | Leave out blocked products, so no Daraz reads are spent on them |

**Readers that keep seeing blocked products, on purpose:**
- order rows: coupons, order code, packages, stock restore, print, shop day;
- admin tools on platform products;
- the staff WhatsApp stock command (`bot-commands.ts`) reads products by id after
  `searchProductIds`. Search now hides blocked products for every caller, so the bot no longer
  finds them by name. That is accepted: the bot is a quick stock lookup, and blocked items are not
  for sale. Its allow reason says so;
- `daraz-admin.ts` (held prices);
- the vendor's own product list, where the block is shown.

**The pin.** A new source test, `src/lib/catalog/blacklist-source.test.mjs`, works **per
query, not per file**. Many storefront files hold several product queries (the products API has
six, `[id]` seven), so a file-level check would pass a new unfiltered `findMany` added beside a
filtered one.
- It finds every `(prisma|tx|db).product.(find*|count|aggregate|groupBy)(` call and every SQL
  template that has `FROM products` or `JOIN products`, under `src/` and `scripts/`.
- For each one it takes the argument (or the template) up to its matching closing bracket, and
  requires a filter token inside it: a scope filter, `NOT_BLOCKED`, `notBlockedSql`,
  `blocked_at IS NULL`, `blockedAt: null`, or a `blockedAt: true` select whose result is passed
  to `canOpen`/`callerCanOpen` (the gate lookups).
- Unfiltered queries are counted per file and compared with an exact-count allow map, for
  example `{ 'src/app/api/products/[id]/route.ts': { unfiltered: 2, reason: 'staff-only select;
  bundle parts already filtered by listShopWhere' } }`. A count that differs, up or down, fails.
- The same per-query rule applies to product data read **through a relation** of another model
  (`include: { product }`, `products: { some … }`, and the like): wishlist items, reviews,
  questions, restock requests, promotions and category pictures.

The test has three prefix rules: `src/app/api/admin/` and `src/app/(admin)/` (staff tools), and
`scripts/vendor/` (admin command-line tools). Every other allowed reader is an exact file with
its count and reason.

**Writers.** `blocked_at` is a cache, so a product inserted after a block must get it at once,
not at the next catalog run. `applyBlocks(tx, productIds)` (in `blacklist-store.ts`; a copy in
`scripts/daraz/blocks.mjs`) is the "set" statement of `RECONCILE_BLOCKED_SQL` limited to
`p.id = ANY($1)`. It runs in the same transaction as every product insert: `POST /api/products`,
the admin CSV import (`src/app/api/admin/products/import/route.ts`, which creates a row with any
sku it is given) and `store.mjs` `insertProduct`. So deleting a blocked house product and
importing its `DZ-<itemId>` row again gives a blocked row. A second source test requires every
file that contains `product.create`, `product.createMany`, `product.upsert` or
`INSERT INTO products` to call `applyBlocks` or `reconcileBlocked`, or to be on an exact
allow-list (the seed scripts).

### The Daraz catalog sync

The sync never writes `blocked_at`, and a product block is never undone by a re-sync:

1. **Load.** `syncShopCatalog` reads the active blocks once (`id`, `sku`, `daraz_item_ids`,
   `seller_skus`, `shop_id`'s vendor), for the house shop and for vendor shops alike.
2. **Match.** `blockedSkus(mapped, blocks, itemOfSku, sellerSkusOf)` (pure, in
   `scripts/daraz/catalog-rules.mjs`) returns the sku of each mapped product that matches a block.
   The mapped objects carry no item ids, so they come from what the sync already has: a product's
   item id is `m.sku.replace(/\D/g, '')`, and a variant's is `itemOfSku.get(v.sku)`, the Map that
   `syncShopCatalog` builds from `darazIds(raw, all).variants` (moved above the `skip` line,
   `catalog-lib.mjs:273`, from inside the write branch). `sellerSkusOf(m)` gives the item's
   case-folded `SellerSku` values from the raw answer. A product matches when:
   - its sku, or any variant's sku, is a blocked sku;
   - its own item id, or any variant's, is in a block's `daraz_item_ids`;
   - one of its `SellerSku` values is in the `seller_skus` of a block of the same vendor (a
     relisted item with a new item id);
   - one of its `SellerSku` values is `TW-<SkuId>` and `DZ-<SkuId>` is a block's sku or a variant
     sku it covered (a mirror copy synced back from the second Daraz shop).

   `mapProduct`'s output does not change (the house characterization test pins it).
3. **Only creation is skipped.** A matched product **with an existing row** is synced like any
   other row: name, description, pictures, price, stock, variants and `isActive` follow Daraz as
   today. The row stays hidden by `blocked_at`, so this leaks nothing, and an admin reviewing a
   "fixed it on Daraz" request sees the corrected listing. The sync never writes `blocked_at`
   outside the reconcile. A matched product **with no row** (the row was deleted while blocked)
   is left out of `create`, the way `bad` is filtered today (`catalog-lib.mjs:288-289`), so it is
   never copied again. `planShop` and the `skip` set do not change.
4. **Fill `seller_skus`.** For an active block that matched by sku or item id and has empty
   `seller_skus`, the run writes the item's case-folded `SellerSku` values into it.
5. **Report.** Each product left out is reported as `NOT COPIED  <name>: blocked by Bala Pasa`,
   which the vendor's `notCopied()` view groups once `catalog-view.ts`'s `REASONS` gains that
   wording. A product matched only by `SellerSku` is reported as `NOT COPIED  <name>: looks like a
   blocked item`, so the admin sees relists.
6. **Reconcile.** After the write transaction, `RECONCILE_BLOCKED_SQL` runs. It is one pair of
   statements: set `blocked_at` on every product matched by an active block (on product id,
   sku, its own item id, or a variant's item id), and clear it where none matches any more. The
   match is one SQL fragment, `BLOCK_MATCH_SQL`, which the vendor's product list also uses to find
   a row's block. The same SQL text lives in the pure `blacklist.ts` and in
   `scripts/daraz/blocks.mjs`, and an agreement test holds them equal. The admin routes run it in
   their own transaction.
7. **No moves out of a banned shop.** `refreshFlags` leaves out blocked products.
   `splitConflicts` never moves rows out of a banned shop (`loadOwners` selects
   `shop_banned`). A banned shop's skus therefore stay owned by it, and because product skus
   are unique, no other shop can copy them. The partial unique index on `seller_id` also stops
   the same Daraz account being connected again elsewhere while the banned shop's connection
   stays CONNECTED.

**Which shops sync** (`scripts/daraz/connections.mjs`). The shared `SELECT` that feeds
`loadConnection` gains `s.banned_at IS NOT NULL AS shop_banned, v.banned_at IS NOT NULL AS
vendor_banned`, and `syncable` and `catalogCopyable` take flat `shopBanned` and `vendorBanned`
inputs beside `connectionStatus`, `shopStatus` and `vendorStatus`. The predicate
`s.banned_at IS NULL AND v.banned_at IS NULL` is added to four SQLs:
- `CATALOG_SHOPS_SQL`;
- `CATALOG_SHOP_BY_SLUG_SQL`. It does not check vendor status today, so without this a
  `--shop` run would copy a banned shop;
- `listSyncableShops`'s SQL, exported as `SYNCABLE_SHOPS_SQL`;
- `listReauthShops`'s SQL, exported as `REAUTH_SHOPS_SQL`, so a banned shop whose token lapses
  is not reported for re-authorisation.

The reviews job uses these SQLs too. `HOUSE_SHOP_SQL` is unchanged, because the house shop
cannot be banned. The Daraz order copy for a banned shop stops, and the vendor ships those
Daraz orders from Daraz's own Seller Center (owner question 3).

### Who may do what

- Placing and lifting a product block, a shop ban or a seller ban, and the blacklist page: **ADMIN
  only**. `blacklist` is added to `ADMIN_API` and `ADMIN_PAGES` in `src/lib/admin-access.ts`, and
  every route also calls `requireRole('ADMIN')`. MANAGER and STAFF see the "Blacklisted" chip,
  the reason label and the status filter on the admin products list and the product edit page
  (it is a read of a column), and nothing more (owner question 7). Those two pages are MANAGER
  pages, so they receive the caller's role and render the Blacklist and Lift buttons and the
  private note only for ADMIN.
- **Platform shops cannot be banned** (`banRefusal`): "The website's own shops cannot be banned.
  Block their products one by one instead." Hiding the house shop would empty the store
  (`noShop` follows it). The platform vendor cannot be seller-banned.
- House products can be blocked, by the same mechanism, so a house item that is copied from Daraz
  stays blocked across the daily sync. Staff who just want a draft keep using Active/Draft.
- Bulk: up to **200** products per request. Seller products are selectable for blocking on the
  admin products page (they are not for delete).
- A shop ban and a seller ban need the name typed back (`typedNameMatches`, as unlisting the
  house shop does today). A product block in bulk needs the count confirmed in the dialog.

### Shop ban: what happens

In one transaction:
1. Insert the `shop_bans` row and set `shops.banned_at`.
2. Insert a `DARAZ_SELLER` identity for the shop's connection `seller_id`, if it has one.
3. Then, outside the transaction:
   - `stampPublicSinceQuietly()`;
   - `revalidatePath('/', 'layout')`;
   - email the vendor owner (`sendBlacklistEmail`).

What follows from the ban:
- **Storefront.** The store page, the product pages and `/api/products/[id]` answer 404, as for
  any hidden shop (owner question 6). The shop leaves `/shops`, the name search, the sitemap, the
  feed, wishlists and follows.
- **Carts.** A cart holding its products gets the existing "no longer available" line through
  cart-flags: hidden products are reported as missing.
- **Follow rows** are kept, so a lift restores them. They are hidden by the scope.
- **The vendor.** The shop stays in the panel, read-only:
  - `access.ts` gives a banned shop only the view abilities `orders.view`, `synclog.view` and
    `catalog.view`;
  - the shop page shows a red card with the shop line ("Bala Pasa has banned this shop. <shop
    sentence> <vendor note>"), the last review answer if any, and "Ask for a review";
  - shop details (`updateShop`: name, phone, pickup address), Pause/Resume, appearance, images,
    price rule, archive and delete are refused. Each of those vendor writes carries
    `bannedAt: null` (or `AND banned_at IS NULL`) in its `WHERE`. No row updated means 403 "Bala
    Pasa has banned this shop. Contact us if you think this is a mistake."
  - `removeShop` today archives in a batched transaction that also sets the shop's Daraz
    connection to `DISCONNECTED` and clears its tokens. A ban committed between the ability check
    and the batch would leave the shop banned but its connection disconnected, which frees the
    `seller_id` from the partial unique index. So `removeShop` becomes an interactive
    transaction: `UPDATE shops SET status = 'ARCHIVED' WHERE id = $1 AND vendor_id = $2 AND
    banned_at IS NULL`, and when no row is updated it returns 403 before touching
    `daraz_connections`. The connection statement also carries `AND EXISTS (SELECT 1 FROM shops
    WHERE id = $1 AND banned_at IS NULL)`. The delete branch's `deleteMany` gains `bannedAt: null`.
    A source test checks that every `darazConnection` write to `DISCONNECTED` carries the ban
    condition.
  - `createShop` inserts with `prisma.shop.create`, which has no `WHERE`. It runs in a
    transaction that first does `SELECT 1 FROM vendors WHERE id = $1 AND banned_at IS NULL FOR
    UPDATE`, and returns 403 when no row comes back.
  - The modes plan's holiday and maintenance writes get the same condition when both exist.
- **Admin writes.** The admin's vendor route refuses `shopStatus`, `catalog` and
  `deleteCatalog` for a banned shop with 409 "Lift the ban first."
  `deleteArchivedCatalog` would free the skus, so it must not run.
- **Orders.** Before piece 4, a seller shop cannot take website orders (`not-open`), and a
  platform shop cannot be banned, so no open website order belongs to a banned shop. Piece 4 adds
  a shop-scoped cancel of open orders (see "Hand-offs").

### Seller ban: what happens

In one transaction:
1. Insert the `vendor_bans` row and set `vendors.banned_at`.
2. Ban every shop of the vendor that is not already banned, archived ones included.
   Each new `shop_bans` row carries the same reason and `vendor_ban_id`.
3. Add the identities:
   - the vendor's `phone`, `email` and `pan`;
   - every connection's `seller_id`;
   - the email and phone of the applicant profile and of each other owner profile (from
     `vendor_members` with role OWNER). The ban dialog lists these people by name with a checkbox
     each, on by default, so the admin can leave out a co-owner who had no part in the breach.
     The request carries the chosen profile ids.

   Empty values are never added, and `pan` defaults to `""`.
4. Before the admin confirms, the dialog shows other vendors (PENDING or ACTIVE) whose phone,
   email or PAN, or whose owners' email or phone, match these identities ("2 other sellers share
   these details"), with links, so the admin can reject or ban them too. A seller ban does not
   act on them by itself.

The vendor's status is **not** changed. `requireVendor` lets the members in, and `access.ts`
gives every shop only the view abilities. Vendor-wide abilities (`shops.manage`, `team.manage`,
`account.manage`) are false. `VendorShell` shows a full-width card at the top of every panel page
with the seller line ("Bala Pasa has closed your seller account. <seller sentence> <vendor
note>"), the last review answer if any, and "Ask for a review". Credit pages stay readable when
piece 4 adds them.

**A vendor that is already `SUSPENDED` can be seller-banned directly.** Asking the admin to
reinstate first would make its shops public and restart its Daraz jobs between the two clicks.
Instead the status stays `SUSPENDED`, and the three ACTIVE gates (`requireVendor` at
`src/lib/vendor/context.ts:63`, `access.ts:84`'s `active`, and `VendorShell`'s suspended screen)
let a vendor in, read-only, when it is `SUSPENDED` **and** banned, so the panel can show the
reason. Its shops stay hidden throughout (suspended and banned are both
hidden), `syncable` still needs `vendor_status = 'ACTIVE'`, so the jobs stay off, and a later lift
leaves the vendor `SUSPENDED` as it was (owner question 15).

While a seller ban stands, the admin vendor route refuses `approve`, `reject`, `suspend` and
`reinstate` with "Lift the seller ban first." `suspend` and `reinstate` would change a status the
ban has frozen. This is a separate pure check, `banActionRefusal`, called before `nextStatus`,
which does not change.

**Approving a matching vendor.** The admin `approve` branch runs `isIdentityBlocked` on the
vendor's phone, email and PAN and on its owner profiles' email and phone. On a hit it answers 409
to the admin: "These details match a blacklisted seller." This is an admin-only sentence; a
vendor-facing refusal never names a kind. It catches an application submitted or verified
before the ban, and contact details changed after submission.

Lifting a seller ban lifts:
- the shop bans it created, but not shop bans placed separately before it;
- its identities, unless another active ban also covers them. Each identity row points to the one
  ban that created it, and a lift checks the others.

### Identity checks

`normalizeIdentity(kind, value)` normalises each kind:
- `PHONE`: digits only, last 10. Fewer than 7 digits counts as empty. This is the same rule as
  `buyerKeyOf`; the copy is exported for the agreement test.
- `EMAIL`: trimmed, lower-case, and must contain `@`. A `+tag` is removed from the local part
  (`seller+2@x.com` is `seller@x.com`), and for `gmail.com` and `googlemail.com` the dots in the
  local part are removed and the domain is `gmail.com`, because those reach the same inbox.
- `PAN`: upper-case letters and digits only.
- `DARAZ_SELLER`: trimmed digits.

An empty value never matches.

| Where | What is checked | Refusal |
|---|---|---|
| `submitApplication` and `markSubmittedIfVerified` (`src/lib/vendor/apply.ts`) | The application's phone, email and PAN, and the applicant profile's email and phone | 403 "We cannot accept an application with these details. Contact us if you think this is a mistake." |
| Invite accept (`src/lib/vendor/team.ts`) | The accepting profile's email and phone | 403, same sentence with "invite" for "application" |
| `updateAccount` (`src/lib/vendor/queries.ts`) | The new phone and email (the PAN is admin-approved and not editable there) | 403 "These details cannot be used. Contact us if you think this is a mistake." |
| Admin `approve` (`src/app/api/admin/vendors/[id]/route.ts`) | The vendor's phone, email and PAN, and its owners' email and phone | 409 to the admin: "These details match a blacklisted seller." |
| `createShop` | Refused while the vendor is seller-banned (by the abilities, and the vendor row lock above) | 403 |
| The future Daraz connect step for outside sellers (not built: Phase B, waiting on Daraz) | The `seller_id` returned by Daraz | `identityHit` exists now; the connect step must call it. Recorded under "Still owed". |

Every refusal is the same for every kind, so it never says which detail matched.

### Ask for a review

The vendor owner can press "Ask for a review" on a blocked product row, a banned shop's card, or
the seller ban card. On the products list the owner can also select several blocked rows and ask
once. It opens one text box of up to 500 characters.

- `POST /api/vendor/blacklist/review` `{ kind: 'product' | 'shop' | 'seller', ids, message }`
  (`ids` is 1 to 50 product block ids for `product`, one id otherwise).
- The guard is `requireVendor`. Every entry must belong to the caller's vendor, or the answer is
  404. Owner only (`account.manage` is false under a seller ban, so the check is "is an owner"
  through the seat, not the ability).
- At most one request every **7 days** per entry: "You asked for a review on <day>. We will
  reply by email." Entries still in their 7 days are left out of a multi-product request and
  named in the answer.
- At most **5 requests per vendor per day** (counted from the three tables'
  `review_requested_at`, one request counted once): "You can ask for 5 reviews a day. Try again
  tomorrow."
- The route writes the same `review_requested_at` and `review_message` to each entry. It then
  sends one email per request through `notifyAdminsOfReview`, listing the products, to the
  `ORDER_NOTIFICATION_EMAIL` setting, and one `pushToStaff` ping. The ping never holds customer
  data or names.
- **The admin answers.** The blacklist page's "Review asked" filter shows only open requests
  (`review_requested_at > coalesce(review_answered_at, 'epoch')`), oldest first. Each has "Keep
  the block", which needs an answer of 10 to 500 characters, fills `review_answered_at`,
  `review_answered_by` and `review_answer`, and emails the vendor "We looked at your request and
  the block stays. <answer>". Lifting answers the request too. The vendor's card shows the last
  answer. So "We will reply by email" is always kept, and the rows record who refused a review,
  when and why.

### Admin UI

Every part fits the admin look (`src/components/admin`, the `globals.css` tokens), works at 360px
with 44px controls and no text under 12px, and uses plain sentence-case copy.

- **`/admin/blacklist`**, with the nav item "Blacklist" under the vendors group, ADMIN only.
  - Tabs: Products, Shops, Sellers, Identities.
  - Search by product name, sku, shop or vendor name. Filter by state (Active, Lifted, Review
    asked) and reason.
  - Each row shows the target, the reason, the note (admins see it), who and when, the review
    message and answer, the lift and its note in the history, "Listing changed on Daraz since the
    block" when the product's `content_hash` differs from the block's, "Keep the block" on an open
    request, and Lift, which opens a dialog with a required note (10 to 500 characters).
  - Page size 50.
- **Admin products page** (a MANAGER page; the caller's role is passed in):
  - a "Blacklisted" chip on blocked rows, and the status filter gains "Blacklisted" (every role);
  - every row is selectable;
  - for ADMIN only, the floating bar gains "Blacklist" (and "Lift" when every selected row is
    blocked);
  - "Delete" sends only platform ids and says how many seller rows it skipped.
- **The product edit page** for a house product shows the block's chip and reason label to every
  role, and the private note and a Lift button to ADMIN only.
- **`BlacklistDialog`** is one component used for products, shops and sellers:
  - the reason picker, the private note and the vendor message, each with a character count;
  - a preview line "The vendor will read: …";
  - for products, "N open orders contain this product" (order items on NEW, ACCEPTED or PACKED
    orders) and, for the reasons `prohibited`, `unsafe` and `counterfeit`, a "Cancel the open
    orders" checkbox that appears once piece 4's admin cancel exists (owner question 13);
  - for a seller, the owner profiles whose details will be blocked, each with a checkbox, and the
    other sellers that share these details;
  - name confirmation for a shop or a seller.
- **`VendorDetail`:**
  - each shop card gains "Ban this shop" or, when banned, the ban and "Lift ban";
  - the vendor header gains "Ban this seller" or "Lift seller ban";
  - a banned shop's card shows nothing but the ban, the connection and the history. The pause,
    catalog and delete controls are hidden.

### Vendor panel UI

The panel reuses `src/components/vendor/ui.tsx` and a new `danger` tone in the existing status
tones.

- **Products** (`listProducts`, `ProductsBoard`):
  - a new state filter "Blocked";
  - a blocked row shows the chip "Blocked by Bala Pasa", the product line, the vendor note, the
    last review answer and "Ask for a review"; blocked rows can be selected to ask once for
    several;
  - the row's block is found with `BLOCK_MATCH_SQL` (product id, sku or item id, the same match
    as the reconcile), so a row blocked through its family or sku still shows its reason;
  - the catalog summary counts blocked products separately: "N blocked by Bala Pasa".
- **The shop page** of a banned shop shows the ban card. The shops list shows the chip "Banned".
- **`VendorShell`** shows the seller ban card above the content on every page.

### Emails

All emails go through `src/lib/vendor/emails.ts` `send`, which never throws. None contains the
private note.

- `sendBlacklistEmail(to, { kind, name, reason, vendorNote, lifted })` goes to the vendor owner's
  email. The subjects are:
  - "A product was blocked on Bala Pasa";
  - "Your shop <name> was banned on Bala Pasa";
  - "Your seller account was closed on Bala Pasa";
  - a lift: "The block on <name> was lifted", "The ban on your shop <name> was lifted" or "The
    ban on your seller account was lifted". The body says "It shows on Bala Pasa again once it is
    active and copied from Daraz." For a shop that is still not public, it names the remaining
    reason from `shopState`'s closed or hidden reason (paused, not listed, archived, and so on).
    It never says the item or shop "is back".
- "Keep the block" sends `sendReviewAnswerEmail(to, { kind, names, answer })`: "We looked at your
  request and the block stays. <answer>".
- Bulk product blocks send one email per vendor, listing up to 20 names and "and N more".
- `notifyAdminsOfReview({ kind, names, message })`, one per request.

### Caching

Every admin blacklist write calls `revalidatePath('/', 'layout')`, as the admin vendor route does
today. The order gate, cart-flags, the product layout's 404 and the store page are per request,
so they are exact at once. Cached lists catch up on revalidation.

## Hand-offs

**Piece 4 (vendor selling)**, to be taken in when its plan is rebased:
- **Task 33 is replaced** by this design. `Product.takenDownAt`, `sellerProductPatch {takenDown}`
  and "Hidden by the platform" are dropped. The product block route calls
  `cancelBookingsFor({ productId }, adminId)` for each blocked product once Sponsored exists
  (Task 30 and later); the ban routes call `cancelBookingsFor({ shopId }, adminId)` and
  `cancelBookingsFor({ vendorId }, adminId)`. Its refunds stay piece 4's.
  `products.blocked_at`, `shops.banned_at`, `vendors.banned_at` and the four new tables join
  `REQUIRED_SCHEMA`. Piece 4's Task 2 line "Tasks 19, 28, 30, 33" is rewritten to name this plan's
  columns in place of Task 33.
- **Task 14, open orders of a blocked product:** with the "Cancel the open orders" box ticked
  (owner question 13), the product block route calls piece 4's admin cancel path, with refunds,
  for each NEW, ACCEPTED or PACKED order holding the product; otherwise those orders are
  fulfilled.
- **Task 14:** `suspendVendorOrders(vendorId, adminId)` gains a shop-scoped twin,
  `cancelShopOrders(shopId, adminId)`. The shop ban route and the seller ban route call it. It
  cancels NEW, ACCEPTED and PACKED website orders as admin cancellations, with holds released,
  customers told and the courier asked first. HANDED_OVER orders keep being followed. A banned
  shop with open orders still cannot be archived.
- **Task 5:** `orderBlock`, `buildScope` and `blockFor` keep the ban as the first hidden check.
  `vendorOrderShopIds` drops a banned shop by construction.
- **The vendor package stock statement** (piece 4 spec :655-660), which uses
  `shop_id = <that shop>`, gains `AND blocked_at IS NULL`.
- **Task 11 (panel abilities):** keeps the banned-shop view-only rule.
- **Score (Task 27):** a banned shop is left out of scoring while banned.
- **Credit:** a banned seller keeps read-only access to the credit page and may request a
  withdrawal. While a seller ban with reason `fraud` or `customer-harm` stands, a withdrawal
  request is accepted but held for an admin decision until every order of the vendor is closed
  and its return window has passed (owner question 14). This goes into piece 4's withdrawal task.

**The shop and site modes plan:**
- Task 7: `shopState` keeps the ban first.
- Task 8: the scope SQL reads `banned_at` beside the mode columns.
- Task 9: vendor mode writes add `AND banned_at IS NULL`.
- Task 10: the `VendorDetail` shop card holds both the hold and the ban; a banned shop shows no
  mode controls.
- Task 11: nothing changes, because a banned shop is hidden.

Whichever plan is built second takes these lines in. The two changes do not touch the same
lines of `shopState`: the ban joins the hidden check, and the modes add closed reasons.

**Piece 5 (AI):**
- Moderation flags on `PRODUCT` and `SHOP_NAME` link to a block or ban by id
  (`resolution_note` holds "Blocked: <block id>"). The block's reason is the single reason the
  vendor sees.
- The flags' "Ask for a review" for a blocked listing is this design's button, not a second
  one.
- Every AI reader of products (search help, listing copy, review summaries, answers) reads
  through the scope filters and so excludes blocked products. Piece 5's plan gains a line in
  its Global Constraints to say so.

## What is proved and how

- **Pure tests:**
  - reasons and sentences (each kind's full vendor line), input validation (a required lift
    note) and identity normalisation (`+tag` and gmail dots);
  - `identityHit`, `banRefusal`, `sellerBanRefusal`, `banActionRefusal` and `reviewRefusal`
    (per entry and the 5-a-day vendor cap), and which requests are open;
  - the lift email names the remaining reason and never says "back";
  - `canOpen` with `blockedAt`, `shopState` with `banned`, and `buildScope` dropping a banned
    shop from every list and from `alsoVisible`;
  - `blockedSkus`, on fixtures built through `mergeFamilies`, `mapShop` and `darazIds` from raw
    items: a merged family, a moved row, a relist by `SellerSku`, a `TW-` mirror copy, and a
    blocked row whose name changes on re-sync while `blocked_at` stays set;
  - `splitConflicts` refusing to move out of a banned shop;
  - the agreement tests for the copied SQL and the phone rule.
- **Source tests:**
  - the predicate is in every scope filter and in `listSql` and `visibleSql`;
  - every product query (per call and per SQL statement) in `src/` and `scripts/` is filtered or
    counted in the allow map;
  - every product insert applies the blocks;
  - every vendor shop write carries `banned_at IS NULL`, and every connection write to
    `DISCONNECTED` carries the ban condition;
  - the Blacklist and Lift controls and the private note are behind an ADMIN check;
  - the blacklist routes call `requireRole('ADMIN')`;
  - no blacklist file names `darazPost` or a Daraz write endpoint (this joins
    `catalog-read-only.test.mjs`);
  - the four connection SQLs carry the ban predicate.
- **With no entry:** piece 3's storefront snapshot and the look's HTML pin compare clean.
- **A local run on seeds**, with no Daraz call (the fixture run):
  - block a seed shop's product, run the fixture sync, and check it stays blocked; delete its
    row, run again, and check it is not created;
  - lift it, run again, and check it is back;
  - ban the seed shop, and check that its store page 404s, cart-flags reports its product
    missing and the catalog run skips it;
  - try archive, pause and appearance as the vendor: each is refused;
  - seller-ban the seed vendor, then apply with its phone as a new profile: refused.

## Still owed

- The Daraz connect step for outside sellers must call `identityHit` with the returned
  `seller_id`. That step is not built (Phase B).
- Keyword, brand and category flags for prohibited items come with piece 5's moderation
  (Feature 4).
- A blocked house product is still mirrored to the second Daraz shop by the mirror scripts
  (owner question 4). A copy synced back is caught by the `TW-` match.
- A relist with a new item id and a new `SellerSku` is not caught; piece 5's moderation (name and
  picture similarity) is where that belongs.

## Questions for the owner

Each question has the default the plan uses, so work does not wait.

1. **What a product block is keyed on.** The block is keyed on the product's sku (`DZ-<Daraz
   item id>`) and on every Daraz item id in it, across all shops. So the same Daraz item stays
   blocked if it ever appears in another shop. The alternative keys it per shop. If the seller
   deletes the listing on Daraz and lists it again, it gets a new item id: the block then also
   matches it by the seller's own `SellerSku` within the same vendor, and reports it as "looks
   like a blocked item" so you can check. A relist under a new `SellerSku` too is not caught.
   Default: across all shops, plus the `SellerSku` match within the vendor.
2. **Can the till (POS) and the admin "add item" sell a blocked house product?** Default: no;
   they refuse it.
3. **Copying Daraz orders for a banned shop.** The copy stops, and the seller ships its remaining
   Daraz orders from Daraz's Seller Center; the panel keeps the orders already copied, read-only.
   The alternative keeps copying orders for a banned shop so its labels and pick list still work
   here. Default: stops.
4. **Mirroring to the second Daraz shop.** A blocked house product is still mirrored there, so
   nothing changes on Daraz. If that shop's catalog copy were ever switched on, its copy would
   come back under a `TW-` code; the block catches that too. The alternative is a later change
   to the mirror scripts so they do not create new mirror listings for blocked products (not
   creating a listing does not deactivate anything on Daraz). Default: no change in this plan.
5. **Keyword rules for prohibited items.** They come with piece 5's moderation queue: flags for
   an admin to look at, never automatic blocks. Until then, the admin searches and blocks in
   bulk. The alternative brings the rule-only part of piece 5 forward into this plan. Default:
   wait for piece 5.
6. **A banned shop's page.** It answers 404 "not found", like any hidden shop. The alternative
   is a page saying "This shop is no longer on Bala Pasa." Default: 404.
7. **Who can blacklist.** Only admins can blacklist, lift and see the blacklist page. Managers
   and staff see the "Blacklisted" mark on the products list only. The alternative gives
   managers a read-only blacklist page. Default: admins only.
8. **Which details a seller ban blocks.** It blocks phone, email, PAN and Daraz seller id.
   Matching is exact after cleaning: the phone's last 10 digits; the email lower-cased, without
   a `+tag`, and without dots for Gmail; PAN letters and digits. Names and addresses are not
   used. It also blocks the email and phone of every owner on the account, not only the
   applicant; the ban dialog lists them with a box each, ticked by default, so you can leave a
   co-owner out. Default: as stated.
9. **What the vendor sees.** The vendor sees the reason category and your optional message, and
   never your private note. Default: as stated.
10. **"Ask for a review".** One request may cover several blocked products. Each item, shop or
    account can be asked about once every 7 days, and a vendor can send at most 5 requests a
    day. Each request is one email to the order notification email. You answer with "Keep the
    block" and a short reason, or by lifting; the vendor gets your answer by email. There is no
    conversation thread. Default: as stated.
11. **Follows of a banned shop.** They are kept, hidden, so a lift restores them. Default: kept.
12. **A shop ban blocks the shop's Daraz seller account** from being used for another shop. Only
    a seller ban blocks the person's phone, email and PAN. Default: as stated.
13. **Open orders of a blocked product.** Blocking a product does not touch orders already
    placed. The dialog shows how many open orders hold it. Default: for the reasons prohibited,
    unsafe and counterfeit, offer a "Cancel the open orders" box (with refunds, once piece 4's
    admin cancel exists); for the other reasons, the orders are fulfilled.
14. **Withdrawals under a fraud ban.** Default: while a seller ban for fraud or repeated customer
    complaints stands, a withdrawal request is accepted but held for your decision until every
    order of the vendor is closed and its return window has passed. Other bans let the seller
    withdraw as a suspended seller can.
15. **Banning a suspended seller.** It can be banned without reinstating it first, so its shops
    never come back on for a moment. It stays suspended, and it can open its panel only to read
    the ban. When the ban is lifted it is still suspended. Default: as stated.
