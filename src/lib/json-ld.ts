// Structured data for a <script type="application/ld+json"> block. Pure and import-free.
//
// JSON.stringify leaves `<` as it is, so a value holding `</script>` would close the block and
// the rest would be read as HTML. The values are not all the store's own: a shop's name, a
// mirrored product's name and brand, a customer's review. Every block on the site is written
// through this function and nothing writes JSON.stringify into a script tag itself
// (src/lib/catalog/json-ld.test.mjs reads the source for it).

const ESCAPES: Record<string, string> = {
  '<': '\\u003c', '>': '\\u003e', '&': '\\u0026', '\u2028': '\\u2028', '\u2029': '\\u2029',
}

/** The data as JSON that cannot leave its script tag. It parses back to the same data. */
export function jsonLdText(data: unknown): string {
  return JSON.stringify(data).replace(/[<>&\u2028\u2029]/g, c => ESCAPES[c])
}
