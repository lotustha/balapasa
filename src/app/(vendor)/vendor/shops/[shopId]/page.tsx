'use client'

import { use, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowLeft, ChevronRight, ClipboardList, Palette, Pause, Play, Trash2 } from 'lucide-react'
import ShopForm from '@/components/vendor/ShopForm'
import DarazConnection from '@/components/vendor/DarazConnection'
import DarazResultNote from '@/components/vendor/DarazResultNote'
import { api, Button, card, ConnectionPill, Dialog, ErrorNote, Loading, OkNote, useLoad, type ConnectionView } from '@/components/vendor/ui'
import { useVendor } from '@/components/vendor/VendorShell'
import BlacklistCard, { type CardEntry } from '@/components/vendor/BlacklistCard'
import SellingSetup from '@/components/vendor/SellingSetup'
import PriceRuleForm, { type ShopRule } from '@/components/vendor/PriceRuleForm'
import PriceRuleText from '@/components/vendor/PriceRuleText'
import StoreStatusCard from '@/components/vendor/StoreStatusCard'
import ShopTools from '@/components/vendor/ShopTools'
import type { FeatureKey } from '@/lib/vendor/features'
import { pauseSentence } from '@/lib/vendor/catalog-view'

export interface ShopFull {
  id: string; name: string; slug: string; phone: string | null; pickupAddress: string | null; status: string
  connection: (ConnectionView & { sellerId: string | null; connectedAt: string | null }) | null
  ordersToday: number; ordersOpen: number
  abilities: { edit: boolean; connect: boolean; manage: boolean; syncLog: boolean; products?: boolean; priceRule?: boolean }
  /** The shop's price rule against Daraz, and whether its Daraz catalog is copied to the website. */
  rule: ShopRule; catalogSync: boolean; isHouse: boolean; catalogSyncedAt?: string | null
  catalogStatus?: string | null; catalogNote?: string | null; connectOpen?: boolean
  /** The shop's active ban, as the seller may read it. */
  ban: (CardEntry & { banId: string; since: string }) | null
  /** What the shop can use of the per-shop features. Only the page's own load carries it. */
  features?: Record<FeatureKey, boolean>
}

