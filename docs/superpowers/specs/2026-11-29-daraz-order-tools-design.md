# Daraz order tools: joined AWB, invoices, batch pick list

Date: 2026-11-29
Status: draft, awaiting owner approval
Piece 2 of 5 in turning Bala Pasa into a multi-vendor platform.

## Where this sits

Piece 1 (`2026-11-29-vendor-foundation-design.md`) gave the platform vendors, shops, per-shop
team roles and a `/vendor` panel. A connected shop's Daraz orders are copied in every 15
minutes and shown read-only under "Daraz orders".

Today a seller who wants to pack those orders still opens Daraz Seller Center for every piece
of paper: the shipping label (AWB), the invoice, and whatever list they pick stock from. This
piece brings the paper into the panel. It does not bring the order handling: packing and
"ready to ship" stay in Seller Center.

Decisions already made by the owner's delegate for this piece. They are binding, and the
sections below say where each one applies:

1. Printing only. No call that changes an order on Daraz.
2. "Joined AWB": shipping labels for any number of ticked orders in one print job, using
   Daraz's own label document. "Invoices": the same, with Daraz's own invoice document.
3. "Batch pick list": our own printable page built from our own database. No Daraz call.
4. Printed marks: each order records when its label, invoice and pick list were last printed.
   The orders list shows them and can filter to "not printed yet".
5. Anyone who can see a shop's orders can print them, packers included. No new ability.
6. Daraz's HTML never runs with the logged-in user's authority on our origin.
7. Vendor isolation from piece 1 is absolute: every read and write goes through
   `requireVendor` and functions that take `VendorAccess` first.
8. Only one place renews Daraz tokens. The web server must not become a second one, and
   tokens never reach a browser.
9. Schema changes are additive only and reach a database with `npx prisma db push`.

## Intent

Let a packer tick the orders they are about to pack and get three things from one screen: one
print job with all their Daraz shipping labels, one with all their Daraz invoices, and one
pick list that adds up what to take off the shelf. Afterwards the list shows which orders
have had which paper printed, so two people do not print the same batch and nothing is
forgotten.

## Goals

- Tick any orders in the Daraz orders list, across pages and across shops.
- Print their Daraz shipping labels as one document, in the layout Daraz itself produces.
- Print their Daraz invoices as one document.
- Print a pick list: every item across the ticked orders grouped by SKU and variation with a
  total quantity and a thumbnail, then a checklist per order.
- See on each order when its label, invoice and pick list were last printed, and filter the
  list to orders that still need each paper. That filter is a to-do list: it can be emptied
  by printing.
- A packer with a role on one shop can do all of this for that shop and nothing for another.
- When part of a batch cannot be printed, the rest still prints, and the screen, the paper
  and the orders list all name what was left out and why, in words a seller understands.
- The same label is not printed twice unless the seller asks for a reprint.
- The seller can always see how old the copy of Daraz's orders is that a print is built from.

## Non-goals

- Packing, "ready to ship", cancelling, or any other change to an order on Daraz
  (decision 1). Sellers keep doing that in Seller Center.
- Daraz's carrier manifest. It arrives without its stylesheet and with image paths that only
  work inside Seller Center, so it is unusable as sent.
- Our own label or invoice design. Labels and invoices are Daraz's documents, unchanged.
- Printing from the admin Daraz page. Platform admins are owners of the platform vendor and
  use the vendor panel like everyone else.
- A history of who printed what and when. One "last printed" time per document per order.
- Keeping copies of Daraz documents. They are fetched when asked for and not stored.
- A "copy orders from Daraz now" button in the panel. Copying is the orders job's work, and
  the orders job is the one process that may renew tokens (decision 8). The panel shows how
  old its copy is and can ask Daraz for a label directly instead.
- PDF files, barcode scanning, stock changes, notifications.
- More than one label per sheet of A4. See the questions for the owner.

## Anti-goals

These make the work a failure even if printing functions:

- A print request that reads, prints or marks another vendor's order, or an order of a shop
  the caller has no role on (decision 7).
- The web server refreshing a Daraz token, under any environment setting (decision 8).
- A Daraz token, sealed or open, in any response, page, log line or error message.
- Daraz's markup running scripts with our origin, our cookies or the user's session
  (decision 6).
- Any request to Daraz other than `GET /order/document/get` (decision 1).
- A label printed without its barcode and nobody noticing.
- An order marked as printed whose document was not in what the seller was given.
- Any change to what the orders job copies, or any interruption to it. A burst of prints
  that makes the orders job fail on Daraz's call limit is such an interruption.

## Constraints

- Everything in piece 1's constraints still holds: Next.js 16 App Router (read
  `node_modules/next/dist/docs/` first, per `AGENTS.md`), React 19, Prisma 7, Tailwind v4,
  sessions as a JWT in the `auth-token` cookie (`SameSite=Lax`) or a Bearer header.
