# Seller product editor: deployment note

The design is piece 3 of `docs/superpowers/specs/2026-12-21-seller-platform-design.md` and the plan is `docs/superpowers/plans/2026-12-21-seller-product-editor.md`. Branch: `seller-platform`.

Do not push to `master` to try it: a push to `master` deploys the site. Merging and deploying are the owner's steps.

This note covers the database step (Task 1 of the plan). Later tasks add their own sections; the last one says how the product editor is switched on.

## Database

`npx prisma db push` adds eight columns and one index, and changes nothing that exists:

- `products.master` (text, not null, default `'DARAZ'`): who owns the row. `DARAZ` is the Daraz copy's, `SITE` is made here by staff or a seller;
- `products.review_state` (text, nullable): `NULL` for approved or never reviewed, `PENDING` or `REJECTED`. Every existing row stays `NULL`;
- `products.review_note`, `products.reviewed_at`, `products.reviewed_by`, `products.submitted_at` (nullable);
- `products.pending_edit` (jsonb, nullable): a content change that waits for review while the approved version stays on sale;
- `shops.product_limit` (integer, nullable): `NULL` means 500;
- the index `products_review_state_idx` on `products.review_state`.

Both sites have their own database, and both need the push before the new code serves a request.

Before the push, preview it against the production database with `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script`. The output must hold only this:

```sql
ALTER TABLE "products" ADD COLUMN     "master" TEXT NOT NULL DEFAULT 'DARAZ',
ADD COLUMN     "pending_edit" JSONB,
ADD COLUMN     "review_note" TEXT,
ADD COLUMN     "review_state" TEXT,
ADD COLUMN     "reviewed_at" TIMESTAMP(3),
ADD COLUMN     "reviewed_by" TEXT,
ADD COLUMN     "submitted_at" TIMESTAMP(3);

ALTER TABLE "shops" ADD COLUMN     "product_limit" INTEGER;

CREATE INDEX "products_review_state_idx" ON "products"("review_state");
```

The deploy workflow runs `prisma db push --accept-data-loss`, so it never asks: this preview is the only safeguard. Run by hand, answer no to any data-loss question, because something else differs.

The eight columns are in `REQUIRED_SCHEMA` (`scripts/vendor/selling-setup-plan.mjs`, 82 entries), so `node scripts/vendor/selling-setup.mjs --production --check-schema` names them when the push was missed. If the check still fails after the workflow's second push, the deploy stops before the build and the live site keeps serving the previous code. Run `npx prisma db push` by hand in both site folders (section 3 of `docs/marketplace-look-deploy.md`), then re-run the job.

## The site-masters step

The push gives every existing row `master = 'DARAZ'`, because that is the column's default. Right after it, `node scripts/vendor/selling-setup.mjs --production` (the step the deploy workflow already runs after the build) plans one more action, `site-masters`, when rows need it. It runs two statements:

```sql
UPDATE products SET master = 'SITE' WHERE master = 'DARAZ' AND sku IS DISTINCT FROM NULL AND sku NOT LIKE 'DZ-%' AND daraz_item_id IS NULL;
UPDATE products SET master = 'SITE' WHERE master = 'DARAZ' AND sku IS NULL AND daraz_item_id IS NULL;
```

A row is the Daraz copy's when its SKU starts with `DZ-` or it has a `daraz_item_id`. Every other row becomes `SITE`.

- It is safe on every deploy: it only ever turns `DARAZ` into `SITE`, and a second run finds nothing to do.
- It never stops a deploy. A failure prints a warning in the job and the site runs as before. Run the script by hand afterwards.
- It is skipped without an error on a database where `products.master` is not pushed yet.
- `node scripts/vendor/selling-setup.mjs --production --dry-run` prints `would: site-masters (N)` and writes nothing.

A product staff create in the admin (`POST /api/products`) is written as `SITE` from the start. A row the Daraz copy inserts names `master` as `'DARAZ'`. The admin's file import (`/api/admin/products/import`) does not name the column, so its rows start as `DARAZ` and become `SITE` on the next run of the script.

## How to check, on both sites

1. `node scripts/vendor/selling-setup.mjs --production --check-schema` prints `schema ok: 82 of 82`.
2. `node scripts/vendor/selling-setup.mjs --production --dry-run` prints `present: master SITE on every product the Daraz copy did not make`.
3. In the database:

   ```sql
   SELECT master, count(*) FROM products GROUP BY 1;
   ```

   `DARAZ` counts the copied products and `SITE` the ones made by hand. This must return no row:

   ```sql
   SELECT id, sku FROM products
    WHERE (master = 'SITE' AND (sku LIKE 'DZ-%' OR daraz_item_id IS NOT NULL))
       OR (master = 'DARAZ' AND (sku IS NULL OR sku NOT LIKE 'DZ-%') AND daraz_item_id IS NULL);
   ```

4. `SELECT count(*) FROM products WHERE review_state IS NOT NULL;` returns 0: no existing product waits for review.

## Switching the product editor on

Two features of the shop switches (piece 1) are now built: `products.edit` (Product editor) and `products.autopublish` (Publish without review, which needs the editor on). The other seven still read `Coming` and cannot be switched on.

Every shop starts with both switches off. The deploy turns nothing on, and no seller sees `Add product` until an admin switches the editor on for that shop.

The order, on each site:

1. The database push (section "Database" above). The deploy workflow does it.
2. The site-masters step (section above). The deploy workflow runs it after the build.
3. The new code goes live with the same deploy.
4. Check the site as in "How to check" above.
5. An admin opens the shop's vendor in the admin, finds the shop's `Features` card and switches `Product editor` on, with a note if wanted. The card shows a history row for the change.
6. Only for a shop that is trusted to publish at once: switch `Publish without review` on as well. Without it, every new product, and every change to a product's name, description, pictures, video or category, waits in the admin products board's `Waiting for review` tab.

What the seller sees: on their shop page, `Tools for this shop` lists both features, each `On` or `Locked` with the sentence `Not switched on for this shop. Ask Bala Pasa to turn it on.` A row that is on links to the shop's products, where `Add product` appears. The list is not shown on a banned shop.

Switching the editor off also switches `Publish without review` off, in the same change. The seller's products stay on sale as they are; the seller can no longer add, change, hide or delete them, and a save from a form left open answers with the locked sentence. A product that waits for review keeps waiting, and staff can still decide it.
