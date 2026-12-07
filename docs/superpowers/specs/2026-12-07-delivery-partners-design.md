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
  delivery, subsidy, Express) and posts it; `/api/orders` only checks it against a Rs 50 floor.
- The branch the customer was quoted for, the structured address and the parcel size are
  thrown away at order time. Admin booking re-guesses the branch from flattened text.
- Both Flutter apps (`balapasa_app`, `vendor_app`) call `/api/shipping/coverage`,
  `/api/shipping/estimate`, `/api/pathao/estimate` and `assign-delivery` in today's formats.
- Tests are `node:test` `.test.mjs` files run with quoted globs. A fake partner server exists:
  `scripts/vendor/fake-courier.mjs` with fixtures in `scripts/vendor/fixtures/courier/`.

## Goals

1. One partner layer that every route uses; adding a partner means one adapter file plus settings.
2. Hello Service Nepal: quote from two flat rates the owner sets, book, track, label.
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
  or the owner's rate table is marked estimated.
- Breaking a live checkout. The old dropdown address form stays reachable.

## Constraints

- Schema changes are additive and ship with `prisma db push`.
- Next 16: read `node_modules/next/dist/docs/` before writing route or page code (AGENTS.md).
- UI work loads the `ecommerce:ui-ux-pro-max` and `frontend-design:frontend-design` skills.
- Nothing is pushed, merged or deployed without the owner saying so.
- Hello Service real-API calls need the owner's key and secret; until then everything is
  proved against the fake server.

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
  pass after it, apart from the listed fixes.

### 2. Schema (additive)

`Order`: `carrierTrackingId String?`, `carrierCharge Float?`, `quotedCharge Float?`,
`deliveryDest Json?`, `orderSource String?`.
`LogisticsSettings`: `extra Json?`.
New `HsnCity { id Int @id, name String, nearbyLocations String?, inValley Boolean @default(false), isActive Boolean @default(true), syncedAt DateTime }`.

`pathaoOrderId` / `pathaoHash` / `pndOrderId` keep being written exactly as today, so tracking
pages, the apps and the staff bot are unaffected. `carrierTrackingId` is written alongside and
is what new code reads first.

### 3. Pick & Drop fixes

1. Save the quoted branch in `deliveryDest` and book with it; the text re-guess
   (`resolveBranchForAddress`) is used only for orders that have none.
2. Quotes use the real parcel from `aggregateOrderPackage` at checkout and in admin.
3. `calculatePndRates` no longer swallows errors: the fallback table price is returned with
   `estimated: true` and the error text goes into `errors[]`.
4. Webhook: when `webhookSecret` is set, an unsigned or badly signed post gets 401.
   Timestamps `MM-DD-YYYY HH:mm:ss` are read as Nepal time (+05:45).
5. Status mapping checks failed / cancelled / out-for-delivery before the word "deliver".
6. `GET /api/cron/delivery-status` (guarded by `CRON_SECRET`): for orders SHIPPED or booked
   and not finished, with no status log in the last 6 hours, ask the partner and apply the
   result through the same code the webhook uses.
7. Coverage route reads `lat`/`lng` as well as `receiverLat`/`receiverLng`.
8. Remove `dispatch-retry` and its banner. Admin Logistics page uses the real order PATCH
   route. Confirm screen shows the server's COD figure for PARTIAL_COD.
9. `GET /api/admin/logistics` returns secrets masked (last 4 characters).
10. One Kathmandu Valley list in `src/lib/delivery-zone.ts`, imported by the other two places.
    Admin shows a warning when the Pick & Drop base URL is the test server (`app-t.`).
11. Rate cache key includes `baseUrl`.

### 4. Hello Service Nepal

API from the owner's PDF "Hello Service Nepal Pvt Ltd. API Reference". Base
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

**Checked against the live API on 2026-12-07 (read-only calls with the owner's keys).** The
live answers differ from the PDF examples; the live ones win:

- Parcel types: 21 of them (1 Clothing, 10 Electronics & Gadgets, 18 Other Items - Specify
  in Note, 21 Art & Craft, and so on), not the PDF's three. The default parcel type is a
  setting; the list is fetched live.
- Statuses: 27, not six (listed under Status below).
- Shops: `GET /shops` answers **404 "Contact Hello Service Support"** for this merchant
  (ID 665670). Booking needs a `shop_id`, so the owner must ask Hello Service to enable a
  shop for the API. The settings panel also accepts a shop ID typed by hand. Until a shop ID
  exists, Hello Service can quote but its "Book" button is disabled with that explanation.
- Cities: 571, and they are **areas, not districts**. Kathmandu Valley appears as area names
  (`KALANKI`, `BANESHWOR`, and so on); searching "lalitpur" or "bhaktapur" finds nothing and
  "kathmandu" finds only `KATHMANDU OUTSIDE`. `search` matches the name only, not
  `nearby_locations`. The full list is saved as the fixture
  `scripts/delivery/hsn-cities.snapshot.json` (a real snapshot, kept out of the
  invented-only fixtures folder).

- **Client** `src/lib/helloservice.ts`, one function per call, 15 s timeout, throws
  `Error("HSN <call> <status>: <message>")`.
- **Settings**: `LogisticsSettings` row `provider='HELLOSERVICE'` using `apiKey`, `apiSecret`,
  `baseUrl`, `isActive`, `webhookSecret`, and `extra = { shopId, parcelTypeId, serviceType, valleyRate, outsideRate }`.
  Admin panel beside the other partners: key, secret, "Test connection", shop and parcel-type
  pickers filled from their API, service type (default 1, door to door), the two rates,
  "Register webhook" button.
- **Rates** (owner, 2026-12-07): Hello Service charges a flat **Rs 100 inside Kathmandu
  Valley and Rs 150 outside**. These are two editable settings, `valleyRate` (default 100)
  and `outsideRate` (default 150). There is no per-city price table.
- **Cities**: still needed, because booking requires their `city_id`. "Sync cities" in the
  settings panel pages through the cities call and upserts `HsnCity` (never deletes; missing
  ones are set inactive). `inValley` cannot come from district names, because their
  cities are areas. At sync time a city is tagged in-valley when its name matches an area of
  a Pick & Drop branch that is itself in the valley, or a valley municipality or known
  valley place name; everything else is tagged outside. The settings panel lists the cities
  tagged in-valley and has a search to move any city in or out; a manual tag is never
  overwritten by a later sync (`inValleyManual Boolean @default(false)` on `HsnCity`). The
  resolver matches address text against both `name` and `nearby_locations` locally.
- **Quote**: the resolved city's `inValley` picks the rate. No resolved city means no Hello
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
