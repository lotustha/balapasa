'use client'

import Link from 'next/link'
import { ShoppingCart } from 'lucide-react'
import Countdown from '@/components/market/Countdown'
import { AddButton, CardPicture, CardPrice, CardRating, WishButton, useCardActions, type MarketCardProps } from '@/components/market/MarketCard'
import { hasTimer } from '@/lib/market/time'

// The wide card of a store page's deals band (Modern's and Market's first two deals): the
// picture on the left, the name, price, timer and rating on the right, the wishlist and add
// buttons at the foot. The same rules and actions as the product card (useCardActions), so the
// cart, the wishlist, a sale's end, a closed shop and the previews behave as on every card.
// `labelled` draws the add button with its words ("Add to cart"), as Market's design does.

export default function DealCard({ product: p, priority = false, linkBase, viewOnly = false, labelled = false }:
  Pick<MarketCardProps, 'product' | 'priority' | 'linkBase' | 'viewOnly'> & { labelled?: boolean }) {
  const card = useCardActions(p, linkBase, viewOnly)
  const soldOut = card.badge?.kind === 'out'

  return (
    <article className={soldOut ? 'mk-sf-deal mk-pc-sold' : 'mk-sf-deal'} data-mk-card="deal">
      <div className="mk-sf-deal-pic">
        <CardPicture p={p} href={card.href} priority={priority} sizes="(max-width:640px) 120px, 160px" />
        {card.badge && (card.badge.kind === 'off' || card.badge.kind === 'new') && (
          <span className={`mk-pc-badge mk-pc-badge-${card.badge.kind}`}>{card.badge.text}</span>
        )}
      </div>
      <div className="mk-sf-deal-b">
        <Link href={card.href} prefetch={false} className="mk-pc-name"><span>{p.name}</span></Link>
        <CardPrice price={card.price} />
        {hasTimer(p.saleEndsAt) && <div className="mk-pc-timer"><Countdown endsAt={p.saleEndsAt as string} onEnd={card.onEnd} /></div>}
        <div className="mk-sf-deal-f">
          <CardRating p={p} />
          <div className="mk-pl-act">
            {soldOut && <span className="mk-pc-note">Sold out</span>}
            {!card.preview && <WishButton name={p.name} saved={card.saved} onPress={card.toggleSaved} className="mk-pc-wish mk-pc-wish-row" />}
            {card.addable && (labelled ? (
              <button type="button" className="mk-btn mk-btn-pri mk-sf-deal-add" onClick={card.add}>
                <ShoppingCart size={16} aria-hidden="true" /> Add to cart<span className="mk-sr"> {p.name}</span>
              </button>
            ) : (
              <AddButton name={p.name} onPress={card.add} className="mk-pc-add mk-pc-add-row" />
            ))}
          </div>
        </div>
      </div>
    </article>
  )
}
