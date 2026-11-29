'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, LogIn, Star, Store } from 'lucide-react'
import FollowButton from '@/components/shop/FollowButton'

// The shops this customer follows. A shop that is not taking orders right now is still
// listed, with a note: a follower should be able to reach it and save something for later.

interface FollowedShop {
  id: string
  name: string
  slug: string
  logo: string | null
  productCount: number
  ratingAvg: number
  ratingCount: number
  followers: number
  takingOrders: boolean
}

type Status = 'loading' | 'unauthenticated' | 'ready' | 'error'

const count = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  return (words.length > 1 ? words[0][0] + words[1][0] : name.trim().slice(0, 2)).toUpperCase()
}

/** The shop's logo, or its initials when it has none or the picture does not load. */
function ShopMark({ shop }: { shop: FollowedShop }) {
  const [broken, setBroken] = useState(false)
  const src = shop.logo && (shop.logo.startsWith('/') || /^https:\/\//i.test(shop.logo)) ? shop.logo : null
  return (
    <span className="w-12 h-12 shrink-0 rounded-2xl overflow-hidden bg-primary-bg text-primary flex items-center justify-center font-heading font-extrabold text-sm">
      {src && !broken ? (
        // A seller's logo can sit on any host, so it is not sent through the image optimizer.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" width={48} height={48} loading="lazy" referrerPolicy="no-referrer"
          className="w-full h-full object-cover" onError={() => setBroken(true)} />
      ) : (
        <span aria-hidden="true">{initials(shop.name)}</span>
      )}
    </span>
  )
}

export default function FollowingPage() {
  const [status, setStatus] = useState<Status>('loading')
  const [shops, setShops] = useState<FollowedShop[]>([])
  const [storePages, setStorePages] = useState(false)
  // Shops unfollowed on this visit stay in the list until the page is left, so a slip can be undone.
  const [left, setLeft] = useState<Record<string, boolean>>({})

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const res = await fetch('/api/follows', { cache: 'no-store' })
        if (!active) return
        if (res.status === 401) { setStatus('unauthenticated'); return }
        if (!res.ok) { setStatus('error'); return }
        const data = await res.json()
        if (!active) return
        setShops(Array.isArray(data.shops) ? data.shops : [])
        setStorePages(data.marketplace === true)
        setStatus('ready')
      } catch {
        if (active) setStatus('error')
      }
    })()
    return () => { active = false }
  }, [])

  const followingCount = shops.filter(s => !left[s.id]).length

  return (
    <div
      className="min-h-screen pt-6 pb-16 relative"
      style={{ background: 'linear-gradient(135deg,var(--th-wash-6) 0%,var(--th-wash-5) 50%,var(--th-wash-4) 100%)' }}
    >
      <div className="relative z-10 max-w-3xl mx-auto px-4 sm:px-6">
        <div className="flex items-center gap-3 mb-6 animate-fade-in-up">
          <Link href="/account" aria-label="Back to your account"
            className="w-11 h-11 rounded-xl bg-surface/80 border border-slate-200 flex items-center justify-center hover:bg-surface transition-colors cursor-pointer shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
            <ArrowLeft size={16} className="text-slate-600" aria-hidden="true" />
          </Link>
          <div className="flex-1 min-w-0">
            <p className="text-xs font-bold text-primary uppercase tracking-widest">Account</p>
            <h1 className="font-heading font-extrabold text-xl sm:text-2xl text-slate-900 leading-tight">Shops you follow</h1>
          </div>
          {status === 'ready' && shops.length > 0 && (
            <span className="hidden sm:inline text-xs font-bold text-slate-600 bg-surface/80 border border-slate-200 rounded-full px-3 py-1.5 shadow-sm whitespace-nowrap">
              {count(followingCount, 'shop', 'shops')}
            </span>
          )}
        </div>

        {status === 'loading' && (
          <div className="glass-card overflow-hidden" aria-busy="true" aria-label="Loading the shops you follow">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3.5 px-4 sm:px-5 py-4 border-b border-slate-100 last:border-b-0 animate-pulse motion-reduce:animate-none">
                <div className="w-12 h-12 rounded-2xl bg-slate-100 shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="h-3 bg-slate-100 rounded w-2/5" />
                  <div className="h-3 bg-slate-100 rounded w-3/5" />
                </div>
                <div className="h-11 w-24 rounded-full bg-slate-100 shrink-0" />
              </div>
            ))}
          </div>
        )}

        {status === 'unauthenticated' && (
          <div className="glass-card p-10 sm:p-14 text-center animate-fade-in-up">
            <div className="w-16 h-16 mx-auto mb-5 rounded-2xl bg-primary-bg flex items-center justify-center">
              <Store size={28} className="text-primary" aria-hidden="true" />
            </div>
            <p className="font-bold text-slate-800">Sign in to see the shops you follow</p>
            <p className="text-slate-600 text-sm mt-2 leading-relaxed max-w-xs mx-auto">
              Follows are kept with your account, so they are the same on every device.
            </p>
            <Link
              href="/login?returnTo=/account/following"
              className="mt-6 inline-flex items-center gap-2 min-h-11 px-6 bg-primary text-white font-bold text-sm rounded-2xl hover:bg-primary-dark transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2"
            >
              <LogIn size={14} aria-hidden="true" /> Sign in
            </Link>
          </div>
        )}

        {status === 'error' && (
          <div className="glass-card p-10 sm:p-14 text-center animate-fade-in-up" role="alert">
            <p className="font-bold text-slate-800">The shops you follow could not be loaded</p>
            <p className="text-slate-600 text-sm mt-2">Refresh the page to try again.</p>
          </div>
        )}

        {status === 'ready' && shops.length === 0 && (
          <div className="glass-card p-10 sm:p-14 text-center animate-fade-in-up">
            <div className="w-16 h-16 mx-auto mb-5 rounded-2xl bg-primary-bg flex items-center justify-center">
              <Store size={28} className="text-primary" aria-hidden="true" />
            </div>
            <p className="font-bold text-slate-800">You do not follow any shop yet</p>
            <p className="text-slate-600 text-sm mt-2 leading-relaxed max-w-xs mx-auto">
              Press Follow on a shop to keep it here and to see its products first when you search.
            </p>
            <Link
              href={storePages ? '/shops' : '/products'}
              className="mt-6 inline-flex items-center gap-2 min-h-11 px-6 bg-primary text-white font-bold text-sm rounded-2xl hover:bg-primary-dark transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2"
            >
              {storePages ? 'Browse shops' : 'Browse products'} <ArrowRight size={14} aria-hidden="true" />
            </Link>
          </div>
        )}

        {status === 'ready' && shops.length > 0 && (
          <ul className="glass-card overflow-hidden animate-fade-in-up">
            {shops.map(shop => {
              const gone = left[shop.id] === true
              const body = (
                <>
                  <ShopMark shop={shop} />
                  <span className="min-w-0 flex-1">
                    <span className="block font-heading font-bold text-slate-900 text-sm sm:text-base leading-tight line-clamp-2 break-words group-hover:text-primary transition-colors">
                      {shop.name}
                    </span>
                    <span className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-slate-600">
                      {shop.ratingCount > 0 ? (
                        <span className="inline-flex items-center gap-1">
                          <Star size={11} className="fill-gold-bright text-gold-bright" aria-hidden="true" />
                          <span className="font-semibold">{shop.ratingAvg.toFixed(1)}</span>
                          <span>({count(shop.ratingCount, 'review', 'reviews')})</span>
                        </span>
                      ) : (
                        <span>No reviews yet</span>
                      )}
                      <span>{count(shop.productCount, 'product', 'products')}</span>
                      <span>{count(shop.followers, 'follower', 'followers')}</span>
                    </span>
                    {!shop.takingOrders && (
                      <span className="mt-1.5 inline-block rounded-lg bg-amber-50 border border-amber-200 px-2 py-0.5 text-[11px] leading-snug font-bold text-amber-800">
                        Not taking orders right now
                      </span>
                    )}
                  </span>
                </>
              )
              return (
                <li key={shop.id}
                  className={`flex items-center gap-3 px-4 sm:px-5 py-4 border-b border-slate-100 last:border-b-0 transition-opacity duration-200 ${gone ? 'opacity-60' : ''}`}>
                  {storePages ? (
                    <Link prefetch={false} href={`/shop/${shop.slug}`}
                      className="group flex items-center gap-3.5 min-w-0 flex-1 rounded-xl cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
                      {body}
                    </Link>
                  ) : (
                    <span className="flex items-center gap-3.5 min-w-0 flex-1">{body}</span>
                  )}
                  <FollowButton
                    slug={shop.slug}
                    shopName={shop.name}
                    variant="manage"
                    size="sm"
                    align="end"
                    className="shrink-0 max-w-[45%]"
                    initial={{ following: true, followers: shop.followers }}
                    onChange={s => {
                      setLeft(l => ({ ...l, [shop.id]: s.following !== true }))
                      setShops(list => list.map(x => (x.id === shop.id ? { ...x, followers: s.followers } : x)))
                    }}
                  />
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
