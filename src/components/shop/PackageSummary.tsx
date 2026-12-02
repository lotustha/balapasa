'use client'

import Link from 'next/link'
import { AlertCircle, Banknote, Package, X as XIcon } from 'lucide-react'
import { formatPrice } from '@/lib/utils'
import {
  COD_ONLY_LINE, CREDITS_LINE, type SummaryPackage,
} from '@/lib/vendor-orders/checkout-view'

// The checkout's summary when a seller's package is in it (spec, "Checkout summary"): one block
// per package in the server's order, Bala Pasa's first, each with its items, its delivery, its
// total and, for a seller's package, who answers for the items. A package's own refusal stands
// beside it with a Remove button. Nothing here computes a figure: the page and the quote do.

export interface PackageItem { key: string; name: string; quantity: number; lineTotal: number }
export interface HouseAdjustment { label: string; amount: number }

interface Props {
  packages: SummaryPackage[]
  itemsOf: (pkg: SummaryPackage) => PackageItem[]
  /** Bala Pasa's delivery line, e.g. 'Delivery (Pick & Drop)'. */
  houseDeliveryLabel: string
  /** Coupon, automatic discount, gift card and store credit on Bala Pasa's package. */
  houseAdjustments: HouseAdjustment[]
  errors: Record<string, string>
  onRemovePackage: (pkg: SummaryPackage) => void
  blocked: { id: string; name: string; message: string }[]
  onRemoveItem: (id: string) => void
  payLine: string
  notice: string
  /** True while the address is not complete enough to price a seller's delivery. */
  needsAddress: boolean
}

const deliveryText = (p: SummaryPackage, needsAddress: boolean, house: boolean) => {
  if (p.deliveryCharge === null) return needsAddress ? 'Add your address' : house ? 'Choose a delivery option' : 'Not known yet'
  if (p.deliveryCharge === 0) return p.freeOver !== null ? `Free (over ${formatPrice(p.freeOver)})` : 'Free'
  return formatPrice(p.deliveryCharge)
}

export default function PackageSummary(p: Props) {
  const count = p.packages.length
  return (
    <section aria-labelledby="pkg-sum-h" className="min-w-0">
      <h3 id="pkg-sum-h" className="font-heading font-bold text-sm text-slate-900 flex items-center gap-2">
        <Package size={15} className="text-primary shrink-0" aria-hidden="true" />
        {count === 1 ? '1 package' : `${count} packages`} to one address
      </h3>

      {p.notice && (
        <p role="status" className="mt-3 px-3 py-2 rounded-xl bg-primary-bg text-xs font-semibold text-primary leading-relaxed">
          {p.notice}
        </p>
      )}

      {p.blocked.length > 0 && (
        <ul className="mt-3 space-y-2" aria-label="Items that cannot be ordered now">
          {p.blocked.map(b => (
            <li key={b.id} role="alert" className="px-3 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
              <p className="font-semibold break-words">{b.name}</p>
              <p className="mt-0.5 leading-relaxed">{b.message}</p>
              <button type="button" onClick={() => p.onRemoveItem(b.id)}
                className="mt-1.5 inline-flex min-h-11 sm:min-h-0 items-center gap-1 font-bold underline underline-offset-2 hover:text-amber-950 cursor-pointer">
                <XIcon size={12} aria-hidden="true" /> Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      <ol className="mt-3 divide-y divide-dashed divide-slate-200">
        {p.packages.map(pkg => {
          const house = pkg.shopId === null
          const error = pkg.shopId ? p.errors[pkg.shopId] : undefined
          const items = p.itemsOf(pkg)
          return (
            <li key={pkg.key} className="py-4 first:pt-1">
              <h4 className="text-xs font-bold text-slate-800 leading-snug break-words">
                {pkg.slug ? (
                  <>
                    {pkg.head} · Sold by{' '}
                    <Link href={`/shop/${pkg.slug}`} prefetch={false} className="text-primary hover:underline underline-offset-2">
                      {pkg.name}
                    </Link>
                  </>
                ) : pkg.title}
              </h4>
              <ul className="mt-1.5 space-y-0.5">
                {items.map(i => (
                  <li key={i.key} className="flex justify-between gap-3 text-[11px] text-slate-500">
                    <span className="min-w-0 truncate">{i.name} <span className="text-slate-400">x{i.quantity}</span></span>
                    <span className="shrink-0">{formatPrice(i.lineTotal)}</span>
                  </li>
                ))}
              </ul>
              <dl className="mt-2 space-y-1 text-xs">
                <div className="flex justify-between gap-3 text-slate-600">
                  <dt>{pkg.units === 1 ? '1 item' : `${pkg.units} items`}</dt>
                  <dd className="font-semibold text-slate-900">{formatPrice(pkg.subtotal)}</dd>
                </div>
                <div className="flex justify-between gap-3 text-slate-600">
                  <dt>{house ? p.houseDeliveryLabel : 'Delivery'}</dt>
                  <dd className={pkg.deliveryCharge === null ? 'text-slate-400' : 'font-semibold text-slate-900'}>
                    {deliveryText(pkg, p.needsAddress, house)}
                  </dd>
                </div>
                {house && p.houseAdjustments.map(a => (
                  <div key={a.label} className="flex justify-between gap-3 text-green-600">
                    <dt>{a.label}</dt>
                    <dd className="font-semibold">− {formatPrice(a.amount)}</dd>
                  </div>
                ))}
                <div className="flex justify-between gap-3 pt-1 text-slate-900">
                  <dt className="font-bold">Package total</dt>
                  <dd className="font-extrabold">{pkg.total === null ? '—' : formatPrice(pkg.total)}</dd>
                </div>
              </dl>
              {!house && (
                <>
                  <p className="mt-1 text-[11px] font-semibold text-slate-600">Cash on delivery to the courier</p>
                  {pkg.returnsLine && <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">{pkg.returnsLine}</p>}
                </>
              )}
              {error && (
                <div role="alert" className="mt-2 px-3 py-2.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
                  <p className="flex items-start gap-1.5 leading-relaxed">
                    <AlertCircle size={13} className="shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{error}</span>
                  </p>
                  <button type="button" onClick={() => p.onRemovePackage(pkg)}
                    className="mt-1.5 inline-flex min-h-11 sm:min-h-0 items-center gap-1 font-bold underline underline-offset-2 hover:text-red-800 cursor-pointer">
                    <XIcon size={12} aria-hidden="true" /> Remove these items
                  </button>
                </div>
              )}
            </li>
          )
        })}
      </ol>

      <div className="border-t border-slate-100 pt-3 text-xs">
        <p className="text-slate-600">You pay on delivery, per package:</p>
        <p className="mt-0.5 font-heading font-extrabold text-base text-primary break-words">{p.payLine}</p>
        {p.packages.some(x => x.shopId === null) && <p className="mt-2 text-[11px] leading-relaxed text-slate-500">{CREDITS_LINE}</p>}
      </div>
    </section>
  )
}

/** The payment section's words while a seller's package is in the checkout: no choice to make. */
export function CodOnlyLine() {
  return (
    <div className="flex items-start gap-3 px-4 py-3 rounded-2xl bg-slate-50 border border-slate-100">
      <Banknote size={22} className="text-slate-500 shrink-0" aria-hidden="true" />
      <p className="text-sm text-slate-700 leading-relaxed">{COD_ONLY_LINE}</p>
    </div>
  )
}
