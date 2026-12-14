# Custom Delivery Charge Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Staff can set the customer's delivery charge at booking and afterwards, from the website and the owner app, and see whether the courier's cash amount matches the order.

**Architecture:** The existing `delivery-charge` route stays the one place that changes the customer's charge. A new pure rule compares the order's expected cash with the amount read back from the courier; a new route reads and stores it. Booking gains an optional charge that is applied as its own step before the parcel is booked.

**Tech Stack:** Next.js 16.2.4 App Router, Prisma 7 + Postgres, `node --test` on import-free `.ts` rule files, Flutter (`vendor_app`).

**Spec:** `docs/superpowers/specs/2026-12-14-custom-delivery-charge-design.md`

## Global Constraints

- Server and schema changes only add. Old owner-app builds stay installed: the old-format booking body (`type`) and every existing response shape keep working.
- AGENTS.md: read the relevant page in `node_modules/next/dist/docs/` before writing Next.js code.
- Rule logic lives in import-free `.ts` files with a `*.test.mjs` beside them; test first. Full suite: `node --test "src/**/*.test.mjs" "scripts/**/*.test.mjs" "tools/**/*.test.mjs"` (2561 pass on the base), then `npx tsc --noEmit` (after `npx next typegen`; no dev server running), then `npm run build`.
- **Never run `prisma db push` or `prisma migrate` on this branch.** The local database is shared with another branch's work and a push would drop that branch's columns. Add the two columns locally with `ALTER TABLE orders ADD COLUMN IF NOT EXISTS …` through a one-off script, and run `npx prisma generate`.
- Seller orders stay refused (`vendorOrderRefusal`, `HOUSE_ORDER`), exactly as the `delivery-charge` route does today.
- Money: expected cash is always `codToCollect(order, order.total)`. No second formula.
- Customer-visible text does not change: `CHARGE_CHANGED_COMMENT` stays as is. Staff-facing copy is plain English.
- No network call to a courier in tests. No call that creates or cancels a real parcel during local checks; reading a parcel is allowed only if local courier credentials exist, otherwise stub the adapter.
- Nothing is pushed or deployed. Commits end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## Review Focus

1. A prepaid or unbooked order never shows a mismatch and never calls the courier.
2. PARTIAL_COD: expected cash is total minus the advance, at booking and in the match line.
3. Changing the charge at booking: the courier is sent the cash from the NEW total, and if booking fails the charge change and its log line are still consistent (either both kept and reported, or neither).
4. The courier read fails or returns no amount: state is `unknown`, the stored amount is not overwritten with 0, nothing blocks the save.
5. An installed owner app (old-format body, no new fields) books exactly as before, apart from the Pathao cash fix.

---

### Task 1: Match rule, columns, courier amount read

**Files:**
- Create: `src/lib/delivery/cod-match.ts`, `src/lib/delivery/cod-match.test.mjs`, `src/app/api/admin/orders/[id]/courier-cod/route.ts`, `src/lib/delivery/read-carrier-cod.ts`
- Modify: `prisma/schema.prisma` (model `Order`), `src/app/api/admin/orders/[id]/delivery-charge/route.ts`, the delivery-status cron under `src/app/api/cron/` (find it), `src/app/docs/reference/page.tsx` (one EndpointCard)

**Interfaces — Produces:**

```ts
// cod-match.ts (import-free)
export type CodState = 'match' | 'mismatch' | 'unknown' | 'not_needed'
export function expectedCod(o: { paymentMethod: string; advancePaid: number | null; total: number }): number
export function isBooked(o: { carrierTrackingId?: string | null; pathaoOrderId?: string | null; pndOrderId?: string | null; trackingUrl?: string | null }): boolean
export function codMatch(o: /* both shapes above */, carrierCod: number | null | undefined): CodState
export function parseCarrierAmount(v: unknown): number | null   // "500", "500.00", 500 → 500; "", null, "abc", negative → null

// read-carrier-cod.ts
export async function readCarrierCod(order: Order): Promise<number | null>   // PnD via getPndOrderDetails(order.pndOrderId ?? carrierTrackingId, order.shopId).cod_amount; other partners null unless their existing read call returns the amount
export async function refreshCarrierCod(order: Order): Promise<{ carrierCod: number | null; expected: number; state: CodState }>  // stores carrierCod + carrierCodCheckedAt only when a number was read
```

