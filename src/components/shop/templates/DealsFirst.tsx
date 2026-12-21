import type { TemplateProps } from '@/components/shop/StoreFront'
import type { StoreBlock } from '@/lib/catalog/shop-look'

// Deals first: "On sale now" (only when something is), "New from this shop", then every product
// under "All products" with the tools, chips, grid and pages. On a filtered page there are no
// sections, so the heading is left out and the body is the plain arrangement. Draws Market until
// Market has its own file: its lead is the sections storeBlocks gives (best, deals, categories, new).

const LEAD: StoreBlock[] = ['best', 'deals', 'categories', 'new']

export default function DealsFirst({ blocks, part }: TemplateProps) {
  if (!blocks.some(b => LEAD.includes(b))) return <div className="mk-wrap mk-sf-body">{blocks.map(part)}</div>
  const rest = blocks.filter(b => !LEAD.includes(b))
  return (
    <div className="mk-wrap mk-sf-body">
      {blocks.filter(b => LEAD.includes(b)).map(part)}
      <section className="mk-sf-sec" aria-labelledby="sf-all-h">
        <h2 id="sf-all-h" className="mk-sec-title mk-sf-all-h">All products</h2>
        {rest.map(part)}
      </section>
    </div>
  )
}
