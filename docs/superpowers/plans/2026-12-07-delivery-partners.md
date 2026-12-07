# Delivery Partners Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One delivery-partner layer, Hello Service Nepal as a third partner, eleven Pick & Drop fixes, and a three-field delivery form (mobile, name, address) with a partner price list at checkout and in admin.

**Architecture:** A `DeliveryProvider` interface and registry in `src/lib/delivery/` wrap the existing `pickndrop.ts` / `pathao.ts` libs and a new `helloservice.ts`. Pure logic (resolver, rules, token, status maps) lives in files with no `@/` alias or Prisma imports so `node --test` can load them; thin "server" files next to them do the database and network work. Old endpoints keep their shapes; a new `/api/shipping/quote` returns signed options that `/api/orders` trusts.

**Tech Stack:** Next 16.2 (read `node_modules/next/dist/docs/` before route/page code), React 19, Prisma 7 + Postgres (`prisma db push`, additive only), `node:test` `.test.mjs` importing `.ts` directly, Tailwind v4.

**Spec:** `docs/superpowers/specs/2026-12-07-delivery-partners-design.md` — read it first; section numbers below refer to it.

## Global Constraints

- Work only in the worktree `ecommerce/.claude/worktrees/delivery-partners`, branch `delivery-partners`. Never push, merge or deploy.
- Schema changes additive; apply locally with `npx prisma db push` (never `--accept-data-loss`).
- Run tests with quoted globs: `node --test "src/**/*.test.mjs" "scripts/**/*.test.mjs" "tools/**/*.test.mjs"`. Baseline: 1691 pass, 0 fail. Every task ends with the full run green, plus `npx tsc --noEmit` showing no new errors in files the task touched.
- Tests never call a real partner API. Fixtures in `scripts/vendor/fixtures/courier/` are invented only (ids say FAKE, no `https://`, no real phone/address); `fake-courier.test.mjs` enforces this and its file count must be updated when fixtures are added.
- Never write the Hello Service key or secret into any file. They live in the `LogisticsSettings` row.
- `coverage`, `estimate`, `assign-delivery` old request/response shapes stay byte-compatible for the Flutter apps; those two quote endpoints never return `HELLOSERVICE`.
- Hello Service rates: `valleyRate` default 75, `outsideRate` default 150 are base prices; the charge is `hsnCharge(base, weightKg)` (kg rounded up, min 1; ≤ 2 kg → base; above → `Math.ceil(base * kg / 2)`; above 25 kg → not offered). Base URL default `https://helloservicenepal.com`. Headers `X-API-KEY`, `X-API-SECRET`.
- Quote token expiry 30 minutes; quote debounce 600 ms; cron looks at orders with no status log in the last 6 hours.
- UI tasks load the `ecommerce:ui-ux-pro-max` and `frontend-design:frontend-design` skills first; `'use client'` components stay leaf nodes; social icons inline SVG; no `.eslintrc.*`.
- Commit after every task; message ends with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## Review Focus

1. Address that matches nothing (e.g. "ghar ko najik") → no crash, zero partner options, form shows "Which area is closest?" or the old selector link. (Task 9, 11)
2. Phone typed as `+977 98XXXXXXXX`, `098…` or with spaces → normalised to 10 digits for quotes and Hello Service booking; anything else refused with a message, never sent to the partner. (Task 6, 11)
3. One partner API times out or returns 500 → the other partners' prices still show within the timeout; the failure is in `errors[]`. (Task 2)
4. Token replay with a changed cart (items added after quoting) → `/api/orders` rejects with "re-quote", never charges the stale price. (Task 10, 12)
5. Hello Service webhook with a status not in the map, or for an unknown tracking ID → 200, logged, order unchanged. (Task 7)

## File Structure

```
src/lib/delivery/
  types.ts            interfaces (spec §1)                         pure
  status.ts           shared forward-only status helpers           pure
  registry.ts         providers, getProvider, quoteAll             server
  adapters/pickndrop.ts  pathao.ts  helloservice.ts               server
  hsn-status.ts       Hello Service status map                     pure
  hsn-valley.ts       tag a city in/out of valley                  pure
  resolve-address.ts  matcher over supplied lists                  pure
  resolve-address-server.ts  loads lists, calls matcher            server
  rules.ts            applyDeliveryRules                           pure
  quote-token.ts      sign / verify                                pure (node:crypto)
  phone.ts            normaliseNepalMobile                         pure
src/lib/helloservice.ts          API client
src/lib/pnd-time.ts              Nepal-time timestamp parse        pure
src/app/api/shipping/quote/route.ts
src/app/api/webhooks/helloservice/[secret]/route.ts
src/app/api/cron/delivery-status/route.ts
src/app/api/admin/logistics/hello-service/{route.ts,cities/route.ts,label/[trackingId]/route.ts}
src/components/checkout/DeliveryQuickForm.tsx
src/components/admin/HelloServiceSettings.tsx
```

---

## Phase A1 — partner layer and Pick & Drop fixes

### Task 1: Pin today's behaviour

**Files:** Modify `scripts/vendor/checkout-characterization.mjs`, `scripts/vendor/checkout-characterization.test.mjs`.

- [ ] Read both files and `scripts/vendor/fake-courier.mjs` to learn how runs are recorded and compared.
- [ ] Add recorded cases for `POST /api/shipping/coverage` (valley address, outside-valley address, address no partner covers) and `POST /api/shipping/estimate`, storing full JSON responses, plus `GET` and `POST` of `assign-delivery` for PICKNDROP and PATHAO and `cancel-delivery`.
- [ ] Run the characterization against the fake server on the untouched code; commit the recorded outputs. These are the "before" that Tasks 3 and 4 must reproduce, apart from the fixes each names.

### Task 2: Types, status helpers, registry

**Files:** Create `src/lib/delivery/types.ts`, `status.ts`, `registry.ts`, `registry.test.mjs`.

**Interfaces — Produces:**
- `types.ts`: `ProviderKey`, `Destination`, `Parcel`, `DeliveryOption`, `DeliveryProvider`, `OrderForBooking`, `BookingChoice` exactly as spec §1. `OrderForBooking = { id, orderCode, name, phone, address, city, lat, lng, codAmount, deliveryNote, deliveryDest: Destination | null, attempt: number, parcel: Parcel }`. `BookingChoice = { optionId?: string; dest?: Destination; charge?: number; notes?: string }`.
- `status.ts`: `type MappedStatus` and `canAdvanceStatus(current, next)` moved here from `pickndrop-webhook.ts` (which re-exports them).
- `registry.ts`: `quoteAllWith(providers: DeliveryProvider[], dest, parcel, opts?: { only?: ProviderKey[]; exclude?: ProviderKey[]; timeoutMs?: number }): Promise<{ options: DeliveryOption[]; errors: string[] }>` (pure, takes the list); `providers`, `getProvider(key)`, `quoteAll(dest, parcel, opts)` (uses the real list; filled in by Tasks 3 and 6).

