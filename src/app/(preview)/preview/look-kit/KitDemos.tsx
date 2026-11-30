'use client'

import { useCallback, useState } from 'react'
import { PauseCircle, ShoppingCart, SlidersHorizontal } from 'lucide-react'
import ActionBar from '@/components/market/ActionBar'
import Sheet from '@/components/market/Sheet'
import { ToastProvider, useToast } from '@/components/market/Toast'
import { Btn, Chip } from '@/components/market/ui'

// The look kit's moving parts: the sheet, the note and removable chips. Sample words only; this
// page is the admin's bench for judging the primitives, not a shop page.

const FILTERS = ['Under Rs. 1,000', 'In stock', 'On sale']

function Demos() {
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const [filters, setFilters] = useState(FILTERS)
  const close = useCallback(() => setOpen(false), [])
  // Which sample action bar is showing (under 1024px only, like the real ones).
  const [bar, setBar] = useState<'product' | 'reason' | null>(null)

  return (
    <div className="mk:flex mk:flex-col mk:gap-4">
      <div className="mk:flex mk:flex-wrap mk:gap-2">
        <Btn icon={<SlidersHorizontal size={18} />} aria-haspopup="dialog" onClick={() => setOpen(true)}>Open a sheet</Btn>
        <Btn icon={<ShoppingCart size={18} />}
          onClick={() => toast.show('Added to cart', { label: 'View cart', href: '/cart' })}>
          Show a note with a button
        </Btn>
        <Btn variant="quiet" onClick={() => toast.show('Saved to your wishlist')}>Show a plain note</Btn>
      </div>
      <div className="mk:flex mk:flex-wrap mk:gap-2">
        <Btn aria-pressed={bar === 'product'} onClick={() => setBar(b => (b === 'product' ? null : 'product'))}>Action bar: product</Btn>
        <Btn aria-pressed={bar === 'reason'} onClick={() => setBar(b => (b === 'reason' ? null : 'reason'))}>Action bar: with a reason</Btn>
      </div>
      <p className="mk:text-mk-muted mk:text-sm">Under 1024px an action bar takes the bottom navigation&apos;s place; from 1024px it is not drawn.</p>
      {bar === 'product' && (
        <ActionBar>
          <ActionBar.Cart />
          <Btn onClick={() => toast.show('Added to cart', { label: 'View cart', href: '/cart' })}>Add to cart</Btn>
          <Btn variant="primary" onClick={() => setBar(null)}>Buy now</Btn>
        </ActionBar>
      )}
      {bar === 'reason' && (
        <ActionBar>
          <ActionBar.Reason icon={PauseCircle}>Sample Shop is not taking orders right now.</ActionBar.Reason>
          <Btn variant="primary" onClick={() => setBar(null)}>Review item</Btn>
        </ActionBar>
      )}
      <div>
        <p className="mk:text-mk-muted mk:text-sm mk:mb-1">Removable chips (press one to remove it)</p>
        <div className="mk-chips">
          {filters.map(f => (
            <Chip key={f} onRemove={() => setFilters(list => list.filter(x => x !== f))} removeLabel={`Remove filter: ${f}`}>{f}</Chip>
          ))}
          {filters.length === 0 && <Btn variant="quiet" onClick={() => setFilters(FILTERS)}>Put the chips back</Btn>}
        </div>
      </div>
      <Sheet open={open} onClose={close} title="Filters"
        footer={<><Btn onClick={close}>Cancel</Btn><Btn variant="primary" onClick={close}>Show results</Btn></>}>
        <p className="mk:text-sm mk:mb-3">
          A native dialog: focus stays inside, Escape closes it, and so does a press outside the panel.
          Focus then goes back to the button that opened it.
        </p>
        <div className="mk:flex mk:flex-col mk:gap-2">
          {['Phones', 'Kitchen', 'Home office', 'Toys', 'Beauty', 'Books'].map(c => (
            <label key={c} className="mk:flex mk:items-center mk:gap-3 mk:min-h-11 mk:cursor-pointer">
              <input type="checkbox" className="mk:size-5 mk:accent-mk-accent" />
              {c}
            </label>
          ))}
        </div>
      </Sheet>
    </div>
  )
}

export default function KitDemos() {
  return (
    <ToastProvider>
      <Demos />
    </ToastProvider>
  )
}
