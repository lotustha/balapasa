# Product edit page, Daraz price card and margin over Daraz: deployment note

The design is in `docs/superpowers/specs/2026-12-08-product-daraz-margin-design.md` and the plan in `docs/superpowers/plans/2026-12-08-product-daraz-margin.md`. Branch: `product-daraz-margin`.

Do not push to `master` to try it: a push to `master` deploys the site. Merging and deploying are the owner's steps.

## What goes live

- The admin product edit page loads a product's saved options and variants. A save updates variant rows in place, so each variant keeps its Daraz ids, picture and hidden flag. Only variants the admin removed are deleted.
- A "Daraz price" card on the edit page of a house shop Daraz product: Daraz price against website price for the product and each active variant, the difference in Rs and %, a status (Same, Higher than Daraz, Lower than Daraz, Not checked yet), the last check time, "Check now", and the product's rule with a preview. Managers see it read only.
- The rule: Shop default, Same as Daraz, Amount or Percent (above or below Daraz), or Manual. Percent goes from -50 to 100, amount from -100000 to 100000 rupees. Whole rupees, never below Rs 1; a sale that is no longer below the price is dropped.
- Settings, Daraz, "Website price over Daraz": the shop default (None, Amount or Percent) with Preview ("N of M products change", with examples) and Apply.
- A product under a margin is not offered "also update Daraz?" on the edit page, and `POST /api/admin/daraz/push-price` refuses it with 409: pushing would cancel the margin.
- Sellers' shops and the mirror job are not changed.

## Database

`npx prisma db push` adds six nullable columns and changes nothing that exists:

- `products`: `daraz_price`, `daraz_sale_price`, `daraz_price_at`, `price_rule`, `price_rule_value`;
- `product_variants`: `daraz_price`.

Before the push, preview it against the production database with `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script`. The output must hold only `ALTER TABLE ... ADD COLUMN` lines for these six columns (a drifted database may also show the known harmless difference on `reviews.external_id`). If `db push` asks a question, answer no and stop. Never pass `--accept-data-loss`.

The six columns are in `REQUIRED_SCHEMA` (`scripts/vendor/selling-setup-plan.mjs`), so the setup check reports them if the push was missed.

## A deploy changes no price

- The shop default starts as None and no product has a rule, so the daily sync writes the same prices as before. The only new write is Daraz's own figures into the new columns.
- Nothing calls Daraz on deploy. "Check now" reads one listing (`/product/item/get`, read only) when an admin presses it.

## After the deploy: Daraz prices arrive with the first sync

The new columns are empty until the first daily sync after the deploy, or until an admin presses "Check now" on a product. Until then:

- the card shows "Not checked yet" for the Daraz price, with no difference and no status other than Not checked yet;
- a rule saved on a product, or a default applied in Settings, is saved but changes no price yet. The preview says it is applied after the next daily sync or Check now, and Settings Preview counts 0 products;
- the next sync applies every saved rule. A move that comes from a rule rather than from Daraz is not held by the 20% price hold, once Daraz's prices are stored and unchanged since the last run.

After that first sync, saving a rule or applying the default reprices at once, in one transaction, with a `price_history` row (source `margin-rule`).

## What is stored, and what is held

- The stored Daraz price of a product is the one its website price was last brought in step with. A product whose move a run did not make (held for its size, rejected by an admin, or left out because Website prices is switched off) stores nothing that run, so the next run still measures Daraz's whole move and holds it. This is so on the first sync after deploy too: a product whose website price already differs from Daraz by more than the hold stays "Not checked yet" until its held price is approved or rejected.
- One exception: nothing is stored yet and the website price equals Daraz's. A rule saved before the first sync that moves such a product by more than the hold is held once, its Daraz price is stored, and the following sync applies it.
- Approving a held price clears the product's stored Daraz price, so the card says "Not checked yet" and rule saves wait until the next sync stores the current one. Approval is refused for a product set to Manual.
- Saving a product's rule, or applying a different default, takes the held prices of the products it covers out of the queue (`price_history.status` becomes `SUPERSEDED`): they were worked out under the old rule. The next sync holds the move again at the new figure if it is still a large one.
- A website sale whose end date has passed is never brought back by a rule save or a default: the sale is dropped and the sync sets the next one. Only Check now, which has just read the live listing, puts a sale back.
- The default margin has one writer, its own Apply button. The Settings page's Save does not send it, and the settings route keeps the saved margin whatever arrives.

## Checks run

- the test globs: 2093 pass, 0 fail;
- `npx tsc --noEmit`: the 6 known errors only;
- eslint on the changed files: no new problems;
- on a local dev server against the local database, read only: `GET /api/admin/products/<id>/daraz-price` for a house Daraz product with 9 variants answered `eligible: true` with every variant, "Not checked yet" figures (no stored Daraz price locally), and the form block; `PUT` as a manager answered 403. No rule was saved, Check now was not pressed and Apply was not pressed.
- The edit page itself did not render in local dev: `src/app/market.css` line 2782 holds an unescaped selector (`.min-h-[36px]`) that the dev CSS parser rejects for every page, from before this work. That line needs its own fix.
