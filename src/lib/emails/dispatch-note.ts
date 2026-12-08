// The "sent from" line of an order placed during a holiday that still takes orders: the paragraph
// the order-confirmed mail carries, and whether the order's page still shows the line. Pure and
// import-free, so `node --test` loads it directly.

/**
 * One paragraph for the mail, under the order summary. No note gives '', so a mail with no note
 * is, byte for byte, the mail it was before this line existed.
 */
export function dispatchParagraph(note: string | null | undefined, escape: (s: string) => string): string {
  const text = (note ?? '').trim()
  if (!text) return ''
  return `<p style="margin:16px 0 0;padding:10px 12px;background:#FEF3C7;border-radius:10px;font-size:13px;line-height:1.5;color:#92400E;font-weight:600;">${escape(text)}</p>`
}

/**
 * Whether to show the line: only while the dispatch day (a Nepal day, YYYY-MM-DD) is still ahead
 * of today's Nepal day. On the dispatch day and after it the line is gone.
 */
export function dispatchLineFor(dispatchFrom: string | null, todayNepal: string): boolean {
  if (!dispatchFrom || !/^\d{4}-\d{2}-\d{2}$/.test(dispatchFrom)) return false
  return todayNepal < dispatchFrom
}
