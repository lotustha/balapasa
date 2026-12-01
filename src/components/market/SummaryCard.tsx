import type { ReactNode } from 'react'

// The Marketplace order summary: a card with a heading, rows of figures, the total, and what
// goes under it (the main button from 1024px, a note). No hooks, so the cart, the checkout and a
// server page can all draw it. A row's tone only adds a word's colour; every figure also has its
// sign ("−") and its label, so colour is not the only carrier.

export interface SummaryRow {
  label: ReactNode
  value: ReactNode
  /** 'save': money off. 'muted': a note such as "Worked out at checkout". */
  tone?: 'save' | 'muted'
  /** A smaller row, such as the VAT already inside the prices. */
  small?: boolean
}

export default function SummaryCard({ id, title = 'Order summary', intro, before, rows, totalLabel = 'Total', total, children, className }: {
  /** The heading's id, for the card's aria-labelledby. */
  id: string
  title?: string
  /** A line under the title, such as "5 items". */
  intro?: ReactNode
  /** What comes before the figures, such as the lines and the promo code. */
  before?: ReactNode
  rows: SummaryRow[]
  totalLabel?: string
  total: ReactNode
  children?: ReactNode
  className?: string
}) {
  return (
    <section className={className ? `mk-sum ${className}` : 'mk-sum'} aria-labelledby={id}>
      <h2 id={id} className="mk-sum-h">{title}</h2>
      {intro && <p className="mk-sum-intro">{intro}</p>}
      {before}
      <dl className="mk-sum-rows">
        {rows.map((r, i) => (
          <div key={i} className={['mk-sum-row', r.tone === 'save' && 'mk-sum-save', r.tone === 'muted' && 'mk-sum-muted', r.small && 'mk-sum-small'].filter(Boolean).join(' ')}>
            <dt>{r.label}</dt>
            <dd>{r.value}</dd>
          </div>
        ))}
        <div className="mk-sum-row mk-sum-tot">
          <dt>{totalLabel}</dt>
          <dd>{total}</dd>
        </div>
      </dl>
      {children}
    </section>
  )
}
