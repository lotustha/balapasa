import type { TemplateProps } from '@/components/shop/StoreFront'
import AllProducts, { isSection } from '@/components/shop/templates/AllProducts'

// Modern (the default, the owner's 4-modern design): under the shop card on its cover, rows of
// popular products, the dark deals band (two wide cards, then three), the category picture tiles in
// rows of four, New in store, then all the products with the sort, the chips and the pages.

export default function Modern({ blocks, part }: TemplateProps) {
  const sections = blocks.filter(isSection)
  return (
    <div className="mk-wrap mk-sf-body mk-sf-modern">
      {sections.map(part)}
      <AllProducts blocks={blocks.filter(b => !isSection(b))} part={part} titled={sections.length > 0} />
    </div>
  )
}