- [ ] Tests in `registry.test.mjs` with stub providers: inactive provider not asked; a provider that throws contributes `"<LABEL>: <message>"` to `errors` and the others' options still return; a provider slower than `timeoutMs` (default 8000) is reported as timed out; `exclude: ['HELLOSERVICE']` drops it; options sorted by `charge` ascending.
- [ ] Implement; run; commit.

### Task 3: Pick & Drop and Pathao adapters; quote endpoints on the registry

**Files:** Create `src/lib/delivery/adapters/pickndrop.ts`, `adapters/pathao.ts`. Modify `src/lib/pickndrop.ts`, `src/app/api/shipping/coverage/route.ts`, `src/app/api/shipping/estimate/route.ts`, `src/lib/order-package.ts` (read only unless a signature needs exporting).

**Interfaces — Produces:** `pickndropProvider`, `pathaoProvider: DeliveryProvider`. `calculatePndRates` gains a returned `estimated: boolean` per option and an `error?: string`.

- [ ] Fix 3: in `calculatePndRates` replace the empty `catch {}` (about line 310) so the fallback table option is returned with `estimated: true` and the error message is returned alongside. Fix 11: add `baseUrl` to the rate cache key. Unit-test the key builder and fallback flag (extract `pndRateCacheKey(input, baseUrl)` and `fallbackPndOption(zone)` as pure exports if needed).
- [ ] Fix 2: both adapters' `quote` send the `Parcel` dimensions and weight they are given; `coverage` builds a `Parcel` from the request's cart when it has one (`items`), else the current 10×10×10 @ 1 kg default.
- [ ] Fix 7: `coverage` reads `lat`/`lng` when `receiverLat`/`receiverLng` are absent.
- [ ] Re-serve `coverage` and `estimate` through `quoteAll(..., { exclude: ['HELLOSERVICE'] })`, mapping `DeliveryOption` back to each route's existing response type. Keep the `COURIER` Rs 250 and `STORE_PICKUP` Rs 50 fallbacks and the `estimate` route's current lack of an `isActive` check for Pick & Drop.
- [ ] Run Task 1's characterization: identical except (a) `errors[]` now names a Pick & Drop failure, (b) fallback options carry `estimated: true` in `meta`. Update the recorded outputs for those two differences only; commit.

### Task 4: Schema, and booking/cancel on the registry with the fixed-charge rule

**Files:** Modify `prisma/schema.prisma`, `src/app/api/admin/orders/[id]/assign-delivery/route.ts`, `cancel-delivery/route.ts`, `providers/route.ts`, `src/app/api/admin/orders/[id]/route.ts` (cancel branch near 119-127), both adapters. Create `src/app/api/admin/orders/[id]/delivery-charge/route.ts`.

- [ ] Schema (spec §2): `Order.carrierTrackingId String?`, `carrierCharge Float?`, `quotedCharge Float?`, `deliveryDest Json?`; `LogisticsSettings.extra Json?`, `requireSignedWebhook Boolean @default(false)`, `lastWebhookSigned Boolean?`, `lastWebhookHeader String?`, `lastWebhookAt DateTime?`; model `HsnCity` as in the spec (with `inValleyManual`), `@@map("hsn_cities")`. `npx prisma db push`, `npx prisma generate`.
- [ ] Adapters implement `book`, `cancel`, `fetchStatus`, `mapStatus` by calling the existing `createPndOrder` / `cancelPndOrder` / `getPndOrderDetails` and `createParcel` / `cancelParcel` / `getParcel`. Fix 1: Pick & Drop `book` uses `order.deliveryDest.pnd.branch` when present, then `choice.dest`, and only then `resolveBranchForAddress`.
- [ ] `assign-delivery` POST: new-format body `{ provider, optionId?, dest?, notes? }` → spec §8: writes `carrierTrackingId`, `carrierCharge`, tracking columns as today, and does **not** touch `deliveryCharge`, `total`, `codAmount`. Old-format body `{ type, deliveryCharge, ... }` keeps today's behaviour exactly. `MANUAL` and store-rider paths unchanged.
- [ ] `cancel-delivery`: clears tracking fields and `carrierCharge`; no longer zeroes `deliveryCharge`. Shows `manualStep` from the provider when present.
- [ ] `POST /api/admin/orders/[id]/delivery-charge` `{ deliveryCharge: number, reason: string }` (same role as assign-delivery): recalculates `total` and `codAmount` the way `assign-delivery` lines 170-175 do today and writes an `OrderStatusLog` comment.
- [ ] Characterization: old-format cases unchanged except cancel no longer zeroing the charge (update that recorded output). Add new-format cases asserting the customer's charge is untouched. Commit.

### Task 5: Pick & Drop webhook, status and cleanup fixes

**Files:** Create `src/lib/pnd-time.ts`, `pnd-time.test.mjs`, `src/lib/tracking-map.ts`, `tracking-map.test.mjs`. Modify `src/lib/pickndrop-webhook.ts`, `src/app/api/webhooks/pickndrop/route.ts`, `src/lib/tracking.ts`, `src/app/api/admin/logistics/route.ts`, `src/app/(admin)/admin/logistics/page.tsx`, `src/app/(admin)/admin/orders/[id]/page.tsx`, `src/app/(admin)/admin/settings/page.tsx`. Delete `src/app/api/admin/orders/[id]/dispatch-retry/`.

