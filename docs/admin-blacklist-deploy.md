Branch decision: `admin-blacklist` was cut from the finished tip of the Marketplace look's Phase A (base commit 499c4df, "Marketplace look: fixes from review"), because neither `shop-site-modes` nor `vendor-selling` existed (`git branch --list shop-site-modes vendor-selling` printed nothing).

# Admin blacklist: deployment note

This note covers what the blacklist adds, how to put it live, how it is used, and what the seed proof showed. The design is in `docs/superpowers/specs/2026-12-01-admin-blacklist-design.md` and the plan in `docs/superpowers/plans/2026-12-01-admin-blacklist.md`.

Do not push to `master` to try it: a push to `master` deploys the site. Merging and deploying are the owner's steps.

## What goes live

- An admin can block one product or up to 200 at a time, ban a seller's shop, or ban a whole seller.
- Each block or ban has a reason, a private note, an optional message for the vendor, a history, and a lift with its own note.
- A blocked product disappears from the storefront everywhere: lists, search, product pages, the sitemap, the feed, carts and orders, the till and bundles.
- The Daraz copy never brings a blocked product back. That holds even when the row is deleted and copied again, when its merged family has a new base, or when the item is relisted with the same seller sku.
- A banned shop is hidden, its Daraz copy stops, and its vendor can look at it but change nothing.
- A banned seller's shops are all banned. Their phone, email, PAN and Daraz seller id are refused for new applications, invites and account email changes.
- A vendor can ask for a review of a block or ban (five requests a day, one per entry every seven days). The admin answers with "Keep the block" or a lift.

## Database

`npx prisma db push` adds four tables and three columns, and changes nothing that exists:

- tables `product_blocks`, `shop_bans`, `vendor_bans`, `blocked_identities`;
- columns `products.blocked_at`, `shops.banned_at`, `vendors.banned_at` (all nullable, empty at first).

Before the push, preview it against the production database with `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script`. The output must hold only `CREATE TABLE`, `ALTER TABLE ... ADD COLUMN`, `CREATE (UNIQUE) INDEX` and the three foreign keys below. If `db push` asks a question, answer no and stop. Never pass `--accept-data-loss`.

This is the preview from the base schema (499c4df) to this branch (`prisma migrate diff --from-schema <base> --to-schema prisma/schema.prisma --script`):

```sql
ALTER TABLE "products" ADD COLUMN     "blocked_at" TIMESTAMP(3);
ALTER TABLE "vendors" ADD COLUMN     "banned_at" TIMESTAMP(3);
ALTER TABLE "shops" ADD COLUMN     "banned_at" TIMESTAMP(3);

CREATE TABLE "product_blocks" (
    "id" TEXT NOT NULL, "product_id" TEXT, "sku" TEXT, "daraz_item_ids" TEXT[],
    "seller_skus" TEXT[] DEFAULT ARRAY[]::TEXT[], "content_hash" TEXT, "shop_id" TEXT,
    "shop_name" TEXT NOT NULL DEFAULT '', "product_name" TEXT NOT NULL, "reason" TEXT NOT NULL,
    "note" TEXT NOT NULL, "vendor_note" TEXT, "active_key" TEXT, "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "lifted_at" TIMESTAMP(3),
    "lifted_by" TEXT, "lift_note" TEXT, "review_requested_at" TIMESTAMP(3), "review_message" TEXT,
    "review_answered_at" TIMESTAMP(3), "review_answered_by" TEXT, "review_answer" TEXT,
    CONSTRAINT "product_blocks_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "shop_bans" (
    "id" TEXT NOT NULL, "shop_id" TEXT, "vendor_id" TEXT NOT NULL, "shop_name" TEXT NOT NULL DEFAULT '',
    "vendor_ban_id" TEXT, "reason" TEXT NOT NULL, "note" TEXT NOT NULL, "vendor_note" TEXT,
    "active_key" TEXT, "created_by" TEXT NOT NULL, "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lifted_at" TIMESTAMP(3), "lifted_by" TEXT, "lift_note" TEXT, "review_requested_at" TIMESTAMP(3),
    "review_message" TEXT, "review_answered_at" TIMESTAMP(3), "review_answered_by" TEXT, "review_answer" TEXT,
    CONSTRAINT "shop_bans_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "vendor_bans" (
    "id" TEXT NOT NULL, "vendor_id" TEXT, "vendor_name" TEXT NOT NULL DEFAULT '', "reason" TEXT NOT NULL,
    "note" TEXT NOT NULL, "vendor_note" TEXT, "active_key" TEXT, "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "lifted_at" TIMESTAMP(3), "lifted_by" TEXT,
    "lift_note" TEXT, "review_requested_at" TIMESTAMP(3), "review_message" TEXT,
    "review_answered_at" TIMESTAMP(3), "review_answered_by" TEXT, "review_answer" TEXT,
    CONSTRAINT "vendor_bans_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "blocked_identities" (
    "id" TEXT NOT NULL, "kind" TEXT NOT NULL, "value" TEXT NOT NULL, "shop_ban_id" TEXT,
    "vendor_ban_id" TEXT, "active_key" TEXT, "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lifted_at" TIMESTAMP(3),
    CONSTRAINT "blocked_identities_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "product_blocks_active_key_key" ON "product_blocks"("active_key");
CREATE INDEX "product_blocks_sku_idx" ON "product_blocks"("sku");
CREATE INDEX "product_blocks_shop_id_lifted_at_idx" ON "product_blocks"("shop_id", "lifted_at");
CREATE UNIQUE INDEX "shop_bans_active_key_key" ON "shop_bans"("active_key");
CREATE INDEX "shop_bans_vendor_id_idx" ON "shop_bans"("vendor_id");
CREATE UNIQUE INDEX "vendor_bans_active_key_key" ON "vendor_bans"("active_key");
CREATE UNIQUE INDEX "blocked_identities_active_key_key" ON "blocked_identities"("active_key");
CREATE INDEX "blocked_identities_kind_value_idx" ON "blocked_identities"("kind", "value");

ALTER TABLE "product_blocks" ADD CONSTRAINT "product_blocks_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "shop_bans" ADD CONSTRAINT "shop_bans_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "vendor_bans" ADD CONSTRAINT "vendor_bans_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "vendors"("id") ON DELETE SET NULL ON UPDATE CASCADE;
```

