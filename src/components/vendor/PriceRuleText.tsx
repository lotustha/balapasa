import { EXAMPLE_PRICES, ruleWords, workedExample } from '../../../scripts/daraz/shop-rule.mjs'

/** A shop's price rule against Daraz for someone who cannot change it: the rule in words, and a worked example. */
export default function PriceRuleText({ rule }: { rule: { mode: string; value: number } }) {
  return (
    <>
      <h3 className="text-sm font-bold text-slate-800">Your prices here, against Daraz</h3>
      <p className="mt-1 text-sm font-semibold text-slate-900">{ruleWords(rule)}</p>
      <ul className="mt-1 text-sm text-slate-700 tabular-nums space-y-0.5">
        {EXAMPLE_PRICES.map(price => <li key={price}>{workedExample(rule, price, 'price here')}</li>)}
      </ul>
      <p className="mt-1 text-sm text-slate-600">Only an owner of this account can change it.</p>
    </>
  )
}