- [ ] Fix 4a: `parsePndTimestamp(s: string): Date | null` — `'12-07-2026 16:20:00'` → `2026-12-07T10:35:00.000Z` (Nepal is +05:45); ISO strings pass through; garbage → `null`. Use it at `pickndrop-webhook.ts:273`.
- [ ] Fix 4b: webhook route records `lastWebhookSigned`, `lastWebhookHeader`, `lastWebhookAt`; signature present but wrong → 401 always; unsigned → 401 only when `requireSignedWebhook`. Settings page: the switch (off by default) and a line "Last webhook: signed with <header> / unsigned, <time>".
- [ ] Fix 5: move `mapPndStatus` / `mapPathaoStatus` into pure `tracking-map.ts`; check order is failed/cancel/return → out for delivery → delivered. Tests: `'out_for_delivery'` is not Delivered; `'delivery_failed_and_cancelled'` is failed; `'Delivered'` is Delivered; `'package_pickup_success'` is the picked-up stage.
- [ ] Fix 8: remove `dispatch-retry` route and the banner at `admin/orders/[id]/page.tsx` (~122, 1081-1086); `admin/logistics/page.tsx:64` uses `PATCH /api/admin/orders/[id]`; confirm screen (~399-416) shows COD from the server's order data for PARTIAL_COD.
- [ ] Fix 9: `GET /api/admin/logistics` returns `apiSecret`, `clientSecret`, `webhookSecret` as `'••••' + last4`; PATCH ignores a value that still starts with `••••`. Check the settings page still saves without wiping secrets.
- [ ] Fix 10 (warning only): settings page shows "Pick & Drop is pointed at the TEST server" when base URL host starts with `app-t.`.
- [ ] Full test run; commit.

## Phase A2 — Hello Service Nepal

### Task 6: Client, fake server, adapter, settings

**Files:** Create `src/lib/helloservice.ts`, `src/lib/delivery/phone.ts`, `phone.test.mjs`, `hsn-valley.ts`, `hsn-valley.test.mjs`, `adapters/helloservice.ts`, `src/app/api/admin/logistics/hello-service/route.ts`, `cities/route.ts`, `label/[trackingId]/route.ts`, `src/components/admin/HelloServiceSettings.tsx`, fixtures `scripts/vendor/fixtures/courier/hsn-*.json`. Modify `scripts/vendor/fake-courier.mjs`, `fake-courier.test.mjs`, `src/lib/logistics-config.ts`, `registry.ts`, settings page.

**Interfaces — Produces:**
- `phone.ts`: `normaliseNepalMobile(input: string): string | null` — strips spaces, dashes, `+977`, leading `977` or `0`; returns 10 digits starting `98` or `97`, else `null`.
- `helloservice.ts`: `hsnGetCities(cfg, page): Promise<{ cities: HsnCityRow[]; hasMore: boolean }>`, `hsnGetShops(cfg)`, `hsnGetParcelTypes(cfg)`, `hsnCreateParcel(cfg, body): Promise<{ trackingId: string; deliveryCharge: number; status: string }>`, `hsnBulkStatus(cfg, ids): Promise<Record<string, string | null>>`, `hsnGetComments(cfg, id)`, `hsnAddComment(cfg, id, remarks)`, `hsnSetWebhook(cfg, url | null)`, `hsnFetchLabelHtml(cfg, id)`. `cfg = { baseUrl, apiKey, apiSecret }`. 15 s timeout; errors `Error("HSN <call> <status>: <message>")`; unwraps the `data: [[...]]` double array.
- `logistics-config.ts`: `getHelloServiceConfig(shopId: string | null): Promise<{ isActive, baseUrl, apiKey, apiSecret, webhookSecret, shopId: number | null, parcelTypeId: number | null, serviceType: 1|2|3, valleyRate: number, outsideRate: number, etaText: string }>` (30 s cache like the others; defaults 75 / 150 / service type 1 / `'2-4 days'`), `invalidateHsnCache()`.
- `hsn-valley.ts`: `tagInValley(city: { id: number; name: string; nearbyLocations: string | null }, valleyNames: Set<string>, districtById: Record<number, string>): boolean` — when `districtById[city.id]` exists, true exactly when it is `KATHMANDU`, `LALITPUR` or `BHAKTAPUR`; otherwise true when the normalised name is in `valleyNames`; `nearby_locations` is not used for tagging (too noisy).

- [ ] Per-shop accounts (spec §4 "Accounts are per shop"): add model `ShopCourierAccount` exactly as the spec gives it (`@@map("shop_courier_accounts")`), `npx prisma db push`. `getHelloServiceConfig(null)` reads the house `LogisticsSettings` row; `getHelloServiceConfig(shopId)` reads that shop's active `ShopCourierAccount` (`extra` holds `shopId`, `parcelTypeId`, `serviceType`) and returns `isActive: false` when there is none — never the house account. Rates and ETA text always come from the house row. Cache per shop key. `OrderForBooking` gains `shopId: string | null` (add it in `types.ts`); the adapter's `quote` takes the shop from `parcel.shopId ?? null` (add `shopId?: string | null` to `Parcel`), and `book`/`cancel`/`fetchStatus` resolve the account from the order's shop (`fetchStatus(trackingIds, ctx?: { shopId: string | null })`). Admin API and `HelloServiceSettings.tsx` take an optional `shopId` so the owner can enter a vendor shop's account from that shop's admin page; without it they edit the house account. Unit-test the pure chooser `pickHsnAccount(houseRow, shopAccount, shopId)`: house for null; shop's own when active; inactive result for a vendor shop with none or an inactive one.
- [ ] Create `src/data/hsn-districts.ts` exporting `HSN_CITY_DISTRICT: Record<number, string>` generated from `scripts/delivery/hsn-rates.snapshot.json` (`cities[].id` → `cities[].district`, 571 entries; write the generator as `scripts/delivery/gen-hsn-districts.mjs` and commit its output). The sync passes it to `tagInValley`. Test: id 1175 (KALANKI) and 1420 (SURYABINAYAK, Bhaktapur) → true; 1340 (POKHARA) and 1076 (DULLU, Dailekh) → false; an unknown id falls back to the name set. The house shop ID to show as the placeholder in the settings panel is 279.
- [ ] Create `src/lib/delivery/hsn-charge.ts`: `hsnCharge(base: number, weightKg: number): number | null` and `hsn-charge.test.mjs`: `(75, 0.3)` → 75; `(75, 2)` → 75; `(75, 2.1)` → 113; `(75, 5)` → 188; `(150, 3)` → 225; `(150, 10)` → 750; `(150, 25)` → 1875; `(150, 25.5)` → null; `(75, 0)` → 75.
- [ ] Fake server: add the ten Hello Service routes under `/api/service/v1/...` with invented fixtures shaped like the spec appendix (tracking ids `HSFAKE0001`…, cities `FAKE-KALANKI` id 9001 and `FAKE-POKHARA` id 9002, shops answering 404 `Contact Hello Service Support` when header `X-FAKE-NOSHOP: 1` is set). Update the fixture count assertion.
- [ ] Tests: `phone.test.mjs` (the Review Focus 2 inputs: `'+977 9812345678'`, `'09812345678'`, `'98-1234-5678'` → `'9812345678'`; `'9612345678'`, `'12345'` → `null`); `hsn-valley.test.mjs`; client tests against the fake (cities paging until `hasMore` false, double-array unwrap, 404 becomes a thrown `HSN shops 404: Contact Hello Service Support`).
- [ ] Adapter `helloserviceProvider`: `quote` → no option when `dest.hsn` is missing; else one option `{ id: 'HELLOSERVICE:door', name: 'Hello Service', charge: hsnCharge(inValley ? valleyRate : outsideRate, parcel.weightKg) (no option when it returns null), eta: etaText, estimated: false, meta: { cityId } }` where `inValley` is the `HsnCity.inValley` of `dest.hsn.cityId`. `book` → refuses with a clear `Error` before any call when `shopId` is null ("Hello Service has not enabled a shop for the API; contact Hello Service Support"), when `normaliseNepalMobile(order.phone)` is null, or `dest.hsn` missing; body per spec §4 (`external_order_id` = `orderCode` or `orderCode-<attempt>` for attempt ≥ 2; `weight` = `Math.max(1, Math.ceil(weightKg))`; address sliced to 191; `nearby_landmark` omitted). `cancel` → `hsnAddComment(..., 'Merchant requests cancellation')`, returns `{ ok: true, manualStep: 'Call Hello Service or cancel in their panel' }`. `fetchStatus` → `hsnBulkStatus`. Register it in `registry.ts`.
- [ ] Admin API (MANAGER role, same guard as `/api/admin/logistics`): GET/PATCH settings (secret masked as in Task 5), `POST ?action=test` (calls parcel types), `POST ?action=sync-cities` (pages all cities, upserts `HsnCity`, sets `inValley` via `tagInValley` unless `inValleyManual`, marks unseen ones inactive, returns counts), `GET cities?search=&inValley=` and `PATCH cities` `{ id, inValley }` (sets `inValleyManual: true`), label proxy returning the partner's HTML. `valleyNames` for tagging = areas of Pick & Drop branches whose `branch_name`/`name` passes `isKtmValley`, plus `nepal-addresses.ts` municipalities of Kathmandu, Lalitpur, Bhaktapur.
- [ ] `HelloServiceSettings.tsx` in the settings page beside the other partners: key, secret, base URL, Test connection, shop picker (falls back to a typed shop ID with the 404 message shown), parcel type picker, service type, two rates, ETA text, Sync cities with counts, the in-valley city list with search and a toggle, Register webhook.
- [ ] Full run; commit.

