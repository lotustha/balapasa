'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, ArrowRight, Ban, Check, Copy, ImageOff, Pause, Play, Plus, RotateCcw, Send, ShieldBan, ShieldOff, Trash2, X } from 'lucide-react'
import BlacklistDialog from '@/components/admin/BlacklistDialog'
import VendorCredit from '@/components/admin/VendorCredit'
import ShopModeControls, { type ShopModeView } from '@/components/admin/ShopModeControls'
import HelloServiceSettings from '@/components/admin/HelloServiceSettings'
import ShopPickndropAccount from '@/components/admin/ShopPickndropAccount'
import ShopForm from '@/components/vendor/ShopForm'
import { LiftDialog } from '@/components/admin/BlacklistBoard'
import { SHOP_REASONS, type ShopReason } from '@/lib/catalog/blacklist'
import { previewStoreHref } from '@/lib/catalog/preview'
import {
  ago, api, Button, card, ConnectionPill, Dialog, ErrorNote, inputClass, Loading, OkNote, Pill, Select, Switch, useLoad, VendorStatusPill, when, type ConnectionView,
} from '@/components/vendor/ui'
import { readLimitField, shrinkCommand, TIER_LABELS, TIER_LIMITS, typedNameMatches, type ShopTier } from '@/lib/catalog/shop-state'

interface Shop {
  id: string; name: string; slug: string; status: string; pickupAddress: string | null; phone: string | null
  connection: (ConnectionView & { sellerId: string | null; connectedAt: string | null }) | null
  _count: { orders: number }
  // The shop's place on the storefront.
  listed: boolean; publicSince: string | null; catalogSync: boolean; pricePercent: number; tier: ShopTier
  /** The seller's price rule against Daraz, in words. */
  priceRuleWords?: string
  dailyOrderLimit: number | null; featured: boolean
  catalogSyncedAt: string | null; catalogStatus: string | null; catalogNote: string | null
  products: number; websiteOrdersToday: number
  // The shop's appearance, set by the seller in Shop appearance.
  logo: string | null; banner: string | null; pageTemplate: string | null; accent: string | null
  /** The active shop ban, with the private note (admins only). */
  ban: BanView | null
  // Selling on the website (piece 4).
  sellingSince: string | null; tierPinned: boolean; score: number | null; darazStockWriteback: boolean
  /** Why a selling shop is not taking orders now, with both switches treated as on; null when it is. */
  closedWhy: 'limit' | 'paused' | 'stale' | 'credit' | 'backlog' | 'hidden' | null
  /** The shop's holiday or maintenance, with its history. */
  modes: ShopModeView | null
}
const CLOSED_WHY: Record<string, string> = {
  limit: 'It has reached its daily limit.', paused: 'It is paused.', stale: 'Its catalog copy is out of date.',
  credit: "The seller's credit is at the floor.", backlog: 'Its orders waiting to be accepted have reached its daily limit.',
  hidden: 'It is not on the store (not listed, removed, banned, or the seller is not active).',
}

/** A seller shop's selling state, the pin on its tier and limit, and the stock write-back switch. */
function SellingControls({ shop, busy, patch }: { shop: Shop; busy: string | null; patch: (key: string, body: unknown, message: string) => Promise<boolean> }) {
  if (shop.status === 'ARCHIVED') return null
  return (
    <div className="mt-4 pt-4 border-t border-slate-100">
      <h3 className="text-sm font-bold text-slate-900">Selling on the website</h3>
      <p className="mt-1 text-sm text-slate-600">
        {shop.sellingSince
          ? `Selling since ${when(shop.sellingSince)}. ${shop.closedWhy ? `Not taking orders: ${CLOSED_WHY[shop.closedWhy] ?? shop.closedWhy}` : 'Taking orders while vendor checkout is on.'}`
          : 'The owner has not started selling on the website.'}
        {shop.score !== null ? ` Score ${shop.score.toFixed(1)}.` : ''}
      </p>
      <div className="mt-2 grid gap-x-10 gap-y-1 sm:grid-cols-2">
        <Switch label="Keep this tier and limit" checked={shop.tierPinned} busy={busy === `pin-${shop.id}`}
          hint="The daily score job leaves a pinned shop's tier and limit alone. Setting either by hand pins it."
          onChange={next => patch(`pin-${shop.id}`, { shopId: shop.id, pin: next }, next ? `${shop.name} keeps its tier and limit.` : `${shop.name} follows its score again.`)} />
        <Switch label="Write stock back to Daraz" checked={shop.darazStockWriteback} busy={busy === `writeback-${shop.id}`}
          hint="Lowers its Daraz stock when it sells here. Does nothing until the job is enabled on the server."
          onChange={next => patch(`writeback-${shop.id}`, { shopId: shop.id, writeback: next }, next ? `Stock write-back is on for ${shop.name}.` : `Stock write-back is off for ${shop.name}.`)} />
      </div>
    </div>
  )
}
/** The shop's own courier accounts, opened on demand so the page does not load them for every shop. */
function CourierAccounts({ shopId }: { shopId: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="mt-4 pt-4 border-t border-slate-100 space-y-3">
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
        className="text-sm font-bold text-slate-700 hover:text-slate-900 cursor-pointer">
        {open ? 'Hide' : 'Show'} courier accounts
      </button>
      {open && <ShopPickndropAccount shopId={shopId} />}
      {open && <HelloServiceSettings shopId={shopId} />}
    </div>
  )
}

