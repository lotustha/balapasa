# Seller platform: "Daraz plus Blanxer"

Date: 2026-12-21
Status: draft, awaiting owner approval
The owner's requests (2026-12-21): "build it but only admin can turn it on, make all features
but only admin can activate for specific shops", then "can we make it just like daraz plus
https://www.blanxer.com/ style?", then "I want all those features".

## Where this sits

Bala Pasa is already a marketplace in the Daraz sense (pieces 1 to 4 of the multi-vendor
programme, live on master `831a097`): vendors, several shops per vendor, per-shop roles, Daraz
connect, a catalog copied from each shop's Daraz account, a store page per shop with search
inside it, a shops directory, ranking by shop standing, split checkout, each seller's own
courier keys, and commission out of prepaid credit.

What it is not yet is a place a seller can run a business from, which is what Blanxer sells:
your own products, your own website, a counter till, one stock, accounts, on a paid plan.

Today, in the code:

- A seller cannot add or edit a product. `GET /api/vendor/products` is read-only and says why:
  "Daraz is the master". The only writes are a price rule and "sold out".
- The catalog copy only goes Daraz to website. The one copy that goes Daraz shop to Daraz shop
  is `scripts/daraz/mirror-sync.mjs`, and it names its two shops in code
  (`getAccessToken(db, 'trendwave')`, `getAccessToken(db, 'balapasa')`), with SellerSku
  `TW-<source SkuId>` as the link between a listing and its copy.
- POS (`/admin/pos`, `/api/admin/pos`), stock adjustments, expenses and invoices exist for the
  store's own admin only. None of them is scoped to a shop.
- A shop's public face is a page inside this site (`/shop/[slug]`). Nothing reads the request's
  host name. `src/middleware.ts` is the place that would.
- `Plan` and `Subscription` exist but are for customers buying subscription products
  (`Subscription.userId`). Nothing ties a plan to a shop.
- Nothing lets an admin switch a feature on for one shop. The closest things are the per-shop
  fields on the admin's vendor page (`listed`, `catalogSync`, `featured`, tier, order limit).

The standing rule for marketplace behaviour is "do as Daraz does". For the business-tools side
this design adds a second: "do as Blanxer does, inside the marketplace we already have".

## Intent

A Daraz seller connects once and gets everything Daraz gives (a shop in a marketplace that
brings customers) plus everything Blanxer gives (their own products, website, till, stock and
books), from one panel. Every new ability is built for every shop but is **off until an admin
switches it on for that shop**. That lets the owner test each one on his own two shops first,
then offer it shop by shop, and later sell it.

## Goals

- Every piece ships switched off. A shop with no switch on behaves exactly as it does today.
- One admin screen shows every switch of a shop and who turned it on and when.
- The switch is enforced on the server: in the route, and in every job that acts for a shop. A
  hidden button is never the only thing stopping a seller.
- A seller sees a switched-off feature as a locked row that says who to ask, not as a missing
  page.
- The owner's own shops go through the same switches as everyone else's.
- TrendWave to Bala Pasa keeps working unchanged while the copy is generalised.

## Non-goals