### Task 16: Per-shop Pick & Drop accounts (runs after Task 6, before Task 7)

**Files:** Modify `src/lib/logistics-config.ts`, `src/lib/pickndrop.ts`, `src/lib/delivery/adapters/pickndrop.ts`, `src/app/api/webhooks/pickndrop/route.ts`, `src/app/api/admin/logistics/route.ts`, the admin shop page that hosts `HelloServiceSettings` for a shop. Create `src/components/admin/ShopPickndropAccount.tsx`, `src/lib/delivery/pick-account.ts`, `pick-account.test.mjs`.

**Interfaces:**
- Consumes: `ShopCourierAccount` (Task 6), `pickHsnAccount` (Task 6).
- Produces: `pickCourierAccount<T>(house: T | null, shopAccount: T | null, shopId: string | null): T | null` in `pick-account.ts` (the Task 6 chooser generalised; `pickHsnAccount` becomes a call to it). `getPicknDropConfig(shopId?: string | null): Promise<PicknDropConfig>` — house row when `shopId` is null or omitted; the shop's active `ShopCourierAccount` (`provider='PICKNDROP'`, `extra.pickupBranch/pickupArea/pickupLocation`, limits fall back to the house row's) for a vendor shop; `isActive: false` when that shop has none. `PicknDropConfig` gains `accountKey: string` (`'house'` or the shop id).

- [ ] `pick-account.test.mjs`: house for null shop; shop's own when active; `null` for a vendor shop with none or inactive; never the house account for a vendor shop.
- [ ] Every exported function in `pickndrop.ts` that calls `getPicknDropConfig()` (`getBranches`, `getDeliveryRate`, `calculatePndRates`, `createPndOrder`, `cancelPndOrder`, `getPndOrderDetails`, `getBusinessAddresses`) takes a trailing optional `shopId?: string | null` and passes it through; existing callers that omit it behave exactly as before. The branch cache and rate cache are keyed by `accountKey` (plus `baseUrl`, from Task 3). Unit-test the cache key builders: two accounts with the same route produce different keys.
- [ ] Adapter: `quote` uses `parcel.shopId`, `book`/`cancel`/`fetchStatus` use the order's `shopId`; a vendor shop without an account yields no option and a clear booking error ("This shop has no Pick & Drop account").
- [ ] Webhook: after finding the order by tracking ID, verify the signature against that order's account secret (house secret for house orders); the Task 5 signed/unsigned record is written on the matching account (add the four `lastWebhook*` / `requireSignedWebhook` fields to `ShopCourierAccount`, additive).
- [ ] Admin: `ShopPickndropAccount.tsx` on the shop's admin page (key, secret, base URL, pickup branch/area/location with "Fetch from Pick & Drop" using the existing `fetchBusinessAddressesWithCreds` / `fetchBranchesWithCreds`, active switch); API under `/api/admin/logistics?shopId=` with secrets masked as in Task 5.
- [ ] Characterization: house Pick & Drop cases unchanged. Full run; commit.

### Task 7: Hello Service status, webhook, cron

**Files:** Create `src/lib/delivery/hsn-status.ts`, `hsn-status.test.mjs`, `src/lib/delivery/apply-status.ts`, `src/app/api/webhooks/helloservice/[secret]/route.ts`, `src/app/api/cron/delivery-status/route.ts`. Modify `src/lib/pickndrop-webhook.ts`, `src/lib/tracking.ts`, `tracking-shared.ts`.

**Interfaces — Produces:**
- `hsn-status.ts`: `mapHsnStatus(raw: string): { stage: 'SHIPPED' | 'DELIVERED' | null; flag: boolean; label: string }` with the exact four groups of spec §4; unknown → `{ stage: null, flag: true, label: raw }`.
- `apply-status.ts`: `applyCarrierStatus(args: { orderId: string; source: 'PICKNDROP' | 'HELLOSERVICE'; rawStatus: string; stage: MappedStatus | null; flag?: boolean; comment?: string; at?: Date; payload?: unknown }): Promise<{ changed: boolean }>` — the order-updating half of `processPndWebhookEvent` (status log, forward-only advance, COD paid on DELIVERED, stock restore on CANCELLED, emails/push) extracted so both partners share it; `processPndWebhookEvent` calls it and behaves as before.