- The existing print system (`src/lib/print/order-documents.ts`) builds HTML strings and
  serves them from route handlers. It interpolates values without escaping and is tied to the
  storefront `Order` model, so it is a model for shape and look, not code to call.
- `marketplace_order_items` has one row per unit ordered. There is no quantity column: a
  quantity is a count of rows. `package_id` and `shop_sku` are not stored.
- Daraz's item id is `MarketplaceOrderItem.externalItemId`. That is what a document call takes.
- A label exists only once Daraz has given the item a tracking code (ready to ship onward).
- An order's `status` is Daraz's item statuses joined ("ready_to_ship, canceled"). Whether an
  order still has work in it can only be decided item by item.
- Our copy of Daraz's orders is up to 15 minutes behind, and older than that when the shop is
  paused, the orders job is failing, or the connection needs re-authorizing. The time of a
  shop's last successful copy is `daraz_connections.last_sync_at`.
- Daraz answers bursts with `ApiCallLimit`. `scripts/daraz/api.mjs` retries with waits of
  1.5, 3, 6 and 12 seconds and has no timeout, which is fine for a cron job and too slow for
  a person waiting on a browser tab. Every Daraz call of every vendor and of the orders job
  is signed with the one `DARAZ_APP_KEY`.
- The existing token readers (`getAccessToken`, `getAccessTokenForShop`) also renew, whenever
  the process has `DARAZ_TOKEN_RENEW=1`. Where that flag is set on the server is not recorded
  in the repository.
- `requireVendor` refuses with JSON, and `src/middleware.ts` answers every `/api/vendor/*`
  request that has no valid session with JSON before the route runs. A print opens in a new
  tab, so a refusal there must be a readable page, from the middleware as well as the route.
- The panel's shell (sidebar, top bar, bottom tabs) has no print styles. Anything printed
  from inside it would print the shell too.
- Until Daraz connect is opened to other sellers (piece 1, Phase B), only the platform
  vendor's two shops have a connection, so only they can print Daraz documents. The pick list
  works for any shop that has orders.

### What was verified, on the owner's own shop with a read-only call

- `GET /order/document/get` with `doc_type` of `shippingLabel` or `invoice` and
  `order_item_ids` as a JSON array returns one HTML document, base64 encoded, with
  `mime_type: "text/html"`.
- Two item ids in one call gave one document covering both: two labels, or two invoices,
  joined by `<hr style='page-break-after: always;border-top: 3px dashed;'/>` with no wrapper
  and no trailing separator.
- The documents are fragments: no doctype, no `<html>`, no `@page` rule. A label is a box of
  115 by 160 mm with everything positioned inline, its content 101 to 104 mm wide. Its
  barcodes are ready-made images inside the document. An invoice is a full-width flow meant
  for A4.
- A label loads two scripts from `g.alicdn.com`. Read in full, they only turn elements of
  class `cn-print-barcode` into barcode images. The sample has none (it uses
  `cn-print-imgbarcode`, already drawn), so in the sample the scripts do nothing. Neither
  script prints by itself.
- Each label starts with a `<meta http-equiv="Content-Type" ...>` tag that only repeats the
  character set. Neither sample has a link, a form or a frame.
