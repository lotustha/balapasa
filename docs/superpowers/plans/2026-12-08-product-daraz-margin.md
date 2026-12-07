# Product edit page: variants, Daraz price card, margin — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

**Goal:** The admin product edit page loads and safely saves variants, shows Daraz price against website price, and the house shop's website prices follow Daraz plus a default or per-product margin.

**Architecture:** A pure rule module (`scripts/daraz/margin.mjs`) shared by the daily sync, the admin API and the browser preview. The sync stores Daraz prices on the rows and applies the rule before planning. Admin routes read the stored figures and apply a rule at once when saved.

**Tech Stack:** Next 16.2.4 (read `node_modules/next/dist/docs/` before route or page code), React 19, Prisma 7 + Postgres (`npx prisma db push`, additive only, never `--accept-data-loss`), `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-08-product-daraz-margin-design.md`

## Global Constraints

- Scope: house shop Daraz products only (SKU matches `^DZ-\d+$`, `isHouseProduct(scope, shopId)`). Sellers' shops and `mirror-*.mjs` are not changed.
- With `marginMode` NONE and no product rules, the sync's output is identical to today: `scripts/daraz/house-characterization.test.mjs` and every existing test pass without edits to their expectations.
- Rule maths: whole rupees (`Math.round`), never below 1; percent −50..100 (reuse `PERCENT_MIN`/`PERCENT_MAX` of `catalog-rules.mjs`); amount −100000..100000, whole rupees; a sale price not below the price is dropped with its dates.
- Schema changes are additive columns only. New columns go into `REQUIRED_SCHEMA` (`scripts/vendor/selling-setup-plan.mjs`) with its count test updated.
- New columns never reach a public answer: `/api/products/*` selects stay explicit; do not add the columns to `PRODUCT_COLUMNS` or any `PUBLIC_*` select.
- Tests: `.test.mjs` beside the code, pure (no `@/`, no Prisma, no network). Full run: `node --test "src/**/*.test.mjs" "scripts/**/*.test.mjs" "tools/**/*.test.mjs"` (1987 pass before this plan). `npx tsc --noEmit` shows 6 old errors only.
- No call to Daraz in any test or during implementation. No real Daraz write anywhere in this plan.
- Writes that change a price need role ADMIN. Commits end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`; commit path-limited (`git commit -m ... -- <paths>`).
- UI text is plain English, no dashes used as punctuation. UI work loads the `ecommerce:ui-ux-pro-max` skill and reuses the admin page's existing card, input and button classes.

## Review Focus

1. A product whose saved variant titles do not equal "value / value" of its options (Daraz "Option 1", merged families): the editor must still show each saved variant once and a save must keep its id, Daraz ids and picture.
2. A product with inactive variants: a save must not delete or reactivate them.
3. A rule saved before any Daraz price is stored: nothing is repriced, nothing throws; the next sync applies it and the move is not lost to the 20% hold forever (it is held at most until Daraz prices are stored, then released).
4. A margin so negative that price or sale price would be 0 or less: clamps to 1, sale dropped when not below price.
5. The settings page saving its other Daraz switches must not wipe `marginMode`/`marginValue`, and saving the margin must not wipe the switches.

---

### Task 1: Saved variants on the edit page

**Files:**
- Create: `src/lib/admin/variant-edit.ts`, `src/lib/admin/variant-edit.test.mjs` (the test imports a `.mjs` twin or the logic lives in `variant-edit-rules.mjs` re-exported by the `.ts`; follow how `src/lib/delivery/` pairs pure logic with tests)
- Modify: `src/components/admin/VariantsEditor.tsx`, `src/components/admin/ProductForm.tsx` (~1032–1041, 1198–1204, 1529–1535), `src/components/admin/EditProduct.tsx`, `src/app/api/products/[id]/route.ts` (variant block ~170–231)

**Interfaces — Produces:**
- `VVariant` gains `id?: string`, `isActive?: boolean` (default true).
- `planVariantWrites(existing: {id, sku, isActive}[], incoming: {id?, title, sku, price, stock, image, options}[]) → { update: [...with id], create: [...], deleteIds: string[] }`: incoming matched to existing by `id`, else by non-empty `sku`; `deleteIds` = existing rows that are active and matched by nothing. Inactive existing rows not in `incoming` are left alone.
- `seedVariants(options, variants)` → the editor's initial `{ options: VOption[], variants: VVariant[] }` in saved order (options by `position`).

**Behaviour:**
- `EditProduct` passes `p.options` and `p.variants` (GET `/api/products/[id]` already returns both, inactive included, with `id`) into `ProductForm` as `initialVariantOptions` / `initialVariants`; `ProductForm` hands them to `VariantsEditor`.
- `VariantsEditor` with saved variants starts enabled, showing exactly the saved rows (state and `variantsRef` seeded at first render, not by an effect). It does not regenerate combinations until the admin changes an option; when it regenerates, an existing row is matched by its `options` map first, then by title, and keeps its `id`, `sku`, `price`, `stock`, `image`, `isActive`. An inactive row shows a "Hidden" tag and stays inactive.
- The form payload sends for each variant `id`, `title`, `options`, `sku`, `price`, `stock`, `image` (image is missing from the payload today: add it). With saved variants loaded and the section left on, the payload always carries them; switching the section off on a product that has saved variants asks for confirmation ("This removes all N variants") and then sends empty arrays.
- PATCH `/api/products/[id]`: when `variants` is in the body, apply `planVariantWrites` inside the existing transaction: `update` writes title, options, sku, price, stock, image only (never `darazSkuId`, `darazItemId`, `isActive`, `createdAt`); `create` inserts; `deleteIds` deletes. Deletes run first so a re-used SKU cannot collide. Options keep their replace-all behaviour. POST (create) is unchanged.

- [ ] Tests first for `planVariantWrites` and `seedVariants`: match by id; match by sku when id absent; unmatched active row deleted; unmatched inactive row kept; new row created; a saved variant titled "Option 1" with options `{Variant: "10 PC SET"}` is seeded once.
- [ ] Implement, run the full test command and `npx tsc --noEmit`, commit.

### Task 2: Margin rule and the sync

**Files:**
- Create: `scripts/daraz/margin.mjs`, `scripts/daraz/margin.test.mjs`
- Modify: `prisma/schema.prisma`, `scripts/vendor/selling-setup-plan.mjs` (+ its test), `scripts/daraz/controls.mjs` (+ test), `scripts/daraz/plan-sync.mjs` (+ test), `scripts/daraz/catalog-rules.mjs` (`planShop`), `scripts/daraz/catalog-lib.mjs` (`syncShopCatalog`, house path), tests beside each

**Schema (then `npx prisma db push` and `npx prisma generate`):**
- `Product`: `darazPrice Float? @map("daraz_price")`, `darazSalePrice Float? @map("daraz_sale_price")`, `darazPriceAt DateTime? @map("daraz_price_at")`, `priceRule String? @map("price_rule")`, `priceRuleValue Float? @map("price_rule_value")`
- `ProductVariant`: `darazPrice Float? @map("daraz_price")`

**Interfaces — Produces (`scripts/daraz/margin.mjs`, pure, import-free except `catalog-rules` constants if that keeps it browser-safe; the admin UI imports it):**
```js
export const AMOUNT_MAX = 100000
/** 'DEFAULT' → { rule: null }. Else { rule: { mode: 'SAME'|'AMOUNT'|'PERCENT'|'MANUAL', value } } or { error }. value is 0 for SAME and MANUAL. */
export function parseRule(mode, value)
/** → { mode: 'NONE'|'AMOUNT'|'PERCENT', value } or { error }. */
export function parseDefault(mode, value)
/** product rule (or null) over the shop default → { mode: 'SAME'|'AMOUNT'|'PERCENT'|'MANUAL', value, own: boolean }. NONE and a zero value become SAME. */
export function effectiveRule(productRule, shopDefault)
/** True for AMOUNT or PERCENT with a non-zero value. */
export function underMargin(effective)
/** daraz: { price, salePrice, variants: [{ key, price }] } (variant price = what the shopper pays for it on Daraz).
 *  → { price, salePrice, variants: [{ key, price|null }] }; variant price is null when every variant's result equals the product's visible result. null for MANUAL. */
