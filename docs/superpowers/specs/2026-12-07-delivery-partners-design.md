# Delivery partners: one partner layer, Hello Service Nepal, Pick & Drop fixes, three-field delivery form

Date: 2026-12-07
Status: approved by owner on 2026-12-07 (plan mode approval)
Project A of two. Project B (Claude assistant on WhatsApp, and confirming orders from
WhatsApp) has its own spec and is built after this one, because it needs this project's
delivery quote.

## Intent

The owner wants the person ordering, or the staff member booking, to type only **mobile
number, recipient name and address**. The app then works out what each delivery partner
would charge and the person picks a partner. A new partner, Hello Service Nepal, joins
Pathao and Pick & Drop, and Pick & Drop stops misbehaving.

## Where things stand (branch `shop-site-modes`, commit ca1a3bb)

- Two partners are wired to an API: Pick & Drop (`src/lib/pickndrop.ts`) and Pathao
  (`src/lib/pathao.ts`). There is no shared layer; the partner is a string checked with `if`
  in about a dozen routes and pages.
- Checkout (`src/app/(shop)/checkout/CheckoutClient.tsx`, `src/components/market/MarketCheckout.tsx`)
  asks for province, district, municipality, street, tole. Quotes come from
  `POST /api/shipping/coverage`. The browser computes the final delivery charge (free
  delivery, a prorated share for carts mixing free-delivery and normal items, subsidy,
  Express; `CheckoutClient.tsx:485-528`) and posts it. `/api/orders` sets the charge itself
  only for Express and FREE mode (`orders/route.ts:134-148`); otherwise it checks the posted
  figure against a floor (`src/lib/delivery-floor.ts`).
- The branch the customer was quoted for, the structured address and the parcel size are
  thrown away at order time. Admin booking re-guesses the branch from flattened text.
- Both Flutter apps (`balapasa_app`, `vendor_app`) call `/api/shipping/coverage`,
  `/api/shipping/estimate`, `/api/pathao/estimate` and `assign-delivery` in today's formats.
- Tests are `node:test` `.test.mjs` files run with quoted globs. A fake partner server exists:
  `scripts/vendor/fake-courier.mjs` with fixtures in `scripts/vendor/fixtures/courier/`.

## Goals

1. One partner layer that every route uses; adding a partner means one adapter file plus settings.
2. Hello Service Nepal: quote from two base rates the owner sets, scaled by weight, book, track, label.
3. Pick & Drop: the eleven fixes listed below.
4. A three-field delivery form with a partner price list, at checkout (both themes) and on the
   admin order page.
5. The server, not the browser, decides the delivery charge for new clients.

## Non-goals

- Changing the Flutter apps. Their request and response formats keep working unchanged.
- Booking seller parcels on a seller's own courier account (vendor-selling spec, later phase).
- Auto-booking a partner when an order is placed. Booking stays a staff action.
- Completing `src/data/nepal-addresses.ts` (231 of 753 local units). The resolver works with
  what is there plus partner area lists.

## Anti-goals

- A customer shown a price that is silently made up. Any price not from a live partner answer
  or the owner's flat rates is marked estimated.
- Breaking a live checkout. The old dropdown address form stays reachable.

## Constraints

- Schema changes are additive and ship with `prisma db push`.
- Next 16: read `node_modules/next/dist/docs/` before writing route or page code (AGENTS.md).
- UI work loads the `ecommerce:ui-ux-pro-max` and `frontend-design:frontend-design` skills.
- Nothing is pushed, merged or deployed without the owner saying so.
- Hello Service: the owner's key and secret work for read-only calls (checked 2026-12-07).
  Tests never call the real API; they use the fake server. A real parcel is created only
  when the owner says go.

## Approaches considered

1. **Adapter layer over the existing libs (chosen).** A small `DeliveryProvider` interface and
   registry; adapters wrap `pickndrop.ts` and `pathao.ts` as they are. Old routes keep their
   shapes and are re-served from the registry. Lowest risk to a live shop, and Hello Service
   becomes one more adapter.
