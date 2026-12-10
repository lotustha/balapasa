# Home spotlight banner — design

Date: 2026-12-10 · Branch: `home-spotlight` (from `origin/master` 9390d8a) · Status: approved by owner 2026-12-10

## Intent and why

The home page's top block still shows the placeholder slogan "Where Tech Meets Beauty" with a
sub-heading and two buttons. Big multi-vendor marketplaces (Daraz, Amazon, AliExpress, Temu) do not
open with a brand slogan: the top spot is a campaign/offer banner next to categories and deals.
The owner wants Bala Pasa to follow that pattern.

The owner runs the store alone and will not make banner graphics. So the banner must **fill itself
from products already in the store** and look like a campaign without anyone designing anything.
A hand-made picture is an optional extra, never required.

## Goals

- Replace the welcome card's slogan with a rotating **spotlight banner** in the Marketplace layout.
- Slides are built automatically from products: featured first, then products on a live sale.
- Zero ongoing work for the owner. Ticking "featured" on a product is the only lever, and it
  already exists (see "Which featured counts" below).
- Optional: up to 3 custom slides (picture + link) the admin can add, shown first.
- No layout shift: the banner is rendered on the server with the page; the first slide's picture
  loads with priority.

## Non-goals

- The Classic theme's hero (`Hero.tsx`, `HomeHero.tsx`) is not changed.
- Seller shop pages and shop sites are not changed.
- No AI-generated pictures (piece 5 is unbuilt; possible later upgrade on top of this).
- No paid "spotlight" slots for sellers (possible later).
- No scheduling of custom slides by date (on/off only).

## Anti-goals (would make this a failure even if it works)

- A banner that is empty, broken, or shows a placeholder when nobody has configured anything.
- A slide pointing at a sold-out product or a sale that has ended.
- The same product in the banner and in the deal-of-the-day box next to it.
- Content jumping as the banner loads, or a phone banner that moves on its own while the shopper reads.
- Losing the page's single `h1`.

## Approaches considered

1. **Automatic spotlight from products, optional custom slides (chosen).** No ongoing work; looks
   like a campaign; updates as featured/sale products change. Costs a product-picking rule and a
   slide design that works with ordinary product photos.
2. **Uploaded banners only, featured-products row as fallback.** The owner would nearly always be
   in the fallback, which duplicates the existing product shelves and does not look like a campaign.
3. **AI-made banner pictures.** Most Daraz-like, but depends on unbuilt piece 5 and costs per
   picture. Left as a later upgrade.

The owner chose 1 on 2026-12-10.

## How it works today (master)

- `src/components/home/market/Welcome.tsx`:
  - from 1024px: category rail | welcome card (hero headline as `h1`, sub-heading, two buttons,
    and the Featured shops tiles when the `featuredShops` section is on) | deal of the day.
  - under 1024px: a one-line strip with the headline (`h1`), quick links, then deal of the day.
- `MarketHome.tsx`: the `ShopsShelf` is drawn only under 1024px when the welcome block is present
  (`always={!welcome}`), because from 1024px the tiles sit in the welcome card.
- Hero text comes from `settings.hero` (`src/lib/site-settings-shared.ts`, `HERO_DEFAULTS`).
- `src/lib/catalog/hero-picks-rules.ts` already has `heroSaleLive` and a sold-out check plus an
  ordering rule (deal → live sales → popular) used by the Classic banner hero.
- The promo popup (`StorePopup`) already stores an admin-chosen image URL in site settings and is
  drawn with a plain `<img>` because admin URLs are not whitelisted for `next/image`.

## The design (owner decisions marked, everything else is the builder's / my call)

### Where it sits

- **From 1024px:** the welcome card (middle column) becomes the banner. Category rail stays left,
  deal of the day stays right. When there is no deal of the day, the banner takes the extra width
  (as the card does today with `mk-wel-nodeal`).
- **Under 1024px** (owner agreed: under the category row): the headline strip is replaced by the
  banner; order becomes category row → banner → quick links → deal of the day. The category row is
  its own theme section (`categories`); it comes before `welcome` in the default `marketHome`
  order. If a theme moves sections, the banner moves with the welcome block. *(my call)*
- **Featured shops tiles** leave the welcome card. The existing `ShopsShelf` is drawn at every
  width when the section is on (`always` true). *(my call: the banner needs the card's space; the
  shelf already exists.)*

### The `h1`

The hero headline from Settings stays the page's only `h1`, rendered once and visually hidden
(screen readers and search engines still read it). *(my call: keeps SEO and the one-`h1` rule
without spending banner space on the slogan.)* The sub-heading and the two hero buttons are no
longer drawn in the Marketplace layout when the banner has slides.

### Which featured counts

