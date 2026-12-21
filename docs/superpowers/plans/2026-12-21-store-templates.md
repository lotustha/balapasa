# Store Page Templates From Stitch Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A shop's store page (`/shop/<slug>`) can take one of four new designs the owner made in Google Stitch; each shop picks one in its Appearance screen, and a shop that picked none gets "Modern".

**Architecture:** The template machinery already exists: `shops.page_template` (plain string), `SHOP_TEMPLATES` / `shopTemplate()` / `storeBlocks()` in `src/lib/catalog/shop-look.ts`, `StoreFront.tsx` placing the header, cover and closed notice, and `src/components/shop/templates/*` arranging the body. This plan replaces the four old templates (`front`, `catalogue`, `collections`, `deals`) with four new ones and redesigns the store header to match. No schema change.

**Tech Stack:** Next.js 16 App Router, React 19, Tailwind v4, node:test.

**Owner's words (2026-12-21):** "in this project https://stitch.google.com/projects/9272740351812317176 i have created 4 variations, shops can pick from them which ever they like, and default will be the last one".

## The four designs

Reference pictures (desktop, 2560 wide; the HTML beside each is Stitch's code, a layout reference only):
`C:\Users\allth\Documents\balapasa-stitch-shop\variants\` — `4-modern.png`, `1-home.png`, `2-high-density.png`, `3-editorial.png`, and the earlier mobile sketch `C:\Users\allth\Documents\balapasa-stitch-shop\mobile-home.png`.

| value | label | hint (Appearance screen) | from |
|---|---|---|---|
| `modern` (default, first in the list) | Modern | A photo cover with your shop card on top, then rows of best sellers, deals, categories and new products. | `4-modern.png` |
| `classic` | Classic | A cover band, your shop details, then best sellers, a deals band, category tiles and new products. | `1-home.png` |
| `market` | Market | A compact coloured header and quick filters, a bold deals band, then rows of products. For busy shops. | `2-high-density.png` |
| `editorial` | Editorial | A split cover with your headline, a side menu of your categories, then sections of products. | `3-editorial.png` |

## Global Constraints

- Read `node_modules/next/dist/docs/` before writing Next.js code (AGENTS.md). `params` and `searchParams` are Promises.
- No schema change. `page_template` keeps its column; the stored values become `modern | classic | market | editorial`. `shopTemplate(null)` and any unknown value (including the four old names) give `modern`.
- `StoreFront`'s rule stays: the header (shop name as the page's only `h1`, mark, standing, Follow), the cover or tinted band, the closed / holiday notice and the holiday announcement are placed by `StoreFront` before the template; a template arranges body blocks only and cannot drop the notice. Every template keeps in-shop search, category filter, sort, pagination, the "no products" and "no match" empty states, and works when the shop is closed.
- Real data only. Draw nothing the site does not record: no "Verified seller" mark, no chat-response / ships-on-time / ships-in figures, no "sold" counts, no star-by-star breakdown, no "Limited stock" or "Hot deal" labels, no Chat button, no countdown unless it is a real sale end (`Countdown`, `hasTimer`, the card's `saleWindow`). Reviews block: only if real reviews are read through the existing public review readers and the scope filters; otherwise leave it out. Follow and Share (native share / copy link) are fine.
- Pictures: the shop's own `banner` and `logo`; with no banner, the existing tinted band in the shop's colour. Never a picture from Stitch.
- Colour: the shop's colour comes from `shopAccentHex(accent, slug)` and the theme CSS (`shopThemeCss`), never a hard-coded hex. Green buy buttons are the site's primary token. TrendWave's colour is berry, which is why the designs are pink.
- Every product read goes through the scope filter functions (`visibleWhere`, `listWhere`, or the existing readers in `store-sections.ts` / `ShopView.tsx`), never a literal `blockedAt: null`; `src/lib/catalog/blacklist-source.test.mjs` must pass.
- Reuse the site's components (`ProductCard`, `Shelf`, `ProductRow`, `SectionHead`, `Chip`, `Pager`, `EmptyState`, `Notice`, `ShopSearch`) so cart, wishlist, sale timers and closed-shop states keep working. Product cards in a row must fill the row (no orphan card on a second line, as in the Stitch pictures): rows show 5 on desktop, 4 beside a side rail, scroll sideways on mobile.
- Screen copy: plain, sentence case, no em dashes. The Stitch labels "FLASH DEALS", "TOP CATEGORIES", "SELLER RELIABILITY", "EDITORIAL BAZAAR" are not used in capitals.
- Mobile is not designed in Stitch: derive it (one column, 16px sides, two-column grid, sideways-scrolling rows, filters under a button), using `mobile-home.png` as the guide.
- Tests: node:test `.test.mjs` importing the `.ts` file. Full suite `node --test "src/**/*.test.mjs" "scripts/**/*.test.mjs" "tools/**/*.test.mjs"`, then `npx next typegen && npx tsc --noEmit` (one known error in `src/lib/chat-bot/client.ts` from the linked SDK), eslint on touched files.
- Local dev server: `npx next dev --webpack`. Browser checks with the gstack browse binary only.

## Review Focus

- A shop whose stored value is an old name (`deals`) or rubbish (`x`) renders Modern, and its Appearance screen shows Modern as chosen.
- A closed shop (paused, holiday, outside hours) under each template: the notice is above the products and products still show.
- A shop with 0 products and a search with no match, under each template: the right empty state, no empty section headings.
- A shop with no banner and no logo under each template: the tinted band and letter mark, no broken image.
- A shop with fewer than five products, or no products on sale: no half-empty deals band, no section with one card.

---

### Task 1: The four values and their rules

**Files:** `src/lib/catalog/shop-look.ts`, `src/lib/catalog/shop-look.test.mjs`, every other file the old names appear in (`grep -rnE "'(front|catalogue|collections|deals)'" src scripts`: at least `app-shop.test.mjs`, `shop-face.test.mjs`, `follows-source.test.mjs`, `scripts/look/seed-look.mjs`, `scripts/vendor/isolation-rules.mjs`, `scripts/look/check-columns-rules.mjs`, `src/app/api/admin/vendors/[id]/route.ts`, `src/components/admin/VendorDetail.tsx`, `src/lib/catalog/admin.ts`).

- [ ] Failing tests: `SHOP_TEMPLATES` lists exactly the four values above in that order with those labels and hints; `shopTemplate(null)`, `shopTemplate('front')`, `shopTemplate('deals')`, `shopTemplate('x')` give `modern`; each new value gives itself; `TEMPLATE_REFUSAL` still reads "Choose one of the four store page templates."; `storeBlocks` gives each template the blocks its design needs (decide the block list per design from the pictures; header and notice are never in a template's list).
- [ ] Change the rules and every file that names an old value. The appearance route accepts only the new values.
- [ ] Full suite, typecheck, eslint. Commit `Store templates: four new designs, Modern by default`.

### Task 2: The store header

**Files:** `src/components/shop/StoreHead.tsx`, `src/components/shop/StoreFront.tsx`, a view test if wording moves into a pure file.

- [ ] Rebuild the header after the pictures: cover (banner, else tinted band) with the shop card overlapping it (Modern, Classic), the compact coloured header (Market), the split cover (Editorial). The card: logo or letter mark ringed in the shop's colour, name (`h1`), rating with review count, product count, followers, joined month, Follow (shop colour), Share. The store tabs row (Home, All products with count, Categories, Reviews only if the reviews block exists) links only to views that exist on this page (`?view=` or anchors); in-shop search sits at its right.
- [ ] Keep the closed notice and announcement placement.
- [ ] Commit `Store page: the new header`.

### Task 3: The four templates

**Files:** `src/components/shop/templates/` (replace the four files with `Modern.tsx`, `Classic.tsx`, `Market.tsx`, `Editorial.tsx`), `StoreFront.tsx`, `ShopView.tsx` only to pass data the designs need (best sellers by the existing ranking, on-sale products, newest, categories with counts and a picture from their first product), `src/lib/catalog/store-sections.ts` if a reader is missing.

- [ ] Modern: rows of Best sellers, a dark "Deals over 50% off" band (two wide cards then three; band hidden when fewer than three products qualify, and the threshold falls to "On sale now" with any discount when none reach 50%), category picture tiles (two rows of four), New in store, then the full grid with search, sort and pages.
- [ ] Classic: as `1-home.png`; deals band in a light tint of the shop colour.
- [ ] Market: quick filter chips (All, Under Rs 200, 50% off and more, Top rated, New arrivals) that set real query values, sort select, a dark deals band in the shop colour's darkest shade with "Add to cart" on the two large cards, round category chips with a picture, rows.
- [ ] Editorial: left rail (in-shop search, the store sections with counts, top categories with counts), main column of sections; on mobile the rail becomes a top bar and a sheet.
- [ ] Each "See all" goes to the full grid with the right sort or filter.
- [ ] Commit `Store page: Modern, Classic, Market and Editorial`.

### Task 4: The seller's choice and the preview

**Files:** `src/components/vendor/ShopAppearance.tsx`, `src/app/(shopframe)/vendor/shops/[shopId]/appearance/preview/page.tsx`, `src/components/admin/VendorDetail.tsx`.

- [ ] The Appearance screen offers the four with their labels and hints and a small drawn thumbnail of each layout (CSS blocks, not the Stitch pictures); Modern is marked "Default". The preview renders each.
- [ ] Commit `Appearance: choose a store design`.

### Task 5: Check every template in a browser

- [ ] On `npx next dev --webpack` with the local database: open a shop under each of the four templates at 1440 and 360 wide, with a banner and without, open and closed, with a search that matches nothing. Compare each desktop page with its reference picture. Screenshot each into `C:\Users\allth\Documents\balapasa-stitch-shop\built\` named `<template>-<width>.png`. Fix what looks broken. Commit any fixes as `Store page: fixes from the browser check`.
