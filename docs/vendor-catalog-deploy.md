# Deploying the vendor catalog (phase A)

What this release adds: every product belongs to a shop; any connected shop's Daraz catalog can be
copied to the website the way TrendWave's is; a Products page in the vendor panel; shop controls
and a "Vendor listings" switch in the admin Vendors area; and public answers no longer carry
private fields. Customers see no change: the switch is off, and with it off the store is the store
of today.

Before you start: the vendor foundation release (`docs/vendor-foundation-deploy.md`) and the Daraz
order tools (`docs/daraz-order-tools-deploy.md`) must already be live.

This note is not a list of commands to type in order. **The repository deploys itself**: a push
to `master` does everything below with nobody in between. So the note says what will happen, what
to look at before and after, and what to do if you want it undone.

Commands marked "server only" could not be tried on a developer machine. The others were run
while writing this note, against a local database and a throwaway copy of it taken back to the
schema from before this release.

## 1. What happens when this reaches `master`

`.github/workflows/deploy.yml` runs for `/www/wwwroot/balapasa` and then for
`/www/wwwroot/dinesh.mugenstream.fun`. The two sites have separate `.env.local` files and separate
databases. For each site, in this order:

1. `git reset --hard origin/master`. From this moment cron runs the new scripts.
2. `npm ci`, because this release adds one package (`sanitize-html`). It takes 10 to 16 minutes
   on this server, and for that time the site's folder has no complete `node_modules`.
3. `npx prisma db push --accept-data-loss`, because `prisma/schema.prisma` changed. It only adds
   (see section 2).
4. `npx prisma generate`.
5. New in this release: `node scripts/vendor/assign-products.mjs --production`. It gives every
   product to TrendWave's shop and writes that shop's store settings, once. It takes a moment,
   and does nothing on a later deploy.
6. The build, into a side folder, then the swap and `pm2 restart`.

Allow 40 minutes for both sites.

If step 5 fails, the deploy stops there. The old build keeps serving, and it is correct on the
new schema, which only added things. The store does not depend on step 5 either: until it has
run, the new code serves the single-seller store of today (see "If the store is empty").

**Three things go wrong for a short time, by design of the workflow:**

- **Any cron job that starts during `npm ci` fails once.** The Daraz orders job starts every 15
  minutes, so one or two of its runs will. Such a run ends before it can load anything: the cron
  log shows `Error [ERR_MODULE_NOT_FOUND]: Cannot find package ...`, **no message reaches your
  phone, and no line appears in the Sync log**. So the sign is a missing line: the Sync log skips
  one or two quarter hours for "orders". Nothing is lost. The job asks Daraz for orders changed
  since its last good run, so the next run copies what the failed one missed.
- **The morning website sync fails if it starts between step 1 and step 3.** The new
  `daily-sync.mjs` reads columns that step 3 creates. Started in that gap it stops with
  `error: column s.catalog_backfilled_at does not exist` in the cron log. It also sends **no
  message and writes no Sync log line**, because it stops before the part that reports failures.
  That morning's price and stock update is then simply missing, until you run it by hand
  (`node scripts/daraz/daily-sync.mjs`, with the environment of its cron line) or the next
  morning comes.
- The reviews job and the image job read the new columns as well and fail the same way in that
  gap.

So: **push so that the whole run ends before 06:10 or starts after 06:55, server time** (the
website sync, the shop mirror and, from this release, the catalog job run in that window), **and
not across 01:45**, when the nightly backup runs. The server's clock is on Nepal time. A push in
the early afternoon is a good choice.

## 2. Before the push

Back up the database of each site (server only):

```bash
scripts/ops/backup-db.sh
```

See: a new dump in `/root/backups/balapasa`, no `BACKUP FAILED` line. The script backs up the
first site. If the second site's database matters to you, take a dump of it too.

Then look at what the schema push will run. The workflow passes `--accept-data-loss`, so nothing
will ask you anything later: **this preview is the only chance to see a destructive statement.**
On the server, from a checkout of the new commit that is not the live folder (or read the same
output from a developer machine), once per site's database:

```bash
npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script
```

See exactly this kind of statement and nothing else:

- `CREATE TYPE "ShopTier"`
- `ALTER TABLE ... ADD COLUMN` on `price_history`, `product_variants`, `products` and `shops`
- `CREATE TABLE "shop_follows"` and `CREATE TABLE "shop_day_orders"`
- `CREATE INDEX` on those tables, and one `CREATE UNIQUE INDEX "shop_follows_user_id_shop_id_key"`,
  which is on the new, empty `shop_follows` table