export function priceWith(effective, daraz)
/** A mapped product (map.mjs shape) under the rule: same object back for SAME; MANUAL is the caller's business. */
export function applyMargin(mapped, effective)
/** { price, salePrice } → what the customer pays (salePrice when set and below price). */
export function visible(p)
/** → { diff, percent (one decimal), status: 'same'|'higher'|'lower' } of site against Daraz; null when either is missing. */
export function compare(darazVisible, siteVisible)
```
- `controls.mjs`: `CONTROL_DEFAULTS` gains `marginMode: 'NONE'`, `marginValue: 0`; `parseControls` validates them through `parseDefault` (bad → defaults). Existing keys unchanged.
- `planSync(mapped, existing, { holdOver, applyHeld, noHold })`: `noHold` is a `Set` of product SKUs; a product in it is never held (product and its variants). Default: empty.
- `planShop(raw, existing, shop, controls, { ..., reprice, noHold })`: `reprice(m, existingRow | undefined) → m'` is applied to every mapped product after `mapShop`; absent = identity.

**Sync behaviour (`syncShopCatalog`, only when `shop.isHouse`):**
- Read per SKU: `price_rule`, `price_rule_value`, `daraz_price`, `daraz_sale_price`, and each variant's `daraz_price`. The Daraz figures of this run come from `mapShop` output before any rule: product `price`/`salePrice`; a variant's Daraz price is `v.price ?? (m.salePrice ?? m.price)`.
- `reprice`: effective rule SAME → `m` itself; AMOUNT/PERCENT → `applyMargin`; MANUAL → `m` with `price`, `salePrice`, sale dates and each variant's `price` taken from the existing row (a variant with no existing row keeps Daraz's).
- `noHold`: SKUs whose stored Daraz figures (product and every variant that has one) are all non-null and equal this run's.
- After the plan's transaction commits (not in a dry run): one statement per table writes `daraz_price`, `daraz_sale_price`, `daraz_price_at = now()` for every mapped product and `daraz_price` for every mapped variant, scoped like every other statement in the file.
- Summary line when a default or any product rule exists: `margin: default <text> | <n> with own rule | <m> manual`.
- Everything is skipped for a non-house shop.