- Each label in the sample carries its tracking number as plain text ("Tracking
  Number:" followed by the code) and one 15-digit number. Each invoice in the sample carries
  a 15-digit number after "Daraz Purchase Summary -". Both 15-digit numbers are taken to be
  the Daraz order number; see Unverified 11.
- Labels and invoices use only absolute `https:` and `data:` URLs, so serving them from our
  server breaks no image.
- About 73 KB of HTML per label and 4 KB per invoice.

### Unverified

None of these blocks the build. Each is settled by the plan's manual check against the real
shop (Task 9) or, for the three about the server (9, 10 and 14), by the deployment note
(Task 10), and the design names what changes for each answer.

1. **How many item ids one call accepts.** Two is proven. The design sends at most 20 per
   call and joins the answers, so the limit only changes a constant.
2. **Whether items packed together produce one label or one per item.** If duplicates come
   back, the rule becomes "one item id per tracking code" (a switch in one function).
3. **Whether Daraz keeps our order of ids inside a document.** If it does not, the label
   stack and the pick list's checklist will not line up, and the checklist is sorted by
   tracking code instead.
4. **What Daraz answers when one id in a call has no document:** the whole call fails, or the
   call succeeds and that document is silently left out. The design is safe under either
   answer. An order counts as printed only when its own identifier is found in the returned
   document, and a group that fails or comes back incomplete is asked again in halves. The
   manual check sends Daraz such an id on purpose and records which answer it gives.
5. **Whether every courier's label carries ready-made barcodes.** One template was sampled.
   The design refuses to print a label that would need Daraz's script.
6. **Whether an invoice exists before an order is ready to ship.** Daraz's answer is passed
   on per order.
7. **How the documents look when printed from our view**, on the owner's label printer, on
   A4 and from an Android phone, and whether adding a doctype shifts the layout. Nothing has
   been rendered in a browser or put through a printer yet.
8. **Whether renewing a token makes the old access token stop working at once.** The design
   copes with either.
9. **Where `DARAZ_TOKEN_RENEW=1` is set on the server.** If it is in `.env.local`, the web
   server can already renew through the admin price-push route, which exists today. This
   piece does not rely on the answer, but the owner should know it. See the questions.
10. **The server's proxy timeout.** Assumed to be 60 seconds; a print is cut off at 45.
11. **Whether every label carries its tracking number as plain text, whether a label carries
    the Daraz order number, and whether the invoice's "Daraz Purchase Summary" number is the
    order number.** One sample of each was read. Where an identifier cannot be found, the
    order is still printed, one order per call, but never marked by itself: it is listed as
    "could not be matched" and the seller marks it by hand.
12. **What Daraz answers for the label of an item cancelled after it got a tracking code, and
    for an item that has no tracking code yet ("Ask Daraz anyway").** Either answer is
    handled by point 4; the manual check records both.
13. **Whether Daraz counts `ApiCallLimit` per app key or per seller.** The design assumes the
    worse case, per app key, shared by every vendor's prints and the orders job.
14. **Whether the site runs as one Node process.** The limit on prints running at once is
    kept in the web process. With several processes the limit is per process, and the
    deployment note says so.
15. **The size of the owner's label stock.** Until it is known, the label printer's own page
    size is used and no size is forced.

#### Checked on 2026-11-30 against TrendWave (read-only, on screen and as PDF)

Run through the print route on a developer machine with four ready-to-ship orders. Nothing was
changed on Daraz, the two connection rows were identical before and after, and no fetched
document was kept.

- **2, settled:** an order with two items packed together gave one label. No switch needed.
- **5 and 7, partly:** the labels drew completely with Daraz's script blocked: both barcodes and
  the QR code are ready-made images. With no doctype the layout is right, so `DARAZ_DOCTYPE`
  stays empty. Not yet done: paper through a real printer, a barcode scanned from paper, an
  Android phone.
- **11, settled for this courier template:** labels were matched by tracking number and invoices
  by order number, and the orders were marked by themselves.
- **15, answered by the owner:** printing is mostly on A4. A4 is now the paper chosen first, and
  "A4, two labels a sheet" was added: A4 on its side, two labels side by side, a new sheet
  after every second label. Three labels came out on two sheets; one a sheet gave three.
- **The print page:** two meta tags, both ours; one script, ours; reading `document.cookie`
  is refused; `fetch` to the site is blocked.

Still open: 1 (more than a handful of ids in one call), 3, 4, 6, 12 and 13, which need more open
orders than the local copy held, a cancelled order or a pending one; and 9, 10 and 14, which are
answered on the server.

## Approaches considered

### (a) How the web server gets a Daraz document without becoming a token renewer

1. **Inside the web process, with a token reader that cannot renew (chosen).** A new small
   module reads the shop's sealed tokens, hands back the access token if it is still valid,
   and otherwise fails with a reason. It has no code path to the refresh call: it does not
   import it, does not look at `DARAZ_TOKEN_RENEW`, and writes nothing. A second new module
   makes the one document call. The route imports those two modules and nothing else from the
   Daraz scripts. This follows the one precedent in the code for a route calling Daraz
   (the admin price push), minus the part that is unsafe here.

   It is enough because the orders job, running every 15 minutes with the flag, renews a
   token seven days before it expires. A healthy shop's stored token is therefore always
   valid when the web server reads it. A shop whose token has expired is already broken for
   the sync, and the right answer is "this shop's Daraz connection needs attention", not a
   repair attempt from a packer's click.

2. **Call the existing `getAccessTokenForShop` and trust the flag to be unset in the web
   process.** Rejected. Nobody can show from the repository that the flag is unset there,
   `api.mjs` loads `.env.local` on import, and renewal has no lock. It would put a renewer
   behind every packer's print button, for every vendor's shop.

3. **Start a child script per print.** Rejected. The existing child-process pattern throws
   the output away and has no timeout or error path; a child would also load `.env.local`
   and might see the flag.

4. **Let the renewing process fetch documents and store them; the web server only reads the
   database.** Rejected. It keeps the token out of the web process entirely, but it stores
   customers' names and addresses as HTML at 73 KB per label, multiplies Daraz calls for
   labels nobody prints, and either makes a seller wait up to 15 minutes or needs a new
   always-running worker.

### (b) How Daraz's HTML is shown safely

A label or invoice is HTML written by Daraz and contains text typed by buyers. If any of it
ran as script on our origin it could act as the logged-in seller.

1. **Serve it as its own page with `Content-Security-Policy: sandbox`, plus a script policy
   that lets only our own print button run, and take every `<meta>` tag out of Daraz's
   markup (chosen).** The response carries `sandbox allow-scripts allow-modals`, never
   `allow-same-origin`. That gives the document an origin of its own: it cannot read our
   cookies or storage, cannot reach the panel's pages or the tab that opened it, and requests
   it makes do not carry the session. On top of that, `script-src` allows only a random
   one-time value that we put on our own small script, so Daraz's scripts and any injected
   script do not run at all. Forms, connections, plugins, frames and `<base>` are switched
   off. For script, cookies, forms and the opener, the sandbox is the wall and the script
   policy is a second wall in front of it.

   One thing the headers do not cover. `allow-scripts` also switches on the browser's
   "automatic features", and a `<meta http-equiv="refresh">` tag is one of them. No policy
   directive stops a meta refresh. So with `allow-scripts` on, the only thing that keeps
   Daraz's markup, or an address typed by a buyer, from sending the print tab to another
   site (for example a fake "session expired, sign in" page) is removing the tag on the
   server. That removal is therefore a control, specified and tested as one: every `<meta>`
   tag is removed from every Daraz part, whatever its case, quoting or attribute order, and
   also when it is left unclosed at the end of a part. A label needs none of them: the
   character set is sent in our header and in our own `<meta>`.

   `allow-scripts` and `allow-modals` are there for one reason: a sandboxed page cannot be
   told to print from outside, so a Print button and the automatic print dialog need a script
   inside it. That script is ours, sits before any Daraz markup, and does nothing but call
   `window.print()`.

   A link inside a Daraz document, if a seller clicked it, would open in that tab without our
   session. The samples contain none and nothing in a label asks to be clicked.

2. **The same header with no scripts at all.** Simpler by one directive, and stronger on one
   point: without `allow-scripts` the browser itself refuses a meta refresh, so the redirect
   is blocked at the browser and not only by our removal. The seller must press Ctrl+P every
   time and there is no Print button. Kept as the fallback: if the manual check shows any
   browser refusing to print from the sandboxed page, drop the two allowances and show
   "Press Ctrl+P to print".

3. **An iframe inside a panel page, printing the parent.** Rejected. An iframe prints as one
   clipped box, so a batch of labels would not break into pages.

4. **An iframe with `allow-same-origin` and no scripts, printed by the parent.** Rejected. It
   puts Daraz's markup on our origin with a single sandbox word between it and the session.

5. **Clean the HTML on the server and serve it as ours.** Rejected. A cleaner that changes
   absolutely positioned markup risks a label that no longer scans, and a miss in the cleaner
   is script on our origin. (Removing `<script>`, `<base>` and `<meta>` tags, as option 1
   does, touches nothing that is drawn, and a miss there is at worst a redirect of a tab that
   has no session.)

6. **A separate print domain.** The same isolation as option 1 by different means, with DNS,
   web server and sign-in work on top. Not needed while the header does the job.

7. **Turn it into a PDF on the server.** Rejected. A headless browser on the VPS is a large
   new dependency for no added safety.

The pick list is our own HTML, but it carries product names and image addresses that came
from Daraz. It is served with the same headers through the same helper, and every value in
it is escaped. One mechanism, one set of headers, for all three documents.

## Design

### Data

Three nullable timestamps on `marketplace_orders` (decisions 4 and 9):

- label printed at
- invoice printed at
- pick list printed at

One nullable timestamp on `marketplace_order_items`:

- label printed at

The item's time is what lets an order with two parcels be handled honestly: the first
parcel's label is marked when it is printed, and the order still counts as "needs a label"
until the second parcel's label is printed too. The order's own label time is the last time
any of its labels was printed, and is what the list shows.

Nothing else changes. The orders job names every column it writes, for orders and for items,
so a sync never clears a mark. No new table.

### Which items count

One word list decides, everywhere, whether an item still has to leave the shop. An item is
**still to go** when its status contains none of: cancel, return, fail, lost, damage,
shipped, deliver. Pending and ready-to-ship items are still to go; shipped, delivered,
returned and cancelled items are not. The pick list, the label rule, the "Not printed" filter
and the marks all use this one list, kept in one place in the code.

For each order and each kind of paper, the panel works out one of four states from our copy:

| State | Label | Invoice | Pick list |
|---|---|---|---|
| **due** | an item still to go has a tracking number and its label has not been printed | not printed, and not every item is cancelled | not printed, and an item is still to go |
| **printed** | items still to go have tracking numbers and all those labels have been printed | printed | printed, and an item is still to go |
| **waiting** | items are still to go but our copy has no tracking number for any of them | (not used) | (not used) |
| **none** | nothing is still to go (shipped, delivered or cancelled) | every item is cancelled | nothing is still to go |

### What "printed" means

We cannot know whether paper came out of a printer. A mark means "this document was opened
for printing from this panel", and the list says "Label printed" with the time.

- **Label:** set per item, when Daraz's answer was checked to contain that order's label (see
  "Fetching Daraz documents"). An order where only some items have a tracking number is
  printed and marked for those items; it stays "due" in the list and comes back under "Not
  printed" by itself when the rest get their tracking numbers. A forgotten parcel costs more
  than a spare label.
- **Invoice:** set when Daraz's answer was checked to contain the order's invoice.
- **Pick list:** set when the order appeared on a pick list.
- Orders that were ticked but left out (no label yet, Daraz refused, not fetched in time,
  could not be matched) are not marked.
- A seller can also set or clear a mark by hand for ticked orders, for paper printed from
  Seller Center or a print that jammed. Setting the label mark by hand marks every item of
  the order that is still to go; clearing it clears every item.

The mark is written when the server has built the document, a moment before the seller's
browser has it. A closed tab, a dropped connection on a phone or a jammed printer would
otherwise leave orders marked with nothing on paper. So when the seller comes back to the
orders list after a print, the list asks: "Marked 35 orders as label printed. Did they
print?" with **Yes** and **No, unmark them**. "No" clears the mark on exactly those orders
and ticks them again.

Reprinting is always allowed, but never by accident. A print leaves out orders that are
already "printed" for that paper unless the seller chose "Print again". The server applies
this rule itself from the marks at the moment of printing, so it also holds when a second
packer's list is out of date. A reprint moves the time forward.

### API

All routes are under `/api/vendor`, start with `requireVendor('orders.view')` (decision 5),
and reach data only through functions that take `VendorAccess` first (decision 7).

**`POST /api/vendor/orders/print`**: the print itself. Fields: `kind` (`label`, `invoice` or
`pick-list`), `ids` (our own order ids), `paper` (`printer`, `115x160` or `a4`, labels
only), `reprint` (off unless `1`) and `ask` (off unless `1`, labels only: "Ask Daraz
anyway"). Accepts a normal form post, which is what the panel sends so the answer opens as a
real page in a new tab, and JSON for the isolation check. The answer is always an HTML page
with the locked-down headers: the document, or a short message page.

- Order ids are looked up through the caller's access. Ids that are not the caller's, or do
  not exist, are dropped without saying which. If none are left the answer is 404 with "These
  orders could not be found."
- The item ids sent to Daraz come only from our own rows for those orders. Nothing from the
  request reaches Daraz.
- At most 200 orders per job. The 201st gets "Print up to 200 orders at a time."
- A request that a browser marks as coming from another site is refused. The session cookie
  already is not sent on such a post; this is a second check, because this route accepts a
  plain form.
- A request with no valid session is answered by the middleware, for this one path, with the
  same kind of message page and the same locked-down headers (status 401): "You are signed
  out. Sign in again in the other tab, then print again." The middleware keeps refusing; it
  only changes what the refusal looks like. Refusals from the route itself (no vendor, vendor
  not active, no ability) are pages too.

**`POST /api/vendor/orders/print-marks`**: JSON `{ orderIds, kind, printed }`. Sets the mark
to now, or clears it, on the caller's orders among those ids. Answers `{ updated }`, or 404
when none of the ids are the caller's.

**`POST /api/vendor/orders/ticked`**: JSON `{ orderIds }`. A read. For the caller's orders
among those ids it answers each order's three times and its state for each paper (the table
above), and for each shop involved its name, the age of its copy of Daraz's orders, and the
stale-copy warning when one applies. The print dialog uses it so that what it says about
ticked orders is worked out on the server, from the same rules the print uses, and is fresh
each time the dialog opens, also for ticked orders that are not on the visible page.

**`GET /api/vendor/orders`** gains `unprinted=label|invoice|pick-list`. It means "due, and
something in the order is still to go", decided item by item. While it is set, the `state`
filter (Open, All, Closed) is ignored: the order's joined status would hide an order that has
one cancelled item and one item still to send. Each order in the answer now carries its three
times and its three states, and each shop its status and the time of its last copy.

So "Not printed" is a to-do list for each paper. An order shipped weeks ago is not in it. An
order with one parcel labelled and one waiting leaves it and comes back when the second
parcel has its tracking number. Printing empties it.

### Fetching Daraz documents

For labels and invoices the server:

1. Loads the ticked orders the caller may see, oldest first within each shop, together with
   each shop's status and the time of its last copy.
2. Works out, per order, what to send:
   - **Label:** the items that are still to go and have a tracking number, and, unless this
     is a reprint, whose label has not been printed. A shipped item of a partly shipped order
     is not asked for again. Orders in state "none" are set aside ("already shipped" or
     "every item is cancelled"), orders already printed are set aside unless this is a
     reprint, and orders "waiting" are set aside unless the seller chose "Ask Daraz anyway".
   - **Ask Daraz anyway:** for a "waiting" order the server sends the order's items that are
     still to go, although our copy has no tracking number for them. It is the same read-only
     endpoint with ids from our own rows; Daraz decides whether a label exists. This is for
     the seller who packed in Seller Center a few minutes ago and should not have to wait for
     the next copy.
   - **Invoice:** the items that are not cancelled. Orders already printed are set aside
     unless this is a reprint.
3. Gives every order sent the text that must be found in Daraz's answer for it to count: for
   a label, each distinct tracking number sent; for an asked-anyway label and for an invoice,
   the Daraz order number.
4. Lets in one Daraz print job per shop at a time, and at most two in the whole web process.
   A second request for a shop that is already printing gets "A print for this shop is
   already running. Wait for it to open, then try again." This is what keeps a reload of the
   waiting tab, or a second click, from starting another burst on the one app key.
5. For each shop, checks the caller's ability on that shop once more, then reads the shop's
   access token with the reader that cannot renew (decision 8). A shop that is not connected,
   needs re-authorizing, or whose token has expired is set aside with its reason. No Daraz
   call is made for it.
6. Sends the item ids in groups of at most 20, never splitting an order, one call after
   another with a short pause.
7. Accepts a group's answer only when every order in the group is found in it (step 3) and no
   label in it needs Daraz's script. Otherwise, and when the call fails, the group is split
   in half and each half is asked again, down to single orders. One bad order in a group of
   20 then costs about ten extra calls, not twenty, and cannot take the good ones with it.
   For a single order: found, it is in; Daraz fails, it is left out as "no document"; a
   document comes back but the order's text is not in it, it is printed but not marked and
   listed as "could not be matched".
8. When Daraz answers "too many calls", stops calling at once, waits five seconds and tries
   that one call again. A second "too many calls" ends all Daraz calls for the job: every
   order not yet fetched is left out as "Daraz is busy". The job never keeps calling while
   Daraz is limiting.
9. If Daraz refuses the token, reads the stored token once more. If the renewer has put a new
   one there in the meantime, tries again with it. Otherwise stops for that shop. It never
   refreshes.
10. Works to one clock for the whole request: 45 seconds from the moment it arrives, however
    many shops are in it, and at most 40 Daraz calls. After that no call is started and a
    call in flight is abandoned. Orders not reached are left out as "not fetched in time".
11. Joins what came back with Daraz's own separator, marks the orders (and for labels the
    items) that were found in the document, and answers.

