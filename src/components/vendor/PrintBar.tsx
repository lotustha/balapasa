'use client'

// The bar shown while orders are ticked, the print dialog behind its Print button, the hidden form
// that sends a print, and the line that says what a print marked. What is due, printed or waiting
// always comes fresh from the server (the `ticked` route); this file only counts and sends.
import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Loader2, Printer } from 'lucide-react'
import { api, Button, Dialog, ErrorNote, OkNote } from '@/components/vendor/ui'
import {
  DEFAULT_PAPER, KIND_TITLE, PAPERS, choices, markOf, outcome, paperOf, resultLine,
  type Choice, type Kind, type Paper, type TickedOrder, type TickedShop,
} from '@/lib/vendor/print-choices'

export type Ticks = Map<string, { externalId: string }>
interface Answer { orders: TickedOrder[]; shops: TickedShop[] }
interface Sent { id: string; externalId: string; mark: string | null }
interface Wait { kind: Kind; sent: Sent[] }
interface Result { kind: Kind; marked: Sent[]; notMarked: number }

const KINDS: Kind[] = ['label', 'invoice', 'pick-list']
const PAPER_KEY = 'vendor-label-paper'
const ASK_AT_ONCE = 1000      // the `ticked` route's ceiling
const MARK_AT_ONCE = 200      // the `print-marks` route's ceiling
const UNLOCK_AFTER_MS = 15_000
const CHECK_EVERY_MS = 5_000
const GIVE_UP_AFTER_MS = 90_000
const TOO_MANY_SITE = 'Print up to 200 orders at a time. Untick some first.'

const chunks = <T,>(list: T[], size: number) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size))

/** Marks and states of these orders, as the server sees them now. Orders that are not the caller's are absent. */
async function askTicked(ids: string[]): Promise<Answer> {
  const orders: TickedOrder[] = []
  const shops = new Map<string, TickedShop>()
  for (const part of chunks(ids, ASK_AT_ONCE)) {
    const answer = await api<Answer>('/api/vendor/orders/ticked', { method: 'POST', body: { orderIds: part } })
    orders.push(...answer.orders)
    for (const shop of answer.shops) shops.set(shop.id, shop)
  }
  return { orders, shops: [...shops.values()] }
}

async function setMarks(ids: string[], kind: Kind, printed: boolean): Promise<number> {
  let updated = 0
  for (const part of chunks(ids, MARK_AT_ONCE)) {
    updated += (await api<{ updated: number }>('/api/vendor/orders/print-marks', { method: 'POST', body: { orderIds: part, kind, printed } })).updated
  }
  return updated
}

const orders = (n: number) => `${n} order${n === 1 ? '' : 's'}`

type BarProps = { ticked: Ticks; visibleIds: string[]; onTicked: (update: (prev: Ticks) => Ticks) => void; onReload: () => void }

/**
 * The print bar of an orders list. `source` says which: "daraz" (the default, piece 2's Daraz orders,
 * unchanged) or "site" (website orders: our own label, the vendor's invoice and the pick list).
 */
export default function PrintBar({ source = 'daraz', ...props }: BarProps & { source?: 'daraz' | 'site' }) {
  return source === 'site' ? <SitePrintBar {...props} /> : <DarazPrintBar {...props} />
}

