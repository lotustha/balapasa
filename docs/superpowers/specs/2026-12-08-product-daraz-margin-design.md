# Product edit page: saved variants, Daraz price card, margin over Daraz

Owner-approved 2026-12-08 ("go"). Small project; this is the short design.

## Why

1. A product copied from Daraz shows its variants (Black, Green) on the shop, but the admin edit
   page shows none. The editor never loads saved options and variants. Worse, switching Variants on
   and saving replaces every variant row, which loses each variant's Daraz ids and picture.
2. The owner wants to see, on the product edit page, the Daraz price next to the website price and
   whether they match.
3. The owner wants the website price to sit above or below the Daraz price by a fixed number of
   rupees or a percent: one default for the shop, and a product can have its own rule.

## Owner decisions

- The margin applies to the amount the customer sees: the live sale price when there is one,
  otherwise the regular price.
- A shop-wide default margin; a product's own rule replaces it for that product.
- Sales come from the website. The "Order on WhatsApp" button is already removed (a4b5413).

## Scope

The house shop's Daraz-copied products only (SKU `DZ-<item id>`, shop = house or none). A seller's
shop keeps its own shop-wide percent rule (`Shop.pricePercent`) and is not touched. The mirror job
(Bala Pasa Daraz shop from TrendWave Daraz shop) is not touched.

## Approaches considered

1. **Rule applied by the daily sync, Daraz price stored per row (chosen).** The sync already maps
   Daraz prices to website prices; a rule is one more step in that mapping. Storing the Daraz price
   makes the comparison card and an immediate "apply on save" possible without calling Daraz.
2. Rule applied at display time (store Daraz price as the product price, add the margin when
   rendering). Rejected: orders, carts, feeds, search and both apps all read `price`; every reader
   would need the rule.
3. No stored Daraz price; the card calls Daraz each time. Rejected: slow, rate-limited, and the
   sync could not tell a Daraz move from a rule change.

## Design

**Data (additive columns).** `products`: `daraz_price`, `daraz_sale_price`, `daraz_price_at`,
`price_rule` (null = shop default, or SAME / AMOUNT / PERCENT / MANUAL), `price_rule_value`.
`product_variants`: `daraz_price`. The shop default lives in the Daraz controls JSON
(`marginMode` NONE / AMOUNT / PERCENT, `marginValue`).

**The rule.** PERCENT: Daraz price x (1 + value/100). AMOUNT: Daraz price + value. Both applied to
the regular price, the sale price and each variant's own price, so what the customer sees is the
Daraz amount plus the margin and the struck-through price stays consistent. Whole rupees, never
below 1; a sale that is no longer below the price is dropped. Percent from -50 to 100; amount from
-100000 to 100000. SAME: the Daraz price. MANUAL: the sync leaves this product's prices alone.

**Sync.** For the house shop the daily sync stores the Daraz prices, applies each product's
effective rule before planning, and leaves MANUAL products' prices as they are. The 20% price hold
stays, but a move is not held when Daraz's own price did not change since the last run (the move
then comes from a rule). With no default and no product rules the sync behaves exactly as today.

**Saving a rule applies it at once** when the Daraz price is stored: the product (or, for the
default, every house product without its own rule) gets its new price in one transaction, with a
`price_history` row (source `margin-rule`). Before the first sync after deploy there is no stored
Daraz price: the rule is saved and the next sync or "Check now" applies it.

**Edit page.** Saved options and variants load into the Variants section (inactive ones marked).
A save updates variant rows in place, so Daraz ids, pictures and the active flag survive; only
variants the admin removed are deleted. A "Daraz price" card shows Daraz and website price for the
product and each variant, the difference in Rs and %, a status (same / higher / lower / not checked),
last checked, "Check now", and the rule with a preview of the resulting price before saving.

**Settings, Daraz.** The default margin with a preview (how many products change, examples) before
it is applied.

**Website to Daraz push.** A product whose effective rule is a non-zero amount or percent is not
offered "also update Daraz?", and the push route refuses it: pushing would cancel the margin.

## Non-goals

Per-variant rules; rules for sellers' shops; changing the mirror job; changing how the customer
apps read prices.

## Anti-goals

A deploy that changes any price by itself. A save on the edit page that loses a variant's Daraz
link. A margin that is applied twice.
