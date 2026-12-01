import { Home, Search, Store, Zap } from 'lucide-react'
import { Btn, Chip } from '@/components/market/ui'

// The Marketplace 404, drawn inside StorefrontFrame (header, navigation, theme). A server
// component with no hooks. The "404" is decoration; the heading says it in words. The search
// is a plain GET form to the product results, so it works before any script has loaded.
// Shops is offered only while the marketplace is on (piece 3's switch); the chips are the
// store's four biggest real categories, from the layout's own category read.

export default function NotFoundView({ categories, marketplace }: {
  categories: { slug: string; name: string }[]
  marketplace: boolean
}) {
  return (
    <div className="mk-wrap">
      <section className="mk-nf" aria-labelledby="mk-nf-h">
        <p className="mk-nf-code" aria-hidden="true">404</p>
        <h1 id="mk-nf-h" className="mk-nf-h">We cannot find that page</h1>
        <p className="mk-nf-text">
          The link may be old, or the product may have been taken down. Try a search, or start from one of these.
        </p>
        <form className="mk-nf-find" role="search" action="/products" method="get">
          <label className="mk-sr" htmlFor="mk-nf-q">Search products</label>
          <input id="mk-nf-q" className="mk-input" type="search" name="search" placeholder="Search products"
            autoComplete="off" enterKeyHint="search" />
          <Btn type="submit" variant="primary" icon={<Search size={18} strokeWidth={2} />}>Search</Btn>
        </form>
        <div className="mk-nf-links">
          <Btn href="/" prefetch={false} icon={<Home size={18} strokeWidth={2} />}>Home</Btn>
          <Btn href="/deals" prefetch={false} icon={<Zap size={18} strokeWidth={2} />}>Deals</Btn>
          {marketplace && <Btn href="/shops" prefetch={false} icon={<Store size={18} strokeWidth={2} />}>Shops</Btn>}
        </div>
        {categories.length > 0 && (
          <nav className="mk-nf-cats" aria-label="Categories">
            {categories.map(c => (
              <Chip key={c.slug} href={`/products?category=${encodeURIComponent(c.slug)}`}>{c.name}</Chip>
            ))}
          </nav>
        )}
      </section>
    </div>
  )
}
