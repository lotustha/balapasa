// Gives categories a picture, an icon and a colour when they have none, so category tiles in the
// site and the mobile app are not blank. Anything an admin has already set is left alone.
import { LISTED_SHOP_SQL } from './connections.mjs'

const ICONS = {
  'health-beauty': '💄', 'kitchen-dining': '🍳', 'furniture-decor': '🛋️', 'tools-diy-outdoor': '🛠️',
  'motors': '🏍️', 'laundry-cleaning': '🧺', 'home-appliances': '🔌', 'bedding-bath': '🛁',
  'stationery-craft': '✏️', 'sports-outdoors': '⚽', 'mobiles-tablets': '📱', 'fashion': '👕',
  'mother-baby': '🍼', 'bags-and-travel': '🎒', 'toys-games': '🧸', 'cameras': '📷',
  'watches-sunglasses-jewellery': '⌚', 'tv-audio-video-gaming-wearables': '📺', 'groceries': '🛒',
  'computers-laptops': '💻',
}
const DEFAULT_ICON = '🛍️'
const DEFAULT_COLOR = '#16A34A'
const PALETTE = ['#EC4899', '#F59E0B', '#8B5CF6', '#0EA5E9', '#EF4444', '#14B8A6', '#6366F1', '#F97316', '#10B981', '#D946EF']

// A category's picture comes from a product the public can see: one of a listed shop of the platform, or of
// any listed shop once other sellers' listings are live. A product with no shop is the platform's. Never a
// blacklisted product, nor one of a banned shop or seller.
const VISIBLE_PRODUCT_SQL = `${LISTED_SHOP_SQL}
            AND (p.shop_id IS NULL OR (s.status <> 'ARCHIVED' AND v.status = 'ACTIVE' AND (v.is_platform OR $2::boolean)))
            AND p.blocked_at IS NULL AND p.review_state IS NULL AND (p.shop_id IS NULL OR (s.banned_at IS NULL AND v.banned_at IS NULL))`

export async function refreshCategoryArt(db) {
  const cats = (await db.query(`SELECT id, slug, color, icon, image FROM categories ORDER BY name`)).rows
  const live = (await db.query(`SELECT value FROM app_settings WHERE key = 'VENDOR_LISTINGS_LIVE'`)).rows[0]?.value === 'true'
  let changed = 0
  for (const [i, c] of cats.entries()) {
    const set = {}
    if (!c.image) {
      // The most viewed product's first picture; the newest one when nothing has been viewed yet.
      const pick = (await db.query(
        `SELECT p.images[1] AS image FROM products p
           LEFT JOIN shops s ON s.id = p.shop_id
           LEFT JOIN vendors v ON v.id = s.vendor_id
          WHERE p.category_id = $1 AND p.is_active AND cardinality(p.images) > 0
            AND ${VISIBLE_PRODUCT_SQL}
          ORDER BY p.view_count DESC, p.created_at DESC LIMIT 1`, [c.id, live])).rows[0]
      if (pick?.image) set.image = pick.image
    }
    if (!c.icon) set.icon = ICONS[c.slug] ?? DEFAULT_ICON
    // Only recolour categories still on the default, so every tile is not the same green.
    if (c.color === DEFAULT_COLOR && cats.filter(x => x.color === DEFAULT_COLOR).length > 3) set.color = PALETTE[i % PALETTE.length]
    const keys = Object.keys(set)
    if (keys.length === 0) continue
    await db.query(`UPDATE categories SET ${keys.map((k, n) => `${k} = $${n + 2}`).join(', ')} WHERE id = $1`, [c.id, ...keys.map(k => set[k])])
    c.color = set.color ?? c.color
    changed++
  }
  return changed
}