(The real output puts each column on its own line; it is folded here for length.)

Against a database that has drifted, the preview may also show the known harmless difference on `reviews.external_id`. Anything else that is not in the list above is a reason to stop.

With every table empty, the site is exactly what it was: the storefront snapshot and the HTML pin compare clean with no blacklist rows (see "Proof" below).

## Jobs and Daraz

- **No cron changes.** The daily house sync, the catalog copy, the orders copy, the reviews job and the hourly rank job keep their schedules. They read the new tables themselves.
- **Daraz is never written.** No file of this work calls a Daraz write, `push-price.mjs` or a `mirror-*` script. Blocking a product does not deactivate it on Daraz, and banning a shop leaves its Daraz connection and tokens exactly as they were.
- What the jobs do differently:
  - the catalog copy does not create a blocked product, and reports it as `NOT COPIED <name>: blocked by Bala Pasa`, or `looks like a blocked item` for a relist with the same seller sku;
  - a blocked row that is already on the site keeps taking Daraz's content and price changes, and stays hidden;
  - after each run the catalog copy sets `blocked_at` again on its shop's rows;
  - the catalog copy skips a banned shop altogether;
  - the rank job leaves blocked products out of the scores, and counts no products for a banned shop while it is banned;
  - category art never picks a blocked or banned picture.

## How to block, ban and lift

Only an ADMIN can do any of this. Managers and staff see the "Blacklisted" chip and the reason on the products pages, and nothing more.

- **Block products.**
  1. On Admin → Products, tick the rows. Any row can be ticked: house products and sellers' products alike.
  2. Press "Blacklist (N)" and choose a reason.
  3. Write the private note (10 to 500 characters). Add a message for the vendor if you like; the preview shows what the vendor will read.
  4. Confirm. Up to 200 products go in one request.
  A house product can also be blocked from its edit page.
- **Ban a shop.**
  1. On Admin → Vendors, open the vendor.
  2. Press "Ban this shop" on the shop's card and choose a reason.
  3. Write the note and type the shop's name to confirm.
  The website's own shops cannot be banned: block their products one by one instead.
- **Ban a seller.**
  1. On the vendor's page, press "Ban this seller".
  2. Choose the owners whose phone, email and PAN are blocked. The dialog shows other sellers with the same details.
  3. Type the seller's name to confirm. Every shop of the seller is banned at once.
- **Lift.** On Admin → Blacklist, press Lift on the row and write a lift note (10 to 500 characters). A seller ban is lifted on the vendor's page ("Lift seller ban"); the shop bans it placed lift with it, and a shop ban placed separately before it stays. A shop ban placed under a seller ban cannot be lifted while the seller ban stands.
- **Answer a review request.** Admin → Blacklist → "Review asked" lists open requests, oldest first. Lift the entry, or press "Keep the block" and write the answer (10 to 500 characters). Either one closes the request, and the vendor is emailed.
- **Search and history.** Admin → Blacklist has tabs for products, shops, sellers and identities, a search box, and filters for state and reason. A product whose Daraz listing changed after the block shows "Listing changed on Daraz since the block".