/** An active shop or seller ban as this admin page shows it. */
interface BanView { banId: string; reason: string; note: string; vendorNote: string | null; createdAt: string; createdBy: string | null; vendorBanId: string | null }
type LookReset = 'remove-logo' | 'remove-banner' | 'reset-look'
const LOOK_ASK: Record<LookReset, { title: (name: string) => string; text: string; confirm: string; done: (name: string) => string }> = {
  'remove-logo': {
    title: name => `Remove the logo of ${name}`, confirm: 'Remove logo',
    text: 'Shoppers see the shop\'s two letters on its colour instead. The seller can upload a new logo.',
    done: name => `Removed the logo of ${name}.`,
  },
  'remove-banner': {
    title: name => `Remove the cover photo of ${name}`, confirm: 'Remove cover',
    text: 'The store page shows a band in the shop\'s colour instead. The seller can upload a new cover photo.',
    done: name => `Removed the cover photo of ${name}.`,
  },
  'reset-look': {
    title: name => `Reset the template and colour of ${name}`, confirm: 'Reset',
    text: 'The store page goes back to the Shop front template and the colour the shop\'s name gives it. The logo and cover photo stay.',
    done: name => `${name} is back to Shop front and its own colour.`,
  },
}

/** What the platform can take back from a shop's appearance. */
function AppearanceControls({ shop, onAsk }: { shop: Shop; onAsk: (shop: Shop, action: LookReset) => void }) {
  if (shop.status === 'ARCHIVED') return null
  const custom = shop.pageTemplate !== null || shop.accent !== null
  return (
    <div className="mt-4 pt-4 border-t border-slate-100">
      <p className="text-sm font-bold text-slate-800">Appearance</p>
      <p className="mt-1 text-sm text-slate-600">
        {shop.logo ? 'Has a logo.' : 'No logo.'} {shop.banner ? 'Has a cover photo.' : 'No cover photo.'}{' '}
        {custom ? 'Has its own template or colour.' : 'Shop front, in the colour its name gives it.'}
      </p>
      {(shop.logo || shop.banner || custom) && (
        <div className="mt-2 flex flex-wrap gap-2">
          {shop.logo && <Button variant="quiet" icon={ImageOff} onClick={() => onAsk(shop, 'remove-logo')}>Remove logo</Button>}
          {shop.banner && <Button variant="quiet" icon={ImageOff} onClick={() => onAsk(shop, 'remove-banner')}>Remove cover</Button>}
          {custom && <Button variant="quiet" icon={RotateCcw} onClick={() => onAsk(shop, 'reset-look')}>Reset template and colour</Button>}
        </div>
      )}
    </div>
  )
}
interface Member { id: string; isOwner: boolean; name: string | null; email: string; emailVerified: boolean; roles: { shopId: string | null; role: string }[] }
interface Vendor {
  id: string; name: string; contactName: string; phone: string; email: string; pan: string; status: string; isPlatform: boolean
  notes: string | null; decisionNote: string | null; submittedAt: string | null; approvedAt: string | null; createdAt: string
  shops: Shop[]; members: Member[]; failedRuns: { id: string; shopId: string | null; summary: string; startedAt: string }[]
  ban: BanView | null
  commissionBps: number | null; defaultBps: number; today: string
  /** The "Vendor listings" switch: the platform's own shop has no mode of its own while it is off. */
  listingsLive: boolean
  pendingRate: { bps: number | null; effectiveAt: string } | null
  /** The newest unused owner claim link of a seller the admin registered; null on the platform vendor. */
  claimLink: { email: string; expiresAt: string; createdAt: string; expired: boolean } | null
}
type Action = 'approve' | 'reject' | 'suspend' | 'reinstate'

const ASK: Record<Action, { title: string; confirm: string; note: string | null; done: string }> = {
  approve: { title: 'Approve this seller', confirm: 'Approve', note: 'Message to the seller (optional)', done: 'Approved. The seller has been emailed.' },
  reject: { title: 'Reject this application', confirm: 'Reject', note: 'Reason, shown to the seller', done: 'Rejected. The seller has been emailed.' },
  suspend: { title: 'Suspend this vendor', confirm: 'Suspend', note: null, done: 'Suspended. Their panel is locked, their shops have stopped syncing and their website orders not yet with a courier were cancelled.' },
  reinstate: { title: 'Reinstate this vendor', confirm: 'Reinstate', note: null, done: 'Reinstated.' },
}

const title = (role: string) => role.charAt(0) + role.slice(1).toLowerCase()

const TIERS = Object.keys(TIER_LIMITS) as ShopTier[]
const HOUSE_SLUG = 'trendwave'
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const limitWords = (limit: number | null) => (limit === null ? 'no limit' : `${limit} a day`)

/** What a typed-name dialog is about to do once the shop's name is typed. */
type Confirming =
  | { kind: 'catalog'; shop: Shop; field: string; change: Record<string, unknown>; message: string; done: string }
  | { kind: 'delete'; shop: Shop; message: string }

/** A change to a shop's place on the storefront, and what to say when it is saved. */
type SaveCatalog = (shop: Shop, field: string, change: Record<string, unknown>, done: string) => Promise<boolean>

