'use client'

import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { ago, Button } from '@/components/vendor/ui'

interface Props {
  /** The route answering GET { refusal, nextAt } and POST to start: the seller's or the admin's. */
  path: string
  /** May this person press it (an owner, or an admin). Others see the result only. */
  canPress: boolean
  catalog: { status: string | null; note: string | null; syncedAt: string | null }
  /** Where the run's result is listed. */
  logHref?: string
}

type State = { refusal: string | null; nextAt: string | null }

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

/**
 * The shop's last catalog copy from Daraz and "Sync with Daraz now". The run takes a few minutes in
 * the background; its result shows here and in the sync log once it is done.
 */
export default function SyncNow({ path, canPress, catalog, logHref = '/vendor/sync-log' }: Props) {
  const [state, setState] = useState<State | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    let live = true
    fetch(path).then(r => (r.ok ? r.json() : null)).then(s => { if (live && s) setState(s) }).catch(() => {})
    return () => { live = false }
  }, [path])

  async function press() {
    setBusy(true)
    setNote(null)
    try {
      const res = await fetch(path, { method: 'POST' })
      const data = await res.json().catch(() => ({})) as { error?: string; nextAt?: string | null }
      if (res.ok) {
        setNote({ ok: true, text: 'Sync started. It takes a few minutes; the result shows in the sync log.' })
        setState(s => ({ refusal: s?.refusal ?? null, nextAt: data.nextAt ?? null }))
      } else {
        setNote({ ok: false, text: data.error ?? `The sync could not start (${res.status}).` })
        if (data.nextAt) setState(s => ({ refusal: s?.refusal ?? null, nextAt: data.nextAt ?? null }))
      }
    } catch {
      setNote({ ok: false, text: 'The sync could not start. Check your connection and try again.' })
    } finally {
      setBusy(false)
    }
  }

  const waiting = state?.nextAt && new Date(state.nextAt).getTime() > Date.now() ? state.nextAt : null
  const last = catalog.syncedAt
    ? `Products last copied from Daraz ${ago(catalog.syncedAt)}.`
    : 'Products have not been copied from Daraz yet.'

  return (
    <div className="mt-4 border-t border-slate-100 pt-4">
      <p className="text-sm text-slate-700">
        {last}
        {catalog.status === 'FAILED' && <span className="text-red-700"> The last try failed{catalog.note ? `: ${catalog.note}` : '.'}</span>}
      </p>
      {canPress && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button variant="quiet" icon={RefreshCw} busy={busy} onClick={press}
            disabled={busy || !state || Boolean(state.refusal) || Boolean(waiting)}>
            Sync with Daraz now
          </Button>
          {state?.refusal
            ? <span className="text-sm text-slate-600">{state.refusal}</span>
            : waiting && <span className="text-sm text-slate-600">You can sync again at {time(waiting)}.</span>}
        </div>
      )}
      {note && <p role="status" className={`mt-2 text-sm ${note.ok ? 'text-emerald-700' : 'text-red-700'}`}>{note.text}</p>}
      <a href={logHref} className="mt-2 inline-block text-sm font-semibold text-primary underline-offset-2 hover:underline">See the sync log</a>
    </div>
  )
}
