// The vendor panel's menu: which areas a member sees in the sidebar, on the phone's bottom bar and
// in its "More" sheet. Pure and import-free (node --test runs it); the shell adds the icons.
//
// The platform vendor's panel is what it was: its people never get Website orders or Credit
// (their website orders are in the admin), and their phone bar keeps its six tabs with no More.

export interface PanelCan {
  orders: boolean; syncLog: boolean; products: boolean; team: boolean; account: boolean; shops: boolean
  siteOrders?: boolean; manageSiteOrders?: boolean; money?: boolean; credit?: boolean; promote?: boolean
}

export interface PanelItem { href: string; label: string; short: string }

interface Entry extends PanelItem { show: (can: PanelCan) => boolean; seller?: true }

// `short` is the phone's bottom tab. The platform's six tabs share 360px; a seller's five do.
const ENTRIES: Entry[] = [
  { href: '/vendor', label: 'Shops', short: 'Shops', show: () => true },
  { href: '/vendor/site-orders', label: 'Website orders', short: 'Website', show: can => can.siteOrders === true, seller: true },
  { href: '/vendor/orders', label: 'Daraz orders', short: 'Orders', show: can => can.orders },
  { href: '/vendor/products', label: 'Products', short: 'Items', show: can => can.products },
  { href: '/vendor/credit', label: 'Credit', short: 'Credit', show: can => can.credit === true, seller: true },
  { href: '/vendor/promote', label: 'Promote', short: 'Promote', show: can => can.promote === true, seller: true },
  { href: '/vendor/sync-log', label: 'Sync log', short: 'Sync', show: can => can.syncLog },
  { href: '/vendor/team', label: 'Team', short: 'Team', show: can => can.team },
  { href: '/vendor/account', label: 'Account', short: 'Account', show: can => can.account },
]
/** A seller's bottom bar: the rest goes in More. The Daraz orders page keeps its address. */
const SELLER_TABS = ['/vendor', '/vendor/site-orders', '/vendor/orders', '/vendor/products']
const SELLER_SHORT: Record<string, string> = { '/vendor/orders': 'Daraz' }

const item = ({ href, label, short }: Entry): PanelItem => ({ href, label, short })

export function panelNav(isPlatform: boolean, can: PanelCan, opts: { creditOnly?: boolean } = {}):
  { sidebar: PanelItem[]; tabs: PanelItem[]; more: PanelItem[] } {
  if (opts.creditOnly) {
    const credit = item(ENTRIES.find(e => e.href === '/vendor/credit')!)
    return { sidebar: [credit], tabs: [credit], more: [] }
  }
  const shown = ENTRIES.filter(e => !(isPlatform && e.seller) && e.show(can))
  const sidebar = shown.map(item)
  if (isPlatform) return { sidebar, tabs: sidebar, more: [] }
  const tabs = shown.filter(e => SELLER_TABS.includes(e.href)).map(e => ({ ...item(e), short: SELLER_SHORT[e.href] ?? e.short }))
  const more = shown.filter(e => !SELLER_TABS.includes(e.href)).map(item)
  return { sidebar, tabs, more }
}

/** The area an address belongs to: the shop pages are under Shops. */
export function isActive(pathname: string, href: string): boolean {
  return href === '/vendor' ? pathname === '/vendor' || pathname.startsWith('/vendor/shops') : pathname === href || pathname.startsWith(`${href}/`)
}
