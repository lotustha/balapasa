'use client'

// The Credit page (owners): what the account holds and what is held for open orders, the floor
// at which shops stop taking orders, rate notices, top-ups, credit back, the ledger in words and
// the rates. A suspended vendor's owner sees it too, without the top-up form.
import { useState } from 'react'
import { ChevronLeft, ChevronRight, Info, X } from 'lucide-react'
import { api, Button, card, ErrorNote, Loading, NotInPanel, PageHeader, Pill, useLoad, when } from '@/components/vendor/ui'
import { useVendor } from '@/components/vendor/VendorShell'
import { CreditBack, TopUpForm, WAITING, type TopUpInfo } from '@/components/vendor/TopUpForm'
import { formatPaisa } from '@/lib/vendor/topup-rules'

interface TopUpRow {
  id: string; method: string; amountPaisa: number; approvedPaisa: number | null; reference: string; status: string
  createdAt: string; decidedAt: string | null; decisionNote: string | null
}
interface WithdrawalRow {
  id: string; amountPaisa: number; payTo: string; status: string; createdAt: string; decidedAt: string | null
  paymentReference: string | null; decisionNote: string | null
}
interface Credit {
  balancePaisa: number; heldPaisa: number; availablePaisa: number; floorPaisa: number; level: 'ok' | 'low' | 'stopped'
  rates: { defaultBps: number; vendorBps: number | null; categories: { name: string; bps: number }[] }
  topUp: TopUpInfo; creditBack: string; rateNotices: { text: string; effectiveAt: string }[]
  withdrawals: WithdrawalRow[]; topUps: TopUpRow[]; withdrawalRefusal: string | null
}
interface Entry {
  seq: string; kind: string; text: string; createdAt: string; availableDeltaPaisa: number; availableAfterPaisa: number
}
interface Entries { entries: Entry[]; total: number; page: number; totalPages: number }

const pct = (bps: number) => `${Number((bps / 100).toFixed(2))}%`
const signed = (paisa: number) => (paisa > 0 ? `+${formatPaisa(paisa)}` : formatPaisa(paisa))

const STATUS: Record<string, { tone: 'warn' | 'ok' | 'bad' | 'muted'; word: string }> = {
  PENDING: { tone: 'warn', word: 'Waiting for approval' },
  APPROVED: { tone: 'ok', word: 'Approved' },
  PAID: { tone: 'ok', word: 'Paid' },
  REJECTED: { tone: 'bad', word: 'Rejected' },
  CANCELLED: { tone: 'muted', word: 'Cancelled' },
}
const StatusPill = ({ status }: { status: string }) => {
  const s = STATUS[status] ?? { tone: 'muted' as const, word: status }
  return <Pill tone={s.tone}>{s.word}</Pill>
}

function Section({ id, title, sub, children }: { id?: string; title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section id={id} className={`${card} p-4 sm:p-5 scroll-mt-20`} aria-labelledby={`${id ?? title}-h`}>
      <h2 id={`${id ?? title}-h`} className="font-heading font-bold text-lg text-slate-900">{title}</h2>
      {sub && <p className="mt-1 text-sm text-slate-600 max-w-prose">{sub}</p>}
      <div className="mt-4">{children}</div>
    </section>
  )
}

/**
 * The figures as the sum they are: balance less what is held for open orders is what the shops
 * can still take orders against. Available is the figure that matters, so it leads.
 */
function Figures({ credit }: { credit: Credit }) {
  const tone = credit.level === 'stopped' ? 'text-red-700' : credit.level === 'low' ? 'text-amber-800' : 'text-slate-900'
  return (
    <section className={`${card} p-4 sm:p-6`} aria-label="Your credit">
      <p className="text-sm font-bold text-slate-600">Available credit</p>
      <p className={`mt-1 font-heading font-extrabold text-4xl sm:text-5xl tabular-nums tracking-tight ${tone}`}>{formatPaisa(credit.availablePaisa)}</p>
      <dl className="mt-4 grid grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 max-w-sm text-sm tabular-nums">
        <dt className="text-slate-600">Balance</dt><dd className="text-right font-semibold text-slate-900">{formatPaisa(credit.balancePaisa)}</dd>
        <dt className="text-slate-600">Held for open orders</dt><dd className="text-right font-semibold text-slate-900">{credit.heldPaisa ? `-${formatPaisa(credit.heldPaisa)}` : formatPaisa(0)}</dd>
        <dt className="pt-1.5 border-t border-slate-200 font-bold text-slate-800">Available</dt>
        <dd className="pt-1.5 border-t border-slate-200 text-right font-bold text-slate-900">{formatPaisa(credit.availablePaisa)}</dd>
      </dl>
      <p className="mt-4 text-sm text-slate-700">Your shops stop taking orders when available credit reaches {formatPaisa(credit.floorPaisa)}.</p>
    </section>
  )
}

