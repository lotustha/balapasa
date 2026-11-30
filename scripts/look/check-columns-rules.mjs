/** The columns of `shops` that every public product select reads since the Marketplace look. */
export const REQUIRED_COLUMNS = ['banner', 'page_template', 'accent']

/** Which of the required columns are not among the ones found (exact names, as Postgres reports them). */
export function missingColumns(found) {
  const have = new Set(found)
  return REQUIRED_COLUMNS.filter(c => !have.has(c))
}