- three `ADD CONSTRAINT ... FOREIGN KEY`

**There must be no `DROP` of any kind, and no unique index on a table that already exists.** If
there is one, do not push. (On a database taken back to the old schema the preview printed 72
lines, all of the kinds above.)

## 3. Which state each site is in

Two facts about the servers are not recorded in the repository. Write the answers here when you
know them:

- Is each production database on the same server as its site, reached as `localhost`?
  Answer: ____________. (The developer-only scripts do not rely on the host to know they are not
  on the live database; see section 12.)
- Should the second site (`dinesh.mugenstream.fun`) have the platform vendor and shops, or stay a
  single-seller store? Answer: ____________. It works either way.

After the deploy, on each site's database:

```sql
SELECT v.is_platform, s.slug, s.listed, s.catalog_backfilled_at
  FROM shops s JOIN vendors v ON v.id = s.vendor_id;
```

- **A site with a platform vendor** shows `trendwave` with `listed` true and a backfill time, and
  `balapasa` with `listed` false and a backfill time. TrendWave's shop then owns every product.
  Bala Pasa's Daraz catalog is not copied to the website; its orders are handled as before.
- **A site with no platform vendor** shows no rows. That is the case if
  `scripts/vendor/migrate-platform.mjs` was never run on that database, which may be true of the
  second site. The deploy log for it has the line
  `No platform vendor in this database: nothing assigned, the store stays in single-seller mode.`
  The site sells exactly as before and its `daily-sync.mjs` runs as before. **This is a valid
  resting state, not a fault.**

To give such a site shops later: follow `docs/vendor-foundation-deploy.md` on it (steps 2 to 5),
then run, in its folder:

```bash
node scripts/vendor/assign-products.mjs --production --dry-run
node scripts/vendor/assign-products.mjs --production
```

## 4. Checks after the deploy, on both sites

```bash
curl -s https://<site>/api/products?limit=1
```

See: `"total"` is above 0. Then open one product page and see it answer normally.

Signed in as an admin, these open: `/`, `/products`, `/admin/daraz`, `/admin/vendors` (the
"Vendor listings" switch is there, and it is off) and `/vendor/products`.

On the server, in each site's folder:

```bash
node scripts/vendor/assign-products.mjs --production --dry-run
```

See: `nothing to do`, then `products per shop: balapasa 0, trendwave <all of them>` and
`products with no shop: 0`. On a site with no platform vendor, the "No platform vendor" line
instead.

If the total is 0 or the product page is "not found", go to "If the store is empty" below.

## 5. A dry run of the website sync