2. **Add Hello Service the way the others are, by hand in each route.** Fastest for one
   partner, but it is a 13th copy of the same `if` chain and the three-field form would need
   its own fourth code path for prices.
3. **Rewrite delivery around a new `Shipment` table for house orders.** Cleanest data, but it
   moves every order's tracking columns and breaks both apps. Not worth it now.

## Design

### 1. Partner layer — `src/lib/delivery/`

```ts
type ProviderKey = 'PATHAO' | 'PICKNDROP' | 'HELLOSERVICE'

interface Destination {            // output of the address resolver
  text: string; lat?: number; lng?: number
  district?: string; municipality?: string; inValley: boolean
  pnd?: { branch: string; area?: string }
  hsn?: { cityId: number; cityName: string }
}
interface Parcel { weightKg: number; lengthCm: number; widthCm: number; heightCm: number; quantity: number; codAmount: number; subtotal: number }

interface DeliveryOption {
  id: string; provider: ProviderKey | 'STORE_PICKUP' | 'COURIER'; providerLabel: string
  name: string; charge: number; eta: string | null
  estimated: boolean               // true when not from a live answer or the rate table
  meta?: Record<string, unknown>
}

interface DeliveryProvider {
  key: ProviderKey; label: string
  isActive(): Promise<boolean>
  quote(dest: Destination, parcel: Parcel): Promise<{ options: DeliveryOption[]; error?: string }>
  book(order: OrderForBooking, choice: BookingChoice): Promise<{ trackingId: string; trackingUrl: string | null; charge: number | null; raw: unknown }>
  cancel?(order: OrderForBooking): Promise<{ ok: boolean; manualStep?: string }>
  fetchStatus(trackingIds: string[]): Promise<Record<string, string | null>>
  mapStatus(raw: string): { stage: OrderStatus | null; label: string; failed?: boolean }
}
```

- `registry.ts` exports `providers`, `getProvider(key)`, `quoteAll(dest, parcel)` (asks every
  active provider in parallel, each with a timeout, and collects `errors[]`).
- `adapters/pickndrop.ts`, `adapters/pathao.ts`, `adapters/helloservice.ts`.
- Routes moved onto the registry: `api/shipping/coverage`, `api/shipping/estimate`,
  `api/admin/orders/[id]/assign-delivery`, `cancel-delivery`, `providers`, the cancel branch in
  `api/admin/orders/[id]/route.ts`, `src/lib/tracking.ts`, `src/lib/tracking-shared.ts`.
- `coverage` and `estimate` keep their exact request and response shapes. A characterization
  test captures today's responses (against the fake server) before the move and must still
  pass after it, apart from the listed fixes. **These two old endpoints never return Hello
  Service** (`quoteAll` takes a provider filter): the Flutter apps have never seen that
  provider value. App users get Hello Service only when the apps are updated to call the new
  quote endpoint, which is outside this project.

### 2. Schema (additive)

`Order`: `carrierTrackingId String?`, `carrierCharge Float?`, `quotedCharge Float?`,
`deliveryDest Json?`. (No new source column: `Order.source` already exists, `ONLINE | POS`;
Project B adds the value `WHATSAPP` there.)
`LogisticsSettings`: `extra Json?`.
New `HsnCity { id Int @id, name String, nearbyLocations String?, inValley Boolean @default(false), inValleyManual Boolean @default(false), isActive Boolean @default(true), syncedAt DateTime }`.

`pathaoOrderId` / `pathaoHash` / `pndOrderId` keep being written exactly as today, so tracking
pages, the apps and the staff bot are unaffected. `carrierTrackingId` is written alongside and
is what new code reads first.

### 3. Pick & Drop fixes

1. Save the quoted branch in `deliveryDest` and book with it; the text re-guess
   (`resolveBranchForAddress`) is used only for orders that have none.
2. Quotes use the real parcel from `aggregateOrderPackage` at checkout and in admin.
3. `calculatePndRates` no longer swallows errors: the fallback table price is returned with
   `estimated: true` and the error text goes into `errors[]`.
