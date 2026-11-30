import { ORDER_STEPS, statusView } from '@/lib/market/order-status'

// The four-step line of an order: Placed, Confirmed, Shipped, Delivered (market.css, .mk-steps).
// Done steps are filled, bold and say "(done)" to a reader, so the state is not colour alone; the
// current one is aria-current. A cancelled order, or a status nobody knows, has no line: its
// StatusChip says what it is. No hooks, so a server page and a client component can both use it.

export default function OrderSteps({ status }: { status: string }) {
  const view = statusView(status)
  if (view.step === null) return null
  const step = view.step
  return (
    <ol className="mk-steps" aria-label={`Progress: ${view.label}`}>
      {ORDER_STEPS.map((name, i) => (
        <li key={name} className={i <= step ? 'mk-done' : undefined} aria-current={i === step ? 'step' : undefined}>
          {name}
          {i <= step && <span className="mk-sr"> (done)</span>}
        </li>
      ))}
    </ol>
  )
}