- Replacing Daraz as the master for a product that came from Daraz. Those stay read-only here.
- A merged product page for the same item from several shops (owner's decision, 2026-12-08).
- Accounting for tax filing (VAT returns, e-billing with the IRD). Invoices and a daybook only.
- Multi-branch stock (several warehouses per shop with transfers). One stock per shop.
- A website builder with free layout. A seller's own site uses the store page templates and the
  six theme presets that exist.
- Retrofitting switches onto what shops can already do (Sync with Daraz now, theme, holiday,
  selling setup, promotion). Those keep their own existing rules. **My call**; see question 1.

## Anti-goals

- A clone that floods a Daraz account, or delists a seller's real listings, because of one bad
  read. Every write to Daraz that creates or removes listings is previewed, capped and logged.
- A seller's site that leaks another shop's products, prices or customers.
- A switch that can be turned on by anyone but an admin, including through the owner app.

## Approaches

**A. One programme, seven pieces, each behind a per-shop switch (chosen).** A small switch
table and one gate function come first; every later piece registers its keys there. Pieces ship
in an order where each is useful alone. The owner picked "all those features" and asked that
only an admin can activate them per shop; this is that, built in the order that makes each
piece testable on his own shops.

**B. Site-wide switches only (like `VENDOR_LISTINGS_LIVE`).** Cheaper: one settings key per
feature. Rejected: the owner asked for activation "for specific shops", and a site-wide switch
cannot let TrendWave try a feature before a stranger's shop gets it.

**C. Plans decide features; no manual switches.** Closest to Blanxer. Rejected as the starting
point: the owner wants a person to decide per shop, and plans need the features to exist first.
Plans arrive as piece 7 and sit on top of the switches without replacing them.

## The pieces

Order, and what each depends on:

| # | Piece | Switch key(s) | Needs |
|---|---|---|---|
| 1 | Shop feature switches | (the mechanism) | nothing |
| 2 | Clone a Daraz shop into another Daraz shop | `daraz.clone` | 1 |
| 3 | Seller product editor | `products.edit`, `products.autopublish` | 1 |
| 4 | Send own products to Daraz | `daraz.publish` | 1, 3 |
| 5 | Seller POS, stock and books | `pos`, `stock`, `books` | 1, 3 |
| 6 | Own website per shop | `site.subdomain`, `site.domain` | 1 |
| 7 | Seller plans | (charges for switches) | 1 and whichever pieces are sold |

Each piece gets its own plan under `docs/superpowers/plans/` when its turn comes. Piece 1's plan
is written with this design.

### Piece 1: shop feature switches

**Data.** A new table, not columns, so a new feature needs no schema change and every change
leaves a trace:

- `shop_features`: `id`, `shop_id`, `key`, `enabled`, `note` (admin's, optional),
  `set_by` (profile id), `set_at`, `paused_reason` (null, or `PLAN` from piece 7). Unique on
  (`shop_id`, `key`). No row means off. A row that is enabled but has a `paused_reason` counts
  as off; clearing the reason brings it back without an admin (this is how a lapsed plan and a
  paid one behave in piece 7, and the column is added now because it is cheapest here).
- `shop_feature_changes`: `id`, `shop_id`, `key`, `enabled`, `note`, `actor_id`, `created_at`.
  Append-only history, shown under the switches.

**Rules.** One pure, import-free file, `src/lib/vendor/features.ts`, like `access.ts`: the list
of keys with a label, a one-line description for the admin, a one-line "what it is" for the
seller, and `dependsOn` (for example `daraz.publish` depends on `products.edit`). Turning a
switch on with a dependency off is refused with a sentence naming it; turning a dependency off
turns its dependents off in the same write. A feature counts as on only while everything it
depends on is on: a dependent whose dependency is off or paused reads off, on the website and in
the jobs alike, whatever its own row says. A key not in the list is refused. A plain `.mjs`
twin is not needed: jobs read the table directly with SQL and the key as a string, and an
agreement test holds the job's key strings equal to the list.

**Gate.** `requireShopFeature(access, shopId, key)` in `src/lib/vendor/context.ts`, used after
`requireVendor`. It answers 403 with `{ error, feature: key, locked: true }` so a screen can
tell "not allowed" from "not switched on". Jobs use `shopFeatureOn(db, shopId, key)` from
`scripts/vendor/features.mjs`. A banned or archived shop has no feature on, whatever the rows
say.

**Admin.** A "Features" card per shop on the vendor page (`VendorDetail.tsx`), one switch per
key, grouped (Catalog, Daraz, Selling tools, Website), each with its description, who set it and
when, and a "History" disclosure. `GET` and `PATCH /api/admin/shops/[shopId]/features`. Admin
role only. The vendors page and its API are already ADMIN-only (`src/lib/admin-access.ts`), but
`/api/admin/shops/*` falls to the STAFF floor in the middleware, so the new route checks ADMIN
itself on both read and write. The owner app's vendor screen gets the same card through the
same route.

**Seller.** `GET /api/vendor/shops/[shopId]` gains `features: { key: boolean }`. The shop page
in the vendor panel shows a "Tools for this shop" list: on ones as links, off ones as locked
rows reading "Not switched on for this shop. Ask Bala Pasa to turn it on."

**Until later pieces land** the list holds every key in the table above, each marked
`built: false` except the ones that exist. The admin sees an unbuilt key greyed with "Coming";
it cannot be switched on. This keeps the screen honest and lets each piece flip its key to
built in its own change.

### Piece 2: clone a Daraz shop into another Daraz shop (`daraz.clone`)

What the owner already runs between his two firms, for any seller with two Daraz accounts.

- **Who.** A vendor with a source shop and a target shop, both connected to Daraz, both his.
  The switch is on the **source** shop.
- **Data.** `shop_clones`: source shop, target shop, status (DRAFT, PREVIEWED, ACTIVE, PAUSED),
  what to follow (prices, stock, new listings, sold out; the four `mirror*` switches made per
  clone), a price rule over the source (same, percent, rupees), `sku_prefix`, daily create cap,
  last run. One clone per target shop; a shop cannot be both a source and a target.
  `shop_clone_runs` for the log.
- **The link.** SellerSku on the target stays `<prefix>-<source SkuId>`. The owner's existing
  clone is migrated as a row with prefix `TW`, so no listing on Bala Pasa's Daraz shop changes.
  New clones get a prefix made from the clone's id.
- **Job.** `mirror-sync.mjs` becomes `clone-sync.mjs`, taking a clone row in place of two slug
  names; `mirror-plan.mjs`, `mirror-payload.mjs`, `mirror-lib.mjs` take the prefix as an
  argument. A characterization test pins the planned actions for the owner's clone before and
  after. Settings → Daraz keeps its mirror switches; they become that one clone's row.
- **Safety, all kept or added:** the first run is a preview the seller must confirm ("212
  listings will be created on Daraz shop X; 3 cannot be copied, and why"); creates are capped
  per day (default 50); a source read less than half the target's size is treated as a fault,
  not a mass delisting (exists: `MIN_CATALOG_RATIO`); a price change larger than the clone's hold
  percent (default 20) is not sent and waits on the clone's screen for the seller to release or
  drop it, and an admin can do the same from the vendor page (**new work**: today the hold
  exists only for the house shop's website copy, in `catalog-rules.mjs`, and the mirror has
  none); a failed run alerts the seller by email and the admin as today.
- **Before anything else in this piece:** prove on one real outside seller's account that our
  Daraz app may call `/product/create` and remove listings for a seller who authorized it.
  Today those calls have only ever run between the owner's two shops. If Daraz allows outside
  sellers price and stock writes only, pieces 2 and 4 stop here and the owner decides (question
  7).
- **The website.** A clone target shop never copies its catalog onto the website
  (`catalog_sync` is forced off and the switch disabled with the reason), so a seller's items
  appear here once. This is also why the owner's Bala Pasa shop stays unlisted.
- **Seller screen.** "Clone to another Daraz shop" on the source shop: pick target, pick what
  to follow, set the price rule, preview, confirm, then a status row with "Run now" (once a
  day) and the log.

### Piece 3: seller product editor (`products.edit`, `products.autopublish`)

This reverses "vendors get no product editor here" (2026-11-29) for shops with the switch on.

- **Two kinds of product in one shop.** `products.master`: `DARAZ` (came from the catalog copy;
  read-only here, as today) or `SITE` (made here; the seller edits everything). The catalog copy
  never touches a `SITE` product: its scope for a vendor shop is plain `shop_id` today
  (`catalog-lib.mjs`), and gains `master = 'DARAZ'`. Existing rows are `DARAZ` when their SKU
  is `DZ-<digits>` or they have a `daraz_item_id` (the copy marks itself by SKU and fills the
  id in later), else `SITE` (the house shop's non-Daraz products).
- **Editor.** The admin's product form, reused with a vendor-scoped API: name, description,
  pictures, video, category, options and variants, price, sale price and dates, stock, weight.
  `POST/PATCH/DELETE /api/vendor/products`, new ability `catalog.edit` (Owner and Manager).
  Server-side limits per shop: pictures per product, products per shop (default 500), upload
  size, the same picture pipeline shops' logos use.
- **Review.** A new product, or an edit to name, pictures or category, waits for an admin
  ("Waiting for review") unless the shop has `products.autopublish`. Price and stock edits never
  wait. The queue is a tab on the admin's Products page. Blacklist rules still apply on top.
  This is Daraz's own listing check, done by hand.
- **Not built here:** bulk import by spreadsheet (later, if asked).

### Piece 4: send own products to Daraz (`daraz.publish`)

The "shop to Daraz" half of the owner's clone: a product made here becomes a Daraz listing.

- The editor gains a "Daraz" panel for a `SITE` product of a Daraz-connected shop: Daraz
  category (picked from Daraz's tree, suggested from `CategoryMapping`), that category's
  mandatory attributes, brand, package weight and size.
- "Send to Daraz" creates the listing (`/product/create`, pictures through Daraz's image
  migration) and stores `daraz_item_id`. The product stays `SITE`: the website is its master.
  Price and stock changes made here go to Daraz (`/product/price_quantity/update`); Daraz is
  never read back over it. Daraz orders for it still arrive through the orders copy, and
  **the orders copy takes its sold units off the website stock, once per order line** (new: it
  touches no stock today). Without that the next push would put the sold units back on Daraz.
  A cancelled Daraz order returns them.
- "Send all" queues every ready product, capped per day like the clone.
- Daraz's answer (accepted, rejected with a reason, pending QC) is shown per product.
- With piece 2 this completes the chain the owner asked for: Daraz to shop, shop to Daraz.

### Piece 5: seller POS, stock and books (`pos`, `stock`, `books`)

The store's own tools, given to a shop.

- **Stock.** Stock in, stock out and corrections for `SITE` products with a reason, per shop,
  written to `inventory_logs` (it names the product; a product with no shop is the house
  shop's). Low-stock list. A `DARAZ` product's stock stays Daraz's.
- **POS.** `/vendor/pos`: the admin POS screen scoped to one shop. Server-priced, stock taken
  in product id order, as the house POS does since `831a097`. A counter sale is what the house
  POS writes: an `Order` with `source: 'POS'`, plus a new `orders.pos_shop_id`. It is **not** a
  `VendorOrder`, so it never counts toward the shop's standing, tier score, daily order limit or
  commission, and a seller cannot lift a ranking with invented sales. Paid in cash or by the
  seller's own QR, with no courier.
- **The till sells `DARAZ` products too** (most sellers have only those). Each such sale sends
  the product's new quantity to Daraz at once (`/product/price_quantity/update`); if that fails
  the sale stands, the row is marked "Daraz stock not updated" and it is retried. (The stored
  `Shop.darazStockWriteback` flag is read by no job today; this is where it gets its meaning.)
- **Books.** Expenses per shop (`expenses.shop_id`), a daybook (sales, expenses, commission,
  top-ups, withdrawals by day) and a printable invoice per order with the shop's own name, PAN
  and logo.
- **Commission on counter sales: none (my call; question 3).** The marketplace did not bring
  that customer. Counter sales are what the plan in piece 7 pays for.

### Piece 6: own website per shop (`site.subdomain`, `site.domain`)

- **Subdomain.** `<slug>.balapasa.com.np` shows the shop as a site of its own: its logo and
  name in the header, its store page as the home page, its products, cart and checkout holding
  only its items, its own footer with its phone and pickup address. No other shop, no shops
  directory, no site-wide search. "Sold on Bala Pasa" in the footer.
- **Own domain.** The seller enters a domain and is shown the DNS record to add. An admin (or a
  job) checks it resolves here, then the certificate is issued on the server. `shop_domains`:
  host (unique), shop, state (PENDING, VERIFIED, LIVE, FAILED), checked at.
- **How.** `src/middleware.ts` maps the host to a shop and rewrites to a `(shopsite)` route
  group that renders `ShopView` and the product, cart, checkout and account pages with a
  shop-site shell and a scope fixed to that one shop. The marketplace host is untouched.
- **Sign-in.** The session cookie is host-only today (`src/lib/auth.ts` sets no `domain`).
  Subdomains get a shared session by setting the cookie's domain to `.balapasa.com.np` (new
  work, and existing sessions must survive it). An own domain has its own session; the customer
  signs in there once. Orders land in the same tables either way.
- **Which shops.** A shop's own site needs products of its own on the website. It does not need
  the shop to be listed in the marketplace: a seller may want only their own site. So the
  shop-site scope is its own rule (shop active, not banned, feature on) and does not reuse the
  marketplace's visibility rules. A clone target shop has no website catalog and so no site.
- **Server work the owner must do or approve:** a wildcard DNS record and wildcard certificate
  for subdomains, and a way to issue a certificate per own domain on the BT Panel server. This
  is the one piece that is not only code.

### Piece 7: seller plans

- `shop_plans` (name, monthly price, the feature keys it covers) and `shop_plan_terms` (shop,
  plan, from, to, state). The monthly price is taken from the vendor's prepaid credit, the same
  ledger commission uses.
- A plan never switches on a feature the admin has not: the admin's switch stays the gate. A
  plan says what the shop is paying for. When a term lapses (after a 7-day grace) the covered
  switches get `paused_reason = 'PLAN'` and count as off; paying clears the reason and they are
  on again, with no admin needed, because the admin's own decision never changed.
- The existing `Plan`/`Subscription` tables stay as they are, for customers.

## Constraints

- Daraz rate limits and listing rules belong to the seller's account. Every job that writes to
  Daraz is capped, resumable and logged, and stops for a shop at the first authorization error.
- The deploy runs `prisma db push` then `assign-products`; every schema change here is additive.
- The site runs as one Node process for both hosts today. Piece 6 must not slow the
  marketplace host: the host lookup is one cached map.
- Local dev server must be `npx next dev --webpack`.
- A seller's Daraz tokens stay sealed (`DARAZ_TOKEN_KEY`); nothing new logs or returns them.

## The parts of the how the owner decided

- Build all of it, but only an admin can turn each feature on, per shop (2026-12-21).
- Daraz style plus Blanxer style, and all the Blanxer-side features in the comparison table
  (2026-12-21).
- Same product from several shops: separate listings, as Daraz (2026-12-08).

Everything else in this document is my proposal.

## Open questions for the owner (defaults apply if unanswered)

1. Switches cover the new abilities only; what shops can already do stays as it is. Default: yes.
2. Seller products wait for an admin's review unless the shop is trusted. Default: yes.
3. No commission on a seller's counter (POS) sales. Default: none.
4. Subdomains are under `balapasa.com.np`. Default: yes.
5. The clone's daily cap on new Daraz listings. Default: 50 a day per clone.
6. A seller's product limit. Default: 500 per shop, changeable per shop by an admin.
7. **Needs the owner and Daraz, no default:** may our Daraz app create and remove listings on
   another seller's account once they authorize it? Pieces 2 and 4 depend on the answer.
   Pieces 1, 3, 5, 6 and 7 do not.

## Left to the builder

File layout inside each piece, test names, the wording of screens beyond what is quoted here
(plain, sentence case, promising nothing the shop cannot keep), and the owner app's screens for
each piece, which follow the website's routes.