export default function ShopPage({ params }: { params: Promise<{ shopId: string }> }) {
  const { shopId } = use(params)
  const router = useRouter()
  const { vendor, vendorBanned, isOwner } = useVendor()
  const { data: shop, error, reload, setData } = useLoad<ShopFull>(`/api/vendor/shops/${shopId}`)
  const [busy, setBusy] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [removing, setRemoving] = useState(false)

  // A saved shop comes back without its features (no save here changes them): keep the loaded ones.
  const keep = (saved: ShopFull) => setData({ ...saved, features: saved.features ?? shop?.features })

  async function setStatus(status: 'ACTIVE' | 'PAUSED') {
    setBusy('status'); setFailed(null); setDone(null)
    try {
      keep(await api<ShopFull>(`/api/vendor/shops/${shopId}`, { method: 'PATCH', body: { status } }))
      setDone(status === 'PAUSED' ? 'Paused. This shop\'s Daraz orders are no longer copied.' : 'Resumed. Orders are copied again from the next run.')
    } catch (e) { setFailed((e as Error).message) } finally { setBusy(null) }
  }

  async function remove() {
    setBusy('remove'); setFailed(null)
    try {
      await api(`/api/vendor/shops/${shopId}`, { method: 'DELETE' })
      router.push('/vendor')
    } catch (e) { setFailed((e as Error).message); setBusy(null) }
  }

  return (
    <div className="p-4 md:p-8 max-w-3xl space-y-6">
      <Link href="/vendor" className="inline-flex items-center gap-1.5 min-h-11 text-sm font-bold text-slate-600 hover:text-slate-900 cursor-pointer">
        <ArrowLeft size={16} aria-hidden="true" />Shops
      </Link>

      {error && <ErrorNote onRetry={reload}>{error === 'Not found' ? 'This shop does not exist, or you do not have access to it.' : error}</ErrorNote>}
      {!shop && !error && <Loading rows={3} />}

      {shop && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h1 className="font-heading font-extrabold text-2xl text-slate-900 break-words">{shop.name}</h1>
              <div className="mt-2"><ConnectionPill shopStatus={shop.status} connection={shop.connection} /></div>
            </div>
            <Link href={`/vendor/orders?shopId=${shop.id}`}
              className="inline-flex items-center justify-center gap-2 min-h-11 px-4 rounded-xl bg-white border border-slate-200 text-sm font-bold text-slate-700 cursor-pointer hover:border-slate-300 hover:bg-slate-50 transition-colors duration-200">
              <ClipboardList size={16} aria-hidden="true" />{shop.ordersOpen} open order{shop.ordersOpen === 1 ? '' : 's'}
            </Link>
          </div>

          {/* Under a seller ban the shell's card already says it: one card, never two. */}
          {shop.ban && !vendorBanned && <BlacklistCard kind="shop" ids={[shop.ban.banId]} reason={shop.ban.reason} vendorNote={shop.ban.vendorNote}
            reviewRequestedAt={shop.ban.reviewRequestedAt} reviewAnswer={shop.ban.reviewAnswer} reviewAnsweredAt={shop.ban.reviewAnsweredAt}
            canAsk={Boolean(isOwner)} onAsked={reload} />}

          {failed && <ErrorNote>{failed}</ErrorNote>}
          {done && <OkNote>{done}</OkNote>}

          <DarazResultNote />
          <DarazConnection shop={shop} onChanged={reload} />

          {/* The shop's prices against Daraz: an owner sets the rule, everyone who sees products reads it. Never a
              shop of the platform vendor: the house shop's prices are in Settings, Daraz, and its others take no rule. */}
          {!vendor.isPlatform && (shop.abilities.priceRule || shop.abilities.products) && (
            <section className={`${card} p-5`} aria-label="Prices against Daraz">
              {shop.abilities.priceRule
                ? <PriceRuleForm<ShopFull> key={`${shop.id}:${shop.rule.mode}:${shop.rule.value}`} shop={shop} onSaved={saved => { keep(saved); setFailed(null) }} onFailed={reload} />
                : <PriceRuleText rule={shop.rule} />}
            </section>
          )}

          <section className={`${card} p-5`} aria-labelledby="details-h">
            <h2 id="details-h" className="font-heading font-bold text-slate-900">Shop details</h2>
            <div className="mt-4">
              {!shop.ban && (shop.abilities.edit
                ? <ShopForm<ShopFull> key={`${shop.id}:${shop.phone}:${shop.pickupAddress}`} shop={shop} onSaved={saved => { keep(saved); setFailed(null); setDone('Saved.') }} />
                : null)}
              {(shop.ban || !shop.abilities.edit) && (
                <dl className="grid gap-4 sm:grid-cols-2 text-sm">
                  <div><dt className="text-slate-500">Phone</dt><dd className="mt-0.5 font-semibold text-slate-900">{shop.phone || 'Not given'}</dd></div>
                  <div><dt className="text-slate-500">Pickup address</dt><dd className="mt-0.5 font-semibold text-slate-900 break-words">{shop.pickupAddress || 'Not given'}</dd></div>
                </dl>
              )}
            </div>
          </section>

          {/* Selling on the website: never for the platform vendor, whose shops sell through the store itself. */}
          {!vendor.isPlatform && (shop.abilities.edit || isOwner) && (
            <SellingSetup key={`${shop.id}:${shop.phone}:${shop.pickupAddress}`} shopId={shop.id} canEdit={shop.abilities.edit && !shop.ban} isOwner={Boolean(isOwner)} onChanged={reload} />
          )}

          {/* The shop's tools, on or locked. Nothing at all while no tool is built, and nothing on a banned shop. */}
          {!shop.ban && <ShopTools features={shop.features} />}

          {/* A banned shop is read-only: no appearance, pause or remove. */}
          {!shop.ban && (shop.abilities.edit && (
            <Link href={`/vendor/shops/${shop.id}/appearance`}
              className={`${card} group flex items-center gap-4 p-5 cursor-pointer hover:border-slate-300 transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary`}>
              <Palette size={22} className="shrink-0 text-slate-500" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className="block font-heading font-bold text-slate-900">Shop appearance</span>
                <span className="mt-1 block text-sm text-slate-600">Logo, cover photo, store page template and colour.</span>
              </span>
              <ChevronRight size={18} className="shrink-0 text-slate-400 group-hover:text-slate-700" aria-hidden="true" />
            </Link>
          ))}

          {/* The shop's holiday and maintenance: the owner sets a holiday, a manager may switch maintenance. */}
          {!shop.ban && ((shop.abilities.edit || shop.abilities.manage) && <StoreStatusCard shopId={shop.id} />)}

          {!shop.ban && (shop.abilities.manage && (
            <section className={`${card} divide-y divide-slate-100`} aria-label="Pause or remove">
              <div className="p-5 flex flex-wrap items-center justify-between gap-4">
                <div className="min-w-0 flex-1 basis-60">
                  <h2 className="font-heading font-bold text-slate-900">{shop.status === 'PAUSED' ? 'Resume this shop' : 'Pause this shop'}</h2>
                  <p className="mt-1 text-sm text-slate-600">{pauseSentence(vendor.isPlatform)}</p>
                </div>
                {shop.status === 'PAUSED'
                  ? <Button variant="quiet" icon={Play} busy={busy === 'status'} onClick={() => setStatus('ACTIVE')}>Resume</Button>
                  : <Button variant="quiet" icon={Pause} busy={busy === 'status'} onClick={() => setStatus('PAUSED')}>Pause</Button>}
              </div>
              <div className="p-5 flex flex-wrap items-center justify-between gap-4">
                <div className="min-w-0 flex-1 basis-60">
                  <h2 className="font-heading font-bold text-slate-900">Remove this shop</h2>
                  <p className="mt-1 text-sm text-slate-600">It disappears from your panel and Daraz is disconnected. Orders already copied are kept on file.</p>
                </div>
                <Button variant="danger" icon={Trash2} onClick={() => setRemoving(true)}>Remove</Button>
              </div>
            </section>
          ))}

          <Dialog title={`Remove ${shop.name}?`} open={removing} onClose={() => setRemoving(false)}>
            <p className="text-sm text-slate-700">The shop leaves your panel and stops syncing. To use the same Daraz account again you will add a new shop.</p>
            {failed && <div className="mt-4"><ErrorNote>{failed}</ErrorNote></div>}
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <Button variant="quiet" onClick={() => setRemoving(false)}>Keep shop</Button>
              <Button variant="danger" busy={busy === 'remove'} onClick={remove}>Remove shop</Button>
            </div>
          </Dialog>
        </>
      )}
    </div>
  )
}
