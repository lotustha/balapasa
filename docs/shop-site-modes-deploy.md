# Store status, shop holidays and shop maintenance: deployment note

The design is in `docs/superpowers/specs/2026-11-30-shop-site-modes-design.md` and the plan in `docs/superpowers/plans/2026-11-30-shop-site-modes.md`. Branch: `store-modes`. Piece 4 (selling on the website) builds on this branch's tip.

Do not push to `master` to try it: a push to `master` deploys the site. Merging and deploying are the owner's steps.

## What goes live

- **Settings, Store status** (admin): close the whole store or pause ordering, now or between two times, and one site holiday (orders paused, or taken and sent from the day after it).
- **Store status on a seller's shop page** (vendor panel, above "Pause this shop"): the owner schedules a holiday; the owner or a manager switches a short maintenance.
- **"Holiday and maintenance" on each shop card of the admin's vendor page**: what is in effect, the history, "Close this shop", "Reopen", "End holiday" and "End maintenance".
- **The storefront**: a shop on holiday leaves search and the lists; its store page and product pages still open and say when the holiday ends.

With nothing set, no page and no answer a shopper or the mobile apps get is different. `GET /api/store-config` has one added key, `mode`. A row of `GET /api/follows` gains `reason` and `until` only while that shop is on holiday or closed for maintenance.

