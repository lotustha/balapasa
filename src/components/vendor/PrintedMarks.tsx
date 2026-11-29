// The three printed marks of one order. Printed papers carry their time in words; the ones not
// printed are named in one plain line, so colour is never the only signal. Spans only: it sits
// inside the row's button.
import { AlertTriangle, CheckCircle2 } from 'lucide-react'
import { Pill, when } from '@/components/vendor/ui'

type State = 'due' | 'printed' | 'waiting' | 'none'
interface Props {
  label: string | null; invoice: string | null; pickList: string | null
  print: { label: State; invoice: State; pickList: State }
}

export default function PrintedMarks({ label, invoice, pickList, print }: Props) {
  const papers: [string, string | null][] = [['Label', label], ['Invoice', invoice], ['Pick list', pickList]]
  const printed = papers.filter(([, at]) => at)
  const missing = papers.filter(([, at]) => !at).map(([name]) => name.toLowerCase())
  const moreLabels = label !== null && print.label === 'due'
  return (
    <span className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1.5">
      {printed.map(([name, at]) => (
        <Pill key={name} tone="ok" icon={CheckCircle2}>{name} printed {when(at)}</Pill>
      ))}
      {moreLabels && <Pill tone="warn" icon={AlertTriangle}>More labels to print</Pill>}
      {missing.length > 0 && (
        <span className="text-xs font-medium text-slate-600">Not printed: {missing.join(', ')}</span>
      )}
    </span>
  )
}
