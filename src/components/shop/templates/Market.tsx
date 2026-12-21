import type { TemplateProps } from '@/components/shop/StoreFront'
import AllProducts, { isSection } from '@/components/shop/templates/AllProducts'

// Market (the owner's 2-high-density design, for busy shops): under the compact coloured header,
// a bar of quick filters with the sort, then popular products, the deals band in the darkest shade of
// the shop's colour (two large cards with "Add to cart", then three rows), round category chips,
// New in store, then all the products. The bar stays on a filtered page, so a chosen filter can
// be taken off where it was put on.

export default function Market({ blocks, part }: TemplateProps) {
  const sections = blocks.filter(isSection)
  const bar = blocks.includes('filters')
  return (
    <div className="mk-wrap mk-sf-body mk-sf-market">
      {bar && (
        <div className="mk-sf-qbar">
          {part('filters')}
          {blocks.includes('tools') && part('tools')}
        </div>
      )}
      {sections.map(part)}
      <AllProducts blocks={blocks.filter(b => !isSection(b) && !(bar && (b === 'filters' || b === 'tools')))} part={part} titled={sections.length > 0} />
    </div>
  )
}
