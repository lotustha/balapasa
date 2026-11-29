# Vendor catalogs on the storefront: shop-owned products, store pages, ranking, follows

Date: 2026-11-29
Status: draft, awaiting owner approval
Piece 3 of 5 in turning Bala Pasa into a multi-vendor platform.

## Where this sits

Piece 1 (`2026-11-29-vendor-foundation-design.md`) gave the platform vendors, shops, per-shop
team roles and a `/vendor` panel. Piece 2 (`2026-11-29-daraz-order-tools-design.md`) lets a
shop's team print Daraz labels, invoices and a pick list. Neither touched products: every
product on the site today has no owner, and all of them came from one place, the TrendWave
Daraz shop, copied each morning by `scripts/daraz/daily-sync.mjs`.

This piece gives products an owner (a shop), copies any connected shop's Daraz catalog the
way TrendWave's is copied today, and builds the public face of a marketplace: the shop's name
on every product, a store page per shop, a ranking that treats all shops by one rule, shop
tiers with a daily order limit, and following a shop.

It does not sell anything new. Piece 4 does: checkout split by seller, vendor courier keys,
prepaid credit and commission, stock written back to Daraz, automatic tier scoring from
courier data, sponsored slots. Until piece 4 exists a vendor's product can be looked at and
never ordered.

Two facts shape everything below:

- Outside sellers cannot connect a Daraz shop yet. That flow (piece 1, Phase B) waits on
  Daraz confirming third-party authorization. Today only the owner's two shops are connected:
  TrendWave, and Bala Pasa, whose Daraz shop is itself a copy of TrendWave made by
  `scripts/daraz/mirror-sync.mjs`.
- So this piece is built and proved with TrendWave, plus throwaway vendor shops and products
  seeded into a local database, plus a catalog job that can read an invented catalog from a
  file instead of from Daraz.

Decisions already made by the owner, or made on the owner's instruction "do as Daraz does".
They are binding. The table after the list says where each one applies.

1. Listings are per shop. Each shop's product is its own product page. "The same product"
   is never merged across shops. Every product card shows the shop's name; the product page
   has a "Sold by" box linking to the shop.
2. Every shop gets a public store page: logo, name, product count, rating, joined date,
   follower count, search within the shop, categories, sort.
3. Any connected shop's catalog is copied from Daraz, generalizing what `daily-sync` does for
   TrendWave. Daraz is the master copy; vendors get no product editor. Each shop has one
   price rule: website price = Daraz price adjusted by a percentage the shop sets, default 0.
   TrendWave's behaviour and its switches in Settings, Daraz are unchanged.
4. The Bala Pasa Daraz shop is a copy of TrendWave, so it is not listed on the site: a
   per-shop "list on the store" switch, off for it.
5. Ranking in search, category and home rows: in stock first, then relevance to the search,
   then a score from price including delivery, the shop's standing, recent sales and rating.
   The owner's own shops are ranked by the same rules as everyone else. The admin has a
   manual "featured" switch per product and per shop.
6. Shop tiers: New, Rising, Trusted, Top. Each shop has a daily order limit that rises with
   its tier. In this piece the admin sets tier and limit by hand. A shop at its limit drops
   out of search, category and home rows until the next day; its product pages and store page
   still open and say "not taking orders right now". This piece defines the counter and the
   rule so piece 4 only has to feed it.
7. New shops get a temporary exposure lift in ranking for their first weeks.
8. Customers can follow a shop (needs an account; a signed-out visitor is asked to sign in).
   The store page shows the follower count. Followers get a "From shops you follow" row on the
   homepage and a small lift for those shops in their own search results. Following never
   outranks the in-stock rule or the daily-limit rule.
9. Vendor products are not orderable until piece 4. A platform switch "vendor listings live",
   default off, keeps every non-platform vendor's products off the public storefront
   entirely; the admin can preview them. TrendWave keeps selling exactly as today.
10. No Daraz call that changes anything is added. The price push and the shop mirror are
    untouched.
11. The customer app (`balapasa_app`) and the staff app (`vendor_app`) use the existing
    product and store APIs: fields may be added, never removed or changed in meaning.
12. All new storefront UI uses the theme tokens, works in all six themes and at 360px. The
    homepage keeps its current sections; additions are a "Featured shops" row, the shop name
    on cards, and the followed-shops row.
13. The vendor panel gains a read-only Products view: the shop's copied catalog, when it last
    synced, the price rule (owners can change the percentage), whether the shop is listed.
14. Vendor isolation from piece 1 is absolute in the vendor panel. Public reads are public
    but never expose another shop's private data (cost price, supplier, tokens, notes).
15. Schema changes are additive and reach a database with `npx prisma db push`. Existing
    products get a shop without changing what customers see. Product slug, product SKU and
    variant SKU are globally unique today; two shops can share a seller SKU on Daraz, so the
    design must make that safe.
16. Only one process may renew Daraz tokens (`DARAZ_TOKEN_RENEW=1`). The catalog job runs
    from cron like the existing ones.

| Decision | Where it applies in this document |
|---|---|
| 1 | Data (product owner), Product card, Product page |
| 2 | Store page, Shops directory |
| 3 | The catalog job, The price rule |
| 4 | Data (`listed`, `catalogSync`), Moving existing data |
| 5 | Ranking, Admin controls (featured) |
| 6 | Tiers and the daily limit, The "not taking orders" state |
| 7 | Ranking (new-shop lift) |
| 8 | Follows, Homepage additions, Ranking (follower lift) |
| 9 | Who is visible, Who can be ordered from, Admin preview |
| 10 | The catalog job (read-only), Anti-goals |
| 11 | Public product shape, Mobile apps |
| 12 | Public surfaces, Homepage additions (theme sections) |
| 13 | Vendor Products view |
| 14 | Public product shape, Vendor Products view, Anti-goals |
| 15 | Data, How products stay unique, Moving existing data |
| 16 | The catalog job (tokens, schedule) |

## Intent

Make the site a marketplace in structure while it stays a single-seller shop in what
customers see, until the owner turns one switch.

With the switch off, a customer cannot tell this piece was built: same products, same order,
same pages, same checkout. Behind it, every product belongs to a shop, any connected shop's
catalog can be copied in and inspected, and the admin can set a shop's tier, limit and
listing and preview its store.

With the switch on, the marketplace face appears at once and for every shop by the same
rules: shop names on cards, "Sold by", store pages, featured shops, follows, and the ranking.

## Goals

- Every product belongs to a shop. Existing products are assigned without any visible change.
- Any connected, mirrored shop's Daraz catalog is copied to the site daily: prices, sale
  window, stock, variants, new and removed products, and for vendor shops also title,
  description and pictures.
- A shop owner sets one percentage and the website price follows Daraz by that rule.
- TrendWave's daily sync produces the same plan and the same writes as today, under the same
  switches, from the same cron line.
- One rule decides which shops and products the public may see, used by every public page and
  every public endpoint, including the ones the mobile apps call.
- One rule decides which products may be ordered. A non-platform vendor's product cannot be
  ordered through any door: web checkout, the app, POS, or an admin adding an item.
- One ranking, stated precisely enough to test, used by search, category listings and home
  rows.
- Tiers and a daily order limit per shop, set by the admin, with a per-day counter and an
  over-limit rule ready for piece 4 to feed.
- Customers can follow shops, see the count, and get the followed-shops row and search lift.
- A store page per shop and a small shops directory.
- A read-only Products view in the vendor panel, with the price rule editable by owners.
- Admin controls: list a shop, copy its catalog, tier, daily limit, featured shop, featured
  product, the "vendor listings live" switch, and a preview of what is not public yet.
- The private fields that public endpoints leak today (cost price, supplier, barcode,
  internal tags) stop leaking, without removing any key the apps read.

## Non-goals

- Ordering a vendor's product, checkout split by seller, vendor courier keys, credit,
  commission (piece 4).
- Writing stock or price to Daraz for any shop other than what the existing price push and
  mirror already do (decision 10).
- Automatic tier scoring. Tiers and limits are set by hand until piece 4's courier data.
- Sponsored slots. The ranking leaves one named place for them and nothing more.
- Matching "the same product" across shops, or comparing sellers on one page (decision 1).
- A product editor for vendors, or vendor-uploaded pictures, banners or shop descriptions.
  The store page shows what piece 1 already stores (name, logo) plus counts.
- Storing or using the Daraz seller SKU. It is not a key anywhere and is not copied.
- Taking down one vendor product while leaving the shop listed. Until that exists the tool is
  unlisting the shop.
- Changes to either Flutter app. Both keep working unchanged; what they cannot show yet is
  listed under "Mobile apps".
- Notifying followers (new products, price drops).
- Re-categorising existing products, or a category-mapping management page.
- Changing explicit sorts. "Price low to high", "Rating", "Popular" and "Newest" stay pure
  sorts; ranking applies to the default order only.
- Fixing existing defects found while reading the code: home and deals cards show "Sold Out"
  for an always-available product whose stock figure is 0; cards, and the two product detail
  endpoints the apps call, can show a sale price whose dates have passed until the next
  morning's sync removes it; the wishlist heart sends a signed-out visitor to
  `/login?next=...`, which the login page ignores; the register page ignores `returnTo`. Every
  one of these fixes would be visible with the switch off, so they wait for the owner
  (question 7).

## Anti-goals

These make the work a failure even if everything functions:

- Any change a customer can notice for TrendWave's products while "vendor listings live" is
  off: a different order in any list, a new line on a card, a new row on the homepage, a
  different price, a product that was orderable and is not, or the reverse.
- A non-platform vendor's product becoming orderable, by any route, with the switch on or off.
- A non-platform vendor's product reachable by the public while the switch is off: in a list,
  by its URL, by its id through an API, in the sitemap, in the Facebook or Google feed, in a
  category count or a category picture.
