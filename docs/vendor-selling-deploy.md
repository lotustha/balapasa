**Order of building: `vendor-selling` was cut from the finished tip of `admin-blacklist` (commit fb8a819), which sits on the Marketplace look's Phase A (499c4df, live on `master`), which sits on `vendor-catalog`. The shop-and-site-modes plan is not built. If `admin-blacklist` has not reached `master` before this branch, this push carries the blacklist too: read `docs/admin-blacklist-deploy.md` as well, and expect its four tables in the preview of section 2.**

# Deploying vendor selling (Phase A)

What this release adds: a seller's own website orders, placed through the checkout in one package
per seller and paid in cash on delivery; prepaid seller credit that pays the platform's
commission; the Website orders page, the credit page and the selling setup in the vendor panel;
the "Vendor checkout" switch, selling settings, rates, credit, top-ups, withdrawals, vendor
orders and reports in the admin; and a deadline job that the server's cron runs.

**Customers see no change when this is pushed.** "Vendor listings" and "Vendor checkout" are both
off, and with both off every house order, its mails, its stock effect, the storefront and the
mobile app answers are what they were before. Nothing a customer can do creates a seller order
until an admin turns both switches on, and a seller has started selling and has credit.

This note is not a list of commands to type in order. **The repository deploys itself**: a push
to `master` does everything in section 1 with nobody in between. The note says what will happen,
what to look at before and after, and what to do if you want it undone.

Commands marked "server only" could not be tried on a developer machine. The others were run
while writing this note, against the local database and against throwaway copies of it taken back
to the schema from before this release (section 12).

## 1. What happens when this reaches `master`

`.github/workflows/deploy.yml` runs for `/www/wwwroot/balapasa` (port 3002) and then for
`/www/wwwroot/dinesh.mugenstream.fun` (port 3004). Each site has its own `.env.local` and its own
database. For each site, in this order:

1. `git fetch` and `git reset --hard origin/master`.
2. `npm ci` is **skipped**: this release adds no package.
3. `npx prisma db push --accept-data-loss`, because `prisma/schema.prisma` changed. It only adds
   (section 2).
4. `npx prisma generate`.
5. **The schema check**: `node scripts/vendor/selling-setup.mjs --production --check-schema`. It
   prints `schema ok: 24 of 24` and, on the next line, `checked:` and every column and table it
   looked for. When anything is missing (a push that failed, or did not finish, or was skipped
   because an earlier run of the job had already moved the commit), it prints `missing: <name>`
   for each, the workflow pushes the schema once more and runs the check again. If the second
   check still fails, **the deploy stops here, before the build, and the old build keeps
   serving**.
