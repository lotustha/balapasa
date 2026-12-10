'use client'

// The vendor panel's frame: who is signed in, which vendor they act for, the menu they are allowed
// to see, and the full-screen states for a vendor that is not active yet (or any more).
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import { usePathname, useRouter } from 'next/navigation'
import { ClipboardList, Globe, History, LogOut, MailCheck, Menu, Package, ShieldAlert, Store, Hourglass, Megaphone, UserCog, Users, Wallet, X, XCircle, type LucideIcon } from 'lucide-react'
import { api, Button, card, ErrorNote, Loading, OkNote, useLoad } from '@/components/vendor/ui'
import BlacklistCard, { type CardEntry } from '@/components/vendor/BlacklistCard'
import CreditBanner, { type CreditBannerView } from '@/components/vendor/CreditBanner'
import { isActive, panelNav, type PanelItem } from '@/lib/vendor/panel-nav'

export interface VendorMe {
  user: { name: string | null; email: string }
  vendor: { id: string; name: string; status: 'PENDING' | 'ACTIVE' | 'REJECTED' | 'SUSPENDED'; isPlatform: boolean; submitted: boolean; decisionNote: string | null } | null
  isOwner?: boolean
  can?: {
    orders: boolean; syncLog: boolean; products: boolean; team: boolean; account: boolean; shops: boolean
    /** Selling on the website: always false for the platform vendor. */
    siteOrders?: boolean; manageSiteOrders?: boolean; money?: boolean; credit?: boolean; creditTopup?: boolean; promote?: boolean
  }
  /** Low credit, for owners (with the figure) and managers; null for packers and the platform vendor. */
  creditBanner?: CreditBannerView | null
  otherVendors?: { id: string; name: string }[]
  /** Seller-banned: the panel opens read-only, even while the account is suspended. */
  vendorBanned?: boolean
  /** The active seller ban, as the seller may read it (never the private note). */
  vendorBan?: (CardEntry & { banId: string; since: string }) | null
}

const VendorContext = createContext<VendorMe | null>(null)
/** The signed-in member and what they may do. Only available inside an active vendor's panel. */
export function useVendor(): VendorMe & { can: NonNullable<VendorMe['can']>; vendor: NonNullable<VendorMe['vendor']> } {
  const me = useContext(VendorContext)
  if (!me?.vendor || !me.can) throw new Error('useVendor is only available inside the vendor panel')
  return me as VendorMe & { can: NonNullable<VendorMe['can']>; vendor: NonNullable<VendorMe['vendor']> }
}

// Which areas show where is decided in panel-nav.ts (tested); the shell adds the icons.
const ICONS: Record<string, LucideIcon> = {
  '/vendor': Store, '/vendor/site-orders': Globe, '/vendor/orders': ClipboardList, '/vendor/products': Package,
  '/vendor/credit': Wallet, '/vendor/promote': Megaphone, '/vendor/sync-log': History, '/vendor/team': Users, '/vendor/account': UserCog,
}
type NavItem = PanelItem & { icon: LucideIcon }
const withIcons = (items: PanelItem[]): NavItem[] => items.map(i => ({ ...i, icon: ICONS[i.href] ?? Store }))

/**
 * The phone's "More" sheet: the areas that do not fit the five tabs. It takes the focus when it
 * opens, keeps Tab inside it, and gives the focus back to the More button when it closes (Esc, the
 * backdrop, the close button, or following a link).
 */