A selling shop stops taking new website orders some days before its holiday (the order cutoff). Until that moment the owner changes or removes the holiday for free. After it, changing, removing or ending it (the admin's "End holiday" too) keeps the days the shop was closed as holiday days: they count in the 60 a year and the 7 days between holidays run from that day, measured to the moment the next holiday would stop orders. The card says so before the owner presses.

An abandoned cart whose shop is closed waits for it to reopen for 7 days, then is marked as reminded without a message.

## Database

`npx prisma db push` adds six nullable columns and two tables, and changes nothing that exists:

- `shops`: `holiday_start`, `holiday_end`, `maintenance_since`, `maintenance_until`, `maintenance_by`, `maintenance_note`;
- new tables `shop_holidays` and `shop_maintenances` (the history; the limits are counted from them).

Before the push, preview it against the production database with `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script`. The output must hold only `ALTER TABLE ... ADD COLUMN` on `shops`, the two `CREATE TABLE`s and their indexes and foreign keys. If `db push` asks a question about data loss, stop and answer no: something else differs.

The eight are in `REQUIRED_SCHEMA` (`scripts/vendor/selling-setup-plan.mjs`, 61 entries), so the setup check reports them if the push was missed.

No row is written by the deploy. Every shop starts with no holiday and no maintenance. `shops.status` is never set to `PAUSED` by anything here.

## Optional cron

Nothing depends on it. A mode starts and ends by the clock: the order routes read the time on every request, an open page settles itself, and the busy routes rebuild the cached pages once a boundary has passed. On a quiet store this line makes the cached pages follow a boundary within five minutes:

```
*/5 * * * * curl -s -H "Authorization: Bearer $CRON_SECRET" https://<site>/api/cron/modes
```

The vendor deadline job (`/api/cron/vendor-selling`) settles boundaries too, after its own work.

## What the owner sees

**Settings, Store status.** One card with what is in effect now and what is scheduled, then "Close the store" and "Pause ordering only" (a title, a message, an optional start and end; with ordering paused the store stays open and checkout says so) and "Holiday" (first day, last day, orders paused or taken, days of notice). A closing with an end reopens by itself; without one it stays until switched off. An end time that has already passed is refused with a sentence beside the form. Staff signed in still see the store while it is closed, with a strip saying so.

During a holiday that takes orders, the strip under the header says the day orders are sent again, the checkout and the order page say it too, and a product page's delivery line says "Sent from <day>" where it would have said "As fast as today".

**The vendor card.** "Now" says Open, On holiday until a day, Closed for maintenance until a time, or Closed by Bala Pasa. A holiday: first day and last day, tomorrow at the earliest, up to 30 days, 7 days between holidays, 60 days in a year. It is refused while website orders are due on or after its first day. Once it has started it can only be ended ("I'm back"). Maintenance: one switch, for what is left of 72 hours in any 7 days; it switches itself off when the hours run out. Under a hold of yours the card shows your note and no control.

**The admin's vendor page.** "Close this shop" needs a note of 3 to 500 characters, which the seller reads. The seller cannot lift it; "Reopen" does. For your own shop: while seller listings are off the card points to Settings, Store status (the whole store is closed there instead); while they are on, closing it asks for the shop's name, and it takes the products with no shop off sale with it.

Under the "Vendor listings" switch: "Shop holidays and maintenance of your own shop do not apply while seller listings are off."

## What does not change at once

- A seller's maintenance switch and a seller's holiday do not rebuild the cached lists. The order gate, the cart and the shop's own page are exact; the home page catches up within five minutes and the products list within an hour, or at the next boundary.
- An admin action (hold, reopen, end holiday, end maintenance) rebuilds the storefront at once.
- A product page's search-engine "in stock" mark is not changed while its shop is on holiday.

## Not in this branch

- Sponsored days are not refunded for a paused site holiday or a site closing (owner question 12).
- Days the site blocked orders do not lengthen the score window, and a seller's holiday days are not taken out of it (owner question 13). `heldDaysBetween` in `src/lib/catalog/shop-modes.ts` is ready for it.
- A site holiday's days are skipped by seller deadlines while that holiday is the one set in Store status. They are not written into the admin's own list of public holidays, so once the holiday is removed or replaced by the next one, a deadline worked out afterwards no longer skips its days.
- The Classic shops directory tile has no "not taking orders" chip (it never had one), so it does not say "On holiday" either. The Marketplace tile does.

## Rolling back

Reverting the code is safe at any time: the six columns and two tables are ignored by the old code. A shop that was on holiday or held is then open again as far as the old code can tell, so reopen or end those first if the rollback is planned. Do not drop the columns or the tables: they hold the history the limits are counted from.

## Questions for the owner

Each has the default this branch uses, so nothing waits on an answer.

1. **Shop holiday limits**: starts tomorrow at the earliest, 1 to 30 days, 7 days between holidays, at most 60 holiday days a year. Default: as stated.
2. **A shop on holiday is closed, not hidden.** Its store page and product links open and say when it is back; it is out of search and lists. Default: as stated.
3. **One site holiday at a time** (you set Tihar after Dashain ends), not a list for the year. Default: one.
4. **Orders placed before a shop's holiday keep their deadlines**, and a seller cannot start a holiday before the open orders' hand-over date. Default: as stated.
5. **Who may set what**: holiday by the shop owner only; maintenance by the owner or a manager, at most 72 hours; your hold cannot be lifted by the seller. Default: as stated.
6. **A seller's owner can still resume a shop you paused.** Pause is left as it is; the new hold is the one they cannot lift. Default: leave Pause as is.
7. **Site holiday days count as public holidays for seller deadlines**, whether orders are paused or taken. Default: yes.
8. **A product page's search-engine "in stock" mark is not changed** while its shop is on holiday. Default: as stated.
9. **A seller's maintenance switch does not refresh the store's cached lists** (five minutes on the home page, up to an hour on the products list). Default: as stated.
10. **Seller maintenance limits**: at most 72 hours in any 7 days, and not again for 24 hours after it runs out by itself. Default: as stated.
11. **New website orders stop before a shop's holiday**, at the last moment an order could still be handed over before it starts. The vendor card says when. Default: stop new orders.
12. **Sponsored days during a paused site holiday or a site closing are refunded.** Default: refund. Not built yet (see above).
13. **Days the site blocked orders lengthen every seller's score window.** Default: as stated. Not built yet (see above).
14. **The header's shop search still shows a shop on holiday**, with "On holiday until <date>". Default: shown with the tag.
15. **A shop you hold shows customers the plain "Not taking orders right now"**, never "closed for a short while". Default: as stated.
