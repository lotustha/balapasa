# Selling vendor items: split checkout, vendor orders, prepaid credit, courier per shop, scoring, sponsored slots

Date: 2026-11-30
Status: draft, awaiting owner approval
Piece 4 of 5 in turning Bala Pasa into a multi-vendor platform.

## Where this sits

Piece 1 (`2026-11-29-vendor-foundation-design.md`) gave the platform vendors, shops, per-shop
team roles and the `/vendor` panel. Piece 2 (`2026-11-29-daraz-order-tools-design.md`) prints
Daraz labels, invoices and a pick list. Piece 3
(`2026-11-29-vendor-catalog-storefront-design.md`) gave every product a shop, copies any
connected shop's Daraz catalog, and built the marketplace face behind the setting
`VENDOR_LISTINGS_LIVE`: store pages, ranking, tiers with a daily order limit, follows. In
piece 3 a vendor's product can be looked at and never ordered.

This piece sells them. One checkout becomes one order per shop. Each vendor ships with their
own courier account and is paid by their courier. The platform earns a commission per
delivered order, taken from credit the vendor paid in advance. The hand-set tier of piece 3
becomes a measured one, and a vendor can pay for labelled "Sponsored" positions.

Piece 5 (AI features) is not part of this.

Three facts shape everything below:

- Outside sellers still cannot connect a Daraz shop (piece 1, Phase B, waits on Daraz). The
  owner's two firms, TrendWave and Bala Pasa, are the platform vendor; their shops are the
  **house** side and sell through today's checkout. So in production nothing of this piece
  can be exercised by a real vendor yet. It is built and proved locally with the owner's two
  shops (which prove that the house side did not move) plus seeded throwaway vendor shops
  whose catalogs come from an invented file, and couriers that are fakes.
- Money in this codebase is `Float` rupees everywhere (`orders.total`, `order_items.price`,
  store credit, gift cards). There is no exact decimal and no paisa. An order's amounts stay
  that way. The credit ledger cannot: a balance that must equal the sum of its movements
  needs exact arithmetic.
- The platform integrates two couriers, Pathao (instant, Kathmandu valley) and Pick & Drop,
  both wired to one platform account. Neither returns a label: every label the site prints
  is its own page with the courier's tracking number as a barcode. Pick & Drop pushes status
  by webhook; Pathao pushes nothing in today's code.

Decisions already made by the owner, or made on the owner's standing instruction "do as Daraz
does". They are binding. The table after the list says where each one applies.

1. Cash on delivery only for vendor items. No online payment for vendor orders in this
   piece. The house shop keeps every payment method it has today.
2. The cart is split by seller: one checkout, one address, one order per shop, each with its
   own delivery charge, tracking and status. The customer sees the split before confirming
   ("Package 1 of 2, sold by ..."). One order per shop is one parcel.
3. Each vendor ships with their own courier account. The platform helps the vendor open an
   account with the couriers it integrates; the vendor stores their own API key per shop;
   parcels are collected from the vendor's own pickup address. The courier pays the cash to
   the vendor. The platform never holds the customer's money.
4. The platform earns a commission per delivered vendor order, taken from the vendor's
   prepaid credit. The panel shows the balance and every movement. The rate is the admin's to
   change at any time: a platform default, overridable per vendor and per category, frozen on
   each order when it is placed. Credit is added by manual transfer or wallet QR with a
   reference and proof the admin approves, designed so an online gateway can be added later
   without a schema change.
5. When credit cannot cover the commission of a new order plus an admin-set floor, the shop
   stops taking orders, in the "not taking orders right now" state of piece 3, and leaves
   ranked lists. The vendor is warned before that point.
6. Vendor orders are handled in the panel by role: accept within a set time (else cancelled
   and counted against the shop), pack, book the courier with the shop's own key, print,
   hand over; then status follows the courier. Packers pack and print and see no money. The
   admin sees every vendor order and can intervene.
7. Customers get confirmation and tracking per package, may cancel before the vendor packs,
   and returns and failed deliveries are recorded from courier data. Reviews attach to the
   product and count for the shop.
8. Stock: the site's copy goes down the moment a vendor item is ordered here; the next
   catalog copy from Daraz stays the master. Writing stock back to Daraz is a separate,
   per-shop, off-by-default switch that is never called in any test or local run.
9. Automatic shop scoring replaces the hand-set tier, from courier delivery data and
   reviews, on a schedule, mapped to piece 3's tiers and limits. The admin can pin a tier.
10. The daily order limit counter of piece 3 is fed by vendor orders (Nepal day).
11. Sponsored slots: a vendor pays from credit to promote a product or the shop for a period
    in clearly labelled positions; fixed prices set by the admin, no auction. Sponsored never
    overrides out-of-stock, the daily limit or the credit rule. The house shop pays nothing
    and is labelled the same way.
12. Money follows the codebase's convention for orders; every credit movement is an
    append-only ledger row; the balance is derivable from the ledger and checked against it;
    concurrent orders cannot overdraw, guaranteed by the database.
13. Vendor isolation is absolute. Courier keys are sealed at rest like the Daraz tokens and
    never returned to a browser. Customer contact details reach only the shop that must
    deliver that order.
14. Everything customer-visible is behind `VENDOR_LISTINGS_LIVE` plus a second setting,
    "vendor checkout live", off by default. With both off, checkout, order emails, the mobile
    app and the house shop behave exactly as today.
15. The mobile apps keep working. An old app that knows nothing of split orders cannot place
    a broken vendor order.
16. Schema changes are additive and reach a database with `npx prisma db push`. The
    repository deploys itself on a push to `master`.
17. New storefront UI uses theme tokens; new panel and admin UI uses the existing look;
    everything works at 360px.

| Decision | Where it applies in this document |
|---|---|
| 1 | Checkout split (payment), Anti-goals, Mobile compatibility |
| 2 | Checkout split, Delivery charge per package, Customer surfaces |
| 3 | Courier per shop, Delivery charge per package, Anti-goals |
| 4 | Credit ledger and top-ups, Commission rates |
| 5 | The out-of-credit rule, Who can be ordered from |
| 6 | Vendor order lifecycle, Vendor panel, Admin controls |
| 7 | Vendor order lifecycle (customer cancel, returns), Customer surfaces, Scoring (reviews) |
| 8 | Stock |
| 9 | Scoring and tiers |
| 10 | Feeding the daily limit |
| 11 | Sponsored slots |
| 12 | Data (money), Credit ledger and top-ups |
| 13 | Courier per shop (keys), Vendor panel (who sees what), Emails, Anti-goals |
| 14 | The two switches, Checkout split (the house path), Rolling out dark |
| 15 | Mobile compatibility |
| 16 | Data, Rolling out dark |
| 17 | Customer surfaces, Vendor panel, Admin controls |

## Intent

Let a customer buy from any seller on the site in one checkout, with the platform taking a
small, visible commission and never touching the customer's cash.

With both switches off, nobody can tell this piece was built: the same checkout, the same
order, the same emails, the same stock movement, the same app. With "vendor listings live" on
and "vendor checkout live" off, the site is exactly piece 3. With both on, a seller's product
has buy buttons, the cart groups items by seller, and each seller gets their own order to
accept, pack and ship with their own courier.

## Goals

- One checkout, one address, one order per shop, created together or not at all.
- The split, each package's delivery charge and each package's total are decided by the
  server and shown before the customer confirms.
- A house-only cart goes through the code path it goes through today and produces the same
  order, emails, stock effect and response, whatever the switches say.
- A vendor order has a seller-side life: accept, pack, book or enter tracking, print, hand
  over, delivered or returned, with deadlines that cancel an order nobody acts on.
- Prepaid credit per vendor with an append-only ledger, a balance that provably equals the
  ledger, and a database guarantee that two orders at once cannot overdraw it.
- Top-ups by transfer or wallet QR with reference and proof, approved by the admin once.
- A commission rate the admin can change at any time, frozen on each order.
- A shop that runs out of credit stops taking orders by the same rule and in the same words
  as a shop at its daily limit, and is warned first.
- Per-shop courier accounts on the two integrated couriers, keys sealed, parcels collected
  from the vendor's own address, status read from the courier with the shop's own key. A
  webhook only prompts that read; it is never proof of anything.
- Every state an order, a hold or a balance can be in has a way out and somebody who is
  shown it: no order waits for ever, no hold stays for ever, and unused credit can be
  returned.
- A shop score stated precisely enough to test, fair to a shop with few orders, costly to
  fake, mapped to the tiers and limits of piece 3, with an admin pin.
- Vendor orders feed the daily limit counter by piece 3's rules.
- Fixed-price sponsored positions, labelled, that can never show a product a customer cannot
  buy.
- The staff tools, the finance pages and the staff app keep meaning "the platform's own
  sales": they neither show nor move a vendor order.
- Everything provable locally without Daraz, without a courier and without sending mail.

## Non-goals

- Online payment for vendor items (decision 1), and the platform paying vendors out. The
  courier pays the vendor.
- Coupons, automatic discounts, gift cards, store credit, loyalty points, referral rewards,
  the store's free-delivery threshold, Express and store pickup on a vendor package. All of
  these are funded by the platform or tied to its own couriers; on a vendor package they
  would be money the vendor never receives. They keep applying to the house package.
- Online payment for the house package inside a mixed checkout (question 4). A mixed
  checkout is cash on delivery throughout; the cart offers "check out Bala Pasa's items only"
  for a customer who wants to pay online.
- Returns and refunds after delivery for vendor orders. The platform never held that money.
  The order shows the buyer the seller's contact from the moment the seller accepts; the
  admin can give a commission back by hand. The customer is told this before buying, in one
  sentence shown wherever a seller's item is chosen or summarized (see "Customer surfaces").
  Failed deliveries and courier returns are in scope (decision 7).