/** A failed copy's own message, and the one command it may name in a box that can be copied. */
function CopyFailure({ shop }: { shop: Shop }) {
  const [copied, setCopied] = useState(false)
  const command = shrinkCommand(shop.catalogNote)
  const note = (shop.catalogNote ?? '').trim()
  const text = (command ? note.replace(command, '').trim() : note) || 'The copy did not finish.'
  return (
    <div className="mt-3 px-3 py-2.5 rounded-lg bg-red-50 text-sm text-red-700">
      <p className="font-bold">Catalog copy failed {ago(shop.catalogSyncedAt).toLowerCase()}</p>
      <p className="mt-1 max-h-40 overflow-y-auto whitespace-pre-line break-words">{text}</p>
      {command && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <code className="flex-1 min-w-0 px-3 py-2.5 rounded-lg bg-white border border-red-200 text-[13px] text-slate-900 break-all">{command}</code>
          <Button variant="quiet" icon={copied ? Check : Copy}
            onClick={() => { navigator.clipboard?.writeText(command).then(() => setCopied(true), () => setCopied(false)) }}>
            {copied ? 'Copied' : 'Copy command'}
          </Button>
        </div>
      )}
    </div>
  )
}

/** The daily order limit: a number, or empty for none. Saved with its own button, never while typing. */
function LimitField({ shop, busy, save }: { shop: Shop; busy: boolean; save: SaveCatalog }) {
  const [text, setText] = useState<string | null>(null) // null = untouched, showing the saved limit
  const saved = shop.dailyOrderLimit === null ? '' : String(shop.dailyOrderLimit)
  const shown = text ?? saved
  const read = readLimitField(shown)
  const error = 'error' in read ? read.error : null
  const changed = text !== null && shown.trim() !== saved
  const id = `limit-${shop.id}`

  async function submit() {
    if ('error' in read || !changed) return
    const done = read.limit === null ? `${shop.name} has no daily order limit now.` : `${shop.name} now takes up to ${plural(read.limit, 'website order')} a day.`
    await save(shop, 'limit', { dailyOrderLimit: read.limit }, done)
    // Saved, refused or waiting for the typed name: the field goes back to what is saved.
    setText(null)
  }

  return (
    <form onSubmit={e => { e.preventDefault(); void submit() }}>
      <label htmlFor={id} className="block text-sm font-bold text-slate-800 mb-1.5">Daily order limit</label>
      <div className="flex gap-2">
        <input id={id} inputMode="numeric" autoComplete="off" placeholder="No limit" value={shown} onChange={e => setText(e.target.value)}
          aria-invalid={error ? true : undefined} aria-describedby={`${id}-hint`} className={`${inputClass} flex-1 min-w-0 tabular-nums`} />
        <Button type="submit" variant="quiet" busy={busy} disabled={!changed || Boolean(error)}>Save</Button>
      </div>
      <p id={`${id}-hint`} className={`mt-1.5 text-sm ${error ? 'text-red-600' : 'text-slate-500'}`}>
        {error ?? `Now: ${limitWords(shop.dailyOrderLimit)}. Leave it empty for no limit.`}
      </p>
    </form>
  )
}

