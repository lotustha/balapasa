# Sellers' prices against Daraz: deployment note

The design is in `docs/superpowers/specs/2026-12-08-seller-default-margin-design.md`. Branch: `seller-default-margin`.

Do not push to `master` to try it: a push to `master` deploys the site. Merging and deploying are the owner's steps.

## What goes live

- Admin, Vendors: "Sellers' prices against Daraz", the rule a new seller's shop starts on. It is copied to a shop once, when the shop is made.
- A seller's owner sets the shop's rule on the Products page and the shop's page: Same as Daraz, a percent, or rupees, below or above. The rule is applied at once to the products that follow it and have a stored Daraz price.
- "Change price" on each product row: the product's own rule, or "I set this price myself" with a typed price (one per option where the options have their own).
- Two things change for the house shop, both in code it shares with sellers' shops: see "Options after a Daraz sale has ended" below.

## Database

`npx prisma db push` adds five nullable columns and changes nothing that exists:

- `shops`: `price_rule`, `price_amount`;
- `products`: `price_rule_at`;
- `product_variants`: `daraz_regular_price`, `attached_at`.

Before the push, preview it against the production database with `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script`. The output must hold only `ALTER TABLE ... ADD COLUMN` lines for these five columns (a drifted database may also show the known harmless difference on `reviews.external_id`).

The five columns are in `REQUIRED_SCHEMA` (`scripts/vendor/selling-setup-plan.mjs`), so the setup check reports them if the push was missed.

## A deploy changes no price

- Every existing shop has `price_rule` null and is priced by its `price_percent` exactly as before. No product has a rule. The platform's starting rule is unset, which is "Same as Daraz", what a new shop got before.
- Nothing calls Daraz on deploy.
- The only new writes of the first copy are Daraz's own figures, including each option's regular price.

## After the deploy: the one case that waits for a copy

`product_variants.daraz_regular_price` is empty until the first catalog copy after the deploy. Exactly one case needs it: a product whose stored Daraz figures hold a sale (`products.daraz_sale_price` is set) that has ended on the website. A rule saved on such a product before that copy moves the product's price and leaves its options' prices as they are; the copy then prices them.

Every other product is priced whole at once, options included, with or without the new column: a product with no Daraz sale, and a product whose sale is still running.

## Options after a Daraz sale has ended (house shop too)

An option's stored Daraz price (`product_variants.daraz_price`) includes Daraz's sale. When a rule was saved after that sale had ended, the product was priced from the regular price and its options from the sale price: Daraz 1000, sale 800, 10% below gave the product 900 and its options 720. Options are now priced from `daraz_regular_price` in that case only: the product has a stored Daraz sale and it is not being kept. It is the one planner both the house shop and sellers' shops use. An option whose regular price is not stored yet is then left untouched.

In every other case an option is priced from what the shopper pays for it on Daraz, as the copy does. An option's own special price is independent of the product's sale: S 500 with no sale and L 900 with a special price of 700, at 10% below, gives L 630 from the copy and 630 from a rule save.

Also changed for the house shop: a new Daraz option on a house product set to Manual now takes the product's price (the highest of its options' own prices where they carry them) instead of Daraz's. The same goes for an option Daraz brings back or moves to that product.

## A save and the morning copy

A catalog run reads the shop's rule and the products' rules after it has taken the shop's lock, just before it plans. A seller's rule save and product price save take the same lock inside their transaction. So a save lands wholly before the run reads, or wholly after the run has written: a typed price is never overwritten by a run that began before it was saved.

- A save that finds a copy running waits about 3 seconds and then answers 409, "Prices are being copied from Daraz right now. Try again in a minute." Nothing is written.
- A run that finds a save holding the lock asks again every 10 seconds for 130 seconds, longer than the longest save is allowed to run, before it skips the shop for that run.
- Saves on the house shop from the admin pages do not take this lock. That is as it was before this work.

## Large shops

A shop rule is written in batches of 500 rows per statement (products, options, history) inside one transaction of at most 120 seconds. If it cannot finish, all of it rolls back and the seller reads "nothing was saved and your prices are as they were" (503). When a save fails, or its answer never arrives, the panel reads the shop again, so "Now:" always shows the rule that is stored.