- A release of either Flutter app. Both keep working unchanged. The customer app cannot buy
  a vendor item until a release that sends the split marker; that release is still owed,
  and "Vendor listings" is not turned on in production before it exists (see "Rolling out
  dark"), because the shipped app would list sellers' products it can never check out.
- An in-house rider fleet, a third courier, or a courier marketplace. Hand-entered tracking
  covers every other courier.
- Courier-issued labels. Neither courier offers one; the label is the site's own page.
- An auction, a bid, or pay-per-click for sponsored positions (decision 11).
- Running the Daraz stock write-back. It is designed, its planner and its guarded caller are
  built and tested with fakes, and it is never switched on or called here (decision 8).
- Scoring the house shops automatically. Their orders do not pass through the vendor order
  machinery; their tier stays hand-set, is not shown as a measured badge, and no longer
  buys them a higher place in the ranking than a measured seller can hold (see "What the
  same rule does not make equal").
- Fixing existing defects found while reading the code, where the fix would change the house
  side: the Khalti failure path that leaves stock and coupons spent, `product_variants.stock`
  never going down for a house order, the house Pick & Drop webhook accepting unsigned posts,
  Pick & Drop times stored 5 h 45 m late, payment verification that never compares amounts,
  `/api/orders/track` answering whole order rows without a login, courier secrets returned
  to the admin browser, the generic settings route letting a platform manager write any key.
  Each is noted where this piece must not copy it, and where a vendor order would inherit
  the defect the vendor order is given its own rule (public tracking, the settings route,
  the success page).

## Anti-goals

These make the work a failure even if everything functions:

- A house-shop order changing in any way with the switches off: a different total, delivery
  charge, status, order code, email, alert, stock movement, response key or app behaviour.
- The platform holding, or appearing to hold, a customer's money for a vendor item: an
  online payment taken for it, a platform discount or wallet applied to it, a vendor's cash
  order counted in the platform's revenue or cashbook, staff told to "collect" it.
- A vendor seeing another vendor's orders, customers, credit, top-ups, proofs, rates, keys,
  pickup address or sponsored bookings; or a packer seeing credit or commission.
- A customer's phone or address reaching anyone but the shop that must deliver that order:
  the staff WhatsApp alert, the admin mailbox, every staff device, another vendor, a public
  tracking answer.
- Credit overdrawn, a hold or a charge taken twice for one order, a movement edited or
  deleted, or a balance that does not equal the sum of its ledger.
- A courier key readable after saving: returned by an API, written to a log, shown in an
  error, stored unsealed, or usable by another shop.
- A customer charged delivery twice for one parcel, charged an amount at the door that the
  confirmation did not show, or left with an order nobody will ship and nobody cancels.
- Half a checkout: some packages placed and the customer shown an error, or the reverse.
- A vendor parcel booked on the platform's courier account, or a platform parcel on a
  vendor's.
- A status a stranger can set: an unsigned or cross-shop webhook marking a vendor order
  delivered, which would charge commission and feed the score. And a status the seller can
  set for themselves: the seller holds the webhook's secret and gains from a false "failed"
  (no commission) or a false "delivered" (a score for free), so a webhook alone never moves
  money, a stage that ends an order, or the score.
- A vendor order cancelled on the site while the courier delivers it and collects the cash,
  or shown as returned while the courier is still trying to deliver it.
- A hold, an order or a balance with no way out: a parcel "with the courier" for ever, a
  return waiting for ever for a decision, prepaid credit that can never be given back.
- A vendor order's customer readable by a stranger: through a guessable order code, the
  order's id in a public answer, the success page, a phone lookup that matches part of a
  number, or an invoice that hands a rival the seller's home address.
- A seller's link or free text shown to a customer as if it were the platform's.
- The owner's own staff, working in the vendor panel for the house shops, shown an empty
  "Website" tab, a credit warning or a "Start selling" button that mean nothing for them.
- A score, a tier, a daily limit or a sales rank that a seller, or a seller's rival, can
  move at no cost.
- A "Sponsored" position showing something sold out, from a shop at its limit or out of
  credit, or without its label.
- A Daraz call that changes anything, or a real courier call, or a real email, in any test,
  seed, check or local run.
- The live store going dark, or selling a seller's products, because code reached the server
  before a setup step ran, or because of a rollback.

## Constraints

- Everything in the constraints of pieces 1 to 3 still holds: Next.js 16 App Router (read
  `node_modules/next/dist/docs/` first, per `AGENTS.md`), React 19, Prisma 7 with
  `@prisma/adapter-pg`, Tailwind v4, the six storefront themes, JWT sessions, Daraz jobs as
  plain Node scripts with raw `pg`, the self-deploying repository, legacy mode, the
  developer-only guard `assertLocalOnly`.
- `POST /api/orders` is the one door for customer orders on web and app: about 830 lines,
  one transaction with the default 5 second limit, the delivery charge sent by the browser
  and only checked against a floor, and all notices fired inline afterwards. It creates
  exactly one `orders` row and answers with exactly one `orderId`.
- The customer app reads only `orderId` from that answer, sends no version and no capability
  header, chooses one delivery charge for the whole cart, and blocks checkout on
  `cart-flags` saying `active: false`. Its order list fails as a whole if one row lacks a
  numeric `subtotal`, `deliveryCharge` or `total`.
- `vendor_app` is, despite its name, the house staff app. It lists `/api/admin/orders`
  unfiltered, sums cash "to collect", changes any order's status and books deliveries on the
  platform's courier accounts.
- An order has no shop, no group, no seller-side timestamps and no cancel reason. The status
  list is `PENDING CONFIRMED PROCESSING SHIPPED DELIVERED CANCELLED`; there is no "returned",
  and both apps know only these six.
- Finance, the dashboard, analytics, loyalty, referral and the staff alerts all treat every
  `orders` row as the platform's own sale.
- The order transaction lowers `products.stock` only. The catalog job overwrites both
  `products.stock` and `product_variants.stock` with Daraz's figure on every run, with no
  knowledge of orders placed here.
- Courier code reads one global configuration inside every function, caches per process
  without an account key, and has one webhook with one secret. Pick & Drop collects from the
  address registered on the account that owns the key; Pathao needs the pickup's latitude
  and longitude. A shop today has a free-text pickup address and a phone, nothing more.
- Sealing exists only as `scripts/daraz/secretbox.mjs` (AES-256-GCM, `v1.<iv>.<tag>.<body>`),
  imported by `src` by relative path. There is no `src` counterpart file.
- Uploads are world-readable by URL and appear in the shared media gallery. There is no
  private file store, no manual payment method and no payment-proof upload.
- The mailer has no test switch and keeps no record of what it sent: a send is skipped only
  when no key is configured or the address is empty. `src/lib/vendor/emails.ts` already
  returns early for an address ending `.invalid` or `.test`.
- Email is optional at checkout and many buyers give only a phone. A house order confirms by
  WhatsApp to that phone. The WhatsApp helper has approved templates for "order confirmed"
  and "order shipped" only; free text reaches a customer only inside WhatsApp's 24 hour
  conversation window.
- `POST /api/admin/settings` writes any key a platform `MANAGER` sends, with no allow-list
  and no validation, except three names that need `ADMIN`.
- Public tracking is loose today: `/api/track` and `/api/orders/track` find an order by part
  of a phone number or the start of its id and answer with the order's id, the customer's
  name and most of the address; `/checkout/success/<order id>` shows name, phone, address
  and email to anyone who has the id; order codes are a per-prefix counter.
- `GET /api/admin/orders/[id]` returns a whole order to any `STAFF` token.
- The deploy workflow pushes the schema only when `prisma/schema.prisma` differs between the
  server's old and new commit. A push that failed once is therefore skipped on the retry.
- The guest "Save my info" nudge (profile, address, sign-in link) runs inside the order
  route after the transaction and attaches the one order it knows.
- The vendor panel is in daily use by the owner's own staff: TrendWave and Bala Pasa are the
  platform vendor's shops.
- The existing wallet code outside checkout reads a balance, changes it in JavaScript and
  writes it back with no lock, and nothing ever reconciles a balance with its ledger. The
  checkout's own pattern (a guarded `UPDATE ... WHERE balance >= x RETURNING` plus the
  ledger row in the same transaction) is sound, and is the one to copy.
- No CHECK constraint and no trigger exists in the database today. Things Prisma cannot
  express are created by an idempotent script (piece 1's partial index is the precedent).
- Scheduled work runs either as a cron line calling a script, or as a cron line calling a
  route under `/api/cron/` with `CRON_SECRET`. A script cannot make Next rebuild a page.

### What cannot be exercised until outside sellers can connect

- A real vendor selling anything in production. The owner's shops are the platform's, so
  they never enter the vendor order path. In production both new switches stay off, or on
  with no vendor shop present, until Daraz allows third-party connections.
- A real vendor's courier account, its webhook registration, its negotiated rates and its
  cash remittance. Booking and tracking run against fakes with the recorded shape of each
  courier's answers. One optional manual check with the owner's own courier sandbox is the
  only contact with a real courier, and it is the owner's step.
- The score against real delivery data, and whether its thresholds suit real sellers.
- The stock write-back. Nothing calls it.
- Real top-ups: the admin approving a real bank slip against a real statement.
- The low-credit and new-order emails to a real vendor. Tests use addresses ending
  `.invalid` and a mailer that writes to a file.

### What stays manual

- Checking a top-up's reference against the bank or wallet statement before approving it.
- Helping a vendor open a courier account: the panel shows who to contact and what to ask
  for; the account is opened by the vendor with the courier.
- Deciding a return reported for a hand-entered shipment (no courier evidence).
- Post-delivery disputes between a customer and a seller.
- The vendor lowering their own Daraz stock after a sale here, until the write-back is on.

## Approaches considered

### Where vendor orders live, and how one checkout becomes several orders

1. **Rows of `orders`, with a shop, and a side table for the seller's part (chosen).** An
   order gains a nullable shop, a checkout id and a package number. A vendor order is an
   `orders` row with a shop; a house order has none, so every existing row is already
   correct with no backfill. Everything that is the seller's or the platform's business
   (commission, deadlines, stage, cancel reason, printed marks) sits in a one-to-one side
   table, so it is never serialized to a customer by the routes that return whole order
   rows. The customer's order list, detail, tracking by code and phone, the status timeline,
   review eligibility, push taps and the old app's list work for vendor packages unchanged.
   The cost is real and is paid deliberately: every reader that means "the platform's
   sales" must say "no shop", and every staff route that acts on one order must refuse a
   vendor order. A source-level test lists every file that reads `orders` or an order's
   children (items, status logs, code counters) and fails when a new one appears
   unclassified; it checks each query and each exported handler, not each file, because a
   file that names the house filter once can still hold a second query, or a `GET` beside
   its guarded `PATCH`, without it.
2. **A separate table for vendor orders.** No filter to forget on the staff side, but the
   customer's order list, detail, tracking, cancel, invoice, review eligibility and push
   would all be built twice, and the old app would never show a vendor package.
3. **One order holding items of several shops, with per-shop sub-orders.** Closest to
   today's row, but one row cannot have two statuses, two tracking numbers or two delivery
   charges, which is exactly what decision 2 asks for.

How the split is requested:

1. **The same route, a capability marker, and two small branches (chosen).** The client
   sends `split: 1`. After pricing, the server groups the lines by seller itself. No vendor
   line: the existing code runs on, untouched. Only vendor lines: an early return into a new
   module. Both: the existing code runs for the house group, and the new module writes the
   vendor packages inside the same transaction through one hook. A client that did not send
   the marker and has a vendor line is refused before anything is written.
2. **A new endpoint for split checkouts.** Leaves the old handler byte for byte, but a mixed
   cart needs everything the old handler does for the house package, so that logic would be
   copied or the handler taken apart into a library. Either is a bigger risk to the house
   path than two guarded branches.
3. **Two requests, house then vendors.** Half a checkout whenever the second fails.

Before the route is touched, a characterization run records what a house-only checkout does
today (the order row, its items, stock, coupon and wallet effects, the emails, the response)
and is compared again after every change.

### How per-shop courier keys reuse the existing integrations

1. **Configuration becomes an optional argument (chosen).** Each exported function of
   `pathao.ts` and `pickndrop.ts` takes an optional trailing configuration; without it, it
   loads the platform's as today. House callers pass nothing and are unchanged. Caches gain
   the account in their key. Three helpers in `pickndrop.ts` already work this way.
2. **Copy the two clients for vendors.** Two clients that drift apart.
3. **A row per shop in `LogisticsSettings`.** Its provider column is unique, its secrets are
   plain text and its admin route returns them to the browser: the opposite of decision 13.

A vendor's credentials live in a new table, sealed, with a short hint for display. The
webhook cannot use the house route: one URL, one secret, and it accepts unsigned posts. A
vendor shop gets its own URL carrying a random token and a secret of its own.

What a vendor's webhook may do was considered separately, because the vendor holds its
secret (Pathao's "signature" is the secret itself, sent as a header; Pick & Drop's is set on
the vendor's own account) and the vendor is the party who gains from a false status:

1. **A webhook is a prompt; the proof is a read (chosen).** Any event that would hand a
   parcel over or end an order makes the server read that parcel from the courier, with the
   shop's sealed key and the courier's address stored on the account (which the vendor can
   never choose), and act only on what the read reports. Polling does the same read on a
   schedule, so a shop with no webhook at all loses nothing but minutes.
2. **Trust a signed webhook.** Simple, and it lets any seller post "delivery failed,
   customer not reachable" for a parcel that is being delivered (no commission, no score
   penalty) or "delivered" for a parcel that never moved (a tier for the price of the
   commission).
3. **Webhooks off, polling only.** Safe, but slower for every honest shop.

### How the ledger guarantees no overdraw

1. **One account row per vendor, changed only by a guarded statement, plus an append-only
   entry with a unique reference, in one transaction (chosen).** The statement
   `UPDATE ... SET held = held + x WHERE vendor = v AND balance - held - x >= floor
   RETURNING` takes the row lock, so two orders of one vendor queue behind each other, and
   the one that would overdraw updates nothing. The entry carries a unique key (what it is
   for, which order or top-up, which kind), so a replayed webhook or a double click inserts
   nothing. A hold is settled once, by a rule of the ledger itself and not only of the code
   above it: a charge or a release is accepted only for an order that has a hold and has
   neither yet, and for the hold's own amount. Every entry takes a sequence number under the
   row lock, so a vendor's entries have one true order. CHECK constraints and a "no update,
   no delete" trigger on the entries are a second lock, created by script. Amounts are
   integer paisa.
2. **Serializable transactions.** Correct, but every checkout would need retry handling the
   codebase has nowhere, and the 5 second transaction limit is already tight.
3. **Derive the balance from the entries at read time with an advisory lock.** No row to
   drift, but every shop-state read (once per request) would sum a ledger.
4. **Copy the store-credit helper.** It loses updates under concurrency and clamps silently.

Money typing: decision 12 says to follow the existing convention, and the existing
convention is `Float` rupees, which cannot be summed exactly. So the split is made here on
purpose: an order's amounts stay `Float` rupees as today (vendor prices and delivery charges
are whole rupees, which a float holds exactly), and the new credit tables are integer paisa.
One helper converts at the boundary. Rates are whole basis points.

### When commission is held, charged and released

1. **Held when the order is placed, charged when it is delivered, released when it is
   cancelled or returned (chosen).** The hold is what makes "the shop can pay for this
   order" true at the only moment it can be enforced, inside the checkout transaction.
   Nothing is income until the courier says delivered.
2. **Charge at placement, refund on cancel.** Simpler ledger, but the platform would book
   income on orders that never ship, and every cancellation becomes a refund.
3. **Charge at delivery with no hold.** A vendor could take fifty orders on credit that
   covers one.

For a shipment with no courier evidence (a hand-entered tracking number), the vendor's word
"delivered" charges the hold; the vendor's word "returned" does not release it until the
admin agrees; silence for a set number of days counts as delivered.

### How the score is computed and smoothed

1. **Four rates, each pulled toward a fixed prior by a fixed number of imaginary orders,
   plus volume gates per tier (chosen).** A shop with three perfect orders scores well and
   stays New, because a tier also needs a number of courier-proven deliveries. A shop with
   one bad order out of three is not ruined, because ten imaginary average orders stand
   beside it. The same formula scores every shop.
2. **Raw rates over a window.** One failed delivery out of two is 50%.
3. **A minimum number of orders before any score.** Fair, but then nothing distinguishes a
   careful new shop from a careless one for weeks.

### How sponsored positions meet ranked lists

1. **Extra labelled cards at fixed places, chosen from the same filter as the list
   (chosen).** A sponsored product is fetched with the list's own conditions (open shop, in
   stock, matching the category or the search), then placed at fixed positions and marked.
   Organic results, their order, the total and the paging are untouched; a product shown as
   sponsored is not shown again organically on that page.
2. **A lift in the ranking score** (the named input piece 3 left at 0). It would respect
   stock and limits by construction, but a lift is neither a "position" nor reliably
   visible, and what was bought could not be stated.
3. **A separate sponsored strip.** Clear, but a strip of one card at 360px is a hole.

The ranking's `sponsored` input stays 0. It is not used.

## Design

### Words used below

- **House side**: the platform vendor's shops and products with no shop. A **house order**
  is an `orders` row with no shop: everything the site sells today.
- **Vendor shop / vendor order**: a shop of any other vendor; an `orders` row with that shop.
- **Checkout**: one confirmation by the customer. **Package**: one order of that checkout.
- **Selling shop**: a vendor shop whose owner has completed selling setup.
- **Listings live / checkout live**: the two switches. Checkout live counts only while
  listings are live and the store is not in legacy mode.
- **Available credit**: balance minus held. **Floor**: the admin's cushion, in rupees.
- **Courier-proven**: a delivery or return that the courier's own system reported when the
  server read the parcel with the shop's stored key, for a shipment the server itself booked
  through the shop's verified account, with the cash amount and the recipient's phone
  matching the order. A webhook is never enough by itself. **Hand-entered**: anything else.
- **Working time**: time that skips Saturdays and the public holidays the admin lists, in
  Nepal time. Seller deadlines and the score's lead time are counted in it.
- **First-time buyer**: a buyer (account, or guest phone) with no delivered order on the site
  before this one, noted on the order when it is placed.

### Data

Names and exact columns are the builder's to finalize; the shape is fixed. All additive.

**Order** gains `shopId` (null = house), `checkoutId` (shared by the packages of one
checkout; null on every existing row and on a house-only checkout), `packageNo` and
`packageCount`. Nothing else. These four are not private. A vendor package's order id is
not random: it is derived from the checkout key and the shop (a hash), so a repeated
checkout collides on the primary key and on the ledger's key instead of placing twice.

**VendorOrder**, one row per order that has a shop, keyed by the order id:

- `shopId`, `vendorId` (copied, so every vendor query filters without a join);
- `stage`: `NEW`, `ACCEPTED`, `PACKED`, `HANDED_OVER`, `DELIVERED`, `RETURNED`, `CANCELLED`;
- commission, frozen: `commissionBasePaisa`, `commissionPaisa`, and the per-line detail
  (category, rate in basis points, amount) as JSON; `settlement`: `HELD`, `CHARGED`,
  `RELEASED`, `REVIEW`, or `NONE` for an order whose commission is zero (nothing was held,
  nothing will be charged);
- deadlines and times: `acceptBy`, `acceptedAt`, `handOverBy`, `packedAt`, `handedOverAt`,
  `deliveredAt`, `returnedAt`, `cancelledAt`, `closedAt`, `remindedAt` (the accept reminder
  was sent);
