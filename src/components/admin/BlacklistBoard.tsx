'use client'

// The admin blacklist: every product block, shop ban, seller ban and refused identity, active or
// lifted, with the review requests sellers sent. Admins only (the page and every route say so).
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ChevronLeft, ChevronRight, MessageSquareReply, Search, ShieldOff } from 'lucide-react'
import { api, Button, card, Dialog, ErrorNote, inputClass, Loading, OkNote, PageHeader, Pill, Select, useLoad, when } from '@/components/vendor/ui'
import { NoteField } from '@/components/admin/BlacklistDialog'
import {
  ANSWER_MAX, LIFT_NOTE_MAX, LIFT_NOTE_MIN, PRODUCT_REASONS, SHOP_REASONS, validateKeepInput, validateLiftInput, type BlacklistKind,
} from '@/lib/catalog/blacklist'

export type BlacklistTab = 'products' | 'shops' | 'sellers' | 'identities'
export type BlacklistState = 'active' | 'lifted' | 'review'

/** Lift a block or ban with the required note, which the seller never sees. */
export function LiftDialog({ title, text, url, blockIds, onDone, onClose }: {
  title: string; text: string; url: string; blockIds?: string[]; onDone(message: string): void; onClose(): void
}) {
  const [liftNote, setLiftNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const payload = blockIds ? { blockIds, liftNote } : { liftNote }
  const ready = 'value' in validateLiftInput(payload)

  async function submit() {
    if (!ready) return
    setBusy(true); setFailed(null)
    try {
      await api(url, { method: 'POST', body: payload })
      onDone('Lifted.')
    } catch (e) {
      setFailed((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog title={title} open onClose={onClose}>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); void submit() }}>
        <p className="text-sm text-slate-700">{text}</p>
        <NoteField id="lift-note" label="Why it is lifted" value={liftNote} onChange={setLiftNote} max={LIFT_NOTE_MAX}
          hint={`Kept in the history. It also answers an open review request. At least ${LIFT_NOTE_MIN} characters.`} />
        {failed && <ErrorNote>{failed}</ErrorNote>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="quiet" onClick={onClose}>Cancel</Button>
          <Button type="submit" busy={busy} disabled={!ready}>Lift</Button>
        </div>
      </form>
    </Dialog>
  )
}

/** "Keep the block": answers an open review request; the seller reads the answer. */
function KeepDialog({ kind, id, name, onDone, onClose }: { kind: BlacklistKind; id: string; name: string; onDone(message: string): void; onClose(): void }) {
  const [answer, setAnswer] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const ready = 'value' in validateKeepInput({ kind, id, answer })

  async function submit() {
    if (!ready) return
    setBusy(true); setFailed(null)
    try {
      await api('/api/admin/blacklist/keep', { method: 'POST', body: { kind, id, answer } })
      onDone('Answered. The seller has been emailed that it stays.')
    } catch (e) {
      setFailed((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog title={`Keep the block on ${name}`} open onClose={onClose}>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); void submit() }}>
        <p className="text-sm text-slate-700">The seller reads: &ldquo;We looked at your request and the block stays.&rdquo; and then your answer.</p>
        <NoteField id="keep-answer" label="Your answer to the seller" value={answer} onChange={setAnswer} max={ANSWER_MAX} />
        {failed && <ErrorNote>{failed}</ErrorNote>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="quiet" onClick={onClose}>Cancel</Button>
          <Button type="submit" busy={busy} disabled={!ready}>Keep the block</Button>
        </div>
      </form>
    </Dialog>
  )
}

// ── Rows ─────────────────────────────────────────────────────────────────────

interface EntryRow {
  id: string; reason: string; note: string; vendorNote: string | null
  createdBy: string; createdAt: string; liftedAt: string | null; liftedBy: string | null; liftNote: string | null
  reviewRequestedAt: string | null; reviewMessage: string | null
  reviewAnsweredAt: string | null; reviewAnsweredBy: string | null; reviewAnswer: string | null
}
interface ProductRow extends EntryRow { productId: string | null; productName: string; sku: string | null; shopName: string; listingChanged: boolean }
interface ShopRow extends EntryRow { shopId: string | null; shopName: string; vendorId: string; vendorBanId: string | null }
interface SellerRow extends EntryRow { vendorId: string | null; vendorName: string }
interface IdentityRow { id: string; kind: string; value: string; shopBanId: string | null; vendorBanId: string | null; createdAt: string; liftedAt: string | null }
interface Page { rows: unknown[]; total: number; pageSize: number; people: Record<string, string> }

const TABS: { value: BlacklistTab; label: string }[] = [
  { value: 'products', label: 'Products' }, { value: 'shops', label: 'Shops' }, { value: 'sellers', label: 'Sellers' }, { value: 'identities', label: 'Identities' },
]
const STATES: { value: BlacklistState; label: string }[] = [
  { value: 'active', label: 'Active' }, { value: 'lifted', label: 'Lifted' }, { value: 'review', label: 'Review asked' },
]
const IDENTITY_WORD: Record<string, string> = { PHONE: 'Phone', EMAIL: 'Email', PAN: 'PAN number', DARAZ_SELLER: 'Daraz seller id' }
const KIND_OF: Record<Exclude<BlacklistTab, 'identities'>, BlacklistKind> = { products: 'product', shops: 'shop', sellers: 'seller' }

const reasonLabel = (tab: BlacklistTab, reason: string) =>
  (tab === 'products' ? PRODUCT_REASONS[reason as keyof typeof PRODUCT_REASONS]?.label : SHOP_REASONS[reason as keyof typeof SHOP_REASONS]?.label) ?? reason
const isOpen = (r: EntryRow) => !r.liftedAt && !!r.reviewRequestedAt && (!r.reviewAnsweredAt || r.reviewRequestedAt > r.reviewAnsweredAt)
const chip = (active: boolean) =>
  `shrink-0 min-h-11 px-4 rounded-xl text-sm font-bold cursor-pointer transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${active ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 border border-slate-200 hover:border-slate-300'}`
const pageButton = 'inline-flex items-center gap-1 min-h-11 px-3 rounded-xl text-sm font-bold text-slate-700 cursor-pointer hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed'

/** One labelled line of an entry's history. */
function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return <p className="text-sm text-slate-700 break-words"><span className="font-bold text-slate-900">{label} </span>{children}</p>
}

type Acting = { act: 'lift' | 'keep'; tab: Exclude<BlacklistTab, 'identities'>; row: EntryRow; name: string } | null

export default function BlacklistBoard({ initialTab, initialState }: { initialTab: BlacklistTab; initialState: BlacklistState }) {
  const [tab, setTab] = useState<BlacklistTab>(initialTab)
  const [state, setState] = useState<BlacklistState>(initialState)
  const [reason, setReason] = useState('')
  const [typed, setTyped] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [acting, setActing] = useState<Acting>(null)
  const [done, setDone] = useState<string | null>(null)

  useEffect(() => {
    const t = setTimeout(() => { setQuery(typed.trim()); setPage(1) }, 350)
    return () => clearTimeout(t)
  }, [typed])

  const shownState = tab === 'identities' && state === 'review' ? 'active' : state
  const params = new URLSearchParams({ tab, state: shownState, page: String(page) })
  if (query) params.set('q', query)
  if (reason && tab !== 'identities') params.set('reason', reason)
  const { data, error, reload } = useLoad<Page>(`/api/admin/blacklist?${params}`)

  function pickTab(next: BlacklistTab) {
    setTab(next); setReason(''); setPage(1); setDone(null)
    window.history.replaceState(null, '', `?tab=${next}&state=${state}`)
  }
  function pickState(next: BlacklistState) {
    setState(next); setPage(1); setDone(null)
    window.history.replaceState(null, '', `?tab=${tab}&state=${next}`)
  }
  const who = (id: string | null) => (id && data?.people[id]) || 'an admin'
  const finish = (message: string) => { setActing(null); setDone(message); reload() }

  const reasons = tab === 'products'
    ? Object.entries(PRODUCT_REASONS).map(([value, r]) => ({ value, label: r.label }))
    : Object.entries(SHOP_REASONS).map(([value, r]) => ({ value, label: r.label }))
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1

  function entry(r: EntryRow, kindTab: Exclude<BlacklistTab, 'identities'>, name: string, head: React.ReactNode, sub: React.ReactNode, extra?: React.ReactNode, liftBlocked?: string) {
    const open = isOpen(r)
    return (
      <li key={r.id} className="px-4 sm:px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 basis-64">
            <div className="font-bold text-slate-900 break-words">{head}</div>
            <div className="mt-0.5 text-sm text-slate-600 break-words">{sub}</div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Pill tone={r.liftedAt ? 'muted' : 'danger'}>{reasonLabel(kindTab, r.reason)}</Pill>
              {r.liftedAt && <Pill tone="muted">Lifted</Pill>}
              {open && <Pill tone="warn" icon={MessageSquareReply}>Review asked</Pill>}
              {extra}
            </div>
          </div>
          {!r.liftedAt && (
            <div className="flex flex-wrap gap-2">
              {open && <Button variant="quiet" icon={MessageSquareReply} onClick={() => { setDone(null); setActing({ act: 'keep', tab: kindTab, row: r, name }) }}>Keep the block</Button>}
              {liftBlocked
                ? <p className="text-sm text-slate-600 self-center">{liftBlocked}</p>
                : <Button variant="quiet" icon={ShieldOff} onClick={() => { setDone(null); setActing({ act: 'lift', tab: kindTab, row: r, name }) }}>Lift</Button>}
            </div>
          )}
        </div>
        <div className="mt-3 space-y-1.5 pl-3 border-l-2 border-slate-200">
          <Line label="Note:">{r.note}</Line>
          {r.vendorNote && <Line label="Message to the seller:">{r.vendorNote}</Line>}
          <Line label="Placed:">{when(r.createdAt)} by {who(r.createdBy)}</Line>
          {r.reviewRequestedAt && <Line label={`Seller asked ${when(r.reviewRequestedAt)}:`}>{r.reviewMessage}</Line>}
          {r.reviewAnsweredAt && r.reviewAnswer && <Line label={`Answered ${when(r.reviewAnsweredAt)} by ${who(r.reviewAnsweredBy)}:`}>{r.reviewAnswer}</Line>}
          {r.liftedAt && <Line label={`Lifted ${when(r.liftedAt)} by ${who(r.liftedBy)}:`}>{r.liftNote}</Line>}
        </div>
      </li>
    )
  }

  function rowOf(raw: unknown) {
    if (tab === 'products') {
      const r = raw as ProductRow
      const head = r.productId ? <Link href={`/admin/products/${r.productId}/edit`} className="hover:underline underline-offset-2 cursor-pointer">{r.productName}</Link> : r.productName
      return entry(r, 'products', r.productName, head,
        <>{[r.sku && `SKU ${r.sku}`, r.shopName || 'No shop', !r.productId && 'deleted from the website'].filter(Boolean).join(', ')}</>,
        r.listingChanged ? <Pill tone="info">Listing changed on Daraz since the block</Pill> : null)
    }
    if (tab === 'shops') {
      const r = raw as ShopRow
      return entry(r, 'shops', r.shopName, r.shopName,
        <Link href={`/admin/vendors/${r.vendorId}`} className="inline-flex min-h-11 items-center font-bold text-primary hover:text-primary-dark cursor-pointer">Open the seller</Link>,
        r.vendorBanId ? <Pill tone="muted">Part of a seller ban</Pill> : null,
        r.vendorBanId ? 'Lift the seller ban first.' : undefined)
    }
    if (tab === 'sellers') {
      const r = raw as SellerRow
      return entry(r, 'sellers', r.vendorName, r.vendorName,
        r.vendorId ? <Link href={`/admin/vendors/${r.vendorId}`} className="inline-flex min-h-11 items-center font-bold text-primary hover:text-primary-dark cursor-pointer">Open the seller</Link> : 'Seller deleted')
    }
    const r = raw as IdentityRow
    return (
      <li key={r.id} className="px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="font-bold text-slate-900 break-all">{r.value}</p>
          <p className="text-sm text-slate-600">{IDENTITY_WORD[r.kind] ?? r.kind}, from a {r.vendorBanId ? 'seller' : 'shop'} ban, {when(r.createdAt)}</p>
        </div>
        {r.liftedAt ? <Pill tone="muted">Lifted {when(r.liftedAt)}</Pill> : <Pill tone="danger">Refused</Pill>}
      </li>
    )
  }

  const empty = query ? `Nothing matches "${query}".`
    : shownState === 'review' ? 'No seller is waiting for a review.'
      : shownState === 'lifted' ? 'Nothing has been lifted yet.' : 'Nothing is blacklisted here.'
  const actingKind = acting ? KIND_OF[acting.tab] : null

  return (
    <div className="p-4 md:p-8 max-w-5xl space-y-5">
      <PageHeader title="Blacklist" sub="Products blocked from the storefront, banned shops and sellers, and the details refused for new applications." />

      <div role="tablist" aria-label="What to show" className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4 md:mx-0 md:px-0">
        {TABS.map(t => (
          <button key={t.value} type="button" role="tab" aria-selected={tab === t.value} onClick={() => pickTab(t.value)} className={chip(tab === t.value)}>{t.label}</button>
        ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="relative">
          <Search size={17} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input type="search" value={typed} onChange={e => setTyped(e.target.value)} aria-label="Search"
            placeholder={tab === 'products' ? 'Product, SKU, shop or seller' : tab === 'identities' ? 'Phone, email, PAN or seller id' : 'Shop or seller name'}
            className={`${inputClass} pl-10`} />
        </div>
        {tab !== 'identities' && (
          <Select id="bl-filter-reason" label="Reason" compact value={reason} onChange={e => { setReason(e.target.value); setPage(1) }}
            options={[{ value: '', label: 'Every reason' }, ...reasons]} />
        )}
      </div>
      <div role="group" aria-label="State" className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4 md:mx-0 md:px-0">
        {STATES.filter(s => tab !== 'identities' || s.value !== 'review').map(s => (
          <button key={s.value} type="button" aria-pressed={shownState === s.value} onClick={() => pickState(s.value)} className={chip(shownState === s.value)}>{s.label}</button>
        ))}
      </div>

      {done && <OkNote>{done}</OkNote>}
      {error && <ErrorNote onRetry={reload}>{error}</ErrorNote>}
      {!data && !error && <Loading rows={3} />}
      {data && (
        <section className={card} aria-label="Entries">
          {data.rows.length === 0
            ? <p className="px-5 py-12 text-center text-sm text-slate-600">{empty}</p>
            : <ul className="divide-y divide-slate-100">{data.rows.map(rowOf)}</ul>}
          {totalPages > 1 && (
            <nav aria-label="Pages" className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3 border-t border-slate-100">
              <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)} className={pageButton}><ChevronLeft size={16} aria-hidden="true" />Previous</button>
              <p className="text-sm text-slate-600 tabular-nums text-center">Page {page} of {totalPages}, {data.total} entries</p>
              <button type="button" disabled={page >= totalPages} onClick={() => setPage(page + 1)} className={pageButton}>Next<ChevronRight size={16} aria-hidden="true" /></button>
            </nav>
          )}
        </section>
      )}

      {acting?.act === 'lift' && (
        <LiftDialog title={`Lift the ${actingKind === 'product' ? 'block on' : 'ban on'} ${acting.name}`} onClose={() => setActing(null)} onDone={finish}
          text={actingKind === 'product' ? 'It shows on the storefront again once it is active and copied from Daraz.'
            : actingKind === 'shop' ? 'The shop shows again once it is listed, active and copied from Daraz.'
              : 'Its shops banned with it are lifted too, and its details are accepted again unless another ban covers them.'}
          url={actingKind === 'product' ? '/api/admin/blacklist/products/lift' : `/api/admin/blacklist/${acting.tab}/${acting.row.id}/lift`}
          blockIds={actingKind === 'product' ? [acting.row.id] : undefined} />
      )}
      {acting?.act === 'keep' && actingKind && (
        <KeepDialog kind={actingKind} id={acting.row.id} name={acting.name} onClose={() => setActing(null)} onDone={finish} />
      )}
    </div>
  )
}