4. Webhook: it is not known whether live Pick & Drop signs its posts or with which header
   (the route tries three names and accepts unsigned ones on purpose). So signing becomes a
   switch, "Require signed webhooks", **off by default**. The route records on the settings
   row whether the last post received was signed and with which header, and the admin panel
   shows it, so the owner turns the switch on only after seeing a signed post arrive. With
   the switch on, an unsigned or badly signed post gets 401. A badly signed post (signature
   present but wrong) gets 401 in both modes. Timestamps `MM-DD-YYYY HH:mm:ss` are read as Nepal time (+05:45).
5. Status mapping checks failed / cancelled / out-for-delivery before the word "deliver".
6. `GET /api/cron/delivery-status` (guarded by `CRON_SECRET`): for orders SHIPPED or booked
   and not finished, with no status log in the last 6 hours, ask the partner and apply the
   result through the same code the webhook uses. Pick & Drop and Hello Service only;
   Pathao is not polled (it would be new automatic behaviour for a partner that changes
   nothing by itself today). For Pick & Drop the strings `get_order_details` really returns
   are unknown (the only sample is an invented fixture), so the builder first captures real
   answers from the configured Pick & Drop server for a few existing orders and writes the
   polled mapping from those; a polled status that is not in the mapping is logged and
   changes nothing.
7. Coverage route reads `lat`/`lng` as well as `receiverLat`/`receiverLng`.
8. Remove `dispatch-retry` and its banner. Admin Logistics page uses the real order PATCH
   route. Confirm screen shows the server's COD figure for PARTIAL_COD.
9. `GET /api/admin/logistics` returns secrets masked (last 4 characters).
10. The valley lists are **not** merged. There are at least five, with different members and
    matching rules (`delivery-zone.ts:68-72,96`, `pickndrop.ts:114-119,357,376`,
    `coverage/route.ts:54`), and merging them would change who gets Express and Pathao. New
    code uses `isKtmValley` / `isInValleyCoords` from `delivery-zone.ts` and nothing else.
    Admin shows a warning when the Pick & Drop base URL is the test server (`app-t.`).
    Checked 2026-12-07 with the owner's live key (read-only calls): the live base URL is
    `https://pickndropnepal.com` (same `/api/method/logi360.api.*` paths, `token key:secret`
    header); that key is refused by `app-t.`. The warning text names this address. Their
    live price rises with weight (to Kalanki 100 at 1 kg, 150 at 3, 250 at 5, 500 at 10; to
    Pokhara 150, 300, 600, 1350) in `data.delivery_amount`, the field the code already
    reads; `rate_details.standard` does not change with weight and must not be used.
    **Request pickup (owner, 2026-12-07):** admin gets a "Request pickup" button that calls
    Pick & Drop's pickup-notification API for the account's business address, per shop. It
    is never automatic on booking; it refuses when nothing is waiting and warns on a repeat
    within 30 minutes. The same function is what the WhatsApp assistant (Project B) calls
    when the owner or a shop asks for a pickup in chat. Hello Service has no pickup API.
    **Every partner (owner, later the same day):** the button covers all delivery partners.
    Pick & Drop takes a real pickup request. Hello Service has no pickup call (a booked
    parcel is already in their pickup queue), so the action adds a "Ready for pickup" note to
    the waiting parcels and says so. Pathao sends a rider at booking, so nothing is sent.
    Pick & Drop also runs an MCP server for assistants (`mcp.pickndropnepal.com`, interactive
    sign-in); the shop does not use it. Whether they sign webhooks is still unknown.
11. Rate cache key includes `baseUrl`.

### 4. Hello Service Nepal

API from the owner's PDF "Hello Service Nepal Pvt Ltd. API Reference", which sits outside
the repo at `D:\nextjs\balapasa\Hero Service Hepal API Reference.pdf` (the file name is
misspelled). The request and answer shapes the builder needs are copied into the appendix
at the end of this document. Base
`https://helloservicenepal.com`, headers `X-API-KEY` and `X-API-SECRET`, every answer
`{ success, message, data }`.

