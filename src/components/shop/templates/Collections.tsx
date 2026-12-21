import type { TemplateProps } from '@/components/shop/StoreFront'

// Collections: the search and sort, then one section per category (up to four, most products
// first), each led by its best-ranked product drawn larger. With fewer than two such categories,
// or on a filtered page, storeBlocks gives the plain grid instead. The collections sections are
// gone; this draws Classic's blocks in order until Classic has its own file.

export default function Collections({ blocks, part }: TemplateProps) {
  return <div className="mk-wrap mk-sf-body mk-sf-colls">{blocks.map(part)}</div>
}
