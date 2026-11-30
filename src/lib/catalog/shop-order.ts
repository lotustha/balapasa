// The order of the shops directory and the home page's shops row. Pure and import-free.

const TIER_RANK: Record<string, number> = { NEW: 0, RISING: 1, TRUSTED: 2, TOP: 3 }

export interface ShopOrderRow { id: string; featured: boolean; tier: string; createdAt: Date }

/**
 * The ids in list order: featured first (unless `featuredFirst` is false), then the higher
 * tier, then more followers, then the older shop, then id. `followers` holds the counted
 * followers only (see followerCounts in shops.ts): a follow from an account anyone can
 * register by script is not among them, so it cannot move a shop up.
 */
export function shopListOrder(
  rows: ShopOrderRow[],
  followers: Record<string, number>,
  opts: { featuredFirst?: boolean } = {},
): string[] {
  const featuredFirst = opts.featuredFirst !== false
  return [...rows]
    .sort((a, b) => {
      if (featuredFirst && a.featured !== b.featured) return a.featured ? -1 : 1
      const tier = (TIER_RANK[b.tier] ?? 0) - (TIER_RANK[a.tier] ?? 0)
      if (tier) return tier
      const liked = (followers[b.id] ?? 0) - (followers[a.id] ?? 0)
      if (liked) return liked
      const older = a.createdAt.getTime() - b.createdAt.getTime()
      if (older) return older
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
    })
    .map(r => r.id)
}
