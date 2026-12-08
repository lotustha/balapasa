# Sellers' prices against Daraz: a platform default, a shop rule, a product rule

Owner-decided 2026-12-08. Small project; this is the short design. It extends the house margin
(`2026-12-08-product-daraz-margin-design.md`) to sellers' shops and reuses its files.

## Why

A seller's Daraz catalogue is copied here every morning, so the seller does not enter a product
twice. The owner wants the price here to sit a little below Daraz by default (Rs 130 on Daraz,
about Rs 120 here), with the seller free to change it for the shop or for one product.

## Owner decisions

1. The admin sets one default for sellers' shops: a percent below Daraz (above is allowed, 0 is the
   same price).
2. A shop created after this ships starts on that default. The seller sees the rule in plain words
   with a worked example.
3. The seller can change the shop's rule: a percent below or above, rupees below or above, or the
   same as Daraz.
4. The seller can give one product its own rule (the same choices), or "I set this price myself",
   which the daily copy then leaves alone.
5. A shop that exists at deploy keeps its rule and its prices. A deploy changes no price.
6. No commission calculator. One listing per shop, as today.

## What is stored where

| What | Where | Notes |
|---|---|---|
| Platform default | `app_settings`, key `VENDOR_PRICE_DEFAULT`, JSON `{"percent":-8}` | Unset means 0 (same as Daraz). Read only when a shop is created. The `VENDOR_` prefix keeps it out of the generic settings route; it is written by `POST /api/admin/vendors/price-default` (admins only). |
| Shop rule | `shops.price_rule` (new, text, null), `shops.price_percent` (existing), `shops.price_amount` (new, integer, null) | `price_rule`: null = the shop was never given a rule by this feature; `SAME`; `PERCENT` (value in `price_percent`); `AMOUNT` (rupees in `price_amount`, negative = below). `price_percent` is kept at 0 for `SAME` and `AMOUNT`, so code from before this work still reads a sane number after a rollback. |
| Product rule | `products.price_rule`, `products.price_rule_value` (existing, from the house margin) | null = follows the shop. `SAME`, `PERCENT`, `AMOUNT` as on the house shop, and `MANUAL` = "I set this price myself". |
| Daraz's own figures | `products.daraz_price`, `daraz_sale_price`, `daraz_price_at`, `product_variants.daraz_price` (existing) | The sync now fills them for sellers' products too. |

Two new columns, both nullable, both on `shops`. No new product column. Both are in
`REQUIRED_SCHEMA` (`scripts/vendor/selling-setup-plan.mjs`), so `selling-setup.mjs --check-schema`
refuses a deploy without them.

Bounds are margin.mjs's: percent −50..100, rupees −100000..100000, whole rupees, never below 1, and
a sale price that is no longer below the price is dropped.

## Existing shops: no price changes

A shop with `price_rule` null is a *legacy* shop. The sync prices it with
`applyPriceRule(product, shop.pricePercent)`, the same function and the same rounding as every run
before this work. So the deploy, and the first sync after it, write the prices they would have
written anyway. In the panel a legacy shop reads as its percent in words: percent p is shown as
"p% below/above Daraz", and 0 as "Same as Daraz".

The shop becomes new-style only when its owner saves the shop rule. From then on the price is
worked by `applyMargin` (margin.mjs). A test holds the two paths equal for the price, the sale price
and every option that has a price (`catalog-rules.test.mjs`, "saving the percent a shop already had
moves no price"), so saving the same percent again moves no price. One difference that no customer
sees: an option with no price of its own stays empty on the old path and is given the product's
price on the new one, which is the price it already showed.

A legacy shop's products can still take a rule of their own; only those products leave the old path.

## How "new shop" is decided

At creation, once. `createShop` (`src/lib/vendor/queries.ts`, the only place a shop is made) copies
the platform default into the new shop's own columns (`newShopColumns()`), for sellers only, never
for the platform's own shops. After that the shop owns its rule. Changing the platform default later
affects only shops created afterwards; it never reprices anything.

The alternative, a shop that "follows" the default until its seller picks a rule, was rejected: an
admin edit would then move every such seller's prices at once, which decision 5 rules out in spirit
and which a seller would not expect.

Until the admin saves a default, it is 0: a new shop starts at "Same as Daraz", as shops do today.
For the owner's example, 8% below turns Rs 130 into Rs 120.

## The sync

`catalog-rules.mjs`: `mapDaraz` maps Daraz's rows with no price rule applied; `vendorPricing(all,
pricing, shop)` returns the same `{ reprice, noHold, summary }` shape as `housePricing`, built on
one shared helper. Per product: its own rule if it has one; `MANUAL` keeps the price on the site;
otherwise the shop rule (legacy path or `applyMargin`). `catalog-lib.mjs` stores Daraz's own figures
for every shop and prints one summary line for a shop with a rule or product rules.

The price hold is unchanged. A seller's shop has no size hold today (`holdOver: Infinity`); a
non-number price is still held. `noHold` is computed for sellers as for the house, so a move caused
only by a rule change would not be held if a size hold is ever switched on for sellers.

The sync still refuses a Daraz listing that already belongs to another shop.

## Saving a rule

- **Shop rule**: `PATCH /api/vendor/shops/[shopId]/price-rule` `{ mode, value }` (the old
  `{ percent }` body is still read). One transaction: the rule on the shop (the write carries the
  ban), then every product that follows it and has a stored Daraz price is repriced
  (`planReprice`), with a `price_history` row per move, source `margin-rule`. No call to Daraz. The
  answer says how many products moved. Before the first sync that stores Daraz's figures there is
  nothing to reprice, and the panel says the prices change with the next copy.
- **Product rule**: `GET`/`PUT /api/vendor/products/[id]/price`. A rule is applied at once from the
  stored figures. `MANUAL` takes a typed price (whole rupees, 1 to 10,000,000); a product whose
  options have their own prices takes one price per option and shows the lowest; the sale price is
  cleared. History source `seller-price`.

Both are for an owner of the seller's account (`shops.manage` and the shop in `access.shopIds`),
never the platform's own shops, never a banned shop. Staff see the rule and cannot change it.

## Screens

- Seller, Products page and the shop's page: "Your prices here, against Daraz" with the three
  choices, Below/Above, and live examples at Rs 130 and Rs 1,000. Each product row has "Change
  price" for an owner.
- Admin, Vendors: "Sellers' prices against Daraz", the starting rule and each shop's rule. The
  vendor's own page shows each shop's rule in words.

## Not done

- No commission calculator.
- Push to Daraz is not offered to sellers, so there is nothing to refuse for a product under a rule.
