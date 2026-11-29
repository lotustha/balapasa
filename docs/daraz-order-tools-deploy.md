# Deploying the Daraz order tools

What this release adds: on `/vendor/orders`, tick boxes, a Print button for Daraz shipping labels,
Daraz invoices and our own pick list, a mark on each order for what was printed and when, and a
"Not printed" filter. Customers see no change.

Printing only reads from Daraz (`GET /order/document/get`). Nothing in this release changes an
order on Daraz, and nothing in it renews a Daraz token. Packing and "ready to ship" are still done
in Daraz Seller Center.

The database gets four new empty columns and nothing else. There is no data to move, the orders
job does not need switching off, and rolling back is a redeploy.

Before you start: the vendor foundation release (`docs/vendor-foundation-deploy.md`, steps 1 to 6)
must already be live, because this builds on its shops and connections and on `DARAZ_TOKEN_KEY`.

Daraz labels and invoices only work for shops that are connected to Daraz. Until Daraz connect is
opened to other sellers that means TrendWave and Bala Pasa. The pick list works for any shop that
has orders.

Run these on the server, in `/www/wwwroot/balapasa`, in this order. Commands marked "server only"
could not be tried on a developer machine (there is no pm2, crontab or Nginx there); the others
were run against a local database and a local build while writing this note.

## 1. Back up the database

```bash
scripts/ops/backup-db.sh
```

Server only. See: a new dump in `/root/backups/balapasa`, no `BACKUP FAILED` line.

## 2. Find where `DARAZ_TOKEN_RENEW=1` is set

Only one place may renew Daraz tokens: the Daraz jobs that cron runs. Where the flag is set on the
server is not recorded in the repository, so look (server only):

```bash
grep -n DARAZ_TOKEN_RENEW .env.local
crontab -l | grep -n DARAZ
pm2 env <id> | grep DARAZ          # <id> is the number shown by: pm2 list
```

What it should be: on the cron lines of the Daraz jobs, and nowhere else. `grep` on `.env.local`
and on pm2's environment should print nothing.

If it is in `.env.local` or in pm2's environment, the website itself can renew tokens: the admin
"update price on Daraz" button uses the renewing token reader. That is from before this release.
To move it:

1. In `crontab -e`, put `DARAZ_TOKEN_RENEW=1` in front of each Daraz job's command, for example
   `*/15 * * * * cd /www/wwwroot/balapasa && DARAZ_TOKEN_RENEW=1 node scripts/daraz/orders-sync.mjs ...`
   (keep the rest of each line as it is).
2. Remove the `DARAZ_TOKEN_RENEW` line from `.env.local`.
3. `pm2 restart balapasa --update-env` (if pm2 itself held the variable, `pm2 delete balapasa`
   and start it again the way it was first started, so the old environment is dropped).
4. Wait for the next orders run and see in the Sync log that it is not FAILED.

Printing does not depend on this either way. It reads the stored token with a reader that has no
renewing code in it, so it behaves the same whether or not the flag is set for the website.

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

See exactly this and nothing else:

```sql
-- AlterTable
ALTER TABLE "marketplace_orders" ADD COLUMN     "invoice_printed_at" TIMESTAMP(3),
ADD COLUMN     "label_printed_at" TIMESTAMP(3),
ADD COLUMN     "pick_list_printed_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "marketplace_order_items" ADD COLUMN     "label_printed_at" TIMESTAMP(3);
```

Three `ADD COLUMN` on `marketplace_orders`, one on `marketplace_order_items`. There must be no
`DROP TABLE`, no `DROP COLUMN` and no other table. If there is, stop.

Then apply it:

```bash
npx prisma db push
```

It should not ask for `--accept-data-loss`. If it does, stop and read the warning: nothing in this
release can lose data.

Run the diff command once more. See: `-- This is an empty migration.`

The orders job does not need switching off for this. The columns are new and may be empty, and
the job names the columns it writes, so a run that starts in the middle is unaffected.

## 4. Build and restart

```bash
npm run build
pm2 restart balapasa
```

See: the build ends with a route list that includes `/api/vendor/orders/print`,
`/api/vendor/orders/print-marks` and `/api/vendor/orders/ticked`. `pm2 restart` is server only.

## 5. Check the proxy lets a request run for a minute

A print of many labels may take up to 45 seconds before the page arrives. The proxy in front of
the site must not cut it off sooner. Server only:

```bash
grep -rn proxy_read_timeout /www/server/panel/vhost/nginx/
```

