# Website money fixes found while building the owner app

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development.

**Goal:** Close four money/stock bugs and two small route gaps found on the website while the owner app was built.

**Repo:** `D:/nextjs/balapasa/ecommerce/.claude/worktrees/website-money-fixes` (branch `website-money-fixes`, from `origin/master` cda824b). Next.js 16.2 + Prisma 7.

**Spec:** findings in `D:/nextjs/balapasa/vendor_app-release/.superpowers/sdd/2026-12-16-admin-parity/task-5-report.md`, `task-3-report.md`, `task-4-report.md` (owner decisions: "add all", then "CONTINUE" with full authority).

## Global Constraints

- Read `node_modules/next/dist/docs/` before route code (AGENTS.md). Never `prisma db push/migrate/pull` locally (shared DB); no schema change is needed.
- Response shapes stay compatible: only add fields; existing callers (website pages, old owner-app builds) must keep working. New refusals use 409/400 with `{ error }` plain English.
- Money in rupees as stored (Float); compute with integer paisa (`Math.round(x*100)`) and convert back once.
- Tests: pure decision logic in `src/lib/**` with node:test `.test.mjs`. Full suite `node --test "src/**/*.test.mjs" "scripts/**/*.test.mjs" "tools/**/*.test.mjs"`, `npx next typegen && npx tsc --noEmit`, eslint on touched files.
- Commit trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. No push.

### Task 1: the fixes

1. **POS trusts client prices** (`src/app/api/admin/pos/route.ts`). The server takes each line's unit price from the database: the effective price = sale price only when the sale is active and below the price (reuse the storefront's sale helper, e.g. `getSaleStatus`, so POS = storefront). Quantity and product ids come from the client; line price, subtotal and total are computed on the server. A staff discount stays allowed but is clamped to `0 ≤ discount ≤ subtotal`. If the client sent a total (or prices) that differ from the server's, refuse with 409 `"Prices changed. Refresh and try again."` and record nothing, so staff never charge a different amount than they saw. Inactive/draft products and products without enough stock are refused as the route does today (add the draft check if missing).
2. **Website POS shows expired sale prices** (the POS page client under `src/app/(admin)/admin/pos/**`): display and send the same effective price (same helper).
3. **Order item edit** (`src/app/api/admin/orders/[id]/items/route.ts` and its total recalculation):
   - Refuse with 409 `"This order is already delivered or cancelled."` when the status is DELIVERED, CANCELLED, REFUNDED or RETURNED (use the real enum names).
   - Keep discounts: coupon and automatic discounts already applied stay as fixed rupee amounts, capped at the new subtotal. Store credit applied stays, capped at what is left to pay (subtotal − discounts + delivery); any store credit no longer used goes back to the customer's wallet through the existing credit ledger function (with its idempotency key if it has one), in the same transaction. New total = subtotal − discounts − credit + delivery, never below 0.
   - Response adds `discountKept` and `creditReturned` (rupees) so callers can say what happened.
   - Pure function for the recalculation with tests: discount bigger than new subtotal, credit returned, no discount, delivery only.
4. **Inventory manual adjustment can only add** (`src/app/api/admin/inventory/adjust/route.ts`): the manual-adjustment type honours the sign (negative lowers stock). Refuse 400 `"Stock can't go below 0."` when a decrease would make stock negative. Other types keep their current behaviour. Check the website inventory page sends the sign; fix it if not.
5. **Categories route has no role check of its own** (`src/app/api/admin/categories/route.ts`): add `requireRole('STAFF')` (same as middleware) to every handler.
6. **No-image delete may fail on products with reviews** (`src/app/api/admin/products/no-image/route.ts`): delete dependent rows (reviews, wishlist, anything bulk-delete removes) the same way `products/bulk-delete` does, in one transaction.

Report: per item, files changed, behaviour before/after, tests.
