# Home Spotlight Banner Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the Marketplace home page's slogan welcome card with an automatic spotlight banner built from featured and on-sale products, with up to 3 optional admin picture slides.

**Architecture:** A tolerant settings blob (`HOME_SPOTLIGHT_JSON`) holds the auto switch and custom slides. A pure ordering rule picks product slides; a server read in `home-market.ts` feeds it and `marketHomeData()` adds `spotlight` to `MarketHomeData`. A client `Spotlight` component draws the slides inside the existing welcome block (both width forms in the HTML, CSS picks one). Admin gets a "Home banner" settings tab plus a staff-only preview endpoint.

**Tech Stack:** Next.js 16.2 App Router, React 19, Prisma 7, Tailwind v4 + `src/app/market.css` (`mk-*` classes, `--th-*`/`--mk-*` tokens), Node 25 `node --test` on `.test.mjs` files that import import-free `.ts` files.

**Spec:** `docs/superpowers/specs/2026-12-10-home-spotlight-banner-design.md`

## Global Constraints

- Marketplace layout only. Do not change Classic (`Hero.tsx`, `HomeHero.tsx`) or shop pages.
- At most **4** slides in total; at most **3** custom slides.
- Product order: custom (admin order) → featured with live sale → other featured → other live sale by biggest rupee saving.
- "Featured" = `FEATURED_WHERE` from `src/lib/catalog/scope.ts` (owner decision).
- Never the shown deal of the day (`data.deal.id`), never sold out, never without an image, each product once, only products passing `isActive` + `listWhere(scope)`.
- One product slide per shop **when the marketplace is on**; the house shop (`scope.houseShopId`) and products with no shop are not capped. With the marketplace off there is no cap. *(planner's refinement of the spec's "one per shop" so a single-shop store still gets 4 slides.)*
- No slides at all → the welcome card is drawn exactly as today.
- Hero headline stays the page's only `h1`; visually hidden (`mk-sr`) when the banner shows.
- From 1024px: rotate every **6 s**, pause on hover/focus, arrows + dots + pause button. Under 1024px: scroll-snap swipe, **no auto-rotation**, dots. `prefers-reduced-motion`: never auto-rotate. One slide: no dots, arrows, or rotation.
- Custom slide pictures: plain `<img>` (as the popup). Product photos: `next/image`.
- Links/pictures in custom slides must start with `/` (not `//`) or `http://`/`https://`; anything else is dropped.
- Tests: `node --test` with **quoted globs** (`node --test "src/lib/catalog/*.test.mjs" "src/lib/*.test.mjs"`), never a bare directory. Baseline before this plan: **700 pass**.
- Tested `.ts` files have **no imports** (Node runs them directly).
- Work in the worktree `D:\nextjs\balapasa\ecommerce\.claude\worktrees\home-spotlight`, branch `home-spotlight`. Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A custom slide whose link is `javascript:…` or `//evil.com` → slide dropped, never rendered (Task 1 test).
2. A custom slide turned on but missing picture, link or alt text → not shown; the store still shows product slides (Task 1 test).
3. A single-shop store (marketplace off) with 6 featured products → 4 slides, not 1 (Task 2 test).
4. A sale that ends between page rebuilds → slide shows the regular price and no "Save" chip (Task 4 uses `shownPrice` with `onEnd`, as `DealOfDay` does; checked by hand in Task 4 step 6).
5. The deal of the day also featured → in the deal box only, not the banner (Task 2 test).

---

### Task 1: Spotlight settings

**Files:**
- Modify: `src/lib/site-settings-shared.ts` (types near `StorePopup` ~line 66; defaults/parser near `POPUP_DEFAULTS` ~line 331; `SiteSettings` ~line 121; `SITE_DEFAULTS` ~line 398; `SITE_SETTING_KEYS` ~line 435)
- Modify: `src/lib/site-settings.ts:~89` (add `spotlight: parseSpotlight(map.HOME_SPOTLIGHT_JSON)`)
- Modify: `src/app/api/admin/settings/route.ts` (add `'HOME_SPOTLIGHT_JSON'` to `PUBLIC_SITE_KEYS` so a save revalidates the storefront)
- Test: `src/lib/spotlight-settings.test.mjs`