- [ ] Tests first: `margin.test.mjs` (percent, amount, clamp to 1, sale dropped, variants collapse to null when equal, MANUAL null, parse bounds and errors, `effectiveRule` precedence, `compare`); `plan-sync.test.mjs` (`noHold` releases a 50% move; without it held as today); `controls.test.mjs` (margin keys parse, bad values default, other keys untouched); a `planShop` test that with `reprice` absent the plan equals today's and with a +10% rule a product at Daraz 1000 plans 1100.
- [ ] Implement; run `house-characterization.test.mjs` and the full suite; `npx tsc --noEmit`; commit.

### Task 3: Admin API

**Files:**
- Create: `src/lib/daraz-price.ts` (server), `src/app/api/admin/products/[id]/daraz-price/route.ts` (GET, PUT), `src/app/api/admin/products/[id]/daraz-price/check/route.ts` (POST), `src/app/api/admin/daraz/margin/route.ts` (POST), pure helpers with tests where logic is not trivial (`src/lib/daraz-price-rules.mjs` + test)
- Modify: `src/app/api/admin/daraz/push-price/route.ts`, `scripts/daraz/map.mjs` (export the existing `saleOf`/`effectivePrice` only if the check needs them; no behaviour change)

**Interfaces — Produces:**
```ts
interface DarazPriceState {
  eligible: boolean; reason?: string            // not a Daraz product, or another shop's
  daraz: { price: number | null; salePrice: number | null; visible: number | null; checkedAt: string | null }
  site:  { price: number; salePrice: number | null; visible: number }   // visible uses isSaleLive
  variants: { id: string; title: string; sku: string | null; isActive: boolean; darazPrice: number | null; sitePrice: number }[]
  rule: { mode: 'DEFAULT' | 'SAME' | 'AMOUNT' | 'PERCENT' | 'MANUAL'; value: number }
  shopDefault: { mode: 'NONE' | 'AMOUNT' | 'PERCENT'; value: number }
  effective: { mode: 'SAME' | 'AMOUNT' | 'PERCENT' | 'MANUAL'; value: number; own: boolean }
  comparison: { diff: number; percent: number; status: 'same' | 'higher' | 'lower' } | null
  listed: boolean | null                        // set by Check now only; null = not known
}
```
- `GET /api/admin/products/[id]/daraz-price` (same role as the product edit page: MANAGER) → `DarazPriceState`.
- `PUT` same path, ADMIN, body `{ mode, value }` → saves the rule; when the effective rule is not MANUAL and `daraz_price` is stored, writes the product's `price`, `salePrice` (dates kept when a sale remains, cleared when it goes) and each variant's `price` from `priceWith`, one transaction, one `price_history` row (`source: 'margin-rule'`, `status: 'APPLIED'`, house rows carry no shop id, as the sync writes them) when the price changed; `revalidatePath('/', 'layout')` as the product PATCH does. → the new `DarazPriceState` plus `applied: boolean`.
- `POST .../check`, ADMIN: reads the live listing with `darazGet('/product/item/get', { item_id })` and the house token (as `push-price.mjs` does), for the product's item id and every distinct `darazItemId` of its variants; computes prices the way `map.mjs` does (cheapest active SKU is the product's; sale by `saleOf`); stores them with `daraz_price_at = now()`; then applies the effective rule exactly like PUT. `listed: false` when Daraz has no active SKU for it (stored figures are left as they are). Errors from Daraz come back as `{ error }` with 502. Injected `get` so the logic is testable without the network.
- `POST /api/admin/daraz/margin`, ADMIN, body `{ mode, value, preview?: boolean }`: `preview` → `{ total, changes, examples: [{ name, old, new }] (at most 10) }` over house Daraz products with no own rule and a stored Daraz price; otherwise saves `marginMode`/`marginValue` into the controls JSON (read, merge, write: other keys untouched), applies to those products in one transaction with history rows, → `{ total, changes }`.
- `push-price` POST: 409 `{ error: 'This product follows a margin over Daraz. Set its rule to Same as Daraz or Manual to push the website price.' }` when `underMargin(effective)`. GET unchanged.