A lifted product shows again once it is active and copied from Daraz. A lifted shop shows again once nothing else keeps it hidden (paused, not listed, and so on).

## What the vendor sees

- **A blocked product.** In Products, the row shows "Blocked by Bala Pasa", the reason in plain words, the admin's message (never the private note), the last review answer, and "Ask for a review". The "Blocked" filter lists them, and the catalog summary counts them.
- **A banned shop.** The shop page shows the ban card with the reason and message. The shops list marks it "Banned". Every change to the shop answers "Bala Pasa has banned this shop. Contact us if you think this is a mistake."
- **A banned seller.** The seller ban card shows above every page of the panel. The owner can still sign in, look, and ask for a review.
- **Emails.** The vendor owner gets one email when products are blocked (a bulk block sends one email per vendor), when a shop or seller is banned, when a block is lifted, and when "Keep the block" answers a request. No email holds the private note.
- **Identity refusals.** An application, invite or account email that matches a blacklisted seller is refused with one sentence, whichever detail matched. The admin's vendor page says "These details match a blacklisted seller."

## Proof on seeds

The proof ran on a local production build (`npm run build`, `next start`) against the local database on 2026-12-02. Every seed was invented: shop "SEED Proof Shop" (`seed-proof-shop`, under SEED Vendor One) and house products named "SEED Proof …". Item ids were 99500xxxxx and 99600xxxxx, pictures were on `example.invalid`, and every email address ended in `.invalid`. No Daraz call was made: every catalog run read a fixture file. All seeds, blocks and bans were removed afterwards.

| Step | What was done | Result |
|---|---|---|
| 1 | Fixture run of the seed shop (8 items) | 8 products created |
| 2 | Block one product, run again | It stays blocked. No `NOT COPIED` line: the row still exists, so it is synced like any other and stays hidden (the plan expected the line here; it appears at step 3, when the row is gone) |
| 3 | Delete its row with SQL, run again | Not created; the report says `NOT COPIED  SEED Proof Canvas Tote: blocked by Bala Pasa`. The block row stays, with `product_id` now null |
| 4 | Lift, run again | Created, not blocked; with vendor listings on, its page and API answer 200 |
| 4a | Block a house product, delete its row, import the same `DZ-` sku through the admin spreadsheet import | The new row has `blocked_at` at once; its page and `/api/products/<id>` answer 404 |
| 4b | Block a seed product, rename it in the fixture, run again | The name changes and `blocked_at` stays set. The admin blacklist list marks "Listing changed on Daraz since the block". The run filled the block's seller sku |
| 4c | Relist the blocked item in the fixture (new item id, same `SellerSku`) | Not created; the report says `looks like a blocked item` |
| 4d | A house bundle whose part is blocked: guest order POST (messages set aside with `quiet.mjs park`, then `restore`) | 409 from `deductStock`. No order written, the other part's stock unchanged |
| 5 | Block a house product by one variant's Daraz item (9900000014, of the "Desk Lamp" family in `fixtures/catalog-raw.json`), then `daily-sync.mjs --fixture … --dry-run` | `NOT COPIED  Desk Lamp: blocked by Bala Pasa`: the merged family, whose sku is a different item, is left out. Nothing was written: there is no new sync run and no new product |
| 6 | Ban the seed shop (vendor listings on) | Its store page 404s; product search and `/shops` leave it out; the sitemap has none of its products; cart-flags reports its product missing (inactive, stock 0, no shop name); an order POST answers 409 "An item in your cart is no longer available…"; the rank job's `product_count` drops from 7 to 0; the catalog copy finds no shop to copy |
| 7 | Lift the ban | Store page 200, back in search, `/shops` and the sitemap, cart-flags as before, `product_count` 7 again |

Notes on the proof:

- Step 5: `daily-sync.mjs --fixture scripts/daraz/fixtures/catalog-raw.json --dry-run` refuses on its own, because the house shop's guard sees 18 products against the 331 active ones locally. The dry run therefore read that fixture plus 200 invented filler items, so the guard passed. A dry run writes nothing.
- Step 6: the feed (`/api/facebook/catalog`) never lists a seller's product, before the ban or after it.
- Step 6: the rank job counted the banned shop's products until this task. `scripts/catalog/rank-refresh-lib.mjs` now counts none for a banned shop, with a test.