- The customer app or the staff app breaking: a key removed, a type changed, a `price` that is
  null, a count that does not match the list it describes.
- Another shop's private data reaching a browser: cost price, supplier, barcode, internal
  tags, a vendor's price percentage, daily limit or order count, pickup address, phone, admin
  notes, Daraz tokens.
- TrendWave's sync results changing: a different plan from the same Daraz catalog, a product
  hidden or re-priced that today's code would have left alone, a switch in Settings, Daraz
  that stops meaning what it means.
- One shop's catalog run hiding, re-pricing, re-stocking or re-flagging another shop's
  products, or moving a variant from one shop's product to another's. (The one stated
  exception moves whole products, within one vendor, from that vendor's archived or
  disconnected shop to their new shop on the same Daraz seller account.)
- TrendWave's sync touching a product that was made by hand in the admin.
- A second place that renews Daraz tokens, or a Daraz call that changes anything (decisions
  10, 16).
- The owner's shops getting a ranking rule nobody else gets, or an input to the ranking that
  no other shop can obtain, without that being written down here.
- A shop following count, tier badge or "not taking orders" notice that is knowingly false.
- The live store going dark, or selling a seller's products, because code reached the server
  before the data was moved, because a step was run in a different order, or because of a
  rollback.
- A ranking or a daily limit that a seller, or a seller's rival, can move at no cost: one
  fake order, one bait variant, a handful of anonymous cash-on-delivery orders.
- A seed, fixture or test script able to write to the live database.

## Constraints

- Everything in piece 1's and piece 2's constraints still holds: Next.js 16 App Router (read
  `node_modules/next/dist/docs/` first, per `AGENTS.md`), React 19, Prisma 7, Tailwind v4,
  sessions as a JWT in the `auth-token` cookie or a Bearer header, Daraz jobs as plain Node
  scripts with raw `pg`, one Daraz app key shared by every shop.
- The storefront has no data cache layer. Caching is route-level only: the homepage and each
  product page are rebuilt at most every 300 seconds, `/deals` every 60, and `/products` is
  rendered per request because it reads its query string. The shop layout deliberately never
  reads the login cookie, so the homepage and product pages are the same HTML for everyone.
  Anything per person (follow state, the followed row, the search lift, admin preview) cannot
  be part of those pages.
- Cron jobs write straight to Postgres and cannot tell Next to rebuild a page. Their changes
  reach the homepage and product pages when the 300 seconds lapse.
- There is no shared "public product" query today. `isActive: true` is written by hand in
  about twenty places, and eight public reads by id or slug have no check at all.
- Today's public endpoints return whole product rows. `GET /api/products/slug/[slug]` returns
  the cost price and the full supplier record to anyone; `/api/products/[id]` returns the
  supplier record; `/api/products/trending` returns the cost price; the `/products` page
  serializes whole rows into the page. This is tolerable with one seller and not with many.
- The website's keys for a Daraz product are Daraz's own ids: product SKU `DZ-<item_id>`,
  variant SKU `DZ-<SkuId>`, slug `<slugified name>-<item_id>`. The seller SKU is never read.
  But `sku LIKE 'DZ-%'` is used all over the pipeline to mean "TrendWave's catalog": to load
  what exists, to hide what is gone, to copy stock, to choose homepage flags, to guard against
  a short Daraz answer, to offer the price push.
- `daily-sync` never refreshes an existing product's name, description, pictures, brand or
  category. Only prices, sale window, visibility, variants, stock, listing date and the two
  homepage flags follow Daraz. That stays true for TrendWave.
- `Product.isFeatured` and `isNew` are rewritten every morning for TrendWave's products by
  the sync (`flags.mjs`), so `isFeatured` cannot also be the admin's manual switch.
- Daraz descriptions are stored and rendered as raw HTML. From outside sellers that is
  untrusted markup.
- The customer app always sends a `sort` parameter (default `newest`), so any ordering tied
  to "no sort given" never reaches it. It has no field for a shop and no way to show "not
  taking orders". The staff app (`vendor_app`, which despite its name is the store-staff
  admin app) lists and edits products through `/api/products?admin=true`.
- `orders` and `order_items` have no shop. Nothing today can count a shop's orders.
- Several cron processes already run with `DARAZ_TOKEN_RENEW=1` (orders every 15 minutes,
  website sync, mirror). Renewal is not serialized between them. A new cron job joins that
  same environment; it must not start at the same minute as the orders job.
- The live site has real orders and customers. Schema changes are additive and backfilled,
  with no window where the existing jobs, admin pages or apps break.
- The repository deploys itself. `.github/workflows/deploy.yml` runs on every push to
  `master` and, for two sites in turn (`/www/wwwroot/balapasa` and
  `/www/wwwroot/dinesh.mugenstream.fun`, each with its own database): `git reset --hard`,
  `npm ci` when the lockfile changed (10 to 16 minutes with no `node_modules`),
  `npx prisma db push --accept-data-loss` when `schema.prisma` changed, build, `pm2 restart`.
  Nobody runs a step by hand in between, so the new code must be correct on a database whose
  data has not been moved yet, and a push of an older `schema.prisma` drops columns without
  asking.
- The production database appears to run on the server itself (`scripts/ops/backup-db.sh`
  uses the panel's own Postgres binaries), and the app listens on a local port there. "The
  database host is localhost" is therefore true on the server and proves nothing.
- Cron runs the scripts from the working tree, so a new script is live the moment the code is
  pulled, before the schema is pushed and before the build.
- `mapProduct` sets a product's price to its cheapest active SKU. `freeDelivery` can be set
  only in the admin product form. Guest checkout is allowed, and an order row exists from the
  moment it is placed, paid or not.

### What cannot be exercised until outside sellers can connect

- Fetching a real third-party shop's catalog with its own connection. The code path is run
  against an invented catalog file and, optionally, read-only against the owner's own shop.
- Daraz's promise that item and SKU ids never repeat across sellers. The design does not
  depend on it (a clash is refused loudly), but the refusal is only ever seen with seeds.
- Real vendor HTML in descriptions, real vendor logos, real rate limits with many shops.
- The "vendor listings live" switch in production. It can be turned on in a local database
  with seeded shops. In production it stays off until piece 4.
- The daily limit closing a vendor's shop. The counter is fed only by the platform's own
  website orders in this piece; a vendor's count can only be set by a seed or a test.
- The catalog job's one automatic move (a seller's products following their Daraz account to
  a new shop) and the stale rule against a real lapsed connection: both are proved with
  seeds and unit tests only.

## Approaches considered

### How products get an owner and stay unique across shops

1. **A nullable shop reference on the product, Daraz's own ids kept as the keys, every
   pipeline statement scoped by shop (chosen).** The SKU and slug rules stay byte for byte,
   so TrendWave's rows, URLs, the apps, the price push and the review copy keep working. The
   global unique constraints stay as a backstop. A clash between shops is refused for that
   one product and reported; a row is moved only in the one case where both shops provably
   hold the same seller's catalog (see "How products stay unique").
2. **Put the shop into the SKU and slug** (`DZ-<shop>-<item_id>`). Makes clashes impossible,
   but changes every TrendWave SKU and URL or creates two schemes side by side, and breaks
   the price push and review copy, which read the item id out of the SKU.
3. **Leave `sku` empty for vendor products and key on a new pair.** Safe, but the admin, the
   order code prefix and the search all read `sku`, and every `DZ-` test would need a twin.

The first is chosen. The danger in decision 15 (two shops with the same seller SKU) cannot
occur because the seller SKU is not part of any key and is not stored. The real hazard was
the code treating a prefix as an owner; scoping by shop removes it.

### How the per-shop catalog job is structured

1. **One library, two entry points (chosen).** The body of `daily-sync.mjs` becomes
   `syncShopCatalog(db, shop, options)`. `daily-sync.mjs` stays the entry point for
   TrendWave: same file name, same flags, same cron line, same job name `website`, same
   admin "Sync now" button. A new `catalog-sync.mjs` loops over every other mirrored shop
   under job name `catalog`, on its own cron line. A vendor shop that is slow or failing can
   never delay TrendWave's run or change its exit code.
2. **One entry point looping over all shops.** Fewer files, but `--apply-held`, the admin
   button, the failure alert and the exit code would all have to learn "TrendWave only", and
   one long vendor run would sit inside TrendWave's job.
3. **A copy of the script for vendors.** Two diffing pipelines that drift apart.

### Where ranking is computed and how it meets page caching

1. **A stored score per product, refreshed by a job; stock, the daily limit and the search
   match read live at request time (chosen).** A refresh job computes each product's score
   from the pure scoring function and writes it to the product row. Lists order by "in stock
   now" (from live stock), then the search tier, then the stored score, in SQL, so paging and
   totals are exact. The parts that must never be stale (sold out, shop at its limit, what
   the search matched, whom the viewer follows) are never stored.
2. **Score in JavaScript per request.** Simple and always fresh, but a category page would
   have to load every product in the category to rank it before taking 24.
3. **Score entirely in SQL.** Fresh, but the formula would live in a query no unit test can
   reach, and the group medians make it heavy.

Caching: `/products`, the store page and every `/api/*` list are rendered per request, so
ranking and the limit are current there. The homepage and product pages are shared HTML up
to 300 seconds old. So: home rows show a ranking up to five minutes old (acceptable); the
"not taking orders" notice and everything per person are fetched in the browser from small
uncached routes; and any admin change that alters who is visible (the live switch, listing a
shop, a tier or featured change) calls `revalidatePath('/', 'layout')` from its route.

### How the daily limit is counted