**Interfaces:**
- Produces:
  ```ts
  export interface SpotlightCustom { enabled: boolean; image: string; href: string; alt: string }
  export interface HomeSpotlight { auto: boolean; slides: SpotlightCustom[] }   // slides.length <= 3
  export const SPOTLIGHT_DEFAULTS: HomeSpotlight  // { auto: true, slides: [] }
  export const SPOTLIGHT_MAX_CUSTOM = 3
  export function safeSpotlightUrl(u: unknown): string            // '' when not allowed
  export function parseSpotlight(json?: string | null): HomeSpotlight
  export function liveCustomSlides(s: HomeSpotlight): SpotlightCustom[]  // enabled with image, href, alt all non-empty
  // SiteSettings gains: spotlight: HomeSpotlight
  ```

- [ ] **Step 1: Write the failing tests** in `src/lib/spotlight-settings.test.mjs` (import from `./site-settings-shared.ts`):
  - `parseSpotlight(null)` and `parseSpotlight('not json')` deep-equal `{ auto: true, slides: [] }`.
  - `parseSpotlight('{"auto":false}').auto === false`; missing `auto` → `true`.
  - 5 slides in → 3 out, admin order kept.
  - `safeSpotlightUrl('/products?featured=true')` returns it; `'https://x.com/a.jpg'` returns it; `'javascript:alert(1)'`, `'//evil.com'`, `'data:image/png;base64,AA'`, `42` → `''`. Surrounding spaces trimmed.
  - A slide with `href: 'javascript:alert(1)'` parses with `href === ''`, and `liveCustomSlides` drops it.
  - `liveCustomSlides` keeps only slides with `enabled && image && href && alt.trim()`; a disabled complete slide is dropped.
  - `SITE_SETTING_KEYS` includes `'HOME_SPOTLIGHT_JSON'`.

- [ ] **Step 2: Run** `node --test src/lib/spotlight-settings.test.mjs` — expect FAIL (exports missing).

- [ ] **Step 3: Implement** the interfaces above in `site-settings-shared.ts`, following `parsePopup`'s tolerant style; wire `spotlight` into `SiteSettings`, `SITE_DEFAULTS`, `SITE_SETTING_KEYS`, the loader in `site-settings.ts`, and `PUBLIC_SITE_KEYS` in the settings route.

- [ ] **Step 4: Run** `node --test "src/lib/catalog/*.test.mjs" "src/lib/*.test.mjs"` — expect all pass (700 + new), and `npx tsc --noEmit` — no new errors.

- [ ] **Step 5: Commit** — `Spotlight: the home banner settings and their parser`.

---

### Task 2: The slide-ordering rule

**Files:**
- Modify: `src/lib/catalog/hero-picks-rules.ts` (add below `orderHeroPicks`; reuse `heroSaleLive` and the private `soldOut` in the same file — the file must stay import-free)
- Test: `src/lib/catalog/spotlight-rules.test.mjs`

**Interfaces:**
- Produces:
  ```ts
  export interface SpotlightPickInput extends HeroPickInput { shopId: string | null; images: string[] }
  export type SpotlightPick<T> = { product: T; label: 'On sale' | 'Featured' }
  export function orderSpotlight<T extends SpotlightPickInput>(
    input: { featured: readonly T[]; sales: readonly T[] },   // featured: ranked order (rankScore desc); sales: any order
    opts: { now: Date; take: number; excludeId?: string | null; marketplace: boolean; houseShopId: string | null },
  ): SpotlightPick<T>[]
  ```
  `take` is the product slots left after custom slides (4 − custom count, floored at 0). Label is `'On sale'` when `heroSaleLive(p, now)`, else `'Featured'`. Groups: featured∧live-sale (featured order) → featured not live (featured order) → sales not featured that are live, sorted by `price − salePrice` desc, ties by input order. Skips: `excludeId`, sold out, `images.length === 0`, duplicates, and — when `marketplace` — a second product of a shop whose `shopId` is non-null and ≠ `houseShopId`.