## A new Daraz option on a product the seller priced

The copy gives it the product's typed price; where the options carry their own typed prices, the highest of them. The product's row says "New option from Daraz: check its price" until the owner opens "Change price" and saves.

An option Daraz switches back on, and one that moves to the product from another product of the shop, are treated the same way: priced like a new one, stamped in `product_variants.attached_at`, and named by the note.

## Rollback

**Do not revert this release once a seller has saved a rule or typed a price. Fix forward.**

`.github/workflows/deploy.yml` runs `npx prisma db push --accept-data-loss` whenever `prisma/schema.prisma` differs between the old and the new commit. A revert is such a difference, so deploying a revert drops the five columns this work added, with what is in them, and asks nobody:

| Column | What is lost |
|---|---|
| `shops.price_rule` | Which kind of rule each shop is on. Every shop becomes a legacy shop again, priced by `price_percent` alone. |
| `shops.price_amount` | Every rule in rupees. Such a shop has `price_percent` 0, so its next copy puts it back at Daraz's own prices. |
| `products.price_rule_at` | When a seller last saved a product's price: the "New option from Daraz" note. |
| `product_variants.attached_at` | When the catalog job last switched an option back on or moved it between products: the same note, for such options. |
| `product_variants.daraz_regular_price` | Each option's regular Daraz price. The next copy would store it again under the new code. |

What is not dropped, and still goes wrong: `products.price_rule` and `price_rule_value` belong to the house margin work and stay, but the older code does not read them for a seller's shop. At the first copy after a revert every product a seller priced by hand, or gave its own rule, is priced by the shop's percent again. The typed prices are overwritten and only `price_history` remembers them.

No price moves at the moment of the revert: the damage is done by the next morning's copy.

### What to do instead

1. Fix the fault in a new commit on top and deploy that. The schema does not change, so nothing is pushed.
2. To stop sellers' prices moving while a fix is written, switch "Update prices and sale dates" off in Settings, Daraz (the catalog job then copies everything but prices, for every shop), or pause the shop's copying on the admin's vendor page. Neither touches a stored rule.
3. To put every seller's shop back on Daraz's own prices by hand, without reverting, keep a copy of the rules first and then clear them. On the server, inside one transaction, and only after reading the first query's output:

```sql
-- 1. Keep what is there. Put today's date in the name: the statement must fail, not skip, if the table exists.
CREATE TABLE seller_rules_backup_20261208 AS
  SELECT s.id, s.slug, s.price_rule, s.price_percent, s.price_amount, now() AS taken_at
  FROM shops s JOIN vendors v ON v.id = s.vendor_id WHERE NOT v.is_platform;

-- 2. Every seller's shop: "Same as Daraz".
UPDATE shops s SET price_rule = 'SAME', price_percent = 0, price_amount = NULL
  FROM vendors v WHERE v.id = s.vendor_id AND NOT v.is_platform;
```

   The products' own rules and typed prices stay as they are (they are the sellers' own decisions). The prices themselves move at the next copy, or at once when the owner of a shop saves its rule in the panel. To put a shop back, copy its three columns from the backup table.

   The UPDATE also turns every shop still on its old percent (`price_rule` null, `price_percent` not 0) into "Same as Daraz": those shops lose a discount or markup they had before this release, which is why the backup comes first.

   The backup table is outside the Prisma schema. A later deploy whose schema differs runs `prisma db push --accept-data-loss`, which drops tables it does not know. Export it the moment it is made (`\copy seller_rules_backup_20261208 TO 'seller_rules_backup_20261208.csv' CSV HEADER`) and keep the file off the server.
4. If the release truly has to come out, take out the code and leave `prisma/schema.prisma` as it is, so that the workflow has no schema difference and pushes nothing. The columns then sit unused and nothing is lost.

## Checks not run

- `scripts/vendor/isolation-check.mjs` was extended (section 11b: the product price route and the rule's new body, for another seller's owner, a manager, a packer, a customer, the platform vendor and a banned shop). It writes and removes its own rows, so it was not run against the shared local database: only `node --check`. Run it where it is normally run before the merge.
