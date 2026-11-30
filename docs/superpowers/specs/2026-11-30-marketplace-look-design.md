# The Marketplace look: a new storefront layout, shop logos, store page templates

Date: 2026-11-30
Status: draft, awaiting owner approval
A design piece that sits across pieces 3 and 4 of turning Bala Pasa into a multi-vendor
platform. It changes how the storefront looks and is arranged. It changes no rule about who is
visible, who can be ordered from, what anything costs or how an order is made.

## Where this sits

Piece 3 (`2026-11-29-vendor-catalog-storefront-design.md`) built the marketplace face behind
the setting `VENDOR_LISTINGS_LIVE`: the shop's name on cards, the "Sold by" box, follows, the
"From shops you follow" row, a store page per shop, the shops list, featured shops, ranking,
tiers, the "not taking orders right now" state. Piece 4 (`2026-11-30-vendor-selling-design.md`)
adds selling: a cart grouped by seller, one checkout that becomes one cash-on-delivery order
(a package) per shop, "Sponsored" positions, a measured tier.

Those pieces put marketplace parts into a storefront that still looks like one boutique: a
floating glass header, a full-screen animated hero, soft rounded cards, no search box on a
phone, no category navigation, no link to the shops list anywhere in the header or the phone's
bottom bar, and no footer at all on a phone. The owner's request is "I think we require multi
vendor type look", and then: "each shop have their own logo, redesign full system, wiht option
to shop page wise template which user can coose from, all page redesign, complete test, by ur
self".

This piece designs that look as a new storefront layout called **Marketplace**, selectable in
the existing Appearance system and off until the owner publishes it. A mockup of it exists at
`.superpowers/sdd/2026-11-30-marketplace-look/marketplace-look.html` (twelve screens, five
colour themes, phone and desktop frames, the four store templates, the seller's Shop appearance
screen). The mockup shows the direction. Where the mockup and this document differ, this
document wins; the differences are listed under "Differences from the mockup".

Decisions already made. They are binding. The table after the list says where each applies.

1. The storefront gets the look and structure shoppers expect from a multi-vendor
   marketplace: a dense, browsable front door (a prominent search with a products or shops
   scope, category navigation always at hand, deal and flash rows, featured and followed
   shops, "Sponsored" positions, rows by category), seller identity visible everywhere, a cart
   and checkout grouped by seller, and an account area with followed shops and per-package
   orders.
2. It is an original design. It follows marketplace conventions and copies nobody's colours,
   logo, artwork, exact layout or wording. Bala Pasa keeps its name and the brand colours of
   its own tokens.
3. It ships as a new selectable storefront layout in the existing theme system, off by
   default, previewable by the admin before it is switched on. The current layouts and all six
   colour themes keep working exactly as today. The new layout works with every colour theme
   through the tokens.
4. Mobile first. Every page works at 360px with a bottom navigation or an equivalent
   thumb-reachable structure, touch targets of at least 44px, and no sideways page scroll.
   Then 768, 1024, 1440.
5. Real data only. Every element maps to data the site has or that pieces 3 and 4 define. A
   common marketplace element with no data behind it is left out and listed as a possible
   later addition.
6. Accessibility: 4.5:1 text contrast, visible focus, labels, alt text, reduced motion
   respected, colour never the only signal. No emoji as icons.
7. Performance: the new layout does not defeat today's page caching, adds no layout shift,
   and images keep the existing optimisation.
8. The mobile apps are not redesigned here.
9. Every UI task loads the `ecommerce:ui-ux-pro-max` and `frontend-design:frontend-design`
   skills.
10. The owner's second message, read as:
    a. Every shop has its own logo and a cover image, uploaded by the shop's owner or manager
       in the vendor panel, with size and type limits and a generated letter mark when none is
       uploaded. The logo appears wherever the shop is named with room for it.
    b. Each shop chooses a store page template from a small set (four here) and an accent
       colour from a safe list, previews it with its own products before saving, in a new
       "Shop appearance" area of the vendor panel. Owner and manager only. Templates only
       arrange real data and cannot hide the platform's required elements. The house shop uses
       the same mechanism.
    c. The Marketplace layout covers every customer-facing page, listed route by route below.
       The vendor panel and the admin keep their structure and get a consistent visual refresh
       as a final phase.
    d. The work ends with a complete verification run with no owner involvement, and a written
       results table.

| Decision | Where it applies in this document |
|---|---|
| 1 | Shell, Product card, every screen under "Screens" |
| 2 | Shop identity (the awning), Tokens, Differences from the mockup, Anti-goals |
| 3 | The layout system, Preview and switching on, Performance and caching |
| 4 | Shell (bottom navigation, action bar), responsive rules of every screen |
| 5 | The "Data" line of every screen, Left out |
| 6 | Tokens, Accessibility rules |
| 7 | Performance and caching, Uploads |
| 8 | Mobile apps |
| 9 | The plan |
| 10a | Shop identity, Data, Uploads |
| 10b | Store page templates, Vendor panel: Shop appearance |
| 10c | Route table, Phase C |
| 10d | The complete verification |

## Intent

Make Bala Pasa look and read like a place where many shops sell, without changing one pixel
of today's store until the owner publishes the new layout.

A shopper on a phone should be able to search from any page, reach any category in one tap,
find a shop by name, tell at a glance who sells each product, and finish a purchase with the
main button under their thumb. A seller should be able to hang their own sign: a logo, a
cover, a colour and one of four ways of arranging their store page.

## Goals

- One new layout, "Marketplace", that an admin can preview on real pages with real data and
  then publish or abandon. Publishing it and going back are the same control, and a change
  of layout is always its own confirmed step: it can never ride along with a colour change.
- Every customer-facing page in the new layout: 42 routes, plus the not-found page, the error
  page, empty states, the header, the footer and the phone navigation.
- The new layout readable and correct in all six colour themes and with any palette the admin
  picks, including the dark one, held to 4.5:1 for text.
- Seller identity as one component at five sizes, used on cards, the product page, store
  pages, the shops list, the home page, cart groups and order packages.
- Shop logo and cover upload for a shop's owner or manager, checked and re-encoded on the
  server, with a letter mark in the shop's colour when there is no logo.
- Four store page templates and nine accent colours, chosen and previewed in the vendor
  panel, stored on the shop.
- The phone gets what it lacks today: a search box that is always there, a Categories entry,
  a Shops entry, a footer with the policy links, and the page's main action in a bottom bar.
- The things on today's pages that are not true are not carried into the new layout: the
  24-hour countdown that is invented when no deal has an end time, the "Selling fast" bar,
  the "4.9 rating" figure, the newsletter box that saves nothing, the fixed trust claims, the
  made-up "You might also like" products in the cart, the heart on a card that does nothing.
- A vendor panel and an admin that look like one product with the storefront, without a
  change to where anything is.
- A verification that one agent can run alone and that leaves a table of results.

## Non-goals

- Any change to visibility, ordering, ranking, prices, tiers, follows, the daily limit,
  commission, couriers or credit. Pieces 3 and 4 own those.
- Building the cart grouping, the split checkout, packages or sponsored positions. Piece 4
  builds them. This piece says how they look in the Marketplace layout and restyles them once
  they exist (Phase B).
- A redesign of either Flutter app (decision 8).
- New features with no data: an image banner slider, category sub-menus, seller chat,
  vouchers, coins, live streams, "sold" counts, shop descriptions, public product Q&A, brand,
  rating or seller filters, per-item select boxes in the cart, a newsletter.
- Changing the Classic layouts, including fixing defects in them. Low-contrast grey text,
  buttons under 44px, emoji status icons and the items under "Goals" above stay as they are
  in Classic. They are fixed only inside the Marketplace layout.
- A free-form page builder for sellers. A seller picks one of four templates and one of nine
  colours.
- Moderation of seller images before they show. The admin can remove a shop's images after
  the fact (question 7).
- Devanagari type. The bundled fonts are Latin only.
- Restructuring the vendor panel or the admin: no moved pages, no renamed navigation.

## Anti-goals

These make the work a failure even if everything functions:

- The live look changing before the owner switches. With the published theme's layout still
  Classic, a shopper must not be able to tell this piece was built: same pages, same
  arrangement, same colours, same order of products, same text.
- Any existing layout or theme breaking: one of the six presets, one of the per-block choices
  (header, hero, card, grid, categories, footer), or a saved custom palette rendering
  differently in Classic.
- A copied look: another marketplace's orange, its logo shapes, its artwork, its exact page
  arrangement or its phrases.
- Invented features or facts: a chat button, a voucher wallet, a "sold" count, a rating the
  site did not compute, a countdown to a time nobody set, a trust claim nobody configured.
- Slower pages or layout shift: a cached page becoming per-visitor because the layout read a
  cookie; a row that pops in and pushes content down; a header whose height changes after
  load; images served unoptimised that are optimised today.
- A phone layout that needs sideways scrolling, at 360px, on any page, in any state.
- A template that hides what the platform requires: the shop's name, the Follow button, the
  "Not taking orders right now" notice, a "Sponsored" label.
- A seller able to change another shop's logo, cover, template or colour, or to make the
  site serve a file that is not the image it claims to be.
- A seller's upload or save able to slow or empty the store for everyone: by clearing every
  cached page on each save, by decoding large pictures side by side in the process that
  serves the store, or by filling the disk with files nobody saved.
- A shopper in the Marketplace layout shown a cart or checkout that says something other
  than what will happen: one "Place order" where three cash-on-delivery orders will be made,
  a payment choice that will be ignored, a dead button with no reason beside it.
- Search engines losing what they read today (title, description, canonical address, Open
  Graph tags, the JSON-LD blocks) because a page gained a Marketplace arrangement.
- Text that passes in Aurora and fails in Bolt or Midnight.
- The verification claiming a page was checked when it was not opened.

## Constraints

- Everything in pieces 1 to 4's constraints still holds: Next.js 16.2 App Router (read
  `node_modules/next/dist/docs/` first, per `AGENTS.md`), React 19, Prisma 7, Tailwind v4,
  sessions as a JWT in the `auth-token` cookie, additive schema changes through
  `npx prisma db push`, a repository that deploys itself on every push to `master`.
- **Two theme systems exist.** The old "Theme Color" (`src/lib/themes.ts`, setting
  `STORE_THEME`, eight accents, applied by the root layout to every page including admin and
  vendor) and the current theme system (`src/lib/theme/`, setting `THEME_JSON` holding
  `{ published, draft }`). This piece builds on the second and leaves the first alone.
- **"Layout" today is six separate choices**, not one name: header (floating, bar, minimal),
  hero (showcase, banner, editorial, compact), card (glass, compact, minimal, bold), grid
  (spacious, cozy, dense), categories (tiles, circles, strip), footer (classic, dark,
  minimal). A preset is a starting bundle of those plus palette, font, corners, decoration
  and chrome colour. There are six presets: aurora (the live look), bazaar, atelier,
  midnight (dark), bloom, bolt.
- **The preview is in the browser.** The Appearance editor shows the real storefront in an
  iframe and posts the draft theme to it; `ThemeProvider` re-skins the page without saving
  anything. So today a draft can only change what client code decides from `useTheme()` or
  what CSS decides from attributes. A server component cannot see the draft.
- **Caching is route-level.** `/` is rebuilt at most every 300 seconds, a product page every
  300, `/deals` every 60; `/products`, `/shop/<slug>` and `/shops` are rendered per request.
  The shop layout never reads the login cookie unless maintenance is on, so cached pages are
  the same HTML for everyone. The published theme is baked into that HTML. Publishing a theme
  and saving public settings call `revalidatePath('/', 'layout')`.
- **Contrast today is below this piece's bar.** The accent used as text is only guaranteed
  3.6:1, and white on the Aurora green `#16A34A` is about 3.3:1. Grey text at `slate-300` and
  `slate-400` in 9 to 11px is used several hundred times.
- **There is no global focus style.** `outline-none` is common and most links rely on the
  browser's default.
- **The phone has no footer and no search box.** The footer is hidden below 768px; the
  bottom bar has Home, Shop, Cart, Wishlist, Account; the header's search is an icon.
- **The 404 and error pages are outside the shop layout** (`src/app/not-found.tsx`,
  `src/app/error.tsx`), so they have no header, no theme, and hard-coded green.
- **A shop has a logo column and nothing else to show.** `Shop.logo` exists; there is no
  cover, template, colour or description. The vendor API accepts `logo` as any string up to
  500 characters in two places (`createShop` behind `POST /api/vendor/shops`, and
  `updateShop` behind `PATCH /api/vendor/shops/[shopId]`), and no screen sends it, so no
  seller can set a logo today, but a hand-made request can point one at any address.
- **There is one small rate limiter** (`src/lib/rate-limit.ts`: `blockedFor`,
  `recordAttempt`, in memory, one process) and only the sign-in routes use it. The
  middleware checks only that somebody is signed in for `/api/vendor/*`.
- **The store's structured data is JSON-LD in `<script>` elements**: the root layout's two
  blocks, the `OnlineStore` block in `(shop)/page.tsx`, the product, breadcrumb and FAQ
  blocks in `ProductView.tsx`, and the FAQ block in `faq/page.tsx`.
- **The deploy runs `prisma db push` only when `schema.prisma` differs between the commit it
  was on and the one it pulled** (`.github/workflows/deploy.yml`), for two sites with their
  own databases. A run that stops after its `git reset --hard` and is run again sees no
  difference and skips the push.
- **Piece 4 is planned from the same branch tip** and rewrites the same cart, checkout,
  orders, card and schema files. The two pieces must be one line of history, not siblings.
- **The existing image upload is not safe to reuse for sellers.** `POST /api/upload/image`
  has no sign-in check, no size limit, trusts the declared type and accepts SVG, which is
  then served from the site's own address. `POST /api/admin/upload` needs staff. Neither
  resizes or re-encodes: `saveFile` (`src/lib/upload.ts`) writes the bytes as they came.
  `sharp` is installed and not used by any app code.
- **Requests under `/api/vendor/` pass through the middleware**, which buffers a body and
  cuts it at 10 MB.
- **The product page is one 1,776-line client component** and the checkout one of 1,699
  lines. The cart, the wishlist and every account page are client pages that each repeat
  their own background, card and empty-state markup.
- **Categories are flat.** There is no parent and child, so no category tree. A category's
  `icon` is an emoji string.
- **There is no banner or slide model.** The hero is text from settings.
- Shop logos on any host are drawn with a plain `<img>` on purpose (`ShopTile.tsx`), because
  the image optimiser only accepts whitelisted hosts.
- Icons are `lucide-react` only. Fonts are four bundled families (Plus Jakarta Sans, Inter,
  Playfair Display, IBM Plex Sans).
- Two other workflows may be writing in the same checkout. The plan says when this work may
  start.

## Approaches considered

### How "Marketplace" enters the layout system

- **A seventh preset.** Rejected. A preset is a bundle of palette and block choices; decision
  3 requires the layout to work with every colour theme, and a preset would replace the
  colours.
