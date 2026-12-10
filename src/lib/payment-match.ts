// Checks that tie a gateway's answer to the thing being paid. Pure: no imports.

/**
 * Khalti's lookup only proves that a pidx was paid. An order counts as paid by it only when the
 * pidx is the one this order's payment was started with (saved in order.transactionId) and the
 * amount paid (paisa) is exactly the order's total. Otherwise any completed payment, a small
 * wallet top-up included, could be replayed against any unpaid order.
 */
export function khaltiOrderPaid(order: { transactionId: string | null; total: number }, pidx: string, paidPaisa: unknown): boolean {
  if (!order.transactionId || order.transactionId !== pidx) return false
  return typeof paidPaisa === 'number' && Math.round(order.total * 100) === Math.round(paidPaisa)
}

/**
 * eSewa signs the fields it names in signed_field_names. Our own payment form is signed over
 * total_amount,transaction_uuid,product_code, a signature the customer's browser holds, so a
 * callback is genuine only when eSewa's signature also covers the result: status and its
 * transaction_code.
 */
export function esewaCallbackSignsResult(signedFieldNames: unknown): boolean {
  if (typeof signedFieldNames !== 'string') return false
  const names = new Set(signedFieldNames.split(',').map(s => s.trim()))
  return names.has('status') && names.has('transaction_code') && names.has('total_amount') && names.has('transaction_uuid')
}

/** An amount as a gateway sends it: a number, or text that may carry a thousands comma ("1,000.0"). NaN when empty. */
export function gatewayAmount(v: unknown): number {
  if (typeof v === 'number') return v
  if (typeof v !== 'string' || v.trim() === '') return NaN
  return Number(v.replace(/,/g, ''))
}
