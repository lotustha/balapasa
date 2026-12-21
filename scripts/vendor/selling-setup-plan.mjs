/**
 * What scripts/vendor/selling-setup.mjs does, decided without a database. Pure: no imports.
 *
 * Two jobs. The setup proper creates what Prisma cannot express: three CHECK constraints on the
 * credit account, a trigger that makes credit entries append-only, and an account row for every
 * seller that exists today. It also marks the products the Daraz copy did not make as the site's
 * own (site-masters). The schema check names the columns and tables the code of this commit
 * cannot run without, so a deploy can stop before it builds new code on an old schema.
 */

/** The CHECK constraints on vendor_credit_accounts, in the order they are added. */
export const CHECKS = [
  { name: 'vendor_credit_balance_nonneg', sql: 'balance_paisa >= 0' },
  { name: 'vendor_credit_held_nonneg', sql: 'held_paisa >= 0' },
  { name: 'vendor_credit_covers_held', sql: 'balance_paisa >= held_paisa' },
]

export const TRIGGER_NAME = 'vendor_credit_entries_append_only'

/**
 * The trigger function and the trigger. An entry is never changed or deleted, except by the
 * developer-only cleanups (the seeds' --remove, the isolation check), which set
 * balapasa.ledger_cleanup with SET LOCAL inside their own transaction after assertLocalOnly.
 */
export function triggerSql() {
  return `CREATE OR REPLACE FUNCTION ${TRIGGER_NAME}() RETURNS trigger AS $$
BEGIN
  IF coalesce(current_setting('balapasa.ledger_cleanup', true), '') = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'vendor_credit_entries is append-only: % refused', TG_OP;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS ${TRIGGER_NAME} ON vendor_credit_entries;
CREATE TRIGGER ${TRIGGER_NAME} BEFORE UPDATE OR DELETE ON vendor_credit_entries
  FOR EACH ROW EXECUTE FUNCTION ${TRIGGER_NAME}();`
}

/** How many sellers have no account yet. The platform vendor never gets one. */
export const VENDORS_WITHOUT_ACCOUNT_SQL = `SELECT count(*) AS n FROM vendors v
  WHERE NOT v.is_platform AND NOT EXISTS (SELECT 1 FROM vendor_credit_accounts a WHERE a.vendor_id = v.id)`

/** One account per seller that exists today. A seller created later gets one from the application flow and moveCredit. */
export const CREATE_ACCOUNTS_SQL = `INSERT INTO vendor_credit_accounts (vendor_id, balance_paisa, held_paisa, updated_at)
  SELECT v.id, 0, 0, now() FROM vendors v WHERE NOT v.is_platform
  ON CONFLICT (vendor_id) DO NOTHING`

/**
 * Who owns a product row (seller product editor, Task 1). The column's default is 'DARAZ', so every row
 * that existed before the push, and every row inserted without naming the column, starts as the Daraz
 * copy's. A row is the copy's when its SKU starts with DZ- or it has a daraz_item_id; every other row is
 * made here and becomes 'SITE'. Two statements: rows with a SKU of their own, then rows with no SKU.
 * Safe on every deploy: they only ever turn DARAZ into SITE, and a second run matches nothing.
 */
export const SITE_MASTERS_SQL = [
  "UPDATE products SET master = 'SITE' WHERE master = 'DARAZ' AND sku IS DISTINCT FROM NULL AND sku NOT LIKE 'DZ-%' AND daraz_item_id IS NULL",
  "UPDATE products SET master = 'SITE' WHERE master = 'DARAZ' AND sku IS NULL AND daraz_item_id IS NULL",
]

/** How many rows the two statements above would change. */
export const SITE_MASTERS_COUNT_SQL = "SELECT count(*) AS n FROM products WHERE master = 'DARAZ' AND (sku IS NULL OR sku NOT LIKE 'DZ-%') AND daraz_item_id IS NULL"

/**
 * siteMasters is the count above, or undefined when products.master is not pushed yet (then it is not planned).
 * @param {{ tables: { accounts: boolean, entries: boolean }, checks: string[], trigger: boolean, vendorsWithoutAccount: number, siteMasters?: number }} state
 * @returns {Array<{ type: 'nothing', reason: string } | { type: 'add-check', name: string, sql: string } | { type: 'add-trigger' } | { type: 'create-accounts', count: number } | { type: 'site-masters', count: number }>}
 */
