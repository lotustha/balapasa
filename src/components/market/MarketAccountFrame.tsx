'use client'

import { useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import {
  FileText, Heart, LogIn, LogOut, MapPin, Package, Repeat, Sparkles, Store, User, Users, Wallet,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { accountNav, currentEntry, REGISTER_SHOP } from '@/lib/market/account-nav'
import { probeProfile, type ProbedProfile } from './profile-probe'
import { Btn, Notice } from './ui'

// The Marketplace account frame (market.css, .mk-acct*): the shopper's initials and name, the
// account navigation (a row that scrolls inside itself under 1024px, a 232px column from it) and
// the page. Sign out sits beside the name from 640px; under 640px it is the navigation row's last
// entry and a full-width button at the foot of every account page, so a shared phone is never
// left signed in. It calls the same sign-out as the Classic account page.

const ICONS: Record<string, LucideIcon> = {
  package: Package, repeat: Repeat, file: FileText, pin: MapPin, heart: Heart, wallet: Wallet,
  sparkles: Sparkles, users: Users, user: User, store: Store,
}

function initials(p: ProbedProfile): string {
  const src = (p.name && p.name.trim()) || p.email || '?'
  return src.trim().split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase() ?? '').join('') || '?'
}

export default function MarketAccountFrame({ marketplace, children }: { marketplace: boolean; children: ReactNode }) {
  const pathname = usePathname()
  const router = useRouter()
  const nav = accountNav(marketplace)
  const current = currentEntry(pathname, nav)
  // undefined while the probe is out, null when nobody is signed in any more.
  const [who, setWho] = useState<ProbedProfile | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    probeProfile().then(p => { if (live) setWho(p) })
    return () => { live = false }
  }, [pathname])

  async function signOut() {
    setBusy(true)
    try {
      await fetch('/api/auth/logout', { method: 'POST' })
      router.replace('/')
      router.refresh()
    } finally {
      setBusy(false)
    }
  }

  const outLabel = busy ? 'Signing out' : 'Sign out'
  const loginHref = `/login?returnTo=${encodeURIComponent(pathname || '/account')}`

  return (
    <div className="mk-wrap mk-acct-page">
      <div className="mk-acct-head">
        <span className="mk-avatar mk-acct-av" aria-hidden="true">{who ? initials(who) : ''}</span>
        <div className="mk-acct-who">
          <p className="mk-acct-title">Your account</p>
          <p className="mk-acct-name">{who ? (who.name?.trim() || who.email) : ' '}</p>
        </div>
        {who !== null && (
          <Btn type="button" onClick={signOut} busy={busy} icon={<LogOut size={18} />} className="mk-acct-out-head">
            {outLabel}
          </Btn>
        )}
      </div>
      <div className="mk-acct">
        <nav className="mk-acct-nav" aria-label="Account">
          {nav.map(e => {
            const Icon = ICONS[e.icon] ?? User
            return (
              <Link key={e.href} href={e.href} prefetch={false} aria-current={current === e.href ? 'page' : undefined}>
                <Icon size={18} aria-hidden="true" />{e.label}
              </Link>
            )
          })}
          <Link href={REGISTER_SHOP.href} prefetch={false}>
            <Store size={18} aria-hidden="true" />{REGISTER_SHOP.label}
          </Link>
          {who !== null && (
            <button type="button" onClick={signOut} className="mk-acct-out-nav" aria-busy={busy || undefined}>
              <LogOut size={18} aria-hidden="true" />{outLabel}
            </button>
          )}
        </nav>
        <div className="mk-acct-main">
          {who === null ? (
            <Notice tone="info" icon={LogIn} title="Your session has ended"
              actions={<Btn variant="primary" href={loginHref} icon={<LogIn size={18} />}>Sign in again</Btn>}>
              Sign in again to see your account.
            </Notice>
          ) : children}
          {who !== null && (
            <Btn type="button" onClick={signOut} busy={busy} block icon={<LogOut size={18} />} className="mk-acct-out-foot">
              {outLabel}
            </Btn>
          )}
        </div>
      </div>
    </div>
  )
}