- Schema: `carrierCod Float? @map("carrier_cod")`, `carrierCodCheckedAt DateTime? @map("carrier_cod_checked_at")`.
- `POST /api/admin/orders/[id]/courier-cod` (`requireRole('STAFF')`, 404, seller refusal): returns `{ ok: true, carrierCod, expected, state, checkedAt }`.

- [ ] **Step 1:** Tests in `cod-match.test.mjs`: prepaid → `not_needed`; COD unbooked → `not_needed`; COD booked, carrier null → `unknown`; COD total 500 carrier 500 → `match`; carrier 549 → `mismatch`; amounts within 0.5 count as equal (500 vs 500.4 → `match`); PARTIAL_COD total 1000 advance 300, carrier 700 → `match`, carrier 1000 → `mismatch`; `parseCarrierAmount` cases above. Run, see them fail.
- [ ] **Step 2:** Implement `cod-match.ts` (re-implement the `codToCollect` formula is NOT allowed: `expectedCod` must be covered by a test asserting it equals `codToCollect` from `booking-rules.ts` for COD, PARTIAL_COD and prepaid; keep the file import-free by copying nothing — import `codToCollect` if `booking-rules.ts` is itself import-free, which it must stay). Tests pass.
- [ ] **Step 3:** Schema columns, local `ALTER TABLE`, `prisma generate`.
- [ ] **Step 4:** `read-carrier-cod.ts` and the route. Check whether the Pathao and Hello Service read calls already return a collectable amount; add them only if they do, and say which in the report.
- [ ] **Step 5:** `delivery-charge` route: after its transaction, when `isBooked`, call `refreshCarrierCod` in a try/catch and add `codCheck: { carrierCod, expected, state }` to the response (additive). The cron: where it already has the partner's details for a booked cash order, store the amount through the same helper without an extra network call; if it has no details object in hand, leave the cron alone and report that.
- [ ] **Step 6:** Full suite, tsc, build. Commit `Delivery charge: courier cash amount check`.

### Task 2: Customer charge at booking, Pathao cash fix

**Files:**
- Create: `src/lib/delivery/charge-change.ts` (the shared apply step)
- Modify: `src/lib/delivery/booking-rules.ts` (+ test), `src/app/api/admin/orders/[id]/assign-delivery/route.ts`, `src/app/api/admin/orders/[id]/delivery-charge/route.ts`

**Interfaces — Consumes:** Task 1's `refreshCarrierCod`. **Produces:**

```ts
// booking-rules.ts
export function parseCustomerCharge(body: unknown, current: number): { change: null } | { change: { deliveryCharge: number; reason: string } } | { error: string }
//  reads body.customerCharge and body.reason; absent or equal to current → { change: null }; different with no reason → error 'A reason is required'; not a number ≥ 0 → error

// charge-change.ts
export async function applyChargeChange(order: Order, change: { deliveryCharge: number; reason: string }, by: string | null): Promise<Order>
//  exactly what the delivery-charge route's transaction does today (order update + status log); the route now calls it
```

- [ ] **Step 1:** Tests for `parseCustomerCharge` (absent, equal, different with reason, different without reason, negative, string). The existing tests "booking columns write the tracking columns as today and never the money" and "the order handed to a partner: cash from the unchanged total" must still pass unchanged.
- [ ] **Step 2:** Extract `applyChargeChange`; the `delivery-charge` route calls it; its response is byte-for-byte the same plus Task 1's `codCheck`.
- [ ] **Step 3:** New-format booking (`bookThroughRegistry`): parse `customerCharge`; when there is a change, `applyChargeChange` first, then build the booking from the UPDATED order so the partner gets the new cash. If booking then fails, the charge change stays and the error response says so in plain words (`chargeChanged: true`). Old-format body: untouched.
- [ ] **Step 4:** Old-format Pathao: the cash sent uses the total computed from the request's charge (the same `total` written afterwards), not `order.total`. Add a pure helper with a test if the value is computed inline today.
- [ ] **Step 5:** Local check with a stubbed adapter (no real booking): a COD order, charge 150 → 101 at booking, adapter receives `codAmount` = new total; old-format PICKNDROP body books as on the base branch. Full suite, tsc, build. Commit `Delivery charge: set the customer's charge when booking`.

