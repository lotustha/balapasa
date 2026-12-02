'use client'

import type { ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, CircleSlash } from 'lucide-react'
import PriceRuleForm from '@/components/vendor/PriceRuleForm'
import { ago, card, Pill, when } from '@/components/vendor/ui'
import {
  blockedLine, copyStatus, HOUSE_PRICES, listedLine, NOT_COPIED_TO_SITE, notCopied, priceRuleMode, RULE_APPLIES, ruleExample, ruleText, tierLine, websiteOrdersLine,
  type CatalogShop,
} from '@/lib/vendor/catalog-view'

export type SummaryShop = CatalogShop & { id: string; name: string }

const COPY_ICON = { ok: CheckCircle2, bad: AlertTriangle, muted: CircleSlash }

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="py-3 sm:grid sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-4">
      <dt className="text-sm text-slate-600">{label}</dt>
      <dd className="mt-0.5 sm:mt-0 text-sm font-semibold text-slate-900 break-words">{children}</dd>
    </div>
  )
}

/**
 * What the store knows about one shop's catalog: the last copy from Daraz, whether the shop is
 * listed, its tier and limit, website orders, and the price rule. Only the price rule can be
 * changed here, and only by an owner; the rest is set by the platform.
 */
export default function CatalogSummary<T extends SummaryShop>({ shop, isPlatform, onSaved }: { shop: T; isPlatform: boolean; onSaved: (shop: T) => void }) {
  const copy = copyStatus(shop, isPlatform)
  const rule = priceRuleMode(shop)
  const left = copy ? notCopied(shop.catalogNote) : []

  return (
    <section className={card} aria-labelledby="catalog-h">
      <div className="px-4 sm:px-5 pt-5">
        <h2 id="catalog-h" className="font-heading font-bold text-lg text-slate-900 break-words">{shop.name}</h2>
        <dl className="mt-2 divide-y divide-slate-100">
          <Row label="Copied from Daraz">
            {copy ? (
              <>
                <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
                  <Pill tone={copy.tone} icon={COPY_ICON[copy.tone]}>{copy.label}</Pill>
                  {copy.label === 'OK' && copy.at && <span>{when(copy.at)} <span className="font-normal text-slate-600">({ago(copy.at).toLowerCase()})</span></span>}
                  <span className="tabular-nums">{copy.products}</span>
                  {copy.blocked && <span className="tabular-nums text-red-700">{copy.blocked}</span>}
                </span>
                {copy.hint && <span className="mt-1.5 block font-normal text-slate-600">{copy.hint}</span>}
                {copy.message && (
                  <span className="mt-2 block font-normal">
                    <span role="alert" className="block text-red-700">{copy.message}</span>
                    <span className="mt-1 block text-slate-600">{copy.at ? `Last good copy ${when(copy.at)} (${ago(copy.at).toLowerCase()}).` : 'There has been no good copy yet.'}</span>
                  </span>
                )}
                {copy.held && <span className="mt-2 block rounded-xl bg-amber-50 px-3.5 py-2.5 font-medium text-amber-800">{copy.held}</span>}
              </>
            ) : (
              <>
                <span className="block">{NOT_COPIED_TO_SITE}</span>
                <span className="mt-0.5 block font-normal text-slate-600 tabular-nums">{shop.products} product{shop.products === 1 ? '' : 's'} on the website</span>
                {blockedLine(shop) && <span className="mt-0.5 block font-normal text-red-700 tabular-nums">{blockedLine(shop)}</span>}
              </>
            )}
          </Row>
          <Row label="Listed on the store">{listedLine(shop)}</Row>
          <Row label="Tier">{tierLine(shop)}</Row>
          {/* Read with its label: "Website orders: selling on the website has not opened yet." */}
          <Row label="Website orders"><span className="block tabular-nums first-letter:uppercase">{websiteOrdersLine(shop, isPlatform, Boolean(shop.sellingSince))}</span></Row>
        </dl>
      </div>

      {/* A shop that is not copied has said so above, once; it has no rule to show. */}
      {rule !== 'not-copied' && <div className="px-4 sm:px-5 py-5 border-t border-slate-100">
        {rule === 'form' ? (
          <PriceRuleForm key={shop.id} shop={shop} onSaved={onSaved} />
        ) : (
          <>
            <h3 className="text-sm font-bold text-slate-800">Price rule</h3>
            {rule === 'house' && <p className="mt-1 text-sm text-slate-700">{HOUSE_PRICES}</p>}
            {rule === 'text' && (
              <>
                <p className="mt-1 text-sm font-semibold text-slate-900">{ruleText(shop.pricePercent)}</p>
                <p className="mt-1 text-sm text-slate-700">{ruleExample(shop.pricePercent)}</p>
                <p className="mt-1 text-sm text-slate-600">{RULE_APPLIES}. Only an owner of this account can change it.</p>
              </>
            )}
          </>
        )}
      </div>}

      {left.length > 0 && (
        <ul className="px-4 sm:px-5 pb-5 space-y-2" aria-label="Products that were not copied">
          {left.map(group => (
            <li key={group.reason} className="flex gap-3 rounded-xl bg-amber-50 px-3.5 py-3 text-sm text-amber-900">
              <AlertTriangle size={17} className="shrink-0 mt-0.5" aria-hidden="true" />
              <div className="min-w-0">
                <p className="font-bold">{group.text}</p>
                {group.names.length > 0 && <p className="mt-0.5 break-words">{group.names.join('; ')}</p>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
