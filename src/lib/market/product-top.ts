// The Marketplace product page's top section rules, with no imports (product-top.test.mjs).

/** The longest tag shown as a feature; anything longer reads as a sentence and is left out. */
const TAG_MAX = 28

/**
 * The short feature tags under the buy buttons: the product's own tags, never invented. Internal
 * tags (starting with "_"), blanks, repeats and long ones are left out; at most three.
 */
export function featureTags(tags: readonly string[] | null | undefined): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of tags ?? []) {
    const tag = raw.trim()
    if (!tag || tag.startsWith('_') || tag.length > TAG_MAX) continue
    const key = tag.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(tag)
    if (out.length === 3) break
  }
  return out
}

/** "2 / 5" on the gallery; null when there is only one thing to show. */
export function mediaCounter(at: number, total: number): string | null {
  return total > 1 ? `${at} / ${total}` : null
}

/** What the buyer saves against the regular price; 0 when nothing. */
export function savedAmount(original: number, paid: number): number {
  return original > paid ? Math.round((original - paid) * 100) / 100 : 0
}
