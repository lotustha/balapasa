'use client'

// The vendor panel's frame: who is signed in, which vendor they act for, the menu they are allowed
// to see, and the full-screen states for a vendor that is not active yet (or any more).
import { createContext, useContext, useState, type ReactNode } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import { usePathname, useRouter } from 'next/navigation'
import { ClipboardList, History, LogOut, MailCheck, Package, ShieldAlert, Store, Hourglass, UserCog, Users, XCircle, type LucideIcon } from 'lucide-react'
import { api, Button, card, ErrorNote, Loading, OkNote, useLoad } from '@/components/vendor/ui'
import BlacklistCard, { type CardEntry } from '@/components/vendor/BlacklistCard'

export interface VendorMe {
  user: { name: string | null; email: string }
  vendor: { id: string; name: string; status: 'PENDING' | 'ACTIVE' | 'REJECTED' | 'SUSPENDED'; isPlatform: boolean; submitted: boolean; decisionNote: string | null } | null
  isOwner?: boolean
  can?: { orders: boolean; syncLog: boolean; products: boolean; team: boolean; account: boolean; shops: boolean }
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

interface NavItem { href: string; label: string; short: string; icon: LucideIcon; show: (can: NonNullable<VendorMe['can']>) => boolean }
// `short` is the phone's bottom tab: six tabs share 360px, so each word stays under about 58px.
const NAV: NavItem[] = [
  { href: '/vendor', label: 'Shops', short: 'Shops', icon: Store, show: () => true },
  { href: '/vendor/orders', label: 'Daraz orders', short: 'Orders', icon: ClipboardList, show: can => can.orders },
  { href: '/vendor/products', label: 'Products', short: 'Items', icon: Package, show: can => can.products },
  { href: '/vendor/sync-log', label: 'Sync log', short: 'Sync', icon: History, show: can => can.syncLog },
  { href: '/vendor/team', label: 'Team', short: 'Team', icon: Users, show: can => can.team },
  { href: '/vendor/account', label: 'Account', short: 'Account', icon: UserCog, show: can => can.account },
]
const isActive = (pathname: string, href: string) =>
  href === '/vendor' ? pathname === '/vendor' || pathname.startsWith('/vendor/shops') : pathname === href || pathname.startsWith(`${href}/`)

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
  // A seller ban is checked first: a banned vendor sees its read-only pages, not the suspended screen.
  if ((vendor.status === 'SUSPENDED' && !me.vendorBanned) || !me.can) {
    return (
      <StateScreen icon={ShieldAlert} title="Your vendor account is suspended">
        <p>Contact us to sort it out. Your shops and order history are kept.</p>
      </StateScreen>
    )
  }

  const items = NAV.filter(n => n.show(me.can!))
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
          {/* A seller ban: one card above every page, the seller line alone. */}
          {me.vendorBan && (
            <div className="px-4 pt-4 md:px-8 md:pt-8 max-w-5xl">
              <BlacklistCard kind="seller" ids={[me.vendorBan.banId]} reason={me.vendorBan.reason} vendorNote={me.vendorBan.vendorNote}
                reviewRequestedAt={me.vendorBan.reviewRequestedAt} reviewAnswer={me.vendorBan.reviewAnswer} reviewAnsweredAt={me.vendorBan.reviewAnsweredAt}
                canAsk={Boolean(me.isOwner)} />
            </div>
          )}
          {children}
        </main>

        {/* Bottom tabs, phones: a packer standing at a shelf reaches these with a thumb */}
        <nav aria-label="Seller panel" className="md:hidden fixed bottom-0 inset-x-0 z-40 flex bg-white border-t border-slate-200 pb-[env(safe-area-inset-bottom)]">
          {items.map(({ href, short, icon: Icon }) => {
            const active = isActive(pathname, href)
            return (
              <Link key={href} href={href} aria-current={active ? 'page' : undefined}
                className={`flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 h-16 text-xs font-bold cursor-pointer ${active ? 'text-primary' : 'text-slate-600'}`}>
                <Icon size={20} aria-hidden="true" />
                <span className="truncate max-w-full px-1">{short}</span>
              </Link>
            )
          })}
        </nav>
      </div>
    </VendorContext.Provider>
  )
}