1. **A row per counted order, per shop, stamped with the Nepal calendar day (chosen).** The
   day's count is the number of rows. Recording the same order twice changes nothing, a
   cancelled order's row can be taken out again, and one buyer's share can be capped, all
   with one insert and one indexed read, and with no dependence on what an order table looks
   like. Piece 4 calls two functions.
2. **A bare number per shop per day, incremented when an order is placed.** One upsert, but
   it cannot tell which orders it counted: a retry counts twice, a cancellation cannot be
   given back, and ten anonymous cash-on-delivery orders close a new seller for the day at no
   cost to whoever placed them.
3. **Count orders by shop at read time.** Nothing to keep in step, but `orders` has no shop
   today and piece 4 has not designed where vendor orders live.
4. **A running counter on the shop row with a reset job.** A missed reset closes a shop for a
   second day.

### How the new code meets a database whose data has not been moved

1. **The code checks the data itself (chosen).** The house shop row carries the time it was
   backfilled. Until that is set, or while there is no house shop at all, the storefront runs
   in **legacy mode**: exactly today's single-seller behaviour. The backfill also runs inside
   the deploy workflow. No order of steps can take the store down.
2. **A deployment note that gives the order of steps.** Nobody follows it: the workflow
   deploys on push.
3. **A marker in `app_settings`.** It survives a rollback that drops the columns it vouches
   for, so the next deploy trusts settings that no longer exist.

## Design

### Words used below