/** One banner per rate change, dismissed for this browser. */
function RateNotices({ notices }: { notices: Credit['rateNotices'] }) {
  const key = (n: { text: string; effectiveAt: string }) => `vendor-rate-notice:${n.effectiveAt}:${n.text}`
  const [hidden, setHidden] = useState<string[]>(() => {
    if (typeof window === 'undefined') return []
    return notices.map(key).filter(k => window.localStorage.getItem(k) === '1')
  })
  const shown = notices.filter(n => !hidden.includes(key(n)))
  if (!shown.length) return null
  return (
    <div className="space-y-2">
      {shown.map(n => (
        <div key={key(n)} role="status" className="flex items-start gap-3 pl-4 pr-1.5 py-1.5 rounded-xl bg-blue-50 text-blue-900 text-sm font-medium">
          <Info size={17} className="shrink-0 mt-2.5" aria-hidden="true" />
          <p className="flex-1 min-w-0 py-2">{n.text}</p>
          <button type="button" aria-label="Dismiss" onClick={() => { window.localStorage.setItem(key(n), '1'); setHidden(h => [...h, key(n)]) }}
            className="shrink-0 w-11 h-11 flex items-center justify-center rounded-lg hover:bg-blue-100 cursor-pointer focus-visible:outline-2 focus-visible:outline-primary">
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  )
}

function Rates({ rates }: { rates: Credit['rates'] }) {
  const own = rates.vendorBps
  return (
    <div className="space-y-3 text-sm">
      <p className="text-slate-800">Your rate: <span className="font-bold">{pct(own ?? rates.defaultBps)}</span> of the items&apos; price. Delivery is not charged.</p>
      {own === null && rates.categories.length > 0 && (
        <>
          <p className="text-slate-600">These categories have their own rate, which applies to your items in them:</p>
          <table className="w-full max-w-md">
            <thead className="sr-only"><tr><th>Category</th><th>Rate</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {rates.categories.map(c => (
                <tr key={c.name}><td className="py-2 pr-4 text-slate-800 break-words">{c.name}</td><td className="py-2 text-right font-bold tabular-nums text-slate-900">{pct(c.bps)}</td></tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <p className="text-slate-600">The rate in force when an order is placed is the one it keeps. A change is announced by mail with the day it takes effect.</p>
    </div>
  )
}

function Ledger() {
  const [page, setPage] = useState(1)
  const { data, error, reload } = useLoad<Entries>(`/api/vendor/credit/entries?page=${page}`)
  if (error) return <ErrorNote onRetry={reload}>{error}</ErrorNote>
  if (!data) return <Loading rows={2} />
  if (data.entries.length === 0) return <p className="text-sm text-slate-600">Nothing yet. Approved top-ups and the commission on your website orders appear here.</p>
  return (
    <>
      <ul className="divide-y divide-slate-100 -mx-4 sm:-mx-5">
        {data.entries.map(e => (
          <li key={e.seq} className="px-4 sm:px-5 py-3 flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
            <div className="min-w-0 flex-1 basis-56">
              <p className="text-sm font-semibold text-slate-900 break-words">{e.text}</p>
              <p className="mt-0.5 text-sm text-slate-500">{when(e.createdAt)}</p>
            </div>
            <div className="text-right tabular-nums">
              <p className={`text-sm font-bold ${e.availableDeltaPaisa < 0 ? 'text-slate-900' : e.availableDeltaPaisa > 0 ? 'text-green-800' : 'text-slate-500'}`}>{e.availableDeltaPaisa === 0 ? 'No change' : signed(e.availableDeltaPaisa)}</p>
              <p className="mt-0.5 text-sm text-slate-600">{formatPaisa(e.availableAfterPaisa)} available after</p>
            </div>
          </li>
        ))}
      </ul>
      {data.totalPages > 1 && (
        <nav aria-label="Ledger pages" className="mt-3 pt-3 flex items-center justify-between gap-3 border-t border-slate-100">
          <Button variant="quiet" icon={ChevronLeft} disabled={data.page <= 1} onClick={() => setPage(data.page - 1)}>Newer</Button>
          <p className="text-sm text-slate-600 tabular-nums">Page {data.page} of {data.totalPages}</p>
          <Button variant="quiet" disabled={data.page >= data.totalPages} onClick={() => setPage(data.page + 1)}>Older<ChevronRight size={16} aria-hidden="true" /></Button>
        </nav>
      )}
    </>
  )
}

function Requests<T extends { id: string; status: string; createdAt: string; decisionNote: string | null }>({ rows, empty, line, cancelPath, canCancel, onChanged }:
  { rows: T[]; empty: string; line: (r: T) => React.ReactNode; cancelPath: (id: string) => string; canCancel: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  async function cancel(id: string) {
    setBusy(id); setFailed(null)
    try { await api(cancelPath(id), { method: 'DELETE' }); onChanged() } catch (e) { setFailed((e as Error).message); onChanged() } finally { setBusy(null) }
  }
  if (!rows.length) return <p className="text-sm text-slate-600">{empty}</p>
  return (
    <>
      {failed && <div className="mb-3"><ErrorNote>{failed}</ErrorNote></div>}
      <ul className="divide-y divide-slate-100 -mx-4 sm:-mx-5">
        {rows.map(r => (
          <li key={r.id} className="px-4 sm:px-5 py-3 flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 basis-56 text-sm">
              <div className="flex flex-wrap items-center gap-2"><StatusPill status={r.status} /><span className="text-slate-500">{when(r.createdAt)}</span></div>
              <div className="mt-1.5 text-slate-800 break-words">{line(r)}</div>
              {r.status === 'PENDING' && <p className="mt-1 text-slate-600">{WAITING}</p>}
              {r.decisionNote && <p className="mt-1 text-slate-700 break-words">Note from us: {r.decisionNote}</p>}
            </div>
            {canCancel && r.status === 'PENDING' && <Button variant="quiet" busy={busy === r.id} onClick={() => cancel(r.id)}>Cancel request</Button>}
          </li>
        ))}
      </ul>
    </>
  )
}

function Board() {
  const { vendor, vendorBanned } = useVendor()
  const { data: credit, error, reload } = useLoad<Credit>('/api/vendor/credit')
  // A suspended or banned seller's owner reads the page and may ask for credit back; nothing else.
  const active = vendor.status === 'ACTIVE' && !vendorBanned
  return (
    <div className="p-4 md:p-8 max-w-3xl space-y-5">
      <PageHeader title="Credit" sub="Prepaid credit pays the commission on your website orders. One balance serves all your shops." />
      {error && <ErrorNote onRetry={reload}>{error}</ErrorNote>}
      {!credit && !error && <Loading rows={3} />}
      {credit && (
        <>
          <RateNotices notices={credit.rateNotices} />
          <Figures credit={credit} />
          {active && (
            <Section id="top-up" title="Top up" sub={`Pay us, then send the receipt here. Credit is added when we approve it.`}>
              <TopUpForm info={credit.topUp} creditBack={credit.creditBack} onSent={reload} />
            </Section>
          )}
          <Section id="top-ups" title="Top-up requests">
            <Requests rows={credit.topUps} empty="No top-ups yet." canCancel={active} onChanged={reload}
              cancelPath={id => `/api/vendor/credit/top-ups/${id}`}
              line={t => (
                <>
                  <span className="font-bold tabular-nums">{formatPaisa(t.approvedPaisa ?? t.amountPaisa)}</span>
                  {t.approvedPaisa !== null && t.approvedPaisa !== t.amountPaisa && <span className="text-slate-600"> (you sent {formatPaisa(t.amountPaisa)})</span>}
                  <span className="text-slate-600">, {t.method === 'WALLET_QR' ? 'wallet QR' : 'bank transfer'}, reference {t.reference}</span>
                </>
              )} />
          </Section>
          <Section id="credit-back" title="Credit back" sub="Ask for credit you have not used. We pay it back by bank transfer.">
            <CreditBack availablePaisa={credit.availablePaisa} refusal={credit.withdrawalRefusal} onSent={reload} />
            {credit.withdrawals.length > 0 && (
              <div className="mt-4">
                {/* Whoever may ask for credit back (a suspended owner too) may take the request back. */}
                <Requests rows={credit.withdrawals} empty="" canCancel onChanged={reload}
                  cancelPath={id => `/api/vendor/credit/withdrawals/${id}`}
                  line={w => (
                    <>
                      <span className="font-bold tabular-nums">{formatPaisa(w.amountPaisa)}</span>
                      <span className="text-slate-600"> to {w.payTo}</span>
                      {w.paymentReference && <span className="block mt-0.5 text-slate-700">Payment reference {w.paymentReference}</span>}
                    </>
                  )} />
              </div>
            )}
          </Section>
          <Section id="ledger" title="Ledger" sub="Every change to your credit, newest first.">
            <Ledger />
          </Section>
          <Section id="rates" title="Commission">
            <Rates rates={credit.rates} />
          </Section>
        </>
      )}
    </div>
  )
}

export default function CreditSummary() {
  const { vendor, can } = useVendor()
  // The platform vendor has no credit at all; a manager or packer has no Credit page.
  if (vendor.isPlatform) return <NotInPanel />
  if (!can.credit) return <NotInPanel title="Only the owner can see credit">Credit and top-ups are the account owner&apos;s. Ask the owner if your shops are low on credit.</NotInPanel>
  return <Board />
}
