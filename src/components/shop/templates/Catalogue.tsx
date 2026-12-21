import type { TemplateProps } from '@/components/shop/StoreFront'

// Catalogue: no cover, quick to scan. The category rail beside the list from 1024px (the chips
// stand in for it below that); rows under 1024px and a dense grid from 1024px. On a filtered page
// there is no rail, and the body is the plain arrangement. Draws Editorial (whose rail is on every
// page) until Editorial has its own file.

export default function Catalogue({ blocks, part }: TemplateProps) {
  if (!blocks.includes('rail')) return <div className="mk-wrap mk-sf-body">{blocks.map(part)}</div>
  return (
    <div className="mk-wrap mk-sf-body mk-sf-cat">
      {part('rail')}
      <div className="mk-sf-cat-main">{blocks.filter(b => b !== 'rail').map(part)}</div>
    </div>
  )
}