- [ ] `hsn-status.test.mjs`: every one of the 27 live statuses lands in the group the spec lists; `'delivered'` → DELIVERED; `'returned'` → `stage null, flag true`; `'something_new'` → flagged.
- [ ] Webhook route: the `[secret]` is matched against the house row's `webhookSecret` and every `ShopCourierAccount.webhookSecret`, which also tells the handler which account to call back with; no match → 404; `parcel.status.updated` → look up the order by `carrierTrackingId`, call `hsnBulkStatus` for that id and apply **its** answer via `applyCarrierStatus`; unknown tracking id or unmapped status → 200 and a log line only (Review Focus 5); `parcel.comment.added` → status-log comment; the partner's setup test post (any other body) → 200. "Register webhook" in Task 6 generates `webhookSecret` if empty and calls `hsnSetWebhook(STORE_URL + '/api/webhooks/helloservice/' + secret)`.
- [ ] Characterization case: book Hello Service on the fake, post a status webhook, order becomes SHIPPED then DELIVERED with COD paid; a `returned` post leaves status alone and adds a flagged log.
- [ ] Cron route (`Authorization: Bearer CRON_SECRET`, same check as existing cron routes — find one with `grep -rn CRON_SECRET src/app/api`): orders with `carrierTrackingId`, status in CONFIRMED/PROCESSING/SHIPPED, `shippingProvider` PICKNDROP or HELLOSERVICE, no `OrderStatusLog` in 6 h; batch Hello Service ids 50 per `bulk-status` call; apply via `applyCarrierStatus`. **Pick & Drop polled mapping:** first run `getPndOrderDetails` for three existing local orders against the configured server, save the raw answers under the scratchpad (not the repo), and write `mapPndPolledStatus` in `tracking-map.ts` from the strings actually seen, with a test per string; unmapped → log only. If no real answer can be obtained, ship the cron for Hello Service only and say so in the task report.
- [ ] `tracking.ts` / `tracking-shared.ts`: `CarrierStatus.provider` gains `'HELLOSERVICE'`; `fetchCarrierStatus` goes through `getProvider(...).fetchStatus/mapStatus`, reading `carrierTrackingId` first, then the old columns.
- [ ] Full run; commit.