| Call | Path |
|---|---|
| Parcel types | GET `/api/service/v1/parcel-types` (list is wrapped in an extra array) |
| Statuses | GET `/api/service/v1/statuses` |
| Cities | GET `/api/service/v1/cities?search&per_page&sort_by&order` (paged, max 100) |
| Shops | GET `/api/service/v1/shops` |
| Create parcel | POST `/api/service/v1/parcel/store` |
| Bulk status | POST `/api/service/v1/parcel/bulk-status` `{ tracking_ids: [] }` |
| Comments | GET `/api/service/v1/parcel/comments?tracking_id=` |
| Add comment | POST `/api/service/v1/parcel/comment` `{ tracking_id, remarks }` |
| Set webhook | POST `/api/service/v1/parcel/webhook/setup` `{ webhook }` |
| Label | GET `/api/service/v1/parcel/get-label/{tracking_id}` (HTML) |

It has no price quote, no cancel and no webhook signature.

**The same holds for Pick & Drop (owner, 2026-12-07).** A vendor shop ships on its own Pick
& Drop account, stored as a `ShopCourierAccount` row with `provider='PICKNDROP'` (`extra`
holds `pickupBranch`, `pickupArea`, `pickupLocation`). House orders keep using the
`LogisticsSettings` row exactly as today. `getPicknDropConfig(shopId?)` follows the same
rule as Hello Service: house account for `shopId` null, the shop's own active account for a
vendor shop, and no Pick & Drop option for a vendor shop without one. The functions in
`src/lib/pickndrop.ts` that read the config take an optional account argument, and the
rate and branch caches are keyed by account so one shop's answers are never served to
another. The Pick & Drop webhook finds the order by its tracking ID as today, then checks
the signature against that order's account. Pathao stays platform-only for now: it is
instant delivery from one pickup point and the owner has not asked for it per shop. The same
scope line applies: storage, lookup and the owner's admin screen here; the vendor's own
panel and booking in the vendor-selling work.

