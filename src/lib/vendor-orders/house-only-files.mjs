// Every file that reads or writes `orders` or its children (order_items, order_status_logs,
// order_code_counters), classified. house-only.test.mjs walks src/ and scripts/ and fails on a
// file in neither list.
//
// HOUSE: the file means the platform's own orders. Every query in it names the house filter
// (HOUSE_ORDER, houseOrderSql, or the literal `shop_id IS NULL`) or carries a comment
// `// any-order: <why>` just above it, and every exported route handler names the filter or
// vendorOrderRefusal.
//
// ANY: the file may read any order, with the reason. Tasks 9 and later add the shop branches
// where an order's owner needs them.

export const HOUSE = [
  // Lists and sums: the platform's sales.
  'src/app/api/admin/orders/route.ts',
  'src/app/api/admin/dashboard/route.ts',
  'src/app/api/admin/finance/summary/route.ts',
  'src/app/api/admin/finance/cashbook/route.ts',
  'src/app/api/admin/finance/sales-register/route.ts',
  'src/app/api/admin/customers/route.ts',
  'src/lib/admin-analytics.ts',
  'src/lib/bot-commands.ts',
  'src/lib/catalog/home-market.ts',          // trending, best-selling categories (api/products/trending, api/categories)
  'src/app/api/admin/pos/route.ts',          // its lists; the orders it creates are house orders
  'scripts/catalog/rank-refresh-lib.mjs',    // SQL.sales
  // Staff doors on one order: the refusal in every exported handler.
  'src/app/api/admin/orders/[id]/route.ts',
  'src/app/api/admin/orders/[id]/assign-delivery/route.ts',
  'src/app/api/admin/orders/[id]/cancel-delivery/route.ts',
  'src/app/api/admin/orders/[id]/delivery-charge/route.ts',
  'src/app/api/admin/orders/[id]/courier-cod/route.ts',
  'src/lib/delivery/charge-change.ts',       // the customer-charge change: house order update + its status log
  'src/app/api/admin/orders/[id]/delivery-address/route.ts',
  'src/app/api/admin/orders/[id]/items/route.ts',
  'src/app/api/admin/orders/[id]/providers/route.ts',
  'src/app/api/admin/orders/print/route.ts',
  'src/app/api/admin/returns/route.ts',
  'src/app/api/admin/returns/[id]/route.ts',
  'src/app/api/payment/verify/route.ts',
  'src/app/(shop)/checkout/verify/page.tsx',
  'src/app/api/mobile/esewa-redirect/route.ts',
  'src/lib/print/order-documents.ts',
  'src/app/api/admin/danger/route.ts',
  // Helpers that act on the platform's orders: the filter, or an early return.
  'src/lib/pickndrop-webhook.ts',
  'src/lib/delivery/read-carrier-cod.ts',    // raw SQL on shop_id IS NULL
  'src/lib/chat-bot/order-updates.ts',       // WhatsApp status messages: raw SQL on shop_id IS NULL
  'src/lib/chat-bot/invoices.ts',            // WhatsApp invoices: raw SQL on shop_id IS NULL
  'src/lib/chat-bot/order-draft-server.ts',  // chat ordering: counts today's chat orders and reads the one it placed, house only
  'src/lib/delivery/unbook-order.ts',        // Cancel delivery's write, shared with a re-book
  'src/lib/delivery/apply-status.ts',
  'src/app/api/webhooks/helloservice/[secret]/route.ts',
  'src/app/api/cron/delivery-status/route.ts',
  'src/app/api/admin/orders/[id]/hello-comments/route.ts',
  'src/lib/loyalty.ts',
  'src/lib/referral.ts',
  'src/lib/notify-admin-status.ts',
]