- **A new value in each of the six block choices** (`header: 'market'`, `card: 'market'`,
  and so on). Rejected. It makes mixtures possible that nobody designed (a market header
  over a full-screen hero), it cannot cover pages that have no block choice at all (cart,
  account, sign in), and every existing test that walks the choices would have to accept
  them in every preset.
- **A new top-level choice on the theme, `shell`: `classic` or `marketplace`** (chosen). It
  is independent of preset, palette, font, corners and chrome colour. Anything saved before
  it existed has no `shell` and reads as `classic`, so there is nothing to migrate. In
  `marketplace` the six block choices and the Classic home order are kept in the saved theme
  and ignored, so going back to Classic restores exactly what was there.

### How the server learns the layout, and how a draft is previewed

Some of the new layout needs data the Classic layout never asks for (rows by category, shops
that match a search, more products from the same shop). That data is read on the server.

- **Decide everything in the browser.** Render every section of both layouts on the server
  and let a client component place them, as the home page does today. Rejected: Classic
  visitors would download markup they never see, the storefront snapshot would see product
  links that are not on the page, and the cost falls on the layout that is live.
- **A copy of every page under an admin-only address.** The way piece 3's admin preview
  works for three pages. Rejected for 42 routes.
- **Next.js Draft Mode** (chosen). `draftMode()` from `next/headers` is the framework's own
  switch between a cached page and a per-request one for one browser: a route handler sets a
  signed cookie, and from then on that browser's requests render fresh. The shop layout and
  the pages ask one function, `getActiveTheme()`, which returns the published theme unless
  Draft Mode is on for the request **and** the caller is an admin **and** a draft exists.
  Nobody else's request reads a cookie, so cached pages stay cached and identical. The
  existing in-browser preview stays as it is for colours and fonts.

### How 42 routes get the look without 42 copies

- **Fork every page.** Rejected: two cart pages and two checkouts to keep in step.
- **CSS only.** Rejected: the new layout changes structure (a second header row, a bottom
  action bar, the seller box moved up), which CSS cannot do to markup that is not there.
- **Three tools, chosen per page** (chosen):
  1. a Tailwind variant, `mk:`, that applies only inside the Marketplace layout, for pages
     whose structure stays and whose skin changes;
  2. a client component that picks between the Classic part and the Marketplace part from
     `useTheme().shell`, for chrome, cards and page arrangements;
  3. a server component that picks from `getActiveTheme().shell`, only where the new layout
     needs data Classic does not.
  Marketplace-only client code is loaded on demand so a Classic visitor downloads none of
  it.

### Where a shop's appearance lives

- **In `THEME_JSON`.** Rejected: that is the admin's setting, one row for the whole store.
- **On the shop row** (chosen): three nullable columns. A shop with nothing chosen gets the
  first template and a colour derived from its slug, so two new shops do not look the same.

### How a seller's image is made safe

- **Reuse `POST /api/upload/image`.** Rejected (see Constraints).
- **Store what was sent, check the type by its first bytes.** Rejected: a valid image can
  still carry a 12,000 pixel side, location data, or a payload after the image data.
- **Decode and re-encode on the server with `sharp`** (chosen). The file is opened as an
  image or refused, resized to a fixed box, written as WebP. What is stored is the server's
  own output and never the seller's bytes.

## Design

### Words used below

- **Shell**: the storefront layout family. `classic` is everything that exists today.
  `marketplace` is this piece.
- **The switch**: `VENDOR_LISTINGS_LIVE` (piece 3). "Switch on" below means `scope.marketplace`
  is true.
- **Checkout live**: `VENDOR_CHECKOUT_LIVE` (piece 4).
- **Phone**: under 640px. **Tablet**: 640 to 1023px. **Desktop**: 1024px and wider.
  **Wide**: 1280px and wider. The four widths every page is checked at are 360, 768, 1024
  and 1440.
- **Mark**: a shop's logo, or its two letters on its colour when it has no logo.
- **Awning**: the scalloped strip in a shop's colour that marks something as a seller's.
- **Shelf**: a row of cards that scrolls sideways on a phone and tablet and is a fixed row on
  a desktop.
- **Action bar**: the bar fixed to the bottom of a phone or tablet that holds a page's main
  button and takes the bottom navigation's place on that page.

### The layout system (decision 3)

`src/lib/theme/presets.ts` gains:

```ts
export const SHELL_OPTIONS = {
  classic:     { label: 'Classic',     hint: 'The storefront as it is today, with its own header, hero, card and footer choices' },
  marketplace: { label: 'Marketplace', hint: 'A dense multi-shop layout: search always in view, categories, shop signs' },
} as const

export const MARKET_HOME_SECTIONS = {
  categories:     'Categories (phones and tablets)',
  welcome:        'Welcome block (your hero text, deal of the day)',
  flashDeals:     'Flash deals',
  featuredShops:  'Featured shops',
  followedShops:  'From shops you follow',
  featured:       'Featured products',
  trending:       'Trending now',
  newArrivals:    'New arrivals',
  categoryRows:   'Rows by category',
  recentlyViewed: 'Recently viewed',
  facts:          'Payment and delivery facts',
  sell:           'Sell with us',
} as const
```

`ThemeConfig` gains `shell`, `marketHome` (the Marketplace home sections in order; one left
out is hidden) and `marketHomeKnown` (what the theme knew when saved, the same idea as
`homeKnown`).

`normalizeTheme` reads `shell` with the existing `pick(raw.shell, SHELL_OPTIONS, 'classic')`.
It never takes `shell` from a preset: choosing a preset in the editor keeps the shell.
`marketHome` and `marketHomeKnown` use the existing `placeNewSections` rule, made to take the
section list as an argument, with `DEFAULT_MARKET_HOME` (the order above) as the reference
order. A theme saved before this piece has neither field and gets the default order.

What each part of a theme means in each shell:

| Part of the theme | Classic | Marketplace |
|---|---|---|
| preset, palette, font, corners | as today | used: all colours and type come from them |
| chrome colour | as today | used: header colours |
| decoration (aurora blobs) | as today | ignored: no blobs, no washes, no glass |
| the six block choices | as today | kept and ignored |
| `home`, `homeKnown` | as today | kept and ignored |
| `marketHome`, `marketHomeKnown` | ignored | used |

`ThemeProvider` adds `data-shell` to the wrapper it already renders. CSS for the new layout
is written only under `[data-shell="marketplace"]`. `buildThemeCss` emits the new `--mk-*`
tokens only when `shell` is `marketplace`; for `classic` its output is the same string as
today, character for character, for every preset. That is pinned by a test before any other
change. A second test reads the layout's stylesheet and fails if any rule in it is not under
`[data-shell="marketplace"]`, because the HTML pin cannot see CSS and one unscoped rule would
change the live store.

**The shell always comes from the server.** `ThemeProvider` takes `shell`, `marketHome` and
`marketHomeKnown` from its `theme` prop, which the server chose, and ignores those three
fields in a theme posted by the editor. Palette, font, corners and the Classic block choices
keep following the posted theme at once, as today. Without this rule a posted draft would
flip `useTheme().shell` in the browser while the page's server-chosen parts stayed Classic,
and the admin would judge the new look from a hybrid: a Marketplace header with no
categories, Marketplace cards, a Classic home and Classic page bodies.

**One named exception to "the layout comes from the active theme".** The seller's preview of
their store page always draws the Marketplace store page, whatever is published, because
that page is what the seller is choosing a template for. It does so by passing an explicit
`shell: 'marketplace'` to the store page component and to its own `ThemeProvider`. Nothing
else may pass a shell.

### Preview and switching on (decision 3)

```
Admin > Appearance
┌ Storefront layout ────────────────────────────────────────────┐
│ ( ) Classic       The storefront as it is today               │
│ (o) Marketplace   A dense multi-shop layout                   │
│ Shoppers see the published layout. This draft is yours only.  │
│ (!) Your draft uses Marketplace. Shoppers still see Classic.  │  ← while they differ
└───────────────────────────────────────────────────────────────┘
  Theme · Colours · Style · Layout (Classic only) · Homepage sections
                                    [ Discard ] [ Save draft ] [ Publish ]
  Preview:  Home  Shop  Search  Product  Store  Shops  Deals  Cart
            Checkout  Account  Sign in  Not found     desktop / tablet / phone
```

- **Storefront layout** is a new first section of `/admin/appearance`, two choices.
- When the draft's shell differs from the published one, the editor saves the draft
  (`POST /api/admin/theme`, action `draft`, as today), turns the preview on
  (`POST /api/admin/theme/preview` with `{ on: true }`) and reloads the iframe. Colour, font
  and corner changes keep using the instant in-browser message, as today.
- **The frame is brought into step, not assumed to be.** The preview frame's "ready" message
  carries what the server rendered it with: `{ shell, marketHome, preview }`. On load and on
  every "ready", if the edited theme's `shell` or `marketHome` differ from those, the editor
  saves the draft, turns the preview on and reloads the frame before it posts colours. This
  covers reopening the editor in a new browser session with a saved Marketplace draft (the
  Draft Mode cookie is a session cookie) and reopening it after a deploy (a new build
  invalidates the cookie). The frame never shows a mixture of the two layouts.
- **A change of layout is its own guarded step** (the anti-goal: the live look changing
  before the owner chooses). A saved Marketplace draft stays in `THEME_JSON`; weeks later
  somebody opens Appearance to change one colour and presses Publish. So:
  1. The publish action refuses when `normalizeTheme(body.theme).shell` differs from the
     published shell unless the body also carries `confirmShell: '<the new shell>'`. The
     refusal is `409` with `{ error: 'LAYOUT_CHANGE', from, to }` and writes nothing.
  2. In the editor, pressing Publish with a different shell opens a dialog: "This changes
     the storefront layout for every shopper to Marketplace." with two buttons, "Publish
     layout" (sends `confirmShell`) and "Publish colours only, keep Classic" (sends
     `keepShell: true`: the server publishes the edited theme with the published `shell`,
     `marketHome` and `marketHomeKnown`, and keeps the edited theme as the draft, so the
     layout choice is not lost and is still unpublished). The same dialog guards going back
     to Classic, with the names swapped. The shell is compared on the server, from what is
     stored, never from what the browser says is published.
  3. While the draft's shell differs from the published one, the Storefront layout section
     shows a line that does not go away: "Your draft uses Marketplace. Shoppers still see
     Classic." with "Go back to Classic in this draft".
- `POST /api/admin/theme/preview` requires `ADMIN` (`requireRole`, and the middleware gates
  `/api/admin/*` already). `{ on: true }` calls `draftMode().enable()`; `{ on: false }`
  calls `disable()`. It writes nothing else.
- `getActiveTheme()` (`src/lib/theme/server.ts`):

  ```ts
  export const getActiveTheme: () => Promise<{ theme: ThemeConfig; preview: boolean }>
  ```

  It awaits `draftMode()`. With `isEnabled` false it returns the published theme and reads
  nothing else. With it true it calls `getCurrentUser()` (the request is already per-visitor
  at that point); only for an `ADMIN` with a saved draft does it return the draft and
  `preview: true`. The choice itself is a pure function so it can be tested.
- While `preview` is true the shop layout shows a band above the header: "Preview of your
  draft look. Shoppers do not see this." with an "Exit preview" button. The band is never in
  cached HTML because a preview request is never cached.
- The "Layout" section (the six block choices) and "Homepage sections" follow the shell:
  with Marketplace chosen, Layout shows a line saying those choices belong to Classic and
  are kept, and Homepage sections lists `MARKET_HOME_SECTIONS`.
- The preview's page list grows to: Home, Shop (`/products`), Search (`/products?search=`
  with a word taken from a product name), Product (the newest product), Store and Shops (only
  with the switch on), Deals, Cart, Checkout, Account, Sign in, Not found.
- **Publish** is the existing action, with the guard above. It already calls
  `revalidatePath('/', 'layout')`; it also turns the preview off. **Discard** turns it off
  too. Going back to Classic is the same control: choose Classic, publish, confirm.
- When Marketplace is chosen together with the Bazaar preset's untouched accent `#F85606`,
  the editor's warnings list (`themeWarnings`) adds: "This orange is another marketplace's
  brand colour. Choose your own accent." It warns and does not block (question 1).

### Tokens (decisions 2, 6)

The site's own roles stay the source: `--th-bg`, `--th-surface`, `--th-ink`,
`--th-chrome-bg`, `--th-chrome-fg`, `--clr-primary`, `--th-font-heading`, `--th-font-body`.
The Marketplace layout adds roles that are held to this piece's contrast bar. They are
computed from the theme's colours by one pure function, `marketTokens(colors)` in
`src/lib/theme/market.ts`, because the admin may pick any palette; nothing is hand-written
per preset.

| Token | Used for | Rule |
|---|---|---|
| `--mk-action`, `--mk-on-action` | filled buttons, the cart count, the search button | label on fill at least 4.5:1. If white on the accent already passes, the accent with white. If the accent is light (Bolt's yellow, Midnight's lime), the accent with a dark label. Otherwise the accent darkened until white passes (Aurora: about `#15803D`). |
| `--mk-action-line` | outline of a filled button | the ink colour when the fill is under 3:1 against the surface, otherwise transparent |
| `--mk-accent-text` | links, the tab underline, the bottom-navigation mark, checked boxes | at least 4.5:1 on both the surface and the page background |
| `--mk-chrome-accent` | the coloured half of the wordmark | at least 4.5:1 on the header colour |
| `--mk-muted` | secondary text (replaces `slate-300` to `slate-500`) | at least 4.5:1 on the surface, the page background and `--mk-sunk` |
| `--mk-line`, `--mk-line-strong` | hairlines; borders of inputs and outline buttons | the strong line at least 3:1 on the surface |
| `--mk-sunk` | image placeholders, tracks, quiet fills | a step from the surface toward the ink |
| `--mk-tint`, `--mk-tint-line` | the welcome block, "Following", success notes | accent mixed into the surface; ink text on it at least 4.5:1 |
| `--mk-deal-bg`, `--mk-deal-fg`, `--mk-deal-fill` | sale badges, timers, the claimed bar | text pair at least 4.5:1; one pair for light themes, one for dark |
| `--mk-warn-bg`, `--mk-warn-fg`, `--mk-warn-line` | "Not taking orders right now" and other warnings | text pair at least 4.5:1; light and dark pairs |
| `--mk-danger`, `--mk-star` | error text; rating stars | error text at least 4.5:1; stars are never the only carrier of the rating (the number is printed) |
| `--mk-r-sm`, `--mk-r-md`, `--mk-r-lg`, `--mk-r-pill` | corners | 0.375, 0.625, 1rem times the theme's corner scale, never under 2px; on the sharp scale the pill is 2px too |

Type: the theme's own families. Headings in `--th-font-heading` at weight 800 (22px page
titles on a phone, 26px from tablet), body in `--th-font-body`. Prices use the body face
with tabular figures. No text is smaller than 12px. Inputs are 16px so a phone does not zoom.

