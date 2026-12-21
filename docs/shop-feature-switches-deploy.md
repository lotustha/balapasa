# Shop feature switches: deployment note

The design is piece 1 of `docs/superpowers/specs/2026-12-21-seller-platform-design.md` and the plan is `docs/superpowers/plans/2026-12-21-shop-feature-switches.md`. Branch: `seller-platform`.

Do not push to `master` to try it: a push to `master` deploys the site. Merging and deploying are the owner's steps.

## What goes live

- **A "Features" card on each shop of the admin's vendor page**: nine switches in four groups, all greyed with "Coming", and an empty history. Nothing can be switched on yet.
- **Nothing a seller or a customer can see.** The seller's shop page gains a "Tools for this shop" list only once a feature is built; until then it renders nothing.

`GET /api/vendor/shops/[shopId]` and the answers of the shop saves (details, status, price rule, selling) have one added key, `features`, with every value false.

## Database

`npx prisma db push` adds two tables and changes nothing that exists:

- `shop_features` (one row per shop and key, unique on `shop_id`, `key`);
- `shop_feature_changes` (the history).

Both sites have their own database, and both need the push before the new code serves a request: the seller's shop page and every shop save read `shop_features`, so without the table they answer 500 for every seller.

Before the push, preview it against the production database with `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script`. The output must hold only the two `CREATE TABLE`s with their indexes and foreign keys. The deploy workflow runs `prisma db push --accept-data-loss`, so it never asks: this preview is the only safeguard. Run by hand, answer no to any data-loss question, because something else differs.

The two tables are in `REQUIRED_SCHEMA` (`scripts/vendor/selling-setup-plan.mjs`, 74 entries), so `node scripts/vendor/selling-setup.mjs --production --check-schema` names them when the push was missed. The deploy workflow runs that check after `prisma generate` and before the build, and pushes the schema once more when it fails, so a re-run after a failed first push no longer builds against a database without the tables.

If the check still fails, the deploy stops before the build and the live site keeps serving the previous code. Run `npx prisma db push` by hand in both site folders (section 3 of `docs/marketplace-look-deploy.md`), then re-run the job.

## After the deploy, on both sites

1. Signed in as an admin, open a vendor and one of its shops: the "Features" card lists nine switches, all "Coming", and "History" says "No changes yet."
2. Signed in as a seller, open a shop page: it looks exactly as before and loads without an error.
