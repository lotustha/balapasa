# Chat ordering (chat bot stage 3): design

Date: 2026-12-22. Follows `2026-12-14-chat-bot-design.md` (stages 1 and 2 are live).

## Intent

Customers do not want to fill in the website checkout. They tell the assistant what they want and
where, see one summary, confirm once, and a real cash-on-delivery order exists. Works on the
website chat, the app chat and WhatsApp. The owner said: "as hassle-less as possible, nobody has
time to fill in the website, so the AI is needed for the job."

## Goals

- Order placed without leaving the chat: at most the product, a quantity, and one confirm.
- Details already known are never asked again (name, mobile, address from the details form, the
  profile, or the WhatsApp number).
- The order is a normal order: same stock, prices, delivery charge, order code, staff alerts,
  tracking and WhatsApp status messages as a website order.

## Non-goals

- eSewa/Khalti, coupons, gift cards, store credit, Express delivery, "deliver to someone else",
  other sellers' products, changing or cancelling an order in chat. The bot hands over or points
  to the website for these.

## Anti-goals

- The model must never be able to create an order, or decide a price, a delivery charge or a total.
- No second copy of order pricing/stock code, and no change to how website checkout places orders.

## Approaches

1. **Pull the order core out of `src/app/api/orders/route.ts` into a shared function** (the Dec 14
   plan). One clean path, but it rewrites 962 lines that every order on the site goes through.
2. **Reuse the two existing handlers in-process (picked).** The confirm step builds, on the server,
   the same two requests the checkout page makes: `POST /api/shipping/quote` (mobile + address text
   + items gives a signed quote token) and `POST /api/orders` (items + quote token + COD). It calls
   the exported `POST` functions directly with a `Request` it builds. Checkout code is not edited,
   every existing check (site mode, stock, blacklist, flash-sale cap, quote signature) applies
   unchanged.
3. **Send a pre-filled checkout link.** Least work, rejected by the owner: the customer leaves the chat.

Picked 2 (the owner left the how to us): same single code path as 1 without touching the money
path. If a handler needs request context it cannot get in-process (see "Left to the builder"),
fall back to an HTTP call to `http://localhost:<port>` with the same bodies.

## How it works

### Draft

`Conversation.draftOrder Json?` (new nullable column, nothing else in the schema changes):

```
{ lines: [{ productId, variantId|null, slug, name, variant|null, quantity }],
  name, phone, address, pick|null,
  shown: { code, total, subtotal, delivery, deliveryLabel, at } | null,
  placedOrderId: string | null }
```

### Bot tools (only write the draft; added only when the ordering switch is on)

- `set_order_items({ items: [{ slug, variant, quantity }] })`: replaces the lines. Server resolves
  each slug (and variant by its exact name from `get_product`) against live, listable, **house**
  products. Refuses: unknown slug, variant needed but missing, out of stock, another seller's
  product, more than 5 lines, quantity over 5 per line. Clears `shown`.
- `set_delivery({ name, phone, address })`: each optional; missing ones keep what the thread has
  (`customerName`, `customerPhone`, `customerAddress`; on WhatsApp the phone is the chat's own
  number and cannot be changed). Phone must be a valid Nepal mobile. Clears `shown`.
- `show_order_summary({})`: server quotes delivery for the draft (cheapest non-Express option),
  computes the totals, stores `shown` with a new 4-digit `code`, and returns the figures. The loop
  attaches an **order summary card** to the bot's reply (`meta.orderSummary`). If the address
  matches several areas the tool returns the choices (`needsArea`) and the bot asks which one, then
  calls `set_delivery` with the chosen text. If nothing delivers there: tool says so, bot offers a
  person.