- **Platform vendor**: the vendor flagged `isPlatform` (the owner's two firms).
- **House shop**: the platform vendor's shop with slug `trendwave`. Its catalog is what the
  website has always sold, and `daily-sync.mjs` mirrors it.
- **Marketplace on / off**: the value of the "vendor listings live" switch (decision 9).
- **Visible**: the public may open the shop's pages. **Listable**: its products may appear in
  search, category and home rows. **Orderable**: its products may be bought.
- **Backfilled**: the shop row carries the time the backfill wrote its settings.
- **Legacy mode**: what the storefront does when there is no house shop, or the house shop
  is not backfilled. Products with no shop, and the house shop's if it exists, are visible,
  listable and orderable exactly as today with no limit applied; every other shop is hidden;
  marketplace is off whatever the switch says.

### Data

Names and exact columns are the builder's to finalize; the shape is fixed. All additive.

**Product** gains:

- a shop reference, nullable. Deleting a shop that still has products is refused by the
  database; the panel's "remove shop" archives such a shop instead.
- the Daraz item id and the Daraz leaf category id as plain columns, so nothing has to parse
  the SKU and price can be compared inside a narrow category. Indexed by shop plus item id,
  not unique: the product SKU is `DZ-<item id>` and already unique, and adding a unique
  constraint to a populated table makes `prisma db push` stop for a data-loss confirmation.
  Both columns are filled for existing rows too (see the catalog job, step 10), because the
  leaf category cannot be derived from a SKU.
- a hash of the content last copied from Daraz (title, description, brand, pictures).
- `featuredByAdmin`: the admin's manual switch (decision 5). Separate from `isFeatured`,
  which the sync keeps rewriting for TrendWave.
- `rankScore`: the stored score.

**Product variant** gains the Daraz SKU id and the Daraz item id as plain columns. The item
id is needed on the variant because a merged family's variants come from different Daraz
items (TrendWave's "Base : A", "Base : B" listings), and piece 4 writes stock back per item
and SKU.

**Shop** gains:

- `listed` (default off).
- `publicSince`: the first moment the shop's state was anything but `hidden`, that is, the
  first moment a customer could have seen it. Stamped once and never moved. "Joined" on the
  store page and the new-shop lift both count from it. They do not count from the day the
  admin listed the shop: a shop is listed well before the switch goes on, so that its
  pictures and reviews can be prepared, and a clock that ran while nobody could see the shop
  would use up the lift decision 7 promises.
- `catalogSync` (default off): whether the shop's Daraz catalog is copied at all. Off is the
  safe value for a row nobody has configured. It is switched on by the backfill for the house
  shop, by the admin for any other shop, and by piece 1's connect flow when a shop is first
  connected to Daraz, once that flow is open to outside sellers; so a connected shop's
  catalog is copied without anyone remembering a second switch (decision 3).
- the time the backfill wrote this shop's settings (empty until then).
- `pricePercent` (default 0): the price rule.
- `tier` (`NEW`, `RISING`, `TRUSTED`, `TOP`; default `NEW`) and `dailyOrderLimit` (a number,
  or empty for no limit). The stored limit is always the one in force. For a shop of an
  outside vendor, choosing a tier fills in that tier's default and the admin may then type
  another. For the platform's own shops choosing a tier never touches the limit.
- `featured`: the admin's switch per shop.
- when the catalog was last copied successfully, with what result, and a note.
- counts kept by the ranking refresh for the public pages: products, review count, average
  rating. The vendor panel and the admin count products live instead, so those figures are
  right before the refresh job exists.

**Shop follow**: customer id, shop, time. One row per customer per shop. Deleted with the
shop. Like the wishlist it holds a bare customer id.

**Shop day order**: shop, order id, a Nepal calendar date, a buyer key (the customer id, or
the phone number of a guest), and whether the row counts. One row per shop per order. The
day's count for a shop is the number of counting rows for that date.

**Price history** gains an optional shop reference. Empty means the house shop.

`sync_runs.shop_id` already exists and is used as is.

A product with no shop is treated everywhere as the house shop's. After the backfill no such
product exists, but four older import scripts and any future mistake could still create one,
and "belongs to the platform" is the only safe reading. The catalog job never creates one
for a vendor shop: its insert requires a shop. The single exception is the house run on a
database that has no house shop yet (the second site, or the minutes before the backfill),
where it behaves as today's script does and the backfill picks the rows up later.

### How products stay unique (decision 15)

- Product SKU stays `DZ-<item_id>`, variant SKU `DZ-<SkuId>`, slug
  `<slugified name>-<item_id>`, for every shop. Slugs never change after creation, even when
  Daraz changes the title, so URLs and the apps' "recently viewed" keep working.
- Every read and write of the pipeline is scoped by shop id. The prefix test survives only as
  "this product came from a Daraz mirror", never as "this is TrendWave's". It is not removed
  either: after the backfill the house shop also owns every product made by hand in the
  admin, and those must stay outside the sync. So every statement of the house run keeps
  `sku LIKE 'DZ-%'` and adds the shop (`shop_id` is the house shop or empty). A house
  statement scoped by shop alone would hide every hand-made product as "gone from Daraz",
  count them in the half-catalog guard, re-flag them and switch their stock tracking off.
- Before planning, the job looks up who owns each product SKU and variant SKU of the Daraz
  answer. If another shop owns one, that product is skipped and named in the run's summary as
  "already listed by another shop".
- One case is resolved by itself, because it can be proved and would otherwise wedge a
  seller for good: piece 1 lets a seller account be connected to a new shop once the old one
  is archived or disconnected, and a shop that has products is always archived, never
  deleted. When the owning shop belongs to the same vendor, was connected to the same Daraz
  seller id, and is archived or no longer connected, the product row is moved to the new shop
  (its id, slug, reviews and wishlist rows survive) and the run says "MOVED from <old shop>".
  Every other owner stays a refused conflict; nothing is ever moved between vendors, or away
  from a shop that is still connected.
- For what remains, the admin has one tool: "Delete this archived shop's catalog", on an
  archived shop of an outside vendor, behind a typed confirmation.
- The existing "a variant that turns up under another product has moved there" behaviour is
  kept, but only between products of the same shop.
- The seller SKU is not read, stored or compared.

### Who is visible, listable and orderable

One pure function decides a shop's public state from its row, its vendor's row, the switch,
today's count and the time:

| State | Meaning | When |
|---|---|---|
| `hidden` | Nothing of it is public. Store page and product pages answer 404; products are in no list, feed, sitemap or count. | Shop `ARCHIVED`; vendor not `ACTIVE`; shop not `listed`; or the vendor is not the platform and marketplace is off. |
| `closed` | Pages open and say why the shop is not taking orders. Products are in no search, category or home row. | Otherwise, and only while marketplace is on: the shop is at or over its daily limit (`limit`); or, vendor shops only, the shop is `PAUSED` (`paused`), or its catalog has not been copied successfully for 3 days (`stale`). |
| `open` | Visible and listable. | Otherwise. |

Three points in that table are deliberate:

- **While marketplace is off, the platform's own shop is never closed.** Its daily limit is
  not applied until other sellers are visible. Nobody else is on the store, so no fairness is
  lost, and decision 9 ("TrendWave keeps selling exactly as today") holds whatever the admin
  typed into the limit field. Once marketplace is on, the limit applies to it like any other
  shop. It follows that a shop can be `closed` only while marketplace is on, which is exactly
  when the pages can say so: the closed state is never silent.
- **`stale`.** Nothing else ties a shop's public state to whether its catalog is still being
  copied. When a seller's connection lapses, the run keeps failing, the copy is switched off,
  or the shop comes back from a pause, prices and stock would be shown as current for weeks.
  So a vendor shop whose last good copy is more than 3 days old (or that has never had one)
  is closed with the notice "This shop's listings are being updated." until the next good
  copy. The platform's shops are exempt, so TrendWave is unchanged. Piece 4 makes vendor
  products orderable by changing one function, and must never sell at a frozen price.
- For the platform vendor's shops `PAUSED` keeps its piece 1 meaning (the Daraz orders copy
  stops and nothing else). For every other shop this piece settles what piece 1 left open:
  pausing also stops the catalog copy and closes the shop on the storefront, like a holiday
  mode. The shop page in the panel says so next to the button.

A server module loads all shops once per request, applies that function, and hands out a
**scope**: the ids of visible shops, of listable shops, of orderable shops, of the platform
vendor's shops, what a product with no shop gets, and why each closed shop is closed. The
scope is built by a second pure function, so that legacy mode is tested like the rest. Every
public query takes its filter from the scope, and there are exactly four filters:

- **listable**: a list for browsing (search, category, home row, deals, flash rail, trending,
  category counts and pictures) includes a product when it is active and its shop is open;
- **saved**: a list of things the customer or the shop itself already holds (the wishlist,
  "recently viewed" and every lookup of several products by their ids or slugs, the followed
  shops list, and a shop's own store page) includes a product when it is active and its shop
  is visible, open or closed, and each such product says whether it is taking orders. A shop
  that closes for the day must not empty a customer's wishlist or its own store page;
- **page**: a page or a lookup of one product by id or slug answers when the product's shop
  is visible. For a non-platform vendor's product it must also be active. Platform products
  keep today's behaviour exactly, including that an inactive one still opens;
- **orderable**: see below; the Facebook and Google feed uses it.

Each is an addition to the filter the query has today, never a replacement: a query that
says "active" today still says it.

With marketplace off, the visible, listable and orderable shops are the house shop alone (the
Bala Pasa shop is not listed and has no products), so every filter returns exactly today's
rows.

**Legacy mode.** When the database has no house shop, or the house shop is not backfilled,
the scope does not consult `listed`, the tier or the limit at all: products with no shop and
the house shop's products are visible, listable and orderable as today, every other shop is
hidden, and marketplace is off. This is what makes the deploy safe (see "Deployment and
rollback"): new code on unmoved data is today's store, not an empty one.

If the scope cannot be loaded the request fails the way a failed product query fails today.
It never falls back to "show everything".

**Orderable** is a separate rule and does not depend on the switch (decision 9): a product
may be ordered only if its shop belongs to the platform vendor and that shop is `open`.
Piece 4 changes this one function. It is enforced in:

- `priceOrderLines` in `src/lib/order-pricing.ts`, the single gate every customer order
  passes on web and app. A blocked line is refused with the message used today for an
  unavailable item, or, for a closed shop, "<shop> is not taking orders right now. Please
  remove its items and try again."
- the stock-deducting statement in the order transaction, as a second lock.
- `POST /api/products/cart-flags`, which reports such a product as `active: false` plus a
  new `reason` and the shop's name. Both the web cart and today's app already block checkout
  on `active: false`. The web cart and checkout read the reason, because "Was taken off
  sale" is false for a product that is back at midnight and makes the customer delete it:
  for `closed` they say "<shop> is not taking orders today. Keep it in your cart for
  tomorrow, or remove it to check out the rest."; for `not-open`, "Ordering from this shop
  has not opened yet." Without a reason the text is today's.
- the POS search and sale, and the admin "add item to an order" route.
- the product page itself: a product that is `not-open` (a vendor's, before piece 4) is
  rendered without buy buttons from the first day its page can open. That fact does not vary
  by viewer or by hour, so it is part of the cached page and needs no browser fetch.

### The catalog job (decisions 3, 10, 16)

`syncShopCatalog(db, shop, options)` is today's `daily-sync` body with the shop passed in.
The pure parts (`mergeFamilies`, `mapProduct`, `planSync`, `chooseFlags`, `limitSitePlan`)
are not changed and keep their tests. Before anything is generalized, a characterization
test pins what they produce from an invented Daraz catalog, and the generalized code must
reproduce it for the house shop.

What a run does for one shop, in order:

1. Take a per-shop advisory lock. If another run holds it, say so and stop without recording
   anything. (New for TrendWave too: today the admin's "Sync now" can overlap cron.)
2. Get the token: the house shop exactly as today (`getAccessToken(db, 'trendwave')`, legacy
   fallbacks kept); any other shop from its connection. Renewal follows the existing rule and
   happens only where `DARAZ_TOKEN_RENEW=1`.
3. Fetch the whole catalog (`GET /products/get`) and map it. **Families are merged for the
   house shop only.** `mergeFamilies` is a rule written for TrendWave's own naming habit: any
   single-SKU items whose titles share the text before " : " become one website product. On a
   stranger's catalog it would fuse "New Arrival : Ladies Bag" and "New Arrival : Men's
   Watch" into one product called "New Arrival", against decision 1 and with no editor for
   the seller to undo it. A vendor shop's Daraz items map one to one.
4. Apply the shop's price rule to the mapped products.
5. Look up who owns the SKUs of the answer; move the one provable case and set conflicts
   aside (see "How products stay unique").
6. Load what the site has for this shop only: for the house shop, its `DZ-` products; for a
   vendor shop, all of its products. The "hide what is gone" rule compares one shop with
   itself, and so does the "Daraz returned less than half" guard. That guard was sized for
   TrendWave's hundreds of products; for a seller with six products who retires four it would
   refuse every morning for ever. So for a vendor shop it is skipped while the shop has fewer
   than 20 active products on the site and Daraz returned at least one, and it can be
   overridden for one run with `--accept-shrink`, a command the admin sees next to the
   failure. An empty Daraz answer is always refused without that flag. The house shop's guard
   is today's, unchanged.
7. Plan with `planSync`, trim with the shop's switches.
8. In one transaction: prices and sale window, hold log, hide and restore, variants, new
   products. New products of a vendor shop get no supplier. The house shop's keep the
   "Daraz TrendWave" supplier. Category names for new products come from a second injected
   read (`GET /category/tree/get`), the only other Daraz call; a fixture run is handed a
   function that reads the fixture file instead, so it makes no network call at all.
9. After it: stock, for this shop's products only. Then the homepage flags ("new" and
   "featured"), for every shop by the same function and the same counts, each shop over its
   own active products; the house shop's under its switch in Settings as today. A vendor's
   flags are invisible while marketplace is off, and with it on they are what makes the
   "Featured products" row, `featured=true` and the "New" badge one rule for every shop
   rather than something only TrendWave has.
10. For every shop: fill the Daraz item id and leaf category id on its products, and the item
    and SKU ids on its variants, wherever they are still empty, from the catalog just read.
    The leaf category cannot be worked out from a SKU, so without this step TrendWave's
    existing products would never have one, and would be compared on price in different
    groups from everyone else's.
11. For vendor shops only: refresh title, description, brand and pictures of products whose
    Daraz content has changed since the last copy (the content hash). Descriptions of vendor
    shops are cleaned of scripts, event handlers, frames and non-http links before they are
    stored, and cleaned again when the product page is built. TrendWave's stored descriptions
    are not touched.
12. Record the result on the shop (time of the last good copy, status, note) and in
    `sync_runs`.

On a database with no house shop row (legacy mode) `daily-sync.mjs` does not stop. It runs
as today's script does, on the `DZ-` products that have no shop, and creates products with
no shop. Today's script needs no vendor rows, and the new one must not start needing them.
The house shop is found by vendor and slug alone, whatever its status or connection: piece 1
creates TrendWave as `PAUSED` when its Daraz orders were switched off, and for a platform
shop `PAUSED` stops the orders copy and nothing else.

Switches:

- The house shop obeys the switches in Settings, Daraz exactly as today: same keys, same
  meanings, the same `SKIPPED` row when the website sync is off. Its run is recorded as job
  `website` with no shop id, so the admin Daraz page reads it as it does now. Failure alerts
  go to the owner's WhatsApp and Discord as now.
- A vendor shop has no switches of its own beyond `catalogSync` and the price rule: Daraz is
  the master, so prices, new products, hiding, variants, stock and flags always follow. It has no
  price hold: a large price move on Daraz is the seller's own decision and is applied. (A
  price that is not a number at all is still never applied, for any shop.) Its runs are
  recorded as job `catalog` with its shop id, and it never alerts the owner's phone: its
  failure shows on the shop in the vendor panel and in the admin Vendors area.

Things that used to act on "everything" and are now scoped:

- Category pictures (`category-art.mjs`) take their picture from products the public can see.
- Copying pictures to local disk (`localize-images.mjs`) skips products of shops that are
  not listed. An unlisted shop's products keep Daraz's picture addresses.
- The review copy (`reviews-sync.mjs`) reads products of listed shops only, in one queue for
  all of them: the product checked longest ago comes first, never-checked products before
  any other, whoever owns them. That job reads Daraz's public pages slowly and stops at the
  first block, which is its normal ending. If the house shop went first, its whole catalog
  would be re-read every run and a seller with 2,000 Daraz reviews would show "No reviews
  yet" for ever, with rating a fifth of the score.
- `import-website.mjs` and `regroup-categories.mjs` act on every product and category. They
  are one-off tools from before shops existed. Each gets a guard that refuses to run when any
  product belongs to a shop other than the house shop.
- The price push to Daraz is offered and executed only for products of the house shop, so a
  vendor's product is never pushed with the owner's token. The push itself is unchanged.
- Held prices on the admin Daraz page, approve, reject and "approve all" read and write the
  house shop's rows only.

Which shops `catalog-sync.mjs` copies: connection `CONNECTED`, shop `ACTIVE`, vendor
`ACTIVE`, `catalogSync` on, and not the house shop. One shop failing does not stop the next.
Shops run one after another because they share one app key. The Bala Pasa shop has
`catalogSync` off: its catalog is TrendWave's again, and copying it would only double every
product, picture and review. Two things keep that true even when steps go wrong:
`catalogSync` is off for any row nobody configured, and `catalog-sync.mjs` refuses to run at
all, with a clear message, until the house shop is backfilled.

The job can also read a catalog from a file (`--fixture`). That is how the vendor path is
proved without an outside seller and without calling Daraz. A fixture run, the seeds, the
storefront snapshot and the isolation check are developer tools and must be unable to touch
the live database. "The database host is localhost" does not establish that (see
Constraints), so they share one guard: they run only where the developer has opted in with
`ALLOW_SEED_DB=1` in `.env.local`, and never when `NODE_ENV` is `production` or the working
directory is under `/www/`, whatever the host. The host test stays as a third condition and
reads the same connection string the script connects with (`DIRECT_URL`, else
`DATABASE_URL`).

Schedule: `daily-sync.mjs` keeps its line. `catalog-sync.mjs` gets a new daily line at a
minute when the orders job is not starting (06:50 is suggested), because token renewal is
not serialized between cron processes.

### The price rule (decision 3)

Website price = Daraz price × (1 + percent ÷ 100), rounded to a whole rupee, never below 1.
It is applied to the regular price, the sale price and every variant that has its own price,
after mapping and before planning, so the diff, the hold and the price history all work on
website prices.

- Percent 0 skips the step entirely: the mapped product is passed on untouched, not rounded.
- If rounding leaves a sale price that is no longer below the regular price, the sale is
  dropped for that product.
- Allowed range −50 to +100, one decimal place.
- Only an owner of the shop's vendor can change it. A change takes effect at the next
  catalog copy, and the Products view says so.
- The house shop's percentage is fixed at 0 and cannot be edited: the price push writes
  website prices back to Daraz, and a rule other than 0 would feed itself. Its view says
  "Website prices for this shop are managed in Settings, Daraz."
- A vendor's percentage is private to that vendor and the admin.

### Ranking (decisions 5, 7, 8)

Ranking applies when marketplace is on and no explicit sort was chosen (or `sort=best` was
asked for). With marketplace off every list keeps today's order.

**Order of a list.** Items are compared by these keys, each one deciding only when all
earlier ones tie:

1. In stock before sold out. Sold out is the existing rule: inventory is tracked and stock is
   zero or less.
2. In search only: the match tier from `product-search.ts`, 4 down to 1.
3. The total score, higher first: the stored score plus, in search only, the follower lift.
4. In search only: closeness of the spelling match.
5. Newer listing first, then product id, so the order is always the same for the same data.

A shop that is `closed` or `hidden` is not in the list at all, whatever its score.

**The stored score.** Each part is a number from 0 to 1.

- *Price.* This is the largest weight, so it must not be something a seller can set with a
  trick. Four rules see to that.
  - *The price that is scored is a representative one, not the lowest.* The product's stored
    price is its cheapest SKU, so one Rs 10 "sticker only" variant on a Rs 1,500 listing
    would otherwise buy the full price score. `shown` is the median of the prices of the
    product's active, in-stock variants (a variant with no price of its own counts at the
    product's price); for a product without variants it is the product's price. Where the
    product's live sale price applies it replaces the product's price in that sum.
  - `landed = shown + delivery`, where delivery is 0 when `shown` reaches the store's
    free-delivery threshold and otherwise the store's standard delivery charge. The
    per-product "free delivery" flag is ignored here: only the admin can set it and vendor
    products cannot be edited, so it would be an input no outside seller can have. Piece 4
    replaces both with the shop's own delivery terms.
  - *A product is compared with other sellers, never with its own shop.* Products are grouped
    by Daraz leaf category, or by site category when that is unknown. For a product of shop
    S in group G, `m` is the median landed price of the listable products in G that belong
    to shops other than S. A shop with many listings therefore cannot move the median it is
    measured against. With fewer than 5 such products there is no comparison and the price
    part is 0.5.
  - *An extreme outlier is not rewarded.* `landed` below `0.3 × m` scores 0.5, not 1: that is
    a phone case filed under phones, or bait, not a bargain. Otherwise
    `price = clamp(1.5 − landed ÷ m, 0, 1)`.

  The group stays the Daraz leaf rather than the site category because a new product's site
  category is Daraz's top level ("Mobiles & Tablets"), where a case would always beat a
  phone. The leaf is the seller's choice on Daraz, where Daraz itself polices it; the
  outlier rule covers what slips through.
- *Sales.* `u` = the number of distinct website orders containing the product that were
  placed in the last 30 days and have reached `DELIVERED`. Quantity does not count: one order
  of 50 units is one. Orders that are `PENDING`, `CONFIRMED`, `PROCESSING`, `SHIPPED` or
  `CANCELLED` do not count, so an order nobody paid for or accepted at the door buys nothing.
  `sales = min(1, ln(1 + u) ÷ ln(51))`. (`/api/products/trending` is not a model for this:
  it counts every order row, cancelled ones included.) Until piece 4 creates vendor orders
  this part can be earned by the platform's shop alone. That is a fact of this piece, stated
  here so nobody claims parity before then.
- *Rating.* With rating `r` and `n` reviews: `rating = ((r × n) + 3.5 × 5) ÷ (n + 5) ÷ 5`.
  No reviews gives 0.7.
- *Standing.* `NEW` 0.25, `RISING` 0.5, `TRUSTED` 0.75, `TOP` 1.

`base = 100 × (0.30·price + 0.25·sales + 0.20·rating + 0.25·standing)`

Lifts, added to the base:

- *New shop* (decision 7): `15 × max(0, 1 − d ÷ 28)`, `d` = days since the shop's
  `publicSince`, the first moment customers could see it. Fifteen points on its first public
  day, none after four weeks. A shop listed a month before the switch goes on still gets
  the whole lift; unlisting and relisting does not start it again.
- *Featured* (decision 5): 10 for a product the admin featured by hand, plus 5 when its shop
  is featured. The automatic "featured" flag the morning sync writes gives no lift.
- *Sponsored*: a named input that is always 0 in this piece. Piece 4 fills it.

`rankScore = base + lifts`.

- *Follower lift* (decision 8), not stored: 8 points for products of shops the signed-in
  viewer follows, in that viewer's search results only. Because it is added inside key 3 it
  can never move a sold-out product above one in stock, never beat a better search match,
  and never bring back a closed shop.

Worked examples the tests use:

- Landed equal to the median, no sales, no reviews, tier `NEW`, shop public long ago, no
  flags: `100 × (0.15 + 0 + 0.14 + 0.0625) = 35.25`.
- Landed half the median, 50 delivered orders, rating 5 from 95 reviews, tier `TOP`:
  `100 × (0.30 + 0.25 + 0.197 + 0.25) = 99.7`.
- The first example in a shop that became public 14 days ago: `35.25 + 7.5 = 42.75`.
- Landed a quarter of the median (an outlier), otherwise as the first example: the price
  part is 0.5, so again `35.25`.

Every shop's products go through this function with that shop's own tier, dates and flags.
There is no branch for the platform (decision 5).

**What the same rule does not make equal.** The formula has no platform branch, but its
inputs are not level in this piece, and the owner should decide with the numbers in front of
them (question 8):

- Tiers are set by hand (decision 6). The backfill proposes `TOP` for TrendWave, the one
  established shop. `TOP` is worth 25 points against 6.25 for `NEW`. On its first public day
  a new seller's lift of 15 leaves an otherwise identical product 3.75 points behind
  TrendWave's; after four weeks, 18.75 behind. Closing 18.75 points on price alone needs a
  landed price 62.5% of the median lower.
- The sales part (up to 25 points) can be earned only by the platform's shop until piece 4.
- Because tiers are not measured yet, **the tier's name is not shown to customers in this
  piece**: no "Top seller" or "New seller" on tiles, the "Sold by" box or the store page. A
  hand-set tier still drives the daily limit and the standing part, and is shown to the
  vendor and the admin. Piece 4, which scores tiers from courier data, turns the public
  label on. A label that looks earned and was assigned by a script to the owner's own shop
  is the "knowingly false tier badge" the anti-goals forbid.

**Refreshing the score.** A refresh function loads every active product's inputs, computes
medians and scores with the pure function, writes scores that changed, updates each shop's
product count and rating, and stamps `publicSince` on any shop that is public and has none.
It runs at the end of every catalog run, hourly from cron, and from the admin routes that
change a tier or a featured switch.

**Rows and variety.** A row of 8 (home rows, the followed row) takes its candidates, orders
them by the keys above, then allows at most 3 products per shop; if that leaves the row
short it is filled with the next best regardless of shop. With one shop visible the rule
changes nothing.

- "Newly added": candidates are the 40 newest listable products.
- "Featured products": candidates are products flagged by the sync or by the admin, with
  today's fallback when there are fewer than 4. Every shop's catalog run sets the sync's
  flag by the same function over that shop's own products (the catalog job, step 9), so
  with marketplace on this row, `featured=true` and the "New" badge are open to every shop,
  and the limit of 3 per shop keeps one shop from filling the row.
- "Flash deals" and the app's flash rail: today's candidates, with the same per-shop limit,
  so one shop's permanent Daraz discounts cannot fill the rail.
- "Trending" keeps its own popularity formula and gains only the visibility filter.

**The apps and `sort`.** `sort=newest` keeps meaning newest. A new value `sort=best` asks for
the ranking. The web defaults to it when marketplace is on. The customer app keeps getting
`newest` until a release sends `best`; in the meantime it still gets the visibility and
daily-limit rules, because those are filters, not sorts.

### Tiers and the daily limit (decision 6)

| Tier | Name (vendor panel and admin; public from piece 4) | Default daily limit |
|---|---|---|
| `NEW` | New seller | 10 |
| `RISING` | Rising seller | 30 |
| `TRUSTED` | Trusted seller | 100 |
| `TOP` | Top seller | none |

The admin sets the tier, and may set any limit. Nothing sets either automatically in this
piece.

**The day** is the Nepal calendar day (UTC+5:45). A shop that closes at 4 pm opens again at
midnight Nepal time.

**The counter.** It is kept by order, so that it cannot be drained or padded:

- `recordShopOrder(shop, order, buyer, time)` records that this order counts for this shop
  on that Nepal day and returns the day's count and whether the limit has now been reached.
  Recording the same order again changes nothing. One order counts once, however many items
  it has.
- **Only a real order is recorded.** An order is real once it is paid (eSewa or Khalti
  verified, or paid in full from store credit) or, for cash on delivery, once it has been
  confirmed (status `CONFIRMED` or later). An order that was merely placed is not counted.
  Guest checkout is allowed here, so counting at placement would let a rival place ten
  anonymous cash-on-delivery orders at five past midnight and switch a new seller off for
  the day, every day, at no cost.
- **One buyer counts at most twice per shop per day.** The buyer is the customer account,
  or for a guest the phone number on the order. A third order from the same buyer that day
  is recorded but does not count.
- `releaseShopOrder(shop, order)` takes an order out of the count when it is cancelled, or
  marked unpaid or fake, before it is dispatched, and only if it was counted for today's
  Nepal day: yesterday is not rewritten. (Daraz does not give a cancelled order back; here it
  is given back the same day because otherwise a cancelled fake order still costs the seller
  a place.)

**The rule.** A shop is over its limit when it has a limit and today's count is at or above
it. Being over the limit makes the shop `closed` (see the state table), except that the
platform's own shop is not closed by its limit while marketplace is off. Two orders counted
in the same instant at one below the limit can both be accepted: the limit is a brake, not
a lock. Piece 4 may tighten that inside its own transaction. Orders that are placed and not
yet real are outside the count; whether to brake on those as well (for example by holding
orders above the limit for the next day) is piece 4's to decide.

**What feeds it in this piece.** Only the platform's own website orders, through one
best-effort function that brings the count in line with an order's current state. It is
called after an order is placed (which records an order already paid), after a payment is
verified, after staff change an order's status, and after a customer cancels. A failure
there is logged and never fails the request. This gives the admin a real "orders today"
figure for TrendWave and runs the counter in production before piece 4 depends on it.
TrendWave has no limit after the backfill. If the admin gives it one, that limit starts to
bite when marketplace goes on, and the admin control says exactly that before it is saved.

Nothing counts for an outside vendor, because nothing can be ordered from one. The vendor
panel and the admin page say this in words rather than show a "0 of 10" that looks like a
live measurement.

**What piece 4 must do:** call `recordShopOrder` once per shop per order when a vendor's
order becomes real (paid, or cash on delivery confirmed), passing the buyer; call
`releaseShopOrder` when such an order is cancelled or marked fake before dispatch; when a
record reports the limit reached, or a release reopens a shop, call
`revalidatePath('/', 'layout')` so home rows follow within the request instead of within
five minutes. It may add a cap by network address to the buyer cap; this piece has no
address to key on.

### Follows (decision 8)

- A signed-in customer can follow any visible shop and unfollow any shop they follow.
- `GET /api/shops/[slug]/state` is the one small uncached read the browser makes on a product
  page or store page: is the shop taking orders (and if not, why), how many followers, and
  whether this viewer follows it (unknown when signed out).
- `POST` and `DELETE /api/shops/[slug]/follow` follow and unfollow. Both are safe to repeat.
  They answer with the new state and count. Signed out: 401.
- A signed-out visitor who presses Follow sees "Sign in to follow shops" and is sent to
  `/login?returnTo=<this page>`. (`returnTo` is the only parameter the login page honours;
  the wishlist's `next` and `redirect` are silently ignored today and are not copied.)
- **The intent survives signing in.** Before leaving, the button remembers "follow this
  shop" for this browser tab. Back on the page and signed in, it follows once, forgets the
  intent, and says "You now follow <shop>". The visitor does not have to notice and press
  again. Most signed-out shoppers here have no account (guest checkout is the norm), and the
  login page hands `returnTo` on to the register page, which today ends at `/account` and
  ignores it. So the register page returns to the remembered page when, and only when, such
  an intent is pending. Without one it behaves as today, which keeps the off state untouched
  (making it honour `returnTo` in general is in question 7). The "Save for later" button of
  the closed notice works the same way.
- `/account/following` lists followed shops with an Unfollow button, linked from the account
  hub.
- The homepage row "From shops you follow" is fetched in the browser. It shows up to 8
  products from followed shops that are listable, ranked as above. It renders nothing for a
  signed-out visitor, for a customer who follows nobody, or with marketplace off.
- The follower count is public. Who follows a shop is not shown to anyone, the vendor
  included.

### Public surfaces

Everything in this section appears only with marketplace on, uses theme tokens only (surface,
ink, the remapped slate ramp, the accent, the hairline, Tailwind radius classes, status tints
at the remapped steps), carries no decorative gradient outside `.th-decor`, and is checked in
all six themes and at 360px.

**Homepage additions (decision 12).** The eight existing sections stay. Two are added:

```
Featured shops                                        All shops →
┌────────────┐ ┌────────────┐ ┌────────────┐ ┌────────────┐
│  (logo)    │ │  (logo)    │ │  (logo)    │ │  (logo)    │   one row; scrolls
│ Gadget     │ │ Kitchen    │ │ TrendWave  │ │ …          │   sideways on phones
│ House      │ │ Corner     │ │            │ │            │
│ ★ 4.6      │ │ ★ 4.4      │ │ ★ 4.7      │ │            │
│ 214 items  │ │ 88 items   │ │ 640 items  │ │            │
└────────────┘ └────────────┘ └────────────┘ └────────────┘

From shops you follow                                   Manage →
[card] [card] [card] [card]
[card] [card] [card] [card]
```

"Featured shops" lists shops the admin featured first, then by tier and followers, up to 8.
The tier orders the row and is not printed on the tile (see Ranking). A shop with no reviews
shows "No reviews yet" in place of the stars. It is hidden when fewer than 2 shops are
visible. Both rows are theme sections like the
others, so the admin can move or hide them in Appearance. A theme saved before they existed
must still show them: the saved theme records which sections it knew about, and a section it
never knew is inserted at its default place instead of being treated as hidden.

**Product card (decision 1).** One new line, under the price, in all four card variants:

```
┌───────────────┐
│   [picture]   │
├───────────────┤
│ BRAND         │
│ Product name  │
│ on two lines  │
│ ★ 4.6 (120)   │
│ Rs 1,250 1,500│
│ ⌂ Gadget House│  ← shop icon and name, one line, cut with … when long
└───────────────┘
```

The line is text, not a link (the whole card is already one link). It has a reserved height
so cards in a row stay aligned. The same line is added to the inline cards on the product
page's related rows and on the wishlist page.

**Product page "Sold by" box (decision 1).** Under the buy buttons:

```
┌ Sold by ───────────────────────────────────────────┐
│ (logo)  Gadget House                    [ Follow ] │
│         ★ 4.6 (312 reviews) · 1,240 followers      │
│         214 products · Joined March 2026           │
│         Visit store →                              │
└────────────────────────────────────────────────────┘
```

The page's structured data names the shop as the seller.

**The "not taking orders right now" state (decision 6).** When the state route says the shop
is not taking orders, the buy buttons are replaced:

```
┌────────────────────────────────────────────────────┐
│ || Not taking orders right now                     │
│    Gadget House has reached today's order limit.   │
│    It opens again tomorrow.                        │
│    [ Follow this shop ]         [ Save for later ] │
└────────────────────────────────────────────────────┘
```

For a paused shop the second line reads "This shop is taking a break."; for a shop whose
catalog copy is stale, "This shop's listings are being updated."; for a vendor product
before piece 4, "Ordering from this shop has not opened yet." The same notice shows as a
band under the store page's header. The server refuses the order regardless of what the
page shows.

The notice must not be a dead end:

- "Save for later" puts the product in the wishlist, and it is still there when the customer
  looks: the wishlist shows saved products of any visible shop, open or closed, with "not
  taking orders right now" on the ones that are closed. A wishlist filtered to open shops
  would lose the product at exactly the moment it was saved.
- Signed out, "Save for later" and "Follow this shop" go to `/login?returnTo=<this page>`
  and finish what was asked after sign-in or registration (see Follows). The wishlist heart
  that exists today is left as it is (question 7).
- The cart and checkout name the reason (see "Who is visible, listable and orderable")
  instead of telling the customer the product was taken off sale.
- A closed shop's own store page still lists its products, so a follower who arrives from
  `/account/following` can save something for tomorrow.

The notice is driven by the shop's state alone. Since a shop can be closed only while
marketplace is on, there is no case where a shop is closed and the page has no place to say
so.

**Store page (decision 2)** at `/shop/<slug>`:

```
┌──────────────────────────────────────────────────────────┐
│ (logo)  Gadget House                         [ Follow ]  │
│         ★ 4.6 (312 reviews)                              │
│         214 products · 1,240 followers · Joined Mar 2026 │
├──────────────────────────────────────────────────────────┤
│ [ Search in this shop…              ]  Sort: Best match ▾│
│ (All) (Phone cases 40) (Chargers 22) (Audio 18) (More ▾) │
├──────────────────────────────────────────────────────────┤
│ [card] [card] [card] [card]                              │
│ [card] [card] [card] [card]             ‹ 1  2  3 ›      │
└──────────────────────────────────────────────────────────┘
```

Rendered per request (it reads its query string), 24 per page, same sorts as `/products`.
The rating is the review-weighted average of the shop's products. "Joined" is the shop's
`publicSince`, the first day customers could see it. An empty shop says "This shop has no
products yet." A hidden shop is 404. A closed shop's page opens, shows the notice band and
still lists its products (the "saved" filter, not the "listable" one): saying "no products
yet" about a shop that is merely closed for the day would be false.

**Shops directory** at `/shops`: every visible shop as the same tile as the featured row,
featured first, then tier, then followers.

**Sitemap, feed, robots.** Both keep the filter they have today and add the shop to it. The
sitemap lists **active** products of visible shops (it lists only active products today, and
a product the sync hid must not be handed to Google), and store pages when marketplace is
on. The Facebook and Google feed lists active, orderable products: the platform vendor's
shops that are open, so not an unlisted platform shop either, with the same ids as today.
`/vendor` and the admin preview are disallowed for robots.

### Public product shape and the apps (decisions 11, 14)

One module defines what a public product looks like and every public endpoint uses it.

- It selects columns by name. A column added to `Product` later is not public until someone
  adds it there.
- Keys the endpoints send today all stay. Private ones stay as keys with empty values:
  `costPrice`, `supplierId`, `supplier`, `barcode`, `lowStockThreshold` are null for anyone
  who is not staff. Internal tags (those starting with `_`) are dropped.
- **There are two shapes, not one, because the endpoints differ today.** A list item is what
  `GET /api/products` sends. A detail answer (`GET /api/products/[id]` and
  `GET /api/products/slug/[slug]`) carries much more, and the customer app's product screen
  is built from exactly that: `options`, `variants` (every one, inactive included, with all
  the fields they have today), `plan`, the whole `category` row, `canReview`, and on the id
  route the ten latest `reviews` (each with a `user`, filled in as "Daraz buyer" for a review
  copied from Daraz) and `bundleComponents`. The detail shape names every one of those
  explicitly. A detail answer built from the list shape would have no variants: the app
  would show the base price for a product whose variants have their own, and the order would
  then be refused as "the price has changed".
- Each endpoint keeps its own behaviour towards an ended sale. The list route hides a sale
  price whose window is not live; the two detail routes send it as stored. Neither changes
  here: a price the app shows changing with the switch off is the kind of correction that
  waits for the owner (question 7).
- Added keys: `shop` (`id`, `name`, `slug`, `logo`) and `takingOrders`. They are sent whether
  marketplace is on or off; an API field is not something a customer sees. Added query value:
  `sort=best`. `isFeatured` is true when either the sync or the admin featured the product.
- Staff mode (`admin=true` with a staff session) is unchanged, with one addition: without a
  `shop` parameter it returns the platform vendor's products, which is today's result set,
  so the staff app sees exactly what it sees now. `shop=<id>` shows another shop.
- The public reads by id and slug apply the visibility rule and answer 404 for a hidden
  product to anyone who is not staff.
- Three admin screens call the public mode today (inventory, the coupon product picker, the
  bought-together picker in the product form). They move to staff mode so that a shop closing
  for the day never empties an admin screen.
- Staff editing: a product of a non-platform vendor's shop is owned by its Daraz mirror.
  `PATCH` accepts only `featuredByAdmin` for it and `DELETE` is refused, with "This product is
  copied from the seller's Daraz shop and cannot be edited here." Platform products are
  edited as today. Products created by staff get the house shop.
- That holds for every staff door that writes products, not only the edit form. Bulk delete,
  "delete products without pictures", "delete all products", the danger zone's product wipe,
  the AI bulk description and FAQ writers and their single-product versions, the inventory
  adjustment, the spreadsheet import and the export all act on the platform's products only
  (no shop, or a platform shop), through one shared filter. Otherwise the AI writer, which
  takes "active, no AI text yet, newest first", would pick up every freshly copied seller
  product and replace the seller's description for good (the content hash is of the Daraz
  text, so the next copy would not restore it), and a deleted seller product would come back
  next morning under a new id with its reviews and wishlist rows gone. A seller's catalog is
  removed only by the archived-shop tool (see "How products stay unique").

What the shipped apps cannot show (not a defect of this piece; listed so nobody is surprised
when the switch goes on): the shop's name, "Sold by", "not taking orders", follow, store
pages, and the ranking. With marketplace on they would list vendor products as ordinary
products and stop the customer at the cart check. That is one more reason the switch stays
off in production until piece 4 and an app release.

### Vendor Products view (decision 13)

A new menu entry "Products", shown to members who hold the new per-shop ability
`catalog.view` (owners and managers; packers keep Daraz orders only).

```
/vendor/products
┌────────────────────────────────────────────────────────────┐
│ Products                       Shop: [ Gadget House ▾ ]    │
├────────────────────────────────────────────────────────────┤
│ Copied from Daraz  today 06:52 · OK · 214 products         │
│ Listed on the store: No. The platform lists your shop.     │
│ Tier: New seller · up to 10 website orders a day           │
│ Website orders: selling on the website has not opened yet. │
│                                                            │
│ Price rule   Daraz price  [ -5 ] %      [ Save ]           │
│ A Rs 1,000 item on Daraz shows here at Rs 950.             │
│ Applies the next time your catalog is copied (every morning)│
├────────────────────────────────────────────────────────────┤
│ [ Search products…        ]  (All) (Visible) (Hidden) (Sold out)│
│ ▢ pic  Phone case, clear     DZ-4512…   Rs 950   12 in stock│
│ ▢ pic  USB-C cable 2 m       DZ-4513…   Rs 285   sold out   │
│ ! 2 products were not copied: already listed by another shop│
└────────────────────────────────────────────────────────────┘
```

- Read-only. There is no edit, hide or delete: Daraz is the master.
- The price rule is a form for owners and plain text for everyone else. Managers cannot
  change it, through the page or the API.
- The list shows name, picture, SKU, website price and sale price, stock, variant count and
  whether the product is visible, 25 per page, with search. Never a cost price or supplier.
- Listed state, tier, limit and today's count are shown and cannot be changed here.
- For the house shop the price rule line reads "Website prices for this shop are managed in
  Settings, Daraz." For a shop whose catalog is not copied (Bala Pasa): "This shop's Daraz
  catalog is not copied to the website."
- A failed copy shows its message and when the last good one was. After 3 days without a
  good copy the view also says "Your listings are held back from the store's search and home
  page until the next successful copy."
- The product count in this view and in the admin is counted live, not read from the stored
  figure the ranking refresh keeps for public pages.
- Every read goes through `requireVendor` and a query that takes `VendorAccess` first.

### Admin controls

On each shop of a vendor's page in the admin Vendors area (`ADMIN` only):

```
Gadget House   ● Daraz connected   214 products   copied today 06:52
  List on the store   [ on ]        Copy Daraz catalog   [ on ]
  Tier  [ Trusted ▾ ]   Daily order limit  [ 100 ]  (empty = no limit)
  Featured shop  [ off ]            Website orders today: 0
  Preview store →
```

- For a shop of an outside vendor, changing the tier fills in that tier's default limit
  unless a limit is sent with it.
- **The platform's own shops get the same controls and two protections**, because two of
  these clicks would otherwise take the live store down. The rule is enforced by the server,
  not only by the screen.
  - Changing the tier of a platform shop never changes its limit. The limit stays whatever
    it is until the admin types one.
  - Switching "List on the store" off for a platform shop needs a typed confirmation (the
    shop's name) under the sentence "Your own store will disappear from the site: its
    products leave every list, their pages stop opening and no order can be placed."
  - Giving a platform shop a daily limit needs the same typed confirmation under "With other
    sellers' listings live, your own store stops taking orders after N orders a day and
    leaves search and the home page until midnight. While listings are not live the limit is
    not applied to your own shop."
  This keeps one ranking rule and one limit rule for everyone once the marketplace is on,
  and protects the one store that sells today.
- A shop's `publicSince` is stamped by whichever write first makes it public: listing it,
  reinstating its vendor, or turning the live switch on.
- A shop whose last catalog copy failed shows the failure and, when the failure is the
  half-catalog guard, the exact command that accepts the smaller catalog once
  (`catalog-sync.mjs --shop <slug> --accept-shrink`).
- An archived shop of an outside vendor that still has products shows "Delete this shop's
  catalog", behind a typed confirmation.
- At the top of the Vendors list: the "Vendor listings live" switch with what it does in one
  sentence, and, while piece 4 is absent, a confirmation: "Vendor products will be visible
  but cannot be ordered. The mobile apps will show them as ordinary products."
- In the admin product list: a shop filter, the shop's name on each row when a filter other
  than the platform is chosen, and a "Featured (manual)" switch per product.
- Every one of these writes calls `revalidatePath('/', 'layout')` and, where ranking is
  affected, the score refresh. Because stale cached HTML is the risk, this is checked against
  a production build (`next build`, `next start`) on the local database, not only in the
  development server, which renders every page on every request and would pass either way.

**Preview (decision 9).** Three admin-only pages under `/preview`, outside the public cache,
show what the public cannot see yet, with a fixed "Preview, not public" band and ordering
disabled: a shop's store page (listed or not), a product page, and the product listing as it
would be with marketplace on. They reuse the storefront's own components with a scope that
pretends the switch is on and, for the shop preview, also counts that one shop as visible
when it is not listed. For that to be possible the public pages are built from the start as
components that are handed a scope and a link prefix, with the page file doing nothing but
loading the scope. Nothing about the previews is reachable without an admin session, and
they never write a cache the public reads. The "Preview store" link appears in the admin
when the preview pages exist (Phase B), not before.

### Moving existing data

One script, safe to run any number of times, with a dry run:

- It needs the platform vendor and its `trendwave` shop from piece 1's migration. On a
  database that has neither it says so, changes nothing and ends without an error: that
  store simply stays in legacy mode, selling as today. (The second site may be such a
  database; see below.)
- House shop: `listed` on, `publicSince` at the creation time of its oldest product,
  `catalogSync` on, tier `TOP` (the proposal of question 8), no daily limit, percentage 0.
- Bala Pasa shop: `listed` off, `catalogSync` off.
- Every product with no shop is given the house shop, whether it came from Daraz or was made
  by hand. Daraz item ids and variant SKU ids are filled in from the existing SKUs; the leaf
  category ids, which a SKU does not contain, by the next catalog run.
- These shop settings are written once per shop, and the fact that they were written is kept
  **on the shop row itself**, as the time of the backfill. It is not kept in `app_settings`:
  a marker stored apart from the columns it vouches for survives when those columns are
  lost, and the next run would then trust defaults nobody chose. Kept on the row, losing the
  columns loses the marker, and the next run writes the settings again. A later run never
  undoes what the admin has since changed. Assigning shop-less products runs every time.
- It prints what it did and what it found: products per shop, products with no shop (must be
  0 afterwards).

The house shop's run of the catalog job repeats the "give shop-less Daraz products to the
house shop" step each morning.

Nothing a customer sees changes: same rows, same order, same prices, and no shop name
anywhere because marketplace is off.

### Deployment and rollback

The earlier draft said "the order of deployment has no dangerous moment". That was true of
the old sync script and false of the new web code, which makes the whole storefront depend
on one row. The design now makes it true, in three layers:

1. **Legacy mode in the code.** Until the house shop is backfilled, the scope ignores
   `listed`, tiers and limits and serves today's store. A push to `master` restarts the live
   site on new code and unmoved data; that must be an ordinary day.
2. **The backfill is part of the deploy workflow**, between the schema push and the build.
   It is idempotent, quick, and ends cleanly when there is nothing to do or no platform
   vendor. If it fails, the workflow stops before the build and the old build keeps serving.
3. **Safe values for a row nobody configured.** `catalogSync` off; `catalog-sync.mjs`
   refuses to run before the backfill; the daily limit is not applied to a platform shop
   while marketplace is off.

The second site (`dinesh.mugenstream.fun`) has its own database. If piece 1's platform
migration was never run there, it has no platform vendor: the backfill does nothing, the
site stays in legacy mode, and `daily-sync.mjs` runs as it does today. That is an accepted
resting state, not an error, and the deployment note says how to check which state each
site is in.

Things the deployment note must say because the workflow makes them true:

- A push deploys both sites, one after the other, and can take 40 minutes. This piece adds
  a package, so `npm ci` runs and there is no `node_modules` for 10 to 16 minutes per site:
  every cron job that starts in that window fails once. Cron also runs the new scripts from
  the moment the code is pulled, before the schema is pushed. So the push is timed to finish
  well away from the morning jobs (06:10 to 06:55) and the nightly backup, and the note says
  what a single failed run of the 15-minute orders job looks like and that the next run
  catches up.
- After the deploy: `/api/products?limit=1` has a `total` above 0 and one product page
  answers 200, on both sites.
- **Rolling back.** The workflow runs `prisma db push --accept-data-loss` whenever
  `schema.prisma` changes, so pushing a commit with the older schema drops the shop column
  on products, the Daraz ids, every new shop column, the follows and the day counts. A
  rollback therefore never goes through an older `schema.prisma`: either revert the code and
  keep the schema file (and the backfill script) as they are, or roll back by hand on the
  server (check out, build, restart, no `db push`).
- A rollback of the web code is safe as it stands only while no product belongs to an
  outside vendor's shop. The old code filters on "active" alone, so it would publish every
  vendor product and take orders for them, and the old `daily-sync` would treat every `DZ-`
  row as TrendWave's. If such products exist, first hide them with the script this piece
  ships for that purpose and stop the catalog cron line; after rolling forward again the
  next catalog run restores them.
- Going forward again after either kind of rollback, and what is lost if the columns were
  dropped after all (the admin's hand-set tiers, limits and featured switches; the backfill
  and legacy mode cover the rest).

## What ships first

The work is two phases in one plan.

**Phase A, useful alone, invisible to customers.** Data and the backfill; legacy mode; the
public product shapes (closing today's leaks); visibility and the order gate; the
generalized catalog job; the counter; the vendor Products view and price rule; the admin
controls and the switch (which, turned on, shows nothing new yet because no vendor shop
exists in production). After Phase A an outside seller's catalog can be copied in and
inspected the day Daraz allows them to connect, and nothing public has moved.

Phase A must be coherent by itself, since it may be live for a while:

- If the switch were turned on in Phase A with a vendor shop present, that shop's product
  pages would open before the marketplace face exists. So two protections belong to Phase A,
  not Phase B: a vendor product's page is rendered without buy buttons, with the line
  "Ordering from this shop has not opened yet."; and a vendor's description is cleaned again
  on the server when the page is built.
- Product counts shown to vendors and the admin are counted live, because the stored count
  is written by the ranking refresh, which is Phase B.
- The admin's "Preview store" link arrives with the preview pages in Phase B.

**Phase B, the marketplace face, all behind the switch.** Ranking and the score refresh,
ranked lists and search, follows, the shop on cards, "Sold by", the closed state, store
pages, the directory, the two homepage rows, admin preview, sitemap and feed.

## What piece 4 must provide

- Vendor orders that know their shop, and a checkout split by seller.
- A change to the one "orderable" function, and with it the decision to turn "vendor listings
  live" on in production.
- The counter, fed by its rules and not by a bare increment: `recordShopOrder` when a
  vendor's order becomes real (paid, or cash on delivery confirmed), with the buyer, so the
  cap of two per buyer per shop per day applies; `releaseShopOrder` when it is cancelled or
  marked fake before dispatch on the same Nepal day; the home rebuild when a limit is reached
  or a shop reopens. These rules are fixed here and tested here so that piece 4 feeds a
  counter that cannot be drained by a rival.
- Delivered orders of vendor products in whatever table vendor orders live in, fed into the
  score's sales input as distinct delivered orders, not units.
- The shop's own delivery terms, replacing the store's standard charge and threshold in the
  price part, and bringing back a "free delivery" input that every shop can set.
- Automatic tier and limit from courier data, writing the same two columns the admin writes
  by hand today, and with it the tier's name on public pages.
- The sponsored input of the score.
- Stock written back to Daraz, using the Daraz item and SKU ids this piece stores on every
  variant (a merged family's variants belong to different Daraz items).
- The rule for stale catalogs is already in force for vendor shops; piece 4 keeps it when
  it makes them orderable.
- An app release that shows the shop, the closed state and follow, and sends `sort=best`.
- A way to take down a single vendor product.

## Left to the builder

- Table, column and index names.
- Which existing number is "the store's standard delivery charge" for the price part. If no
  single number exists, a setting with a default.
- The HTML cleaner. No sanitizer is installed today; adding one well-known package is
  expected rather than writing one.
- How often the score refresh runs beyond "after each catalog run and hourly".
- The exact number of days after which a vendor shop's catalog counts as stale (3 is
  proposed), and the size under which the half-catalog guard is skipped (20 is proposed).
- The pacing between shops in `catalog-sync.mjs` as shops multiply.
- The exact wording of empty states, and how the shop line sits in each of the four card
  variants.
- Whether the bottom tab bar of the vendor panel, which gains a sixth entry, needs shorter
  labels at 360px.

## Questions for the owner

1. Products made by hand in the admin (not from Daraz) are assigned to TrendWave and will
   read "Sold by TrendWave" once the marketplace face is on. Is that right, or should they
   belong to a separate house shop under the Bala Pasa name?
2. While "vendor listings live" is off the site looks exactly as it does today: no shop name
   on cards, no store page links, no featured shops. Is that what you want, or should
   TrendWave's name and store page appear before other sellers do?
3. Default daily limits per tier are proposed as 10, 30, 100 and none; the new-shop lift as
   four weeks. Do you have Daraz's own figures you would rather mirror?
4. A vendor's price rule is allowed from −50% to +100%, rounded to whole rupees. Any
   narrower range you want to enforce?
5. Vendor shops get no price hold: whatever price is on Daraz is applied. TrendWave keeps
   its 20% hold. Agreed?
6. Bala Pasa's own Daraz catalog is not copied at all (it is TrendWave's again). Agreed?
7. Some existing defects could be fixed in passing: a wrong "Sold Out" badge on home and
   deals cards for always-available products; an ended sale price lingering on cards, and in
   what the app's product screen is sent, until the next sync; the wishlist heart sending a
   signed-out visitor to the account page instead of back to the product; the register page
   not returning a new customer to where they came from. All are small corrections customers
   could notice today. Fix them now, or leave the storefront strictly untouched?
8. Which tier should TrendWave have? The backfill proposes Top. Tiers are set by hand in this
   piece, and Top is worth 25 ranking points against 6.25 for New: even with the new-shop
   lift, an identical product from a new seller starts 3.75 points behind yours and is 18.75
   behind after four weeks, before your sales points (up to 25, which other sellers cannot
   earn until piece 4). The alternative is to start every shop, yours included, on the same
   tier until piece 4 measures them. Either way the tier's name is not shown to customers
   until it is measured; say if you would rather show it.
9. Is the production database on the same server as the site (reached as `localhost`)? The
   developer-only scripts no longer rely on the host to tell them they are not on the live
   database, but the deployment note should record the true answer.
10. Should the second site (`dinesh.mugenstream.fun`) get the platform vendor and shops too,
    or stay a single-seller store? It works either way; the backfill does nothing there
    until piece 1's platform migration has been run on its database.
11. The daily count is proposed to count an order only once it is paid or, for cash on
    delivery, confirmed; to count one buyer at most twice a day per shop; and to give an
    order back when it is cancelled the same day. Daraz itself does not give cancelled
    orders back. Agreed, or closer to Daraz?
