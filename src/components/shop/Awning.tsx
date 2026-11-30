import type { CSSProperties } from 'react'
import { shopAccentHex } from '@/lib/catalog/shop-look'

// The awning: stripes of a shop's colour with a scalloped (or, on sharp themes, tabbed) lower
// edge, hung over anything that is a seller's. Decoration only, so it is hidden from readers.
// Drawn by market.css (.mk-awning); it exists only in the Marketplace layout.

export default function Awning({ accent, slug, size = 'full' }: {
  accent: string | null | undefined
  slug: string
  size?: 'full' | 'thin'
}) {
  const style = { '--shop': shopAccentHex(accent, slug) } as CSSProperties
  return <div aria-hidden="true" className={size === 'thin' ? 'mk-awning mk-awning-thin' : 'mk-awning'} style={style} />
}