### Task 3: Website admin order page

**Files:**
- Create: `src/components/admin/CourierCodLine.tsx`
- Modify: `src/components/admin/DeliveryChargeEditor.tsx`, `src/components/admin/OrderDeliveryPanel.tsx`, `src/lib/delivery/hsn-order-view.ts` (+ test), the admin order GET so the page receives `carrierCod` and `carrierCodCheckedAt` (if it does not already return the whole row)

- [ ] **Step 1:** `DeliveryChargeEditor` closed state becomes a row: label "Customer pays for delivery", the amount (or "Free"), and a bordered "Change" button; shown on every order state the panel shows. Open state as today; the reason box is required only when the amount differs.
- [ ] **Step 2:** `CourierCodLine` under it, driven by `codMatch`: `not_needed` renders nothing; `mismatch` red "Courier collects Rs 549 · order says Rs 500" with "Re-check" (POST `courier-cod`) and "Cancel and re-book" (existing `cancel-delivery`, behind a confirm; after it the normal booking form shows); `match` green "Courier amount matches (Rs 500)"; `unknown` grey "Courier amount not checked" with "Check". Show the checked time. The text is produced by a pure function in `hsn-order-view.ts` with tests; `codChargeChangeWarning` and its test are replaced by it (wording: say the courier still collects the old amount and that it is changed in the courier's dashboard or by cancelling and re-booking).
- [ ] **Step 3:** Booking form in `OrderDeliveryPanel`: a "Customer pays for delivery" number box prefilled with the order's charge, and a reason box that appears when it differs; sent as `customerCharge` and `reason`. The courier's quoted price stays visible as the shop's cost.
- [ ] **Step 4:** Use the repo's `ui-ux-pro-max` skill conventions (reuse the panel's existing classes; no new colours). Check in a browser with the `browse` skill on a local dev server: unbooked COD order, booked COD order with a stubbed mismatch, prepaid order. Screenshots in the report. Stop the dev server before tsc. Full suite, tsc, build. Commit `Delivery charge: clear row, courier amount line, charge at booking`.

### Task 4: Owner app

**Files (repo `D:\nextjs\balapasa\vendor_app`, its own git repo; branch `custom-delivery-charge`):**
- Modify: `lib/models/order.dart`, `lib/screens/order_detail_screen.dart`, the API client it uses
- Test: `test/` beside the existing model tests

- [ ] **Step 1:** Model: `carrierCod`, `carrierCodCheckedAt` (nullable, absent on old servers), and a pure `codState` getter mirroring `codMatch` (same cases as Task 1's tests, as Dart tests).
- [ ] **Step 2:** Order screen: "Change delivery charge" (amount + reason dialog → `POST /delivery-charge`), and the match line with Re-check (`POST /courier-cod`); a 404 from an older server hides the line.
- [ ] **Step 3:** Booking sheet: Pick & Drop and Pathao get an editable "Customer pays" box prefilled with the order's current charge; the courier's estimate is shown beside it as "Courier's price". The request keeps the old format and sends the box's value as `deliveryCharge`.
- [ ] **Step 4:** `flutter analyze`, `flutter test`. Commit `Custom delivery charge and courier amount check`.

### Task 5: Whole-branch money review

- [ ] Fresh reviewer on the most capable model over both repos' branches against the spec and the Review Focus; one fix wave; then report to the owner. Nothing is pushed without the owner asking.