export function planSetup(state) {
  if (!state.tables.accounts || !state.tables.entries) {
    const missing = [!state.tables.accounts && 'vendor_credit_accounts', !state.tables.entries && 'vendor_credit_entries'].filter(Boolean)
    return [{ type: 'nothing', reason: `the schema is not pushed yet (missing ${missing.join(', ')})` }]
  }
  const have = new Set(state.checks)
  const actions = CHECKS.filter(c => !have.has(c.name)).map(c => ({ type: 'add-check', name: c.name, sql: c.sql }))
  if (!state.trigger) actions.push({ type: 'add-trigger' })
  if (state.vendorsWithoutAccount > 0) actions.push({ type: 'create-accounts', count: state.vendorsWithoutAccount })
  if (state.siteMasters > 0) actions.push({ type: 'site-masters', count: state.siteMasters })
  return actions
}

/**
 * The columns and tables the code of this commit cannot run without. Every later task that edits
 * schema.prisma adds its tables and columns here in the same commit (Tasks 19, 28 and 30). The
 * admin blacklist's columns and tables are here because piece 4 sits on it (its Task 33 is dropped).
 * A table alone is { table }; a column is { table, column }.
 */
export const REQUIRED_SCHEMA = [
  { table: 'orders', column: 'shop_id' },
  { table: 'orders', column: 'checkout_id' },
  { table: 'orders', column: 'package_no' },
  { table: 'orders', column: 'package_count' },
  { table: 'products', column: 'sold_out_here_at' },
  { table: 'shops', column: 'selling_since' },
  { table: 'shops', column: 'delivers_to' },
  { table: 'vendors', column: 'commission_bps' },
  { table: 'vendor_orders' },
  { table: 'shipments' },
  { table: 'vendor_credit_accounts' },
  { table: 'vendor_credit_entries' },
  { table: 'vendor_top_ups' },
  { table: 'vendor_withdrawals' },
  { table: 'category_commissions' },
  { table: 'commission_changes' },
  { table: 'vendor_credit_accounts', column: 'stop_noticed_at' }, // the tick's "stopped taking orders" mark (Task 16)
  // The admin blacklist.
  { table: 'products', column: 'blocked_at' },
  { table: 'shops', column: 'banned_at' },
  { table: 'vendors', column: 'banned_at' },
  { table: 'product_blocks' },
  { table: 'shop_bans' },
  { table: 'vendor_bans' },
  { table: 'blocked_identities' },
  // A vendor shop's own courier account (delivery-partners plan, Task 6).
  { table: 'shop_courier_accounts' },
  // The delivery-partners plan's other columns and tables: every order query reads the orders
  // columns, so a push that stopped part-way must fail this check.
  { table: 'orders', column: 'hsn_attempts' },
  { table: 'orders', column: 'carrier_tracking_id' },
  { table: 'orders', column: 'carrier_charge' },
  { table: 'orders', column: 'quoted_charge' },
  { table: 'orders', column: 'delivery_dest' },
  { table: 'orders', column: 'carrier_polled_at' },
  { table: 'orders', column: 'buyer_name' },
  { table: 'orders', column: 'buyer_phone' },
  // (logistics_settings.extra is pushed with it; it has no @map, which the schema test asks of every name here.)
  { table: 'logistics_settings', column: 'require_signed_webhook' },
  { table: 'hsn_cities' },
  // Chat bot stage 2 (WhatsApp chat and order updates).
  { table: 'conversations', column: 'wa_jid' },
  { table: 'conversations', column: 'wa_opt_out_at' },
  { table: 'orders', column: 'wa_told_status' },
  { table: 'orders', column: 'wa_told_at' },
  { table: 'newsletter_subscribers' },
  // The margin over Daraz (product-daraz-margin plan, Task 2): the daily sync reads and writes them.
  { table: 'products', column: 'daraz_price' },
  { table: 'products', column: 'daraz_sale_price' },
  { table: 'products', column: 'daraz_price_at' },
  { table: 'products', column: 'price_rule' },
  { table: 'products', column: 'price_rule_value' },
  { table: 'product_variants', column: 'daraz_price' },
  // A seller shop's price rule (seller-default-margin): the catalog job reads both for every shop it copies.
  { table: 'shops', column: 'price_rule' },
  { table: 'shops', column: 'price_amount' },
  // Rule saves that are safe beside the morning copy: an option's regular Daraz price, and when a seller last
  // saved a product's price.
  { table: 'product_variants', column: 'daraz_regular_price' },
  { table: 'product_variants', column: 'attached_at' },
  { table: 'products', column: 'price_rule_at' },
  // The product video (src/lib/video): the product save, the upload worker and the Daraz copy write them.
  { table: 'products', column: 'video_poster' },
  { table: 'products', column: 'video_status' },
  { table: 'products', column: 'video_pending' },
  { table: 'products', column: 'video_source' },
  { table: 'products', column: 'video_attempts' },
  { table: 'products', column: 'video_attempt_at' },
  // A shop's own modes (shop-site-modes plan, Task 8): the storefront's scope reads the five facts for every
  // shop on every request, so a push that did not happen must stop the deploy before the build.
  { table: 'shops', column: 'holiday_start' },
  { table: 'shops', column: 'holiday_end' },
  { table: 'shops', column: 'maintenance_since' },
  { table: 'shops', column: 'maintenance_until' },
  { table: 'shops', column: 'maintenance_by' },
  { table: 'shops', column: 'maintenance_note' },
  { table: 'shop_holidays' },
  { table: 'shop_maintenances' },
  // Sponsored positions (vendor-selling plan, Task 30): every listing and the home rows read the bookings.
  { table: 'sponsored_slots' },
  { table: 'sponsored_bookings' },
  { table: 'sponsored_booking_days' },
  // The chat bot (chat-bot Stage 1): every chat message write and the inbox read these.
  { table: 'conversations', column: 'bot_state' },
  { table: 'messages', column: 'sender' },
  { table: 'bot_usage' },
  // The website chat bubble's own message id: every customer message write reads and writes it.
  { table: 'messages', column: 'client_id' },
  // Per-shop feature switches (seller platform, piece 1): the seller's shop page and every shop save read
  // shop_features, so a push that did not happen must stop the deploy before the build.
  { table: 'shop_features' },
  { table: 'shop_feature_changes' },
  // The seller product editor (piece 3, Task 1): who owns a row, the review columns and a shop's product limit.
  // Every storefront filter reads review_state and the Daraz copy's scope reads master.
  { table: 'products', column: 'master' },
  { table: 'products', column: 'review_state' },
  { table: 'products', column: 'review_note' },
  { table: 'products', column: 'reviewed_at' },
  { table: 'products', column: 'reviewed_by' },
  { table: 'products', column: 'submitted_at' },
  { table: 'products', column: 'pending_edit' },
  { table: 'shops', column: 'product_limit' },
]

