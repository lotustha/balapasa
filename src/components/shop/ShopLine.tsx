import { Store } from 'lucide-react'

// The shop under a card's price: a small store icon and the name on one line, cut with an
// ellipsis when long. It is text, not a link: the card around it is already one link.
// The height is fixed, and kept when there is no name, so the cards of a row stay aligned.

export default function ShopLine({ name, className = '' }: { name: string | null | undefined; className?: string }) {
  return (
    <p className={`flex h-4 min-w-0 items-center gap-1 text-[11px] font-medium leading-4 text-slate-500 ${className}`} data-shop-line="">
      {name ? (
        <>
          <Store size={11} className="shrink-0 text-slate-400" aria-hidden="true" />
          <span className="sr-only">Sold by </span>
          <span className="min-w-0 truncate">{name}</span>
        </>
      ) : null}
    </p>
  )
}
