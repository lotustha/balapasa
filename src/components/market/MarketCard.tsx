'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { Heart, ImageOff, ShoppingCart, Star } from 'lucide-react'
import { useCart } from '@/context/CartContext'
import { formatPrice } from '@/lib/utils'
import type { CardProduct } from '@/lib/catalog/public-product'
import { productHref } from '@/lib/catalog/shop-face'
import { PENDING_KEY, rememberAction, takeAction } from '@/lib/catalog/pending-action'
import { cardBadge, canAdd, heldPrice, shownPrice } from '@/lib/market/card'
import { hasTimer } from '@/lib/market/time'
import { isSaved, knownSignedIn, retain, savedIds, setSaved, subscribe } from '@/lib/wishlist-client'
import { useToast } from '@/components/market/Toast'
import Countdown from '@/components/market/Countdown'
import ShopLine from '@/components/shop/ShopLine'

// The Marketplace product card (the spec's "Product card"). An article: the picture and the name
// are links to the product; the wishlist and add buttons sit beside them, never inside a link.
// What the server renders and what the browser renders first are the same: whether the card has
// a timer line is decided from `saleEndsAt` alone, the price is the one the server sent, and which
// products are saved is read only after mount. Loaded only in the Marketplace layout (ProductCard
// imports it with next/dynamic), so Classic visitors never download it.

export interface MarketCardProps {
  product: CardProduct
  priority?: boolean
  /** Keeps the links inside the admin preview, where nothing can be ordered or saved. */
  linkBase?: string
  /** 1 to 5 in the trending row: replaces the badge. */
  rank?: number
  /** On a shop's own page the shop line is left out. */
  noShop?: boolean
  /** A card piece 4 marks as paid for. */
  sponsored?: boolean
  /** The seller's preview of their store page: no add and no wishlist action, links unchanged. */
  viewOnly?: boolean
}

function storage(): Storage | null {
  try { return window.sessionStorage } catch { return null }
}

const noop = () => () => {}