- [ ] **Step 1: Write the failing tests** (fixtures in the style of `hero-picks-rules.test.mjs`):
  - order: featured-on-sale before featured-plain before sale-only.
  - sale-only group ordered by rupee saving: saves 500 before saves 200 (not by percent).
  - `excludeId` product never appears even when featured and on sale.
  - sold-out (`stock: 0`, `trackInventory: true`) excluded; `trackInventory: false, stock: 0` kept.
  - product with `images: []` excluded.
  - same product in both lists appears once, labelled `'On sale'`.
  - featured product whose sale has ended (`salePriceExpiresAt` in the past) is `'Featured'`, in the plain-featured group.
  - marketplace on: two products of shop `s1` → only the first; two of `houseShopId` → both; two with `shopId: null` → both.
  - marketplace off: six featured of the same shop, `take: 4` → 4 picks.
  - `take: 0` → `[]`; `take: 2.7` → 2.

- [ ] **Step 2: Run** `node --test src/lib/catalog/spotlight-rules.test.mjs` — expect FAIL.

- [ ] **Step 3: Implement** `orderSpotlight` per the Interfaces block.

- [ ] **Step 4: Run** both globs — all pass.

- [ ] **Step 5: Commit** — `Spotlight: which products the banner shows, as a tested rule`.

---

### Task 3: Server read and page data

**Files:**
- Modify: `src/lib/catalog/home-market.ts` (new section `// ── Spotlight (the home banner) ──`)
- Modify: `src/components/home/market/types.ts` (slide types; `MarketHomeData.spotlight`)
- Modify: `src/app/(shop)/page.tsx` (`marketHomeData()`)

**Interfaces:**
- Consumes: `orderSpotlight`, `SpotlightPickInput` (Task 2); `liveCustomSlides`, `HomeSpotlight`, `SPOTLIGHT_MAX_CUSTOM` (Task 1).
- Produces:
  ```ts
  // types.ts
  export type SpotlightSlide =
    | { kind: 'custom'; image: string; href: string; alt: string }
    | { kind: 'product'; label: 'On sale' | 'Featured'; product: CardProduct }
  // MarketHomeData gains: spotlight: SpotlightSlide[]

  // home-market.ts
  export const SPOTLIGHT_SLIDES = 4
  export async function spotlightPicks(scope: ShopScope, opts: { take: number; excludeId: string | null; now: Date }): Promise<SpotlightPick<SpotlightRow>[]>
  // SpotlightRow = Prisma.ProductGetPayload<{ select: typeof SPOTLIGHT_SELECT }>, where SPOTLIGHT_SELECT
  // spreads PUBLIC_CARD_SELECT, so a SpotlightRow is accepted by toCard as a CardRow
  ```
  `spotlightPicks` reads two candidate lists with `isActive: true` and `listWhere(scope)`: featured (`FEATURED_WHERE`, `orderBy rankScore desc, id asc`, `take 60`) and live sales (same live-sale `where` as `flashDeals`, `take 200`), selecting `PUBLIC_CARD_SELECT` plus `shopId`, `salePriceStartsAt`, `salePriceExpiresAt`, `trackInventory` (whatever `PUBLIC_CARD_SELECT` lacks for `SpotlightPickInput`), then returns `orderSpotlight(...)` with `marketplace: scope.marketplace`, `houseShopId: scope.houseShopId`. When `take <= 0` it returns `[]` without querying.

- [ ] **Step 1: Implement** the types and `spotlightPicks`.