- `reviewReason` and `reviewSince`: why and since when the order waits for the admin
  (`RETURN_CLAIM`: a hand-entered return; `COURIER_SILENT`: no news, or reported lost;
  `LATE_DELIVERED`: the courier says delivered after the order was closed;
  `COURIER_MISMATCH`: a later read of the courier contradicts how the order was closed).
  Settlement is `REVIEW` only for the first two, where the hold is still held;
- `cancelledBy` (`CUSTOMER`, `SELLER`, `SYSTEM`, `ADMIN`), `cancelReason`, and two private
  notes, `cancelNote` (the seller's) and `adminNote` (the admin's). Notes are shown in the
  panel and the admin only; they are never copied to the timeline a customer can read;
- `evidence` (`COURIER` or `MANUAL`), `returnFault` (`SELLER`, `CUSTOMER`, `COURIER`,
  `UNKNOWN`, `NO_REASON`), `late` (hand-over deadline missed);
- `buyerKey` (the day counter's key: the account id, or `phone:<digits>`) and `buyerNew`
  (a first-time buyer, decided when the order is placed);
- `cartHash` (a hash of the checkout's lines and phone, the same on every package of one
  checkout: a repeat with the same key and another cart is refused, not answered as placed);
- `guestCancelTries` (wrong phone numbers tried against this order on the public cancel
  form);
- `darazStockAt` (the moment the vendor ticked, or the write-back confirmed, that Daraz's
  stock reflects this order);
- printed marks: `labelPrintedAt`, `invoicePrintedAt`, `pickListPrintedAt`.

**Shipment** and **ShipmentEvent** (see "Courier per shop"). **VendorCreditAccount**,
**VendorCreditEntry**, **VendorTopUp**, **VendorWithdrawal** (see "Credit ledger and
top-ups"). **CategoryCommission**, **CommissionChange** (see "Commission rates").
**ShopCourierAccount** (see "Courier per shop"). **ShopScore** (see "Scoring and tiers").
**SponsoredSlot**, **SponsoredBooking**, **SponsoredBookingDay** (see "Sponsored slots").

**Shop** gains: `pickupDistrict`, `pickupLat`, `pickupLng`; delivery terms `deliveryLocal`,
`deliveryElsewhere` (whole rupees), `freeDeliveryOver` (whole rupees, null = never),
`deliversTo` (`NEPAL` or `LOCAL`: the shop's own area only) and `deliveryExcluded` (a list
of districts the shop does not deliver to); `sellingSince`; `tierPinned`, `score`,
`scoredAt`, `tierChangedAt`; `darazStockWriteback` (default false). **Vendor** gains
`commissionBps` (null = no override). **Product** gains `takenDownAt` (the admin hid this
one product; the catalog job leaves it hidden) and `soldOutHereAt` (the seller marked it
sold out on the website; the catalog job keeps its stock at zero until the seller clears
it).

**Money.** Order columns stay `Float` rupees. Every amount in the credit, commission and
sponsored tables is an integer number of paisa; every rate is an integer number of basis
points (500 = 5%). Balances are capped at Rs 1 crore so an `Int` cannot overflow.

Three things Prisma cannot express are created by an idempotent setup script that the
deploy workflow runs after the schema push: the CHECK constraints on the credit account
(`balance >= 0`, `held >= 0`, `balance >= held`), a trigger refusing `UPDATE` and `DELETE`
on credit entries, and the account row for every vendor that exists on that day. The code
is correct without them: the guarded statement is the first lock.

An account row is also created where a vendor comes into being, because every real seller
applies after the last deploy: when an application is submitted, when the admin approves
it, and, as a belt, by the top-up movement itself just before it locks the row. The
platform vendor never gets one.

The same script has a second job, separate from the first: in production it checks that
the columns and tables this code needs exist (`orders.shop_id`, `vendor_orders`, the credit
tables, and whatever a later phase adds). The workflow runs that check before the build;
when it fails the workflow pushes the schema and checks again, and when it still fails the
deploy stops with the old build live. A failure of the constraints, the trigger or the
accounts is logged loudly and does **not** stop a deploy: the store does not depend on
them, and an urgent fix to the house shop must not be blocked by them.

### The two switches

`VENDOR_CHECKOUT_LIVE` is a second setting, `'true'` or `'false'`, default off, written by
an admin only, next to "Vendor listings" on the admin Vendors page. It is read in the same
query as `VENDOR_LISTINGS_LIVE` and passed into the same pure scope builder.

| Listings | Checkout | What a customer sees |
|---|---|---|
| off | either | Today's store. Checkout live has no effect. |
| on | off | Piece 3: seller products visible, "Ordering from this shop has not opened yet." |
| on | on | Selling shops have buy buttons; other seller shops stay as in piece 3. |

Legacy mode (no house shop, or one not backfilled) forces both off, as in piece 3.

Saving either switch rebuilds the cached storefront at once
(`revalidatePath('/', 'layout')`), because the product page bakes in whether it has buy
buttons.

**The switches gate placing an order and what the storefront offers. Nothing else.** Turning
"Vendor checkout" off is the kill switch and the first step of a rollback, and legacy mode
forces it off, so "off with seller orders still open" is an expected state. Every reader
and writer of an order that already exists branches on the order's shop alone, whatever the
switches or legacy mode say: the customer still sees the package and can cancel it (hold
released, product and variant restocked), the vendor can still accept, pack, ship and close
it, the deadline job still times it out, a courier event is still processed, and the house
cancel code never runs for an order with a shop. Only new seller orders are refused.

**Checkout is live only while the deadline job is running.** Every promise that an
unanswered order ends depends on a cron line the owner adds by hand. The job stamps the
time of each run in a setting. "Vendor checkout" cannot be switched on unless that stamp is
under 30 minutes old, and checkout counts as not live while the stamp is more than an hour
old: new seller orders stop, existing ones are untouched, and the admin Vendors page shows
"Deadline job last ran ..." in red. Deadlines are also applied on the spot when a customer
opens a package or a vendor lists orders, so a stalled cron cannot hold an expired order
open in front of the person looking at it.

### Who can be ordered from

Piece 3 has one rule, written three times (`orderBlock`, `buildScope`, `blockFor`). All
three change together, each by gaining a case that is taken only when checkout is live.

A shop's facts gain three things, loaded only for vendor shops and only when checkout is
live: whether it is a **selling shop**, whether its vendor's **credit is short**, and
whether its **backlog is full**.

A vendor shop's state gains one closed reason, `busy`:

| State | When (in addition to piece 3's table) |
|---|---|
| `closed`, reason `busy` | Checkout live, the shop is selling, and its vendor's available credit is not above the floor, or its unaccepted orders have reached its daily limit. |

The order rule for a vendor shop becomes:

1. hidden shop: `hidden`, as today;
2. checkout not live, or the shop is not a selling shop: `not-open`, as today;
3. the shop is closed (at its limit, paused, stale, busy): `closed`;
4. otherwise it may be ordered from.

The platform's shops keep today's rule exactly. The scope gains a second list,
`vendorOrderShopIds`, rather than widening `orderShopIds`: that list feeds the Facebook and
Google feed and guards the staff tools, and both must keep meaning "the platform's". Vendor
products stay out of the feed in this piece (question 11).

`busy` is one word on purpose. A customer is never told a shop is out of credit. The public
sentence is "<shop> is not taking orders right now." with no "today" or "tomorrow", and the
cart says "<shop> is not taking orders right now. Remove its items to check out the rest, or
try again later." The vendor panel and the admin see the true cause.

**Selling setup.** A vendor shop becomes a selling shop when its owner presses "Start
selling" on the shop page, which is enabled when: the shop is active and its catalog was
copied in the last 36 hours; pickup address, district and phone are filled; where it
delivers and the delivery charges that needs are set; the vendor's available credit is
above the floor. It records `sellingSince`. "Stop selling" clears it; orders already placed
must still be fulfilled. While a shop is selling, its pickup fields and delivery terms
cannot be blanked. A platform shop can never be made a selling shop: the house side sells
through today's checkout, and the route refuses it.

A selling shop whose catalog was last copied more than 36 hours ago is `closed` with piece
3's reason `stale` (for a shop that is not selling, piece 3's three days stand). The site's
copy of a seller's stock is only as fresh as the last copy, and the shop is the one
penalised for an order it cannot fill.

Where the rule is enforced: `priceOrderLines` (it now also returns each line's shop and
category); the stock statement of a vendor package (its own predicate, `shop_id = <that
shop>`, never the platform predicate); `cart-flags`; the product page and the cards
(`canOrder` is true for a selling shop while checkout is live, a fact that does not vary by
hour, so it is safe in cached HTML; the closed state is fetched live as in piece 3). POS, the
admin "add item" route and every staff write keep refusing a seller's product.

### Checkout split (decisions 1, 2, 14, 15)

**Grouping** is the server's. After pricing, lines are grouped by a pure function: the house
group holds lines with no shop or a platform shop (both of the owner's shops are one order
today, and stay one); every other shop is its own group. Packages are numbered with the
house package first, then shops by name.

**The quote.** `POST /api/checkout/quote` takes the cart lines and the address and answers
with the packages: who sells each, its lines, its subtotal, its delivery charge, its total,
and for a blocked shop the sentence to show. It writes nothing. The checkout page is built
from it. The cart page groups by seller from `cart-flags`, which, for a caller that sends
the marker, adds the shop to each line.

**Delivery charge per package.** The house package keeps today's behaviour in full: the
customer picks an option quoted from the platform's couriers, and the server checks the
floor. A vendor package's charge is computed by the server from the shop's own terms and is
never taken from the browser:

- `deliveryLocal` when the destination is in the shop's own area: the same district, or both
  inside the Kathmandu valley;
- `deliveryElsewhere` otherwise;
- 0 when the package's subtotal reaches the shop's `freeDeliveryOver`.

Both charges are whole rupees between 0 and an admin maximum (default Rs 500). No courier is
asked at checkout, so no vendor key is ever spent by anonymous traffic, and the amount the
customer owes cannot move after confirmation. The difference between this charge and what
the vendor's courier bills is the vendor's, as on Daraz.

**Where a shop delivers.** Because no courier is asked, the shop says where it delivers:
"all Nepal" or "my area only", with an optional list of districts it does not serve. A shop
that delivers to its own area only needs the local charge alone. The rule is enforced in
the same pure function that computes the charge, so the quote, the cart and the order
transaction agree: a destination the shop does not serve blocks that shop's items with
"<shop> does not deliver to <district>. Remove its items to check out the rest." The "Sold
by" box says where the shop delivers. An order to a place the shop has said it serves and
then rejects as `CANNOT_SHIP` counts against the shop; an order outside its stated area can
no longer be placed at all.

**Payment.** A checkout with a vendor package is cash on delivery, for every package
(question 4). A vendor package's `codAmount` is its subtotal plus its delivery charge.
Platform money (coupon, automatic discount, gift card, store credit, free-delivery
threshold, subsidy) is computed over the house package alone; in a house-only cart that is
the whole cart, so nothing changes.

**The page computes what the server computes.** The checkout page today derives everything
from one whole-cart subtotal: the coupon it validates, the automatic discount, the
free-delivery threshold, the courier quote, the store-credit cap, and the figures it posts.
When a seller package is present, every one of those is fed from the house package's lines
and subtotal instead (in a house-only cart they are the same objects, so nothing moves).
Otherwise a cart of Rs 3,000 of house items and Rs 3,000 of a seller's, with free delivery
over Rs 5,000, would show the house delivery as free, post 0, and be refused for ever by a
server that rightly measures the house package alone.

**The request.** `POST /api/orders` with `split: 1`, a `checkoutKey`, and `packages: {
houseTotal, vendor: [{ shopId, deliveryCharge, total }] }`, the client's copy of what the
page showed. In a split request the existing top-level fields (`subtotal`,
`deliveryCharge`, `total`, `codAmount`, the coupon, the gift card, the store-credit amount)
describe the **house package only**; they are absent in a seller-only checkout. The server
recomputes. The price check compares the client's `subtotal` with the house group's, and
`PRICE_CHANGED` answers with the house lines. If a seller package differs, or the house
package's final total differs from `houseTotal`, it answers 409 `PACKAGES_CHANGED` with the
fresh figures, as `PRICE_CHANGED` does for prices today. So no package is ever placed for
an amount the customer did not see.

**The route.** First of all, for a request that carries the marker and a valid key, one
indexed read looks for orders already placed with that key (see "A checkout is safe to
repeat"); a house-only checkout never has one, so it always misses. Then, after
`priceOrderLines`:

1. No vendor group: the existing code continues. Nothing in it has changed.
2. A vendor group and no marker: 409, nothing written. With checkout off this is today's
   sentence for an unavailable item; with it on, "Some items are sold by other sellers and
   can be ordered on the website. Remove them to order the rest." (code
   `VENDOR_ITEMS_NEED_UPDATE`; the sentence names the website and not "the latest app"
   until an app release that can check out seller items exists).
3. A vendor group, the marker, and a payment method other than cash on delivery: 409
   `VENDOR_COD_ONLY`.
4. Only vendor groups: the new module places them and answers.
5. Both: the existing code runs with the house group as its cart; inside its transaction,
   after the house order is written, one call writes the vendor packages; after the
   transaction, the house notices run as today and the vendor notices run beside them.

**One transaction.** Its first statement takes a transaction-scoped advisory lock on the
checkout key and looks again for orders with that key: found, the whole transaction is
abandoned and the first request's orders are the answer. Then, for each vendor package, in
a fixed order (by vendor, then shop, so two checkouts cannot deadlock): hold the commission
(see "Credit ledger"; an order whose commission is zero holds nothing, but the shop's
credit must still be above the floor); check the backlog and
the buyer's open orders; lower the stock of each line, product and variant; create the order
(`PENDING`, cash on delivery, the shop, the checkout id, package numbers) with its items and
its `VendorOrder` row; write the ledger entry, the inventory log and the first timeline row.
Any refusal rolls back the whole checkout, house package included, and names the shop.
The transaction's time limit is set explicitly; nothing inside it talks to a network.

Two brakes live in that transaction because they need its lock:

- **Backlog.** A shop with a daily limit stops receiving orders while its unaccepted orders
  number the limit or more.
- **One buyer.** One buyer (account, or guest phone) may have at most two unaccepted orders
  with one shop.

**After the transaction**, each best-effort: an order code per package; the customer's
email; the customer's phone message; the shop's notice; the guest's "save my info" account;
and a storefront rebuild if a shop just closed.

- **Order codes.** A vendor package's code is a prefix taken from the shop (not from the
  first item's SKU) and six random characters from an alphabet without look-alikes, for
  example `BPSGADG-K7Q4XM`. It is not a counter: a per-shop counter would let anyone walk a
  shop's orders one by one and read off how many it sells.
- **The guest's account.** A guest who ticks "Save my info for next time" gets the same
  profile, saved address and sign-in link in a seller-only checkout as in a house one, and
  in a mixed checkout the new account owns **every** package, not the house order alone. The
  house handler's own nudge is not touched; the seller-only path calls the same logic, and
  after a mixed checkout the house order's new owner is copied onto its sibling packages.
- **The phone message.** See "Emails and notices": a buyer who gave only a phone is told of
  each package by the existing WhatsApp confirmation.

**The answer** keeps `orderId` and `orderCode` (the house order, or the first package) and
adds `checkoutId` and `orders: [{ orderId, orderCode, shopId, shopName, packageNo,
packageCount, deliveryCharge, total }]`, the house order included with a null shop. A
repeat is answered in the same shape. A seller-only answer also carries the guest's sign-in
token when one was made, as the house answer does today.

### Vendor order lifecycle (decisions 6, 7)

The stage is the seller-side truth; the order's status is what customers and both apps read.

| Stage | Order status | Meaning |
|---|---|---|
| `NEW` | `PENDING` | Placed, waiting for the shop to accept |
| `ACCEPTED` | `CONFIRMED` | The shop will ship it |
| `PACKED` | `PROCESSING` | Packed; the customer can no longer cancel |
| `HANDED_OVER` | `SHIPPED` | With the courier |
| `DELIVERED` | `DELIVERED` | Delivered; cash collected by the courier |
| `RETURNED` | `CANCELLED` | Failed delivery or returned to the seller |
| `CANCELLED` | `CANCELLED` | Cancelled before hand-over |

| From | What happens | By whom | To | Effects |
|---|---|---|---|---|
| (checkout) | placed | customer | `NEW` | commission held; stock down; `acceptBy` = now + accept window |
| `NEW` | accept | owner, manager | `ACCEPTED` | counted for the shop's day; `handOverBy` = now + hand-over days |
| `NEW` | reject, with a reason | owner, manager | `CANCELLED` (seller) | hold released; stock back |
| `NEW` | accept window passes | system | `CANCELLED` (system, `ACCEPT_TIMEOUT`) | hold released; stock back; counts against the shop |
| `NEW`, `ACCEPTED` | cancel | customer | `CANCELLED` (customer) | hold released; stock back; day count given back the same day |
| `ACCEPTED` | pack | owner, manager, packer | `PACKED` | |
| `ACCEPTED`, `PACKED` | book the courier, or enter tracking | owner, manager, packer | same stage | a shipment exists |
| `ACCEPTED`, `PACKED` | cancel, with a reason | owner, manager | `CANCELLED` (seller) | the booking is cancelled at the courier first; then hold released; stock back; counts against the shop |
| `PACKED`, with a shipment | hand over | owner, manager, packer | `HANDED_OVER` | |
| `ACCEPTED`, `PACKED` | the courier's own answer says picked up | courier | `HANDED_OVER` | |
| `ACCEPTED`, `PACKED` | `handOverBy` passes | system | same stage, `late` | the customer may now cancel even if packed |
| `ACCEPTED`, `PACKED` | twice the hand-over days pass | system | `CANCELLED` (system, `HANDOVER_TIMEOUT`) | as a seller cancel, the courier asked first |
| `ACCEPTED`, `PACKED`, `HANDED_OVER`, with a courier shipment | the courier's own answer says delivered | courier | `DELIVERED` | commission charged; order marked paid. From `ACCEPTED` or `PACKED` the order passes through `HANDED_OVER` in the same transaction |
| `HANDED_OVER` | the courier reports a delivery attempt that failed, or a re-delivery | courier | same stage | a timeline row; the customer is told the courier will try again; the reason is kept for a later return |
| `ACCEPTED`, `PACKED`, `HANDED_OVER`, with a courier shipment | the courier's own answer says cancelled after failing, or returned | courier | `RETURNED` | hold released; stock back; fault recorded |
| `HANDED_OVER`, hand-entered | mark delivered | owner, manager | `DELIVERED` | commission charged |
| `HANDED_OVER`, hand-entered | report returned | owner, manager | `RETURNED`, settlement `REVIEW` | the admin releases or charges |
| `HANDED_OVER`, hand-entered | no word for the close days | system | `DELIVERED` | commission charged |
| `HANDED_OVER`, courier shipment | no news from the courier for the silent days, or the seller reports it lost | system, owner, manager | same stage, settlement `REVIEW` | listed for the admin under "Stuck with courier"; the customer sees "Delayed with the courier" and the seller's phone |
| `HANDED_OVER`, in review | decide: lost | admin | `RETURNED`, fault `COURIER` | hold released; stock **not** put back; left out of the score |
| `RETURNED` or `CANCELLED`, with a courier shipment | the courier's own answer says delivered after all | courier | same stage, flagged `LATE_DELIVERED` (settlement unchanged) | a timeline row; on the admin's "Needs a decision" list |
| `RETURNED` or `CANCELLED`, flagged `LATE_DELIVERED` | confirm it was delivered | admin | `DELIVERED` | a late charge of the frozen commission; stock taken down again; order marked paid |
| any open stage | cancel or set the outcome, with a note | admin | as chosen | ledger follows the outcome |
| `DELIVERED` | give the commission back | admin | `DELIVERED` | a refund entry |

Rules that apply to every row:

- A transition is one transaction, with an explicit time limit: the order's status, the
  stage, the ledger entry and the timeline row together. A stage never moves backwards,
  with the one exception in the table (a late "delivered" the admin confirms). Doing the
  same thing twice changes nothing. A ledger refusal other than "already done" aborts the
  transition and leaves an error the admin can see; an order is never moved to a stage
  whose money did not move.
- **A parcel the courier may already hold is never cancelled blind.** For any cancel
  (customer, seller, system or admin) of an order with a live courier booking, the courier
  is asked to cancel first, outside the transaction, and the order is cancelled only when
  the courier confirms. When the courier answers that the parcel is already collected or
  can no longer be cancelled, the order is handed over instead and the customer is told
  "This order is already with the courier." (409). When the courier cannot be reached, the
  cancel is refused and can be tried again; a deadline simply waits for the next run.
- Defaults, all admin settings: accept window 24 hours; hand-over 3 days (cancelled at 6);
  hand-entered shipments close as delivered after 15 days; a courier shipment with no news
  for 10 days goes to review. **The accept window and the hand-over days are counted in
  working time**: an order placed on Friday at 18:00 is due on Sunday at 18:00, and a day
  the admin lists as a public holiday is skipped the same way. The close days and the silent
  days are calendar days. A shop that closes for longer pauses itself (piece 3's pause),
  which the "Start selling" confirmation says.
- One reminder is mailed to the shop when a quarter of the accept window is left.
- Seller cancel reasons: `OUT_OF_STOCK`, `CANNOT_SHIP`, `UNREACHABLE`, `SUSPECTED_FAKE`.
  Rejecting a **new** order from a **first-time buyer** as unreachable or suspected fake
  never counts against the shop: placing such an order costs a rival nothing, so clearing
  it must cost the shop nothing. For a buyer with a delivery history, and for any
  cancellation after the shop accepted, those two reasons are forgiven up to
  `max(2, ceil(one fifth of the shop's orders in the scoring window))` and count like the
  others beyond that. An `OUT_OF_STOCK` rejection of a new order counts half: the site's
  copy of the stock can be a day old through no fault of the shop. Every rejection is listed
  for the admin, and a shop whose forgiven rejections pass 10 in the window, or a third of
  its orders, is flagged there for a look rather than marked down by rule.
- **Suspending a vendor** cancels its `NEW`, `ACCEPTED` and `PACKED` orders in the same
  request, as admin cancellations (holds released, customers told, the courier asked first).
  Parcels already with a courier keep being followed.
- **A shop with open website orders cannot be archived or deleted, and its courier account
  cannot be removed**: "Finish or cancel the open website orders first." The sealed key is
  what follows a parcel in transit.
- **An order waiting for the admin does not wait unseen.** Every order with a review reason
  is on the admin's "Needs a decision" list with its age, and those older than seven days
  are in the admin's daily mail.
- The customer cancels from the account page (the existing route, which branches on the
  shop) while the stage is `NEW` or `ACCEPTED`, or at any stage before hand-over once the
  order is `late`. After packing the answer is "The seller has already packed this order. It
  can no longer be cancelled here." A guest cancels from the tracking page with the order
  code and the full phone number of the order. That form is limited per network address,
  and after five wrong phone numbers for one order it stops working for that order (the
  buyer is pointed to the seller's phone or to signing in).
- The customer may change the address while the stage is `NEW` or `ACCEPTED`, no shipment is
  booked, and the new address has the same delivery charge.
- Loyalty points and referral rewards are not awarded for vendor orders.
- The existing return-request route refuses a vendor order and shows the seller's name and
  phone to the buyer instead.
- The timeline (`OrderStatusLog`) gets a row for each transition with source `SELLER`,
  `SYSTEM`, `ADMIN` or the courier's name, in plain words the tracking page already knows
  how to show. **A timeline row of a vendor order carries fixed wording only.** The public
  tracking answer returns every row with its comment to anyone who has the order code, so a
  seller's cancel note, an admin's note and a courier's free-text comment are never written
  there: notes live in the private columns, and a courier comment is shown to a customer
  only as the fixed sentence its listed reason maps to.

**The staff side never moves a vendor order, and never reads one.** The admin order routes
(read one order, status, assign delivery, cancel delivery, retry, items, delete), the
WhatsApp bot, the payment callbacks and the mobile eSewa redirect all refuse an order that
has a shop: "This order belongs to a seller's shop. Open it under Vendors, Orders." Reading
is refused as firmly as writing: `GET /api/admin/orders/[id]` is open to every staff token,
and a vendor order's customer must not reach every staff device. The house Pick & Drop
webhook looks up house orders only, so an unsigned post can never reach a vendor order. The
admin's own tools for vendor orders are separate, admin-only routes (see "Admin controls").

"The platform's sales" also covers an order's children. Sums over order lines (the
analytics page's top products and revenue by category join `order_items` to products and
never to orders), status logs and code counters are house only too; the danger-zone "clear
orders" removes house orders and their children and leaves a seller's orders whole.

### Courier per shop (decisions 3, 6, 13)

**The account.** `ShopCourierAccount`, one per shop and courier: the provider
(`PICKNDROP`, `PATHAO`), the credentials as one sealed blob, a hint (the last four
characters, the only part ever shown), the courier's base address (set once, when the
account row is created, from a constant; never taken from the vendor and never changed by a
later save. Outside production, and only there, an environment variable makes new accounts
point at a fake courier on the developer's own machine, which answers in the recorded shape
of each courier's replies), the pickup details that courier
needs (Pick & Drop: the pickup branch, area and the registered
business address; Pathao: name, phone, address, latitude, longitude), a webhook token and a
sealed webhook secret, when it was verified, the last error, and a count of webhook posts
that were refused (shown on the courier card, so a courier whose real posts are all being
rejected is noticed).

**Sealing.** A module in `src/lib/vendor` wraps `seal` and `open` of `secretbox.mjs` with
its own key, `COURIER_KEY_SECRET`, so a leak of one key does not open the other kind of
secret, and with neutral error wording. Without the key configured, saving a courier key
answers "Courier keys cannot be saved yet" and nothing is stored. The sealed column is in
no select of any query file; the API answers only `{ connected, hint, savedAt, verifiedAt,
pickup }`. Archiving a shop nulls it, as it does the Daraz tokens; a shop with open website
orders cannot be archived, so no parcel in transit loses the key that follows it. Only an
owner may save or replace a key.

**Verifying.** Saving a Pick & Drop key reads, with that key, the addresses registered on
the vendor's account and the courier's branch list, shows the vendor the address the
courier has on file, and stores the branch. That read is the connection test, and it is how
"collected from the vendor's own warehouse" is made true: Pick & Drop collects from the
address registered on the account that owns the key. An account with several addresses
stores the chosen one. Pathao is verified by obtaining a token; it needs a pin on the map.

**Booking.** "Book courier" on a vendor order, for a shop with a verified account: the
courier's create call with the shop's configuration, the order's `codAmount` as the cash to
collect, and the order code as the reference. It runs outside any database transaction. The
answer's tracking id is stored in a new `Shipment` row (`orderId`, `shopId`, `provider`,
`accountId`, `trackingId`, `lookupKey`, `attempt`, `codAmount`, `courierCharge`,
`bookedAt`, `cancelledAt`, `evidence`, when the courier last had news of it, and when it
was re-read after closing; for a hand-entered shipment the courier's key from the admin's
list, or the name the seller typed. No link is stored). The house order columns
(`pathaoOrderId`, `pndOrderId`, `pathaoHash`) are not used for vendor orders. A booking can
be cancelled and made again; each attempt is a row. Cancelling a booking, like cancelling
an order that has one, asks the courier first: when the courier answers that the parcel is
already collected, nothing is cancelled and the order is handed over.

**Hand-entered tracking.** For any other courier, or before an account is connected: a
courier chosen from a list the admin maintains (name, and the pattern of its tracking page)
or "Other" with a name, and a tracking number of 4 to 40 letters, digits and dashes. **The
seller never types a link, and nothing the seller types is shown to a customer as a link or
as the platform's words.** For a listed courier the customer sees its name and a link built
from the admin's pattern; for "Other" the customer sees "the seller's courier" and the
tracking number as plain text, and the name the seller typed is shown in the panel and the
admin only. Today's code deliberately never shows an external carrier link; a link typed by
a seller and shown on the platform's own page and mail would be a ready-made "pay Rs 150 to
release your parcel" trap. The shipment's evidence is `MANUAL` and its provider is stored
as `MANUAL`, never as the name of an integrated courier, so no webhook or poll can ever
attach to it.

**The label** is the site's own print page, escaped throughout, under the print pages' strict
headers: shop name, pickup address and phone as the sender; the customer's name, phone and
address; the order code; "Cash to collect: Rs N"; and the tracking number as a Code 128
barcode. It uses piece 2's paper choices (A4 one a sheet as the default, A4 two a sheet, the
label roll, the printer's own size). The pick list reuses piece 2's page. A vendor invoice
is a new page whose seller is the vendor (name, PAN), not the platform's letterhead, with
no tax computation. The customer can open that invoice only once the order is delivered
(before that: "The invoice is available once the order is delivered."): it carries the
seller's PAN, pickup address and phone, and an order that costs nothing to place and
nothing to cancel must not be a way to collect them.

**Status: the courier's own answer is the proof.** One function, `confirmShipment`, reads a
parcel from the courier with the shop's sealed key and the address stored on the account
(Pick & Drop: order details with its status log; Pathao: the parcel), checks that the
tracking id, the cash amount and the recipient's phone are the order's, and turns what it
read into events. Only that read can hand a parcel over, end an order, charge or release
commission, or count for the score. Two things call it:

- **Polling.** A cron route reads each shop's open courier shipments on a schedule. It is
  how Pathao is followed, how a Pick & Drop shop is followed until its webhook works, and
  the reason a lost webhook costs minutes and not an order. It also re-reads every shipment
  once more within a day of its closing; a courier answer that contradicts how the order was
  closed flags the order for the admin's decision.
- **A webhook, as a prompt.** `/api/webhooks/courier/<token>`. The token finds the account,
  and so the shop. The signature is checked with that account's secret (Pick & Drop: HMAC of
  the raw body; Pathao: its secret header, which is the secret itself); a post that fails
  it is refused and counted. The shipment is looked up by that shop, that account and the
  tracking id, never across shops, and only among shipments the server booked: a post for a
  hand-entered shipment is ignored. The event is stored, and for anything that would hand
  over or end the order the server calls `confirmShipment` at once and acts on **its**
  answer, not on the post. A post the courier's answer does not bear out changes nothing
  and is flagged for the admin. So a seller who posts a correctly signed "delivery failed,
  customer not reachable" for a parcel that is on its way, or "delivered" for a parcel that
  never moved, gains nothing.

Registering a webhook. Pathao takes the address and secret in its own dashboard, so the
panel shows them once to the owner; that is harmless, since a post proves nothing. Pick &
Drop is registered through its API with the shop's key, and its secret is shown to nobody.
Pick & Drop's documentation does not say which header carries its signature or how it is
made (the house route says the same and accepts unsigned posts), and registering replaces
whatever webhook the vendor's account already had. So Pick & Drop registration stays
switched off in the code, and those shops are followed by polling, until the owner's one
sandbox step has recorded what a real post looks like.

**What each courier status means** is one pure function, pinned by tests. For Pick & Drop:

| Statuses | Meaning |
|---|---|
| `package_pickup_assigned` | nothing yet |
| `package_pickup_1st_attempt_failed`, `package_pickup_reattempt_failed` | no stage; a failed pickup |
| `package_pickup_success`, and every transit status up to `out_for_delivery` and `about_to_deliver` | `HANDED_OVER` |
| `1st_attempt_failed`, `package_redelivery`, `package_reattempts_failed` | **no stage.** A delivery attempt failed and the courier will try again. Stored, shown on the timeline, the customer told; the reason is remembered |
| `delivered` | `DELIVERED` |
| `delivery_failed_and_cancelled`, `package_returned`, and the return-leg statuses (`return_at_transit_hub`, `package_returned_from_transit_hub_to_transporter`, `received_from_transporter_to_dispatched_hub`, `fd_package_ready_to_return_to_shipper`, `package_returned_from_lastmile_sation_to_transporter`, `cr_package_ready_to_delivered_to_qcc`) | `RETURNED` |
| anything else | no stage; stored |

A second delivery is routine for cash on delivery in Nepal, and the courier's own sample
event is `package_reattempts_failed` with "Customer instruct to postpone". Treating a
failed attempt as the end would show the customer "returned" for a parcel that arrives the
next day and lose the commission on it.

**Whose fault a return was** is taken from the most recent failed-attempt reason of that
shipment (the reason comes with the attempt, not with the return that follows), or from the
return's own comment when there was none. Every reason the courier documents is classified;
matching ignores case and looks for the phrase inside the comment:

| Fault | Reasons |
|---|---|
| `CUSTOMER` | Customer already received same package; Customer not order; Customer cancel before Delivery; Customer checked and canceled the order; Customer instruct to postpone; Customer has no cash available; Customer not reachable; Customer mobile switch Off; Phone Number does not exist; Always call forwarded; Customer number is hanging up after 2/3 ring; Customer does not pick call; Wrong Phone Number; Customer Out of home; Customer out of valley; Customer Busy; Wrong Location; Customer change delivery location; Customer out of service area; Fake order |
| `COURIER` | Package Damage (damage in transit); Delivery Person Change; Vehicle breakdown; Delivery Person had an accident; Rider tried to deliver but couldn't be due to a busy schedule; The package cannot be delivered due to weather conditions; Late Delivery Process |
| `SELLER` | Wrong Product |
| `UNKNOWN` | COD Issue; any text not listed (the courier says other comments occur) |

Pathao gives no reason at all, so a Pathao return is `NO_REASON`, which is a different thing
from an unlisted reason and is scored differently (see "Scoring"). A failed **pickup**
attempt counts against the shop's speed only when its comment names a reason that is not
the courier's; an attempt with no comment adds nothing, because the courier's data does not
say why a rider did not collect.

**The cash check.** The read compares the cash the courier is to collect with the order's.
For Pick & Drop that figure is in the order details. Pathao's parcel answer carries no
cash-to-collect field; the receiver's item price is compared when the answer has it, and an
absent figure means "not checked", never "mismatch". The recipient's phone is treated the
same way. A real mismatch is flagged and that delivery is not courier-proven.

Each event is stored once (`ShipmentEvent`, unique on shipment, raw status and courier
time) with when it was applied. Storing an event and acting on it are separate: an event
that was stored and whose action failed (a lock, a restart during a deploy) has no applied
time, and the next poll or the next run of the deadline job applies it. Nothing is lost
because it was seen once. Pick & Drop's times are Nepal local without a zone; vendor events
are stored at the true instant (the house parser, which is 5 h 45 m late, is not touched).

A parcel can be lost, or its news can simply stop. Neither courier has a "lost" status, so
a courier shipment with no event for 10 days (an admin setting) goes to review, the seller
can report it lost, and the admin decides (see the lifecycle table).

Tracking pages for a vendor package read the stored timeline only. A customer's page view
never spends a vendor's courier quota.

**Helping a vendor get an account.** The courier section of the shop page explains what
each courier is for (Pathao: same-day inside the valley; Pick & Drop: the whole country),
what to ask the courier for (a business account with API access and cash on delivery), and
shows contact text the admin maintains. Opening the account is between the vendor and the
courier.

### Credit ledger and top-ups (decisions 4, 12)

**The account.** One per vendor: `balancePaisa`, `heldPaisa`, and when the low-credit warning
was last sent. Available credit is balance minus held. One account serves all of a vendor's
shops, so one top-up reopens all of them.

**The entries.** Append-only. Each has: the vendor, the shop when there is one, a kind, the
change to the balance, the change to the held amount, the balance and the held amount after
it, what it refers to (an order, a top-up, a withdrawal, a sponsored booking, an
adjustment), who did it, a note, the time, and a sequence number. A unique key over
(reference type, reference id, kind) means one hold, one charge and one release per order
at most.

The sequence number is what orders a vendor's entries. The time cannot: it is the moment a
transaction began, not the moment it held the lock, and two holds written by one checkout
carry the same time. The number is taken when the row is inserted, which happens under the
account's row lock, so for one vendor it is the true order.

| Kind | Balance | Held | When |
|---|---|---|---|
| `TOPUP` | + | | a top-up is approved |
| `COMMISSION_HOLD` | | + | a vendor order is placed |
| `COMMISSION_CHARGE` | − | − | it is delivered |
| `HOLD_RELEASE` | | − | it is cancelled or returned |
| `REFUND` | + | | the admin gives a charged commission back |
| `ADJUSTMENT` | + or − | | the admin corrects something, with a note |
| `SPONSORED_CHARGE` | − | | a sponsored booking is bought |
| `SPONSORED_REFUND` | + | | a booking is cancelled, or days on which it could not show are given back |
| `WITHDRAWAL` | − | | unused credit is paid back to the vendor |
| `LATE_CHARGE` | − | | the admin confirms a delivery the courier reported after the order was closed and its hold released |

**Every movement is one short sequence inside one transaction.** The account row is locked
first, so two movements of one vendor queue behind each other. Under that lock the entry's
unique key is looked up: if it exists this is a replay, and nothing is changed. Then the
guarded update of the account row, which returns the new figures or nothing:

- a hold requires `balance − held − amount >= floor`;
- a sponsored charge requires `balance − held − amount >= the warn level`, so buying an
  advertisement can never be what closes the shop;
- a negative adjustment, a withdrawal and a late charge require `balance − amount >= held`
  (the floor does not apply: this is the vendor's own money leaving, or a debt being paid).

**A hold is settled once, and that is the ledger's rule.** "Held" is one figure per vendor,
so "held covers the amount" says nothing about one order. For a charge or a release the
ledger therefore looks, under the lock, for the hold entry of that same order: there must
be one; there must be no charge and no release for it yet (either one found is a replay,
and nothing changes); and the amount moved is the hold's own amount, not a figure the
caller passes. That is also what makes the frozen commission frozen. With other orders'
holds outstanding, exactly one of a charge and a release can ever be written for an order.

**A movement of zero is not a movement.** A commission of zero (a rate of 0%, which the
admin may set) writes no hold, and the order's settlement is `NONE`; delivering or
cancelling it moves nothing. A refund of zero and a slot priced at zero write nothing. None
of them is an error. Placing a zero-commission order still requires, under the account
lock, that the vendor's available credit is above the floor: the shop must be open.

Then the entry is inserted with the figures the update returned. If the update returned
nothing, the caller gets a typed refusal: at checkout that is "the shop is not taking
orders". The unique key on the entries is the backstop for the lookup, and the CHECK
constraints for the guard: either firing aborts the whole transaction.

**A checkout is safe to repeat, by the database and not by a look beforehand.** The browser
sends a random key with the request; it becomes the checkout id. Three things make a second
request with the same key answer with the first one's orders and place nothing, even when
the two arrive in the same millisecond:

- the transaction's first statement is an advisory lock on the key, held to the end, and the
  first thing done under it is to look for orders with that key;
- each vendor package's order id is derived from the key and the shop, so even without the
  lock the second insert collides on the primary key and the second hold on the ledger's
  unique key, and the whole transaction, house order included, rolls back;
- the lookup also runs before pricing, so a retry of a checkout that already succeeded is
  answered with its orders and not with whatever the first order changed: the coupon's last
  use spent, or the shop now closed because that very order filled its backlog or took its
  credit to the floor.

A repeat must be the same checkout: every package stores a hash of the cart and the phone,
and a request that reuses a key with a different cart or phone is refused (409
`CHECKOUT_KEY_REUSED`), never answered as "placed". The repeat's answer includes the house
order of a mixed checkout.

**Reconciling.** Two pure functions, run by the same nightly job and shown on the same
admin page.

The first compares an account with its own entries: balance equals the sum of balance
changes, held equals the sum of held changes, walking the entries in sequence order
reproduces every "after" figure, and the entry with the highest sequence number agrees with
the account.

The second compares the ledger with the orders, because the failures that matter most leave
the first check green: held equals the sum of the frozen commissions of orders whose
settlement is `HELD` or `REVIEW`; every `CHARGED` order has exactly one charge and every
`RELEASED` order exactly one release, each equal to its hold; no order that has ended
(delivered, returned, cancelled) is still `HELD`; every hold entry points at an order that
exists. Each breach is reported with the order's code.

A mismatch of either kind is shown in red and alerts the admin by email. Nothing "fixes" a
mismatch automatically.

**Top-ups.** A top-up request has: the vendor, a method (text: `BANK` or `WALLET_QR` now), an
amount, the payment's reference, a proof file, who submitted it, a status (`PENDING`,
`APPROVED`, `REJECTED`, `CANCELLED`), who decided, when, and a note; plus a gateway
reference that is empty for manual methods.

- The top-up page shows the admin's payment instructions and QR picture, and takes the
  amount, the reference and a photo or PDF of the slip.
- Proofs are private: stored outside the public uploads folder under a random name, with no
  media gallery row, served only by a route that checks the caller is that vendor's owner or
  an admin, with `private, no-store`. JPEG, PNG, WebP or PDF, 5 MB at most.
- The same reference cannot be submitted twice by one vendor. The admin's screen warns when
  any approved top-up of any vendor carries the same reference. Both checks compare a
  normalized form of the reference (upper case, letters and digits only), so `TXN123`,
  `txn-123` and `TXN 123` are one reference. A hash of the proof file is stored too, and
  the admin is warned when the same file was used on an earlier request of any vendor.
- **Every decision on a request is one conditional statement.** Approving is
  `... WHERE status = 'PENDING'` plus the `TOPUP` entry in one transaction, so two clicks or
  two admins credit once. Rejecting, and the vendor's own cancelling, are conditional in the
  same way and report "already decided" when no row changed: a Cancel that overlaps an
  Approve can never leave a credited top-up marked cancelled and its reference free to be
  submitted again.
- The admin may correct the amount to what the statement shows; the corrected amount must
  be above zero, in whole paisa, and under the balance cap, and is checked before anything
  is written. If the credit cannot be written for any reason, the approval is rolled back
  with it: a request is never `APPROVED` without its entry.
- The top-up page says, before any money is sent: "Unused credit is returned on request
  once you have no open order."
- **Adding a gateway later** needs no schema change: a new method value, the request row as
  the thing being paid, its id as the gateway's transaction reference (the way subscriptions
  already reuse eSewa and Khalti), and an approval performed by the verified callback
  instead of an admin. That callback must do what today's order verification does not:
  compare the paid amount with the request's, and credit only from `PENDING`.

