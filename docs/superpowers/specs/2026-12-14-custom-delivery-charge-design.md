# Custom delivery charge

## Why
On 2026-12-11 the owner lowered a parcel's cash amount at Pick & Drop by hand (Rs 549 to Rs 500,
a lower delivery charge). The shop's order kept Rs 549, so the books and the courier disagreed.
The owner wants to set the customer's delivery charge themselves, at booking and afterwards, from
the website and the owner app, and to see whether the courier's amount matches.

## What exists (origin/master)
- `POST /api/admin/orders/[id]/delivery-charge` `{deliveryCharge, reason}`: rewrites
  `deliveryCharge` and `total` (and `codAmount` for PARTIAL_COD), writes a status-log line.
  Shown as a small text link at the bottom of `OrderDeliveryPanel`. Not in the owner app.
- Booking: the website (new format) never changes the customer's charge. The owner app (old
  format, `type`) overwrites the customer's charge with the courier's estimate for Pick & Drop
  and Pathao; only Manual has an editable box.
- Couriers: create, cancel, read. No call to change a booked parcel's cash amount.
  Pick & Drop's `get_order_details` returns `cod_amount`.
- Delivered + COD sets PAID; finance books `order.total`. No received-amount field.

## Goals
1. Set the customer's charge when booking (website and owner app).
2. Change it after booking, and see whether the courier's cash amount matches.
3. Same option in the owner app.
4. Easy to find on the admin order page.

## Not doing
Changing the courier's amount for the owner (no API). Automatic cancel and re-book.
Seller (vendor) orders: still refused, their charge is the seller's. Pathao/Hello amount
checks unless their read call returns the amount (then it is added; otherwise "cannot check").

## Approaches for the courier amount
- **Check and warn (chosen by the owner):** read the courier's amount, show match or mismatch,
  owner fixes it in the courier's dashboard and re-checks; cancel and re-book offered as a button.
- Cancel and re-book automatically: new tracking number and pickup on every change; rejected.
- Warn only, as today: no check; rejected.

## Design
**Data (additive):** `Order.carrierCod Float?`, `Order.carrierCodCheckedAt DateTime?`.

**Rules (pure, tested, in `src/lib/delivery/`):**
- `codMatch(order, carrierCod)` gives `match | mismatch | unknown | not_needed`
  (`not_needed` for prepaid or unbooked; expected cash is `codToCollect(order, order.total)`).
- Charge input: number of 0 or more; a reason is required only when it differs from the
  current charge.

**Server:**
- `delivery-charge` route unchanged in contract. After saving on a booked order it refreshes
  the courier amount (best effort).
- New `POST /api/admin/orders/[id]/courier-cod` (STAFF): reads the partner's amount through the
  delivery adapter (new optional adapter method `readCod`), stores `carrierCod` and the time,
  returns `{carrierCod, expected, state}`.
- Booking, new format: optional `customerCharge` and `reason`. When present and different, the
  charge change is applied first, in the same way and with the same log line, then the parcel is
  booked, so the courier is sent the new cash amount. Absent means today's behaviour. The test
  "booking columns never write the money" stays true: the charge change is its own step.
- Booking, old format (installed owner apps): unchanged, except one fix: Pathao was sent the
  cash amount from the old total while the new total was saved; it now sends the new one.
- The delivery-status cron, when it reads a booked COD parcel, also stores `carrierCod`.

**Website admin order page:** the delivery panel gets a clear row, "Customer pays for delivery:
Rs X  [Change]", on every order state. On a booked cash order a line below shows
"Courier collects Rs 549 · order says Rs 500" in red with [Re-check] and [Cancel and re-book]
(the existing cancel route, then the normal booking form), or "Courier amount matches" in green.
The booking form gets a "Customer pays for delivery" box, prefilled with the current charge.
The old warning text is replaced by this line (its test changes with it).

**Owner app (`vendor_app`):** order screen gets "Change delivery charge" (amount + reason) and
the same match or mismatch line with Re-check. At booking, Pick & Drop and Pathao show an
editable "Customer pays" box prefilled with the customer's current charge, with the courier's
estimate shown beside it as information; the app stops overwriting the charge with the estimate.

## Left to the builder
Exact layout and copy within the above; whether Pathao/Hello can report the amount.

## Risks
Money path: a fresh reviewer checks it before it is pushed. Old app builds keep the old booking
behaviour until updated.
