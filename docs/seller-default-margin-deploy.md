# Sellers' prices against Daraz: deployment note

The design is in `docs/superpowers/specs/2026-12-08-seller-default-margin-design.md`. Branch: `seller-default-margin`.

Do not push to `master` to try it: a push to `master` deploys the site. Merging and deploying are the owner's steps.

## What goes live

- Admin, Vendors: "Sellers' prices against Daraz", the rule a new seller's shop starts on. It is copied to a shop once, when the shop is made.
- A seller's owner sets the shop's rule on the Products page and the shop's page: Same as Daraz, a percent, or rupees, below or above. The rule is applied at once to the products that follow it and have a stored Daraz price.
- "Change price" on each product row: the product's own rule, or "I set this price myself" with a typed price (one per option where the options have their own).
- Nothing changes for the house shop except one shared fix, under "Options after a Daraz sale has ended" below.

## Database

`npx prisma db push` adds four nullable columns and changes nothing that exists:

- `shops`: `price_rule`, `price_amount`;
- `products`: `price_rule_at`;
- `product_variants`: `daraz_regular_price`.

Before the push, preview it against the production database with `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script`. The output must hold only `ALTER TABLE ... ADD COLUMN` lines for these four columns (a drifted database may also show the known harmless difference on `reviews.external_id`).

The four columns are in `REQUIRED_SCHEMA` (`scripts/vendor/selling-setup-plan.mjs`), so the setup check reports them if the push was missed.

## A deploy changes no price

- Every existing shop has `price_rule` null and is priced by its `price_percent` exactly as before. No product has a rule. The platform's starting rule is unset, which is "Same as Daraz", what a new shop got before.
- Nothing calls Daraz on deploy.
- The only new writes of the first copy are Daraz's own figures, including each option's regular price.

## After the deploy: run one copy before sellers are told

`product_variants.daraz_regular_price` is empty until the first catalog copy after the deploy. Until a product's options have it:

- a rule applied to a product with no running sale moves the product's price and leaves its options' prices as they are;
- the next copy prices those options by the rule.

So let one morning's copy finish, or run the catalog job once by hand, before announcing the feature.

## Options after a Daraz sale has ended (house shop too)

An option's stored Daraz price (`product_variants.daraz_price`) includes Daraz's sale. When a rule was saved after that sale had ended, the product was priced from the regular price and its options from the sale price: Daraz 1000, sale 800, 10% below gave the product 900 and its options 720. Options are now priced from `daraz_regular_price` whenever the sale is not kept, in the one planner both the house shop and sellers' shops use. An option whose regular price is not stored yet is left untouched.

## A save and the morning copy

A catalog run reads the shop's rule and the products' rules after it has taken the shop's lock, just before it plans. A seller's rule save and product price save take the same lock inside their transaction. So a save lands wholly before the run reads, or wholly after the run has written: a typed price is never overwritten by a run that began before it was saved.

- A save that finds a copy running waits about 3 seconds and then answers 409, "Prices are being copied from Daraz right now. Try again in a minute." Nothing is written.
- A run that finds a save holding the lock asks again every 10 seconds for 130 seconds, longer than the longest save is allowed to run, before it skips the shop for that run.
- Saves on the house shop from the admin pages do not take this lock. That is as it was before this work.

## Large shops

A shop rule is written in batches of 500 rows per statement (products, options, history) inside one transaction of at most 120 seconds. If it cannot finish, all of it rolls back and the seller reads "nothing was saved and your prices are as they were" (503). When a save fails, or its answer never arrives, the panel reads the shop again, so "Now:" always shows the rule that is stored.

## A new Daraz option on a product the seller priced

The copy gives it the product's typed price; where the options carry their own typed prices, the highest of them. The product's row says "New option from Daraz: check its price" until the owner opens "Change price" and saves.

## Rollback

**Do not revert this release once a seller has saved a rule or typed a price. Fix forward.**

`.github/workflows/deploy.yml` runs `npx prisma db push --accept-data-loss` whenever `prisma/schema.prisma` differs between the old and the new commit. A revert is such a difference, so deploying a revert drops the four columns this work added, with what is in them, and asks nobody:

| Column | What is lost |
|---|---|
| `shops.price_rule` | Which kind of rule each shop is on. Every shop becomes a legacy shop again, priced by `price_percent` alone. |
| `shops.price_amount` | Every rule in rupees. Such a shop has `price_percent` 0, so its next copy puts it back at Daraz's own prices. |
| `products.price_rule_at` | When a seller last saved a product's price: the "New option from Daraz" note. |
| `product_variants.daraz_regular_price` | Each option's regular Daraz price. The next copy would store it again under the new code. |

What is not dropped, and still goes wrong: `products.price_rule` and `price_rule_value` belong to the house margin work and stay, but the older code does not read them for a seller's shop. At the first copy after a revert every product a seller priced by hand, or gave its own rule, is priced by the shop's percent again. The typed prices are overwritten and only `price_history` remembers them.

No price moves at the moment of the revert: the damage is done by the next morning's copy.

### What to do instead

1. Fix the fault in a new commit on top and deploy that. The schema does not change, so nothing is pushed.
2. To stop sellers' prices moving while a fix is written, switch "Update prices and sale dates" off in Settings, Daraz (the catalog job then copies everything but prices, for every shop), or pause the shop's copying on the admin's vendor page. Neither touches a stored rule.
3. To put every seller's shop back on Daraz's own prices by hand, without reverting, keep a copy of the rules first and then clear them. On the server, inside one transaction, and only after reading the first query's output:

```sql
-- 1. Keep what is there.
CREATE TABLE IF NOT EXISTS seller_rules_backup AS
  SELECT s.id, s.slug, s.price_rule, s.price_percent, s.price_amount, now() AS taken_at
  FROM shops s JOIN vendors v ON v.id = s.vendor_id WHERE NOT v.is_platform;

-- 2. Every seller's shop: "Same as Daraz".
UPDATE shops s SET price_rule = 'SAME', price_percent = 0, price_amount = NULL
  FROM vendors v WHERE v.id = s.vendor_id AND NOT v.is_platform;
```

   The products' own rules and typed prices stay as they are (they are the sellers' own decisions). The prices themselves move at the next copy, or at once when the owner of a shop saves its rule in the panel. To put a shop back, copy its three columns from `seller_rules_backup`.
4. If the release truly has to come out, take out the code and leave `prisma/schema.prisma` as it is, so that the workflow has no schema difference and pushes nothing. The columns then sit unused and nothing is lost.

## Checks not run

- `scripts/vendor/isolation-check.mjs` was extended (section 11b: the product price route and the rule's new body, for another seller's owner, a manager, a packer, a customer, the platform vendor and a banned shop). It writes and removes its own rows, so it was not run against the shared local database: only `node --check`. Run it where it is normally run before the merge.
