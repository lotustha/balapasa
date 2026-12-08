'use client'

import { inputClass, Select } from '@/components/vendor/ui'

// The "how far from Daraz" control shared by a shop's price rule and one product's own rule: a number, a
// percent or rupees, and Below or Above Daraz. The draft is the one daraz-price-card.mjs reads (ruleOfDraft).

export type Direction = 'above' | 'below'
export interface RuleDraft { choice: string; direction: Direction; amount: string }

const DIRECTIONS = [{ value: 'below', label: 'Below Daraz' }, { value: 'above', label: 'Above Daraz' }] as const

/** The number and the side, for a draft whose choice is PERCENT or AMOUNT. `id` prefixes the two fields' ids. */
export default function RuleControl({ id, draft, onChange, disabled }: {
  id: string; draft: RuleDraft; onChange: (patch: Partial<RuleDraft>) => void; disabled?: boolean
}) {
  const percent = draft.choice === 'PERCENT'
  return (
    <div className="flex flex-wrap items-end gap-2">
      <div>
        <label htmlFor={`${id}-amount`} className="sr-only">{percent ? 'Percent' : 'Rupees'}</label>
        <div className="relative w-32">
          {!percent && <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-500 pointer-events-none" aria-hidden="true">Rs</span>}
          <input id={`${id}-amount`} type="text" inputMode={percent ? 'decimal' : 'numeric'} autoComplete="off" maxLength={7} disabled={disabled}
            value={draft.amount} onChange={e => onChange({ amount: e.target.value })}
            className={`${inputClass} font-bold tabular-nums ${percent ? 'pr-9' : 'pl-11'}`} />
          {percent && <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-500 pointer-events-none" aria-hidden="true">%</span>}
        </div>
      </div>
      <Select id={`${id}-side`} label="Below or above Daraz" compact className="w-44" disabled={disabled}
        value={draft.direction} onChange={e => onChange({ direction: e.target.value as Direction })} options={DIRECTIONS} />
    </div>
  )
}