/** One shop's place on the storefront: listed, copied, tier, limit, featured. */
function StoreControls({ shop, isPlatform, busy, save, onDelete }:
  { shop: Shop; isPlatform: boolean; busy: string | null; save: SaveCatalog; onDelete: (shop: Shop) => void }) {
  const working = (field: string) => busy === `${field}-${shop.id}`
  const failed = shop.catalogStatus === 'FAILED'
  const isHouse = isPlatform && shop.slug === HOUSE_SLUG

  if (shop.status === 'ARCHIVED') {
    // A removed shop keeps no controls. An outside seller's leftover products can be cleared.
    if (isPlatform || shop.products === 0) return null
    return (
      <div className="mt-3">
        <p className="text-sm text-slate-600">This shop was removed, and {plural(shop.products, 'product')} of it {shop.products === 1 ? 'is' : 'are'} still stored. Customers cannot see them.</p>
        <Button variant="danger" icon={Trash2} className="mt-2" onClick={() => onDelete(shop)}>
          Delete this shop&apos;s catalog ({plural(shop.products, 'product')})
        </Button>
      </div>
    )
  }

  const copied = !shop.catalogSync && !isHouse ? 'Its Daraz catalog is not copied.'
    : failed ? null
      : shop.catalogSyncedAt ? `Catalog copied ${ago(shop.catalogSyncedAt).toLowerCase()}.` : 'No catalog copy recorded yet.'
  const tierOptions = TIERS.map(t => ({
    value: t,
    label: isPlatform ? TIER_LABELS[t] : `${TIER_LABELS[t]}, ${TIER_LIMITS[t] === null ? 'no limit' : `limit ${TIER_LIMITS[t]} a day`}`,
  }))

  return (
    <div className="mt-4 pt-4 border-t border-slate-100">
      <h3 className="text-sm font-bold text-slate-900">On the store</h3>
      <p className="mt-1 text-sm text-slate-600">
        {plural(shop.products, 'product')} on the website. {copied}{copied ? ' ' : ''}
        {shop.publicSince ? `Customers could first see it on ${when(shop.publicSince)}.` : 'Customers have not seen this shop yet.'}
      </p>
      {!isHouse && !isPlatform && shop.priceRuleWords && (
        <p className="mt-1 text-sm text-slate-600">
          Prices against Daraz: <span className="font-bold text-slate-800">{shop.priceRuleWords}</span>. The seller sets this rule in their panel.
        </p>
      )}
      {failed && <CopyFailure shop={shop} />}

      <div className="mt-3 grid gap-x-10 gap-y-1 sm:grid-cols-2">
        <Switch label="List on the store" checked={shop.listed} busy={working('listed')}
          hint={isPlatform ? 'Customers can see and order its products.' : 'Its products show once vendor listings are on.'}
          onChange={next => save(shop, 'listed', { listed: next }, next ? `${shop.name} is listed on the store.` : `${shop.name} is no longer listed on the store.`)} />
        {isHouse ? (
          <p className="py-1.5 text-sm text-slate-600 self-center">
            <span className="block font-bold text-slate-800">Copy Daraz catalog</span>
            Managed in Settings, Daraz, for this shop.
          </p>
        ) : (
          <Switch label="Copy Daraz catalog" checked={shop.catalogSync} busy={working('catalogSync')}
            hint="Copies its Daraz products to the website every morning."
            onChange={next => save(shop, 'catalogSync', { catalogSync: next }, next ? `The Daraz catalog of ${shop.name} will be copied every morning.` : `The Daraz catalog of ${shop.name} is no longer copied.`)} />
        )}
        <Switch label="Featured shop" checked={shop.featured} busy={working('featured')}
          hint="Shown among featured shops on the home page."
          onChange={next => save(shop, 'featured', { featured: next }, next ? `${shop.name} is a featured shop.` : `${shop.name} is no longer a featured shop.`)} />
        <p className="py-1.5 text-sm text-slate-600 self-center">
          <span className="block font-bold text-slate-800">Website orders today</span>
          {isPlatform || shop.sellingSince
            ? (shop.dailyOrderLimit === null ? shop.websiteOrdersToday : `${shop.websiteOrdersToday} of ${shop.dailyOrderLimit}`)
            : 'none yet: selling on the website has not opened'}
        </p>
      </div>

      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <Select id={`tier-${shop.id}`} label="Tier" options={tierOptions} value={shop.tier} disabled={working('tier')}
          hint={isPlatform ? 'Changing the tier does not change the daily limit of your own shop.' : 'Choosing a tier sets the daily limit shown beside it.'}
          onChange={e => {
            const tier = e.target.value as ShopTier
            void save(shop, 'tier', { tier }, isPlatform
              ? `${shop.name} is now ${TIER_LABELS[tier]}. Its daily limit did not change.`
              : `${shop.name} is now ${TIER_LABELS[tier]}, with ${TIER_LIMITS[tier] === null ? 'no daily limit' : `a limit of ${TIER_LIMITS[tier]} a day`}.`)
          }} />
        <LimitField shop={shop} busy={working('limit')} save={save} />
      </div>

      {/* The store page as customers would see it with vendor listings on, listed or not. */}
      <Link href={previewStoreHref(shop.slug)}
        className="mt-3 inline-flex min-h-11 items-center gap-1.5 rounded-lg text-sm font-bold text-primary transition-colors duration-200 hover:text-primary-dark cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2">
        Preview store <ArrowRight size={15} aria-hidden="true" />
      </Link>
    </div>
  )
}

/** A ban in red: reason, private note, the seller's message, who and when, and its lift. */
function BanBlock({ ban, label, action }: { ban: BanView; label: string; action: React.ReactNode }) {
  return (
    <div className="mt-3 p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-950">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-56 space-y-1">
          <p className="font-bold">{label}: {SHOP_REASONS[ban.reason as ShopReason]?.label ?? ban.reason}</p>
          <p className="break-words"><span className="font-bold">Note: </span>{ban.note}</p>
          {ban.vendorNote && <p className="break-words"><span className="font-bold">Message to the seller: </span>{ban.vendorNote}</p>}
          <p className="text-red-900">Since {when(ban.createdAt)}{ban.createdBy ? `, by ${ban.createdBy}` : ''}.</p>
        </div>
        {action}
      </div>
    </div>
  )
}

type Banning = { kind: 'shop'; shop: Shop } | { kind: 'seller' } | null
type Lifting = { kind: 'shops' | 'sellers'; banId: string; name: string } | null

