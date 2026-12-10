'use client'

import { useState } from 'react'
import { AlertTriangle, Link2, RefreshCw, Unlink } from 'lucide-react'
import { ago, api, Button, card, Dialog, ErrorNote, OkNote, when, type ConnectionView } from '@/components/vendor/ui'
import { useDarazReturn } from '@/components/vendor/useDarazReturn'

interface Props {
  shop: {
    id: string; name: string; status: string
    connection: (ConnectionView & { sellerId: string | null; connectedAt: string | null }) | null
    abilities: { connect: boolean }
  }
  /** The platform's own shops that run the website: reconnect only, never disconnect from here. */
  fixed?: boolean
  onChanged: () => void
}

// Connect and Reconnect leave the site for Daraz's own sign-in page, so they are links, not fetches.
const connectHref = (shopId: string) => `/api/daraz/connect?shopId=${encodeURIComponent(shopId)}`
const linkButton = 'inline-flex items-center justify-center gap-2 min-h-11 px-4 rounded-xl text-sm font-bold cursor-pointer transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'
const primaryLink = `${linkButton} bg-primary text-white hover:bg-primary-dark`

/** A shop's link to its Daraz seller account: connect, reconnect when Daraz stops accepting it, disconnect. */
export default function DarazConnection({ shop, fixed = false, onChanged }: Props) {
  const back = useDarazReturn()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const c = shop.connection
  const connected = c?.status === 'CONNECTED'
  const canConnect = shop.abilities.connect

  async function disconnect() {
    setBusy(true); setFailed(null)
    try {
      await api(`/api/vendor/shops/${shop.id}/daraz`, { method: 'DELETE' })
      setConfirming(false); setDone('Disconnected. This shop\'s Daraz orders are no longer copied.')
      onChanged()
    } catch (e) { setFailed((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <section className={`${card} p-5`} aria-labelledby="daraz-h">
      <h2 id="daraz-h" className="font-heading font-bold text-slate-900">Daraz</h2>

      {back.error && <div className="mt-3"><ErrorNote>{back.error}</ErrorNote></div>}
      {back.connected && !back.error && (
        <div className="mt-3"><OkNote>{back.created ? 'Shop created and connected to Daraz.' : 'Connected to Daraz.'} Orders are copied here within 15 minutes.</OkNote></div>
      )}
      {done && <div className="mt-3"><OkNote>{done}</OkNote></div>}

      {connected ? (
        <>
          <dl className="mt-4 grid gap-4 sm:grid-cols-3 text-sm">
            <div><dt className="text-slate-500">Daraz account</dt><dd className="mt-0.5 font-semibold text-slate-900 break-words">{c.accountName || `Seller ${c.sellerId ?? ''}`}</dd></div>
            <div><dt className="text-slate-500">Connected</dt><dd className="mt-0.5 font-semibold text-slate-900">{when(c.connectedAt)}</dd></div>
            <div><dt className="text-slate-500">Last order sync</dt><dd className="mt-0.5 font-semibold text-slate-900">{ago(c.lastSyncAt)}</dd></div>
          </dl>
          {canConnect && !fixed && (
            <div className="mt-4">
              <Button variant="quiet" icon={Unlink} onClick={() => { setFailed(null); setConfirming(true) }}>Disconnect</Button>
            </div>
          )}
        </>
      ) : c?.status === 'REAUTH_NEEDED' ? (
        <div className="mt-3 flex gap-3 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">
          <AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p>Daraz stopped accepting this shop&apos;s connection, so its orders are not being copied.</p>
            {canConnect
              ? <a href={connectHref(shop.id)} className={`${primaryLink} mt-3`}><RefreshCw size={16} aria-hidden="true" />Reconnect</a>
              : <p className="mt-1">Ask the owner of this account to reconnect it.</p>}
          </div>
        </div>
      ) : (
        <>
          <p className="mt-3 text-sm text-slate-700">
            This shop is not connected to a Daraz seller account{c?.status === 'DISCONNECTED' && c.sellerId ? ' any more' : ' yet'}.
            {canConnect ? ' You sign in on Daraz\'s own page; we never see your Daraz password.' : ' Ask the owner of this account to connect it.'}
          </p>
          {c?.status === 'DISCONNECTED' && c.sellerId && canConnect && (
            <p className="mt-1 text-sm text-slate-600">It can only be connected again to the same Daraz account ({c.accountName || `seller ${c.sellerId}`}).</p>
          )}
          {canConnect && (
            <a href={connectHref(shop.id)} className={`${primaryLink} mt-4`}><Link2 size={16} aria-hidden="true" />Connect Daraz</a>
          )}
        </>
      )}

      <Dialog title={`Disconnect ${shop.name} from Daraz?`} open={confirming} onClose={() => setConfirming(false)}>
        <p className="text-sm text-slate-700">Its Daraz orders stop being copied here. Orders already copied are kept. You can connect it again later, to the same Daraz account only.</p>
        {failed && <div className="mt-4"><ErrorNote>{failed}</ErrorNote></div>}
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button variant="quiet" onClick={() => setConfirming(false)}>Keep connected</Button>
          <Button variant="danger" busy={busy} onClick={disconnect}>Disconnect</Button>
        </div>
      </Dialog>
    </section>
  )
}
