'use client'

import { LogIn, PauseCircle, Store } from 'lucide-react'
import Awning from '@/components/shop/Awning'
import ShopSign from '@/components/shop/ShopSign'
import FollowButton from '@/components/shop/FollowButton'
import { modeTag } from '@/lib/catalog/shop-face'
import { Btn, Chip, EmptyState, Notice } from './ui'

// The followed shops in the Marketplace layout: one card per shop with a thin awning of its
// colour, its sign (a 44px mark, the name, what the site measured), the "Not taking orders right
// now" chip when closed, "Visit store" and the Follow button. An unfollowed shop stays until the
// page is left, so a slip can be undone. Data and follow requests are the Classic page's.

export interface FollowedShopCard {
  id: string; name: string; slug: string; logo: string | null; accent?: string | null
  ratingAvg: number; ratingCount: number; followers: number; takingOrders: boolean
  /** Why it is not taking orders, and a holiday's first day back. */
  reason?: string | null; until?: string | null
}

export default function AccountFollowing({ status, shops, storePages, onFollowChange }: {
  status: 'loading' | 'unauthenticated' | 'ready' | 'error'
  shops: FollowedShopCard[]
  storePages: boolean
  onFollowChange: (id: string, s: { following: boolean; followers: number }) => void
}) {
  return (
    <div className="mk-acct-stack">
      <div className="mk-acct-pagehead"><h1 className="mk-acct-h1">Followed shops</h1></div>

      {status === 'loading' && (
        <div className="mk-acct-stack" aria-busy="true" aria-label="Loading the shops you follow">
          {[0, 1].map(i => <div key={i} className="mk-acct-card mk-acct-ph" style={{ height: 152 }} />)}
        </div>
      )}

      {status === 'unauthenticated' && (
        <Notice tone="info" icon={LogIn} title="Your session has ended"
          actions={<Btn variant="primary" href="/login?returnTo=%2Faccount%2Ffollowing">Sign in again</Btn>}>
          Follows are kept with your account.
        </Notice>
      )}

      {status === 'error' && (
        <Notice title="The shops you follow could not be loaded"
          actions={<Btn type="button" onClick={() => window.location.reload()}>Try again</Btn>} />
      )}

      {status === 'ready' && shops.length === 0 && (
        <EmptyState icon={Store} title="You are not following any shop yet"
          actions={<Btn variant="primary" href={storePages ? '/shops' : '/products'}>{storePages ? 'Browse shops' : 'Browse products'}</Btn>}>
          Follow a shop to see its new products on your home page.
        </EmptyState>
      )}

      {status === 'ready' && shops.map(shop => (
        <section key={shop.id} className="mk-acct-card mk-acct-shop" aria-label={shop.name}>
          <Awning accent={shop.accent} slug={shop.slug} size="thin" />
          <ShopSign shop={shop} size={44} linked={storePages}
            meta={{ ratingAvg: shop.ratingAvg, ratingCount: shop.ratingCount, followers: shop.followers }} />
          {!shop.takingOrders && <div className="mk-acct-chips"><Chip tone="warn" icon={PauseCircle}>{modeTag(shop.reason, shop.until, new Date())}</Chip></div>}
          <div className="mk-acct-act">
            {storePages && <Btn href={`/shop/${shop.slug}`}>Visit store</Btn>}
            <FollowButton slug={shop.slug} shopName={shop.name} variant="manage"
              initial={{ following: true, followers: shop.followers }}
              onChange={s => onFollowChange(shop.id, { following: s.following === true, followers: s.followers })} />
          </div>
        </section>
      ))}

      {status === 'ready' && shops.length > 0 && (
        <p className="mk-acct-muted">New products from these shops show in &ldquo;From shops you follow&rdquo; on the home page.</p>
      )}
    </div>
  )
}
