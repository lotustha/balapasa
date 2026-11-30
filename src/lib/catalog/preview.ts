// The admin preview's small rules: who may open it, where everyone else goes, its links and
// its two sentences. No imports, so the middleware, the pages and node --test all read the
// same file.

/** Every preview page lives under this, and it is the `linkBase` the public components are handed. */
export const PREVIEW_BASE = '/preview'

export const PREVIEW_BAND_TEXT = 'Preview. Customers cannot see this yet.'

/** Said instead of a preview on a database whose products have not been given their shops. */
export const PREVIEW_LEGACY_TEXT = 'Run the backfill first.'

/** The preview shows what is not public, so it is for platform admins alone. */
export function mayPreview(role: string | null | undefined): boolean {
  return role === 'ADMIN'
}

export function isPreviewPath(pathname: string): boolean {
  return pathname === PREVIEW_BASE || pathname.startsWith(`${PREVIEW_BASE}/`)
}

/** Where anyone who may not preview is sent: sign in, then back to the same preview page. */
export function previewLoginHref(path: string): string {
  return `/login?returnTo=${encodeURIComponent(path)}`
}

/** A shop's store page as it would be with vendor listings on. */
export function previewStoreHref(slug: string): string {
  return `${PREVIEW_BASE}/shop/${encodeURIComponent(slug)}`
}

/** A product's page as it would be with vendor listings on. */
export function previewProductHref(slug: string): string {
  return `${PREVIEW_BASE}/products/${encodeURIComponent(slug)}`
}