- [ ] Controller addition (2026-12-07, from Pick & Drop's live dashboard and public webhook doc): their webhook form has a "Webhook Secret" but the doc does not say how it is sent (which header, plain or HMAC). In the Pick & Drop webhook route, besides the fix to record whether the signature verified, also store the NAMES (never values) of all request headers that are not standard HTTP/proxy headers (drop host, content-*, accept*, user-agent, connection, x-forwarded-*, x-real-ip, cf-*, cdn-*, via, traceparent and similar) into `lastWebhookHeader` as a comma-separated list, max 300 chars, so the owner can see in settings how the secret arrives. Also accept a plain shared secret: when a header named `x-webhook-secret`, `x-pickndrop-secret`, `webhook-secret` or `x-api-secret` is present, compare its value to the stored secret in constant time and treat a match as verified. Unit-test the pure header filter and the verifier (HMAC hex, `sha256=` prefix, plain secret, wrong value). The doc's payload and its 26 statuses already match `PND_STATUS_MAP` and `parsePndTimestamp` ("MM-DD-YYYY HH:mm:ss"); no change there.

### Task 8: Hello Service on the admin order page

**Files:** Modify `src/app/(admin)/admin/orders/[id]/page.tsx`, `providers/route.ts`.

- [ ] `providers` route reports Hello Service (active, has shop ID, in-valley/outside rate for the order's destination).
- [ ] Add a Hello Service tab like the Pick & Drop one: resolved city with a searchable override (from `cities` API), the rate, note, Book (disabled with the shop message when no shop ID). After booking: tracking id, charge returned vs quoted (highlight a difference), Print label (opens the proxy route in a new tab), partner comments, Cancel showing the manual step.
- [ ] Manual check in `npm run dev` against the fake server (point `baseUrl` at it as `checkout-characterization.mjs` does). Commit.

## Phase A3 — three-field form

### Task 17: Pick & Drop "Request pickup" (owner, 2026-12-07; runs after Task 8)

**Files:** Create `src/lib/delivery/pickup.ts`, `src/lib/delivery/pickup-rules.ts`, `pickup-rules.test.mjs`, `src/app/api/admin/logistics/pickup-request/route.ts`, `src/components/admin/RequestPickupButton.tsx`, fixture `scripts/vendor/fixtures/courier/pnd-pickup-notification.json`. Modify `src/lib/pickndrop.ts`, `scripts/vendor/fake-courier.mjs`, `fake-courier.test.mjs`, the admin orders list page.

**Interfaces — Produces (the WhatsApp assistant project reuses `requestPickup`):**
- `pickndrop.ts`: `pndRequestPickup(vendorAddress: string, shopId?: string | null): Promise<{ ok: boolean; message: string }>` — `POST {baseUrl}/api/v2/method/logi360.api.pickup_notification`, body `{ vendor_address }`, same auth header; request and response shape in `docs/reference/pickndrop-api/create-pickup-request-20060155e0.md`. Errors throw `Error("PnD pickup <status>: <message>")`.
- `pickup-rules.ts` (pure): `pickupDecision(v: { waitingCount: number; lastRequestedAt: Date | null; now: Date; force: boolean }): { allow: boolean; reason?: 'nothing-waiting' | 'recently-requested' }` — refuses when no parcel is waiting; refuses a repeat within 30 minutes unless `force`.
- `pickup.ts`: `requestPickup(v: { shopId: string | null; force?: boolean; actor: string }): Promise<{ ok: boolean; message: string; waitingCount: number }>` — counts orders of that shop (house when null) booked with Pick & Drop (`shippingProvider='PICKNDROP'`, `carrierTrackingId` or `pndOrderId` set) still CONFIRMED or PROCESSING; applies `pickupDecision`; takes `vendor_address` from the account's first business address (`business_address` call already in `pickndrop.ts`); calls `pndRequestPickup`; stores `lastPickupRequestAt` and `lastPickupRequestBy` in the account's `extra` (house `LogisticsSettings.extra`, or the shop's `ShopCourierAccount.extra`).

- [ ] Tests first: `pickup-rules.test.mjs` — nothing waiting → refused `nothing-waiting`; 3 waiting, never requested → allowed; requested 10 minutes ago → refused `recently-requested`; same with `force` → allowed; requested 31 minutes ago → allowed.
- [ ] Fake courier: the pickup route with an invented fixture; update the fixture count assertion. Client test against the fake (success, and a 4xx becomes the thrown error).
- [ ] Route `POST /api/admin/logistics/pickup-request` `{ shopId?, force? }` (ADMIN guard, as the middleware requires for `/api/admin/logistics/*`; controller ruling in Task 18) → `requestPickup`; `GET` returns `{ waitingCount, lastRequestedAt }`.
- [ ] `RequestPickupButton` on the admin orders list beside the existing bulk actions: "Request pickup (N waiting)", disabled at 0, a confirm step naming the pickup address, shows the partner's answer, and on `recently-requested` offers "Request again anyway". No pickup is requested on booking; it is always this explicit action.
- [ ] Full run; commit. No call to the real Pick & Drop server.

### Task 9: Address resolver

**Files:** Create `src/lib/delivery/resolve-address.ts`, `resolve-address.test.mjs`, `resolve-address-server.ts`.

**Interfaces — Produces:**
- `resolveAddressWith(lists: { provinces: Province[]; pndBranches: PndBranchLite[]; hsnCities: { id: number; name: string; nearbyLocations: string | null; inValley: boolean }[] }, text: string, hint?: { inValley?: boolean; extraTokens?: string[]; pick?: string }): { dest: Destination; confident: boolean; candidates: { id: string; label: string; dest: Destination }[] }`
- `resolveAddress(text, pin?: { lat: number; lng: number }, pick?: string)` in the server file: loads branches (`getBranches`), active `HsnCity` rows (60 s memory cache), `NEPAL_PROVINCES`; a pin sets `inValley` via `isInValleyCoords` and adds `geocodeReverse` place names as `extraTokens` (failure of the geocoder is ignored).

- [ ] Tests, using the real snapshot `scripts/delivery/hsn-cities.snapshot.json` and the Pick & Drop branch fixture: `'Kalanki, Kathmandu, near Bafal chowk'` → `hsn.cityName 'KALANKI'`, `inValley true`, confident; `'New Baneshwor'` → `BANESHWOR` (matched through nearby locations); `'Lakeside Pokhara'` → `POKHARA`, not `PUMDI POKHARA`, `inValley false`; `'ghar ko najik'` → no `hsn`, no `pnd`, not confident, `candidates` empty, no throw; `'Pokhara'` and `'pokhara '` and `'POKHARA,'` equal; empty string and a 2,000-character string do not throw; `hint.pick` selects that candidate.
- [ ] Implement: normalise with `normPnd`; tokens = words and adjacent word pairs; score exact city-name match above nearby-location match above municipality/district match; `confident` when the top score beats the second by a clear margin or only one matches; up to 5 candidates otherwise. Pick & Drop part through `matchBranchForAddress`.
- [ ] Commit.

### Task 10: Delivery rules and quote token

**Files:** Create `src/lib/delivery/rules.ts`, `rules.test.mjs`, `quote-token.ts`, `quote-token.test.mjs`. Read `CheckoutClient.tsx:485-528`, `src/lib/delivery-floor.ts`, `src/app/api/orders/route.ts:134-179`.

**Interfaces — Produces:**
- `applyDeliveryRules(i: { baseCharge: number; subtotal: number; deliveryMode: string; freeThreshold: number | null; items: { lineTotal: number; freeDelivery: boolean }[]; subsidy: number; express: boolean; expressEligible: boolean }): { finalCharge: number; free: boolean; reason: string | null }`
- `signQuote(payload: QuotePayload, secret: string, now?: number): string` and `verifyQuote(token: string, secret: string, now?: number): { ok: true; payload: QuotePayload } | { ok: false; reason: 'bad' | 'expired' }`, `QuotePayload = { provider: string; optionId: string; name: string; charge: number; finalCharge: number; dest: Destination; itemsHash: string; exp: number }`, `hashItems(items: { productId: string; variantId?: string | null; quantity: number }[]): string` (order-independent). HMAC-SHA256, base64url, `timingSafeEqual`.

- [ ] `rules.test.mjs`: write the cases by working the current browser code by hand for: FREE mode; subtotal over threshold; all items free-delivery; mixed cart (prorated share — copy the exact formula from `CheckoutClient.tsx`); subsidy larger than the charge (never negative); Express eligible (flat `EXPRESS_FEE` 150) and not eligible.
- [ ] `quote-token.test.mjs`: round trip; any changed character → `bad`; `now` past `exp` → `expired`; `hashItems` equal for reordered items and different when a quantity changes.
- [ ] Implement; commit.

### Task 11: Quote endpoint

**Files:** Create `src/app/api/shipping/quote/route.ts`. Modify `scripts/vendor/checkout-characterization.mjs` (+ test).

- [ ] `POST` body and answer per spec §6. Steps: rate-limit per IP with `src/lib/rate-limit.ts`; `normaliseNepalMobile(phone)` else 400 `{ error: 'Enter a 10-digit mobile number starting 98 or 97' }`; address under 6 characters → 400; load items from the DB (unknown or inactive product → 400), build `Parcel` with `aggregateOrderPackage` (`src/lib/order-package.ts`) and the subtotal; `resolveAddress`; `quoteAll`; for each option `applyDeliveryRules` then `signQuote` (secret = HMAC of `JWT_SECRET` with the label `'delivery-quote'`). No confident match and no candidates → `{ options: [], needsArea: [] }` with the same `COURIER` / `STORE_PICKUP` fallbacks `coverage` gives.
- [ ] Characterization cases on the fake: valley address returns three partners sorted by price with tokens; outside valley returns Pick & Drop + Hello Service at 150; nonsense address returns no partner option and does not 500; Pick & Drop down (fake returns 500) still returns the others with an `errors` entry.
- [ ] Commit.

### Task 12: `/api/orders` accepts the token

**Files:** Modify `src/app/api/orders/route.ts`.

- [ ] When the body has `quoteToken`: `verifyQuote`; `expired`/`bad` → 400 `{ error: 'Delivery price expired, please choose delivery again', code: 'REQUOTE' }`; `hashItems(body.items) !== payload.itemsHash` → same 400 (Review Focus 4). Then take `deliveryCharge = payload.finalCharge`, `shippingProvider`, `shippingOption = payload.name`, and save `quotedCharge = payload.charge`, `deliveryDest = payload.dest`; skip the browser-charge floor path but still run `minimumDeliveryCharge` as an assertion (log, do not reject, if it disagrees). `Order.city` = `dest.municipality ?? dest.hsn?.cityName ?? dest.pnd?.branch ?? ''`; `Order.address` = the typed text.
- [ ] No token → the existing code path, untouched (diff should show the new branch only).
- [ ] Characterization: order with a valid token stores those four fields; a tampered token and a token used with an extra item are refused with `REQUOTE`; an old-format order still succeeds. Commit.

### Task 13: `DeliveryQuickForm` and checkout

**Files:** Create `src/components/checkout/DeliveryQuickForm.tsx`. Modify `src/app/(shop)/checkout/CheckoutClient.tsx`, `src/components/market/MarketCheckout.tsx`.

**Interfaces — Produces:** `<DeliveryQuickForm items={...} initial={{ phone, name, address, lat, lng }} needsDistrict={boolean} onChange={(v: { phone, name, address, lat?, lng?, district?, option: QuotedOption | null, quoteToken: string | null }) => void} />`.

- [ ] Load the two UI skills. Build the form per spec §7: three inputs (mobile first), existing address suggestions and `MapPicker`, `SavedAddressPicker` filling the fields, partner list as radio cards with price and ETA and "approx." for `estimated`, the "Which area is closest?" chips when `needsArea` is non-empty (re-quotes with `pick`), an inline message when there are no options, "Can't find your area?" opening `NepalAddressSelector` whose result becomes address text, and the "District" dropdown only when `needsDistrict` (spec §9: cart has seller items and the resolver gave no district). Quote 600 ms after the last change once phone is valid and address ≥ 6 characters; cancel in-flight requests; on a `REQUOTE` error from the order call, re-quote and ask the customer to pick again.
- [ ] `CheckoutClient.tsx`: replace the address block and the delivery-option block with the form; remove the client-side charge maths at 485-528 in favour of `option.finalCharge`; post `quoteToken` to `/api/orders`; keep sending `name`, `phone`, `address`, `lat`, `lng`, `deliveryNote`; seller-package quote call keeps its current arguments, using the resolved or chosen district. Delete the dead branch-picker state (`handleBranchPick`, `clearBranch`, `branchOpen`, unused `rankBranches` import). Same wiring in `MarketCheckout.tsx`.
- [ ] Check by hand in `npm run dev`, both themes, phone width and desktop: valley address, outside-valley address, nonsense address, saved address, old selector link, a mixed cart with a seller item, Express. Use the `run` skill or `/browse` for screenshots. `npm run lint`. Commit.

- [ ] Controller addition (owner, 2026-12-07) — recipient, email, saved addresses:
  - The name field is labelled "Deliver to" (the person receiving the parcel; it may differ from the account holder). It still posts as `name`.
  - An optional "Email" field below the three (prefilled from the signed-in account), helper text "For order updates". When an email is typed, a checkbox "Send me news and offers" appears, unchecked by default. Post `email` (the orders route already takes it) and `newsOptIn: boolean`.
  - Server side of `newsOptIn`: first look for an existing newsletter or marketing opt-in store in the repo and use it; if there is none, add the additive model `NewsletterSubscriber { id String @id @default(cuid()), email String @unique, userId String?, source String, createdAt DateTime @default(now()), unsubscribedAt DateTime? }` (`@@map("newsletter_subscribers")`, `npx prisma db push`) and a pure `normaliseEmail(input): string | null` (trim, lower-case, one `@`, a dot in the domain, max 254) with tests. In `/api/orders`, after the order is created, when `newsOptIn === true` and the email normalises, upsert the subscriber with `source: 'checkout'` and clear `unsubscribedAt`; a failure here is logged and never fails the order. No newsletter is sent by this task.
  - Saved addresses (signed-in customers), using the existing `Address` model, `/account/addresses` API and `AddressDialog`: `SavedAddressPicker` fills phone, name ("Deliver to"), address text and pin; each saved address has an "Edit" action opening `AddressDialog`, and a saved edit re-fills and re-quotes. A "Save this address" checkbox (with the existing label choices, if the model has them) saves the typed address after a successful order, storing the resolver's district and municipality when it gave them; additive columns only if the model cannot hold free address text. Guests get no account storage; do not add a new device-storage scheme if one does not exist.
  - Hand check adds: order with an email and the news box ticked creates one subscriber row and a second order does not duplicate it; save a new address, see it on `/account/addresses`, edit it from checkout.

- [ ] Controller addition 2 (owner, 2026-12-07) — "Deliver to" is myself or someone else:
  - Above the fields, a two-way choice "Deliver to: Myself / Someone else", default Myself.
  - Myself: the three fields as designed (mobile, name, address); for a signed-in customer the name and mobile are prefilled from the account.
  - Someone else: the fields become the recipient's ("Their mobile number", "Their name", "Their address"), nothing is prefilled from the account, and two more fields appear for the person ordering: "Your name" and "Your mobile number" (prefilled from the account when signed in; the mobile is required and validated with `normaliseNepalMobile`, so the shop can reach the buyer).
  - The order's `name`, `phone`, `address` are always the recipient's, which is what the courier gets. The buyer is stored in two additive columns, `Order.buyerName String?` and `Order.buyerPhone String?` (`npx prisma db push`), sent as `buyerName` and `buyerPhone` and left null for Myself. `/api/orders` accepts and saves them on both the token path and the old path; nothing else about order creation changes.
  - Order emails keep going to the email on the form (the buyer's). The admin order page shows an "Ordered by" line with the buyer's name and mobile when they are set (add it in this task; one line beside the customer block).
  - A saved address chosen under "Someone else" fills the recipient fields; "Save this address" stores the recipient's name and mobile with it, as the address book already does per address.
  - Hand check adds: order for someone else as a guest and as a signed-in customer; the courier request on the fake carries the recipient's name and mobile; the admin page shows "Ordered by".

- [ ] Controller addition 3 (owner, 2026-12-07) — prefilled form and automatic account:
  - Prefill link: create pure `src/lib/delivery/prefill-token.ts` with `signPrefill(v: { phone: string; name?: string; address?: string; lat?: number; lng?: number }, secret: string, now: Date): string` and `verifyPrefill(token: string, secret: string, now: Date): { phone, name?, address?, lat?, lng? } | null` (HMAC like the quote token, valid 7 days, tampered or expired gives null) and `prefill-token.test.mjs`. The checkout page (server component) reads `?prefill=<token>`, verifies it with `quoteSecret()`-style derivation using the label 'delivery-prefill', and passes the values as the form's `initial`. A signed-in customer's own account values win over the link's name; the link's phone and address are used when the fields would otherwise be empty. An invalid token is ignored silently. This task only reads the link; the WhatsApp assistant project creates such links.
  - Automatic account: today `/api/orders` creates a passwordless account with a claim link only when the guest ticks `createAccount` and gives an email. Change the condition so that a guest order with a valid email always does it (no tick needed; the checkbox goes away from the new form and one line under the email field says "We'll create an account for you so you can track this order — set your password from the link we email you"). Everything inside that block stays as it is (no account when the email already has one; failure never fails the order). Check that the claim link reaches the customer in the order email or its own email as it does today, and say in the report which. Guests who give no email get no account in this task: the profile model requires an email, and accounts by mobile number are a separate project.

### Task 14: Admin order page uses the same list

**Files:** Modify `src/app/(admin)/admin/orders/[id]/page.tsx`, `assign-delivery/route.ts` (GET).

- [ ] `GET assign-delivery?all=1` returns `quoteAll` for the order's saved `deliveryDest` (or `resolveAddress(order.address + ', ' + order.city, pin)` when none), with the real parcel.
- [ ] Order page: a "Delivery" panel showing the phone, name, address (editable, re-resolves), the partner list with the customer's choice preselected and marked "customer chose", and one Book button calling the new-format POST. The per-partner tabs stay for overrides (branch, city, store rider, manual). Remove the `setTimeout(…, 800)` quick-assign race (~353, 368) by awaiting the quote before booking. Add the "Change customer's delivery charge" action wired to Task 4's route.
- [ ] Hand check: order placed through the new form books Pick & Drop to the quoted branch and Hello Service to the quoted city with one click each (fake server). Commit.

- [ ] Controller addition (owner, 2026-12-07) — staff can correct the delivery details:
  - The "Delivery" panel's phone, "Deliver to" name, address, pin and customer email are editable and have a "Save corrected address" action: new route `PATCH /api/admin/orders/[id]/delivery-address` `{ name, phone, address, lat?, lng?, email?, pick? }` (same role guard as the order PATCH). It validates the phone with `normaliseNepalMobile`, re-resolves with `resolveAddress`, saves name, phone, address, pin, email and the new `deliveryDest`, and writes an `OrderStatusLog` row (source `ADMIN`, no status change) whose comment holds the previous name, phone and address and who changed it.
  - Refused with a clear message while a parcel is booked with a partner (cancel the booking first), and for DELIVERED or CANCELLED orders.
  - The customer's delivery charge does not change (spec §8). After saving, the panel shows the new quote list beside the charge the customer paid and, when they differ, points at the "Change customer's delivery charge" action.
  - Keep the rule itself pure and tested: `canCorrectAddress(order: { status, carrierTrackingId, pathaoOrderId, pndOrderId }): { ok: boolean; reason?: 'booked' | 'finished' }` in `src/lib/delivery/address-correction.ts` with `address-correction.test.mjs`. The route takes an order id only and re-checks ownership the way the other admin order routes do, so the vendor panel can get the same action later (vendor-selling work).

### Task 18: Request pickup for every delivery partner (owner, 2026-12-07; runs after Task 14, before Task 15)

**Files:** Modify `src/lib/delivery/types.ts`, `adapters/pickndrop.ts`, `adapters/helloservice.ts`, `adapters/pathao.ts`, `src/lib/delivery/pickup.ts`, `pickup-rules.ts`, `pickup-rules.test.mjs`, `src/app/api/admin/logistics/pickup-request/route.ts`, `src/components/admin/RequestPickupButton.tsx`.

**Interfaces — Produces (the WhatsApp assistant project calls `requestPickup`):**
- `types.ts`: optional `requestPickup?(ctx: { shopId: string | null; trackingIds: string[] }): Promise<{ ok: boolean; message: string; automatic?: boolean }>` on `DeliveryProvider`.
- `pickup.ts`: `requestPickup(v: { provider?: ProviderKey; shopId: string | null; force?: boolean; actor: string }): Promise<{ results: { provider: ProviderKey; label: string; waitingCount: number; ok: boolean; message: string; automatic: boolean; skipped?: 'nothing-waiting' | 'recently-requested' }[] }>` — without `provider` it covers every active partner that has waiting parcels; `lastPickupRequestAt` is kept per partner account. `pickupDecision` is unchanged and applied per partner.

- [ ] Pick & Drop: its existing pickup-notification call moves behind the adapter's `requestPickup`.
- [ ] Hello Service: their API has no pickup call; a created parcel is already in their pickup queue. The adapter's `requestPickup` posts the parcel comment "Ready for pickup" (`hsnAddComment`) on each waiting parcel (at most 20, the rest counted in the message) and returns `automatic: true` with a message that says so: "Hello Service collects booked parcels on its own. A note was added to N parcels."
- [ ] Pathao: a rider is dispatched when the order is booked, so no call is made; `requestPickup` returns `automatic: true`, "Pathao sends a rider when you book."
- [ ] Route: `GET` returns one row per active partner (`waitingCount`, `lastRequestedAt`, `automatic`); `POST { provider?, shopId?, force? }`.
- [ ] `RequestPickupButton`: one button "Request pickup (N waiting)" opening a small panel with a row per partner: count, last request time, and either a "Request" action or the automatic explanation; "Request all" runs every partner that takes a request.
- [ ] Tests: extend `pickup-rules.test.mjs` for the per-partner result list with a pure `summarisePickup(results)` (total waiting; all automatic; mixed); adapter behaviour against the fake courier for Pick & Drop and Hello Service (comment posted per waiting parcel, capped at 20). Full run; commit. No call to real partner servers.

### Task 15: Final pass

- [ ] Full test run, `npx tsc --noEmit`, `npm run lint`, `npm run build`.
- [ ] Run the whole characterization script; every recorded old-shape case matches.
- [ ] Update `CLAUDE.md` delivery line (Pathao, Pick & Drop, Hello Service) and the in-app docs page `src/app/docs/reference/page.tsx` with `/api/shipping/quote`.
- [ ] Use superpowers:requesting-code-review for a whole-branch review; fix what it finds; commit. Report: what was built, what was only tested against the fake (all Hello Service booking), and the open owner items (shop ID from Hello Service, Pick & Drop live URL, whether Pick & Drop signs webhooks).
