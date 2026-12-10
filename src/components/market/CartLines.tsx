'use client'

import Link from 'next/link'
import Image from 'next/image'
import { Heart, Minus, Plus, Trash2 } from 'lucide-react'
import type { CartItem } from '@/context/CartContext'
import { formatPrice } from '@/lib/utils'
import { lineKey } from '@/lib/market/cart'

// The Marketplace cart's lines: one card, a row per line. Each row has its picture, its name as a
// link, the variant on its own line, the price (and the regular price when on sale), a 44px
// quantity stepper, "Move to wishlist" and "Remove". Every action names its line by lineKey, so
// two variants of one product are two separate rows that change on their own.

export interface CartLinesProps {
  items: CartItem[]
  onQty: (key: string, qty: number) => void
  onRemove: (key: string) => void
  onWish: (item: CartItem) => void
  /** Lines whose move to the wishlist is waiting for an answer. */
  busy?: ReadonlySet<string>
  /** A line is static (no stepper, no actions): the checkout's list. */
  readOnly?: boolean
  label?: string
}

export default function CartLines({ items, onQty, onRemove, onWish, busy, readOnly, label = 'Items in your cart' }: CartLinesProps) {
  return (
    <ul className="mk-cl" aria-label={label}>
      {items.map(item => {
        const key = lineKey(item)
        const now = item.salePrice ?? item.price
        const onSale = item.salePrice != null && item.salePrice < item.price
        const waiting = busy?.has(key) ?? false
        return (
          <li key={key} className="mk-cl-line">
            {/* The picture is not a second link: the name is the line's one way to the product. */}
            <span className="mk-cl-pic">
              {item.image ? <Image src={item.image} alt="" fill sizes="72px" className="object-cover" /> : null}
            </span>
            <div className="mk-cl-b">
              <Link href={`/products/${item.slug}`} prefetch={false} className="mk-cl-name">{item.name}</Link>
              {item.variantTitle && <p className="mk-cl-var">{item.variantTitle}</p>}
              {item.offerStore && <p className="mk-cl-var">From {item.offerStore}</p>}
              <p className="mk-cl-price">
                <span className="mk-pc-now">{formatPrice(now)}</span>
                {onSale && <s className="mk-pc-was"><span className="mk-sr">was </span>{formatPrice(item.price)}</s>}
              </p>
              {readOnly ? (
                <p className="mk-cl-var">Quantity {item.quantity}</p>
              ) : (
                <div className="mk-cl-f">
                  <div className="mk-qty" role="group" aria-label={`Quantity of ${item.name}`}>
                    <button type="button" onClick={() => onQty(key, item.quantity - 1)} disabled={item.quantity <= 1}
                      aria-label="Decrease quantity">
                      <Minus size={18} aria-hidden="true" />
                    </button>
                    <output aria-live="polite">{item.quantity}</output>
                    <button type="button" onClick={() => onQty(key, item.quantity + 1)} aria-label="Increase quantity">
                      <Plus size={18} aria-hidden="true" />
                    </button>
                  </div>
                  <span className="mk-cl-act">
                    <button type="button" className="mk-ibtn" onClick={() => onWish(item)} aria-busy={waiting || undefined}
                      aria-label={`Move ${item.name} to wishlist`} title="Move to wishlist">
                      <Heart size={20} strokeWidth={1.8} aria-hidden="true" />
                    </button>
                    <button type="button" className="mk-ibtn" onClick={() => onRemove(key)}
                      aria-label={`Remove ${item.name} from cart`} title="Remove">
                      <Trash2 size={20} strokeWidth={1.8} aria-hidden="true" />
                    </button>
                  </span>
                </div>
              )}
            </div>
            <p className="mk-cl-total">
              <span className="mk-sr">Line total </span>{formatPrice(now * item.quantity)}
            </p>
          </li>
        )
      })}
    </ul>
  )
}