**Getting credit back.** Prepaid credit is the vendor's money held by the platform, so it
has a way out. An owner may ask for unused credit to be returned while the vendor has no
open website order and no running sponsored booking: an amount up to the available credit,
and where to send it. The admin pays it by bank transfer and marks the request paid with
the payment's reference, which is one conditional statement plus a `WITHDRAWAL` entry
(guarded so the balance never falls under what is held; the floor does not apply). A
request has the statuses `PENDING`, `PAID`, `REJECTED`, `CANCELLED`. A withdrawal is its
own kind, so a report can tell money returned from a correction. The owner of a suspended
vendor keeps read-only access to the credit page and may ask for a withdrawal; nothing else
in the panel opens for them. The reports list the credit of suspended vendors and of
vendors with no active shop separately: it is owed and nobody is selling against it.

### Commission rates and freezing (decision 4)

- Rates are whole basis points, 0 to 5000.
- The platform default is a setting. A vendor may have an override. A category may have a
  rate.
- For each line of a vendor order the rate is: the vendor's override when there is one;
  else the rate of the product's category when there is one; else the default. A vendor's
  own rate is a negotiated deal, so it replaces everything (question 6).
- A line's commission is `round(line amount in paisa × rate ÷ 10000)`, halves up. An order's
  commission is the sum of its lines. The base is the items; the delivery charge carries no
  commission.