- [ ] Tests first for the pure parts: state building (`comparison`, `sitePrice` of a variant with no own price = site visible), the write plan from `priceWith` (sale kept, sale dropped clears dates, variant nulls), the check's price reading from a recorded `/product/item/get` shaped object (take the shape from `scripts/daraz/fixtures/`).
- [ ] Implement routes; full suite; `npx tsc --noEmit`; commit.

### Task 4: Edit page card and settings

**Files:**
- Create: `src/components/admin/DarazPriceCard.tsx`
- Modify: `src/components/admin/ProductForm.tsx` (render the card in edit mode beside pricing; callback sets `form.price`, `form.salePrice` and the editor's variant prices after a rule is applied or a check repriced), `src/lib/daraz-push-client.ts` (`offerDarazPriceSync` takes `underMargin?: boolean` and returns null when true), `src/app/(admin)/admin/settings/page.tsx` (Daraz section: default margin)

**Behaviour:**
- Card (hidden when `eligible` is false): a table with a row for the product and one per active variant: Daraz price, website price, difference in Rs and %, status chip (Same / Higher than Daraz / Lower than Daraz / Not checked yet); "Last checked" time; "Check now" (ADMIN only; shows "Not listed on Daraz" when `listed` is false).
- Rule control: Shop default (shows what it is), Same as Daraz, Amount, Percent, Manual; Amount and Percent take a number with an Above / Below choice. A live preview line computed with `priceWith` from `margin.mjs`: "Website price will be Rs X (Daraz Rs Y plus Rs Z)". Manual explains that the daily sync will not change this product's prices. Any other rule explains that the price fields above are rewritten from Daraz. "Save rule" calls PUT, then updates the form's price fields from the answer so a later form save does not write stale prices. MANAGER sees the card read-only.
- Settings, Daraz section: "Website price over Daraz": None / Amount / Percent, Above / Below, value; "Preview" shows "N of M products change" and the examples; "Apply" saves. After apply the page's own copy of the controls carries the new margin, so its normal save keeps it.
- The form's "also update Daraz?" question is not asked when the card's state says `underMargin`.

- [ ] Implement; `npx tsc --noEmit`; `npm run lint` on the touched files; full suite; verify by running the dev server against the local database and opening one Daraz product's edit page (variants shown, card shown, rule preview changes as typed; do not press Check now: it calls Daraz); commit.

### Task 5: Docs

- [ ] `CLAUDE.md` Daraz/price line if one fits; `docs/` deploy note: after deploy the first daily sync (or Check now) stores Daraz prices; until then cards say "Not checked yet" and rules wait. Commit.
