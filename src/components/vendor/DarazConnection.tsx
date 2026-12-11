'use client'

import { ago, card, when, type ConnectionView } from '@/components/vendor/ui'
import SyncNow from '@/components/vendor/SyncNow'

interface Props {
  shop: {
    id: string; name: string; status: string
    connection: (ConnectionView & { sellerId: string | null; connectedAt: string | null }) | null
    abilities: { connect: boolean }
    catalogSync?: boolean; catalogStatus?: string | null; catalogNote?: string | null; catalogSyncedAt?: string | null
  }
  onChanged: () => void
}

/**
 * A shop's link to its Daraz seller account. Connecting from here (authorizing on Daraz's own
 * page) arrives once Daraz has confirmed other sellers may authorize this app; until then a shop
 * that is not connected says so plainly.
 */
export default function DarazConnection({ shop }: Props) {
  const c = shop.connection
  const connected = c && c.status === 'CONNECTED'

  return (
    <section className={`${card} p-5`} aria-labelledby="daraz-h">
      <h2 id="daraz-h" className="font-heading font-bold text-slate-900">Daraz</h2>
      {connected ? (
        <dl className="mt-4 grid gap-4 sm:grid-cols-3 text-sm">
          <div><dt className="text-slate-500">Daraz account</dt><dd className="mt-0.5 font-semibold text-slate-900 break-words">{c.accountName || `Seller ${c.sellerId ?? ''}`}</dd></div>
          <div><dt className="text-slate-500">Connected</dt><dd className="mt-0.5 font-semibold text-slate-900">{when(c.connectedAt)}</dd></div>
          <div><dt className="text-slate-500">Last order sync</dt><dd className="mt-0.5 font-semibold text-slate-900">{ago(c.lastSyncAt)}</dd></div>
        </dl>
      ) : null}
      {connected && shop.catalogSync ? (
        <SyncNow path={`/api/vendor/shops/${encodeURIComponent(shop.id)}/daraz/sync`} canPress={shop.abilities.connect}
          catalog={{ status: shop.catalogStatus ?? null, note: shop.catalogNote ?? null, syncedAt: shop.catalogSyncedAt ?? null }} />
      ) : connected ? null : c?.status === 'REAUTH_NEEDED' ? (
        <p className="mt-3 text-sm text-slate-700">
          Daraz stopped accepting this shop&apos;s authorization, so its orders are not being copied.
          {shop.abilities.connect ? ' Reconnecting from here is being set up. Contact us and we will reconnect it for you.' : ' Ask the owner of this account to reconnect it.'}
        </p>
      ) : (
        <p className="mt-3 text-sm text-slate-700">
          This shop is not connected to a Daraz seller account yet.
          {shop.abilities.connect ? ' Connecting from here is being set up with Daraz. We will email you when it is ready.' : ''}
        </p>
      )}
    </section>
  )
}
