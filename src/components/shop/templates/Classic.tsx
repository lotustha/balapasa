import type { TemplateProps } from '@/components/shop/StoreFront'
import AllProducts, { isSection } from '@/components/shop/templates/AllProducts'

// Classic (the owner's 1-home design): under the cover and the shop's details, a row of best
// sellers, the deals band on a light tint of the shop's colour, small category tiles in rows of
// four, New in store, then all the products.

export default function Classic({ blocks, part }: TemplateProps) {
  const sections = blocks.filter(isSection)
  return (
    <div className="mk-wrap mk-sf-body mk-sf-classic">
      {sections.map(part)}
      <AllProducts blocks={blocks.filter(b => !isSection(b))} part={part} titled={sections.length > 0} />
    </div>
  )
}
