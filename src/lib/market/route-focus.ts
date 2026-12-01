/**
 * Where focus goes after a client navigation in the Marketplace layout (spec, Accessibility
 * rules: "After a client navigation, focus goes to the page's main").
 *
 * Only when the path changes: a filter, a sort or a page number changes only the query, and the
 * shopper is still working the control they used. Never on the first render, and never while
 * focus is inside an open dialog (the dialog gives focus back itself when it closes).
 */
export function focusMainAfter(previousPath: string | null, path: string, focusInOpenDialog: boolean): boolean {
  if (previousPath === null) return false
  if (previousPath === path) return false
  return !focusInOpenDialog
}
