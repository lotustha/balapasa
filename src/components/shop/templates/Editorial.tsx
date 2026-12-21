import type { TemplateProps } from '@/components/shop/StoreFront'
import AllProducts, { isSection } from '@/components/shop/templates/AllProducts'

// Editorial (the owner's 3-editorial design): a side rail beside the body from 1024px (the
// in-shop search, the store's places with their counts, its categories with theirs), the
// sections in rows of four in the main column, then all the products. Under 1024px the rail is a
// bar at the top with the search and a sheet with the same links; the rail is the category
// filter, so the chips are not drawn.

export default function Editorial({ blocks, part }: TemplateProps) {
  const sections = blocks.filter(isSection)
  const rest = blocks.filter(b => !isSection(b) && b !== 'rail' && b !== 'chips')
  if (!blocks.includes('rail')) {
    return <div className="mk-wrap mk-sf-body"><AllProducts blocks={rest} part={part} titled={sections.length > 0} /></div>
  }
  return (
    <div className="mk-wrap mk-sf-body mk-sf-ed">
      {part('rail')}
      <div className="mk-sf-ed-main">
        {sections.map(part)}
        <AllProducts blocks={rest} part={part} titled={sections.length > 0} />
      </div>
    </div>
  )
}