- The result is frozen on the order when it is placed: base, amount and the per-line detail.
  Changing a rate afterwards changes no existing order.
- Every change of the default, of a vendor's override or of a category's rate is recorded
  (what, old, new, who, when, and from when it applies). A vendor sees the rates that apply
  to them and their history, never another vendor's override.
- **The admin may change a rate at any time; a seller is told when it changes.** Every
  change of a rate, or of the credit floor, that affects a seller sends that seller one
  mail ("Your commission rate changes from 5% to 6% on 8 December") and shows a banner in
  the panel for 14 days. Each change carries the day it takes effect. The admin chooses it;
  the form offers today for a decrease and seven days ahead for an increase of a rate or of
  the floor, and the admin can set either to today. A change dated ahead is stored and
  applied by the deadline job on its day; an order placed before then freezes the old rate.
  Raising the floor from Rs 500 to Rs 5,000 without notice would close every seller's shops
  in one click with the message "credit has run out".
- A rate of 0 is a legal rate. An order whose commission comes to zero holds and charges
  nothing (see "A movement of zero is not a movement").

Worked examples the tests use, default 500:

- Rs 1,499 × 1 in a category with no rate, and Rs 250 × 2 in a category at 800:
  `149900 × 500 ÷ 10000 = 7495` and `50000 × 800 ÷ 10000 = 4000`, together 11,495 paisa
  (Rs 114.95).