**Checked against the live API on 2026-12-07 (read-only calls with the owner's keys).** The
live answers differ from the PDF examples; the live ones win:

- Parcel types: 21 of them (1 Clothing, 10 Electronics & Gadgets, 18 Other Items - Specify
  in Note, 21 Art & Craft, and so on), not the PDF's three. The default parcel type is a
  setting; the list is fetched live.
- Statuses: 27, not six (listed under Status below).
- Shops: `GET /shops` answers **404 "Contact Hello Service Support"** for this merchant
  (ID 665670). Booking needs a `shop_id`, so the owner must ask Hello Service to enable a
  shop for the API. The settings panel also accepts a shop ID typed by hand.
  The merchant panel (read 2026-12-07 with the owner signed in) lists one pickup point,
  "Bala Pasa", Sitapaila, with ID **279**; the panel's own forms send it as `shop_id`. That
  is the value to type in, not the merchant login ID 665670 the owner first gave. It is
  unverified against the API, because the only call that would prove it creates a real
  parcel; the first real booking is the check. Until a shop ID
  exists, Hello Service can quote but its "Book" button is disabled with that explanation.
- Cities: 571, and they are **areas, not districts**. Kathmandu Valley appears as area names
  (`KALANKI`, `BANESHWOR`, and so on); searching "lalitpur" or "bhaktapur" finds nothing and
  "kathmandu" finds only `KATHMANDU OUTSIDE`. `search` matches the name only, not
  `nearby_locations`. The full list is saved as the fixture
  `scripts/delivery/hsn-cities.snapshot.json` (a real snapshot, kept out of the
  invented-only fixtures folder).

**Accounts are per shop (owner, 2026-12-07).** The platform is multi-vendor, so a Hello
Service merchant account (merchant ID, API key, secret, shop ID) belongs to a shop, not to
the platform as a whole.

- New additive model `ShopCourierAccount { id, shopId String, provider String, apiKey,
  apiSecret, baseUrl String?, extra Json?, isActive Boolean @default(false), webhookSecret
  String?, createdAt, updatedAt, @@unique([shopId, provider]) }`.
- The house side (orders with `shopId` null, the owner's own shops) uses the
  `LogisticsSettings` row `provider='HELLOSERVICE'`: merchant 665670, shop ID 279.
- `getHelloServiceConfig(shopId: string | null)` returns the shop's own account when the
  order belongs to a vendor shop that has an active one, the house account when `shopId` is
  null, and "not available" for a vendor shop without an account. A vendor shop never ships
  on the house account.
- Every call (quote, book, status, label, webhook) resolves the account from the order's
  shop. Each account has its own webhook secret, so the webhook URL identifies the account.
- The base rates (75 / 150) and the synced city list are shared by all accounts.
- In this project: the model, the per-shop lookup, and an admin screen where the owner can
  enter a shop's Hello Service account. Letting a vendor enter their own account in the
  `/vendor` panel and book their own packages belongs to the vendor-selling work
  (`2026-11-30-vendor-selling-design.md`, courier per shop), which builds on this lookup.

- **Client** `src/lib/helloservice.ts`, one function per call, 15 s timeout, throws
  `Error("HSN <call> <status>: <message>")`.
- **Settings**: `LogisticsSettings` row `provider='HELLOSERVICE'` using `apiKey`, `apiSecret`,
  `baseUrl`, `isActive`, `webhookSecret`, and `extra = { shopId, parcelTypeId, serviceType, valleyRate, outsideRate }`.
  Admin panel beside the other partners: key, secret, "Test connection", shop and parcel-type
  pickers filled from their API, service type (default 1, door to door), the two rates,
  "Register webhook" button.
- **Rates** (owner, 2026-12-07, after seeing the panel's prices): **the customer is charged
  by weight and location, the way Hello Service bills.** Two editable settings hold the base
  price: `valleyRate` (default 75) and `outsideRate` (default 150). The charge is
  `hsnCharge(base, weightKg)`: kg = weight rounded up to a whole kg, minimum 1; up to 2 kg
  the base; above 2 kg `Math.ceil(base * kg / 2)`; above 25 kg Hello Service is not offered.
  The owner's earlier flat 100 / 150 is superseded. There is no per-city price table.
  **What the panel's price calculator actually charges the merchant** (read 2026-12-07):
  base price 75 for the 30 priced areas in Kathmandu, Lalitpur and Bhaktapur districts (and,
  oddly, Dullu in Dailekh), 150 for the other 539; two valley areas (Bagbazar, Baluwatar)
  have no price. The base covers up to 2 kg; above that the charge is base x kg / 2 (3 kg =
  1.5x, 5 kg = 2.5x), up to 25 kg. Packaging adds 0 to 40 and is not charged to the customer.
  The quote follows this rule; Dullu and the two unpriced areas are the known places where
  the quote can differ from their bill, and the booking's real charge is saved and compared
  as below. The per-area data is saved in `scripts/delivery/hsn-rates.snapshot.json`.
- **Cities**: still needed, because booking requires their `city_id`. "Sync cities" in the
  settings panel pages through the cities call and upserts `HsnCity` (never deletes; missing
  ones are set inactive). The API gives no district, but the panel does: the snapshot
  `scripts/delivery/hsn-rates.snapshot.json` maps every one of the 571 city ids (same ids as
  the API) to a province and district. At sync time a city whose id is in the snapshot is
  tagged in-valley exactly when its district is Kathmandu, Lalitpur or Bhaktapur (31
  cities). A city not in the snapshot (added by them later) falls back to the name match:
  an area of a valley Pick & Drop branch, or a valley municipality; otherwise outside. The settings panel lists the cities
  tagged in-valley and has a search to move any city in or out; a manual tag is never
  overwritten by a later sync (`inValleyManual Boolean @default(false)` on `HsnCity`). The
  resolver matches address text against both `name` and `nearby_locations` locally.
- **Quote**: the resolved city's `inValley` picks the base rate and the parcel's weight
  (from the cart, `aggregateOrderPackage`) scales it. No resolved city means no Hello
  Service option. The price is never marked estimated; the charge returned at booking is
  still saved and a difference is flagged. ETA text is a setting (default "2-4 days").
- **Booking**: `external_order_id` = order code, with `-2`, `-3` on a re-book (their API
  rejects duplicates). `cash_collection` = the server's COD amount. `weight` = whole kg rounded
  up, minimum 1. `customer_phone` must be 10 digits starting 98 or 97, otherwise booking is
  refused with a clear message before any call. Address is cut to 191 characters. The
  returned `tracking_id` and `delivery_charge` are saved; `trackingUrl` is left empty (they
  publish no public tracking link in the docs).
- **Status**: webhook `POST /api/webhooks/helloservice/[secret]`; a wrong secret gets 404.
  On `parcel.status.updated` the handler calls bulk-status for that tracking ID and applies
  what bulk-status says, not what the post says. `parcel.comment.added` is stored as an
  `OrderStatusLog` comment. Mapping of the 27 live statuses:
  - no change: `pending`, `assigned-for-pickup`, `pickup_rescheduled`, `unhold`, `unknown`
  - SHIPPED: `picked_up`, `received_warehouse`, `dispatched`, `in-transit`, `at-central-hub`,
    `in-destination-hub`, `rescheduled_delivery`
  - DELIVERED and COD marked paid: `delivered`
  - logged and flagged for staff, with no automatic status, payment or stock change:
    `partial_delivered`, `hold`, `damaged`, `exchanged`, `exchange_requested`, `cancel`,
    `return-requested`, `follow-up-for-return`, `confirm-for-return`, `in-return-process`,
    `return-to-hub`, `return-processed`, `returned`, `return-received-by-merchant`
  - any status not listed: logged and flagged, never guessed.

  Forward-only, through the existing `canAdvanceStatus`. The cron in fix 6 polls bulk-status too.
- **Cancel**: posts the comment "Merchant requests cancellation" and returns
  `manualStep: "Call Hello Service or cancel in their panel"`, which the admin page shows.
  Our own delivery fields are cleared as for other partners.
- **Admin order page**: a Hello Service tab (resolved city with override, charge, note),
  "Print label" (opens our proxy route, which fetches the label HTML with the keys), and the
  partner's staff comments.

### 5. Address resolver — `src/lib/delivery/resolve-address.ts`

`resolveAddress(text, pin?) → { dest: Destination, confident: boolean, candidates: Candidate[] }`

Plain matching, no AI and no network call except the optional reverse geocode of a pin:

1. Normalise (lower-case, strip punctuation), split on commas, slashes and spaces into
   tokens and two-word pairs.
2. Match against `nepal-addresses.ts` (district, municipality), Pick & Drop branch names and
   areas (`matchBranchForAddress`), and active `HsnCity` names and nearby locations.
3. A pin, when given, sets `inValley` (`isInValleyCoords`) and adds reverse-geocoded place
   names as extra tokens.
4. `confident` when one district or one partner area clearly wins. Otherwise up to five
   `candidates` (label + what it resolves to) are returned for the "Which area is closest?" line.

Each provider only needs its own part: Pathao needs `inValley` (and a pin or the default
valley coordinate), Pick & Drop needs a branch, Hello Service needs a city. A partner whose
part is missing simply offers no option.

### 6. Quote endpoint and server-side charge

`POST /api/shipping/quote`

```
in  { phone, name, address, lat?, lng?, items: [{ productId, variantId?, quantity }], pick?: candidateId, express? }
out { resolved, needsArea?: Candidate[], options: (DeliveryOption & { finalCharge, token })[], errors: string[] }
```

- Parcel and subtotal are computed on the server from `items`.
- `finalCharge` applies free delivery, subsidy and Express through a new shared function
  `applyDeliveryRules()` in `src/lib/delivery/rules.ts`, moved out of `CheckoutClient.tsx`.
  It covers everything the browser does today: store-wide FREE mode, the subtotal
  threshold, per-product free delivery with the prorated share for mixed carts, the
  subsidy, and Express. Tests pin it to today's browser results before the checkout is
  switched to it. On the token path it replaces the Express and FREE-mode checks in
  `orders/route.ts:134-148` with the same rules, and the floor check still runs.
- `token` is an HMAC (key derived from `JWT_SECRET`) over provider, option id, charge,
  finalCharge, destination, item hash and a 30-minute expiry.
- `/api/orders`: when `quoteToken` is present it is verified, and `deliveryCharge`,
  `shippingProvider`, `shippingOption`, `quotedCharge` and `deliveryDest` come from the token;
  a bad or expired token is a 400 that asks the client to re-quote. Without a token (old web
  bundle, Flutter apps) today's behaviour is kept.
- Rate limit: the existing in-memory limiter, per IP.
- The address text is saved to `Order.address`; `Order.city` gets the resolved municipality or
  city name so existing screens keep working.

### 7. The form — `src/components/checkout/DeliveryQuickForm.tsx`

```
Mobile number   [ 98XXXXXXXX ]
Name            [ ............ ]
Address         [ Kalanki, Kathmandu, near Bafal chowk ]   (pin on map)

Choose delivery
( ) Pick & Drop      Rs 120   1-2 days
( ) Hello Service    Rs 100   2-3 days
( ) Pathao           Rs 180   today
```

- Quotes are requested 600 ms after the address stops changing, once phone is valid and the
  address has at least 6 characters.
- "Which area is closest?" appears only when the resolver is not confident.
- An estimated price shows "approx." beside it.
- Saved addresses fill the three fields. The existing address suggestions and map pin stay.
- "Can't find your area?" opens the old `NepalAddressSelector`; its result is turned into
  address text and goes through the same quote.
- Used in `CheckoutClient.tsx`, `MarketCheckout.tsx`, and on the admin order page in place of
  the separate per-partner quote fetches: staff see the same list, the customer's choice is
  preselected, and "Book" calls `assign-delivery` with the saved destination.

### 8. What the customer pays after booking

Today booking overwrites the order's `deliveryCharge`, `total` and `codAmount` with whatever
the admin picked (`assign-delivery/route.ts:170-175, 216-218`), and cancelling a booking sets
`deliveryCharge` to 0, after which the next booking treats the order as free delivery
(`cancel-delivery/route.ts:60-61`, `assign-delivery/route.ts:81`).

New rule: **the customer's delivery charge is fixed when the order is placed.** Booking saves
what the partner charges in `carrierCharge` and leaves `deliveryCharge`, `total` and
`codAmount` alone. Cancelling a booking clears the tracking fields and `carrierCharge` only.
Staff can still change what the customer pays, but as a separate, explicit "Change customer's
delivery charge" action on the order page that recalculates `total` and `codAmount` and
writes a status-log line. Orders booked through the old request format from the staff
Flutter app (`{ type, deliveryCharge }`) keep today's behaviour, since that app is not
changed here.

### 9. Seller packages in a mixed cart

Seller packages are priced from each shop's own terms by `/api/checkout/quote`, which needs a
district. When the cart has seller items and the resolver found no district, the form shows
one extra "District" dropdown (from `nepal-addresses.ts`); the seller quote is called as
today with that district and the resolved or typed place as city. Carts with only house
items never see it. The vendor-selling code is not changed.

## Testing

- Unit: resolver (table of real Nepali addresses), token sign/verify/expiry/tamper,
  `applyDeliveryRules`, Hello Service client and status mapping, Pick & Drop status mapping and
  timestamp parsing, registry `quoteAll` with a failing provider.
- `fake-courier.mjs` gains the Hello Service calls with fixtures taken from the PDF examples.
- `checkout-characterization.mjs` gains: old `coverage` shape unchanged; three-field quote →
  order → book → webhook → status, for each partner.
- `npx tsc --noEmit` and `npm run lint` clean.

## Left to the builder

File layout inside `src/lib/delivery/`, exact scoring numbers in the resolver, the admin rate
table's look, and the order of tasks, provided old `coverage`/`estimate` behaviour is pinned
by a test before it is moved.

## Needed from the owner

- Hello Service API key and secret.
- Whether Pick & Drop should move from the test server to live, and the live URL.

## Appendix: Hello Service request and answer shapes (from the PDF)

Create parcel, `POST /api/service/v1/parcel/store`. Required: `city_id` (int),
`customer_name` (max 191), `service_type` (1 door to door, 2 branch to door, 3 door to
branch), `customer_address` (max 191), `customer_phone` (10 digits, starts 98 or 97),
`parcel_type_id` (int), `shop_id` (int), `cash_collection` (number), `quantity` (int),
`weight` (int, unit not stated), `external_order_id` (unique per merchant). Optional:
`alternate_phone` (same phone rule), `invoice_no`, `note` (max 500), `nearby_landmark`,
`lat`, `long` (strings), `rating` (1-5), `comment` (max 500). Answer:

```json
{ "success": true, "message": "Parcel Created Successfully",
  "data": { "parcel": { "tracking_id": "HS72904279", "delivery_charge": 120, "status": "pending", "cash_collection": 1500 } } }
```

Bulk status answer:

```json
{ "success": true, "message": "Parcel Status",
  "data": { "parcels": [ { "tracking_id": "HS72904279", "status": "picked_up" },
                         { "tracking_id": "HS99999999", "status": null, "message": "Parcel not found" } ] } }
```

Comments answer: `data.comments[]` of `{ "remarks": "...", "created_at": "2026-08-20T10:15:00.000Z" }`,
newest first, staff remarks only. Add comment and set webhook answer `data: []`.

Cities answer: `data.data[]` of `{ id, name, nearby_locations }` and `data.pagination`
`{ current_page, last_page, per_page, total, has_more }`; the `page` query parameter works.
Parcel types and statuses wrap their list in an extra array: `data: [[ ... ]]`.

Errors seen live: HTTP 400 `{ "success": false, "message": "Error", "data": { "api": "Api Key or Api Secret is missing" } }`
and HTTP 404 `{ "success": false, "message": "Contact Hello Service Support" }`.

Webhook posts (no signature; setup sends a test post that must get a 2xx):

```json
{ "event": "parcel.status.updated", "timestamp": "2026-08-21T08:00:00+00:00",
  "parcel": { "tracking_id": "HS72904279", "status": "picked_up", "status_name": "Picked Up", "merchant_order_id": "HS-ORDER-100039" } }
{ "event": "parcel.comment.added", "timestamp": "2026-08-21T08:00:00+00:00",
  "parcel": { "tracking_id": "HS72904279", "comment": "Out for delivery.", "commented_by": "Staff", "merchant_order_id": "HS-ORDER-100039" } }
```

## Owner additions, 2026-12-07 (after the plan)

- **"Deliver to" myself or someone else:** the form asks who receives the parcel. For
  "Someone else" the three fields are the recipient's and the buyer adds their own name and
  mobile, stored in the additive `Order.buyerName` / `Order.buyerPhone`. The courier always
  gets the recipient; order emails go to the buyer; admin shows "Ordered by".
- **Email and news:** the form has an optional email for order updates and, once an email is
  typed, an unticked "Send me news and offers" box. A tick stores the address as a
  newsletter subscriber (existing store if the repo has one, otherwise the additive
  `NewsletterSubscriber`). Nothing is sent by this project.
- **Saved addresses:** a signed-in customer can pick, edit and save addresses from the
  form, on the existing `Address` model and account pages.
- **Staff correct the address:** on the admin order page staff can fix the recipient,
  phone, address, pin and email before a parcel is booked; the old values are kept in the
  order log; the customer's charge does not change (section 8). The vendor panel gets the
  same action in the vendor-selling work.
- **Prefilled form:** signed-in customers get their details filled in; a signed
  `?prefill=` link (made by the WhatsApp assistant project) fills mobile, name and address.
- **Automatic account:** a guest who gives an email gets a passwordless account and a link
  to set a password, without ticking anything. Accounts for customers with only a mobile
  number, and password reset over WhatsApp, are a separate project (customer accounts).