(or open the site's config in BT Panel: Website, the site, Config). See: `proxy_read_timeout` of
`60s` or more in the site's `location` block, or no such line at all, in which case Nginx uses its
own default of 60 seconds. If it is lower than 60, raise it to `60s` and reload Nginx.

If prints of many orders end with a "504 Gateway Time-out" page from Nginx instead of a page of
ours, this is the setting to look at.

## 6. Check how many processes serve the site

Server only:

```bash
pm2 describe balapasa
```

See: `exec mode` and `instances`. The expected answer is `fork_mode` with one instance.

The limit on Daraz print jobs (one per shop at a time, two at once in all) is counted inside each
Node process. With one process that is the real limit. With more than one, each process counts on
its own: with N instances the real ceiling is N jobs for the same shop at once and 2 x N in all,
and a second click on Print can land on another process and start a second job. Nothing breaks,
but more calls reach Daraz on the one app key that the orders job also uses, and Daraz answers
bursts with "too many calls". If the site runs in cluster mode with several instances, write the
number here, and watch the Sync log on the first busy day:

- Instances on the server: ____  (real ceiling: ____ per shop, ____ in all)

## 7. Try it

Signed in as an admin, on the live site. This step reads real labels from Daraz and changes
nothing there.

On 2026-11-30 real TrendWave labels and invoices were put through this code on a developer
machine, on screen and as PDF: the layout, the barcodes and the printed marks were right on A4,
one label a sheet and two a sheet. What has not been done is paper: this step is the first time
a label goes through your printer. Do it with one order, scan the barcode from the paper with a
phone, and only then tell anyone who packs. Try "A4, two labels a sheet" with two orders as
well; if your printer cuts a label off at the edge, use "A4, one label a sheet".

1. Open `/vendor/orders`. The line under the title says when the orders were last copied.
2. Tick one ready-to-ship order of TrendWave or Bala Pasa. Press **Print**, choose Shipping
   labels. A new tab opens with the label and the print dialog. Compare it with the same order's
   label printed from Seller Center: same layout, barcode present. Scan the barcode with a phone.
3. Do the same for Invoices.
4. Print a Pick list for the same order.
5. Back on the orders list: the order shows "Label printed", "Invoice printed" and "Pick list
   printed" with the time, and the bar says what was marked.
6. Press the "Not printed" filter, Labels: the order you just printed is not in it.
7. Tick the order again, Print, Shipping labels: the dialog says it is already printed and offers
   "Print it again".
8. After the print, look at the next orders run in the Sync log (`/vendor/sync-log`, it runs every
   15 minutes). See: it is not FAILED.

If a label printed here differs from Seller Center's, or the barcode does not scan, tell packers
to keep printing from Seller Center and report it. Nothing else in the release depends on it.

## What sellers see when something is wrong

Every refusal is a page or a line in plain words, with no code in it. The real cause of a Daraz
failure is in the server log, with the shop's name and never a token:

```bash
pm2 logs balapasa --lines 500 | grep "daraz print"
```

There is one line for each cause: the shop's slug, what happened, the Daraz order number (or how
many orders one call was for), then Daraz's own words. The orders and words below are made up:

```text
[daraz print] trendwave: no-document, order 900000000000001: Daraz /order/document/get: E0001 no such item
[daraz print] trendwave: group-failed, 20 orders: Daraz /order/document/get: E0001 no such item
[daraz print] trendwave: not-in-answer, order 900000000000002: Daraz answered without 1 of the 20 orders asked for
[daraz print] trendwave: busy, 20 orders: Daraz /order/document/get: ApiCallLimit
[daraz print] balapasa: REFUSED: Daraz /order/document/get: IllegalAccessToken ...
[daraz print] balapasa: SETUP: Daraz tokens could not be decrypted
```

| The line says | What it means |
|---|---|
| `no-document` | Daraz was asked for this one order alone and gave an error or an empty document. The seller read "Daraz did not return a document for this order." |
| `group-failed` | A call for several orders failed. The orders were asked again in smaller groups, so most of them still printed; the order that caused it gets a `no-document` line of its own. |
| `not-in-answer` | Daraz answered without an error but left this order's document out. It was asked again alone. |
| `busy` | Daraz said too many calls (`ApiCallLimit`) or answered with a server error (`HTTP 5xx`). Once in a job, the call is tried again after five seconds. Twice, the job stops and the seller reads "Daraz is busy right now." |
| `timeout` | The call was cut short because the print's 45 seconds were up. |
| `REFUSED`, `EXPIRED`, `REAUTH_NEEDED`, `NOT_CONNECTED`, `SETUP` | The whole shop could not be read: see the tables below. |

A job keeps the first 10 causes and then writes how many more there were. `DARAZ_APP_KEY /
DARAZ_APP_SECRET missing from environment` in one of these lines means exactly that: the web
server's environment has no Daraz app key or secret.

These two mean **call us** (something on the server needs fixing):

