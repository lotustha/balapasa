import type { TemplateProps } from '@/components/shop/StoreFront'

// Shop front: the whole shelf under the header. Tools, chips, the count and the grid, the pages.
// Also the arrangement every template falls back to on a filtered page. Draws Modern until
// Modern has its own file.

export default function Front({ blocks, part }: TemplateProps) {
  return <div className="mk-wrap mk-sf-body">{blocks.map(part)}</div>
}
