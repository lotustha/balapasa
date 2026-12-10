'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, ImageOff, Pause, Play } from 'lucide-react'
import { formatPrice } from '@/lib/utils'
import { shownPrice } from '@/lib/market/card'
import { productHref } from '@/lib/catalog/shop-face'
import type { SpotlightSlide } from './types'

// The spotlight banner at the top of the Marketplace home page (spec 2026-12-10). Welcome draws
// it twice, and CSS shows one per width so a cached page serves every width without a shift:
//   wide (from 1024px): one slide at a time, rotating every 6 s; paused while the pointer is over
//     it, focus is inside it, the shopper pressed pause, or reduced motion is asked for;
//   phone (under 1024px): a row of slides swiped with scroll-snap, never moving on its own.
// One slide: no dots, arrows or rotation.

const ROTATE_MS = 6000
// The panel colour of a product slide, by its place: consecutive slides look different.
const TONES = ['mk-spot-t0', 'mk-spot-t1', 'mk-spot-t2'] as const

function ProductSlide({ slide, first }: { slide: Extract<SpotlightSlide, { kind: 'product' }>; first: boolean }) {
  const p = slide.product
  // Set when the sale's end passes while the page is open: the price is then the regular one.
  const [ended, setEnded] = useState(false)
  useEffect(() => {
    if (!p.saleEndsAt) return
    const ms = Date.parse(p.saleEndsAt) - Date.now()
    if (!Number.isFinite(ms)) return
    // setTimeout holds at most ~24.8 days; a later end is left to the next page build.
    if (ms > 2_147_000_000) return
    const t = setTimeout(() => setEnded(true), Math.max(0, ms))
    return () => clearTimeout(t)
  }, [p.saleEndsAt])
  const price = shownPrice({ price: p.price, salePrice: p.salePrice, saleEndsAt: p.saleEndsAt }, ended)
  const label = slide.label === 'On sale' && price.was === null ? 'Featured' : slide.label
  return (
    <Link href={productHref(undefined, p.slug)} prefetch={false} className="mk-spot-prod">
      <span className="mk-spot-t">
        <span className="mk-spot-eyebrow">{label}</span>
        <span className="mk-spot-name">{p.name}</span>
        <span className="mk-pc-price">
          <span className="mk-pc-now">{formatPrice(price.price)}</span>
          {price.was !== null && <s className="mk-pc-was"><span className="mk-sr">was </span>{formatPrice(price.was)}</s>}
        </span>
        {price.was !== null && <span className="mk-chip mk-chip-deal">Save {formatPrice(price.was - price.price)}</span>}
        {p.shop && <span className="mk-spot-shop">by {p.shop.name}</span>}
        <span className="mk-btn mk-btn-pri mk-spot-cta" aria-hidden="true">Shop now</span>
      </span>
      <span className="mk-spot-pic">
        {p.images[0] ? (
          <Image src={p.images[0]} alt="" fill sizes="(max-width:1023px) 40vw, 320px" className="mk-pc-img" priority={first} />
        ) : (
          <span className="mk-pc-ph" aria-hidden="true"><ImageOff /></span>
        )}
      </span>
    </Link>
  )
}

function CustomSlide({ slide }: { slide: Extract<SpotlightSlide, { kind: 'custom' }> }) {
  const external = /^https?:\/\//i.test(slide.href)
  const img = (
    // Admin-chosen pictures are not on the next/image allow-list (as the popup's).
    // eslint-disable-next-line @next/next/no-img-element
    <img src={slide.image} alt={slide.alt} className="mk-spot-img" />
  )
  return external
    ? <a href={slide.href} className="mk-spot-custom">{img}</a>
    : <Link href={slide.href} prefetch={false} className="mk-spot-custom">{img}</Link>
}

function Slide({ slide, index }: { slide: SpotlightSlide; index: number }) {
  return slide.kind === 'custom'
    ? <CustomSlide slide={slide} />
    : <ProductSlide slide={slide} first={index === 0} />
}

export default function Spotlight({ slides, variant }: { slides: SpotlightSlide[]; variant: 'wide' | 'phone' }) {
  const count = slides.length
  const many = count > 1
  const [index, setIndex] = useState(0)
  const [hold, setHold] = useState(false)      // pointer over it or focus inside it
  const [paused, setPaused] = useState(false)  // the pause button
  const [reduced, setReduced] = useState(false)
  const track = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const read = () => setReduced(mq.matches)
    read()
    mq.addEventListener('change', read)
    return () => mq.removeEventListener('change', read)
  }, [])

  const go = useCallback((n: number) => setIndex(((n % count) + count) % count), [count])

  // Wide: rotate while nothing holds it.
  const rotating = variant === 'wide' && many && !hold && !paused && !reduced
  useEffect(() => {
    if (!rotating) return
    const t = setInterval(() => setIndex(i => (i + 1) % count), ROTATE_MS)
    return () => clearInterval(t)
  }, [rotating, count])

  // Phone: the dots follow the slide in view.
  useEffect(() => {
    if (variant !== 'phone' || !many || !track.current) return
    const items = Array.from(track.current.children) as HTMLElement[]
    const io = new IntersectionObserver(entries => {
      for (const e of entries) if (e.isIntersecting) setIndex(items.indexOf(e.target as HTMLElement))
    }, { root: track.current, threshold: 0.6 })
    items.forEach(el => io.observe(el))
    return () => io.disconnect()
  }, [variant, many])

  const toSlide = (n: number) => {
    if (variant === 'phone') {
      const el = track.current?.children[n] as HTMLElement | undefined
      el?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'nearest', inline: 'start' })
    }
    go(n)
  }

  if (count === 0) return null

  const tone = (i: number) => (slides[i].kind === 'product' ? TONES[i % TONES.length] : '')

  return (
    <section
      className={`mk-spot mk-spot-${variant}`}
      aria-roledescription="carousel"
      aria-label="Spotlight"
      onMouseEnter={() => setHold(true)}
      onMouseLeave={() => setHold(false)}
      onFocus={() => setHold(true)}
      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHold(false) }}
    >
      <div ref={track} className="mk-spot-track" aria-live={rotating ? 'off' : 'polite'}>
        {slides.map((s, i) => (
          <div
            key={s.kind === 'custom' ? `c${i}` : s.product.id}
            role="group"
            aria-roledescription="slide"
            aria-label={`${i + 1} of ${count}`}
            className={`mk-spot-slide ${tone(i)}`}
            hidden={variant === 'wide' && i !== index}
          >
            <Slide slide={s} index={i} />
          </div>
        ))}
      </div>
      {many && (
        <div className="mk-spot-ctl">
          {variant === 'wide' && (
            <>
              <button type="button" className="mk-spot-btn" onClick={() => setPaused(p => !p)}
                aria-label={paused ? 'Play the slides' : 'Pause the slides'}>
                {paused ? <Play size={16} aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />}
              </button>
              <button type="button" className="mk-spot-btn" onClick={() => go(index - 1)} aria-label="Previous slide">
                <ChevronLeft size={18} aria-hidden="true" />
              </button>
            </>
          )}
          <div className="mk-spot-dots">
            {slides.map((_, i) => (
              <button key={i} type="button" className="mk-spot-dot" aria-label={`Show slide ${i + 1}`}
                aria-current={i === index ? 'true' : undefined} onClick={() => toSlide(i)} />
            ))}
          </div>
          {variant === 'wide' && (
            <button type="button" className="mk-spot-btn" onClick={() => go(index + 1)} aria-label="Next slide">
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
    </section>
  )
}
