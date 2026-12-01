import { StatusChip } from './ui'
import OrderSteps from './OrderSteps'

// The order lookup's status in the Marketplace layout: the status chip (an icon and a word) and,
// unless the order is cancelled or `steps` is off (inside a button, where a list cannot go), the
// four steps. Loaded by /track-order only in that layout.

export default function TrackStatus({ status, steps = true }: { status: string; steps?: boolean }) {
  if (!steps) return <StatusChip status={status} />
  return (
    <div className="mk-track-status">
      <StatusChip status={status} />
      <OrderSteps status={status} />
    </div>
  )
}