- [ ] **Step 2: Wire into `marketHomeData()`**: custom slides = `liveCustomSlides(settings.spotlight).slice(0, SPOTLIGHT_MAX_CUSTOM)` (shown whether or not `auto` is on); if `settings.spotlight.auto`, run `spotlightPicks(scope, { take: SPOTLIGHT_SLIDES − custom.length, excludeId: <the deal id when data.deal is non-null>, now })` after the existing `Promise.all` (it needs the deal), `.catch(() => [])`; map picks with the existing `card` helper. `spotlight = [...custom slides, ...product slides]`.

- [ ] **Step 3: Verify** `npx tsc --noEmit` — no new errors; both test globs pass.

- [ ] **Step 4: Commit** — `Spotlight: the home page reads its banner slides on the server`.

---

### Task 4: The banner on the page

**Files:**
- Create: `src/components/home/market/Spotlight.tsx` (`'use client'`)
- Modify: `src/components/home/market/Welcome.tsx`
- Modify: `src/components/home/market/MarketHome.tsx:~110-115`
- Modify: `src/app/market.css` (welcome block rules ~1511-1745; new `mk-spot*` rules)

**Interfaces:**
- Consumes: `SpotlightSlide` (Task 3); `shownPrice` (`@/lib/market/card`), `formatPrice`, `productHref`, `Btn`.
- Produces: `export default function Spotlight({ slides }: { slides: SpotlightSlide[] })`; `Welcome` gains prop `spotlight: SpotlightSlide[]`.

- [ ] **Step 1: Welcome changes.** When `spotlight.length > 0`: the phone strip renders `<Spotlight>` instead of the visible `h1` strip (place it before the quick links); the middle grid column renders `<Spotlight>` instead of the card; the hero headline renders once as `<h1 className="mk-sr">`. Both `<Spotlight>` instances are in the HTML; CSS shows one per width (use wrapper classes `mk-spot-ph` / `mk-spot-wide` hidden/shown at the existing 1024px breakpoint — the same pattern as `mk-wel-strip` / `mk-wel-card`). When `spotlight.length === 0` render exactly as today. The Featured shops tiles no longer render inside the card when the banner shows.

- [ ] **Step 2: MarketHome change.** Pass `spotlight={data.spotlight}` to `Welcome`; make `ShopsShelf` `always` true when `data.spotlight.length > 0` (tiles left the card) — otherwise keep `!welcome`.

- [ ] **Step 3: Spotlight component.** Region `aria-roledescription="carousel"`, `aria-label="Spotlight"`; each slide `role="group"`, `aria-roledescription="slide"`, `aria-label="n of m"`. Product slide: whole slide a link to `productHref(undefined, slug)`; eyebrow label; name (2-line clamp); price via `shownPrice({ price, salePrice, saleEndsAt }, ended)` with struck was-price and `Save Rs X` chip only while `was !== null`; shop name when `product.shop`; "Shop now" `Btn` (hidden under 1024px); photo with `next/image` (`fill`, `sizes="(max-width:1024px) 40vw, 320px"`, first slide `priority`) on a rounded plate. Custom slide: link wrapping `<img src alt>` cover-cropped. Panel colour cycles across three palette tints by slide index (builder picks the tokens from `--th-*`/`--mk-*`). Movement (wide instance): `setInterval` 6000 ms advancing index, cleared while hovered/focused-within, while paused by the button, when `matchMedia('(prefers-reduced-motion: reduce)').matches`, and when `slides.length < 2`; arrows and dots set the index. Phone instance: CSS `scroll-snap-type: x mandatory`, dots update from scroll position (IntersectionObserver or scrollLeft), no timer. One slide: no dots/arrows/pause.

- [ ] **Step 4: CSS.** `mk-spot*` rules in `market.css`: wide banner fills the middle column at the card's current height (no layout shift versus today); phone slide aspect about 2:1 with text left / photo right; custom slide `object-fit: cover` (wide ~2.4:1, phone ~2:1).

- [ ] **Step 5: Verify build** `npx tsc --noEmit` and `npm run lint` (no new errors in touched files), then `npm run build` succeeds.

