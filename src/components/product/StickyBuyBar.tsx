'use client'

import Image from 'next/image'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { Bell, Repeat, ShoppingCart } from 'lucide-react'
import { Btn } from '@/components/market/ui'
import { formatPrice } from '@/lib/utils'
import { activeSection, type SectionTab } from '@/lib/market/product-sections'

// The bar that stays, in the Marketplace arrangement, from 1024px: the section tabs on the left
// and, once the buy box has scrolled away, a small picture, the price and the same buy buttons
// on the right. It sits in the page under the top section and sticks under the site header
// (market.css, .mk-pd-bar). Under 1024px it is not drawn: the action bar fixed to the bottom
// (ActionBar in MarketProductDetail) is the bar that stays there. Its buttons are the main ones'
// own handlers, so they do exactly the same.
//
// The Classic page has its own StickyBuyBar in BuyBlock.tsx; this one is the Marketplace's.

export type BarAction =
  | { kind: 'buy'; onAdd: () => void; onBuyNow: () => void }
  | { kind: 'plan' }
  | { kind: 'notify' }
  | { kind: 'none' }

export default function MarketStickyBar({ tabs, image, name, price, was, action, buyEnd }: {
  tabs: SectionTab[]
  image: string | undefined
  name: string
  price: number
  was: number
  action: BarAction
  /** A mark just under the buy box: once it has gone above the bar, the buy side shows. */
  buyEnd: RefObject<HTMLElement | null>
}) {
  const bar = useRef<HTMLDivElement>(null)
  const [past, setPast] = useState(false)
  const [active, setActive] = useState<string | null>(tabs[0]?.id ?? null)

  // The buy side: shown while the mark under the buy box is above the top of the screen.
  useEffect(() => {
    const el = buyEnd.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(([e]) => setPast(!e.isIntersecting && e.boundingClientRect.top < 0))
    io.observe(el)
    return () => io.disconnect()
  }, [buyEnd])

  // The tab of the section under the bar, worked out on scroll at most once a frame.
  const ids = tabs.map(t => t.id).join(' ')
  useEffect(() => {
    let frame = 0
    function measure() {
      frame = 0
      const line = (bar.current?.getBoundingClientRect().bottom ?? 0) + 32
      const tops = ids.split(' ').flatMap(id => {
        const el = document.getElementById(id)
        return el ? [{ id, top: el.getBoundingClientRect().top }] : []
      })
      setActive(prev => activeSection(tops, line, prev))
    }
    function onScroll() { if (!frame) frame = requestAnimationFrame(measure) }
    measure()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => { window.removeEventListener('scroll', onScroll); if (frame) cancelAnimationFrame(frame) }
  }, [ids])

  return (
    <div ref={bar} className="mk-pd-bar">
      <div className="mk-wrap"><div className="mk-pd-bar-in">
        <nav aria-label="Sections of this page" className="mk-pd-tabs">
          {tabs.map(t => (
            <a key={t.id} href={`#${t.id}`} aria-current={active === t.id ? 'true' : undefined}
              onClick={() => setActive(t.id)}>{t.label}</a>
          ))}
        </nav>
        {action.kind !== 'none' && (
          <div className={past ? 'mk-pd-barbuy' : 'mk-pd-barbuy mk-pd-barbuy-off'} inert={!past}>
            {image && <span className="mk-pd-barpic"><Image src={image} alt="" fill sizes="40px" className="mk-pd-img" /></span>}
            <p className="mk-pd-barprice">
              <span className="mk-sr">{name}, </span>
              <b>{formatPrice(price)}</b>
              {was > price && <s><span className="mk-sr">Regular price </span>{formatPrice(was)}</s>}
            </p>
            {action.kind === 'buy' ? (
              <>
                <Btn variant="primary" onClick={action.onAdd} icon={<ShoppingCart size={18} />}>Add to cart</Btn>
                <Btn variant="secondary" className="mk-pd-buynow" onClick={action.onBuyNow}>Buy now</Btn>
              </>
            ) : action.kind === 'plan' ? (
              <Btn href="#mk-pd-plan" variant="primary" icon={<Repeat size={18} />}>See the plan</Btn>
            ) : (
              <Btn href="#mk-pd-restock" variant="primary" icon={<Bell size={18} />}>Get notified</Btn>
            )}
          </div>
        )}
      </div></div>
    </div>
  )
}