| What the seller reads | What it means |
|---|---|
| Printing Daraz documents is not set up on this server. Tell the platform admin. | `DARAZ_TOKEN_KEY` is missing from the web server's environment, or is not the key the tokens were sealed with. Check `.env.local` (step 2 of the vendor foundation note), then `pm2 restart balapasa`. |
| Orders for TrendWave were last copied from Daraz 3 h ago. Cancellations since then are not shown here. Check Seller Center before you pack. | Normal once, for a shop that is paused. If it stays for a shop that should be running, the orders job has stopped or is failing: look at the Sync log and at cron. |

Also call-us, though not in the list sellers were given: "Something went wrong while preparing
this print. Go back to the orders list and try again." when it keeps coming back. It is an
unexpected error on the server; the cause is in `pm2 logs balapasa`.

This one is for the shop's owner, and until connecting from the panel is opened that is you:

| What the seller reads | What it means |
|---|---|
| The Daraz connection for this shop has expired. The shop owner needs to reconnect Daraz. | The shop's token has run out or Daraz refused it. See "If a shop says Daraz must be re-authorized" in the vendor foundation note. If the orders job is running normally, wait for its next run and print again: the job renews the token, printing never does. |
| This shop is not connected to Daraz, so its labels and invoices cannot be fetched here. | The shop has no Daraz connection. Expected for every shop other than TrendWave and Bala Pasa for now. The pick list still works. |

The rest are the seller's own to act on, and need no call:

| What happened | What the seller reads |
|---|---|
| Nothing ticked | Tick at least one order first. |
| More than 200 ticked | Print up to 200 orders at a time. |
| None of the orders are theirs or exist | These orders could not be found. Go back to the orders list and tick them again. |
| Our copy has no tracking number for the order | Our copy of this order has no tracking number yet. If you packed it in the last 15 minutes, wait for the next copy or use "Ask Daraz anyway". Otherwise mark it ready to ship in Daraz Seller Center first. |
| Nothing in the order is still to go | This order has already been shipped. |
| Every item cancelled | Every item in this order is cancelled. |
| Already printed and "Print again" not chosen | Already printed at 10:02. Choose "Print again" to reprint it. |
| Only some items have a tracking number | Only some of this order's items have a tracking number yet. Those labels are printed. The order comes back under "Not printed" when the rest get theirs. |
| Asked from Daraz anyway, printed, not marked | This label was asked from Daraz directly and is not marked as printed. Mark it by hand once you have the paper. |
| A document came back but the order could not be found in it | Daraz's document for this order could not be matched to the order. Check the paper. It is not marked as printed. |
| Daraz answered "too many calls" | Daraz is busy right now. Wait a minute, keep this order ticked and print again. |
| Not reached within 45 seconds or 40 calls | This order was not fetched in time. Keep it ticked and print again. |
| Daraz returned nothing for the order | Daraz did not return a document for this order. |
| The courier's label needs Daraz's own page | This courier's label can only be printed from Daraz Seller Center. |
| Nothing to pick in an order | Nothing in this order is waiting to be picked. |
| A print for the same shop is still running | A print for this shop is already running. Wait for it to open, then try again. |
| Two other prints are running on the server | Other prints are being fetched right now. Try again in a minute. |
| Session ended | You are signed out. Sign in again in the other tab, then print again. |
| No vendor, vendor suspended, member removed, no ability | You cannot print these orders. Ask the shop owner for access. |
| The request came from another site | This print was not started from the orders list. Go back to the orders list and print from there. |
| Filter "Not printed, Labels" is empty | No orders are waiting for a label. Orders appear here once Daraz gives them a tracking number. |

Worth a look if they become common rather than occasional: "Daraz is busy right now" and "not
fetched in time" on many prints a day (Daraz is limiting the app key; see step 6), and "can only
be printed from Daraz Seller Center" or "could not be matched" for one courier every time (that
courier's label is of a kind this release does not print or cannot check).

## Rolling back

Redeploy the previous commit, build, restart:

```bash
git checkout <previous commit>
npm install
npx prisma generate
npm run build
pm2 restart balapasa
```

Do not run `npx prisma db push` on the old commit: it would offer to drop the four columns. Leave
them. The old code ignores them, and the marks made in the meantime are still there when this
release goes out again.

No data is lost and the orders job is unaffected at every point: before, during and after the
deployment, and after a rollback.

## Checking isolation on a developer machine

With `npm run dev` running against a local database:

```bash
node scripts/vendor/isolation-check.mjs
```

See: `all 158 checks passed` (100 before this release). It refuses to run against anything but a
local database, and it never reaches Daraz: its print checks use shops that are not connected or
whose tokens cannot be opened, so each ends before a call is made.
