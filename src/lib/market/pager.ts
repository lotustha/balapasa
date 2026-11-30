// Which page links a pager shows: the first, the last, the current page and its neighbours, with
// a gap where pages are left out. Always seven places or fewer, so it fits at 360px.

export type PagerItem = number | 'gap'

export function pagerItems(page: number, pages: number): PagerItem[] {
  const total = Math.max(0, Math.floor(Number.isFinite(pages) ? pages : 0))
  if (total <= 1) return []
  const at = Math.min(total, Math.max(1, Math.floor(Number.isFinite(page) ? page : 1)))
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)
  if (total <= 7) return range(1, total)
  if (at <= 4) return [...range(1, 5), 'gap', total]
  if (at >= total - 3) return [1, 'gap', ...range(total - 4, total)]
  return [1, 'gap', at - 1, at, at + 1, 'gap', total]
}