**Checks run** (2026-12-02):

- the test globs;
- the type gate;
- eslint on the changed files;
- the isolation check: all 368 checks passed against the production build, including the new blacklist checks:
  - vendor A cannot ask for a review of B's block (404);
  - A's products answer holds no `note` key;
  - a MANAGER gets 403 from `/api/admin/blacklist`;
  - a MANAGER's `/admin/products` has no "Blacklist (" button and no private note;
  - the sixth review request of a day answers 429 with "You can ask for 5 reviews a day. Try again tomorrow.";
- the storefront snapshot and the HTML pin with no blacklist rows, with listings off and on. They differ from Task 9's captures in two ways only:
  - known order-only artefacts (`/deals`, the sitemap, `price-asc`, promotions, the newest list, whose seed rows share one creation time);
  - the house shop's stored product count, shown as "335 products" and now "329 products". The house shop has 329 active products, and has had them throughout; 335 was a stale count, and the rank refresh during the proof corrected it, as the hourly job does in production.

## Hand-offs

**Piece 4 (`2026-11-30-vendor-selling`)**, when it is rebased onto this branch:

- Task 33 is dropped: no `takenDownAt`, no `sellerProductPatch { takenDown }` and no "Hidden by the platform".
  - Its sponsored refund moves into the product block route as one call, `cancelBookingsFor({ productId }, adminId)`, added in piece 4's Task 30/31 commit. The ban routes call it with `{ shopId }` and `{ vendorId }`.
  - `products.blocked_at`, `shops.banned_at`, `vendors.banned_at` and the four blacklist tables join `REQUIRED_SCHEMA`.
- Task 2's rule about later schema tasks names Tasks 19, 28 and 30, plus the blacklist columns and tables in place of Task 33. Its test's list of tables gains the four blacklist tables.
- Task 14 adds `cancelShopOrders(shopId, adminId)` beside `suspendVendorOrders`.
  - It cancels NEW, ACCEPTED and PACKED website orders as admin cancellations; HANDED_OVER orders keep being followed. The shop ban and seller ban routes call it.
  - Its admin cancel path is what the product block route calls, per order, when "Cancel the open orders" is ticked. That checkbox is not built yet: the dialog shows only the open-order count.
  - `OPEN_ORDER_STATUSES` in `blacklist-store.ts` (PENDING, CONFIRMED, PROCESSING today) is remapped to NEW, ACCEPTED, PACKED.
- Task 5 keeps the ban as the first hidden check in `shopState`. `vendorOrderShopIds` drops banned shops by construction.
- The vendor package stock statement (`shop_id = <that shop>`) gains `AND blocked_at IS NULL`; `blacklist-source.test.mjs` classifies it.
- Task 11 keeps the banned-shop view-only rule in `access.ts`.
- Task 27 leaves banned shops out of scoring while banned. The rank job's shop count already counts none for a banned shop.
- A banned seller keeps read-only credit access and may request a withdrawal. Under a seller ban with reason `fraud` or `customer-harm`, the request is held for an admin decision until every order of the vendor is closed and its return window has passed.

**Shop and site modes (`2026-11-30-shop-site-modes`)**, built after this branch:

- Task 7: the ban stays first in `shopState`; its new closed reasons come after the hidden check.
- Task 8: the scope SQL keeps the `banned` column beside the mode columns.
- Task 9: every vendor mode write adds `AND banned_at IS NULL`, and this plan's Task 7 source test is extended to those functions.
- Task 10: the `VendorDetail` shop card shows no mode controls on a banned shop.
- Task 11: nothing changes.
- Its staff-doors pin ("no mode check at the till") stays true: the till's blacklist refusal is a product check.

**Piece 5 (`2026-11-30-ai-features`):**

- Every AI reader of products takes the scope filters, so it leaves out blocked products.
- `PRODUCT` and `SHOP_NAME` flags link to a block or ban by id.
- The vendor's "Ask for a review" for a blocked listing is this work's button.
- `MODERATION_WORDS` flags are the keyword rules left out here.

## Still owed

- The Daraz connect step for outside sellers must check the returned `seller_id` against the blacklist (`identityHit`). That step is not built yet.
- A relist with a new item id and a new `SellerSku` is not caught; piece 5's moderation is where that belongs.
- A blocked house product is still mirrored to the second Daraz shop by the mirror scripts (owner question 4). A copy synced back is caught by the `TW-` match only when the block's sku is the variant's `DZ-<SkuId>`. Closing that gap means storing variant skus on the block.
- The owner's open questions in the spec keep their defaults.
