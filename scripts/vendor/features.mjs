/**
 * The jobs' check of a per-shop feature switch. Jobs are plain node scripts and cannot import
 * src/lib/vendor/features.ts, so the rule of effectiveFeatures() there is restated here as one
 * statement: the row is enabled and not paused, and the shop is neither banned nor archived.
 * A shop with no row has the feature off. features.test.mjs holds the keys equal to that file.
 *
 * db is anything with query(sql, params) → { rows }: a pg client or pool in a script.
 */

/** The feature keys a job may check. Each must be a key in src/lib/vendor/features.ts. */
export const JOB_FEATURE_KEYS = Object.freeze(['daraz.clone', 'daraz.publish'])

const FEATURE_ON_SQL = `
  SELECT 1
    FROM shop_features f
    JOIN shops s ON s.id = f.shop_id
   WHERE f.shop_id = $1
     AND f.key = $2
     AND f.enabled
     AND f.paused_reason IS NULL
     AND s.banned_at IS NULL
     AND s.status <> 'ARCHIVED'
   LIMIT 1`

/**
 * Whether the shop can use the feature now. Throws on a key no job checks, so a misspelt key
 * stops the job instead of reading as "off" for every shop.
 */
export async function shopFeatureOn(db, shopId, key) {
  if (!JOB_FEATURE_KEYS.includes(key)) throw new Error(`shopFeatureOn: ${String(key)} is not a feature key a job checks`)
  if (typeof shopId !== 'string' || !shopId) throw new Error('shopFeatureOn needs a shop id')
  const { rows } = await db.query(FEATURE_ON_SQL, [shopId, key])
  return rows.length > 0
}
