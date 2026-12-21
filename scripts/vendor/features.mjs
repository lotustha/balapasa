/**
 * The jobs' check of a per-shop feature switch. Jobs are plain node scripts and cannot import
 * src/lib/vendor/features.ts, so the rule of effectiveFeatures() there is restated here as one
 * statement: the feature's row is enabled and not paused, so is the row of every feature it
 * depends on, and the shop is neither banned nor archived. A shop with no row has the feature off.
 * features.test.mjs holds the keys and the dependencies equal to that file.
 *
 * db is anything with query(sql, params) → { rows }: a pg client or pool in a script.
 */

/** The feature keys a job may check. Each must be a key in src/lib/vendor/features.ts. */
export const JOB_FEATURE_KEYS = Object.freeze(['daraz.clone', 'daraz.publish'])

/**
 * What each of those keys depends on (dependsOn in src/lib/vendor/features.ts), with an entry for
 * every feature named as a dependency too, so a chain can be followed to its end.
 */
export const JOB_FEATURE_DEPENDS_ON = Object.freeze({
  'daraz.clone': null,
  'daraz.publish': 'products.edit',
  'products.edit': null,
})

/** The key a job checks, then every feature it depends on: all of them must be on. */
export function neededKeys(key) {
  if (!JOB_FEATURE_KEYS.includes(key)) throw new Error(`neededKeys: ${String(key)} is not a feature key a job checks`)
  const keys = []
  for (let at = key; at; at = JOB_FEATURE_DEPENDS_ON[at]) {
    if (!Object.hasOwn(JOB_FEATURE_DEPENDS_ON, at) || keys.includes(at)) throw new Error(`neededKeys: the dependencies of ${key} cannot be followed`)
    keys.push(at)
  }
  return keys
}

// $2 is the list from neededKeys(). (shop_id, key) is unique, so the count of usable rows among
// those keys equals the length of the list exactly when every one of them is usable.
const FEATURE_ON_SQL = `
  SELECT 1
    FROM shops s
   WHERE s.id = $1
     AND s.banned_at IS NULL
     AND s.status <> 'ARCHIVED'
     AND (SELECT count(*)
            FROM shop_features f
           WHERE f.shop_id = s.id
             AND f.key = ANY($2::text[])
             AND f.enabled
             AND f.paused_reason IS NULL) = cardinality($2::text[])
   LIMIT 1`

/**
 * Whether the shop can use the feature now. Throws on a key no job checks, so a misspelt key
 * stops the job instead of reading as "off" for every shop.
 */
export async function shopFeatureOn(db, shopId, key) {
  if (!JOB_FEATURE_KEYS.includes(key)) throw new Error(`shopFeatureOn: ${String(key)} is not a feature key a job checks`)
  if (typeof shopId !== 'string' || !shopId) throw new Error('shopFeatureOn needs a shop id')
  const { rows } = await db.query(FEATURE_ON_SQL, [shopId, neededKeys(key)])
  return rows.length > 0
}