- The same order for a vendor whose override is 300: `4497 + 1500 = 5997` paisa.
- Rs 999 at 550: 5494.5 rounds to 5,495 paisa.

### The out-of-credit rule (decision 5)

Three levels, all in rupees, all admin settings:

- **Warn** (default Rs 1,500). When available credit falls below it, the panel shows a
  banner to owners ("Credit is low: Rs N left. Top up to keep taking orders.") and to
  managers without the figure ("Credit is low. Ask the owner to top up."), and one email
  goes to the owner. The email is sent once per fall; a top-up that lifts credit above the
  level arms it again.
- **Floor** (default Rs 500). A new order is accepted only if, after holding its
  commission, available credit is still at or above the floor. This is the guarded
  statement itself.
- **Stop.** When available credit is at or below the floor, every selling shop of that
  vendor is `closed` with reason `busy`: out of ranked lists, pages open, "not taking orders
  right now". An approved top-up or a released hold reopens them.

Between the floor and the floor plus a large order's commission, a listed shop can still
refuse one particular order at checkout. That order's customer is told the shop is not
taking orders right now and nothing is placed. The warn level exists to keep vendors out of
that band.

When a movement takes available credit across the floor in either direction, the route that
caused it rebuilds the cached storefront.

The house shops have no account and no credit rule. "No account" means "not short" for a
platform shop, and "short" for a seller's: the two are never confused, and no credit
banner, credit page or top-up form is ever shown to the platform vendor's people.

The settings that carry money are written by one door only. The existing generic settings
route lets any platform manager write any key, so it refuses, for every role, every setting
name beginning `VENDOR_` except the two live switches (which stay admin-only and validated
there). The commission rate, the floor, the warn level, the deadlines and, above all, the
top-up payment instructions and QR picture (which decide whose account every vendor pays
into) are written only by the admin-only selling route, validated, with a history row
that names who changed them and when. The top-up page shows the vendor when the
instructions last changed.

### Stock (decision 8)