/**
 * The required names not present, as `table.column` or `table`.
 * @param {Array<{ table: string, column: string }>} present every column of the schema, as information_schema lists them
 */
export function missingSchema(present, required = REQUIRED_SCHEMA) {
  const tables = new Set(present.map(p => p.table))
  const columns = new Set(present.map(p => `${p.table}.${p.column}`))
  return required
    .filter(r => r.column ? !columns.has(`${r.table}.${r.column}`) : !tables.has(r.table))
    .map(r => r.column ? `${r.table}.${r.column}` : r.table)
}

/** Every required name, as `table.column` or `table`: what the schema check prints that it looked for. */
export function requiredNames(required = REQUIRED_SCHEMA) {
  return required.map(r => r.column ? `${r.table}.${r.column}` : r.table)
}

/**
 * One line per thing the setup creates, present or missing, so a dry run on a set-up database
 * shows the three checks, the trigger and the accounts by name. Nothing before the schema push.
 * The site-masters line is there only when the state carries the count (products.master is pushed).
 * @param {{ tables: { accounts: boolean, entries: boolean }, checks: string[], trigger: boolean, vendorsWithoutAccount: number, siteMasters?: number }} state
 */
export function setupReport(state) {
  if (!state.tables.accounts || !state.tables.entries) return []
  const have = new Set(state.checks)
  return [
    ...CHECKS.map(c => `${have.has(c.name) ? 'present' : 'missing'}: check ${c.name}`),
    `${state.trigger ? 'present' : 'missing'}: trigger ${TRIGGER_NAME}`,
    state.vendorsWithoutAccount > 0
      ? `missing: a credit account for ${state.vendorsWithoutAccount} seller(s)`
      : 'present: a credit account for every seller',
    ...(state.siteMasters === undefined ? [] : [state.siteMasters > 0
      ? `missing: master SITE on ${state.siteMasters} product(s) the Daraz copy did not make`
      : 'present: master SITE on every product the Daraz copy did not make']),
  ]
}
