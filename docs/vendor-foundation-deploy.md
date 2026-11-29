# Deploying the vendor foundation

What this release adds: vendors, shops, team roles, the `/vendor` panel, the admin Vendors area,
and TrendWave and Bala Pasa moved onto that structure. Customers see no change.

No table or column is dropped, and the old Daraz settings rows are left in place (and kept
current) until the last step. Up to that step you can roll back, following "Rolling back" below:
it is a redeploy plus one SQL statement, not a redeploy alone.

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

First switch **Daraz orders** off in admin, Settings, Daraz (the master switch). The orders job
runs every 15 minutes, and between pulling the code and updating the schema the new job does not
match the old tables. With the switch off it skips its run. You switch it back on in step 5.
The website sync and the shop mirror are not affected and can stay on, but do not start this
between 06:10 and 06:45, when they run.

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

Until step 4 the jobs read tokens from the old settings rows, as before.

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

Then switch **Daraz orders** back on in Settings, Daraz.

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

1. Switch **Daraz orders** off in Settings, Daraz.
2. Redeploy the previous commit, build, restart.
3. Put back the one index this release replaced. The previous orders job needs it, and without it
   every new or changed Daraz order fails to copy:

   ```sql
   CREATE UNIQUE INDEX IF NOT EXISTS marketplace_order_items_external_item_id_key
     ON marketplace_order_items (external_item_id);
   ```

4. Switch **Daraz orders** back on.

The new tables and columns stay in the database and are ignored by the old code. Orders copied in
the meantime are kept: they are still keyed by the shop's text label.

Daraz tokens survive a rollback: while the old settings rows exist, every token renewal is
written to them as well as to the shop's connection, so the previous build always finds a token
Daraz still accepts.

## If a shop says "Daraz must be re-authorized"

A shop's refresh token lasts about six months. When it expires the orders job fails on every run
with `FAILED Daraz must be re-authorized`, and the shop page shows "Reconnect Daraz". Until
connecting from the panel is opened:

1. Authorize the app again on Daraz for that seller account, the way the shop was first set up.
2. Put the new tokens in `.env.local` (`DARAZ_ACCESS_TOKEN`, `DARAZ_REFRESH_TOKEN`,
   `DARAZ_TOKEN_EXPIRES_AT`, `DARAZ_REFRESH_EXPIRES_AT` for TrendWave; the same names with
   `DARAZ_SHOP2_` for Bala Pasa).
3. Run:

   ```bash
   node scripts/vendor/migrate-platform.mjs --reconnect trendwave     # or balapasa
   ```

   See: `reconnected trendwave: new tokens sealed, connection marked connected`. The next orders
   run picks the shop up again.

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