/** The card's state and actions, shared by the card and its row form (ProductRow). */
export function useCardActions(p: CardProduct, linkBase: string | undefined, viewOnly = false) {
  const { addItem } = useCart()
  const toast = useToast()
  // Set only by the card's timer reaching zero, from an effect: never from a clock in a render.
  const [ended, setEnded] = useState(false)
  const preview = Boolean(linkBase) || viewOnly
  // false on the server and on the first render in the browser; the read below fills it.
  const saved = useSyncExternalStore(preview ? noop : subscribe, () => !preview && isSaved(p.id), () => false)

  useEffect(() => {
    if (preview) return
    let live = true
    const release = retain()
    ;(async () => {
      await savedIds()
      if (!live) return
      // Back from signing in: the save that was asked for on this product is done once.
      const store = storage()
      if (!store || knownSignedIn() !== true) return
      try { if (!store.getItem(PENDING_KEY)) return } catch { return }
      const pending = takeAction(store, a => a.type === 'save' && a.productId === p.id)
      if (!pending) return
      const result = isSaved(p.id) ? 'ok' : await setSaved(p.id, true)
      if (result === 'ok') toast.show('Saved to your wishlist')
      else toast.show('Could not save this product. Press the heart to try again.')
    })()
    return () => { live = false; release() }
    // Once per product; `toast` is stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.id, preview])

  async function toggleSaved() {
    const on = !isSaved(p.id)
    // Known to be signed out: no request, and no heart filled for a moment and emptied again.
    const result = knownSignedIn() === false ? 'signed-out' : await setSaved(p.id, on)
    if (result === 'ok') {
      // A removal can be taken back from the note (the wishlist page shows the product again).
      if (on) toast.show('Saved to your wishlist')
      else toast.show('Removed from your wishlist', { label: 'Undo', onClick: () => { void setSaved(p.id, true) } })
      return
    }
    if (result === 'failed') {
      toast.show('Could not update your wishlist. Try again.')
      return
    }
    // Signed out: offer to sign in, and finish the save on the way back to this page.
    const path = window.location.pathname + window.location.search
    toast.show('Sign in to save products', {
      label: 'Sign in',
      href: `/login?returnTo=${encodeURIComponent(path)}`,
      onClick: () => {
        const store = storage()
        if (store) rememberAction(store, { type: 'save', productId: p.id, path })
      },
    })
  }

  function add() {
    // What today's quick add does (the product itself, with no option chosen), without opening
    // the drawer: the note says it happened and leads to the cart.
    addItem({ id: p.id, name: p.name, price: p.price, salePrice: p.salePrice, image: p.images[0] ?? '/placeholder.jpg', slug: p.slug }, 1, { silent: true })
    toast.show('Added to cart', { label: 'View cart', href: '/cart' })
  }

  // After the timer ends the old price's room is kept, so the card does not shrink.
  const price = { ...shownPrice(p, ended), hold: heldPrice(p, ended) }
  const badge = cardBadge({ ...p, salePrice: ended ? null : p.salePrice }, undefined)
  return {
    href: productHref(linkBase, p.slug),
    preview,
    saved,
    ended,
    onEnd: () => setEnded(true),
    toggleSaved,
    add,
    addable: !preview && canAdd(p),
    price,
    badge,
  }
}

/** The picture, or a quiet placeholder that carries the product's name. */
export function CardPicture({ p, href, sizes, priority }: { p: CardProduct; href: string; sizes: string; priority?: boolean }) {
  const src = p.images[0]
  return (
    <Link href={href} prefetch={false} tabIndex={-1} className="mk-pc-media" {...(src ? {} : { 'aria-label': p.name })} {...(p.sponsored ? { rel: 'sponsored' } : {})}>
      {src ? (
        <Image src={src} alt={p.name} fill sizes={sizes} priority={priority} className="mk-pc-img" />
      ) : (
        <span className="mk-pc-ph" data-mk-no-picture="">
          <ImageOff aria-hidden="true" />
        </span>
      )}
    </Link>
  )
}

export function CardPrice({ price }: { price: { price: number; was: number | null; hold?: number | null } }) {
  return (
    <p className="mk-pc-price">
      <span className="mk-pc-now">{formatPrice(price.price)}</span>
      {price.was !== null && <s className="mk-pc-was"><span className="mk-sr">was </span>{formatPrice(price.was)}</s>}
      {price.was === null && typeof price.hold === 'number' && <s className="mk-pc-was mk-pc-held" aria-hidden="true">{formatPrice(price.hold)}</s>}
    </p>
  )
}

export function CardRating({ p }: { p: CardProduct }) {
  return (
    <p className="mk-pc-rate">
      {p.reviewCount > 0 ? (
        <>
          <Star size={14} aria-hidden="true" />
          <b aria-hidden="true">{p.rating.toFixed(1)}</b>
          <span aria-hidden="true">({p.reviewCount})</span>
          <span className="mk-sr">Rated {p.rating.toFixed(1)} out of 5 from {p.reviewCount} {p.reviewCount === 1 ? 'review' : 'reviews'}</span>
        </>
      ) : (
        <span>No reviews yet</span>
      )}
    </p>
  )
}

export function WishButton({ name, saved, onPress, className }: { name: string; saved: boolean; onPress: () => void; className: string }) {
  return (
    <button type="button" className={className} aria-pressed={saved} aria-label={`Save ${name} to wishlist`} onClick={onPress}>
      <span><Heart size={16} aria-hidden="true" /></span>
    </button>
  )
}

export function AddButton({ name, onPress, className }: { name: string; onPress: () => void; className: string }) {
  return (
    <button type="button" className={className} aria-label={`Add ${name} to cart`} onClick={onPress}>
      <span className="mk-fill"><ShoppingCart size={18} aria-hidden="true" /></span>
    </button>
  )
}

export default function MarketCard({ product: p, priority = false, linkBase, rank, noShop = false, sponsored: marked = false, viewOnly = false }: MarketCardProps) {
  // A card the server marked as a paid position, or one the caller marks.
  const sponsored = marked || p.sponsored === true
  const card = useCardActions(p, linkBase, viewOnly)
  const badge = rank !== undefined ? cardBadge(p, rank) ?? card.badge : card.badge
  const soldOut = card.badge?.kind === 'out'
  const showShop = !noShop && p.shop

  return (
    <article className={soldOut ? 'mk-pc mk-pc-sold' : 'mk-pc'} data-mk-card="">
      <div className="mk-pc-top">
        <CardPicture p={p} href={card.href} priority={priority}
          sizes="(max-width:640px) 50vw, (max-width:1024px) 33vw, (max-width:1280px) 25vw, 20vw" />
        {badge && (badge.kind === 'rank' ? (
          <span className="mk-pc-rank"><span className="mk-sr">Rank </span>{badge.text}</span>
        ) : (
          <span className={`mk-pc-badge mk-pc-badge-${badge.kind}`}>{badge.text}</span>
        ))}
        {!card.preview && <WishButton name={p.name} saved={card.saved} onPress={card.toggleSaved} className="mk-pc-wish" />}
        {card.addable && <AddButton name={p.name} onPress={card.add} className="mk-pc-add" />}
      </div>
      <div className="mk-pc-body">
        {sponsored && <span className="mk-pc-sp">Sponsored</span>}
        <Link href={card.href} prefetch={false} className="mk-pc-name" {...(sponsored ? { rel: 'sponsored' } : {})}><span>{p.name}</span></Link>
        <CardPrice price={card.price} />
        {hasTimer(p.saleEndsAt) && <div className="mk-pc-timer"><Countdown endsAt={p.saleEndsAt as string} onEnd={card.onEnd} /></div>}
        <CardRating p={p} />
        {showShop && (
          <div className="mk-pc-foot">
            <ShopLine name={p.shop!.name} shop={p.shop!} linkBase={linkBase} />
          </div>
        )}
      </div>
    </article>
  )
}