Two flags exist: `isFeatured` (set on a product by its shop's catalog run, or on the platform's own
products from the admin product form) and `featuredByAdmin` (the admin's pick, on any product).
The storefront's `FEATURED_WHERE` (`src/lib/catalog/scope.ts`) treats either as featured.
**Owner decided (2026-12-10): use `FEATURED_WHERE` as is** — either flag counts, the same as the
Featured shelf. The one-slide-per-shop limit keeps any single seller from taking the banner.

### Which slides, in what order *(my call, within the owner's "featured first, then sales")*

Up to **4 slides** in total:

1. Custom slides the admin has turned on, in the admin's order (0–3).
2. Featured products with a live sale.
3. Other featured products.
4. Other products with a live sale, biggest saving (in rupees) first.

Inside groups 2 and 3, products are ordered by the same `rankScore` the home rows use, and **at
most one product slide per shop** (the existing `spreadShops`/`rankedRow` helpers decide this
elsewhere; reuse them). *(my call: no single seller takes the whole banner.)*

Rules for product slides:
- never the deal-of-the-day product *as shown* (`data.deal`, which has its own box next to the
  banner). A product flagged deal of the day whose sale is not live is not shown in the box, so it
  may appear in the banner like any other product. *(my call)*
- never a sold-out product (same test as `soldOut` in `hero-picks-rules.ts` / `isSoldOut`);
- a product appears once;
- only products that are publicly visible on the storefront (same visibility rules the home page's
  other product reads use — published, not blacklisted, shop not on holiday/closed as those rules
  already decide);
- only products with at least one image.

Written as a pure rule with tests, next to `hero-picks-rules.ts` (reusing `heroSaleLive` and the
sold-out test rather than copying them; the sold-out `const soldOut` there is private today and
is to be exported).

**When there are no slides at all** (nothing featured, nothing on sale, no custom slides): the
welcome card is drawn exactly as today (headline, sub-heading, buttons). So an unconfigured store
never shows an empty banner.

### What a product slide looks like

```
┌──────────────────────────────────────────────────┐
│  SPOTLIGHT                         ┌──────────┐  │
│  Sony WH-1000XM5 Wireless          │          │  │
│  Headphones                        │  photo   │  │
│  Rs 38,000  ̶R̶s̶ ̶4̶5̶,̶0̶0̶0̶                 │          │  │
│  [ Save Rs 7,000 ]                 └──────────┘  │
│  by Tech Hub Nepal                               │
│  [ Shop now ]                       ● ○ ○ ○      │
└──────────────────────────────────────────────────┘
```

- A coloured panel from the active theme's palette, product photo on the right on a soft rounded
  plate (product photos are usually on white; the plate keeps that from looking cut out).
- Eyebrow: "On sale" for a live sale, otherwise "Featured". *(my call)*
- Product name (2 lines max), price, the was-price struck through and a "Save Rs X" chip when on a
  live sale; the shop's name in the marketplace (when the product has a shop); a **Shop now**
  button. The whole slide links to the product.
- Under 1024px the same parts stacked tighter: photo on the right, text on the left, button
  dropped (the slide itself is the link). *(my call)*
- Panel colours vary slide to slide across the theme's palette so consecutive slides look
  different. *(my call)*

### What a custom slide looks like

The admin's picture filling the slide (cover-cropped), linked to the admin's URL, with the admin's
alt text. No text drawn over it. Picture shape guidance shown in the admin: wide, about 2.4:1 on a
computer; the same picture is cropped to the phone's shape (about 2:1), so keep the important part
in the middle. *(my call: one picture per slide keeps the admin to one upload.)*

### Movement

- **From 1024px:** rotates every 6 seconds; pauses while the pointer is over it or focus is inside
  it; previous/next arrows and dots.
- **Under 1024px:** horizontal swipe with scroll-snap, **no automatic rotation**; dots show position.
- `prefers-reduced-motion`: no automatic rotation at any width.
- One slide: no dots, no arrows, no rotation.
- Accessible carousel pattern: region with a label ("Spotlight"), each slide labelled
  "n of m", a pause control from 1024px while it rotates.

### Admin

A new **Home banner** section in Admin → Settings:

- **Automatic product slides**: on/off (default on).
- **Custom slides** (0–3): each with picture (existing gallery picker / image upload used by the
  popup), link URL, alt text (required when a picture is set), on/off; reorder by up/down buttons.
- A read-only list **"Showing now"** with the slides the home page would show at this moment (in
  order), so the owner can see the effect of ticking "featured" without leaving the page. It reflects
  **saved** settings only, read from a small staff-only endpoint that runs the same server function
  as the home page; it refreshes after a save. *(my call)*

Stored in the site settings record next to `popup`, with defaults (auto on, no custom slides) so
existing stores need no migration of data. Custom slide pictures are drawn with a plain `<img>`
(as the popup does); product photos use `next/image` as product cards do.

### Data and caching

Slides are computed on the server in `marketHomeData()` (`src/app/(shop)/page.tsx`), from a read
function placed with the other shared reads in `src/lib/catalog/home-market.ts`, and added to
`MarketHomeData` as `spotlight: SpotlightSlide[]`. Since the rule depends on whether a sale is live, it is evaluated
when the page is built and the page's existing revalidation applies; a slide whose sale ends
between rebuilds is drawn at the regular price (same approach as the deal-of-the-day `shownPrice`)
and loses its "Save" chip. Saving the Home banner settings revalidates the home page as other
settings saves do.

## Constraints

- Next.js 16 / React 19 conventions in this repo (see `AGENTS.md`, `node_modules/next/dist/docs/`).
- Tailwind v4 tokens; the Marketplace layout's own `mk-*` CSS classes and theme palette variables.
- Both welcome forms are in the HTML and CSS chooses one per width (existing pattern) — the banner
  must follow it so cached pages serve every width without shift.
- Pure rules tested with plain `.test.mjs` files as the rest of `src/lib/catalog`.

## Left to the builder

- Exact component split (e.g. `Spotlight.tsx` client component for movement, server-side slide
  building), CSS class names, and how the palette colours are picked per slide.
- Exact settings shape/field names and the admin form layout, following the popup section's style.
- How "publicly visible" is applied — reuse whatever the home page's existing product reads use.
- Tests: the slide rule (ordering, exclusions, cap of 4, empty case) and the settings defaults/parse.
