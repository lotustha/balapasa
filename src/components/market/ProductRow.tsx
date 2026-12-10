'use client'

import ShopLine from '@/components/shop/ShopLine'
import Countdown from '@/components/market/Countdown'
import { hasTimer } from '@/lib/market/time'
import Link from 'next/link'
import { AddButton, CardPicture, CardPrice, CardRating, WishButton, useCardActions, type MarketCardProps } from '@/components/market/MarketCard'

// The product card's row form: the picture, 88px, on the left and the card's content on the
// right. Used by the Catalogue store template under 1024px. Same rules and actions as the card
// (useCardActions). The share off or "New" sits on the picture; "Sold out" is a word in the foot,
// where the add button would be.

export default function ProductRow({ product: p, priority = false, linkBase, noShop = false, sponsored: marked = false, viewOnly = false }: Omit<MarketCardProps, 'rank'>) {
  const sponsored = marked || p.sponsored === true
  const card = useCardActions(p, linkBase, viewOnly)
  const soldOut = card.badge?.kind === 'out'
  const showShop = !noShop && p.shop

  return (
    <article className={soldOut ? 'mk-pl mk-pc-sold' : 'mk-pl'} data-mk-card="row">
      <div className="mk-pl-pic">
        <CardPicture p={p} href={card.href} priority={priority} sizes="88px" />
        {card.badge && (card.badge.kind === 'off' || card.badge.kind === 'new') && (
          <span className={`mk-pc-badge mk-pc-badge-${card.badge.kind}`}>{card.badge.text}</span>
        )}
      </div>
      <div className="mk-pl-b">
        {sponsored && <span className="mk-pc-sp">Sponsored</span>}
        <Link href={card.href} prefetch={false} className="mk-pc-name" {...(sponsored ? { rel: 'sponsored' } : {})}><span>{p.name}</span></Link>
        <CardPrice price={card.price} />
        {hasTimer(p.saleEndsAt) && <div className="mk-pc-timer"><Countdown endsAt={p.saleEndsAt as string} onEnd={card.onEnd} /></div>}
        <div className="mk-pl-f">
          <CardRating p={p} />
          <div className="mk-pl-act">
            {soldOut && <span className="mk-pc-note">Sold out</span>}
            {!card.preview && <WishButton name={p.name} saved={card.saved} onPress={card.toggleSaved} className="mk-pc-wish mk-pc-wish-row" />}
            {card.addable && <AddButton name={p.name} onPress={card.add} className="mk-pc-add mk-pc-add-row" />}
          </div>
        </div>
        {showShop && <ShopLine name={p.shop!.name} shop={p.shop!} linkBase={linkBase} />}
      </div>
    </article>
  )
}
