# Product Page Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The product page (`/products/<slug>`) looks like the owner's Stitch design: gallery, buy box, and delivery and seller cards in one row at the top; a section bar that stays on screen with price and buy buttons; description and specifications as cards; reviews shown on the page; store-style product rows.

**Architecture:** The page is `src/app/(shop)/products/[slug]/page.tsx` rendering `src/components/shop/ProductView.tsx`, which uses `src/components/product/*` (`MarketProductDetail`, `Gallery`, `PriceBlock`, `BuyBlock`, `OptionPickers`, `DeliveryEstimate`, `SaleStrip`, `LongSections`, `RelatedRow`, `ProductVideo`, `useProductDetail`) and `ProductReviews.tsx`. This plan rearranges and restyles those parts. It adds no data, no route and no schema.

**Tech Stack:** Next.js 16 App Router, React 19, Tailwind v4, node:test.

**Owner's words (2026-12-21):** asked for a Stitch redesign of this page, then "u pick best, and do what is recommended". The chosen layout is the main desktop design (three columns), not the stacked-photo variation: everything a buyer decides on (price, delivery, seller) is visible without scrolling, and the variation leaves the right side empty below its buy box.

## The design

Reference pictures (desktop 2560 wide, mobile): `C:\Users\allth\Documents\balapasa-stitch-shop\product\desktop.png` (the one to build), `mobile.png`, and for comparison `current-desktop.png`, `current-mobile.png`. The HTML beside each is Stitch's code, a layout reference only. The store page designs it must sit beside: `C:\Users\allth\Documents\balapasa-stitch-shop\variants\4-modern.png`.

Desktop, top to bottom:
1. Breadcrumb (Home / category / product).
2. Three columns: gallery (main picture with discount tag, "1 / n", zoom on hover, thumbnails below; video if the product has one); buy box (shop name with its mark above the title, title, rating and review count linking to reviews, SKU, price panel in a green tint with price, struck old price, "% off" pill and "You save Rs n", options, quantity, stock line, Add to cart and Buy now, wishlist and share, up to three short feature tags only when they come from real product data); a right column with the Delivery and payment card (the existing delivery estimate: district picker, express and standard dates and charges, cash on delivery, returns link) and the Sold by card (mark, name, rating, product count, joined, Follow, Visit store).
3. A bar that sticks to the top on scroll: section tabs (Description, Specifications, Reviews with count), and on the right a small picture, price, Add to cart, Buy now.
4. Description card and Specifications card side by side (description on the left, two thirds).
5. Reviews card: average, star bars, star filter chips, the review list, "Show more reviews", "Write a review" (as today's rules allow).
6. "More from <shop>" row and "You may also like" row, same card as the store pages.

Mobile: swipe gallery, compact price block, options, quantity, delivery card, sold by card, sections that fold (Description and Reviews open), rows that scroll sideways, a bottom bar fixed with Store, Add to cart, Buy now.

## Global Constraints

- Read `node_modules/next/dist/docs/` before writing Next.js code (AGENTS.md). `params` and `searchParams` are Promises.
- No schema change, no new API route, no new data. Every number shown already exists on the page or in its readers.
- Left out, because the site does not have them: the "Questions about this product" box, the "Also sold as a pack of 12" link, any verified mark, sold count, viewer count, "only n left", and any countdown that is not a real sale end (keep `SaleStrip` and the existing timer rules). The design's feature tags (no drilling, 2 kg, waterproof) are not invented per product: show tags only if the product data has them (tags), else none.
- Every existing behaviour keeps working: variant and option choice changing price, stock and picture; out of stock and blocked or unavailable states; closed shop (house or seller) and closed-for-mode notices; sale window and timer; bundles; digital products; Buy now; wishlist; the preview route `src/app/(preview)/preview/products/[slug]` which renders `ProductView` too; the reviews' existing permissions; video; the page's metadata, structured data and opengraph image. Read `ProductView.tsx`, `MarketProductDetail.tsx` and `ProductDetailClient.tsx` fully before changing them.
- Product reads stay as they are (`canOpen`, `callerCanOpen`, the scope filters); do not add a product query that bypasses them. `src/lib/catalog/blacklist-source.test.mjs` must pass.
- Colour: buy actions use the site's primary token; the shop's colour (Follow, the mark ring, the discount pill) comes from `shopAccentHex`, never a hard-coded hex.
- Copy: plain, sentence case, no em dashes, no all-caps labels.
- Real pictures only: the product's own images.
- Tests: node:test `.test.mjs`. Full suite `node --test "src/**/*.test.mjs" "scripts/**/*.test.mjs" "tools/**/*.test.mjs"`, then `npx next typegen && npx tsc --noEmit` (one known error in `src/lib/chat-bot/client.ts` from the linked SDK), eslint on touched files.
- Local dev server: `npx next dev --webpack`. Browser checks with the gstack browse binary only.

## Review Focus

- A product with options: choosing an option changes price, stock, picture and the sticky bar's price.
- An out-of-stock product, a product of a closed shop, and a product with no reviews: right states, no empty cards.
- A product with one picture and no video: no "1 / 1" clutter, no empty thumbnail row.
- The sticky bar does not cover the site header or the mobile bottom bar, and its buttons do the same as the main ones.
- The preview route still renders.

---

### Task 1: Top section

**Files:** `src/components/product/MarketProductDetail.tsx`, `Gallery.tsx`, `PriceBlock.tsx`, `BuyBlock.tsx`, `DeliveryEstimate.tsx`, `src/components/shop/ProductView.tsx` (and `SoldBy.tsx` for the seller card).

- [ ] Rearrange into the three columns and restyle each part after `desktop.png`; mobile after `mobile.png`. Keep every prop and behaviour.
- [ ] Check in the browser at 1440 and 360 wide against the pictures, with a real product of the local database that has options and one that has none.
- [ ] Full suite, typecheck, eslint. Commit `Product page: the new top section`.

### Task 2: The bar that stays, the sections, reviews and rows

**Files:** `LongSections.tsx`, `RelatedRow.tsx`, `ProductReviews.tsx`, `ProductDetailClient.tsx`, a new `src/components/product/StickyBuyBar.tsx`.

- [ ] Sticky bar (desktop at the top under the site header once the buy box scrolls out; mobile fixed at the bottom), section tabs scrolling to anchors, description and specifications cards, reviews card with filter chips, the two rows.
- [ ] Browser check at both widths, scrolled.
- [ ] Full suite, typecheck, eslint. Commit `Product page: sections, reviews and the bar that stays`.

### Task 3: Browser check of every state

- [ ] On the dev server: a product with options, without options, out of stock, in a closed shop, with no reviews, with a video, on sale with an end, and the preview route. Screenshots at 1440 and 360 into `C:\Users\allth\Documents\balapasa-stitch-shop\product\built\`. Fix what is broken. Commit `Product page: fixes from the browser check`.
