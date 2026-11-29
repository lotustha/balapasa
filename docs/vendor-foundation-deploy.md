# Deploying the vendor foundation

What this release adds: vendors, shops, team roles, the `/vendor` panel, the admin Vendors area,
and TrendWave and Bala Pasa moved onto that structure. Customers see no change.

Every schema change is additive, and the old Daraz settings rows are left in place until the last
step. Up to that step the previous build keeps working, so you can roll back by redeploying it.

Run these on the server, in `/www/wwwroot/balapasa`, in this order.

## 1. Back up the database

```bash
scripts/ops/backup-db.sh
```

See: a new dump in `/root/backups/balapasa`, no `BACKUP FAILED` line.

## 2. Add the token key

Daraz tokens are stored sealed with this key. Generate one:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Add it to `.env.local` on the server:

```
DARAZ_TOKEN_KEY=<the value printed above>
```

Keep a copy somewhere safe outside the server. If the key is lost, the stored tokens cannot be
read and every shop has to be connected to Daraz again. Do not reuse the key from a developer
machine.

## 3. Pull the code and update the schema

```bash
git pull origin master
npm install
npx prisma generate
```

Look at what the schema update will run before running it:

```bash
npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script
```

See: `CREATE TABLE` for `vendors`, `shops`, `daraz_connections`, `vendor_members`, `shop_roles`,
`vendor_invites`; `ADD COLUMN "shop_id"` on `marketplace_orders` and `sync_runs`; new indexes; one
`DROP INDEX "marketplace_order_items_external_item_id_key"` (replaced by a per-order one).
There must be no `DROP TABLE` and no `DROP COLUMN`. If there is, stop.

Then apply it:

```bash
npx prisma db push
```

If it asks for `--accept-data-loss`, read the warning. It is expected only for the new unique
indexes listed above; anything about dropping data is a reason to stop.

The jobs keep running during this step: until step 4 they read tokens from the old settings rows.

## 4. Move the two firms across

```bash
node scripts/vendor/migrate-platform.mjs --dry-run
node scripts/vendor/migrate-platform.mjs
```

See: the dry run lists `create-vendor`, a `create-shop`, `connect` and `backfill-orders` for each
of `trendwave` and `balapasa`, and `create-index`. The real run prints a line per action and ends
with `done`. Running it again prints `nothing to do`.

A shop whose orders were switched off in Settings, Daraz is created paused.

## 5. Check the orders job reads the new tables

```bash
node scripts/daraz/orders-sync.mjs --dry-run
```

See: one segment each for Bala Pasa and TrendWave with counts, exit code 0. `FAILED
DARAZ_TOKEN_KEY is missing or not 32 bytes` means step 2 was skipped or the key is malformed.

## 6. Build and restart

```bash
npm run build
pm2 restart balapasa
```

Then, signed in as an admin:

- `/admin/daraz` shows the same orders and counts as before.
- `/admin/vendors` lists your own vendor with both shops as "Daraz connected".
- `/vendor` shows TrendWave and Bala Pasa with their open order counts.

The cron entries do not change. The orders job now holds a lock, so a run that overlaps the
previous one exits with "another run is in progress".

## 7. After a day of clean runs: remove the old settings rows

```bash
node scripts/vendor/migrate-platform.mjs --drop-legacy
```

It refuses until both shops have completed an orders sync from their new connection. After this
step the previous build can no longer read the Daraz tokens, so do it only once you are sure you
will not roll back.

## Rolling back (before step 7)

Redeploy the previous commit, build, restart. The new tables and columns stay in the database and
are ignored by the old code. Orders copied in the meantime are kept: they are still keyed by the
shop's text label.

## Checking isolation on a developer machine

With `npm run dev` running against a local database:

```bash
node scripts/vendor/isolation-check.mjs
```

See: `all 100 checks passed`. It refuses to run against anything but a local database.

## Opening Daraz connect to other sellers

Not part of this release. It needs Daraz to confirm that sellers other than you may authorize the
app, the callback URL `https://balapasa.com.np/api/daraz/callback` registered on the app without
removing what is registered today, and a seller account that is neither TrendWave nor Bala Pasa to
test with. Until then other vendors can apply, be approved, add shops and build their team, and
their shop pages say that connecting is being set up.