- Placing a vendor order lowers the site's copy at once, in the checkout transaction:
  `products.stock`, and the chosen variant's `product_variants.stock`, each guarded so it
  cannot go below zero. (A house order keeps today's behaviour, product level only.)
- Cancelling or a return puts the quantity back.
- **The next catalog copy stays the master, minus what was sold here and Daraz does not know
  about yet.** Without this, the morning copy would hand a sold unit back. For a vendor shop
  the stock statement of the catalog job writes `Daraz's figure − reserved`, never below
  zero, in the same statement. *Reserved* for a product or variant is the quantity in that
  shop's vendor orders placed in the last 14 days that are not cancelled or returned and
  whose `darazStockAt` is empty.
- `darazStockAt` is set when the vendor ticks "I have updated Daraz" on the order (the panel
  shows "Reduce this item on Daraz by N" until then), or when the write-back confirms.
- The house shop's catalog run is unchanged: it has no reservation.
- **"Sold out on the website."** A seller sells mostly on Daraz, and the site's copy of the
  stock is refreshed once a morning; something that sold out on Daraz at 10:00 would stay
  orderable here until the next day, and the shop's only answer would be to reject the
  order and be marked down for it. So owners and managers get one switch per product, the
  single thing about a product a seller may change: it sets the site's stock of the product
  and its variants to zero at once, and the catalog job keeps it at zero until the seller
  clears it (the next copy then brings Daraz's figure back). It is a site-only flag and
  writes nothing to Daraz.
- The catalog job's stock statement can also run alone, for selling shops, more often than
  the full morning copy: a read of Daraz that changes nothing there. The deployment note
  gives its cron line; in this plan it runs from the invented file only.

**Stock write-back to Daraz** is designed and guarded, and not run:

- A per-shop switch, `darazStockWriteback`, default off, changed only by an admin.
- It would live in a new script file of its own (the catalog files are held read-only by a
  source-level test). A pure planner turns unreconciled order lines into entries per Daraz
  item and SKU. The caller reads the item's current quantity, sends `current − sold` through
  the existing price-and-quantity endpoint in its quantity-only form, and stamps
  `darazStockAt`. Post and get are injected, so tests hand it fakes.
- The command refuses to run unless it is on the server, in production, with
  `DARAZ_STOCK_WRITEBACK=1`, for a shop whose switch is on. It has no cron line. A
  source-level test asserts that nothing else imports it and that no checkout or order code
  references the Daraz post function.
- Daraz's quantity is absolute, so `current − sold` races against Daraz's own sales. That is
  acceptable for a seller who sells in both places and is why it is a switch.

### Feeding the daily limit (decision 10)

Piece 3's counter and rules are used as they are:

- A vendor order is recorded for its shop when it is accepted (cash on delivery confirmed),
  with the buyer, so one buyer counts at most twice per shop per day.
- It is given back when it is cancelled the same Nepal day, by anyone.
- When a record reports the limit reached, or a release reopens the shop, the storefront is
  rebuilt at once.

What this piece adds is the backlog brake described under "Checkout split": unaccepted
orders do not count toward the day, but they cannot pile up past the limit either. So the
most a shop can be asked to ship in a day is about twice its limit, and a rival who wants to
close a new shop must place orders from five different buyers, each of which the vendor
clears with one tap ("suspected fake"). A rejection of a new order from a first-time buyer
for that reason never counts against the shop, however many there are (see the lifecycle
rules): guest orders need only a phone number nobody verifies and cost nothing to place, so
ten fake orders a day must not be able to move a shop's score.

### Scoring and tiers (decision 9)

**What is scored.** Vendor shops only. The window is the last 60 days. Only orders that have
ended count, and an order is counted in the window of the day it ended.

Counts, per shop:

- `d`: delivered, courier-proven;
- `rs`, `ru`: returned after hand-over with the fault `SELLER`, or `UNKNOWN` (a Pick & Drop
  reason nobody listed). Returns whose fault is the customer's or the courier's, and returns
  from a courier that gives no reason at all (`NO_REASON`: every Pathao return), are left
  out entirely. One buyer's returns count at most once in the window, by the same buyer key
  as the delivery cap: a rival who orders and refuses at the door again and again moves the
  figure once, not every time;
- `c`: cancelled by the seller, cancelled by a missed deadline, or cancelled by the customer
  after the shop was late; an out-of-stock rejection of a new order counts one half; the
  forgiven "unreachable" and "suspected fake" rejections count nothing (every such rejection
  of a new order from a first-time buyer, and otherwise up to
  `max(2, ceil(0.2 × the window's orders))`);
- `m`: orders that were booked with a courier-proven shipment, and for each its lead time
  `h` in **working hours** from placed to booked, plus 24 for each pickup attempt the
  courier reports as failed with a reason that is not the courier's own. An attempt with no
  reason adds nothing;
- `r`, `n`: the rating and the number of **proven** reviews: reviews written by an account
  that has a courier-proven delivered order of that product from this shop. The shop's
  stored rating and review count are not used here: they include reviews copied from Daraz
  and are for display.

To be worth faking as little as possible, `d` counts one buyer at most twice per day (the
day counter's rule) and at most five times in the window, never an order whose phone number
is the shop's own or a team member's, and never a delivery whose cash amount at the courier
is known to differ from the order's. Hand-entered shipments are in no count.

**The four parts,** each from 0 to 1, each pulled toward a prior by ten imaginary orders
(five imaginary reviews for the rating, as in piece 3's ranking):

- Fulfilment: `F = (d + rs + ru + 9) ÷ (d + rs + ru + c + 10)` (prior 0.9).
- Delivery: `D = (d + 8) ÷ (d + rs + 0.5·ru + 10)` (prior 0.8). An unlisted reason counts
  half a failed delivery; a return with no reason given, or blamed on the customer or the
  courier, counts nothing. So a customer who refuses a parcel at the door costs a Pathao
  shop exactly what it costs a Pick & Drop shop: nothing.
- Speed: `S = (Σ s(h) + 7) ÷ (m + 10)` (prior 0.7), where `s(h)` is 1 up to 24 hours, 0 from
  96 hours, and `(96 − h) ÷ 72` between.
- Reviews: `R = ((r × n) + 3.5 × 5) ÷ (n + 5) ÷ 5` (no reviews gives 0.7).

`score = 100 × (0.35·F + 0.30·D + 0.20·S + 0.15·R)`, kept to one decimal.

**Tiers.** A tier needs a score, a number of courier-proven deliveries in the window, and a
time selling:

| Tier | Score at least | Deliveries `d` at least | Selling for at least | Daily limit |
|---|---|---|---|---|
| New | | | | 10 |
| Rising | 70 | 15 | 14 days | 30 |
| Trusted | 80 | 60 | 45 days | 100 |
| Top | 90 | 200 | 90 days | none |

- The job runs once a day. A shop moves at most one tier per run, and up at most once in
  seven days.
- A shop moves down one tier when its score is more than 5 points under its tier's line, or
  its deliveries are under half its tier's number. So a tier is kept by selling: a shop that
  stops for two months drifts down a step a day until New.
- The job writes the two columns the admin wrote by hand in piece 3 (`tier`, and the tier's
  daily limit), the score, and a history row with every input, so any tier can be explained.
- **Pinning.** A shop whose tier is pinned is scored and its history kept, and its tier and
  limit are not changed. Any hand change of tier or limit by the admin pins the shop; "Follow
  the score" unpins it.
- After the job, the ranking is refreshed, since standing is a quarter of it.

Worked examples the tests use:

- No orders, no reviews: `F = 0.9`, `D = 0.8`, `S = 0.7`, `R = 0.7`;
  `100 × (0.315 + 0.24 + 0.14 + 0.105) = 80.0`. Zero deliveries: New.
- 18 delivered, 1 seller cancel after accepting, 1 return of unknown fault, all 19 booked
  within a working day,
  rating 4.5 from 6 reviews: `F = 28 ÷ 30 = 0.9333`, `D = 26 ÷ 28.5 = 0.9123`,
  `S = 26 ÷ 29 = 0.8966`, `R = 44.5 ÷ 55 = 0.8091`; score 90.1. With 14 days selling:
  Rising (18 deliveries is short of Trusted's 60).
- 8 delivered, 8 seller cancels (none an out-of-stock rejection of a new order, none
  forgiven), 4 seller-fault returns from four buyers, 12 booked all at 96 hours or more,
  rating 2.0 from 10 reviews: `F = 21 ÷ 30 = 0.7`, `D = 16 ÷ 22 = 0.7273`,
  `S = 7 ÷ 22 = 0.3182`, `R = 0.5`; score 60.2. A Rising shop here is more than 5 under 70
  and goes down to New.
- 3 delivered, perfect, no reviews: `F = 12 ÷ 13`, `D = 11 ÷ 13`, `S = 10 ÷ 13`, `R = 0.7`;
  score 83.6, and still New: three deliveries are not fifteen.
- A lead time of 60 working hours scores `s = 0.5`.
- An order placed on Friday at 18:00 and booked on Sunday at 10:00 has a lead time of 16
  working hours (Saturday is skipped) and scores 1, not the 0.78 that 40 wall-clock hours
  would give.
- Ten new orders from first-time buyers rejected as suspected fake leave a shop's `c`, and
  so its fulfilment, exactly where it was. A shop with three orders is forgiven its first
  two rejections of buyers with a history (`max(2, ceil(0.6)) = 2`).
- Five returns by one buyer, fault unknown, count as one in `ru`.

**What faking costs.** A delivery counts only when the courier's own system, read with the
shop's stored key, says the parcel booked through that account was delivered with the
order's cash amount. A webhook the seller could send themselves counts for nothing. So
reaching Rising from nothing needs 15 parcels really carried to at least three different
buyers over at least 14 days: 15 real courier fees and 15 commissions. Top needs 200
deliveries over 90 days to at least 40 buyers. Neither is free, and the admin sees every
input. What a rival can do to a shop for free is bounded the same way: fake orders are
cleared without penalty, and one buyer's refusals count once.

**What the same rule does not make equal.** The house shops are not scored (their orders do
not pass through this machinery), so their tier is the admin's. Piece 3 told the owner what
that is worth: a hand-set `TOP` is 25 ranking points against 6.25 for a new seller, and it
said this piece would replace hand-set tiers with measured ones. This piece measures
everyone but the house shops, so it levels the three inputs where the house would otherwise
keep an advantage no seller can earn or lose (question 8 puts the numbers to the owner):

- *The badge.* The tier's name is shown on public pages only for a shop whose tier came
  from the score; a pinned or house shop shows no tier badge.
- *Standing.* A shop that is not measured is ranked with the standing of `RISING` (12.5
  points), whatever tier it was given by hand. That is every platform shop. A seller's shop
  the admin pinned keeps the standing of its pinned tier: a pin is the admin's explicit
  act, recorded and visible. The hand-set tier of a house shop keeps its other use, the
  daily limit.
- *Sales.* A house order counts for the sales part only when it was really carried by a
  courier: it has a courier booking and a "delivered" row written from the courier's own
  status. A status a staff member set by hand, and a counter sale, do not count, exactly as
  a seller's hand-entered delivery does not. One buyer counts at most five times in the
  window for any shop, house or seller.
- *Delivery in the price.* See below: one rule for both.

These three apply only while both switches are on, that is, from the moment sellers can
sell. With listings off there is nobody to be level with, and with listings on and checkout
off the site is exactly piece 3: in both cases every ranking figure is what piece 3
computes.

**The ranking's inputs change,** as piece 3 said this piece must:

- *Sales.* Delivered vendor orders now count, as distinct orders, because they are rows of
  `orders`. A vendor order counts only when it is courier-proven; a house order by the rule
  just stated.
- *Landed price.* For every shop, delivery in the price part is 0 when the shown price
  reaches the free-delivery amount, otherwise the average of two charges: for a vendor
  shop its own local and elsewhere charges (the local charge alone for a shop that delivers
  to its own area only); for the house the store's two standard charges, inside the valley
  and outside it, which are two admin settings (the second starts equal to the first, and
  the owner sets it to what an outside-valley parcel really costs). The average, because a
  seller could otherwise set one charge to zero and earn the whole price score while
  charging most customers the other; and the same rule for the house, because a seller
  charging Rs 100 locally must not be ranked as dearer than a house product whose single
  figure is that same Rs 100.

### Sponsored slots (decision 11)

**What can be bought.** The admin defines slots. A slot has a place, a price per day, how
many bookings may run at once, and whether it is on sale.

| Slot | Where | Positions |
|---|---|---|
| `HOME_PRODUCT` | the homepage's "Featured products" row | cards 2 and 6 |
| `HOME_SHOP` | the homepage's "Featured shops" row | tile 2 |
| `CATEGORY_PRODUCT` | page 1 of a category listing | cards 2 and 7 |
| `SEARCH_PRODUCT` | page 1 of search results | cards 2 and 7 |

The first organic result is never displaced.

**What is sold is what is delivered.** A slot's capacity defaults to its number of
positions, search included (two bookings, two positions), so a booking normally has a
position to itself. Sharing still happens in two honest cases, and the dialog states the
number: a parent category's page pools the bookings of its child categories, and the admin
may raise a slot's capacity above its positions.

**Buying.** An owner chooses a slot, a product of theirs (or the shop, for `HOME_SHOP`), a
start day and a number of days (1 to 30). The price is days × the slot's price per day,
frozen on the booking. Buying is one transaction: the slot's capacity for those days is
checked under a lock, the credit is charged by the guarded statement (it must leave
available credit at or above the **warn** level, so an advertisement never takes a shop to
the edge of closing), and the booking is written. A slot priced at zero books without a
charge. The dialog says what is bought and what is not, with the real figures filled in:
"Your product is shown in a Sponsored position on <place> from <day> to <day>, on the
website, on the first page of <the category | matching search results>, in the default
sort. <It has the position to itself. | It shares N positions with up to M other bookings
and is shown in turn.> It is not shown in the mobile app. It is not shown while it is sold
out or while your shop is not taking orders. A whole day on which your shop was at its
daily order limit, or its backlog was full, from the first hour to the last is given back;
shorter gaps are not." When the shop's daily limit is 30 or under, the dialog adds: "Your
shop takes at most N website orders a day. The advertisement stops showing for the rest of
a day once that limit is reached."

A booking not yet started can be cancelled by the owner for a full refund, and a running
one for its unused whole days. The admin can cancel any booking on the same terms. When the
admin takes the product down, the shop is archived or the vendor is suspended, the bookings
that can no longer show are cancelled by the same path and their unused whole days
refunded. The house shop's bookings are made by the admin at no charge, with no ledger
entry, and take capacity like any other.

**Hours shown.** The deadline job notes, each time it runs, whether each running booking
could show and, if not, why. The Promote page shows "shown about N hours" per booking, and
that record is what decides a day given back: a day on which the booking could never show,
every time for the platform's own reasons (the daily limit or the backlog), is refunded as
one entry when the booking ends. A day lost to the seller's own state (sold out, out of
credit, paused, stale) is not.

**Showing.** For each list, the sponsored candidates are the running bookings of that slot
whose product passes the list's own conditions: it belongs to an open shop (so not at its
daily limit, not out of credit, not paused, stale or hidden), is active and in stock, and
matches the page (the category, or the search's own match set). A pure function then places
them:

- at most as many as the slot has positions; when more are eligible, they take turns by a
  rule that depends only on the booking, the Nepal day and the hour, so every booking gets
  the same share. The day is mixed into the turn, so that no booking is given the same
  hours every day: with a plain hourly rotation and a number of candidates that divides 24,
  one seller would get the small hours of every night for the same price;
- in a paged list they are extra cards at the fixed positions; the organic results, their
  order, the total and the paging do not change, and a product shown as sponsored is left
  out of its organic place on that page;
- in a home row of eight they take their positions and the organic cards fill the rest.

Every sponsored card carries a visible "Sponsored" label and a `sponsored: true` flag. The
product API includes sponsored items, in a separate `sponsored` array, only for a caller
that asks for them (`sponsored=1`), so an old app that could not label them never shows
them.

Buying, cancelling, starting and ending a booking rebuild the cached storefront; a tick job
catches starts and ends.

### Customer surfaces (decisions 2, 7, 17)

What lets a customer **place** a seller order appears only with both switches on and at
least one vendor item involved. What shows an order that already exists (its package line,
its detail, its Cancel button, its tracking) follows the order's shop and nothing else, so
it keeps working when a switch is turned off. Everything uses theme tokens only, in all six
themes, and fits 360px.

**One sentence about who answers for the item,** from one constant, wherever a seller's item
is chosen or summarized: the "Sold by" box of a selling shop's product page, each seller
package in the checkout summary, the placed page and the confirmation mail:

> Sold and delivered by <shop>. Returns and problems with this item are handled by <shop>,
> not Bala Pasa.

A shopper who buys a seller's item in the same checkout as a house item with the store's
return process must not learn the difference from a refusal after the parcel arrives.

**Cart, grouped by seller.**

```
Your cart (4 items)

  Bala Pasa                                   Check out these items only
  ┌ Steel bottle 1L            x1   Rs 850
  └ Notebook A5                x2   Rs 300

  Sold by Gadget House   (cash on delivery)
  ┌ USB-C cable 1m             x1   Rs 450

  Sold by Kitchen Corner
  ┌ Spice rack                 x1   Rs 1,200
    Kitchen Corner is not taking orders right now. Remove its items
    to check out the rest, or try again later.          [Remove]

  Each seller sends their own package. Delivery is charged per package
  and shown at checkout.
```

**Checkout summary,** after the address is known:

```
3 packages to one address

Package 1 of 3 · Bala Pasa
  2 items                       Rs 1,150
  Delivery (Pick & Drop)        Rs 100
  Coupon SAVE50                −Rs 50
  Package total                 Rs 1,200

Package 2 of 3 · Sold by Gadget House
  1 item                        Rs 450
  Delivery                      Rs 120
  Package total                 Rs 570      Cash on delivery to the courier
  Sold and delivered by Gadget House. Returns and problems with this
  item are handled by Gadget House, not Bala Pasa.

Package 3 of 3 · Sold by Seed Books
  2 items                       Rs 2,400
  Delivery                      Free (over Rs 2,000)
  Package total                 Rs 2,400    Cash on delivery to the courier
  Sold and delivered by Seed Books. Returns and problems with this
  item are handled by Seed Books, not Bala Pasa.

You pay on delivery, per package:   Rs 1,200 + Rs 570 + Rs 2,400
Coupons, gift cards and store credit apply to Bala Pasa's package.
Items from other sellers are cash on delivery.

                 [ Place 3 orders ]
```

The payment choice is hidden when a vendor package is present, replaced by the line "This
checkout is cash on delivery. To pay online, check out Bala Pasa's items on their own."

**Confirmation** (`/checkout/placed/<checkout id>`):

```
Thank you. 3 orders placed.

Package 1 of 3 · Bala Pasa · BP-1042                    Rs 1,200  on delivery
Package 2 of 3 · Gadget House · BPSGADG-K7Q4XM          Rs 570    on delivery
  Waiting for the seller to accept (usually within a working day)
Package 3 of 3 · Seed Books · BPSSEED-R3M8TW            Rs 2,400  on delivery

Each package is delivered and paid for separately. Track them under My orders.
Keep these order codes: you need one to track or cancel an order without signing in.
Items from other sellers: returns and problems are handled by the seller, not Bala Pasa.
```

The page is reached by the checkout id (the browser's random key), shows no name, phone,
address or email, and is not indexed. A guest who ticked "Save my info" gets the same
sign-in card the existing success page shows, without the email printed on it.

**Order list and detail.** One card per order, as today, plus one line: "Package 2 of 3 ·
Sold by Gadget House". The detail page shows the seller, the stage in the customer's words
("Waiting for the seller to accept", "Accepted", "Packed", "With the courier", "Delivery
attempt failed, the courier will try again", "Delayed with the courier", "Delivered",
"Returned to the seller", "Cancelled"), the courier and tracking number (a link only for a
courier on the admin's list; see "Hand-entered tracking"), the stored timeline, links to
the other packages of the checkout, the Cancel button while it is allowed, and, **from the
moment the seller accepts**, the seller's phone, so a shopper can reach the seller about a
late parcel and not only about a delivered one. It comes from one small additive route; the
existing order endpoints keep their shape.

**What a stranger can read about a seller's order: nothing that names the customer.** Today's
public answers are looser than a marketplace can afford, where the stranger may be a rival
seller reading a competitor's customers and cancelling their orders. For an order with a
shop:

- the success page (`/checkout/success/<order id>`) shows name, phone, address and email
  only to the signed-in owner of the order; anyone else is sent to the placed page, which
  shows none;
- the public tracking answers leave out the order's internal id, the customer's name and
  the address (the stage, the items and the timeline remain), and the "start of the id"
  lookup does not match it;
- a lookup by phone matches it only on the exact order code together with the whole phone
  number; part of a number never matches, so the answer cannot be used to find a phone
  digit by digit;
- its order code cannot be guessed (see "Order codes");
- the guest cancel form is limited and locks (see the lifecycle rules).

A house order's public answers are not changed by this piece.

**Product page and cards.** A selling shop's product has today's buy buttons. Piece 3's
closed notice covers `busy` with its neutral sentence. A measured tier shows its name in the
"Sold by" box and on the store page. The "Sold by" box of a selling shop also carries the
sentence about returns and where the shop delivers.

**Reviews** are written as today. A vendor product can be reviewed by a customer with a
courier-proven delivered order of it.

### Vendor panel (decisions 6, 13, 17)

New abilities, in the terms of piece 1's access rules:

| Ability | Scope | Owner | Manager | Packer |
|---|---|---|---|---|
| `siteorders.fulfil`: see website orders with the customer's delivery details; pack, book, enter tracking, print, hand over | per shop | yes | yes | yes |
| `siteorders.manage`: accept, reject, cancel, mark delivered or returned, report a parcel lost, mark a product sold out on the website | per shop | yes | yes | no |
| `money.view`: commission on an order, the low-credit banner | per shop | yes | yes | no |
| `courier.manage`: save or replace the courier key and pickup | per shop | yes | no | no |
| `credit.view`, `credit.topup` (top up, and ask for unused credit back), `promo.manage` | vendor-wide | yes | no | no |

"No money for packers" means: no commission, no credit, no top-ups, no totals across orders.
A packer does see what is printed on the parcel they pack: the items and the cash the
courier must collect. Money fields are left out of a packer's answer in the query's select,
not hidden by the screen.

The customer's name, phone and address are returned only for orders of shops the caller may
fulfil, never the customer's email or account, and are masked 30 days after an order ends.

**The platform vendor's people see none of this.** The panel is in daily use by the owner's
own staff for TrendWave and Bala Pasa, and those shops do not sell through the vendor order
path: their website orders are in the admin. For a member of the platform vendor the
Website orders, Credit, Top up, Promote and Selling setup areas are not in the navigation
and their routes answer "not found"; no credit banner is ever computed; "Start selling"
refuses a platform shop; and the shop page's "website orders today" line is the one piece 3
shows, unchanged. An always-empty "Website" tab would tell a packer that no orders came in.

Areas:

- **Website orders** (`/vendor/site-orders`). Chips New, To pack, Ready, With courier,
  Closed; search; a tick list with the print bar of piece 2; a countdown on new orders
  ("Accept within 5 h 20 min"). Each order opens to its items, the customer's delivery
  details, the actions its stage allows, the shipment, the timeline, and for those with
  `money.view` the commission and whether it is held, charged or released. Until
  `darazStockAt` is set: "Reduce on Daraz: USB-C cable −1 [I have updated Daraz]". A courier
  shipment that has gone quiet offers "Report lost by courier". The seller's and the admin's
  notes are shown here and never to the customer.
- **Credit** (`/vendor/credit`). Balance, held, available, the floor; the ledger, newest
  first, paged, each row in words ("Commission held, order BPSGADG-K7Q4XM, −Rs 22.50
  available"); top-up requests with their status; the rates that apply, their history, and
  a banner for 14 days after any change that affects this vendor; "Ask for unused credit
  back", with the requests and their status.
- **Top up.** The admin's instructions and QR (with when they last changed), amount,
  reference, proof, and the sentence that unused credit is returned on request.
- **Shop page.** Selling setup (pickup, district, where the shop delivers, delivery charges,
  free-delivery amount, Start selling), and the courier section (connect, verify, the
  address on file, how status is followed, the count of refused webhook posts).
- **Products.** One switch per product, "Sold out on the website", for owners and managers.
- **Promote** (`/vendor/promote`). Slots on sale with prices, the shop's bookings with the
  hours each was shown, buy, cancel.
- The score, its four parts and the tier table on the shop page, so a vendor can see why.

The phone tab bar cannot hold nine words. It becomes five: Shops, Website, Daraz, Items,
More; "More" opens Credit, Promote, Sync log, Team, Account. The Daraz orders page keeps its
address.

### Admin controls and reports (decisions 4, 6, 9, 11)

All under the admin Vendors area, admin role only.

- **Vendors page.** "Vendor checkout" switch beside "Vendor listings", with a confirmation
  that says what it does, and "Deadline job last ran N minutes ago" (red, and the switch
  refuses to turn on, when it has not run in the last 30 minutes). A settings card: default
  commission, credit floor, warn level, accept window, hand-over days, hand-entered close
  days, courier silent days, public holidays, delivery charge maximum, minimum top-up,
  payment instructions and QR, the courier help text, the list of couriers a seller may
  name. Numbers are validated; a wrong one is refused. Each change is recorded with who and
  when, and a change of a rate or the floor with the day it takes effect. These settings can
  be written here and nowhere else (the generic settings route refuses them).
- **Vendor detail.** Credit balance and ledger; adjust, with a note; the commission
  override; each shop's selling state and why a shop is closed (limit, backlog, credit,
  paused, stale); the score and its inputs; pin and unpin; the stock write-back switch,
  with the sentence that it does nothing until the job is enabled on the server; hide one
  product.
- **Top-ups and withdrawals.** The queue of pending top-ups with the proof, the
  duplicate-reference and same-proof warnings, approve (with the amount) and reject (with a
  note); the queue of withdrawal requests, mark paid (with the payment reference) and
  reject.
- **Vendor orders.** Every vendor order, filtered by shop, stage and lateness, with two
  lists that exist so nothing waits unseen: **Needs a decision** (every order with a review
  reason, oldest first) and **Stuck with courier** (handed over, no courier news for the
  silent days). Each order with the customer's details, the timeline, the shipment, the
  courier events (including webhook posts the courier's answer did not bear out) and the
  ledger entries; actions: cancel, set delivered, set returned, decide a hand-entered
  return (release or charge), decide a silent shipment (delivered, returned, lost), confirm
  a late delivery, give a commission back. Every action takes a note; the note is private,
  and the timeline row it writes has fixed wording.
- **Rejections.** Every seller rejection with its reason, and the shops whose forgiven
  rejections have passed the flag level.
- **Suspending a vendor** cancels its orders that have not been handed over and its
  sponsored bookings, in the same request (see the lifecycle rules).
- **Category rates.** A rate per category, with the change history.
- **Sponsored.** Slots (price, capacity, on sale), all bookings, cancel with refund, book for
  a house shop.
- **Reports.** Commission charged by day, month and shop; holds outstanding; credit owed to
  vendors (the sum of balances: a liability, not revenue), with the credit of suspended
  vendors and of vendors with no active shop shown apart; top-ups approved; withdrawals
  paid; sponsored income; the last reconciliation of both kinds (accounts against entries,
  entries against orders), any vendor that does not add up, and each order named by a
  breach.

The existing admin Orders list, dashboard, finance, analytics and the staff app show house
orders only. Platform income from this piece is commission charged and sponsored charges; it
is reported here and is not mixed into the existing finance pages.

### Emails and notices (decisions 13, 14)

All through the existing mailer. A house-only checkout sends exactly what it sends today.

- **Customer, at checkout.** In a mixed checkout the house order's confirmation is today's,
  unchanged. The vendor packages get one further email listing each package, its seller,
  items, delivery charge and the cash due, saying each arrives separately, and carrying the
  sentence about returns.
- **Customer, later.** Accepted, with the courier, a delivery attempt that failed (the
  courier will try again), delivered, returned and a cancellation use the existing per-order
  templates with a "Sold by" line and a seller wording where the house wording would be
  wrong (the house cancellation mail speaks of the store's refund; a seller order was never
  paid). Each of those templates exists in three looks; when no seller is passed, every one
  renders byte for byte what it renders today, and a test holds that.
- **Customer, by phone.** Email is optional and many buyers give only a phone. A house order
  confirms by WhatsApp; a seller package must not be the one order a guest hears nothing
  about. So, to the order's phone, through the existing customer helpers (which are silent
  when no WhatsApp token is configured): the existing "order confirmed" message once per
  seller package (the approved template names one order and one amount); the existing
  "order shipped" message, with the site's own tracking page as its link, when a package is
  with the courier; and a message for every cancellation the customer did not make (not
  accepted in time, rejected by the seller, hand-over timeout, cancelled by the admin).
  That last one has no approved template today: it uses a template named in a setting when
  the owner has one approved, and otherwise WhatsApp's free text, which reaches the buyer
  only inside its 24 hour window (question 17). These are messages to the customer about
  their own order. They are not the staff alert, which stays forbidden.
- **The shop.** "New website order" to the members who can manage that shop's website
  orders, with no customer details in the email, only a link to the panel. One reminder
  when a quarter of the accept window is left. "Order cancelled: not accepted in time." Low
  credit, once. "Your shop has stopped taking orders." Top-up approved or rejected.
  Withdrawal paid or rejected. A rate or the floor changes. Tier changed.
- **The admin.** A top-up waits for review. A withdrawal waits. The ledger does not add up
  (either check). Orders have waited more than seven days for a decision.
- **Never for a vendor order:** the staff WhatsApp alert (`sendOrderAlert`), the admin
  new-order email, the admin status-change email (`notifyAdminStatusChange`), the push to
  every staff device (`pushToStaff`). They carry the customer's name, phone and address.

Two guards make "never in tests" structural. Outside production, with a capture directory
set, the mailer writes **every** message to a file and sends nothing: capture comes first
and takes every recipient, `.invalid` included, because every test customer is a `.invalid`
address and a capture that dropped them would compare no mails with no mails. Only when it
is not capturing does the mailer drop an address ending `.invalid` or `.test`. The early
return for such addresses in the vendor mail helper moves into the mailer for the same
reason: a shop's notice must reach the capture, or "the shop's mail does not contain the
customer's phone" would pass on an empty folder. The characterization run and the isolation
check require the capture directory, and fail when a scenario that must send a mail
captured none. Phone messages and staff pushes are quietened the way the isolation check
already does it (the WhatsApp token set aside for the run), by one small script that every
manual step which places an order runs first.

### Mobile compatibility (decision 15)

- **The marker.** A client says it understands split checkouts by sending `split: 1` to
  `cart-flags` and to `POST /api/orders`. The website sends it. Neither app does.
- **An old customer app** keeps getting today's answers whatever the switches say:
  `cart-flags` reports a vendor product `active: false` (its dialog removes the line and the
  rest of the cart can be ordered), and `POST /api/orders` with a vendor line is refused
  with a plain sentence, a 409 and nothing written. It can never place a vendor order, whole
  or broken. The sentence sends the customer to the website, not to "the latest app": an
  update that can check out seller items does not exist yet.
- **What the old app still does badly, and what is done about it.** With listings on, the
  shipped app lists sellers' products as ordinary products, lets one into the cart, and then
  takes it out again at the cart check. As the catalog fills with sellers' products, most of
  the app would become a dead end. That was true of piece 3 and is why piece 3 kept listings
  off in production "until piece 4 and an app release". This piece does not ship that
  release, so the rule is kept and written into the go-live order: **"Vendor listings" is
  not turned on in production until an app release that sends the marker is in the stores**
  (question 20). Nothing in the code depends on it; the deployment note checks it.
- **Vendor packages placed on the website** appear in the old app's order list as ordinary
  orders: every row has numeric `subtotal`, `deliveryCharge` and `total`, items with id,
  name, price and integer quantity, and a status among the six it knows. Push taps resolve.
  Its Cancel button shows while the status is `PROCESSING`; for a packed vendor order the
  server's refusal is shown as text.
- **The staff app** never sees a vendor order: its list, dashboard and order actions are
  house only.
- **Additive only.** `GET /api/orders` rows gain `shopId`, `checkoutId`, `packageNo`,
  `packageCount`; `cart-flags` gains a shop per line for marked callers; product cards gain
  an optional `sponsored`. No key is removed or changes type. Nothing private (commission,
  rates, courier references) is on the order row at all.
- New refusals are 4xx with a string `error`; the app shows a 5xx as a network failure.

### Rolling out dark (decisions 14, 16)

The work is three phases in one plan, each shippable alone with both new behaviours off.

**Phase A: money, checkout and orders.** Data and the setup script; the ledger and top-ups;
commission; the second switch and the order rule; the house-only filters and refusals; the
split checkout; the vendor order lifecycle with hand-entered tracking; printing; stock and
the catalog job's reservation and the "sold out on the website" switch; the daily limit
feeding and the backlog brake; the panel's orders and credit areas, withdrawals included;
the admin's controls; the customer surfaces and the rules for what a stranger can read; the
tick job and its "is it running" stamp. After Phase A a vendor could sell with any courier
by typing the tracking number in. Scoring does not exist yet, so tiers stay hand-set.

**Phase B: courier per shop.** Sealed keys, configuration as an argument, booking, the read
that confirms a parcel's state, polling, the per-shop webhook as a prompt for that read,
courier events, cancelling at the courier before cancelling an order, silent shipments,
Pathao. After Phase B deliveries can be courier-proven.

**Phase C: scoring, sponsored and what was owed.** The score and automatic tiers, the public
tier badge, the ranking's two changed inputs, sponsored slots, the stock write-back's
planner and guarded caller, hiding one product.

Deployment follows piece 3's three layers. The code is correct on a database where the
schema push has run and the setup script has not: with no credit account a vendor shop is
simply not selling. The code is **not** correct on a database where the schema push has not
run: this piece puts columns on `orders`, so every read of an order would fail and the live
store could not take one. The workflow pushes the schema only when the schema file changed
between two commits, so a push that failed once (a dropped connection, a lock) is skipped
when the job is run again, and new code would be built on the old schema. Two lines in the
workflow close that: before the build, a check that the columns and tables the code needs
exist; when it fails, a schema push and the check again; when it still fails, the deploy
stops and the old build keeps serving. Then the setup script proper (constraints, trigger,
accounts), whose failure is logged and does not stop the deploy. A rollback never goes
through an older `schema.prisma` (the workflow would drop the new tables, the ledger
included, without asking); if vendor orders exist, the checkout switch is turned off first
(existing orders keep working with it off) and open orders are finished or cancelled by the
admin.

In production the order is: deploy with both switches off; the deadline job's cron line,
and proof that it runs; later, when a seller can connect **and an app release that sends
the marker is in the stores**, "Vendor listings" on, then per shop selling setup and a
top-up, then "Vendor checkout" on, which the admin page refuses while the deadline job is
not running.

## What is still owed after this piece

- An app release that shows the shop, the split and sponsored labels, sends `split: 1`,
  `sponsored=1` and `sort=best`, and can check out vendor items.
- Online payment for vendor items, and with it the platform holding and paying out money:
  a different kind of business, deliberately not started here.
- A gateway as a top-up method (the design leaves room; the callback must compare amounts).
- Returns and refunds after delivery for vendor orders.
- Turning the stock write-back on, once Daraz authorizes third-party apps to write.
- A cap by network address on the daily counter, which piece 3 allowed and neither piece
  has an address to key on.
- An approved WhatsApp template for "your order was cancelled", so that message reaches a
  phone-only buyer outside WhatsApp's 24 hour window.
- Registering a Pick & Drop webhook for a seller, once the owner's sandbox step has shown
  how Pick & Drop signs a post. Until then Pick & Drop shops are followed by polling.

## Left to the builder

- Table, column and index names.
- The order-code prefix for a vendor package, as long as it comes from the shop and the
  rest of the code cannot be guessed.
- The exact wording of empty states and of the countdown.
- How the five-tab bar and the "More" sheet look.
- The proof store's folder name, and whether proofs older than a year are pruned.
- The polling interval and the pacing between shops.
- Whether Pathao per shop ships with Phase B or just after it; Pick & Drop is the one that
  reaches the whole country and gives fault reasons.
- The hour of the daily score job, away from the morning Daraz jobs.

## Questions for the owner

Each has the default the plan uses, so work does not wait.

1. **Default commission rate.** Proposed 5% of the items' price, delivery excluded.
2. **Credit levels.** Floor Rs 500, warning at Rs 1,500, minimum top-up Rs 1,000.
3. **Deadlines.** Accept within 24 hours; hand over within 3 days, cancelled at 6;
   hand-entered shipments count as delivered after 15 days with no word; a courier parcel
   with no news for 10 days comes to you to decide. The accept and hand-over clocks skip
   Saturdays and the public holidays you list, as Daraz counts seller deadlines in working
   days. Default: as stated.
4. **Mixed carts are cash on delivery throughout.** To pay online, the customer checks out
   your items on their own (one tap in the cart). The alternative, online payment for your
   package inside a mixed checkout, adds a way to end with a half-paid checkout and changes
   the payment pages of your own shop. Default: all cash on delivery.
5. **A shop without a connected courier account may still sell,** typing the tracking number
   in. Such deliveries earn no score, no reviews and no sales rank, so the shop stays on the
   New tier. The alternative is to require a connected courier before selling. Default: allow.
6. **A vendor's own commission rate replaces the category rates.** The alternative is the
   higher or the lower of the two. Default: the vendor's rate wins.
7. **Delivery charges are each shop's own** (inside its area, elsewhere, free over an
   amount), capped at Rs 500. Daraz sets one table for everyone. Default: the shop's own.
8. **Your own shops in the ranking.** Tier badges are shown publicly only for tiers that
   came from the score, so your shops, which are not scored, show no badge. Beyond the
   badge: piece 3 gave TrendWave a hand-set Top tier worth 25 ranking points against 6.25
   for a new seller, and said this piece would replace hand-set tiers with measured ones. A
   seller needs 200 courier-proven deliveries in 60 days and 90 days of selling to reach
   Top, and can lose it; your shop would hold it for ever. The default levels it from the
   moment sellers can sell (both switches on), and changes nothing before that: your shops
   are then ranked as Rising (12.5 points) until they are measured,
   your sales count only when a courier really delivered them (as a seller's do), and the
   delivery charge in the price comparison is the average of two figures for you as for a
   seller. The alternative is to keep your hand-set tier's full 25 points, knowing sellers
   will see a ranking they cannot match. Default: level.
9. **Guests may order from sellers,** at most two unaccepted orders per phone per shop.
   Requiring an account would cut fake orders and cost sales. Default: guests allowed.
10. **Your coupons, gift cards, store credit, loyalty, referral and free-delivery threshold
    apply to your package only,** never to a seller's. Default: as stated.
11. **Sellers' products stay out of the Facebook and Google feed.** Default: out.
12. **Problems after delivery are between the customer and the seller;** the customer is
    told so in one sentence before buying, the site shows the buyer the seller's phone from
    the moment the seller accepts, and you can give a commission back by hand. Default: as
    stated.
13. **Sponsored prices.** Proposed Rs 500 a day on the homepage, Rs 200 a day in a category
    or in search, two positions each (one shop tile), and as many bookings as positions, so
    a seller gets what the dialog says. A whole day lost to the daily limit is given back.
    Yours to set in the admin.
14. **The score.** Weights 35% fulfilment, 30% delivery, 20% speed, 15% reviews; tier lines
    70, 80, 90 with 15, 60, 200 deliveries. Agreed, or do you have Daraz's own figures?
15. **Seller cancellations for "customer unreachable" or "suspected fake" do not count
    against the shop:** never, for a new order from a buyer with no delivery on the site
    (fake guest orders cost a rival nothing); otherwise up to one order in five, and at
    least two. An out-of-stock rejection of a new order counts half. Default: as stated.
16. **Unused credit is returned on request** once a seller has no open order and no running
    advertisement, by bank transfer, recorded as a withdrawal. The alternative is credit
    that can only be spent. Default: returned on request.
17. **A buyer with only a phone number hears about a seller's order by WhatsApp:** the
    confirmation and "shipped" messages you already have, and a cancellation message that
    needs a WhatsApp template you would have to get approved; until then it is best effort.
    The alternative is to require an email for seller items, which costs sales. Default:
    phone messages, email optional.
18. **Notice of a rate change.** You can change a rate or the credit floor at any time and
    make it apply at once. The form proposes seven days ahead for an increase, and the
    seller is mailed either way. Default: as stated.
19. **Each shop says where it delivers** (all Nepal, or its own area only, with districts it
    excludes), and an order to anywhere else cannot be placed. Default: as stated.
20. **"Vendor listings" goes on in production only after an app release** that can check
    out seller items, because the app in the stores today would show sellers' products it
    cannot sell. The alternative is to hide sellers' products from the old app in every
    product answer, which is more code on the house path. Default: wait for the release.