function DarazPrintBar({ ticked, visibleIds, onTicked, onReload }: BarProps) {
  const form = useRef<HTMLFormElement>(null)
  const [open, setOpen] = useState(false)
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [paper, setPaper] = useState<Paper>(DEFAULT_PAPER)
  const [locked, setLocked] = useState(false)
  const [sentNote, setSentNote] = useState(false)
  const [wait, setWait] = useState<Wait | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const [markKind, setMarkKind] = useState<Kind>('label')
  const [busy, setBusy] = useState<'mark' | 'unmark' | 'undo' | null>(null)
  const [markNote, setMarkNote] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  // The latest callbacks, so the wait below is not restarted (and its clocks reset) by a re-render.
  const page = useRef({ onTicked, onReload })
  useEffect(() => { page.current = { onTicked, onReload } })

  async function load() {
    setAnswer(null); setLoadError(null)
    try {
      const fresh = await askTicked([...ticked.keys()])
      // A tick whose order did not come back is dropped: it is gone, or no longer the caller's.
      const known = new Set(fresh.orders.map(o => o.id))
      onTicked(prev => [...prev.keys()].every(id => known.has(id)) ? prev : new Map([...prev].filter(([id]) => known.has(id))))
      setAnswer(fresh)
    } catch (e) { setLoadError((e as Error).message) }
  }

  function openDialog() {
    try { setPaper(paperOf(window.localStorage.getItem(PAPER_KEY))) } catch { /* storage switched off: the default paper */ }
    setMarkNote(null); setActionError(null); setSentNote(false)
    setOpen(true)
    void load()
  }

  function choosePaper(value: Paper) {
    setPaper(value)
    try { window.localStorage.setItem(PAPER_KEY, value) } catch { /* not remembered, still used */ }
  }

  /** Sends the print as a real form post, so the answer opens as its own page under its own headers. */
  function send(kind: Kind, choice: Choice) {
    const el = form.current
    if (!el || !answer || locked || choice.blocked || choice.ids.length === 0) return
    const set = (name: string, value: string) => { (el.elements.namedItem(name) as HTMLInputElement).value = value }
    set('kind', kind); set('ids', choice.ids.join(',')); set('paper', kind === 'label' ? paper : '')
    set('reprint', choice.reprint ? '1' : ''); set('ask', choice.ask ? '1' : '')
    el.requestSubmit()

    const byId = new Map(answer.orders.map(o => [o.id, o]))
    const sent = choice.ids.flatMap(id => { const o = byId.get(id); return o ? [{ id, externalId: o.externalId, mark: markOf(kind, o) }] : [] })
    setLocked(true); setSentNote(true); setResult(null); setMarkNote(null); setActionError(null)
    setWait({ kind, sent })
  }

  // After a print is sent: ask about the sent orders when the window is back, every few seconds,
  // and one last time. The first answer with a new mark, or the last answer, ends the wait.
  useEffect(() => {
    if (!wait) return
    let alive = true, asking = false
    const finish = (marked: Sent[], notMarked: number) => {
      alive = false
      const done = new Set(marked.map(s => s.id))
      page.current.onTicked(prev => done.size === 0 ? prev : new Map([...prev].filter(([id]) => !done.has(id))))
      setWait(null); setLocked(false); setSentNote(false); setOpen(false)
      setResult({ kind: wait.kind, marked, notMarked })
      page.current.onReload()
    }
    const check = async (last: boolean) => {
      if (!alive || (asking && !last)) return
      asking = true
      try {
        const now = await askTicked(wait.sent.map(s => s.id))
        if (!alive) return
        const o = outcome(wait.kind, wait.sent, now.orders)
        if (o.changed || last) finish(wait.sent.filter(s => o.marked.includes(s.id)), o.notMarked.length)
      } catch {
        if (alive && last) finish([], wait.sent.length)
      } finally { asking = false }
    }
    const back = () => { setLocked(false); void check(false) }
    const visible = () => { if (document.visibilityState === 'visible') back() }
    window.addEventListener('focus', back)
    document.addEventListener('visibilitychange', visible)
    const every = setInterval(() => void check(false), CHECK_EVERY_MS)
    const unlock = setTimeout(() => setLocked(false), UNLOCK_AFTER_MS)
    const end = setTimeout(() => void check(true), GIVE_UP_AFTER_MS)
    return () => {
      alive = false
      window.removeEventListener('focus', back)
      document.removeEventListener('visibilitychange', visible)
      clearInterval(every); clearTimeout(unlock); clearTimeout(end)
    }
  }, [wait])

  async function markAll(printed: boolean) {
    if (!answer) return
    setBusy(printed ? 'mark' : 'unmark'); setMarkNote(null); setActionError(null)
    try {
      const updated = await setMarks(answer.orders.map(o => o.id), markKind, printed)
      setMarkNote(`${KIND_TITLE[markKind]}: ${orders(updated)} marked as ${printed ? 'printed' : 'not printed'}.`)
      setAnswer(await askTicked(answer.orders.map(o => o.id)))
    } catch (e) { setActionError((e as Error).message) }
    setBusy(null)
    onReload()
  }

  async function undo() {
    if (!result) return
    setBusy('undo'); setActionError(null)
    try {
      await setMarks(result.marked.map(s => s.id), result.kind, false)
      onTicked(prev => new Map([...prev, ...result.marked.map(s => [s.id, { externalId: s.externalId }] as const)]))
      setResult(null)
    } catch (e) { setActionError((e as Error).message) }
    setBusy(null)
    onReload()
  }

  const shown = ticked.size > 0 || wait !== null || result !== null
  const elsewhere = [...ticked.keys()].filter(id => !visibleIds.includes(id)).length
  const warnings = answer?.shops.filter(s => s.warning) ?? []

  return (
    <>
      {/* Always in the page, never shown: a print is this form submitted from a click. */}
      <form ref={form} method="post" action="/api/vendor/orders/print" target="_blank" {...{ rel: 'noopener' }} className="hidden" aria-hidden="true">
        <input type="hidden" name="kind" /><input type="hidden" name="ids" /><input type="hidden" name="paper" />
        <input type="hidden" name="reprint" /><input type="hidden" name="ask" />
      </form>

      {shown && (
        <>
          {/* Keeps the pager and the last rows clear of the fixed bar. */}
          <div aria-hidden="true" className={result ? 'h-48' : 'h-24'} />
          <section aria-label="Ticked orders"
            className="fixed z-30 inset-x-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] md:left-[17rem] md:right-8 md:bottom-4 md:max-w-[60rem] rounded-2xl bg-slate-900 text-white shadow-xl">
            {result && (
              <div role="status" className="px-4 pt-3.5 pb-3 border-b border-white/15 text-sm">
                <p className="font-semibold">{resultLine(result.kind, result.marked.length, result.notMarked)}{result.marked.length > 0 && ' Did they print?'}</p>
                {result.marked.length > 0 ? (
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <Button variant="quiet" onClick={() => setResult(null)} disabled={busy === 'undo'}>Yes</Button>
                    <Button variant="quiet" busy={busy === 'undo'} onClick={undo}>No, unmark them</Button>
                  </div>
                ) : (
                  <Button variant="quiet" className="mt-2.5" onClick={() => setResult(null)}>OK</Button>
                )}
                {actionError && !open && <p role="alert" className="mt-2 font-semibold text-red-200">{actionError}</p>}
              </div>
            )}
            <div className="flex items-center gap-2 px-4 py-2.5">
              <p className="flex-1 min-w-0 text-sm leading-snug">
                <span className="block font-bold tabular-nums">{ticked.size} ticked</span>
                {elsewhere > 0 && <span className="block text-slate-200 tabular-nums">{elsewhere} not on this page</span>}
                {wait && !open && (
                  <span className="flex items-center gap-1.5 text-slate-200">
                    <Loader2 size={13} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />Checking what was printed
                  </span>
                )}
              </p>
              {ticked.size > 0 && (
                <>
                  <button type="button" onClick={() => onTicked(() => new Map())}
                    className="min-h-11 px-3 rounded-xl text-sm font-bold text-white cursor-pointer transition-colors duration-200 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
                    Clear
                  </button>
                  <Button icon={Printer} onClick={openDialog}>Print</Button>
                </>
              )}
            </div>
          </section>
        </>
      )}

      <Dialog title="Print ticked orders" open={open} onClose={() => setOpen(false)}>
        {loadError && <ErrorNote onRetry={load}>{loadError}</ErrorNote>}
        {!answer && !loadError && (
          <p role="status" aria-busy="true" className="flex items-center gap-2 py-8 text-sm text-slate-600">
            <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />Checking these orders
          </p>
        )}
        {answer && answer.orders.length === 0 && (
          <p className="text-sm text-slate-700">These orders could not be found, so they were unticked. Tick them again from the list.</p>
        )}
        {answer && answer.orders.length > 0 && (
          <div className="space-y-5">
            {warnings.length > 0 && (
              <div role="alert" className="flex gap-2.5 px-4 py-3 rounded-xl bg-amber-50 text-amber-900 text-sm font-medium">
                <AlertTriangle size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
                <div className="space-y-1.5">{warnings.map(s => <p key={s.id}>{s.warning}</p>)}</div>
              </div>
            )}
            <ul className="text-sm text-slate-600 space-y-0.5">
              {answer.shops.map(s => <li key={s.id}>{s.copy}</li>)}
            </ul>
            {sentNote && <p role="status" className="px-4 py-3 rounded-xl bg-blue-50 text-blue-800 text-sm font-medium">Opening in a new tab. A large batch can take up to a minute.</p>}

            {KINDS.map(kind => {
              const c = choices(kind, answer.orders, answer.shops)
              const buttons: [Choice, 'primary' | 'quiet'][] = [[c.fresh, 'primary']]
              if (c.again) buttons.push([c.again, 'quiet'])
              if (c.ask) buttons.push([c.ask, 'quiet'])
              const blocked = buttons.find(([b]) => b.blocked)?.[0].blocked
              return (
                <section key={kind} aria-labelledby={`print-${kind}`} className="pt-4 border-t border-slate-100">
                  <h3 id={`print-${kind}`} className="font-bold text-slate-900">{KIND_TITLE[kind]}</h3>
                  <p className="mt-0.5 text-sm text-slate-700">{c.line}</p>
                  {c.waitingLine && <p className="mt-0.5 text-sm text-slate-700">{c.waitingLine}</p>}
                  {kind === 'label' && (
                    <fieldset className="mt-2">
                      <legend className="text-sm font-bold text-slate-800">Paper</legend>
                      <div className="flex flex-wrap gap-x-4">
                        {PAPERS.map(p => (
                          <label key={p.value} className="inline-flex items-center gap-2 min-h-11 text-sm text-slate-800 cursor-pointer">
                            <input type="radio" name="label-paper" value={p.value} checked={paper === p.value} onChange={() => choosePaper(p.value)} className="w-4 h-4 accent-primary" />
                            {p.label}
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  )}
                  <div className="mt-2 flex flex-wrap gap-2">
                    {buttons.map(([b, variant]) => (
                      <Button key={b.text} variant={variant} disabled={locked || b.ids.length === 0 || b.blocked !== null} onClick={() => send(kind, b)}>{b.text}</Button>
                    ))}
                  </div>
                  {blocked && <p className="mt-2 text-sm font-medium text-amber-800">{blocked}</p>}
                </section>
              )
            })}

            <section aria-labelledby="print-by-hand" className="pt-4 border-t border-slate-100">
              <h3 id="print-by-hand" className="font-bold text-slate-900">Printed somewhere else?</h3>
              <label htmlFor="mark-kind" className="mt-0.5 block text-sm text-slate-700">Set or clear the mark on all {orders(answer.orders.length)} ticked, for</label>
              <select id="mark-kind" value={markKind} onChange={e => setMarkKind(e.target.value as Kind)}
                className="mt-2 w-full min-h-11 px-3 rounded-xl border border-slate-200 bg-white text-base text-slate-900 cursor-pointer focus:border-primary focus:outline-2 focus:outline-primary/20">
                {KINDS.map(kind => <option key={kind} value={kind}>{KIND_TITLE[kind]}</option>)}
              </select>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button variant="quiet" busy={busy === 'mark'} disabled={busy !== null} onClick={() => markAll(true)}>Mark as printed</Button>
                <Button variant="quiet" busy={busy === 'unmark'} disabled={busy !== null} onClick={() => markAll(false)}>Mark as not printed</Button>
              </div>
              {markNote && <div className="mt-3"><OkNote>{markNote}</OkNote></div>}
              {actionError && <div className="mt-3"><ErrorNote>{actionError}</ErrorNote></div>}
            </section>
          </div>
        )}
        <div className="mt-5 flex justify-end">
          <Button variant="quiet" onClick={() => setOpen(false)}>Close</Button>
        </div>
      </Dialog>
    </>
  )
}

const SITE_KINDS: { kind: Kind; text: string; hint: string }[] = [
  { kind: 'label', text: 'Print labels', hint: 'One label per order with a tracking number. Orders without one are listed on the page.' },
  { kind: 'invoice', text: 'Print invoices', hint: 'Your invoice for each order, with your shop as the seller. Prints on A4.' },
  { kind: 'pick-list', text: 'Print pick list', hint: 'Everything to pick across the orders not yet handed over. Prints on A4.' },
]
const SITE_RELOAD_AFTER_MS = 4_000

/** Website orders: everything printed is our own page, so there is nothing to ask before sending. */
function SitePrintBar({ ticked, visibleIds, onTicked, onReload }: BarProps) {
  const form = useRef<HTMLFormElement>(null)
  const [open, setOpen] = useState(false)
  const [paper, setPaper] = useState<Paper>(DEFAULT_PAPER)
  const [sent, setSent] = useState<Kind | null>(null)
  const reloadLater = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (reloadLater.current) clearTimeout(reloadLater.current) }, [])

  function openDialog() {
    try { setPaper(paperOf(window.localStorage.getItem(PAPER_KEY))) } catch { /* storage switched off: the default paper */ }
    setSent(null)
    setOpen(true)
  }
  function choosePaper(value: Paper) {
    setPaper(value)
    try { window.localStorage.setItem(PAPER_KEY, value) } catch { /* not remembered, still used */ }
  }
  function send(kind: Kind) {
    const el = form.current
    if (!el || ticked.size === 0) return
    const set = (name: string, value: string) => { (el.elements.namedItem(name) as HTMLInputElement).value = value }
    set('kind', kind); set('ids', [...ticked.keys()].join(',')); set('paper', kind === 'label' ? paper : '')
    el.requestSubmit()
    setSent(kind)
    // The printed marks are stamped before the page opens: show them when the list is read again.
    if (reloadLater.current) clearTimeout(reloadLater.current)
    reloadLater.current = setTimeout(onReload, SITE_RELOAD_AFTER_MS)
  }

  const tooMany = ticked.size > MARK_AT_ONCE
  const elsewhere = [...ticked.keys()].filter(id => !visibleIds.includes(id)).length
  return (
    <>
      <form ref={form} method="post" action="/api/vendor/site-orders/print" target="_blank" {...{ rel: 'noopener' }} className="hidden" aria-hidden="true">
        <input type="hidden" name="kind" /><input type="hidden" name="ids" /><input type="hidden" name="paper" />
      </form>

      {ticked.size > 0 && (
        <>
          <div aria-hidden="true" className="h-24" />
          <section aria-label="Ticked orders"
            className="fixed z-30 inset-x-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] md:left-[17rem] md:right-8 md:bottom-4 md:max-w-[60rem] rounded-2xl bg-slate-900 text-white shadow-xl">
            <div className="flex items-center gap-2 px-4 py-2.5">
              <p className="flex-1 min-w-0 text-sm leading-snug">
                <span className="block font-bold tabular-nums">{ticked.size} ticked</span>
                {elsewhere > 0 && <span className="block text-slate-200 tabular-nums">{elsewhere} not on this page</span>}
              </p>
              <button type="button" onClick={() => onTicked(() => new Map())}
                className="min-h-11 px-3 rounded-xl text-sm font-bold text-white cursor-pointer transition-colors duration-200 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
                Clear
              </button>
              <Button icon={Printer} onClick={openDialog}>Print</Button>
            </div>
          </section>
        </>
      )}

      <Dialog title="Print ticked orders" open={open} onClose={() => setOpen(false)}>
        <div className="space-y-5">
          <p className="text-sm text-slate-700">{orders(ticked.size)} ticked. Each print opens in a new tab and marks the orders as printed.</p>
          {tooMany && <p role="alert" className="px-4 py-3 rounded-xl bg-amber-50 text-amber-900 text-sm font-medium">{TOO_MANY_SITE}</p>}
          {sent && <p role="status" className="px-4 py-3 rounded-xl bg-blue-50 text-blue-800 text-sm font-medium">{KIND_TITLE[sent]}: opening in a new tab.</p>}
          {SITE_KINDS.map(({ kind, text, hint }) => (
            <section key={kind} aria-labelledby={`site-print-${kind}`} className="pt-4 border-t border-slate-100">
              <h3 id={`site-print-${kind}`} className="font-bold text-slate-900">{KIND_TITLE[kind]}</h3>
              <p className="mt-0.5 text-sm text-slate-700">{hint}</p>
              {kind === 'label' && (
                <fieldset className="mt-2">
                  <legend className="text-sm font-bold text-slate-800">Paper</legend>
                  <div className="flex flex-wrap gap-x-4">
                    {PAPERS.map(p => (
                      <label key={p.value} className="inline-flex items-center gap-2 min-h-11 text-sm text-slate-800 cursor-pointer">
                        <input type="radio" name="site-label-paper" value={p.value} checked={paper === p.value} onChange={() => choosePaper(p.value)} className="w-4 h-4 accent-primary" />
                        {p.label}
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
              <div className="mt-2">
                <Button variant={kind === 'label' ? 'primary' : 'quiet'} disabled={tooMany} onClick={() => send(kind)}>{text}</Button>
              </div>
            </section>
          ))}
        </div>
        <div className="mt-5 flex justify-end">
          <Button variant="quiet" onClick={() => setOpen(false)}>Close</Button>
        </div>
      </Dialog>
    </>
  )
}
