import Image from 'next/image'
import Link from 'next/link'
import type { HomeRound } from './types'

// The `categories` section, drawn under 1024px only (market.css), first, right under the search:
// the eight best-selling categories as round pictures in one row that scrolls sideways inside
// itself (all eight across from 640px). A category with no picture shows its first letter; its
// emoji icon is never used.

export default function CategoryRounds({ rounds }: { rounds: HomeRound[] }) {
  if (rounds.length === 0) return null
  return (
    <section className="mk-wrap mk-rounds-sec" aria-label="Categories">
      <ul className="mk-rounds">
        {rounds.map(c => (
          <li key={c.slug}>
            <Link href={`/products?category=${encodeURIComponent(c.slug)}`} prefetch={false} className="mk-round">
              <span className="mk-round-pic" aria-hidden="true">
                {c.picture
                  ? <Image src={c.picture} alt="" fill sizes="56px" />
                  : <span>{c.name.trim().charAt(0).toUpperCase()}</span>}
              </span>
              <span className="mk-round-name">{c.name}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
