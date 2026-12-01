**Order of building: `marketplace-look` was cut from the finished tip of `vendor-catalog` (commit 098af9f) because no `vendor-selling` branch existed then; piece 4 (`vendor-selling`) must be created from, or rebased onto, the tip of `marketplace-look` Phase A, never started beside it.**

# Deploying the Marketplace look (Phase A)

What this release adds: a second storefront layout, "Marketplace", that an admin can preview on
the real pages and publish or leave; and, for every shop, a logo, a cover photo, a colour and one
of four store page templates, chosen in a new "Shop appearance" area of the vendor panel.

**Shoppers see no change when this is pushed.** The saved theme has no layout field, which reads
as Classic, and Classic pages are the pages of today. The Marketplace layout reaches a shopper
only when an admin publishes it and confirms the layout change in a dialog (section 6).

Before you start: the vendor foundation (`docs/vendor-foundation-deploy.md`), the Daraz order
tools (`docs/daraz-order-tools-deploy.md`) and the vendor catalog (`docs/vendor-catalog-deploy.md`)
releases must already be live. This branch contains them; their own notes say what they change.

**The repository deploys itself**: a push to `master` runs `.github/workflows/deploy.yml` for
`/www/wwwroot/balapasa` and then for `/www/wwwroot/dinesh.mugenstream.fun`, with nobody in
between. This note says what will happen, what to check before and after, and how to undo it.
Pushing to `master` is the owner's step.

## 1. Before any push to `master`: the schema must only add

The workflow does `git reset --hard origin/master` and then, when `schema.prisma` changed,
`npx prisma db push --accept-data-loss`. A schema that lacks a table or column that is live
would drop it, with its data, on both sites. So before every push:

```
git fetch origin
git diff origin/master -- prisma/schema.prisma
```

Once the three earlier releases are live, the only change this release makes is these three
lines added to `model Shop`:

```
banner        String?
pageTemplate  String?  @map("page_template")
accent        String?
```

**Additions only.** If the diff shows any line removed (a model, a column, an index, a
relation), this branch lacks something that is live: piece 4's tables, or something added on
`master` since this branch was cut. Stop. Rebase onto what is live and look again. Do not push.

(If you run the diff while the vendor catalog is not yet on `master`, it also shows the earlier
releases' own changes, including the removed unique index on `marketplace_order_items.external_item_id`
that `docs/vendor-foundation-deploy.md` describes. Those belong to those releases, which go first.)

## 2. What the push changes

- Three nullable columns on `shops`: `banner`, `page_template`, `accent`. Empty for every shop.
  `db push` adds them without asking anything (nullable columns on a populated table need no
  question). No migration file.
- No new package. `sharp` was already installed; this release is the first app code that uses it
  (the shop picture upload).
- The code: every public product read now selects `shops.accent`, with the vendor switch on or
  off. That is why section 3 exists.
- Nothing visible: Classic stays published, the vendor switch stays where it is.

## 3. The column check, and what to do when a deploy fails

The workflow now runs, for each site, after `prisma generate` and before the build:

```
node scripts/look/check-columns.mjs --production
```

It reads `information_schema.columns` and exits 1 naming any of `banner`, `page_template`,
`accent` that `shops` lacks. A failure stops the deploy before the build, so the live `.next`
keeps serving the previous code. `scripts/vendor/deploy-workflow.test.mjs` pins this line.

**If a deploy fails before the build** (a failed `npm ci`, a dropped database connection during
`db push`), do **not** just press "Re-run job". The re-run starts from a folder that was already
reset to the new commit, sees no schema difference, and skips `db push`. The column check will
then stop it, which is the safe outcome, but nothing gets fixed by re-running. The fix:

```
cd /www/wwwroot/balapasa              && npx prisma db push
cd /www/wwwroot/dinesh.mugenstream.fun && npx prisma db push
```

(both sites have their own database), then re-run the job. If `db push` asks a question or asks
for `--accept-data-loss`, answer no and stop: the database holds something this schema does not.

**After every deploy of this code, on both sites, open `/api/products?limit=1`** and see a real
product of the store. An empty list, an error or a sample product means the columns are missing.

## 4. Never on the live site

- Do not place a test order, cancel an order or submit "Forgot password" on the live site to try
  the new layout. An order sends the WhatsApp alert, the customer's confirmation and the admin and
  supplier mails; a cancel calls the courier; a reset sends a real email. Look at pages; do not
  act through them.
- One check that does touch the live site, once, after the first deploy: **that `sharp` loads in a
  route on the server.** As the admin, open the vendor panel, the house shop, "Shop appearance",
  and choose a logo (any JPG or PNG of at least 256 by 256 pixels). The picture appears in the
  Logo field, served from `/uploads/images/shop-<id>-logo-....webp`. Then press "Discard" without
  saving, so the house shop is as it was (the unsaved file is cleaned up by the next upload). If
  the upload says "This picture could not be read" for a normal photo, `sharp` did not load on
  the server (server only; it loads on a developer machine).
