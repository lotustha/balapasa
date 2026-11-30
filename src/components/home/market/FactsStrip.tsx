import Link from 'next/link'
import { Banknote, MapPin, Truck } from 'lucide-react'
import type { HomeFact } from '@/lib/catalog/home-market-rules'

// Up to three plain facts, each from a setting: how to pay (the methods that are on), free
// delivery over the amount the admin set (left out when none is set), and tracking an order.
// No promise the store has not configured.

const ICONS = { pay: Banknote, free: Truck, track: MapPin } as const

export default function FactsStrip({ facts }: { facts: HomeFact[] }) {
  if (facts.length === 0) return null
  return (
    <section className="mk-wrap mk-home-sec" aria-label="Paying and delivery">
      <ul className="mk-facts">
        {facts.map(f => {
          const Icon = ICONS[f.kind]
          return (
            <li key={f.kind}>
              <Icon size={20} aria-hidden="true" />
              {f.kind === 'track'
                ? <span><Link href="/track-order" prefetch={false}>{f.text}</Link> at any time</span>
                : <span>{f.text}</span>}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