export default function VendorDetail({ id }: { id: string }) {
  const { data: vendor, error, reload, setData } = useLoad<Vendor>(`/api/admin/vendors/${id}`)
  const [asking, setAsking] = useState<Action | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [notes, setNotes] = useState<string | null>(null) // null = untouched, showing the saved text
  const [confirming, setConfirming] = useState<Confirming | null>(null)
  const [typed, setTyped] = useState('')
  const [lookAsk, setLookAsk] = useState<{ shop: Shop; action: LookReset } | null>(null)
  const [banning, setBanning] = useState<Banning>(null)
  const [lifting, setLifting] = useState<Lifting>(null)
  const [addingShop, setAddingShop] = useState(false)
  // The "Resend claim link" dialog: the address typed, null while it is closed.
  const [claimTo, setClaimTo] = useState<string | null>(null)
  const blacklisted = (message: string) => { setBanning(null); setLifting(null); setFailed(null); setDone(message); reload() }

  // A new owner claim link. The server deletes the older unused ones, so a link at a mistyped
  // address stops working, and refuses once someone has claimed the account.
  async function resendClaim() {
    setBusy('claim'); setFailed(null); setDone(null)
    try {
      const sent = await api<{ email: string }>(`/api/admin/vendors/${id}/claim`, { method: 'POST', body: { email: claimTo ?? '' } })
      setClaimTo(null)
      setDone(`Sent a new claim link to ${sent.email}. Older links no longer work.`)
      reload()
    } catch (e) {
      setFailed((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  async function patch(key: string, body: unknown, message: string) {
    setBusy(key); setFailed(null); setDone(null)
    try {
      const next = await api<Vendor & { suspended?: { cancelled: number; left: number } }>(`/api/admin/vendors/${id}`, { method: 'PATCH', body })
      setData(next)
      const s = next.suspended
      setDone(s ? `Suspended. Their panel is locked and their shops have stopped syncing. ${plural(s.cancelled, 'website order')} cancelled${s.left ? `; ${s.left} could not be and stay${s.left === 1 ? 's' : ''} on Vendor orders` : ''}.` : message)
      return true
    } catch (e) {
      setFailed((e as Error).message)
      return false
    } finally {
      setBusy(null)
    }
  }

  // A change to a shop's place on the store. The server answers 409 with a sentence when the
  // platform's own shop would be unlisted or limited: that always opens the typed-name dialog,
  // and the change is sent again with the name only from there.
  async function saveCatalog(shop: Shop, field: string, change: Record<string, unknown>, message: string, confirm?: string) {
    const key = `${field}-${shop.id}`
    setBusy(key); setFailed(null); setDone(null)
    try {
      const res = await fetch(`/api/admin/vendors/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shopId: shop.id, catalog: confirm === undefined ? change : { ...change, confirm } }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.status === 409 && typeof data.confirm === 'string') {
        setTyped('')
        setConfirming({ kind: 'catalog', shop, field, change, message: String(data.message ?? ''), done: message })
        return false
      }
      if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`)
      setData(data as Vendor)
      setDone(message)
      return true
    } catch (e) {
      setFailed((e as Error).message)
      return false
    } finally {
      setBusy(null)
    }
  }

  async function confirmTyped() {
    if (!confirming || !typedNameMatches(typed, confirming.shop.name)) return
    if (confirming.kind === 'catalog') {
      if (await saveCatalog(confirming.shop, confirming.field, confirming.change, confirming.done, typed)) setConfirming(null)
      return
    }
    setBusy('confirm'); setFailed(null); setDone(null)
    try {
      const { deleted } = await api<{ deleted: number }>(`/api/admin/vendors/${id}`, {
        method: 'PATCH', body: { shopId: confirming.shop.id, deleteCatalog: true, confirm: typed },
      })
      setDone(`Deleted ${plural(deleted, 'product')} of ${confirming.shop.name}.`)
      setConfirming(null)
      reload()
    } catch (e) {
      setFailed((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const askDelete = (shop: Shop) => {
    setTyped(''); setFailed(null)
    setConfirming({
      kind: 'delete', shop,
      message: `This deletes ${plural(shop.products, 'product')} of ${shop.name} from the website for good, with their variants, reviews, wishlist entries and stock history. Orders already placed keep their lines. Type the shop's name to confirm.`,
    })
  }

  async function decide() {
    if (!asking) return
    if (await patch(asking, { action: asking, note }, ASK[asking].done)) { setAsking(null); setNote('') }
  }

  const shopName = (shopId: string | null) => (shopId === null ? 'all shops' : vendor?.shops.find(s => s.id === shopId)?.name ?? 'a removed shop')

  return (
    <div className="p-4 md:p-8 max-w-4xl space-y-6">
      <Link href="/admin/vendors" className="inline-flex items-center gap-1.5 min-h-11 text-sm font-bold text-slate-600 hover:text-slate-900 cursor-pointer">
        <ArrowLeft size={16} aria-hidden="true" />Vendors
      </Link>

      {error && <ErrorNote onRetry={reload}>{error}</ErrorNote>}
      {!vendor && !error && <Loading rows={4} />}

      {vendor && (
        <>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-heading font-extrabold text-2xl text-slate-900">{vendor.name}</h1>
                <VendorStatusPill status={vendor.status} />
              </div>
              <p className="mt-1 text-sm text-slate-600">
                {vendor.isPlatform ? 'Your own firms. Platform admins own this vendor automatically.'
                  : vendor.status === 'PENDING' ? `Applied ${ago(vendor.submittedAt)}`
                    : vendor.approvedAt ? `Approved ${when(vendor.approvedAt)}` : `Applied ${when(vendor.createdAt)}`}
              </p>
            </div>
            {!vendor.isPlatform && (
              <div className="flex flex-wrap gap-2">
                {/* A seller ban freezes the status: the route answers "Lift the seller ban first." */}
                {!vendor.ban && (vendor.status === 'PENDING' || vendor.status === 'REJECTED') && <Button icon={Check} onClick={() => setAsking('approve')}>Approve</Button>}
                {!vendor.ban && vendor.status === 'PENDING' && <Button variant="danger" icon={X} onClick={() => setAsking('reject')}>Reject</Button>}
                {!vendor.ban && vendor.status === 'ACTIVE' && <Button variant="danger" icon={Ban} onClick={() => setAsking('suspend')}>Suspend</Button>}
                {!vendor.ban && vendor.status === 'SUSPENDED' && <Button icon={RotateCcw} onClick={() => setAsking('reinstate')}>Reinstate</Button>}
                {vendor.ban
                  ? <Button variant="quiet" icon={ShieldOff} onClick={() => { setFailed(null); setLifting({ kind: 'sellers', banId: vendor.ban!.banId, name: vendor.name }) }}>Lift seller ban</Button>
                  : <Button variant="danger" icon={ShieldBan} onClick={() => { setFailed(null); setBanning({ kind: 'seller' }) }}>Ban this seller</Button>}
              </div>
            )}
          </div>

          {vendor.ban && <BanBlock ban={vendor.ban} label="Seller banned" action={null} />}

          {failed && <ErrorNote>{failed}</ErrorNote>}
          {done && <OkNote>{done}</OkNote>}

          <section className={`${card} p-5`} aria-labelledby="details-h">
            <h2 id="details-h" className="font-heading font-bold text-slate-900">Business details</h2>
            <dl className="mt-4 grid gap-x-6 gap-y-4 sm:grid-cols-2 text-sm">
              {([['Contact', vendor.contactName], ['Phone', vendor.phone], ['Email', vendor.email], ['PAN number', vendor.pan]] as const).map(([label, value]) => (
                <div key={label}>
                  <dt className="text-slate-500">{label}</dt>
                  <dd className="mt-0.5 font-semibold text-slate-900 break-words">{value || 'Not given'}</dd>
                </div>
              ))}
            </dl>
            {vendor.decisionNote && (
              <p className="mt-4 pt-4 border-t border-slate-100 text-sm text-slate-700">
                <span className="font-bold">Your message to the seller: </span>{vendor.decisionNote}
              </p>
            )}
          </section>

          {!vendor.isPlatform && (
            <VendorCredit vendorId={vendor.id}
              rate={{ commissionBps: vendor.commissionBps, defaultBps: vendor.defaultBps, pendingRate: vendor.pendingRate, today: vendor.today }}
              onRate={(body, message) => patch('rate', body, message)} />
          )}

          <section className={card} aria-labelledby="shops-h">
            <div className="px-5 pt-5 flex flex-wrap items-center justify-between gap-3">
              <h2 id="shops-h" className="font-heading font-bold text-slate-900">Shops</h2>
              {/* A banned seller gets no new shop: the route answers "Lift the seller ban first." */}
              {!vendor.ban && (
                <Button variant="quiet" icon={Plus} onClick={() => { setFailed(null); setAddingShop(true) }}>Add shop</Button>
              )}
            </div>
            {vendor.shops.length === 0 ? (
              <p className="px-5 py-6 text-sm text-slate-600">This vendor has not added a shop yet.</p>
            ) : (
              <ul className="mt-3 divide-y divide-slate-100">
                {vendor.shops.map(s => {
                  const failedRun = vendor.failedRuns.find(r => r.shopId === s.id)
                  return (
                    <li key={s.id} className="px-5 py-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-slate-900">{s.name}</span>
                            {s.ban && <Pill tone="danger" icon={ShieldBan}>Banned</Pill>}
                            <ConnectionPill shopStatus={s.status} connection={s.connection} />
                          </div>
                          <p className="mt-1 text-sm text-slate-600">
                            {s.connection?.accountName ? `Daraz account ${s.connection.accountName}. ` : ''}
                            Last order sync {ago(s.connection?.lastSyncAt).toLowerCase()}. {s._count.orders} order{s._count.orders === 1 ? '' : 's'} copied.
                          </p>
                        </div>
                        {/* A banned shop shows nothing but the ban, the connection and the history. */}
                        {!s.ban && (s.status === 'ACTIVE' ? (
                          <Button variant="quiet" icon={Pause} busy={busy === `shop-${s.id}`}
                            onClick={() => patch(`shop-${s.id}`, { shopId: s.id, shopStatus: 'PAUSED' }, `Paused ${s.name}. Its Daraz orders are no longer copied.`)}>
                            Pause orders
                          </Button>
                        ) : s.status === 'PAUSED' ? (
                          <Button variant="quiet" icon={Play} busy={busy === `shop-${s.id}`}
                            onClick={() => patch(`shop-${s.id}`, { shopId: s.id, shopStatus: 'ACTIVE' }, `Resumed ${s.name}.`)}>
                            Resume orders
                          </Button>
                        ) : null)}
                      </div>
                      {failedRun && (
                        <p className="mt-3 px-3 py-2 rounded-lg bg-red-50 text-sm text-red-700 break-words">
                          <span className="font-bold">Sync failed {ago(failedRun.startedAt).toLowerCase()}: </span>{failedRun.summary}
                        </p>
                      )}
                      {s.ban && (
                        <BanBlock ban={s.ban} label="Shop banned" action={s.ban.vendorBanId
                          ? <p className="text-sm font-bold text-red-900 self-center">Placed with the seller ban. Lift the seller ban first.</p>
                          : <Button variant="quiet" icon={ShieldOff} onClick={() => { setFailed(null); setLifting({ kind: 'shops', banId: s.ban!.banId, name: s.name }) }}>Lift ban</Button>} />
                      )}
                      {!s.ban && (
                        <>
                          <StoreControls shop={s} isPlatform={vendor.isPlatform} busy={busy} onDelete={askDelete}
                            save={(shop, field, change, message) => saveCatalog(shop, field, change, message)} />
                          <AppearanceControls shop={s} onAsk={(shop, action) => { setFailed(null); setLookAsk({ shop, action }) }} />
                          {!vendor.isPlatform && <SellingControls shop={s} busy={busy} patch={patch} />}
                          {s.status !== 'ARCHIVED' && s.modes && (
                            <ShopModeControls shop={{ id: s.id, name: s.name, modes: s.modes }} isPlatform={vendor.isPlatform} listingsLive={vendor.listingsLive}
                              onDone={message => { setFailed(null); setDone(message); reload() }} />
                          )}
                          {!vendor.isPlatform && s.status !== 'ARCHIVED' && <CourierAccounts shopId={s.id} />}
                        </>
                      )}
                      {!vendor.isPlatform && (
                        !s.ban && (
                          <div className="mt-4 pt-4 border-t border-slate-100">
                            <Button variant="danger" icon={ShieldBan} onClick={() => { setFailed(null); setBanning({ kind: 'shop', shop: s }) }}>
                              Ban this shop
                            </Button>
                          </div>
                        )
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
            {vendor.isPlatform && (
              <p className="px-5 py-4 border-t border-slate-100 text-sm text-slate-600">
                Pausing one of these stops copying its Daraz orders only. The website catalog sync and the shop mirror keep their own switches in Settings, Daraz.
              </p>
            )}
          </section>

          <section className={card} aria-labelledby="team-h">
            <h2 id="team-h" className="px-5 pt-5 font-heading font-bold text-slate-900">Team</h2>
            {vendor.members.length === 0 ? (
              vendor.isPlatform ? (
                <p className="px-5 py-6 text-sm text-slate-600">No invited members. Platform admins have full access.</p>
              ) : (
                <div className="px-5 py-6 space-y-3 text-sm text-slate-600">
                  <p>
                    {'No members yet. '}
                    {!vendor.claimLink ? 'No claim link is waiting, so nobody can become the owner until you send one.'
                      : vendor.claimLink.expired
                        ? `The claim link sent to ${vendor.claimLink.email} expired on ${when(vendor.claimLink.expiresAt)}. Send a new one so the owner can claim this account.`
                        : `The owner joins by opening the claim link sent to ${vendor.claimLink.email}. It works until ${when(vendor.claimLink.expiresAt)}.`}
                  </p>
                  {/* The server refuses a banned seller: the claim would open a shut account. */}
                  {!vendor.ban && (
                    <Button variant="quiet" icon={Send} onClick={() => { setFailed(null); setClaimTo(vendor.claimLink?.email ?? vendor.email) }}>
                      Resend claim link
                    </Button>
                  )}
                </div>
              )
            ) : (
              <ul className="mt-3 divide-y divide-slate-100">
                {vendor.members.map(m => (
                  <li key={m.id} className="px-5 py-3.5 text-sm">
                    <p className="font-bold text-slate-900 break-words">{m.name || m.email}</p>
                    <p className="text-slate-600 break-words">
                      {m.name ? `${m.email}. ` : ''}
                      {m.isOwner ? 'Owner' : m.roles.length ? m.roles.map(r => `${title(r.role)} of ${shopName(r.shopId)}`).join(', ') : 'No shop access'}
                      {m.emailVerified ? '' : '. Email not confirmed'}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className={`${card} p-5`} aria-labelledby="notes-h">
            <label htmlFor="vendor-notes" id="notes-h" className="block font-heading font-bold text-slate-900">Private notes</label>
            <p className="mt-1 text-sm text-slate-600">Only platform admins see these.</p>
            <textarea id="vendor-notes" rows={4} value={notes ?? vendor.notes ?? ''} onChange={e => setNotes(e.target.value)}
              className={`${inputClass} mt-3 py-3`} />
            <div className="mt-3">
              <Button variant="quiet" busy={busy === 'notes'} disabled={notes === null || notes === (vendor.notes ?? '')}
                onClick={async () => { if (await patch('notes', { notes: notes ?? '' }, 'Notes saved.')) setNotes(null) }}>
                Save notes
              </Button>
            </div>
          </section>
        </>
      )}

      <Dialog title={vendor ? `Add a shop to ${vendor.name}` : 'Add a shop'} open={addingShop} onClose={() => setAddingShop(false)}>
        <ShopForm createPath={`/api/admin/vendors/${id}/shops`} onCancel={() => setAddingShop(false)}
          onSaved={shop => { setAddingShop(false); setFailed(null); setDone(`Added the shop ${shop.name}.`); reload() }} />
      </Dialog>

      <Dialog title="Resend the claim link" open={claimTo !== null} onClose={() => setClaimTo(null)}>
        {claimTo !== null && (
          <form className="space-y-4" onSubmit={e => { e.preventDefault(); void resendClaim() }}>
            <p className="text-sm text-slate-700">
              Whoever signs in with this address and opens the link becomes the owner. The link works for 7 days.
              Any link sent before stops working. If you correct the address, it also becomes the seller&apos;s email.
            </p>
            <div>
              <label htmlFor="claim-email" className="block text-sm font-bold text-slate-800 mb-1.5">Owner&apos;s email</label>
              <input id="claim-email" type="email" autoComplete="off" autoFocus value={claimTo} onChange={e => setClaimTo(e.target.value)}
                className={inputClass} />
            </div>
            {failed && <ErrorNote>{failed}</ErrorNote>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="quiet" onClick={() => setClaimTo(null)}>Cancel</Button>
              <Button type="submit" busy={busy === 'claim'} disabled={!claimTo.trim()}>Send the link</Button>
            </div>
          </form>
        )}
      </Dialog>

      <Dialog title={asking ? ASK[asking].title : ''} open={asking !== null} onClose={() => setAsking(null)}>
        {asking && (
          <div className="space-y-4">
            {asking === 'suspend' && (
              <p className="text-sm text-slate-700">Their team is locked out of the panel and their shops stop syncing. Their website orders that are not yet with a courier are cancelled, and the customers are told. Orders with a courier finish. Nothing is deleted, and you can reinstate them later.</p>
            )}
            {ASK[asking].note && (
              <div>
                <label htmlFor="decision-note" className="block text-sm font-bold text-slate-800 mb-1.5">{ASK[asking].note}</label>
                <textarea id="decision-note" rows={3} value={note} onChange={e => setNote(e.target.value)} className={`${inputClass} py-3`} />
              </div>
            )}
            {failed && <ErrorNote>{failed}</ErrorNote>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="quiet" onClick={() => setAsking(null)}>Cancel</Button>
              <Button variant={asking === 'reject' || asking === 'suspend' ? 'danger' : 'primary'} busy={busy === asking} onClick={decide}>
                {ASK[asking].confirm}
              </Button>
            </div>
          </div>
        )}
      </Dialog>

      {vendor && banning && (
        <BlacklistDialog kind={banning.kind}
          targets={[banning.kind === 'shop' ? { id: banning.shop.id, name: banning.shop.name } : { id: vendor.id, name: vendor.name }]}
          confirmName={banning.kind === 'shop' ? banning.shop.name : vendor.name}
          onClose={() => setBanning(null)} onDone={blacklisted} />
      )}
      {lifting && (
        <LiftDialog title={lifting.kind === 'shops' ? `Lift the ban on ${lifting.name}` : `Lift the seller ban on ${lifting.name}`}
          text={lifting.kind === 'shops'
            ? 'The shop shows again once it is listed, active and copied from Daraz. Its seller can change it again.'
            : 'The shops banned with it are lifted too, but not a shop ban placed on its own. Its details are accepted again unless another ban covers them. Its account status stays as it is.'}
          url={`/api/admin/blacklist/${lifting.kind}/${lifting.banId}/lift`}
          onClose={() => setLifting(null)} onDone={blacklisted} />
      )}

      <Dialog title={lookAsk ? LOOK_ASK[lookAsk.action].title(lookAsk.shop.name) : ''} open={lookAsk !== null} onClose={() => setLookAsk(null)}>
        {lookAsk && (
          <div className="space-y-4">
            <p className="text-sm text-slate-700">{LOOK_ASK[lookAsk.action].text}</p>
            {failed && <ErrorNote>{failed}</ErrorNote>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="quiet" onClick={() => setLookAsk(null)}>Cancel</Button>
              <Button variant="danger" busy={busy === `look-${lookAsk.shop.id}`}
                onClick={async () => {
                  const { shop, action } = lookAsk
                  if (await patch(`look-${shop.id}`, { shopId: shop.id, appearance: action }, LOOK_ASK[action].done(shop.name))) setLookAsk(null)
                }}>
                {LOOK_ASK[lookAsk.action].confirm}
              </Button>
            </div>
          </div>
        )}
      </Dialog>

      <Dialog open={confirming !== null} onClose={() => setConfirming(null)}
        title={!confirming ? '' : confirming.kind === 'delete' ? `Delete the catalog of ${confirming.shop.name}`
          : confirming.change.listed === false ? `Take ${confirming.shop.name} off the store` : `Limit orders for ${confirming.shop.name}`}>
        {confirming && (
          <form className="space-y-4" onSubmit={e => { e.preventDefault(); void confirmTyped() }}>
            <p className="text-sm text-slate-700">{confirming.message}</p>
            <div>
              <label htmlFor="confirm-name" className="block text-sm font-bold text-slate-800 mb-1.5">Shop name</label>
              <input id="confirm-name" autoComplete="off" autoFocus value={typed} onChange={e => setTyped(e.target.value)}
                placeholder={confirming.shop.name} className={inputClass} />
            </div>
            {failed && <ErrorNote>{failed}</ErrorNote>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="quiet" onClick={() => setConfirming(null)}>Cancel</Button>
              <Button type="submit" variant="danger" disabled={!typedNameMatches(typed, confirming.shop.name)}
                busy={busy === 'confirm' || (busy !== null && confirming.kind === 'catalog')}>
                {confirming.kind === 'delete' ? 'Delete catalog' : confirming.change.listed === false ? 'Take off the store' : 'Set the limit'}
              </Button>
            </div>
          </form>
        )}
      </Dialog>
    </div>
  )
}