Server only (it reads TrendWave's catalog from Daraz; it was not run while writing this note):

```bash
DARAZ_TOKEN_RENEW=0 WA_NOTIFY_URL= DISCORD_WEBHOOK_URL= node scripts/daraz/daily-sync.mjs --dry-run
```

See: the same kind of summary as yesterday's run in the Sync log, beginning
`Daraz: N sellable products | site: N active`, and "site: N active" equal to yesterday's figure.
Products made by hand in the admin are not counted there, as before. A dry run changes nothing
and messages nobody.

## 6. Cron

`daily-sync.mjs` keeps its line untouched. So does every other line.

Add one line, **only after the checks of section 4 passed**, in the form of the `daily-sync.mjs`
line (same folder, same environment in front of the command, including `DARAZ_TOKEN_RENEW=1`;
your own log file at the end):

```
50 6 * * * cd /www/wwwroot/balapasa && DARAZ_TOKEN_RENEW=1 node scripts/daraz/catalog-sync.mjs >> /var/log/balapasa-catalog.log 2>&1
```

It must not sit on a quarter hour (`:00`, `:15`, `:30`, `:45`). That is when the orders job
starts, and two jobs renewing one shop's Daraz token in the same minute lock the shop out. Never
put `DARAZ_TOKEN_FORCE_RENEW` on it.

What it does today: until an outside seller has connected a shop it prints `no shops to copy` and
ends. It refuses to run at all on a database that has not been backfilled
(`refusing: the house shop has not been backfilled`). It never messages your phone; a shop's
result is on the shop's page in the vendor panel and the admin, and in the Sync log under
"catalog".

Add it on the first site. The second site needs it only if it has a platform vendor and sellers
of its own.

## 7. The morning after

- The website sync's summary in the Sync log looks like every other morning's.
- Every Daraz product of TrendWave now has its Daraz category recorded. On the database
  (`<house>` is the id of the `trendwave` shop):

  ```sql
  SELECT count(*) FROM products
   WHERE sku LIKE 'DZ-%' AND is_active AND daraz_category_id IS NULL
     AND (shop_id = '<house>' OR shop_id IS NULL);
  ```

  See: 0. (Before the first morning run it is the number of active Daraz products; the run fills
  it in.)
- No product made by hand was hidden. Run this the day before and the morning after, and see the
  same number:

  ```sql
  SELECT count(*) FROM products WHERE (sku IS NULL OR sku NOT LIKE 'DZ-%') AND is_active;
  ```

## 8. Leave "Vendor listings" off

The switch in admin, Vendors, stays off until the release that lets customers order from other
sellers. Turned on before that, with a seller's shop listed:

- that seller's products become visible on the store;
- **they cannot be ordered**: the product page says "Ordering from this shop has not opened
  yet.", and the cart and checkout refuse them;
- **both mobile apps show them as ordinary products**, with a working "add to cart" that ends in
  a refused order.

With no outside seller's shop in the database, turning it on shows nothing new.

## 9. What changed for staff

- Admin product lists show **"Our products"** by default. An admin can pick a seller's shop from
  the list above the table.
- Products copied from a seller's Daraz shop **cannot be edited** here, cannot be bulk-deleted
  and are not rewritten by the AI tools. The seller changes them on Daraz. The one thing an admin
  can set on them is "Featured (manual)", which has no effect on the home page until the next
  release.
- **Private fields are gone from public answers**: cost price, supplier, low-stock threshold and
  the like are no longer sent to browsers or the apps. Staff screens still get them.
- In Vendors, each shop has "List on the store", "Copy Daraz catalog", a tier and a daily order
  limit. **Unlisting TrendWave** asks for the shop's name to be typed, because it empties the
  store: its products leave every list, their pages stop opening and no order can be placed.
  **Giving TrendWave a daily order limit** asks for the name too: with other sellers' listings
  live, your own store would stop taking orders after that many orders a day, until midnight.
- Changing TrendWave's tier does not give it a limit. A limit on TrendWave is **not applied
  while "Vendor listings" is off**.
- A new seller's shop starts unlisted, with catalog copying off, tier New and a limit of 10
  orders a day.

## 10. If the store is empty after a deploy

It should not be: until the backfill has run, the code serves the single-seller store whatever
the shop rows say. If it is empty anyway, run in that site's folder and read what it prints:

```bash
node scripts/vendor/assign-products.mjs --production
```

See: a line for each thing it did (`trendwave: listed, catalog copying on, tier TOP, no daily
limit, ...`, `gave N products to trendwave`), then `products with no shop: 0`. Then restart the
site so cached pages are rebuilt.

**Do not reach for the "List on the store" switch first.** The backfill sets the listing, the
tier and the absent limit together; the switch alone leaves TrendWave on tier New with a limit of
10 orders a day.

## 11. Rolling back

Three rules.

### Rule 1: never push an older `prisma/schema.prisma` to `master`

The workflow would run `prisma db push --accept-data-loss` against it and drop, without asking:
`products.shop_id`, the Daraz id columns, every new column on `shops`, and the tables
`shop_follows` and `shop_day_orders`.

### Rule 2: roll back the code, not the schema

Either of two ways. In both, **remove the `catalog-sync.mjs` cron line.**

**A revert commit.** Restore every file to the last good commit except the schema, the workflow,
the package files and the files the workflow's backfill line loads. These must stay as they are
now:

```
prisma/schema.prisma
.github/workflows/deploy.yml
package.json
package-lock.json
scripts/vendor/assign-products.mjs
scripts/vendor/assign-products-plan.mjs
scripts/vendor/local-only.mjs
scripts/vendor/hide-vendor-products.mjs
scripts/daraz/catalog-rules.mjs
```

On a developer machine, on `master`, with `<good>` the commit from before this release:

```bash
git read-tree -u --reset <good>
git checkout HEAD -- prisma/schema.prisma .github/workflows/deploy.yml package.json package-lock.json \
  scripts/vendor/assign-products.mjs scripts/vendor/assign-products-plan.mjs scripts/vendor/local-only.mjs \
  scripts/vendor/hide-vendor-products.mjs scripts/daraz/catalog-rules.mjs
git diff --cached --stat HEAD -- prisma/schema.prisma     # must print nothing
git commit -m "Roll back the vendor catalog code, keeping the schema"
git push origin master
```

The workflow then sees no schema change and no package change: it skips `npm ci` and the schema
push, runs the backfill line (which finds nothing to do) and rebuilds. If
`scripts/daraz/catalog-rules.mjs` or one of the three `scripts/vendor/` files is missing from the
commit, the backfill line fails, the deploy stops before the build and **the rollback does not go
live**. Keeping the two package files only avoids a second `npm ci`; the extra package is not
used by the old code.

This was rehearsed in a throwaway clone up to the commit and the backfill line. The build of that
commit was not run.

**By hand on the server** (server only), in each site's folder:

```bash
git checkout <good>
npm ci                      # only if package-lock.json differs from what is installed
npx prisma generate
rm -rf .next-build .next-old
NEXT_DIST_DIR=.next-build npm run build
mv .next .next-old && mv .next-build .next
pm2 restart <app name> --update-env
rm -rf .next-old
```

**No `db push`.** The new tables and columns stay in the database and the old code ignores them.
The next push to `master` puts the folder back on `master`.

### Rule 3: a rollback is safe as it stands only while no product belongs to an outside seller

```sql
SELECT count(*) FROM products p
  JOIN shops s ON s.id = p.shop_id JOIN vendors v ON v.id = s.vendor_id
 WHERE NOT v.is_platform;
```

If this is 0, roll back as above. It is 0 until an outside seller's catalog has been copied.

If it is not 0: the old website shows every active product, whoever it belongs to, and takes
orders for it, and the old `daily-sync.mjs` treats every `DZ-` product as TrendWave's. So first,
in each site's folder:

```bash
node scripts/vendor/hide-vendor-products.mjs --production --dry-run
node scripts/vendor/hide-vendor-products.mjs --production
```

See: the dry run prints the database host and `visible products of sellers' shops: N` and changes
nothing; the real run ends with `hidden: N`. It hides sellers' products only; no product of your
own shops is touched. Then remove the catalog cron line, and only then roll back. (The site shows
cached pages for up to 5 minutes after the tool has run; the rollback's rebuild and restart
clears them.)

### Going forward again

Push the new code. The workflow runs the backfill, which finds nothing to do, because the shop
rows still carry their backfill time; products the old sync created in the meantime have no shop,
and the backfill gives them to TrendWave. Put the cron line back. The next `catalog-sync.mjs` run
makes visible again every seller's product that Daraz still sells.

### If the columns were dropped after all

That is, an old schema did reach the workflow. Going forward recreates the columns with their
defaults. The fact that the backfill was done lived in those columns, so it is gone too: the
backfill writes TrendWave's and Bala Pasa's settings again and gives every product back to
TrendWave, and the store comes out of single-seller mode by itself. Catalog copying defaults to
off, so Bala Pasa's Daraz catalog is not copied.

What is lost and has to be set again by hand: tiers, limits, listing and "Featured" switches the
admin had changed, follows, and the day's order counts.

**If sellers' products existed when the columns were dropped, do not go forward on that
database.** It can no longer tell whose they are: the backfill would give them to TrendWave,
where they are visible and can be ordered as your own, and a seller's next catalog run would
find its products already held by TrendWave and skip them. Restore the backup of section 2 (or
the last nightly one) first, or delete those products by hand, and then go forward. While no
outside seller's catalog has been copied, this cannot happen.

## 12. Also on record

- `scripts/daraz/import-website.mjs` and `scripts/daraz/regroup-categories.mjs` now refuse to run
  on a database that holds products of more than one shop.
- The seed script, every `--fixture` run, the storefront snapshot and the isolation check refuse
  to run on the server, by design: they need `ALLOW_SEED_DB=1`, and refuse in any case when
  `NODE_ENV` is `production` or the folder is under `/www/`. **Never set `ALLOW_SEED_DB` on the
  server.** `assign-products.mjs` and `hide-vendor-products.mjs` are the two scripts of this
  release meant for the live database, and they ask for `--production` there.
- An order counts toward a shop's day only once it is paid or confirmed, a buyer counts at most
  twice a day per shop, and an order is given back if it is cancelled the same day.
- **When Daraz connect opens to other sellers:** the connect callback does not exist yet. When it
  is built, it must switch "Copy Daraz catalog" on for a seller's shop the first time that shop
  is connected, and only the first time, so that an admin who switched copying off is not
  overruled by a reconnect. Until then a new seller's shop has copying off and an admin switches
  it on in Vendors, the vendor, the shop.
