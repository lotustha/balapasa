import type { TemplateProps } from '@/components/shop/StoreFront'
import type { StoreBlock } from '@/lib/catalog/shop-look'
import { STORE_ANCHORS } from '@/lib/catalog/store-page'

// What the four designs share: which body blocks are sections, and the "All products" group
// (the sort, the category chips, the grid and its pages) that ends every page. The group is the
// place the "All products" tab and every "See all" go to. It has its heading only under
// sections; on a filtered page it is the page's whole body and the count line says what it holds.

export const SECTIONS: readonly StoreBlock[] = ['best', 'deals', 'categories', 'new']

export const isSection = (b: StoreBlock) => SECTIONS.includes(b)

export default function AllProducts({ blocks, part, titled }: TemplateProps & { titled: boolean }) {
  if (blocks.length === 0) return null
  const lead = titled && blocks[0] === 'tools'
  return (
    <section id={STORE_ANCHORS.all} className="mk-sf-allsec" {...(titled ? { 'aria-labelledby': 'sf-all-h' } : { 'aria-label': 'All products' })}>
      {titled && (
        <div className="mk-sf-allhead">
          <h2 id="sf-all-h" className="mk-sec-title mk-sf-all-h">All products</h2>
          {/* The sort menu sits at the heading's right when it leads the group. */}
          {lead && part('tools')}
        </div>
      )}
      {(lead ? blocks.slice(1) : blocks).map(part)}
    </section>
  )
}