Surfaces are flat: the surface colour, a 1px line, the theme's corner. No glass, blur,
gradient wash, blob or drop shadow anywhere in the layout.

Focus: one rule, `[data-shell="marketplace"] :focus-visible`, a 3px outline in the ink
colour with a 2px offset; inside the header it uses the header's text colour, on a filled
button the label colour.

Motion: nothing moves except the countdown's digits and a 150ms hover tint. The existing
`prefers-reduced-motion` rule covers both.

### Shop identity (decisions 1, 2, 10a)

"Pasa" means shop. The one signature of this layout is that every seller hangs a sign: an
**awning** in the shop's own colour over anything that is the shop's.

```
 ▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙      awning: stripes of the shop's colour, scalloped lower edge
 ┌──┐                       (square tabs when the theme's corners are sharp)
 │TW│  TrendWave            mark: the logo, or two letters on the shop's colour
 └──┘  ★ 4.6 (312 reviews)
```

- **The mark** (`ShopMark`, one component) has five sizes: 18px (the shop line on a card),
  32px (cart groups, packages), 44px (rows), 56px (tiles, the "Sold by" box), 80px (the store
  header). From 32px up, a shop with a logo shows the image as it is, on the surface colour,
  inside a 1px line, with no accent fill and no recolouring. Without a logo it is
  `shopInitials(name)` (existing) in white on the shop's colour. It replaces the three
  renderers that exist today (`ShopTile.ShopMark`, the private one in `SoldBy.tsx`, the
  inline one on the following page); in Classic the places that use them render what they
  render today.
- **The 18px mark is always the two letters on the shop's colour, logo or not.** Sellers'
  real logos are mostly full-colour pictures on white with small text; the mockup draws four
  in that style and shows them at every size. At 32px they are recognisable. At 18px they
  are a smudge, on every product card of the store. So cards and the line above a product's
  title never load the logo: they show the letters, which are legible, cost no image
  request, and match the awning the shopper sees when they tap through. The seller is told
  this on the Shop appearance screen, which shows their mark at all five sizes.
- **A logo and its awning will not match, and that is accepted.** The awning and the letter
  mark are the shop's accent colour; an uploaded logo is whatever the seller drew. The
  mockup shows this honestly (a white square beside a coloured awning) instead of tidy
  glyphs on the accent.
- **The shop's colour** is one of nine presets, each at least 5:1 against white: Forest
  `#15803D`, Teal `#0F766E`, Ocean `#1D4ED8`, Indigo `#4338CA`, Plum `#7E22CE`, Berry
  `#BE185D`, Brick `#B91C1C`, Clay `#9A3412`, Slate `#334155`. It is used only as a fill
  (awning, letter mark, the tint of a cover with no photo), never as text on a surface, so
  it is safe in every theme including the dark one. A shop that has not chosen gets one of
  the nine from a stable function of its slug (`defaultAccent(slug)`).
- **The awning** is decoration (`aria-hidden`). It appears on: shop tiles, the store header,
  the "Sold by" box, cart groups and checkout packages, followed-shop rows. Nothing that is
  not a seller's uses it.
- **The sign** (`ShopSign`) is mark, name (a link to the store), and an optional line of
  rating and followers. It is what cart groups, packages, the search's shop strip and the
  followed list are headed with.
- A shop's standing is shown as what the site measured: rating and review count (or "No
  reviews yet"), followers, product count, "Joined <month year>". No tier name is printed
  until piece 4 turns measured tiers on; the "Sold by" box and the store header have one
  place for it then.

Where the mark appears, what it shows, and from which read:

| Place | Size | Shows | Data |
|---|---|---|---|
| Product card, product row | 18px | letters on the accent, always | `shop` on the card (`PUBLIC_SHOP_SELECT`, which gains `accent`) |
| Product page: line above the title | 18px | letters on the accent, always | `SoldByShop` (`shop-face.ts`), which gains `accent` |
| Product page: "Sold by" box | 56px | the logo, else letters | the same |
| Shop tile: home, shops list, search | 56px | the logo, else letters | `PUBLIC_SHOP_PAGE_SELECT`, which gains `banner`, `pageTemplate`, `accent` |
| Store header | 80px (56px in two templates) | the logo, else letters | the same |
| Cart group, checkout package, order package | 32px | the logo, else letters | piece 4's line and package data (Phase B) |
| Followed shops | 44px | the logo, else letters | `/api/follows` |
| Vendor panel, Shop appearance | all five, side by side | as each place shows it | the vendor's own shop read |

### Data (decision 10)

`prisma/schema.prisma`, `model Shop`, three additive nullable columns:

```prisma
banner       String?                          // a file of this site, written by the upload route only
pageTemplate String? @map("page_template")    // front | catalogue | collections | deals; null = front
accent       String?                          // one of the nine preset names; null = from the slug
```

`logo` exists and keeps its meaning. Nothing else in the schema changes. No table gains a
constraint.

`src/lib/catalog/shop-look.ts` (no imports, tested) holds every rule about these fields:

```ts
export const SHOP_TEMPLATES: readonly { value: 'front' | 'catalogue' | 'collections' | 'deals'; label: string; hint: string; usesCover: boolean }[]
export const SHOP_ACCENTS: readonly { name: string; label: string; hex: string }[]      // the nine
export function defaultAccent(slug: string): string                                      // a name; stable
export function shopAccentHex(accent: string | null | undefined, slug: string): string
export function shopTemplate(raw: string | null | undefined): ShopTemplate              // unknown or null → 'front'
export function ownUpload(shopId: string, kind: 'logo' | 'banner', url: unknown): string | null
export function cleanAppearance(shopId: string, input: unknown): { ok: true; data: Partial<{ logo: string | null; banner: string | null; pageTemplate: string; accent: string }> } | { ok: false; error: string }
export function storeBlocks(v: { template: ShopTemplate; hasBanner: boolean; filtered: boolean; onSale: number; collections: number }): StoreBlock[]
```

`ownUpload` accepts only an address this site made for this shop:
`/uploads/images/shop-<shopId>-<kind>-<letters and digits>.webp`. Anything else is refused,
so the appearance route cannot be used to point a shop at an outside address or at another
shop's file. A logo that is already on the shop and is an outside `https` address (set by a
seed or an admin before this piece) stays displayable through the existing `logoSrc` rule;
the appearance route can replace or remove it and cannot set one.

The public reads gain fields and lose none: `PUBLIC_SHOP_SELECT` gains `accent`;
`PUBLIC_SHOP_PAGE_SELECT` gains `banner`, `pageTemplate`, `accent`. With the switch off a
card has no `shop` key at all, as today, so no public answer changes.

### Uploads (decisions 7, 10a)

`POST /api/vendor/shops/[shopId]/image?kind=logo|banner`, multipart, one field `file`.

1. `requireVendor()`, then the query function, which takes `access` first and refuses unless
   `access.can('shop.edit', shopId)` (owner and manager; not packer). A shop of another
   vendor is "not found", as everywhere in the vendor panel.
2. Size: logo at most 2 MB, cover at most 4 MB, refused before the file is opened. Both are
   under the middleware's 10 MB buffer.
3. Type: decided from the file's first bytes (`sniffImage`: JPEG, PNG or WebP). The declared
   type and the file name are ignored. SVG, GIF and everything else are refused.
4. The file's header is read with `sharp(...).metadata()` before any pixel is decoded: a
   picture over 24 million pixels, or under the minimum (logo 256 by 256, cover 1200 by
   300), is refused there. Only then is it decoded, with the same pixel limit; a file that
   does not decode is refused.
5. Re-encoded: orientation applied, metadata dropped, logo cropped to a centred square and
   resized to 512 by 512, cover cropped to 4:1 and resized to 1600 by 400, both WebP.
6. Saved with the existing `saveFile` under the stem `shop-<shopId>-<kind>` and recorded
   with `recordMediaAsset`. The answer is `{ url }`.

Uploading does not change the shop. The address is put on the shop by saving the appearance
(below), which is what lets the seller preview first.

**An upload cannot starve the store.** The store, both sites, runs in one Node process on a
shared server whose builds are already killed for memory now and then. Decoding a large
picture costs on the order of a hundred megabytes. An approved seller's account, or a stolen
one, could post in a loop. So the route also has:

- **One picture at a time.** A module-level gate lets one image job run in the process; a
  second upload that arrives while one is running answers `429` with "Another picture is
  being processed. Try again in a moment." `sharp.concurrency(1)` and `sharp.cache(false)`
  are set once, in the module that does the work.
- **A limit per shop:** 20 uploads an hour for a shop (both kinds together), counted with
  the existing limiter (`blockedFor` / `recordAttempt`, key `shop-image:<shopId>`). The 21st
  answers `429` with "Too many uploads for this shop. Try again in an hour." Refused files
  count too.
- **Bounded disk.** After a successful upload the route deletes that shop's files of the
  same kind (by the stem `shop-<shopId>-<kind>-`) other than two: the one the shop row
  points at, and the one just written. So a shop never holds more than two files of a kind,
  and a loop of uploads cannot fill the disk the store and its deploys need. The matching
  media records are removed with the files.

Because the stored file is the site's own and its address is local, the mark and the cover
are drawn with `next/image` (fixed width and height, so no layout shift). An outside logo
address keeps the plain `<img>` it has today.

Error sentences are plain and name the fix: "This file is larger than 2 MB.", "Use a JPG,
PNG or WebP picture.", "This picture is too small. A logo needs at least 256 by 256
pixels.", "This picture is too large. Make it smaller than 6000 by 4000 pixels.", "This
picture could not be read. Try saving it again as a JPG.", and the two `429` sentences
above.

### Store page templates (decision 10b)

Every template is the same data arranged differently. All four contain, in this order of
importance and always visible: the shop's name as the page's `h1`, its mark, its standing
(rating, followers, product count, joined), the Follow button, and, when the shop is not
taking orders, the notice band directly under the header. The search within the shop, the
sort and the category chips are present in every template wherever the full product list is
shown.

```
SHOP FRONT (default)            CATALOGUE                       COLLECTIONS                  DEALS FIRST
┌──────────────────────┐        ▟▙▟▙▟▙▟▙▟▙▟▙ (thin)             ┌──────────────────────┐     ▟▙▟▙▟▙▟▙▟▙▟▙▟▙
│     cover photo      │        (logo) Name      [Follow]       │     cover photo      │     (logo) Name
└──────────────────────┘        ★ 4.6 · followers · joined      └──────────────────────┘     ★ 4.6 · followers
▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙          [search in shop][sort]          ▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙       [Follow]
(LOGO) Name        [Follow]     (chips on a phone)                     (LOGO)                ┌ On sale now  timer ─┐
★ 4.6 · followers · joined      ┌──┐ name, price, ★, [+]               Name                 │ [card] [card]       │
[search in shop][sort]          ├──┤ name, price, ★, [+]         ★ 4.6 · followers           │ [card] [card]       │
(All)(Audio 62)(Gadgets 71)     ├──┤ ...  rows on a phone,            [Follow]              └─────────────────────┘
[card][card]                    dense grid with a category      [search in shop][sort]       New from this shop →
[card][card]   ‹ 1 2 3 ›        rail on a desktop               Audio (62)        See all    [card][card][card]
                                                                [ LEAD ][card][card]         All products
                                                                Gadgets (71)      See all    [search][sort](chips)
                                                                [ LEAD ][card][card]         [card][card] ‹ 1 2 ›
```

| Template | Header | Body when nothing is filtered | Uses the cover |
|---|---|---|---|
| `front` Shop front | cover, full awning, 80px mark over the cover's edge, name, standing, Follow | tools, chips, count, full grid, pages | yes |
| `catalogue` Catalogue | thin awning, 56px mark beside the name | tools; chips on a phone, a category rail on a desktop; rows on a phone and tablet (picture left, text right), a dense grid on a desktop; pages | no |
| `collections` Collections | cover, full awning, centred 80px mark and a large centred name | tools; one section for each of the shop's categories (up to four, most products first) with up to five products, the best-ranked one shown larger; "See all" opens that category | yes |
| `deals` Deals first | full awning, 56px mark beside the name | "On sale now" panel (up to eight products with a live sale; a countdown to the soonest real end time when one exists); "New from this shop" shelf (newest six); then "All products" with tools, chips, grid, pages | no |

Rules that keep a template honest (`storeBlocks`, a pure function):

- **Filtered.** When the address carries `q`, `category`, an explicit `sort`, or a page above
  1, every template shows its header and then the plain filtered grid with tools, chips and
  pages. Sections are only for the unfiltered first page.
- **No cover uploaded.** `front` and `collections` show a short band tinted with the shop's
  colour (64px on a phone, 96px from tablet) in place of the photo. No stand-in picture.
- **Nothing on sale.** `deals` leaves the panel out; the page starts with "New from this
  shop".
- **Too few categories.** `collections` needs at least two categories with three or more
  products; otherwise the body is the plain grid.
- **Empty shop.** Every template shows the header and "This shop has no products yet."
  (existing text, `storeEmptyText`).
- **Closed shop.** Every template shows the notice band under the header and still lists the
  products, as piece 3 requires; add buttons are not drawn.
- **Sponsored.** Piece 4 defines no sponsored position on a store page. If one is added
  later the card's label comes with the card, in every template.

Data for the sections, all through the shop's existing page filter (`visibleWhere` plus the
shop): on-sale products are those with a sale price whose window is live; "new" is by
creation date; a collection's lead is the first of `rankedIds` for that category.

Templates are drawn only in the Marketplace layout. In Classic the store page is piece 3's
page, unchanged, and shows the uploaded logo because it already draws `logo` (question 2).

### Vendor panel: Shop appearance (decision 10b)

A new page, `/vendor/shops/[shopId]/appearance`, linked from the shop's page by a "Shop
appearance" card shown when `abilities.edit` is true. It is the Shops tab in the panel's
navigation, like every `/vendor/shops/*` page.