- Uploaded pictures are written to `uploads/images/` in each site's folder. That folder is
  outside git (`.gitignore`) and the deploy never touches it. Do not delete it when cleaning up.

## 5. How to look before switching

Admin, Appearance, the first section "Storefront layout": choose **Marketplace**. The preview
on the right shows the whole store in the new layout (Home, Shop, Search, Product, Store, Shops,
Deals, Cart, Checkout, Account, Sign in, Not found). **Only you see it.** Shoppers keep seeing the
published layout, and the page says so in a line that stays until you publish or go back:
"Your draft uses Marketplace. Shoppers still see Classic."

Try the six colour themes; the layout keeps every text pair at 4.5:1 in each. The Bazaar preset
shows a warning in the warnings list (its orange is close to another marketplace's colour).

## 6. Switching on, and off

**On:** press Publish. A dialog appears: "This changes the storefront layout for every shopper to
Marketplace." Press **"Publish layout"**. Shoppers see the new layout on their next page.

**Off:** choose **Classic** in "Storefront layout", press Publish, and confirm "Publish layout"
in the same dialog. Shoppers see today's store again, with the six Classic layout choices and the
home order it had (they are kept while Marketplace is on).

**A colour change never changes the layout by itself.** With a Marketplace draft saved, Publish
always opens that dialog; "Publish colours only, keep Classic" publishes the colours and keeps
the layout. The server refuses a publish that changes the layout without that confirmation
(409 `LAYOUT_CHANGE`), so a second admin's old tab cannot switch it by accident either.

## 7. Rolling back

**Roll back by publishing Classic (section 6), never by reverting `schema.prisma`.** A push of an
older schema would make the workflow drop the three columns (`--accept-data-loss`) on both sites,
and with them every seller's logo, cover, colour and template choice. The pictures would stay on
disk with nothing pointing to them.

If the code itself must go, revert the code commits and keep the three lines in `model Shop`.
Older code simply does not read them.

## 8. What to tell sellers

- Where: the vendor panel, Shops, open the shop, **"Shop appearance"**. Owners and managers of
  the shop can change it; packers cannot.
- Logo: JPG, PNG or WebP, at least 256 by 256 pixels, at most 2 MB, square. Without a logo,
  shoppers see the shop's two letters on its colour.
- Cover photo: JPG, PNG or WebP, at least 1200 by 300 pixels, at most 4 MB. It is shown wide
  (4 to 1); keep the important part in the middle.
- Pictures larger than 6000 by 4000 pixels are refused. No SVG and no GIF. A shop can upload 20
  pictures an hour. Every picture is re-saved by the site, without its location data.
- Accent colour: one of nine colours, used behind the shop's letters and, with no cover photo,
  as the band on the store page.
- Store page template: "Shop front", "Catalogue", "Collections" or "Deals first". **Templates,
  covers and colours show on the store page once the store uses the Marketplace layout.** Until
  then the shop's logo shows where the store shows shop logos today, and the seller can see the
  store page in each template with its own products in "Preview" on the Shop appearance page.
- Saving does not rebuild cached pages: a new logo appears on a cached page (the home page, a
  product page) within a few minutes, when that page is next rebuilt.

## 9. What was checked before this note was written

On a developer machine and a local database:

- Every unit test: 1160 pass, 0 fail over the eight test globs this plan uses. Over the six globs
  that existed at the branch point, 979 pass (863 there).
- Classic is unchanged over the whole phase: the branch point (098af9f) and this tip were served
  side by side from the same database at the same moment, with the vendor switch off and then on.
  The storefront snapshot (39 addresses) and the HTML pin (16 pages off, 19 on) compared with no
  difference. The only difference in public answers is the one this release adds: with the
  switch on, a product's `shop` in `/api/products` carries `accent` (seen side by side), and the
  shop answers behind the follow button and the store page also carry `banner` and
  `pageTemplate`. With the switch off, no public answer carries any of the three (the isolation
  check, `scripts/vendor/isolation-check.mjs`, asserts that).
- Pictures of 14 Classic pages (home, results, deals, two products, cart, checkout, sign in,
  about, FAQ, track order, not found, shops, a store) at 360 and 1440 from both servers: no
  pixel difference.
- The production build: every route keeps its kind and its revalidation time (`/` 5 minutes,
  `/deals` 1 minute, the product page prerendered); only the new routes are added. A shopper's
  home page was byte for byte the same before, and on two requests during, an admin's preview of
  a Marketplace draft, while the admin's own request showed Marketplace.
- What Classic visitors download: the first comparison found the Marketplace filter column's code
  in the JavaScript of `/products` (and so in the prefetch from every page that links there).
  It was moved behind a lazy load in this release; afterwards no JavaScript a Classic visitor
  loads on the home page, two product pages or `/products` holds Marketplace-only code. What a
  Classic page does carry is the switch points (the theme provider, the lazy loaders, the new
  error page) and the Marketplace stylesheet rules, which apply only under the Marketplace layout.