An asked-anyway order is marked by itself only when it was found in the answer and has
exactly one item still to go, the one case where the document provably covers the whole
order. Otherwise it is printed and listed as "asked from Daraz directly, not marked", and
the seller marks it by hand.

`scripts/daraz/api.mjs` gains two optional settings used only here: a signal to abandon a
call, and a shorter retry list. With neither, the jobs behave exactly as today.

### How old the copy is

Everything above is decided from our copy of Daraz's orders. An order cancelled on Daraz
after the last copy still looks ready here.

- The orders list, the print dialog, the bar of the print view and the printed header of the
  pick list all say, per shop, "Daraz orders as copied at 10:02 (9 min ago)".
- When a shop's last copy is more than 30 minutes old, or the shop is paused or not
  connected, the dialog shows a warning before anything is printed: "Orders for TrendWave
  were last copied from Daraz 3 h ago. Cancellations since then are not shown here. Check
  Seller Center before you pack." The print view carries the same warning and does not open
  the print dialog by itself.

### The print view

The page that opens in the new tab is, top to bottom:

- our own small script (the only one allowed to run): wires the Print button, and opens the
  print dialog once the page has loaded, but only when there is nothing the seller must read
  first;
- our own bar, shown on screen and hidden on paper: what this is and how complete it is
  ("Shipping labels: 35 orders ready, 5 left out"), a Print button, "If nothing happens,
  press Ctrl+P", a line about the paper, the age of the copy per shop, and the list of
  orders left out with the reason for each;