- [ ] **Step 6: Verify by eye.** Copy `D:\nextjs\balapasa\ecommerce\.env.local` into the worktree (do not commit it), `npm run dev`, open `/` at 1280px and 390px (use the `/browse` skill for screenshots). Check: banner shows with slides; rotation at 1280 pauses on hover; no rotation at 390; only one `h1` in the DOM; deal-of-the-day product not in the banner; with featured/sale data absent and no custom slides the old card appears; temporarily setting a slide's `saleEndsAt` a few seconds ahead (in devtools/React props or a test product) shows the regular price after it ends. Note any check that could not run and why.

- [ ] **Step 7: Commit** — `Spotlight: the banner in the Marketplace welcome block`.

---

### Task 5: Admin "Home banner" tab and preview

**Files:**
- Modify: `src/app/(admin)/admin/settings/page.tsx` (tab list ~line 153; new `HomeBannerSection` beside `NoticesSection` ~line 1678)
- Create: `src/app/api/admin/spotlight-preview/route.ts`
- Modify: `src/lib/catalog/home-market.ts` only if a shared helper is needed (prefer reusing `spotlightPicks`)

**Interfaces:**
- Consumes: `parseSpotlight`, `SPOTLIGHT_DEFAULTS`, `SPOTLIGHT_MAX_CUSTOM`, `liveCustomSlides` (Task 1); `spotlightPicks`, `dealOfDay`, `SPOTLIGHT_SLIDES` (Task 3); `requireRole`, `getShopScope`, `getSiteSettings`.
- Produces: `GET /api/admin/spotlight-preview` → `200 { slides: Array<{ kind: 'custom'; href: string; image: string } | { kind: 'product'; label: string; name: string; slug: string; shop: string | null }> }`, `401/403` via `requireRole('MANAGER')`. Uses **saved** settings and the same rule/inputs as the home page (deal excluded when live).

- [ ] **Step 1: Preview route.** Implement as above; `export const dynamic = 'force-dynamic'`.

- [ ] **Step 2: Settings tab.** New tab `{ id: 'spotlight', label: 'Home banner', desc: 'Top of the home page' }` rendering `HomeBannerSection` that loads `HOME_SPOTLIGHT_JSON` from `/api/admin/settings`, and offers: `ToggleSwitch` "Automatic product slides"; up to 3 custom slide rows each with a picture picker (generalise `PopupImagePicker` with a `label`/`hint`/`title` prop rather than copying it), link URL, alt text (marked required when a picture is set), on/off, up/down reorder, remove; "Add custom slide" disabled at 3. Hint text: "Wide picture, about 2.4:1. Phones crop it to about 2:1, so keep the important part in the middle." On submit `onSave('spotlight', { HOME_SPOTLIGHT_JSON: JSON.stringify(state) })`; after a successful save re-fetch the preview. A "Showing now" list renders the preview response (custom: thumbnail + link; product: label, name, shop), or "No slides — the home page shows your hero text." when empty.

- [ ] **Step 3: Verify** `npx tsc --noEmit`, `npm run lint`, `npm run build`; in the dev server sign in as admin, add a custom slide with a `javascript:` link and confirm it does not appear in "Showing now" after save; tick a product featured and confirm it appears.

- [ ] **Step 4: Commit** — `Spotlight: the Home banner settings tab and its preview`.

---

### Task 6: Whole-branch check

- [ ] **Step 1:** `node --test "src/lib/catalog/*.test.mjs" "src/lib/*.test.mjs"` — all pass (700 + new); report counts.
- [ ] **Step 2:** `npm run lint` and `npm run build` — succeed.
- [ ] **Step 3:** Add a short `docs/superpowers/notes/2026-12-10-home-spotlight-deploy.md`: new setting key `HOME_SPOTLIGHT_JSON` (no migration; defaults to auto on), what the owner sees, how to turn it off (Settings → Home banner → automatic off and no custom slides → old card).
- [ ] **Step 4: Commit** — `Spotlight: deployment note`.