```
Shops › TrendWave › Shop appearance
Shop appearance
How your store page looks to shoppers. Owners and managers can change this.

┌ Logo ──────────────────────────────┐   ┌ Preview with your products ──┐   desktop only
│ (mark)  Shown on your store page,  │   │            [Phone] [Desktop] │
│         shop tiles, the Sold by    │   │  ┌────────────────────────┐  │
│         box, the cart and order    │   │  │  your store page, in   │  │
│         packages. Product cards    │   │  │  the chosen template   │  │
│         show your two letters.     │   │  │  and colour, at phone  │  │
│  JPG, PNG or WebP. Up to 2 MB.     │   │  │  width, scrollable     │  │
│  Square, at least 256 by 256.      │   │  └────────────────────────┘  │
│  [ Upload logo ] [ Remove ]        │   │  Nothing changes for         │
│  (80) (56) (44) (32) (18: letters) │   │  shoppers until you save.    │
├ Cover photo ───────────────────────┤   └──────────────────────────────┘
│ [ wide preview ]                   │
│  Up to 4 MB. At least 1200 by 300. │
│  Used by Shop front, Collections.  │
│  [ Upload cover photo ] [ Remove ] │
├ Store page template ───────────────┤
│ (o) Shop front   ( ) Catalogue     │
│ ( ) Collections  ( ) Deals first   │   four cards, each a small wireframe,
├ Accent colour ─────────────────────┤   a name and one sentence
│ (•)Forest ( )Teal ( )Ocean ...     │   nine swatches, each with its name
└────────────────────────────────────┘
   desktop:          [ Discard ] [ Save changes ]
   phone, tablet:    [ Discard ] [ Preview ] [ Save changes ]     the save bar, always in view

PREVIEW DIALOG (full screen; the only preview under 1024px)
┌──────────────────────────────────────┐
│ Preview        [Phone][Desktop]  [x Close] │   the width toggle only from 1024px
│ (Shop front)(Catalogue)(Collections)(Deals first)   ← the template switcher, stays in view
├──────────────────────────────────────┤
│ Links and buttons are off here.      │
│ your store page, in that template    │
└──────────────────────────────────────┘
```

- **Read:** `GET /api/vendor/shops/[shopId]/appearance` answers
  `{ name, slug, logo, banner, pageTemplate, accent, accentHex, canEdit, shellLive }`.
  `shellLive` is whether the published storefront layout is Marketplace.
- **Save:** `PATCH` the same address with any of `logo`, `banner`, `pageTemplate`, `accent`.
  The body goes through `cleanAppearance`; the write is `updateMany` scoped to the vendor,
  as `updateShop` is. Sending `null` for `logo` or `banner` removes it. An address whose
  file is no longer on disk (an older upload that a newer one replaced) is refused with
  "That picture is no longer there. Upload it again."