- our own print rules: the page for the chosen paper, no page margin for labels, and Daraz's
  dashed separator made invisible while keeping its page break;
- Daraz's documents. `<script>`, `<base>` and every `<meta>` tag are taken out first and
  nothing else is touched. Removing scripts and `<base>` is tidiness, because the headers
  already stop them. Removing `<meta>` is not tidiness: it is the control against a redirect
  (see approach (b) 1);
- when anything was left out or warned about, one last printed page, "Not in this print",
  listing those order numbers and reasons. The paper itself then says the stack is
  incomplete.

**Whenever the bar has anything to say** (an order left out, an order printed but not marked,
a stale copy), the print dialog does not open by itself. Otherwise it would cover the bar,
the bar is not on paper, and the seller would print and close the tab without reading it.
The seller reads the bar and presses Print.

Paper for labels is the seller's choice in the panel's print dialog, remembered on their
device:

- **"My label printer's own size"** (the default until the owner's stock is known): one label
  per page, no margins, and no page size forced. The seller picks their label stock in the
  browser's print dialog, which is how Seller Center's own page behaves. Forcing a size
  removes that picker in Chrome, and a 115 by 160 mm page on the common 100 by 150 mm stock
  is cropped at the right edge, where barcodes sit.
- **"115 by 160 mm"**: the same, with Daraz's box size set as the page size.
- **"A4"**: one label per sheet, as Daraz does it.

A fourth choice, "100 by 150 mm, scaled to fit", is added only after the manual check has
printed it on real stock and a phone has scanned the barcode. Invoices are always A4. Labels
and invoices are never mixed in one job: they are different paper.

The page is sent without a doctype, as Daraz sends it, unless the manual check shows it
prints better with one. Responses are never cached and send no referrer, so image hosts learn
nothing about our pages.

A label whose markup shows it needs Daraz's script to draw its barcode is not printed. The
order is listed with "This courier's label can only be printed from Daraz Seller Center."
Printing it here would give a label with no barcode.

### The pick list

Built from `marketplace_orders` and `marketplace_order_items` only (decision 3). A4, in the
look of the existing compact packing list (same type, greens and greys, checkbox squares).
The header carries the vendor's name and the shops involved, not the platform's store
details, and under it the age of each shop's copy.

```
Bala Pasa · TrendWave                         Pick list
                              29 Nov 2026, 10:12 · 12 orders · 31 items
TrendWave: Daraz orders as copied at 10:02 (10 min ago)

Items to pick
┌──────┬─────────────────────────────┬────────────┬─────┬────┐
│ img  │ Item and variation          │ SKU        │ Qty │ ☐  │
├──────┼─────────────────────────────┼────────────┼─────┼────┤
│ ▢    │ Steel bottle 750ml · Blue   │ TW-BTL-75B │  4  │ ☐  │
│ ▢    │ Steel bottle 750ml · Red    │ TW-BTL-75R │  1  │ ☐  │
└──────┴─────────────────────────────┴────────────┴─────┴────┘

Orders
 1  #2145…  TrendWave · customer, city · tracking code       Packed ☐
      ☐ 2 × Steel bottle 750ml · Blue
      ☐ 1 × Phone stand · Black
 2  …
```

- **Items to pick:** every item still to go across the ticked orders, grouped by SKU and
  variation (by name and variation where an item has no SKU). Quantity is the number of rows
  in the group. Sorted by SKU so neighbours on the shelf are neighbours on the page. The same
  SKU in two of the vendor's shops is one line: it is the same shelf.
- **Still to go** is the one rule from "Which items count". Pending and ready-to-ship items
  both count: some sellers pick before they mark ready, some after.
- **Orders:** one block per order in the same order the labels are sent to Daraz, with the
  order number, shop, customer name and city, tracking code if there is one, each item with
  its quantity and a box, and "Packed ☐". A block is never split across pages.
- An order with nothing still to go is left off, named in the bar at the top, and not marked.
  An order already on an earlier pick list is left off unless the seller chose "Print again".
- Thumbnails are the Daraz image addresses already stored. Only `https:` addresses are used.
  Every name, variation, SKU and address is escaped.
- The pick list follows the same rule as the other prints: when its bar has anything to say,
  the print dialog does not open by itself and a last page names what was left out.

### Orders list changes

- A tick box on each order, beside the row and not inside the button that opens it, and one
  for "all on this page". Ticks are kept while paging, searching and filtering, with a count,
  "Clear", and, whenever some ticked orders are not on the visible page, how many ("40
  ticked, 15 not on this page").
- While anything is ticked, a bar fixed above the phone's bottom tabs: "12 ticked" and
  **Print**. Print opens the panel's dialog (a bottom sheet on a phone), which first asks the
  server about the ticked orders (the `ticked` route) and then offers three papers: Shipping
  labels, Invoices, Pick list. For each it says what the server answered, for example "14
  ticked: 3 new, 9 already printed, 2 with nothing to print (shipped or cancelled)", and
  offers **Print the 3 new ones** (the default) and **Print all 12 again**. Only the orders
  the button names are sent. Below them: "Mark as printed" and "Mark as not printed".
- Shipping labels is never switched off because of our copy. When some ticked orders have no
  tracking number in our copy the dialog says "8 of 12 have a label in our copy (copied from
  Daraz 9 min ago)" and offers **Ask Daraz for the other 4 anyway**.
- The dialog shows the age of each shop's copy and the stale warning described above.
- After a print is sent, the three print choices stay switched off until the orders tab has
  focus again (15 seconds at most), so a second click cannot start a second job. The server
  refuses a second job for the same shop in any case.
- When the seller is back on the orders list after a print, the bar checks the ticked
  orders' marks and says what happened: "Labels: 35 marked as printed, 5 not marked. The
  print tab says why. The 5 are still ticked." The 35 are unticked, so "print again" for the
  failures does not fetch and print the 35 a second time. With it comes the question "Did
  they print?" (Yes / No, unmark them). The check also runs every few seconds for a minute
  and a half after a print, so it works on a desktop where the print opened in a separate
  window and the orders tab was never hidden.
- Each order shows its three marks: which paper has been printed and when, and for labels
  "more labels to print" when an order is printed in part.
- A new filter beside Open, All, Closed: "Not printed", with Labels, Invoices, Pick list.
  While it is on, Open, All and Closed do not apply and are shown as switched off.
- The list reloads when the window or tab gets focus again and once a minute while it is
  visible, so a second packer sees the first packer's marks without leaving the page.
- The line under the title says that labels, invoices and pick lists print here, that
  packing is still done in Seller Center, and when the orders were last copied.

### Errors and empty states

Every one of these is a page or a line in plain words. None shows a status code, a Daraz
error code or a token.

| What happened | What the seller reads |
|---|---|
| Nothing ticked | Tick at least one order first. |
| More than 200 ticked | Print up to 200 orders at a time. |
| None of the orders are theirs or exist | These orders could not be found. Go back to the orders list and tick them again. |
| Our copy has no tracking number for the order | Our copy of this order has no tracking number yet. If you packed it in the last 15 minutes, wait for the next copy or use "Ask Daraz anyway". Otherwise mark it ready to ship in Daraz Seller Center first. |
| Nothing in the order is still to go | This order has already been shipped. |
| Every item cancelled | Every item in this order is cancelled. |
| Already printed and "Print again" not chosen | Already printed at 10:02. Choose "Print again" to reprint it. |
| Only some items have a tracking number | Only some of this order's items have a tracking number yet. Those labels are printed. The order comes back under "Not printed" when the rest get theirs. |
| Asked from Daraz anyway, printed, not marked | This label was asked from Daraz directly and is not marked as printed. Mark it by hand once you have the paper. |
| A document came back but the order could not be found in it | Daraz's document for this order could not be matched to the order. Check the paper. It is not marked as printed. |
| Shop never connected or disconnected | This shop is not connected to Daraz, so its labels and invoices cannot be fetched here. |
| Token expired, refused, or re-authorization needed | The Daraz connection for this shop has expired. The shop owner needs to reconnect Daraz. |
| Daraz answered "too many calls" | Daraz is busy right now. Wait a minute, keep this order ticked and print again. |
| Not reached within 45 seconds or 40 calls | This order was not fetched in time. Keep it ticked and print again. |
| Daraz returned nothing for the order | Daraz did not return a document for this order. |
| Label needs Daraz's script | This courier's label can only be printed from Daraz Seller Center. |
| Token key missing or wrong on the server | Printing Daraz documents is not set up on this server. Tell the platform admin. |
| Nothing to pick in an order | Nothing in this order is waiting to be picked. |
| A print for the same shop is still running | A print for this shop is already running. Wait for it to open, then try again. |
| Two other prints are running on the server | Other prints are being fetched right now. Try again in a minute. |
| A shop's copy is older than 30 minutes, or the shop is paused | Orders for TrendWave were last copied from Daraz 3 h ago. Cancellations since then are not shown here. Check Seller Center before you pack. |
| Session ended | You are signed out. Sign in again in the other tab, then print again. |
| No vendor, vendor suspended, member removed, no ability | You cannot print these orders. Ask the shop owner for access. |
| The request came from another site | This print was not started from the orders list. Go back to the orders list and print from there. |
| Filter "Not printed, Labels" is empty | No orders are waiting for a label. Orders appear here once Daraz gives them a tracking number. |

When some orders print and some do not, the document opens with the bar listing each one left
out by order number and reason, the print dialog waits for the seller, and the last printed
page repeats the list. When nothing can be printed, the page is just the message.

The real cause (Daraz's own error text, a failed decrypt) is written to the server log with
the shop's slug and never with a token.

## Left to the builder

- Column and index names. No index is expected to be needed at today's volume.
- The exact look of the tick boxes, the print bar, the marks and the filter, within the
  panel's existing components and at 360px.
- Group size (20), pause between calls, the 45 second limit, the 40 call limit, the five
  second wait after "too many calls", the two-jobs limit and the 200 order ceiling, once the
  manual check has shown what Daraz and the server accept.
- Whether the Daraz page carries a doctype, and the print rules for each paper, after seeing
  real prints.
- Whether "one item id per tracking code" is switched on, after seeing what Daraz returns for
  items packed together.
- Whether the pick list shows a barcode of the order number (the barcode library is already a
  dependency).
- Whether the print answer is streamed so the new tab shows "Fetching from Daraz" while it
  waits. Not needed for the first version.
- Wording, within the table above.

## Questions for the owner

1. What paper do you print labels on today: a label printer (which size of label) or A4? And
   do you want more than one label on a sheet of A4? Daraz's label is 115 by 160 mm, so two
   fit side by side on A4 turned sideways. That is possible later as another paper choice,
   but it changes Daraz's layout and has to be tried on your printer first.
2. On the server, where is `DARAZ_TOKEN_RENEW=1` set: in `.env.local`, in the cron lines, or
   in pm2? If it is in `.env.local`, the website's "update price on Daraz" button can already
   renew tokens from the web server, alongside the orders job. That is from before this
   piece. The fix is to move the flag onto the cron lines only.
3. Is a ceiling of 200 orders per print job enough? The brief says "any number"; a job has to
   end somewhere because each label is about 73 KB and Daraz is called once per 20.
4. Does the website run as one pm2 process or several? The limit of two Daraz print jobs at
   once is counted inside each process.
