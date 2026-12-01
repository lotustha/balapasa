import type { ReactNode } from 'react'
import { ChevronRight, ExternalLink } from 'lucide-react'

// Rows of contact details and links for the Marketplace layout's Contact and social links pages:
// an icon in a quiet square, the name of the channel, its value, and an arrow when the row is a
// link. Each link row is at least 56px tall. No hooks, so a server page renders it. Colours come
// from the --mk-* and --th-* tokens (market.css); a platform's own colour is not used.

export interface LinkRow {
  /** Stable key, such as "email" or "instagram". */
  key: string
  icon: ReactNode
  /** The channel's name: "Email", "Instagram". */
  name: string
  /** What the row says under the name: the address, the number, "Follow us on Instagram". */
  value: string
  href?: string
  /** Opens in a new tab (another site). Readers are told so. */
  external?: boolean
}

export default function LinkRows({ rows, label }: { rows: LinkRow[]; label?: string }) {
  if (rows.length === 0) return null
  return (
    <ul className="mk-rows" aria-label={label}>
      {rows.map(row => {
        const inner = (
          <>
            <span className="mk-rows-ic" aria-hidden="true">{row.icon}</span>
            <span className="mk-rows-t">
              <span className="mk-rows-k">{row.name}</span>
              <span className="mk-rows-v">{row.value}</span>
            </span>
            {row.href && (row.external
              ? <ExternalLink size={16} className="mk-rows-go" aria-hidden="true" />
              : <ChevronRight size={18} className="mk-rows-go" aria-hidden="true" />)}
            {row.href && row.external && <span className="mk-sr"> (opens in a new tab)</span>}
          </>
        )
        return (
          <li key={row.key}>
            {row.href ? (
              <a href={row.href} className="mk-rows-row mk-rows-link"
                {...(row.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>
                {inner}
              </a>
            ) : (
              <div className="mk-rows-row">{inner}</div>
            )}
          </li>
        )
      })}
    </ul>
  )
}