function MoreSheet({ items, pathname, onClose, returnTo }: { items: NavItem[]; pathname: string; onClose: () => void; returnTo: RefObject<HTMLButtonElement | null> }) {
  const sheet = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const back = returnTo.current
    sheet.current?.querySelector<HTMLElement>('nav a')?.focus()
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); return }
      if (e.key !== 'Tab' || !sheet.current) return
      const focusable = [...sheet.current.querySelectorAll<HTMLElement>('a, button')]
      if (!focusable.length) return
      const head = focusable[0], tail = focusable[focusable.length - 1]
      if (e.shiftKey && document.activeElement === head) { e.preventDefault(); tail.focus() }
      else if (!e.shiftKey && document.activeElement === tail) { e.preventDefault(); head.focus() }
    }
    window.addEventListener('keydown', onKey)
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey); back?.focus() }
  }, [onClose, returnTo])
  return (
    <div className="md:hidden fixed inset-0 z-50 flex items-end">
      <button type="button" aria-label="Close" tabIndex={-1} onClick={onClose} className="absolute inset-0 bg-slate-900/50 cursor-default" />
      <div ref={sheet} id="vendor-more" role="dialog" aria-modal="true" aria-labelledby="vendor-more-h"
        className="relative w-full bg-white rounded-t-3xl px-3 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] shadow-xl">
        <div className="flex items-center justify-between gap-3 pl-3">
          <h2 id="vendor-more-h" className="font-heading font-extrabold text-lg text-slate-900">More</h2>
          <button type="button" onClick={onClose} aria-label="Close the menu"
            className="w-11 h-11 flex items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 cursor-pointer focus-visible:outline-2 focus-visible:outline-primary">
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        <nav aria-label="More of the seller panel" className="mt-1 space-y-1">
          {items.map(({ href, label, icon: Icon }) => {
            const active = isActive(pathname, href)
            return (
              <Link key={href} href={href} onClick={onClose} aria-current={active ? 'page' : undefined}
                className={`flex items-center gap-3 min-h-12 px-3 rounded-xl text-base font-bold cursor-pointer transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-primary ${active ? 'bg-primary-bg text-primary-dark' : 'text-slate-800 hover:bg-slate-50'}`}>
                <Icon size={19} aria-hidden="true" />{label}
              </Link>
            )
          })}
        </nav>
      </div>
    </div>
  )
}

async function signOut() {
  await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {})
  window.location.href = '/login'
}

/** One calm, centred message for a vendor that cannot use the panel right now. */
function StateScreen({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }) {
  return (
    <main className="min-h-dvh bg-slate-50 flex items-center justify-center p-4">
      <div className={`${card} w-full max-w-md p-6 sm:p-8`}>
        <span className="flex w-12 h-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-700"><Icon size={22} aria-hidden="true" /></span>
        <h1 className="mt-5 font-heading font-extrabold text-xl text-slate-900">{title}</h1>
        <div className="mt-2 space-y-4 text-sm leading-relaxed text-slate-700">{children}</div>
        <button type="button" onClick={signOut} className="mt-6 inline-flex items-center gap-1.5 min-h-11 text-sm font-bold text-slate-600 hover:text-slate-900 cursor-pointer">
          <LogOut size={15} aria-hidden="true" />Sign out
        </button>
      </div>
    </main>
  )
}

function ConfirmEmail({ email }: { email: string }) {
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState<boolean | null>(null)
  async function resend() {
    setBusy(true)
    const ok = await api<{ sent: boolean }>('/api/vendor/apply', { method: 'PUT' }).then(r => r.sent).catch(() => false)
    setSent(ok)
    setBusy(false)
  }
  return (
    <StateScreen icon={MailCheck} title="Confirm your email to submit your application">
      <p>We sent a link to <span className="font-bold break-all">{email}</span>. Open it and your application goes to our team for review.</p>
      {sent === true && <OkNote>Sent. The link works for 24 hours.</OkNote>}
      {sent === false && <ErrorNote>The email could not be sent. Try again in a minute.</ErrorNote>}
      <Button variant="quiet" busy={busy} onClick={resend}>Send the link again</Button>
    </StateScreen>
  )
}

