// The Marketplace product page's lower sections: the tabs of the bar that stays, the reviews
// card's numbers and the active tab. No imports (product-sections.test.mjs).

export interface SectionTab { id: string; label: string }

/** The bar's tabs, each pointing at its section's id; a section with nothing in it has no tab. */
export function sectionTabs({ description, specs, reviews, faq }: {
  description: boolean
  specs: boolean
  reviews: number
  faq: boolean
}): SectionTab[] {
  const tabs: SectionTab[] = []
  if (description) tabs.push({ id: 'mk-pd-desc', label: 'Description' })
  if (specs) tabs.push({ id: 'mk-pd-spec', label: 'Specifications' })
  tabs.push({ id: 'reviews', label: reviews > 0 ? `Reviews (${reviews})` : 'Reviews' })
  if (faq) tabs.push({ id: 'mk-pd-faq', label: 'Common questions' })
  return tabs
}

/** Whether a description has anything to read or see: words, or a picture. */
export function hasDescription(html: string | null | undefined): boolean {
  if (!html) return false
  if (/<img\b/i.test(html)) return true
  return html.replace(/<[^>]*>/g, '').replace(/&nbsp;|&#160;/gi, ' ').trim().length > 0
}

/**
 * The count and average the page shows: the stored ones, unless the reviews listed on the page
 * are more (the stored count can lag them), then worked out from those, to one decimal.
 */
export function reviewSummary(rating: number, reviewCount: number, ratings: readonly number[]): { count: number; average: number } {
  if (reviewCount > 0 && reviewCount >= ratings.length) return { count: reviewCount, average: rating }
  if (ratings.length === 0) return { count: 0, average: 0 }
  const sum = ratings.reduce((a, b) => a + b, 0)
  return { count: ratings.length, average: Math.round((sum / ratings.length) * 10) / 10 }
}

/** A row per star from five down, with its count and whole percent; nothing without reviews. */
export function starBreakdown(ratings: readonly number[]): Array<{ stars: number; count: number; pct: number }> {
  if (ratings.length === 0) return []
  return [5, 4, 3, 2, 1].map(stars => {
    const count = ratings.filter(r => r === stars).length
    return { stars, count, pct: Math.round((count / ratings.length) * 100) }
  })
}

/** A filter chip's words: "All", or "5 star". */
export function starChipLabel(stars: number): string {
  return stars === 0 ? 'All' : `${stars} star`
}

/** "Show 5 more reviews" while some are hidden, else null. */
export function moreReviewsLabel(total: number, shown: number): string | null {
  const more = total - shown
  if (more <= 0) return null
  return `Show ${more} more ${more === 1 ? 'review' : 'reviews'}`
}

/**
 * The tab to mark: the section whose top is the lowest one at or above the line under the bar.
 * Cards side by side start at the same height; the first of them wins.
 */
export function activeSection(tops: ReadonlyArray<{ id: string; top: number }>, line: number): string | null {
  if (tops.length === 0) return null
  let at = tops[0].id
  let best = -Infinity
  for (const t of tops) if (t.top <= line && t.top > best) { at = t.id; best = t.top }
  return at
}