Prompt additions: collect only what is missing; always call `show_order_summary` before saying an
order can be confirmed; never say an order is placed (only the system's order card says that).

### Confirm (the only thing that places an order)

- Website and app: the summary card has a **Confirm order** button → `POST /api/chat/confirm-order`
  `{ code }`. The thread is found exactly as `/api/chat` finds it (account, or visitor cookie).
- WhatsApp: the summary ends with "Reply CONFIRM 4821 to place this order." A message that is
  exactly `confirm <code>` (case-insensitive) is handled before the bot sees it.

Both run `confirmDraft(conversationId, code)`:

1. Ordering switch on; draft has `shown`, the code matches, `shown.at` is under 15 minutes old,
   `placedOrderId` is null. Else a plain refusal message ("That summary has expired, here is a new
   one" re-runs the summary).
2. Limits (settings): order total at most `CHAT_ORDER_MAX_TOTAL` (default 10000); at most
   `CHAT_ORDER_MAX_PER_DAY` (default 2) chat orders per phone per Nepal day.
3. Claim: one conditional update sets `draftOrder.shown.claimed` only if unclaimed, so a double tap
   or a repeated WhatsApp message places one order.
4. Quote again, then place through the orders handler with COD. If the new total differs from
   `shown.total` by Rs 1 or more: nothing is placed, the claim is released, a fresh summary is sent
   ("The price changed, please confirm again").
5. On success: store `placedOrderId`, clear the lines, and post an **order card** message in the
   thread (order code, items, total, "Cash on delivery", tracking link). Sender is the system, text
   is server-written. Staff get the usual new-order alert.
6. Any failure from the handler (out of stock, store paused, etc.): its message is shown to the
   customer in plain words and the claim released.

The order belongs to the signed-in account on an app thread, otherwise it is a guest order with the
draft's name and phone, exactly like a guest website checkout. `deliveryNote` gets "Ordered in chat".

### Screens

Website/app summary card:

```
Your order
1 x Period Belt ............ Rs 675
Delivery (Pick & Drop) ..... Rs 100
Total ...................... Rs 775
Cash on delivery
Ram, 98XXXXXXXX
Sitapaila, Kathmandu
[ Confirm order ]   [ Change ]
```

"Change" is a quick reply that sends "I want to change my order". After confirming, the card
becomes "Order BLP-XXXX-0001 placed" with a Track link. WhatsApp gets the same lines as text.
The app shows the card only after its next release; until then the app thread gets the text form
with "Reply CONFIRM 4821", which the app chat also accepts.

### Admin

Admin > Chat bot: switch "Take cash-on-delivery orders in chat" (`CHATBOT_ORDERS`, off by default),
max order value, max orders per phone per day.

## Constraints

- Schema and API changes only add. Everything ships switched off.
- The reply price guard (amounts must come from tool results) stays on; summary figures reach the
  model only as the tool result.
- A fresh reviewer checks the money path before the switch is turned on.

## Left to the builder

- Whether the orders/quote handlers can be called in-process from the WhatsApp path (no browser
  cookies; rate limit keyed by IP): use a neutral internal key, or the localhost fallback.
- Exact JSON update for the atomic claim (raw SQL `jsonb_set ... where ... is null` is fine).
- Card styling, reusing the product-card look in `ChatBubble.tsx`.

## Testing

- `node --test`: draft rules (limits, expiry, code match, claim once, total-changed refusal),
  item resolution refusals, WhatsApp `confirm <code>` matcher.
- Live, switched on for a test: place one order per channel; double-tap Confirm (one order); change
  a price between summary and confirm (refused, new summary); third order in a day (refused);
  another seller's product (refused); compare the chat order's totals with the same cart on the website.

## Settled after the builder check (our calls, 2026-12-22)

- **Phone on WhatsApp.** The draft's phone defaults to the chat's own number when that is a Nepal
  mobile. The customer may give another Nepal mobile as the delivery contact (and must, on a
  privacy-id or foreign-number chat). This replaces "cannot be changed" above. The per-day limit
  counts orders for the draft phone and for the chat's own number.
- **`set_delivery` writes only the draft**, never `conv.customerPhone` (that field scopes order
  lookups). Its fields are nullable, since tools are strict.
- **A website/app chat linked to a WhatsApp thread** uses the WhatsApp thread's draft. Both the
  Confirm button and `CONFIRM <code>` work. The order goes to the account when the confirm arrives
  in a signed-in request, otherwise it is a guest order; that split is accepted.
- **Summary total.** The orders handler has no dry run, so the summary and the "total changed"
  check build the total from the same shared functions the handler uses (`priceOrderLines`, the
  quote, `computeAutoDiscounts`, `computeBogoDiscount`); no new pricing maths. The card shows a
  discount line when there is one. `subtotal` is passed to the handler so its own `PRICE_CHANGED`
  check also applies.
- **Every summary carries both forms**: the text with "Reply CONFIRM <code>" and
  `meta.orderSummary` (extend `chatMeta` in `src/lib/app-chat.ts`), because app and website share
  one thread. The confirm-text matcher sits in `recordIncoming`, which all three entry points use.
- **Order card** reads the order row (the handler returns only id and code). The per-day count
  matches phone plus the "Ordered in chat" delivery note (orders have no source column).
- In-process calls work on every path (the WhatsApp message arrives inside a request), so the
  localhost fallback is not needed.

## Changed while planning (2026-12-22)

- **No `/api/chat/confirm-order` endpoint.** The Confirm button sends the chat message
  `CONFIRM <code>` through the existing send route, so website, app and WhatsApp share one confirm
  path (`recordIncomingResult`). The customer sees their own "CONFIRM 4821" bubble, then the order card.
- **The summary is text in the message itself** (server-written, added after the reply checks), so
  an unreleased app shows it too. `meta.orderSummary = { code }` only adds the Confirm and Change
  buttons on the website; `meta.order = { code, url }` adds a Track order link.
- **A confirm that fails without a clear refusal** (a crash or timeout after the claim) keeps the
  claim: the customer is told a person will check, staff are alerted, and no second order can be
  placed from that summary.
- **Delivery option**: the cheapest quoted option that is not Express and not store pickup. An
  address that matches several areas returns the choices; `set_delivery` takes the chosen `area` id.