6. `node scripts/look/check-columns.mjs --production` (the look's column check, unchanged).
7. `node scripts/vendor/assign-products.mjs --production` (unchanged; prints `nothing to do`).
8. `node scripts/vendor/selling-setup.mjs --production`: the three checks on the credit account,
   the trigger that makes credit entries append-only, and a credit account for every seller that
   exists today. **A failure here is a warning in the job's log**
   (`::warning::selling-setup failed; the store runs without it. Run it by hand.`) **and does not
   stop the deploy.** The store does not depend on these: without an account a seller's shop is
   simply not selling.
9. The build into `.next-build`, the swap, `pm2 restart`.

**When to push.** Time the push away from the morning Daraz jobs, as the vendor catalog note says:
the whole run should end before 06:10 or start after 06:55, server time (Nepal), and not cross
01:45, when the nightly backup runs. The early afternoon is a good choice. No `npm ci` makes this
run much shorter than the catalog one.

**If the job stops at the schema check.** The site is still on the old build and still works.
Read the job's log for the push's error (a dropped connection, a lock held by another job), fix
its cause, and run the job again from GitHub: the check sees the missing columns and pushes again
by itself. Do not restart the app by hand: `pm2 restart` on a stopped deploy would start the old
build against whatever the database is, which is what it already serves.

Why the check exists: the rehearsal started the new code against a copy of the database whose
schema had not been pushed. The product pages still answered, but every new order failed:
`POST /api/orders` answered 500 with ``The column `orders.shop_id` does not exist``, and the same
order with the app's marker (`split: 1`) answered 500 with `relation "vendor_orders" does not
exist`. The admin Orders list showed no orders at all, because its read failed on the same
column. A live store that cannot take an order is what the check prevents.

## 2. Before the push

Back up the database of each site (server only):

```bash
scripts/ops/backup-db.sh
```

See: a new dump in `/root/backups/balapasa`, no `BACKUP FAILED` line. The script backs up the
first site; take a dump of the second site's database too.

Then look at what the schema push will run. The workflow passes `--accept-data-loss`, so nothing
will ask you anything later: **this preview is the only chance to see a destructive statement.**
From a checkout of the new commit that is not the live folder, once per site's database:

```bash
npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script
```

See exactly these kinds of statement and nothing else:

- `ALTER TABLE ... ADD COLUMN` on `orders` (`checkout_id`, `package_count`, `package_no`,
  `shop_id`), `shops` (the delivery, pickup, selling and score columns: fourteen, all nullable or
  with a default), `vendors` (`commission_bps`) and `products` (`sold_out_here_at`);
- `CREATE TABLE` for the eight new tables: `vendor_orders`, `shipments`,
  `vendor_credit_accounts`, `vendor_credit_entries`, `vendor_top_ups`, `vendor_withdrawals`,
  `category_commissions`, `commission_changes`;
- `CREATE INDEX` and `CREATE UNIQUE INDEX` on those new tables, and two plain indexes on `orders`
  (`orders_shop_id_status_idx`, `orders_checkout_id_idx`);
- four `ADD CONSTRAINT ... FOREIGN KEY` (vendor orders to orders; credit accounts, credit entries
  and withdrawals to vendors).

**There must be no `DROP` of any kind, and no unique index on a table that already exists.** If
there is one, do not push. From the blacklist's schema the preview printed 266 lines, all of the
kinds above. If the blacklist is not live yet (see the first line of this note), the preview also
holds `products.blocked_at`, `shops.banned_at`, `vendors.banned_at` and the tables
`product_blocks`, `shop_bans`, `vendor_bans`, `blocked_identities` (393 lines from today's
`master`), still with no `DROP`.

## 3. Environment

- `CRON_SECRET` must exist in each site's `.env.local`. The deadline job refuses to run without
  it (`CRON_SECRET not configured`, 500) and answers 401 to a call without it.
- Nothing else is new in Phase A.
- These must **not** exist on the server: `EMAIL_CAPTURE_DIR` (developer machines write mails to
  a folder instead of sending them), `COURIER_FAKE_BASE` (a developer's fake courier, Phase B) and
  `ALLOW_SEED_DB` (lets the seeds and the isolation check write). Check (server only):

```bash
grep -E '^(CRON_SECRET|EMAIL_CAPTURE_DIR|COURIER_FAKE_BASE|ALLOW_SEED_DB)=' .env.local | cut -d= -f1
```

See: `CRON_SECRET` alone.

## 4. Checks after the deploy, on both sites

- `curl -s 'http://localhost:3002/api/products?limit=1'` (3004 for the second site) answers with a
  `total` above 0, and one product page answers 200. Place nothing.
- In the site's folder (server only for the production database; the same command was run
  locally):

```bash
node scripts/vendor/selling-setup.mjs --production --check-schema
```

  See `schema ok: 24 of 24`, then `checked: orders.shop_id, orders.checkout_id, ...` naming all 24.
  This, not the dry run below, is the proof that the schema is there: the dry run also says
  "nothing to do" on a database where the credit tables are missing.

```bash
node scripts/vendor/selling-setup.mjs --production --dry-run
```

  See:

```
present: check vendor_credit_balance_nonneg
present: check vendor_credit_held_nonneg
present: check vendor_credit_covers_held
present: trigger vendor_credit_entries_append_only
present: a credit account for every seller
nothing to do: the checks, the trigger and every seller's account are there
```

  A `missing:` line means the setup did not run or failed: look for the setup warning in the job's
  log, then run `node scripts/vendor/selling-setup.mjs --production` once by hand and read its
  error (section 10).
- `SELECT count(*) FROM orders WHERE shop_id IS NOT NULL;` is 0.
- The admin Orders list, one order's page, and My orders in the customer app open as before.
- The admin Vendors page shows "Vendor listings" off and "Vendor checkout" off.

## 5. Cron

One new line per site, every ten minutes and not on a quarter hour (the Daraz orders job starts on
the quarter hours):

```
7-59/10 * * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" http://localhost:3002/api/cron/vendor-selling >> /var/log/balapasa-vendor-selling.log 2>&1
```

Put the secret's value in place of `$CRON_SECRET` (cron does not read `.env.local`), and use port
3004 and its own log for the second site. Each run prints one line of JSON starting `{"ok":true`.

**Prove it runs.** Fifteen minutes later, the admin Vendors page says "Deadline job last ran N
minutes ago" with N under 10, in grey. In red ("The deadline job has never run." or a time with
"Seller orders are paused until it runs again.") it is not running. While that line is red the
"Vendor checkout" switch cannot be turned on (and the settings route refuses with "The deadline
job has not run in the last 30 minutes."), and once checkout is on, seller orders pause by
themselves if the job has not run for an hour. House orders never depend on it.

A second, optional line for selling shops: the stock-only catalog read, every three hours, away
from the morning jobs and the quarter hours, for example
`40 9-21/3 * * * cd /www/wwwroot/balapasa && node scripts/daraz/catalog-sync.mjs --stock-only >> /var/log/balapasa-catalog-stock.log 2>&1`.
It reads Daraz and changes nothing there. Add it when the first seller sells, not before.

## 6. Leave both switches as they are

Both switches stay off after the deploy.

What turning "Vendor checkout" on does and needs: "Vendor listings" on, the deadline job running
(section 5), and a seller's shop with selling started and credit above the floor. With no such
shop it changes nothing a customer sees.

**"Vendor listings" stays off in production until an app release that sends `split: 1` is in the
stores** (spec, question 20). The app in the stores today would list sellers' products and then
take each one out of the cart again at the cart check.

## 7. What changed for staff

- The admin Orders list, the dashboard, finance and the staff app show the store's own orders
  only. A seller's order opens under Vendor orders (`/admin/vendors/orders`).
- Top-ups and withdrawals are under Top-ups (`/admin/vendors/top-ups`); rates under Commission rates;
  the money under Selling reports.
- Mails to addresses ending `.invalid` (or `.test`) are never sent.

## 8. Private files

A seller's top-up slip is saved in `private-uploads/` beside `uploads/` in each site's folder,
outside what the site serves. It must survive a deploy, and it does: `git reset --hard` does not
remove untracked or ignored files (only `git clean` would; the workflow never runs it), and the
folder is in `.gitignore`. **Add `private-uploads/` to the backup** alongside the database.

## 9. Rolling back

**Never push an older `prisma/schema.prisma`.** The workflow pushes with `--accept-data-loss`
and would drop the new tables, the credit ledger included, without asking.

To roll back the code:

1. Turn "Vendor checkout" off first. With it off, new seller orders stop and every existing one
   keeps working: the customer can still see and cancel it, the vendor can still ship it, and the
   deadline job still closes it.
2. Run `SELECT count(*) FROM vendor_orders WHERE stage IN ('NEW','ACCEPTED','PACKED','HANDED_OVER');`.
   If it is not 0, finish or cancel those orders from Vendor orders before the old code is live.
   The old staff tools would treat them as the store's own orders.
3. Then either a revert commit that keeps `prisma/schema.prisma`, `.github/workflows/deploy.yml`
   and the two scripts the workflow runs for this release (`scripts/vendor/selling-setup.mjs` and
   the `selling-setup-plan.mjs` it reads), or a rollback by hand on the server with no `db push`.
4. Remove the cron line of section 5.

## 10. If the checks or the trigger are missing

The setup line failed or never ran. The store works: a seller with no credit account is simply not
selling, and nothing else reads the checks or the trigger. Run, in the site's folder:

```bash
node scripts/vendor/selling-setup.mjs --production
```

It prints what is present and what is missing, then each thing it adds (`added check ...`,
`added trigger ...`, `created N credit account(s)`) and `done`. It runs in one transaction: on an
error it prints `FAILED: <the database's message>` and changes nothing. In the rehearsal the error
was `check constraint "vendor_credit_covers_held" ... is violated by some row`, from an account
holding more than its balance; fix the row the message points at, then run it again.

## 11. Money that is owed

Prepaid credit is the sellers' money, not income. Selling reports shows "Credit owed to sellers"
(every balance, held included) and, apart from it, "Owed with nobody selling": the credit of
suspended vendors and of vendors with no active shop. A withdrawal is paid by bank transfer
first and marked paid second, on the Withdrawals tab of Top-ups; marking it paid lowers
the vendor's credit.

## 12. What was checked before this note was written

On two throwaway copies of the local database, taken back to the schema of fb8a819 (the
blacklist, before this release), running the workflow's own lines cut from `deploy.yml` (no git,
`npm ci`, build or `pm2` line; an echo in place of the build; `prisma db push` without
`--accept-data-loss`, which on a change that only adds does the same):

- **The ordinary day.** `npx prisma db push`, then `--check-schema` exited 0. With the app started
  before the setup script ran, the storefront snapshot and the checkout characterization compared
  clean (the snapshot's known order-only differences; one characterization line, the delivery
  estimate's "today" in place of "tomorrow", because it ran before 08:45 Nepal time and the
  recording was taken later in the day). With both switches on and a seed shop marked as selling,
  the shop was not taking orders (no credit account) and nothing errored. After the setup script,
  a restart and the same comparisons: clean again.
- **The push that did not happen.** With the push replaced by a failing command, the lines stopped at that push when the schema file had changed, and, on a re-run where it had not, they
  stopped at the schema check with a non-zero exit, before the build line, naming
  `orders.shop_id` first. With the push replaced by one that does nothing, the second check
  stopped them (exit 3). With the real lines, the check failed, the push ran, the second check
  printed `schema ok: 24 of 24`, and the lines went on through the setup to the build line.
- **The setup that cannot run.** With a credit account holding more than its balance, the setup
  printed `FAILED: ...`, the warning line was printed, the build line was reached, and the lines
  exited 0. The transaction left no check behind.
- **The new code on the unpushed copy**: the failures of section 1.

Also checked: a production build (`next build`) of this commit succeeds, and in it the deadline
job answers `{"ok":true,...}` with the bearer secret and 401 without it.