export const ANY = {
  'src/lib/chat-bot/tools.ts': "the chat bot answers one order by its exact code, only to the signed-in owner or the phone it was placed with (tool-rules.ts), else not found; my_orders is house orders of the signed-in customer",
  'src/lib/delivery/pickup.ts': "lists each delivery partner's parcels waiting at one account: the house when shopId is null, else that shop's own",
  'src/app/api/orders/route.ts': "the customer's own orders, and placing them (Tasks 7 and 8 add the vendor branch)",
  'src/app/(shop)/account/page.tsx': "the signed-in customer's own orders",
  'src/app/(shop)/account/orders/[id]/page.tsx': "the signed-in customer's own order",
  'src/app/(shop)/account/orders/[id]/edit-address/page.tsx': "the signed-in customer's own order",
  'src/app/(shop)/account/orders/[id]/return/page.tsx': "the signed-in customer's own order",
  'src/app/api/account/orders/[id]/cancel/route.ts': "the customer's own order; a seller's order goes to actOnVendorOrder",
  'src/app/api/account/orders/[id]/update-address/route.ts': "the customer's own order; a seller's order goes to updateVendorAddress",
  'src/app/api/account/orders/[id]/return/route.ts': "the customer's own order; a seller's order is refused with the seller's contact",
  'src/app/api/account/orders/[id]/invoice/route.ts': "the customer's own order; a seller's invoice only once delivered",
  'src/app/api/account/orders/[id]/package/route.ts': "the customer's own seller package and the other packages of their checkout",
  'src/app/(shop)/checkout/placed/[checkoutId]/page.tsx': "the orders of one checkout by the browser's own key: codes, totals and sellers only, never the customer",
  'src/app/api/track/cancel/route.ts': "a guest cancels a seller's order by exact code and whole phone; house orders answer as unknown",
  'src/lib/return-eligibility.ts': 'decides for the order it is given',
  'src/lib/review-eligibility.ts': "the customer's own delivered orders",
  'src/lib/notify-order-cancelled.ts': 'mails the customer about their own order',
  'src/lib/notify-delivery-dispatched.ts': 'mails the customer about their own order',
  'src/lib/notify-payment-receipt.ts': 'mails the customer about their own order',
  'src/lib/notify-return-state.ts': 'mails the customer about their own order',
  'src/lib/order-code.ts': 'assigns a code to the id it is given; counters number house codes only',
  'src/lib/order-package.ts': 'measures the order it is given; its callers refuse an order with a shop',
  'src/lib/restore-stock.ts': 'acts on the order it is given; its callers branch on the shop',
  'src/lib/catalog/shop-day.ts': "counts a shop's day from the order it is given",
  'src/lib/catalog/scope.ts': "a selling shop's own backlog of open orders (Task 5)",
  'src/lib/catalog/shops.ts': 'a delivered order of any shop shows that a follower is a real buyer',
  'src/lib/catalog/blacklist-store.ts': 'open orders of any shop block taking a product down',
  'src/app/api/track/route.ts': 'public tracking, with the public rules: projectVendorOrderPublic, exact code only',
  'src/app/api/track/[code]/route.ts': 'public tracking, with the public rules: projectVendorOrderPublic, exact code only',
  'src/app/api/orders/track/route.ts': 'public tracking, with the public rules: projectVendorOrderPublic, exact code and whole phone',
  'src/app/(shop)/checkout/success/[orderId]/page.tsx': "the owner's own order; a stranger never sees a seller order's customer",
  'scripts/vendor/isolation-check.mjs': 'local check: writes and removes its own orders',
  'scripts/vendor/isolation-selling.mjs': "local check: places its own seller and house orders and reads them back; isolation-check.mjs removes them",
  'scripts/vendor/seed-selling.mjs': 'local seed: writes and removes its own SEED seller orders, found by shop',
  'scripts/vendor/checkout-characterization.mjs': 'local check: reads the house orders it places',
  'scripts/vendor/credit-race.mjs': 'local proof: writes and removes its own race orders',
  'src/lib/vendor-orders/admin.ts': "the admin's vendor-order tools: every query is narrowed to orders that have a vendor_orders row",
  'scripts/vendor/credit-sql.mjs': 'the ledger reconciles vendor orders against their holds',
  'src/lib/vendor/site-orders.ts': "a vendor's own website orders: vendor_orders of the shops the caller may fulfil, and their timeline",
  'src/lib/vendor/site-print.ts': "printing a vendor's own website orders: vendor_orders of the shops the caller may fulfil; the customer's seller invoice only once delivered",
  'src/lib/vendor/credit.ts': "the order codes of a vendor's own ledger entries (orders with a shop only)",
  'src/lib/vendor/product-edit-store.ts': "a seller deleting their own product counts the order lines of any order that names it: one is enough to refuse the delete",
  'scripts/daraz/stock-plan.mjs': "a vendor shop's units in its own open vendor orders, subtracted by the catalog copy",
  'scripts/look/seed-look.mjs': 'local seed: writes and removes its own SEED orders',
  'src/lib/vendor-orders/place.ts': "places a checkout's seller packages; reads a checkout's own orders and a buyer's delivered orders of any shop",
  'src/lib/vendor-orders/actions.ts': "every stage change of a vendor order; it acts only on orders that have a vendor_orders row",
  'src/lib/vendor-orders/guest-account.ts': "gives a guest's new account the seller order it is handed",
  'src/lib/vendor-orders/tick.ts': "the selling tick: reads the codes of orders that have a vendor_orders row, for the admin's daily mail",
  'src/app/api/webhooks/pickndrop/route.ts': "finds the order by tracking id only to read its shop and pick the account whose secret checks the post; applying the event stays house-only in pickndrop-webhook.ts",
  'src/app/api/admin/logistics/hello-service/label/[trackingId]/route.ts': "an admin prints any order's Hello Service label: only the order's shop is read, to pick the account that booked it",
}