- **Preview:** an iframe of
  `/vendor/shops/[shopId]/appearance/preview?template=&accent=&logo=&banner=`. That page is
  rendered per request, is `noindex`, requires the same sign-in and the same `shop.edit`
  check, validates its four values with the same rules as a save, and renders the store page
  component for **that shop only**, in the published colours, with buy buttons replaced by
  piece 3's preview notice. It shows the seller's real products. It writes nothing. It sits
  in its own route group so it has the storefront's theme and none of the panel's frame.
  - **It is always the Marketplace store page**, also while Classic is published (which is
    today's state, and the state every seller will first use this screen in). The page
    passes `shell: 'marketplace'` to the store page component and its layout gives
    `ThemeProvider` the published theme with the shell set to Marketplace: the one named
    exception under "The layout system". Otherwise choosing a template would change nothing
    in the preview.
  - **Nothing in it navigates.** Every link the store page draws is built from a link base
    (`/shop/<slug>...`, `/products/<slug>`), and no base exists that a seller may open: the
    admin's `/preview` is admin only, and the live address is a 404 while the switch is off
    or shows the saved look. So the preview frame stops navigation: one listener on the
    frame's document cancels every click on a link and every form submit and shows a small
    note, "Links are off in this preview." Cards are view-only (no add, no wishlist, no
    Follow action). The page handles a store that does not exist for shoppers yet
    (`scope.legacy`, the switch off) the way the admin's preview does.
  - **Where it is shown.** From 1024px it is pinned beside the form at phone width, with a
    Phone / Desktop toggle; Desktop opens the preview dialog, because a desktop page cannot
    be judged in a 340px box and the Catalogue template is a different layout on a desktop.
    Under 1024px there is **no inline preview**: a scrolling box inside a scrolling page
    traps the thumb, and it sat below the accent colours, two screens from the template
    cards it answers. A "Preview" button in the save bar opens the same route full screen in
    a native `<dialog>`, with Close and a **template switcher along its top edge that stays
    in view**, so the seller flips between the four templates while looking at their own
    shop. Choosing a template in the dialog sets the form's value; closing returns to the
    form where it was, with focus on the button that opened the dialog.
- When `shellLive` is false the page says, above the form: "Shoppers will see your template
  and colour when the store moves to its new layout. Your logo shows already."
- After a save: "Saved. Your store page shows this now. Product pages and the home page
  follow within about five minutes." That is the truth of the caching: the store page is
  rendered per request; cached pages are rebuilt on their own schedule. A seller's save does
  **not** clear the store's cache.
- The house shop uses the same page. An admin reaches it as they reach the rest of the
  platform vendor's panel.
- Removing `logo` from what the two shop routes accept: `PATCH /api/vendor/shops/[shopId]`
  (`updateShop`) **and** `POST /api/vendor/shops` (`createShop`, which today writes
  `logo: clean(input.logo, 500)`). `ShopInput` loses the field. A new shop's logo is null.
  The appearance route is the only writer of a shop's images from now on.
- **Admin.** The vendor's page in the admin (`VendorDetail`) gains, per shop, "Remove logo",
  "Remove cover" and "Reset template and colour", through the existing admin vendor route.
  This is the platform's answer to an image it does not want on the store.
- States: loading (the panel's `Loading`), a packer or a stranger (the panel's "not found"
  note), an upload in progress (the button busy, the old image kept), an upload refused (the
  sentence beside the field, `role="alert"`), unsaved changes (the save bar stays in view; on
  a phone it sits above the panel's bottom tabs).
- Responsive: one column under 1024px with no inline preview and "Preview" in the save bar
  (Discard, Preview, Save changes; the three fit at 360px); two columns from 1024px with the
  preview pinned beside the form and the Phone / Desktop toggle; template cards two per row
  on a phone, four from 640px.

### Shell: header, navigation, footer (decisions 1, 4)

```
PHONE AND TABLET (under 1024px)             DESKTOP (1024px and wider)
┌────────────────────────────────┐          ┌──────────────────────────────────────────────────────┐
│ (logo) BalaPasa      (account) │ 56px     │ (logo) BalaPasa [Products ▾| search ........ ][Q]     │ 72px
│ [Products ▾| search ...... ][Q]│ 56px *   │                          Track order Wish Account Cart│
├────────────────────────────────┤          ├──────────────────────────────────────────────────────┤
│ announcement strip             │          │ All categories  Deals  Shops  cat cat cat cat cat cat│ 44px *
│ page                           │          │                                        Sell with us  │
│ ...                            │          ├──────────────────────────────────────────────────────┤
│ footer, as accordions          │          │ page ...                                             │
├────────────────────────────────┤          │ footer, four columns                                 │
│ Home Categories Shops Cart Acct│ 60px *   └──────────────────────────────────────────────────────┘
└────────────────────────────────┘          * stays in view
```

(Words stand for icons in these drawings. Every icon in the build is a `lucide-react`
outline; no emoji.)

**Header** (`MarketHeader`, client, drawn by `Navbar` when the shell is Marketplace).

- It is `position: sticky`, in the page's flow. The Classic header is `fixed`, which is why
  `main` has a top padding today; in Marketplace that padding is zero. Heights are fixed in
  CSS so nothing moves after load.
- Under 1024px: two rows. Row one is the logo with the wordmark and the account entry. Row
  two is the search. Only row two stays in view on scroll (the header's sticky offset is
  minus the height of row one). Wishlist and cart also show in row one from 640px.
- From 1024px: one row (logo, search up to 720px wide, Track order, Wishlist, Account,
  Cart) and the category bar under it; both stay in view.
- Logo and wordmark: `settings.logoUrl`, `siteName` and `brandSplit`, as today.
- Account entry: today's client probe (`GET /api/account/profile`, no-store), so the HTML
  stays the same for everyone. Until it answers, the slot holds a person icon at its final
  width. Signed in: initials in a filled circle, linking to `/account`. Signed out: "Sign
  in", linking to `/login?returnTo=<this page>`.
- Cart: a link to `/cart` with the count from `CartContext`. The Marketplace layout does not
  use the cart drawer; adding a product shows a note "Added to cart" with a "View cart" link
  (question 5).

**Search** (`MarketSearch`).

- A scope select, "Products" or "Shops", then the field, then a filled search button. With
  the switch off there is no select and the field searches products.
- Products submits to `/products?search=<words>`. Shops submits to `/shops?q=<words>`.
- Suggestions: the existing ones. For Products, recent searches (`bp_recent_searches`) and
  up to six products from `GET /api/products?search=&limit=6`. For Shops, up to five shops
  from a new `GET /api/shops?q=` (below). On a desktop they open under the field; under
  1024px, focusing the field opens the existing full-screen search (`SearchModal`) with the
  same content.
- The field has a real label ("Search Bala Pasa", visually hidden), `type="search"`, and a
  clear button with a name.
- `GET /api/shops?q=`: visible shops whose name contains the words, in the directory's
  order, at most five, through `PUBLIC_SHOP_PAGE_SELECT`. `404` with the switch off, like
  the other shop routes. The same function (`searchPublicShops`) serves `/shops?q=` and the
  shop strip on product results.

**Category bar** (desktop): All categories (`/products`), Deals (`/deals`), Shops (`/shops`,
switch on), the six categories with the most products, and "Sell with us" (`/sell`) at the
right end (question 3). Data: the shop layout's existing category read (all categories with
their listable product counts), of which Classic keeps using the first four for its footer.

**Bottom navigation** (`MarketBottomNav`, under 1024px): five flat entries, 60px plus the
safe area, 12px labels, an icon and a word each.

| Entry | Goes to | Notes |
|---|---|---|
| Home | `/` | |
| Categories | opens the category sheet | a native `<dialog>`: every category with its count, then "All products" and "Deals". Focus is held inside and Escape closes it. |
| Shops | `/shops` | with the switch off this entry is "Deals", to `/deals` |
| Cart | `/cart` | count from `CartContext`, announced as "Cart, 5 items" |
| Account | `/account` | signed out: `/login?returnTo=/account` |

The current entry has `aria-current="page"`, bolder ink text and a 3px mark at the top in
`--mk-accent-text`. The mark is not the button colour, so it is visible in Bolt.

**Action bar** (`ActionBar`, under 1024px). On three pages it takes the bottom navigation's
place and holds the main action:

| Page | Bar |
|---|---|
| Product | a 44px store icon linking to the shop (switch on); **a 44px cart icon with the count**, linking to `/cart` and named "Cart, N items"; "Add to cart"; "Buy now". Absent when the shop is not taking orders or the product is sold out; the bottom navigation is back. |
| Cart | the total, and the checkout button. When the cart cannot be checked out (Phase B: a seller in it is closed), the total's place holds the reason and the button is a live "Review item" (see Cart). |
| Checkout | the total, and "Place order", which submits the page's form. Phase B with several packages: the sum of the packages under "N packages, in all", and piece 4's "Place N orders". |

**The cart is never out of reach.** Under 640px the header's first row has only the logo and
the account entry, and on the product page the action bar takes the place of the bottom
navigation that holds the Cart entry. A marketplace shopper adds from one shop, keeps
browsing, adds from another, then looks at the basket; so the product action bar carries
the cart icon and its count itself. At 360px the four fit: 44 + 44 + two buttons of about
108px with 8px gaps, both labels at 14px. Adding a product makes that count grow in place.

**No dead primary button.** A main button is never drawn disabled or faded without its
reason beside it. Where the main action cannot go ahead, the bar shows the reason in the
place of the total and its button becomes a live one that leads to the fix.

`main` reserves the height of whichever bar the page has, so content is never under it. The
existing WhatsApp button already lifts above a bottom bar; it lifts above the action bar too.

**Footer** (`MarketFooter`). Present on a phone, which it is not today.

- Under 1024px: three `<details>` groups with 48px summaries: Shop, Help, the store's name.
  From 1024px: four columns.
- Shop: All products, Deals, Shops (switch on), the three categories with the most products.
  Help: Track order, FAQ, Shipping policy, Refund policy, Cancellation policy, Contact us.
  Store: About, Sell with us (question 3), Privacy, Terms.
- Brand block: the wordmark, then the store's address, phone and email and the social links
  that are set, all from settings as today. No fixed sentence about what the store sells.
- Base: the year and name, and "We accept" from `getEnabledPaymentMethods` (cash on
  delivery, eSewa, Khalti as configured).
- Not drawn on the cart and checkout pages under 1024px, where the action bar is.

**Announcement strip, popup, maintenance.** `StoreBanner`, `StorePopup`, the orders-paused
strip and `MaintenanceGate` keep their data and behaviour and take the layout's colours.
The strip is 44px high with a named dismiss button.

**A note that something happened** (`Toast`): one `role="status"` region at the bottom,
above the bar, for "Added to cart" (with a "View cart" button, on every page, for six
seconds), "Saved to your wishlist", "Sign in to follow shops" (with a Sign in button). It
never holds an error that needs action, and it is never the only way to reach the cart.

**Skip link.** "Skip to content" is the first focusable element on every page.

### Product card (decision 1)

One component, `ProductCard`, draws the Marketplace card when the shell is Marketplace. The
theme's four card styles and three grid densities are not used in this shell.

```
┌───────────────────┐
│ 22% off     (wish)│   badge top left; wishlist button top right, 44px, always visible
│     [picture]     │
│             [add] │   add button on the picture's corner, 44px, always visible
├───────────────────┤
│ Sponsored         │   only on a card piece 4 marks sponsored
│ Product name on   │   a link, two lines, cut after two
│ two lines         │
│ Rs. 2,499  Rs.3,200   price, then the old price struck through ("was" for readers)
│ Ends in 05:14:00  │   only when the card carries a real end time
│ ★ 4.5 (128)       │   or "No reviews yet"
│ (TW) TrendWave    │   18px letter mark and name, a link to the store; switch on only
└───────────────────┘
```

- The card is an `article`. The picture and the name are links to the product; the wishlist
  and add buttons are buttons beside them, not inside a link.
- **Wishlist button** works: `POST` or `DELETE /api/wishlist`. Signed out it shows the note
  "Sign in to save products" with a Sign in button that returns to this page and finishes
  the save (piece 3's `rememberAction`). Which products are already saved comes from one
  shared read of the shopper's wishlist, made only after the account probe says someone is
  signed in.
- **Add button** does what today's quick add does. It is not drawn when the product is sold
  out or carries `canOrder: false`.
- **Badge**, one at most, in this order: "Sold out"; the percentage off; "New". The
  trending row replaces it with the rank, 1 to 5, read out as "Rank 1".
- **Timer** shows only when the card carries `saleEndsAt`. Server-rendered Marketplace rows
  ask `toCard` for it (`{ saleWindow: true }`, a new option that also leaves out a sale
  price whose dates are not live); Classic calls are unchanged. One shared ticker updates
  every timer on the page: each second in the last hour, each minute before that, days when
  more than 24 hours remain. At zero the regular price is shown and the line reads "Sale
  ended"; it keeps its height, so nothing moves.
- **A timer never mismatches and never shifts the page.** In this layout the timer is a line
  of the card, on pages whose HTML is cached for 60 to 300 seconds, so the server's clock
  and the browser's differ by up to five minutes. If the server printed the digits, every
  deal card would fail hydration; if the line were added after load, every deal card and
  shelf would grow. So:
  - the **server decides from `saleEndsAt` alone** whether a card has a timer line, and
    renders that line at its final height with the words "Ends in" and an empty slot of
    fixed width in tabular figures;
  - the **digits are written only after mount**, by the shared ticker;
  - the **price in the HTML is the one the server sent**. It may change to the regular price
    only in an effect, when the ticker reaches zero, and then the timer line keeps its
    height and reads "Sale ended";
  - **no render path calls `Date.now()`**: `shownPrice` and `countdownView` take the time as
    an argument and are called with a real time only from an effect.
  The same rule holds for the deal of the day and the product page's sale strip.
- **Shop line** only with the switch on, and not on a shop's own page.
- **Row form** (`ProductRow`): picture 88px on the left, the same content on the right. Used
  by the Catalogue template under 1024px.
- **Grid** (`mk-grid`): 2 columns on a phone, 3 on a tablet, 4 on a desktop, 5 when wide;
  one fewer beside a filter column from 1024px. **Shelf**: 150px cards scrolling sideways
  with snap under 1024px (the page itself never scrolls sideways); a fixed row of 5 from
  1024px and 6 when wide.
- Every place that draws a product by hand today (wishlist tiles, the product page's three
  related rows, the cart's suggestions) uses `ProductCard` in this shell.
- States: no picture (a quiet placeholder with the product's name as its label), sold out
  (picture dimmed, badge, no add button), a long name (two lines), a long shop name (cut
  with an ellipsis), no reviews.

### Screens

Each screen lists its structure, its data, its states, how it changes with width, and what
it needs from the switch or from piece 4.

#### Home (`/`)

Sections are placed by a client component from `theme.marketHome`, as Classic's are from
`theme.home`. The server renders only the Marketplace sections when the active shell is
Marketplace and only the Classic ones when it is Classic.

| Section | What it shows | Data |
|---|---|---|
| `categories` | Under 1024px only, and first, directly under the search: eight round category pictures in **one row that scrolls sideways inside itself** (about 100px tall; all eight across from 640px). | The eight categories with the most sales in seven days, through the function `GET /api/categories?sort=sales` uses. Picture: the category's image, else its first product picture, else its first letter. Never its emoji. |
| `welcome` | From 1024px: a category list (left), the welcome card (middle), the deal of the day (right). The welcome card is the admin's hero headline, sub-heading and two buttons, and holds the Featured shops tiles (four across) when `featuredShops` is on. **Under 1024px:** a one-line welcome strip (the hero headline only, the page's `h1`, 16px, two lines at most; **no sub-heading and no buttons**), a row of quick links (Flash deals, All shops, Track order, Sell with us), then the deal of the day. | Hero text: `settings.hero` (admin, Settings). Categories: the layout's category read. Deal: the product flagged deal of the day with a live sale, read on the server by the function `GET /api/deals` uses. |
| `flashDeals` | A shelf of up to twelve products on sale now, each with its timer when it has an end time. "All deals" goes to `/deals`. | The `/deals` page's read: live sale window, ending soonest first, spread across shops. Hidden when empty. |
| `featuredShops` | "Featured shops": up to eight shop tiles. Under 1024px a shelf at this place in the order. From 1024px the tiles are drawn inside the welcome card and this place is empty. | `listPublicShops(scope, { take: 8 })` through `featuredShopsRow` (nothing with the switch off or under two shops). Piece 4's sponsored tile takes position 2, labelled. |
| `followedShops` | A shelf of up to eight products from followed shops. "Manage" goes to `/account/following`. | `GET /api/follows/products?limit=8`, from the browser (existing). Switch on only. |
| `featured` | A shelf of featured products. | `FeaturedProducts`' read. Piece 4's sponsored cards take positions 2 and 6 here, labelled. |
| `trending` | A shelf of the top five, numbered. | The scoring of `GET /api/products/trending`, run on the server when the page is built. Hidden when it yields fewer than three. Never the route's sample products. |
| `newArrivals` | A grid of up to ten. "See all" goes to `/products?sort=newest`. | `NewlyAddedProducts`' read. |
| `categoryRows` | A shelf for each of the three best-selling categories, up to six products each, named after the category. | For each: products of that category through `listWhere`, ordered by `rankedRow` (at most three per shop). A category with fewer than four products is skipped. |
| `recentlyViewed` | A shelf of what this browser looked at. | `localStorage` `balapasa_recently_viewed`, resolved by `GET /api/products?slugs=` (both existing). Nothing when the list is empty. |
| `facts` | Up to three plain facts: how to pay; free delivery over an amount; track your order. | `getEnabledPaymentMethods`; the `FREE_DELIVERY_THRESHOLD` setting (left out when not set); a link to `/track-order`. |
| `sell` | A band: "Sell on <store name>", one sentence, "Apply to sell". | Links to `/sell` (question 3). |

Not in this layout: the newsletter box (it saves nothing), the four fixed trust claims, the
"4.9 rating" and customer figures, the sample products the hero falls back to.

**Why the phone order is what it is.** The first drawing of this page opened, on a phone,
with a headline, a sentence, two buttons and the top edge of the shop tiles: a landing page
with nothing to tap. Measured, the deal of the day began 637px down, the categories 973px
and the first product shelf 1,236px, and the two hero buttons were repeated as quick links
600px lower. The brief is a dense, browsable front door with categories always at hand. So
under 1024px the order is: search (the header), the category row, one line of welcome, the
quick links, the deal of the day, the flash deals shelf, the featured shops shelf. A
category and a product are both in the first screen at 360px. The hero's sub-heading and
buttons are not drawn under 1024px; the quick links do their job. The three-column welcome
block is kept from 1024px.

- **One `h1`.** The headline is the page's `h1` in both forms; each width shows one of them
  and the other is `display: none`, so a reader meets one.
- **Featured shops is in the HTML twice** (in the welcome card for 1024px and up, as a shelf
  for narrower windows), eight small tiles each, one of them `display: none` at any width.
  That is the cost of letting a cached page serve both widths without layout shift.
- **States.** Signed out: no followed row; everything else the same. No deal of the day: the
  welcome block is two columns on a desktop and, on a phone, the strip and the quick links
  alone; no gap is left because the server knows before it renders. No shops or switch off:
  no "Featured shops" in either place, and the desktop card keeps its buttons. A catalogue
  with no sale: no flash row. An admin who hid `welcome`: the first section that is drawn
  carries a visually hidden `h1` with the store's name.
- **No layout shift.** Everything above is in the server's HTML except two rows. The
  followed row holds its height only when this browser remembers that the shopper follows
  shops (a `localStorage` note written by the Follow button and by the row itself);
  otherwise it holds none and, for a shopper who follows nobody, never appears. The
  recently-viewed row is the last row before the facts. Timer lines are in the server's HTML
  at their final height (see Product card), so a deal card does not grow after load.
- **Width.** 360: one column, the category row and shelves scroll sideways inside
  themselves, grids of two. 768: grids of three, eight categories across, facts in one row.
  1024: the three-column welcome block with the shop tiles inside it, shelves become rows of
  five, the `categories` section is not drawn because the header's category bar and the
  list in the welcome block replace it. 1440: rows of six, content capped at 1280px.
- **Depends on.** Switch: featured shops, followed row, shop lines, the Shops quick link.
  Piece 4: sponsored cards at positions 2 and 6 of `featured`, and a sponsored shop tile at
  position 2 of "Featured shops". They are ordinary cards and tiles with the "Sponsored"
  label. There is no sponsored row.

#### Search and category results (`/products`)

```
Home › Search
Results for "audio"                                       PHONE: [Filters (2)] [Sort: Best match ▾]
37 products and 1 shop                                    DESKTOP: filter column 240px | grid
[ Products 37 ] [ Shops 1 ]
┌ 1 shop matches "audio" ──────────────────────────────┐
│ (ka) Kathmandu Audio Lab   No reviews yet · 36 followers   [Follow] [Visit store] │
└──────────────────────────────────────────────────────┘
(On sale ✕) (Under Rs. 5,000 ✕)
[card][card]   ‹ Previous  1  2  Next ›
```

- **Title:** "All products", the category's name, or `Results for "<words>"`, with the
  count. The category's `seoIntro` sits under the title, two lines with "Read more".
- **Tabs** (only with a search and the switch on): Products, to this page; Shops, to
  `/shops?q=<words>`.
- **Shop strip** (only with a search and the switch on): up to three shops whose name
  matches (`searchPublicShops`), each a `ShopSign` with Follow and "Visit store".
- **Tools:** under 1024px a "Filters" button with the number of active filters, and the sort
  select, both always visible. Filters opens a sheet (a native `<dialog>`) with the same
  controls as the desktop column and a "Show N products" button.
- **Filters:** Category (links with counts), Price (two number fields and "Apply price";
  no fixed ceiling), Show only (On sale, Flash deals, New arrivals, In stock), "Clear all
  filters". These are today's query parameters: `category`, `minPrice`, `maxPrice`, `onSale`,
  `flash`, `isNew`, `inStock`, `sort`, `page`. No brand, rating or seller filter.
- **Sort:** today's values; "Best match" first when the switch is on.
- **Active filters:** removable chips, 44px, each named for a screen reader ("Remove
  filter: On sale").
- **Grid** of `ProductCard`; pages of 24 with 44px page links.
- **Data:** `ProductsListing`'s existing reads. One read is added, for the shop strip, and
  only when there is a search and the switch is on.
- **States.** No results: an empty state with the words searched, "Clear all filters", and,
  when shops matched, the shop strip above it. The database unavailable: today's fallback
  stays.
- **Width.** 360: tools row, chips, two columns. 768: three columns, still the Filters
  button. 1024: the filter column appears, three columns beside it. 1440: four beside it.
- **Depends on.** Switch: tabs, shop strip, "Best match", shop lines. Piece 4: sponsored
  cards at positions 2 and 7 of page 1, labelled; the first organic result stays first.

#### Deals (`/deals`)

Title "Deals" and the count; a grid of `ProductCard` in `mk-grid`, ending soonest first
(the page's existing read and its 60-second cache). The timer is inside the card, so it no
longer covers the discount badge. Empty: "No deals right now" with a link to all products.
Width as the results grid without the filter column.

#### Product (`/products/[slug]`)

```
PHONE                                   DESKTOP
Home › Audio › Wireless Earbuds Pro     [ gallery ] [ (TW) TrendWave              ] [ Sold by      ]
[ picture         1 / 5  (wish) ]       [         ] [ Product name                ] [ ▟▙▟▙▟▙▟▙▟▙▟▙ ]
[ t ][ t ][ t ][ t ][ t ]               [ thumbs  ] [ ★ 4.5  128 reviews          ] [ (TW) name    ]
(TW) TrendWave                                      [ Rs. 2,499  Rs. 3,200  Save… ] [ standing     ]
Product name                                        [ Ends in ...  62% claimed    ] [ [Follow][Visit] ]
★ 4.5  128 reviews                                  [ Colour: (Black)(White)(Blue)] [ Delivery and ]
Rs. 2,499  Rs. 3,200  Save Rs. 701                  [ In stock                    ] [ payment      ]
Ends in 05:14:00    62% claimed                    [ [- 1 +] [Add to cart]       ]
Colour: (Black)(White)(Blue)                        [ [        Buy now          ] ]
Quantity [- 1 +]       In stock          Description · Specifications · Questions · Reviews
┌ Sold by ─ ▟▙▟▙▟▙ ──────────────┐       More from TrendWave · You may also like · Recently viewed
│ (TW) TrendWave  Joined March…  │
│ ★ 4.6 (312) · 1,240 followers  │
│ [ Follow ]   [ Visit store ]   │
└────────────────────────────────┘
Delivery and payment
Description, Specifications, Questions, Reviews, rows
┌ (store)(cart 7) [Add to cart] [Buy now] ┐  ← action bar: the cart and its count are here
```

- **Order on a phone:** breadcrumb, gallery, the shop line, title, rating, price, the sale
  strip, option pickers, stock, then the "Sold by" box, delivery and payment, and the long
  sections. The seller is named above the title and the "Sold by" box is the first thing
  after the buying details, not the last thing on the page.
- **Gallery:** the main picture with a "1 / 5" counter, 56px thumbnails in a row under it,
  the wishlist button on the picture. The existing video tile and copy-link button stay.
- **Title** is the page's `h1`, 20px on a phone and 24px on a desktop.
- **Price block:** the price at 28px, the old price, "Save Rs. N"; the VAT note as today.
- **Sale strip:** the timer when the sale has an end time; the claimed bar and "N left at
  this price" only when the sale's starting stock is known; "Limit N per customer" when set.
  All from the product's own fields, as today's `FlashSaleStrip`.
- **Options:** 44px choices; a colour shows a dot and its name.
- **Buy block** (desktop, in the column): quantity, "Add to cart", "Buy now". On a phone and
  tablet the two buttons are in the action bar and **quantity is a labelled 44px stepper
  under the options, on the same row as "In stock"**. The action bar's "Add to cart" and
  "Buy now" use that value; the stepper stops at the stock and at the per-customer limit,
  and says which when it stops. Both steppers are one piece of state, so nothing is lost
  when the window crosses 1024px. Everything that exists today around the buy block stays,
  in this order under the buttons: order on WhatsApp, the restock form when sold out, the
  subscription block, bundle contents.
- **Not taking orders:** piece 3's `NotTakingOrders` replaces the buy block and the action
  bar, with its two buttons (Follow, Save for later).
- **Sold by** (`SoldBy`, Marketplace form): thin awning, 56px mark, name, "Joined …",
  rating, followers, product count, Follow and "Visit store" side by side.
- **Delivery and payment:** the existing delivery estimate (city select, "Use my location",
  the estimate), "Cash on delivery available" when it is for this product, and a link to the
  refund policy. The fixed "Returns 7 days" claim is not shown.
- **Long sections:** Description, Specifications (brand, SKU, weight, size), "Common
  questions" (the existing generated question list, as an accordion with 48px rows),
  Reviews (`ProductReviews`), Frequently bought together.
- **Rows:** "More from <shop>" (switch on; up to six of the shop's products through
  `listWhere`, ranked; a new read made only in this shell), "You may also like" (the
  existing similar products), "Recently viewed" (existing). All `ProductCard` shelves.
- Kept from today: the compare bar, the share buttons, the live "N viewing" line (as plain
  text under the stock line). Not kept: "N love this", which is the review count under
  another name.
- **Data:** `ProductView`'s existing reads and `ClientProduct`; the state route for the
  closed notice (existing). The page stays cached for 300 seconds and identical for
  everyone.
- **States.** Sold out; not taking orders; a product with no reviews; no shop (switch off:
  no shop line, no "Sold by", no "More from"); a subscription product; a bundle; the admin
  preview.
- **Width.** 360: one column, the quantity row, and the action bar with its four controls.
  768: gallery and details side by side, "Sold by" and delivery under them across the width,
  still the quantity row and the action bar. 1024: the same
  two columns with the buy block in the details column and no action bar. 1440: three
  columns (gallery, details, a side column with "Sold by" and delivery).
- **Depends on.** Switch: shop line, "Sold by", "More from". Piece 4: the tier name in
  "Sold by" once tiers are measured.

#### Store page (`/shop/[slug]`)

The four templates above. Data: `ShopView`'s existing reads (`getPublicShop`, products 24
per page, category counts, follower count, the closed state) plus the three new columns and,
for two templates, the section reads named under "Store page templates". Rendered per
request, as today. States: closed (the notice band), empty, filtered, nothing matches the
search, a shop with no logo, no cover, no rating. Width: on a phone the Follow button sits
under the name at full width in the two compact headers; covers are 118px high on a phone,
160px on a tablet, 200px on a desktop; the Catalogue template is rows up to 1023px and a grid
with a category rail from 1024px. Exists only with the switch on (404 otherwise, as today).

#### Shops (`/shops`)

Title "Shops", a sentence with the count, a "Find a shop by name" field (`?q=`), and a grid
of full shop tiles: awning, 56px mark, name, rating, product count, followers, a "Featured"
chip when the admin featured it, a "Not taking orders right now" chip when it is closed, and
a Follow button.

- **Data:** `listPublicShops` or `searchPublicShops`; `followerCounts`; the closed state of
  each shop from the scope; which shops this shopper follows from one `GET /api/follows`
  after sign-in is known.
- **States.** No match: "No shop is called <words>" with "Show all shops". Signed out:
  Follow asks to sign in and finishes after. A shop with no reviews.
- **Width.** 2 columns at 360, 3 at 768, 4 at 1024, 5 at 1440.
- Switch on only (404 otherwise).

#### Wishlist (`/account/wishlist`)

Inside the account frame. A grid of `ProductCard` with the heart filled; pressing it removes
the product, with "Removed. Undo" in the note. A closed shop's product keeps piece 3's "Not
taking orders right now" tag and has no add button. Data: `GET /api/wishlist` (existing).
States: loading (card-shaped placeholders of the final size), empty ("Nothing saved yet",
"Browse products"), signed out (the middleware sends the visitor to sign in), error with
"Try again".

#### Cart (`/cart`)

Phase A, before piece 4: one card listing every line, in the new look.

```
Your cart                                    DESKTOP: lines | summary 340px
5 items
┌──────────────────────────────────────┐
│ [pic] Product name                   │
│       Colour: Black                  │
│       Rs. 2,499  Rs. 3,200           │
│       [- 1 +]      (wish) (remove)   │   steppers and buttons are 44px
├──────────────────────────────────────┤
│ ...                                  │
└──────────────────────────────────────┘
Order summary: Items, You save, Delivery (worked out at checkout), Total
┌ Total Rs. 5,739        [ Check out ] ┐  ← action bar
```

- Each line: picture, name (a link), the variant on its own line, price, quantity, "Move to
  wishlist" (which now does it), "Remove". The line's key includes the variant, which fixes
  the stale-item Remove for variant lines inside this shell.
- The free-delivery progress and the items-no-longer-available notice stay, restyled.
- Summary: today's rows. The three fixed trust labels are not shown.
- **Empty cart:** "Your cart is empty", one sentence, "Browse products" and (switch on)
  "Browse shops", "Popular categories" as chips (the real top categories), and the
  recently-viewed shelf. The made-up "You might also like" products are not shown in this
  shell.
- **Width.** 360 and 768: one column, the action bar, no footer. 1024 and 1440: lines and a
  pinned summary; the checkout button is in the summary.

**Until Phase B is built, a cart with a seller's item is never drawn in Phase A's form.**
Piece 4 can go live while this layout is published and Phase B is not yet built. A shopper
would then see one flat list and one "Place order" where three cash-on-delivery orders will
be made, with a payment choice piece 4 ignores. So one pure rule, `cartArrangement` in
`src/lib/market/cart.ts`, decides, and both the cart page and the checkout ask it:

| Cart | Phase B not built | Phase B built |
|---|---|---|
| no seller's item | this layout's Phase A cart and checkout | the same |
| a seller's item | **piece 4's own grouped cart and package components, exactly as Classic draws them, inside this layout's header, navigation and footer** | this layout's Phase B cart and checkout |

The fallback is plain to look at (Classic's body inside the new chrome) and correct in every
word and number, which is the point. It is the only reason the layout may be published
before Phase B.

Phase B, once piece 4's grouped cart exists: one card per seller.

```
PHONE (360px)                               FROM 640px
▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙          ▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙
│ (logo) Bala Pasa                │          │ (logo) Bala Pasa   [ Check out these items only ] │
│ lines ...                       │          │ lines ...                              Subtotal │
│ Subtotal              Rs. 2,200 │
│ [ Check out these items only  ] │   the house group, first; its button is full width
└─────────────────────────────────┘   under the subtotal, because it does not fit beside
▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙   the name at 360px
│ (logo) Sold by TrendWave        │
│        Cash on delivery         │   the payment note is a line under the name, not a
│ lines ...                       │   label beside it, so a long shop name is not cut
│ Subtotal              Rs. 4,399 │
└─────────────────────────────────┘
▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙
│ (NH) Sold by Newa Home Store    │
│      (pause) Remove to check out│   never "Not included": it is in the way until removed
│ ┌ Newa Home Store is not taking orders right now ┐
│ │ Remove its items to check out the rest, or     │   piece 4's sentence, in its words
│ │ try again later.                               │
│ │ [ Move to wishlist ] [ Remove ]                │
│ └────────────────────────────────────────────────┘
│ line ...                        │
└─────────────────────────────────┘
Each seller sends their own package. Delivery is charged per package and shown at checkout.
Order summary: one row per seller, You save, Delivery (per package, at checkout), Items (6)

ACTION BAR, all shops open:   ┌ Items, 3 packages  Rs. 7,939        [ Check out ] ┐
ACTION BAR, a closed shop:    ┌ (pause) Newa Home Store is not taking   [ Review item ] ┐
                              │         orders right now                                 │
```

Groups, their order, their headings, "Check out these items only", the closed sentence and
the footnote about packages are piece 4's (`groupCart` and its wording). This piece gives
each group the awning, the 32px mark and the sign, the 44px controls and the action bar. A
cart with only the house's items looks like Phase A's.

- **A closed shop in the cart.** Piece 4's rule is that its items must be removed (or moved
  to the wishlist) before the rest can be checked out; this piece does not change that rule
  (question 10). What it must not do is what its first drawing did: head the group "Not
  included", leave it out of the totals, and then show a faded checkout button that does
  nothing and gives no reason, with the explanation 1,300px further down. Shops closing on
  a daily order limit make this a common state. So:
  - the group's second line reads "Remove to check out", with the pause icon;
  - the summary counts only what can be ordered, and says "7 items. 1 cannot be ordered
    right now." under the title;
  - **the action bar's total is replaced by the reason**, "<shop> is not taking orders right
    now", and **its button is a live "Review item"** that scrolls to the closed group and
    puts focus on "Move to wishlist". From 1024px the summary column shows the same reason
    and the same button where the checkout button would be;
  - "Check out these items only" on the house group stays live throughout;
  - with two or more closed shops the bar reads "2 shops are not taking orders right now"
    and "Review items" goes to the first.
- **Words on the main button.** Piece 4 names no label for the cart's main button; this
  layout uses "Check out", with the number of packages in the bar's small line.

#### Checkout (`/checkout`)

Phase A: today's single form, in the new look. Sections are flat cards with a fixed number
each (the number no longer changes as sections appear): saved addresses, recipient,
address, delivery note, delivery option, payment, and for a guest "save my details". Under
1024px the order summary is a closed `<details>` at the top ("Order summary, 5 items,
Rs. 5,989") and the action bar holds the total and "Place order". From 1024px the summary
is a pinned column with the button. Errors stay where they are raised today and gain
`role="alert"`. Coupon, gift card and store credit keep their fields.

Phase B: piece 4's packages, in the summary and as a section.

```
2  Your packages                              3 packages to one address
▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙▟▙      one card per package, awning in the shop's colour
│ (logo) Sold by TrendWave             │      32px mark, the sign; "Package 2 of 3" is the
│        Package 2 of 3                │      line under the name, so nothing is cut at 360px
│ [pic][pic]                           │
│ 3 items                    Rs. 4,399 │
│ Delivery       Free (over Rs. 2,000) │      its own delivery line
│ Package total              Rs. 4,399 │
│ (cash) Cash on delivery to the courier
│ Sold and delivered by TrendWave. Returns and problems with this item are handled by
│ TrendWave, not Bala Pasa.            │      piece 4's sentence, on every seller's package
└──────────────────────────────────────┘
3  Payment
   (cash) This checkout is cash on delivery. To pay online, check out Bala Pasa's items on
          their own.                          ← no payment choice is drawn; the section keeps its number
Order summary
   Package 1, Bala Pasa        Rs. 2,300
   Package 2, TrendWave        Rs. 4,399
   Package 3, Pokhara Beauty…  Rs. 1,490
   You pay on delivery, per package:
   Rs. 2,300  + Rs. 4,399  + Rs. 1,490        ← breaks only between amounts
   Promo code for Bala Pasa's package  [.......][Apply]
                                        [ Place 3 orders ]
ACTION BAR:  ┌ 3 packages, in all  Rs. 8,189        [ Place 3 orders ] ┐
```

Package order, the per-package delivery charge, the pay line, the button's words ("Place
order" for one, "Place 3 orders" otherwise), the line that replaces the payment choice when
a seller's package is present, the sentence about who answers for a seller's item, and the
confirmation at `/checkout/placed/<checkout id>` are all piece 4's. This piece draws them.

- **No payment choice** is drawn when a seller's package is present: not a disabled radio,
  not a greyed one. Piece 4's sentence stands in the Payment section. A checkout of Bala
  Pasa's items alone keeps cash on delivery, eSewa and Khalti as today.
- **The pay line wraps cleanly.** Each amount after the first is one unbreakable piece with
  its plus sign ("+ Rs. 4,399"), so the line breaks only between amounts. Three amounts fit
  on one line at 360px; five wrap to two.
- **The action bar** has no room for three amounts, so it shows their sum under "3 packages,
  in all". The sum is arithmetic on piece 4's package totals, not a new figure, and the
  per-package line stays in the summary directly above the button on a desktop.
- Coupon, gift card and store credit fields are labelled "for Bala Pasa's package", as piece
  4 says, and are not drawn when there is no house package.

#### After checkout

`/checkout/success`, `/checkout/success/[orderId]`, `/checkout/failed`, the waiting screen of
`/checkout/verify`, and (piece 4) `/checkout/placed/[checkoutId]`: a centred card, an icon
and a sentence that say the same thing (a tick and "Order placed", a cross and "Payment did
not go through. Your cart is kept."), the order code, the next step as a button ("Track
this order", "Try again", "Back to cart"). The emoji in the verify notices are replaced by
icons in this shell.

#### Account

One frame for every account page (`AccountFrame`, used by `account/layout.tsx`): the
shopper's initials and name at the top, with "Sign out" beside them from 640px; the account
navigation; then the page. In Classic the frame renders its children and nothing else.

**Sign out is always reachable on a phone.** Under 640px there is no room for it beside the
name, and a shared family phone is common, so it appears twice: as the last entry of the
navigation row, and as a full-width 44px button with its icon and the words "Sign out" at
the foot of every account page, above the footer. It is never an icon alone.

- **Navigation:** the nine entries of today's `/account` list (Orders, Wishlist, Addresses,
  Profile, Invoices, Loyalty points, Store credit, Referrals, Subscriptions) plus "Followed
  shops" after Wishlist when the switch is on. From 1024px it is a 232px column; under that,
  a row that scrolls sideways inside itself with 44px entries. The current entry has
  `aria-current="page"`.
- Each page's own back arrow and its private background are not drawn in this shell.
- **Overview** (`/account`): the three most recent orders, and counts (orders, wishlist,
  reviews) as plain figures; loyalty points and store credit as two rows with their real
  values, not as gradient cards.
- **Orders** (`/account/orders`), Phase A: one card per order: its code, date, total, a
  status chip (an icon and a word, one component for all three places that print a status
  today), the four-step line Placed, Confirmed, Shipped, Delivered (a cancelled order shows
  the chip and no line), thumbnails of its items, and its actions (Track, Cancel while
  allowed, Write a review, Request return when the order qualifies). Cancel can be started
  from the detail page too.
- **Order detail** (`/account/orders/[id]`): summary and actions, items (each a link to its
  product), payment summary, delivery address, the activity timeline with an icon per
  courier status in place of today's emoji.
- **Orders, Phase B:** orders that share a checkout are drawn together under one heading
  ("Placed 27 November 2026, 3 packages"; an order on its own is headed "Placed 14 November
  2026"). The heading carries **no order number**, because there is none that covers the
  group: each package is its own order. Under it one sentence says so: "Each package is its
  own order with its own code. Quote that code to track or cancel it." Each package is a
  row with, in this order: the seller's 32px mark and sign ("Sold by <shop>", or the store's
  name for the house package) with piece 4's "Package 2 of 3" as the line under the name;
  **its own order code** and its total on one line ("Order BPSTREN-K7Q4XM", "Rs. 4,399");
  the stage chip in piece 4's words on a line of its own (the longest, "Waiting for the
  seller to accept", does not fit beside a name at 360px); the four steps; thumbnails; and
  its own buttons, "Track" and "Order details", which wrap under the thumbnails on a phone.
  There is no shared "Order details and invoice" link. The detail page shows piece 4's
  package line with the seller's sign.
- **Followed shops** (`/account/following`): one card per shop with a thin awning, a 44px
  mark, the sign, a "Not taking orders right now" chip when closed, "Visit store" and the
  Follow button. Empty: "You are not following any shop yet" and "Browse shops".
- **Addresses, Profile, Invoices, Loyalty, Store credit, Referrals, Subscriptions, Edit
  address, Request return:** the same content, in the frame, with labelled 46px fields,
  44px buttons, the shared empty state and placeholders of the final size while loading.
- **Set a password** (`/account/setup`): the sign-in card's form.
- **States:** loading, empty, error with "Try again", and a session that expired (a card
  with "Sign in again").
- **Width.** 360 and 768: the navigation row, then the page. 1024 and 1440: the navigation
  column and the page.

#### Sign in, sign up, reset (`/login`, `/register`, `/reset-password`)

A centred card, 420px at most, inside the shell (header, bottom navigation, footer). Each
field has a visible label tied to it, the right `autocomplete` (`email`,
`current-password`, `new-password`, `name`, `tel`), a 46px height and 16px text. "Show
password" is a 44px button that says its state. Errors are `role="alert"` and name the
field. When the visitor was sent here by an action, a note says so: "Sign in to follow
shops. We will finish what you started as soon as you are in." The sign-in card says that an
account is not needed to order. The store's own logo setting is used, not a fixed file. No
social or phone sign-in is drawn; there is none.

**All of this is in the Marketplace form of the card only.** The label ties (`id` / `for`),
the `autocomplete` values, `role="alert"` and `aria-pressed` are attributes of the
Marketplace card. The Classic sign-in, sign-up and reset pages keep their markup byte for
byte: adding these attributes there would change what a password manager offers and what a
screen reader announces for today's shoppers before any switch, it is a Classic fix the
non-goals rule out, and `/login` and `/register` are in the HTML pin, which keeps every
attribute and would rightly fail.

#### Track order (`/track-order`)

A lookup card (order code and phone), then the result: the status chip, the four-step line,
the courier's events with icons, the proof-of-delivery picture when there is one. Piece 4
adds "Cancel this order" for a seller's order; it takes this look.

#### Static and policy pages, Sell with us, the rest

- `/about`, `/faq`, `/privacy`, `/terms`, `/refund-policy`, `/shipping-policy`,
  `/cancellation-policy`: `PageShell` in this shell is a breadcrumb, the title, and text at
  most 68 characters wide. The FAQ is an accordion with 48px rows.
- `/contact`: the contact details as rows with icons and names, and the form with labelled
  fields.
- `/sell`: the title, what a seller gets (the existing copy), and `ApplyForm` with labelled
  46px fields and one filled button. On a phone the form's submit is an ordinary button, not
  an action bar.
- `/invite/[token]`: the sign-in card's shape, naming the shop that invites.
- `/follow` (the social links page): the same rows as Contact; its fixed emerald gradient
  is not drawn in this shell.

#### Not found, errors, empty and loading states

- **Not found.** A large "404" in `--mk-accent-text` (decoration, hidden from readers), "We
  cannot find that page", one sentence, a product search field, buttons to Home, Deals and
  Shops (switch on), and four real categories as chips. It has the header, the navigation
  and the theme. In Classic the page is today's page, unchanged.
- **Error.** "Something went wrong on this page", "Try again" and "Go home", inside the
  shell. In Classic, today's page, unchanged.
- **Empty state:** one component: an icon in a quiet square, a heading, one sentence, one or
  two buttons. Used by every list in this shell.
- **Loading.** No new route-level loading files are added: a loading file would change how
  navigation feels in Classic too. Client pages show placeholders with the final size of
  what they stand for; rows fetched in the browser follow the rule under Home.

### Every route under `src/app/(shop)`

A is Phase A (ships alone). B is Phase B (after piece 4). "Frame" means the account frame.

| Route | What it becomes in the Marketplace layout | Phase | Needs |
|---|---|---|---|
| `/` | Home, the twelve sections | A | switch for shops rows; piece 4 for sponsored |
| `/products` | Results: tabs, shop strip, tools, filters, grid | A | switch for tabs and strip; piece 4 for sponsored |
| `/products/[slug]` | Product: seller above the title, "Sold by" up, action bar | A | switch for seller parts |
| `/deals` | Deals grid with timers in the cards | A | |
| `/shops` | Shops list with search and Follow | A | switch |
| `/shop/[slug]` | Store page, four templates | A | switch |
| `/cart` | Cart: flat list (A; only for a cart with no seller's item), grouped by seller (B). Between the two: piece 4's own body inside this chrome | A, B | piece 4 for groups |
| `/checkout` | Checkout: fixed-number sections, action bar (A; only with no seller's item), packages (B). Between the two: piece 4's own body inside this chrome | A, B | piece 4 for packages |
| `/checkout/success`, `/checkout/success/[orderId]` | Confirmation card | A | |
| `/checkout/failed` | Payment failed card | A | |
| `/checkout/verify` | Waiting screen (its loading file), icons for its notices | A | |
| `/checkout/placed/[checkoutId]` | Packages placed (the route is piece 4's) | B | piece 4 |
| `/login`, `/register`, `/reset-password` | Sign-in cards | A | |
| `/account` | Overview in the frame | A | |
| `/account/orders` | Order cards (A), packages grouped by checkout (B) | A, B | piece 4 for packages |
| `/account/orders/[id]` | Order detail (A), with the package line (B) | A, B | piece 4 for packages |
| `/account/orders/[id]/edit-address`, `/return` | Forms in the frame | A | |
| `/account/wishlist` | Wishlist grid of product cards | A | |
| `/account/following` | Followed shops | A | switch |
| `/account/profile`, `/addresses`, `/invoices`, `/loyalty`, `/store-credit`, `/referrals`, `/subscriptions` | Same content in the frame | A | |
| `/account/setup` | Set-password card | A | |
| `/track-order` | Lookup and result | A | piece 4 adds cancel |
| `/sell` | Sell with us | A | |
| `/invite/[token]` | Invite card | A | |
| `/follow` | Social links rows | A | |
| `/about`, `/contact`, `/faq`, `/privacy`, `/terms`, `/refund-policy`, `/shipping-policy`, `/cancellation-policy` | Text pages | A | |
| not found, error | Themed, inside the shell | A | |
| header, footer, phone navigation, announcement, popup | The shell | A | |

### What depends on the switch, and on piece 4

The layout and the switch are independent. Marketplace with the switch off is a dense
single-seller store: no shop names, no Shops entries, no scope in the search.

| Element | Switch off | Switch on | Piece 4 |
|---|---|---|---|
| Search scope "Shops", Shops tab on results, shop strip | absent | present | |
| Bottom navigation's third entry | Deals | Shops | |
| Category bar and footer "Shops" link | absent | present | |
| "Sell with us" links and the home band | absent | present (question 3) | |
| Shop line on cards, "Sold by", "More from <shop>" | absent | present | tier name once measured |
| Featured shops (in the welcome card on a desktop, a shelf on a phone) | absent | present | sponsored tile at position 2 |
| Followed row; Followed shops in the account | absent | present | |
| `/shops`, `/shop/<slug>` and its templates | 404 | present | |
| "Not taking orders right now" | cannot occur | present | the `busy` reason |
| "Sponsored" label | | | present where piece 4 places a card |
| Cart groups, packages, "Place N orders", the placed page | | | present with checkout live |
| Shop appearance in the vendor panel | usable | usable | |

### Component inventory

New, under `src/components/market/`:

| Component | What it is |
|---|---|
| `MarketHeader`, `MarketSearch`, `CategoryBar` | the header, the scoped search, the desktop category row |
| `MarketBottomNav`, `CategorySheet`, `ActionBar` | phone navigation, the categories dialog, the page's action bar |
| `MarketFooter` | accordions on a phone, columns on a desktop |
| `MarketCard`, `ProductRow` | the product card and its row form |
| `Shelf`, `SectionHead`, `Pager`, `Crumbs` | a row of cards, a section's heading with its link, page links, breadcrumb |
| `Countdown` | one shared ticker; the timer |
| `EmptyState`, `StatusChip`, `OrderSteps`, `Toast` | the shared states |
| `Sheet` | a native dialog used by the filter sheet and the category sheet |
| `AccountFrame` | the account navigation and header |
| `PreviewLookBand` | the admin's "preview of your draft look" band |

New, under `src/components/shop/`: `ShopMark` (the one mark), `Awning`, `ShopSign`,
`StoreFront` (chooses the template) and `templates/Front`, `Catalogue`, `Collections`,
`DealsFirst`.

New, under `src/components/home/market/`: `MarketHome`, `Welcome`, `CategoryRounds`,
`FlashRow`, `TrendingRow`, `CategoryRows`, `RecentlyViewedRow`, `FactsStrip`, `SellBand`.

New, under `src/components/vendor/`: `ShopAppearance`, `ImageField` (with the mark at its
five sizes), `TemplatePicker`, `AccentPicker`, `PreviewDialog`.

New, under `src/components/admin/`: `ui.tsx` (Phase C: card, page header, button, field,
table, empty state, loading placeholder).

Existing, given a Marketplace form (Classic output unchanged):

| Component | Change |
|---|---|
| `ThemeProvider` | `data-shell`; the shell and the Marketplace home order come from the server's prop, never from a posted theme; the "ready" message says what the frame was rendered with |
| `Navbar`, `BottomNav`, `FooterFrame` / `Footer` | draw the Marketplace part when the shell is Marketplace |
| `ProductCard` | draws `MarketCard` when the shell is Marketplace |
| `HomeSections` and `(shop)/page.tsx` | place `marketHome` sections |
| `ProductsListing`, `ProductSidebar`, `CategoryChips` | results tools and filters; the sidebar takes its base address as a prop |
| `ProductDetailClient` | split into shared blocks; a Marketplace arrangement beside the Classic one |
| `ProductReviews` | `mk:` skin |
| `SoldBy`, `NotTakingOrders`, `FollowButton`, `ShopLine` | Marketplace form; `ShopLine` gains the 18px letter mark and becomes a link |
| `ShopView`, `ShopHeader`, `ShopSearch`, `ShopTile` | templates; the tile's full form with awning, followers, chips, Follow |
| `FeaturedShops`, `FollowedShopsRow` | shelf form; the height rule |
| `StoreBanner`, `StorePopup`, `WhatsAppButton`, `MaintenanceGate` | `mk:` skin and bar offsets |
| cart page, `CheckoutClient`, account pages, auth pages, `PageShell`, `ApplyForm`, track order | `mk:` skin; structure changes named above |
| piece 4's `SellerGroup`, `PackageSummary`, `PackageLine` | Marketplace form (Phase B) |
| `src/components/vendor/ui.tsx`, `VendorShell`, admin components | Phase C refresh |

### Accessibility rules (decision 6)

- Text contrast at least 4.5:1, in every preset and for any palette, enforced where the
  colours are computed (`marketTokens`) and tested there. Borders of inputs and the marks
  that show state at least 3:1.
- Every control is at least 44 by 44px. Links inside running text are exempt.
- One visible focus style everywhere (see Tokens). Focus order follows reading order. After
  a client navigation, focus goes to the page's `main`.
- Every input has a label tied to it. Every icon-only button has a name. Every picture has
  alt text: a product's name for a product picture, empty for decoration, "<shop> logo" for
  a mark that is the only thing naming the shop and empty when the name is printed beside it.
- State is never colour alone: sale (the words "% off"), sold out (the words), closed (an
  icon and the title), status (an icon and a word), the current tab or page (weight, a mark,
  and `aria-current`), a followed shop (a tick and "Following").
- Dialogs are native `<dialog>` elements opened with `showModal`, so focus is held and
  Escape closes them.
- Live regions: the note is `role="status"`; errors are `role="alert"`. Countdowns are not
  announced.
- The page never scrolls sideways. Shelves, chip rows and the account navigation scroll
  inside themselves and can be reached and scrolled by keyboard.
- Zoom stays allowed. No text under 12px; inputs 16px.
- No emoji as icons, including the courier status icons and the category icon.
- Reduced motion: the existing rule; nothing in this layout animates on its own except
  digits.

### Performance and caching (decision 7)

- The shell is part of the published theme, so it is the same for every visitor and is baked
  into cached HTML exactly as the palette is today. Publishing already rebuilds every page.
- Nothing in the shop layout or a cached page reads a cookie, a header or the query string
  to choose the layout. `getActiveTheme()` reads the login cookie only when Draft Mode is on
  for the request, and such a request is never served from or written to the cache.
- `/` keeps `revalidate = 300`, product pages 300, `/deals` 60. The tests that pin those
  values keep passing.
- The home page's deal of the day, flash deals and trending rows move from a fetch in every
  visitor's browser to the server's build of the page, in this shell only. Their figures are
  as fresh as the page (five minutes), the same as a product page's stock today.
- Rows that must be fetched in the browser reserve their height or sit where they push
  nothing a visitor is looking at (see Home).
- Header, bottom navigation, action bar and `main`'s paddings have fixed heights in CSS per
  shell.
- Product pictures keep `next/image` with today's `sizes`. Shop images stored by this piece
  are local and go through `next/image` with fixed dimensions. The site's fonts are the
  bundled ones; nothing is loaded from another host.
- Marketplace-only client components are loaded on demand from the places that choose
  between the shells, so a Classic visitor's JavaScript does not grow by more than those
  choices.
- A seller's save never calls `revalidatePath`.
- **Metadata and structured data do not depend on the shell.** A page's `<title>`, meta
  description, canonical address, robots, Open Graph tags and every JSON-LD block are
  produced by code that runs before, and outside, the choice between the two arrangements,
  so they are the same in Classic and in Marketplace. The three files that hold JSON-LD and
  gain a Marketplace branch (`(shop)/page.tsx`, `ProductView.tsx`, `faq/page.tsx`) keep
  their `<script type="application/ld+json">` elements above the branch. The HTML pin keeps
  JSON-LD (it strips only executable and flight scripts), and the verification compares
  these six things between the two layouts.
- **Timers are in the server's HTML at their final size and carry no server-clock digits**
  (see Product card): no hydration mismatch on a cached page, no growth after load. The
  bar for `/` and `/deals`, measured on a production build with a page at least two minutes
  old: no hydration warning in the console and no layout-shift entry above 0.01.
- **An upload cannot take the store down** (see Uploads): one image job at a time, a limit
  per shop, a pixel limit checked from the header, bounded files on disk.

### Mobile apps (decision 8)

Nothing is removed or changed in meaning. Added, and only with the switch on: `accent` on
the `shop` of a product; `banner`, `pageTemplate` and `accent` on a public shop. `GET
/api/store-config` is untouched. The apps can ignore all of it.

### Phase C: vendor panel and admin

Structure, navigation and wording stay. The refresh is a set of rules applied through
shared pieces, so that screens change together. The vendor panel has them
(`src/components/vendor/ui.tsx`, `VendorShell`). **The admin does not**:
`src/components/admin/` holds navigation, dialogs and editors, only 11 files under
`src/app/(admin)` import from it, and its 42 pages (about 16,700 lines) hand-write their
Tailwind, with several hundred uses of 9 to 11px text. So the admin's refresh first builds a
small set of shared pieces (card, page header, button, field, table, empty state, loading
placeholder), then moves the pages onto them one area at a time (orders and returns;
products; settings; vendors; everything else), each area with its own before and after
pictures and its own exercise of what staff do there. The rules:

- one focus style, the same as the storefront's;
- every control at least 44px; no text under 12px; secondary text at 4.5:1;
- one card (surface, 1px line, one corner size), one page header (title, a sentence, the
  page's action), one table that becomes stacked rows under 640px, one empty state, one
  loading placeholder;
- filled buttons that pass 4.5:1 with the store's accent, by the same rule as `--mk-action`;
- icons only from `lucide-react`; no emoji.

What may stay, so the check has a fixed pass line: a dense data table may keep 12px text in
its cells and rows under 44px on a desktop, as long as every control in it is 44px on a
phone and the table stacks under 640px. Nothing else is exempt.

Every admin page is covered, including the six that are not in the menu and so are easy to
miss: an order, a product being edited, a vendor (with the new "Remove logo" buttons), a
return, a message, an email event.

Both panels sit outside the storefront's theme scope and keep using the old accent setting.
The Shop appearance screens are built to these rules from the start.

### The complete verification (decision 10d)

Run by the agent, with a local database, seed shops and a local server. No owner step.

**How a page is seen in the Marketplace layout during the checks.** The draft preview shows
the layout only to an admin in Draft Mode, and a browser holds one sign-in. A signed-out
shopper and a signed-in customer, which is nearly everybody, could not be looked at that
way. So the checks publish the layout **on the local database** (a local-only tool saves the
original theme setting first and puts it back afterwards), and then the admin, the seed
customer and a signed-out visitor all see it. The draft preview itself is proved where it is
the subject: its own task, the admin's editor, and the end-to-end check.

1. **Every route, every theme, two widths, with a picture.** For each of the 42 routes and
   the not-found page, in each of the six presets, at 360 and 1440: open it with the
   Marketplace layout published locally, in the session the route needs (signed out, the
   seed customer, or the admin), save a screenshot, and run the page check (no sideways
   scroll, no control under 44px, no text under 12px, every input labelled, every picture
   with alt text, text contrast at least 4.5:1). States that have their own look are opened
   too: signed in and out, empty cart, empty wishlist, a closed shop, a sold out product,
   each of the four templates, a search with no results. At 768 and 1024 every route is
   opened once in Aurora and once in Midnight. This is about a thousand pictures, more than
   can be typed or looked at by hand, so it is driven by a script that writes **one manifest
   line per cell** (route, state, preset, width, session, HTTP status, the `data-shell`
   found on the page, the picture's path, the page check's findings). **A cell whose page
   did not carry `data-shell="marketplace"` is a failure**, so a picture of Classic can
   never be counted. The looking is done on contact sheets: one sheet per route, its six
   presets side by side, so each sheet is one image to look at.
2. **Keyboard.** On the ten main screens: tab through from the skip link to the footer;
   every control is reached in order, shows the focus style, and works with Enter or Space;
   both dialogs hold focus and close with Escape.
3. **The default layout is unchanged.** Not judged against files taken weeks earlier: over
   the length of this work the data those files depend on moves (orders are seeded and
   placed, stock and seven-day sales change, page views are counted, sales end, "new" flags
   expire), and both the snapshot and the pin would report data as differences. Instead,
   **two servers at the same moment on the same database**: the commit this work branched
   from, in a second working tree on another port, and the finished tip. Both are
   snapshotted and pinned in one run and compared, with Classic published, with the switch
   off and with it on. During the work, each task's check is a before and after inside that
   task: capture, change code only, capture again, compare. Screenshots are compared with
   moving parts frozen and live elements masked, to a stated threshold.
3a. **Search engines see the same thing in both layouts.** For `/`, two product pages, a
   category page, `/faq` and a store page: the `<title>`, the meta description, the
   canonical address, robots, the `og:` tags and every JSON-LD block are extracted with
   Classic published and with Marketplace published, and are equal. Any intended difference
   is listed in the results document with its reason.
4. **Isolation.** The isolation check, extended: one vendor cannot read, upload to, save or
   preview another vendor's shop appearance; a packer cannot; a signed-out caller cannot;
   the upload refuses a wrong type, a renamed file, an oversize file, an undersized picture
   and SVG; the appearance route refuses an outside address and another shop's file; a new
   shop made with a `logo` in the request has none; the 21st upload in an hour is refused;
   a shop never has more than two files of a kind on disk.
5. **Tests.** Template selection, the accent rules, the upload rules, the token contrast
   across presets, the shell's default, the Classic stylesheet's identity, every rule of the
   layout's stylesheet being scoped, the publish guard, and the cart rule that keeps a
   seller's item out of the Phase A arrangement.
6. **Caching**, against a production build: `/` and a product page are still cached; a
   publish shows the new layout on the next request; turning the preview on changes nothing
   for a second browser; `/` and `/deals`, at least two minutes old, hydrate with no warning
   and no layout shift above 0.01.
7. **A results table** at `docs/marketplace-look-results.md`, generated from the manifest:
   one row per route and state, a column per theme and width, the session the cell was
   taken in, a pass or the defect found and what was done about it, and the path of each
   screenshot.
8. **No message leaves the machine.** Wherever a check places, cancels or re-statuses an
   order or submits a password reset, the keys that send WhatsApp alerts, staff mail and
   low-stock mail are parked first, the seed customer's `.invalid` address is the only
   recipient, stock is put back afterwards, and the server log is read for a sent-mail line.

### Deployment and rollback

- The schema change is three nullable columns on `shops`. `db push` adds them without a
  question. A rollback that pushes an older `schema.prisma` would drop them (the workflow
  passes `--accept-data-loss`), losing sellers' choices but nothing else; the note says to
  roll back by publishing Classic, not by reverting the schema.
- **The columns are checked on every deploy, whatever git says.** `accent` is inside
  `PUBLIC_SHOP_SELECT`, which is inside every public product select, with the switch on or
  off. So from the first deploy of this code, every product list, product page, deals and
  promotions query names `shops.accent`. The workflow pushes the schema only when
  `schema.prisma` differs between the old and the new commit, and reads the old commit
  after its `git reset --hard`; a deploy that stops between the reset and a finished push
  (a failed `npm ci`, a dropped database connection) and is run again sees no difference,
  skips the push, builds and restarts, and the live store, with Classic published and the
  switch off, runs queries against columns that do not exist: product pages fall back to
  empty lists or sample products. The same holds for the second site, which the same
  workflow deploys with its own database. So `scripts/look/check-columns.mjs --production`
  reads `banner`, `page_template` and `accent` from `information_schema.columns` for
  `shops` and exits 1 naming what is missing; the workflow runs it for both sites after
  `prisma generate` and before the build, unconditionally, so a failure stops before the
  swap and the restart. A test of the workflow file pins that.
- **Never a schema that lacks what is live.** The workflow resets to `origin/master` and
  pushes with `--accept-data-loss`. A push whose `schema.prisma` lacks piece 4's tables
  (orders' new columns, credit) or this piece's three columns would drop them. Before any
  push to `master`, `git diff origin/master -- prisma/schema.prisma` must show additions
  only. This is why this piece and piece 4 are one line of history (see "What ships
  first").
- The code is safe before anything is published: the saved theme has no `shell`, which
  reads as `classic`.
- `sharp` is used by app code for the first time; the note has a check that it loads on the
  server.
- Uploaded files live under `uploads/`, which the deploy does not touch.
- Switching on is the owner's step: preview, then Publish. Switching off is choosing
  Classic and publishing.

## What ships first

- **Phase A** ships alone and changes nothing until an admin publishes the layout: the
  shell in the theme, tokens, the preview, the header, navigation and footer, the product
  card, home, results, deals, product, shop logos and covers, the four templates and the
  vendor's Shop appearance area, the shops list, and every other customer page in its
  pre-piece-4 form (a flat cart, today's checkout, order cards). It ends with the admin's
  control, an accessibility pass and a deployment note.
- **Phase B** follows piece 4's customer surfaces: cart groups, checkout packages, the
  placed page, order packages, "Sponsored" labels and the tier name in their Marketplace
  form.
- **Phase C**: the vendor panel and admin refresh, then the complete verification and the
  results table.

**One line of history with piece 4.** Both pieces were planned from the same tip of
`vendor-catalog`, and both rewrite the cart page, the 1,699-line checkout, the account
orders pages, order tracking, the product card, the shop tile, the featured rows, the public
product select, the vendor shell, the isolation check and the schema. As siblings they
cannot be combined by a rebase: whichever ran second would be asked by `prisma db push` to
drop the other's columns or tables on the shared local database, and a deploy of either
alone would drop the other's live objects. So:

- The two branches are never siblings. This piece's Phase A is built from the finished tip
  of `vendor-catalog`; piece 4 is then built from this piece's Phase A tip. If piece 4 has
  already been started from `vendor-catalog` by the time this work begins, this piece is
  built from piece 4's tip instead. Which one happened is written at the top of the
  deployment note.
- Where the two meet there is a **numbered integration task**, not the word "rebase": merge,
  resolve the cart, the checkout and the card by hand, then run piece 4's own checkout
  characterization (which records the order request body) **and** this piece's pin and
  snapshot in Classic, before any Phase B task. The Marketplace cart and checkout are forks
  of files piece 4 edits on the Classic side, and `/checkout` is not in the HTML pin, so the
  hand-merged order-placing code is proved there, not after Phase B has been stacked on it.
- A `prisma db push` that asks a question is a stop, never a "yes".
- **The Marketplace layout may be published before Phase B is built only because of the
  cart rule** under Cart: a cart with a seller's item is drawn by piece 4's own components
  inside this layout's chrome until Phase B replaces them.

## Differences from the mockup

The mockup's Cart, Checkout, Orders and sponsored positions were redrawn to piece 4's
structure after its documents were read, so the owner sees the arrangement that will ship:
a house group with "Check out these items only" and then "Sold by" groups; a checkout with
one card per package, piece 4's cash-on-delivery sentence in place of the payment choice,
the per-package pay line and "Place 3 orders"; orders grouped under "Placed <date>, N
packages" with each package carrying its own order code; "Sponsored" on cards 2 and 6 of
Featured products, tile 2 of Featured shops and cards 2 and 7 of a results page. It also
shows the closed-shop cart with its live "Review item" button, the cart icon and quantity
on the phone product page, Sign out on the phone account page, realistic logos at every
size, the phone home order, and the seller's preview dialog. What still differs:

- **The mockup's cart, checkout and orders are Phase B's.** Phase A's flat cart, single-form
  checkout and one-card-per-order list (for a store with no seller's items in the basket)
  are described under their screens and are not drawn. The checkout screen has a control
  that shows a checkout of Bala Pasa's items alone, with its payment choice.
- **Sample figures and codes.** Order codes, package totals and delivery charges in the
  mockup are invented in piece 4's shapes.
- **Hero text.** The mockup's headline is sample copy. The layout shows the admin's hero
  settings (question 6).
- **Footer sentence.** The mockup's "Many shops from across Nepal, one basket, one
  checkout." is not shown; the footer shows the store's contact details from settings.
- **Category pictures.** The mockup draws glyphs. The layout uses the category's image or a
  product picture.
- **Shop logos.** The mockup's four logos are drawings made for it, in the style of real
  sellers' logos. The layout shows what each seller uploads.
- **The seller's preview dialog** is a full-frame view in the mockup. In the build it is a
  native `<dialog>` holding the preview route in an iframe.
- **The Categories entry** of the bottom navigation opens a sheet of all categories instead
  of going to the results page.
- **Breakpoints.** The mockup's 600, 900 and 1200 are the site's 640, 1024 and 1280.
- **Product page at 1024px** is two columns; the three-column arrangement starts at 1280px.
- **The cover with no photo** is a short tinted band, not a stand-in picture.
- **Bazaar** is in the theme list like the other five; the mockup leaves it out.
- The mockup's "Featured" chip, follower counts on tiles, and finding a shop by name are
  kept: each is on data that exists.

## Left out, possible later

Each needs data the site does not have: an image banner slider (a slide model and an admin
screen), category sub-menus (a category tree), seller chat, vouchers, coins, live streams,
"sold" counts on cards, a shop description or tagline, public product questions and answers
(the admin has a Q&A screen; nothing public), brand, rating and seller filters, select
boxes per cart line, a newsletter (a subscription store), admin-configurable trust claims,
popular search words, Devanagari type, a shop's own category order for the Collections
template, per-shop cover focal point.

## Left to the builder

- Whether the Marketplace CSS lives in `globals.css` or in a file it imports, as long as
  every rule is under `[data-shell="marketplace"]` and the `mk:` variant is declared once.
- The exact split of `ProductDetailClient` into blocks, as long as the Classic page's HTML
  is the same before and after and the Marketplace arrangement uses the same blocks and the
  same logic.
- How today's quick add treats a product with options; the Marketplace add button does the
  same.
- Whether the root not-found page stays prebuilt. It must show the published layout on the
  next request after a publish; if it does not, make that one page per-request.
- The `sharp` encoding options (WebP quality, effort) within the sizes and limits stated.
- The picture of each template on the picker (a small wireframe drawn in CSS).
- Whether Draft Mode's cookie works over plain HTTP on the development server in the browser
  used; if not, the preview is checked against a local production build.

## Questions for the owner

Each has the default this document was written with.

1. **The Bazaar theme's orange (`#F85606`) is another marketplace's brand colour.** Default:
   leave Bazaar as it is, because changing it would change an existing theme, and warn in
   the editor when it is combined with the Marketplace layout. Say if you would rather have
   Bazaar's accent changed to a colour of your own.
2. **Should store templates, covers and shop colours also show in the Classic layout?**
   Default: no. They show in the Marketplace layout only; the logo shows in both.
3. **"Sell with us" links** (header, footer, a band on the home page). Default: shown only
   while vendor listings are live.
4. **After signing in, a visitor sent from an account page lands on the account overview,
   not where they were going.** This is an existing defect (the sign-in page reads
   `returnTo`; the middleware sends `redirect`). Default: left as it is, like the other
   existing defects piece 3 held back for you, because fixing it changes today's behaviour.
5. **The cart drawer.** Default: the Marketplace layout does not use it; adding a product
   shows "Added to cart" with a link, and the cart is a page.
6. **Hero wording.** Default: the layout shows your current hero text. You may want to
   change it in Settings to say that many shops sell here, once they do.
7. **Seller images go live without approval.** Default: yes, at once, with "Remove logo",
   "Remove cover" and "Reset template and colour" for you on the vendor's page in the admin.
8. **Fixed promises.** Today's home page says same-day delivery, 100% authentic, 7-day
   returns and 24/7 support. Default: the Marketplace layout does not repeat them, because
   they are not settings and are not true of every seller. It states how to pay, the free
   delivery amount you configured, and how to track an order.
9. **When to publish** is yours: Phase A can be published the day it is finished, with the
   cart and checkout in their present single-seller form. If seller checkout (piece 4) goes
   live before this layout's Phase B is built, a basket with a seller's item shows piece 4's
   own grouped cart and package checkout inside the new header and footer: plain, and right
   in every word and number. Publishing always asks you to confirm a change of layout, and
   publishing a colour change never changes the layout by accident.
10. **A closed shop in the cart blocks the rest** (piece 4's rule: remove its items, or try
    later). Default: kept. The layout shows the reason on the checkout bar and a "Review
    item" button that goes to the item, and never a dead button. Say if you would rather the
    open shops' packages could be checked out with the closed shop's items left in the cart;
    that is a change to piece 4, small on the page and larger behind it.
11. **Logos on product cards.** Default: product cards (an 18px slot) always show the shop's
    two letters on its colour, and the uploaded logo shows from 32px up: cart, packages,
    shop tiles, the "Sold by" box, the store page. A real logo at 18px cannot be read.