export default function VendorShell({ siteName, logoUrl, children }: { siteName: string; logoUrl: string; children: ReactNode }) {
  const pathname = usePathname()
  const router = useRouter()
  const { data: me, error, reload } = useLoad<VendorMe>('/api/vendor/me')
  const [moreOpen, setMoreOpen] = useState(false)
  const moreButton = useRef<HTMLButtonElement>(null)
  const closeMore = useCallback(() => setMoreOpen(false), [])
  // A new page closes the sheet.
  const [shownPath, setShownPath] = useState(pathname)
  if (shownPath !== pathname) { setShownPath(pathname); setMoreOpen(false) }

  if (error) return <main className="min-h-dvh bg-slate-50 p-4"><div className="max-w-md mx-auto mt-16"><ErrorNote onRetry={reload}>{error}</ErrorNote></div></main>
  if (!me) return <main className="min-h-dvh bg-slate-50 p-4"><div className="max-w-2xl mx-auto mt-16"><Loading /></div></main>

  if (!me.vendor) {
    return (
      <StateScreen icon={Store} title="You do not have a seller account yet">
        <p>Apply to sell on {siteName}. Connect your Daraz shop once and your Daraz orders appear here.</p>
        <Link href="/sell" className="inline-flex items-center justify-center min-h-11 px-4 rounded-xl bg-primary text-white text-sm font-bold cursor-pointer hover:bg-primary-dark transition-colors duration-200">Apply to sell</Link>
      </StateScreen>
    )
  }
  const { vendor } = me
  if (vendor.status === 'PENDING' && !vendor.submitted) return <ConfirmEmail email={me.user.email} />
  if (vendor.status === 'PENDING') {
    return (
      <StateScreen icon={Hourglass} title="We are reviewing your application">
        <p>{vendor.name} is with our team. You will get an email at <span className="font-bold break-all">{me.user.email}</span> when it is decided.</p>
      </StateScreen>
    )
  }
  if (vendor.status === 'REJECTED') {
    return (
      <StateScreen icon={XCircle} title="Your application was not approved">
        {vendor.decisionNote ? <p>{vendor.decisionNote}</p> : <p>Contact us if you would like to know more.</p>}
      </StateScreen>
    )
  }
  // A suspended vendor's owner keeps the Credit page (balance, ledger, credit back) and nothing else.
  const creditOnly = vendor.status === 'SUSPENDED' && !me.vendorBanned && Boolean(me.isOwner) && me.can?.credit === true && !vendor.isPlatform
  // A seller ban is checked first: a banned vendor sees its read-only pages, not the suspended screen.
  if (!creditOnly && ((vendor.status === 'SUSPENDED' && !me.vendorBanned) || !me.can)) {
    return (
      <StateScreen icon={ShieldAlert} title="Your vendor account is suspended">
        <p>Contact us to sort it out. Your shops and order history are kept.</p>
      </StateScreen>
    )
  }

  const nav = panelNav(vendor.isPlatform, me.can!, { creditOnly })
  const items = withIcons(nav.sidebar)
  const tabs = withIcons(nav.tabs)
  const more = withIcons(nav.more)
  const moreActive = more.some(m => isActive(pathname, m.href))
  const onCredit = isActive(pathname, '/vendor/credit')
  const others = me.otherVendors ?? []
  async function switchTo(vendorId: string) {
    await api('/api/vendor/switch', { method: 'POST', body: { vendorId } }).catch(() => {})
    router.push('/vendor')
    reload()
    router.refresh()
  }
  const switcher = others.length > 0 && (
    <label className="block">
      <span className="sr-only">Vendor</span>
      <select value={vendor.id} onChange={e => switchTo(e.target.value)}
        className="w-full min-h-11 px-3 rounded-xl bg-white/10 text-white text-sm font-semibold border border-white/15 cursor-pointer [&>option]:text-slate-900">
        <option value={vendor.id}>{vendor.name}</option>
        {others.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
    </label>
  )

  return (
    <VendorContext.Provider value={me}>
      <div className="flex min-h-dvh bg-slate-50">
        {/* Sidebar, tablet and up */}
        <aside className="hidden md:flex w-60 shrink-0 flex-col bg-[#0F172A] text-white">
          <div className="px-5 pt-6 pb-4">
            <Link href="/vendor" className="flex items-center gap-2.5 cursor-pointer">
              <Image src={logoUrl} alt="" width={32} height={32} className="rounded-lg bg-white object-contain" unoptimized />
              <span className="font-heading font-extrabold truncate">{siteName}</span>
            </Link>
            <p className="mt-4 text-sm text-slate-300">Seller panel</p>
            {switcher ? <div className="mt-2">{switcher}</div> : <p className="font-bold truncate">{vendor.name}</p>}
          </div>
          <nav aria-label="Seller panel" className="flex-1 px-3 space-y-1">
            {items.map(({ href, label, icon: Icon }) => {
              const active = isActive(pathname, href)
              return (
                <Link key={href} href={href} aria-current={active ? 'page' : undefined}
                  className={`flex items-center gap-3 min-h-11 px-3 rounded-xl text-sm font-bold cursor-pointer transition-colors duration-200 ${active ? 'bg-white text-slate-900' : 'text-slate-200 hover:bg-white/10'}`}>
                  <Icon size={17} aria-hidden="true" />{label}
                </Link>
              )
            })}
          </nav>
          <div className="p-3 border-t border-white/10">
            <p className="px-3 text-sm text-slate-300 truncate">{me.user.name || me.user.email}</p>
            <button type="button" onClick={signOut} className="mt-1 flex w-full items-center gap-3 min-h-11 px-3 rounded-xl text-sm font-bold text-slate-200 hover:bg-white/10 cursor-pointer transition-colors duration-200">
              <LogOut size={17} aria-hidden="true" />Sign out
            </button>
          </div>
        </aside>

        {/* Top bar, phones */}
        <header className="md:hidden fixed top-0 inset-x-0 z-40 h-14 flex items-center gap-3 px-4 bg-[#0F172A] text-white">
          <Image src={logoUrl} alt="" width={28} height={28} className="rounded-lg bg-white object-contain shrink-0" unoptimized />
          <div className="flex-1 min-w-0">{switcher || <p className="font-heading font-bold truncate">{vendor.name}</p>}</div>
          <button type="button" onClick={signOut} aria-label="Sign out" className="w-11 h-11 flex items-center justify-center cursor-pointer"><LogOut size={18} aria-hidden="true" /></button>
        </header>

        <main className="flex-1 min-w-0 pt-14 pb-20 md:pt-0 md:pb-0">
          {/* Low credit: never for the platform vendor, whose shops have no credit account. */}
          {!vendor.isPlatform && me.creditBanner && !creditOnly && (
            <div className="px-4 pt-4 md:px-8 md:pt-8 max-w-5xl">
              <CreditBanner banner={me.creditBanner} owner={Boolean(me.can?.credit)} />
            </div>
          )}
          {/* A seller ban: one card above every page, the seller line alone. */}
          {me.vendorBan && (
            <div className="px-4 pt-4 md:px-8 md:pt-8 max-w-5xl">
              <BlacklistCard kind="seller" ids={[me.vendorBan.banId]} reason={me.vendorBan.reason} vendorNote={me.vendorBan.vendorNote}
                reviewRequestedAt={me.vendorBan.reviewRequestedAt} reviewAnswer={me.vendorBan.reviewAnswer} reviewAnsweredAt={me.vendorBan.reviewAnsweredAt}
                canAsk={Boolean(me.isOwner)} />
            </div>
          )}
          {creditOnly && !onCredit ? (
            <div className="p-4 md:p-8 max-w-xl">
              <div className={`${card} p-6`}>
                <span className="flex w-12 h-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-700"><ShieldAlert size={22} aria-hidden="true" /></span>
                <h1 className="mt-5 font-heading font-extrabold text-xl text-slate-900">Your vendor account is suspended</h1>
                <p className="mt-2 text-sm leading-relaxed text-slate-700">Contact us to sort it out. Your shops and order history are kept. Your credit stays yours: you can see it and ask for unused credit back.</p>
                <Link href="/vendor/credit" className="mt-5 inline-flex items-center gap-2 min-h-11 px-4 rounded-xl bg-primary text-white text-sm font-bold cursor-pointer hover:bg-primary-dark transition-colors duration-200">
                  <Wallet size={16} aria-hidden="true" />Open Credit
                </Link>
              </div>
            </div>
          ) : children}
        </main>

        {/* Bottom tabs, phones: a packer standing at a shelf reaches these with a thumb */}
        <nav aria-label="Seller panel" className="md:hidden fixed bottom-0 inset-x-0 z-40 flex bg-white border-t border-slate-200 pb-[env(safe-area-inset-bottom)]">
          {tabs.map(({ href, short, icon: Icon }) => {
            const active = isActive(pathname, href)
            return (
              <Link key={href} href={href} aria-current={active ? 'page' : undefined}
                className={`flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 h-16 text-xs font-bold cursor-pointer ${active ? 'text-primary' : 'text-slate-600'}`}>
                <Icon size={20} aria-hidden="true" />
                <span className="truncate max-w-full px-1">{short}</span>
              </Link>
            )
          })}
          {more.length > 0 && (
            <button ref={moreButton} type="button" onClick={() => setMoreOpen(true)} aria-expanded={moreOpen} aria-controls="vendor-more" aria-haspopup="dialog"
              className={`flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 h-16 text-xs font-bold cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary ${moreActive ? 'text-primary' : 'text-slate-600'}`}>
              <Menu size={20} aria-hidden="true" />
              <span className="truncate max-w-full px-1">More</span>
            </button>
          )}
        </nav>
        {moreOpen && more.length > 0 && <MoreSheet items={more} pathname={pathname} onClose={closeMore} returnTo={moreButton} />}
      </div>
    </VendorContext.Provider>
  )
}
