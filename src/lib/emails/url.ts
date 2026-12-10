// Addresses inside an email. Pure: no imports, so node --test can check it.
//
// A mail client has no page to resolve a relative address against, so "/uploads/images/a.webp"
// shows as a broken picture: every <img> in a mail goes through absoluteUrl. And Outlook on the
// desktop shows no WebP at all, so the store logo in a mail is a PNG copy of it when one was made.

/**
 * An http(s) address as it is; anything else read as a path on the store. Empty for no address,
 * so a template can keep its "no picture" branch. "//host/x" is a path too: a mail has no scheme
 * to borrow, and a stored value of that shape is a mistake, not another site.
 */
export function absoluteUrl(src: string | null | undefined, siteUrl: string): string {
  const s = (src ?? '').trim()
  if (!s) return ''
  if (/^https?:\/\//i.test(s)) return s
  return `${siteUrl.replace(/\/+$/, '')}/${s.replace(/^\/+/, '')}`
}

/**
 * A gallery sample with the live store's name, address and mail logo, so a preview and a test
 * send show what a customer gets. Only a sample that carries the brand fields gets them, and
 * its own links (written against `sampleSiteUrl`) move to the live address. One level deep:
 * the samples keep their links at the top.
 */
export function withLiveBrand<T extends object>(
  sample: T,
  sampleSiteUrl: string,
  live: { siteUrl: string; siteName: string; logoUrl: string },
): T {
  if (!('siteUrl' in sample)) return { ...sample }
  const from = sampleSiteUrl.replace(/\/+$/, '') + '/'
  const to = live.siteUrl.replace(/\/+$/, '') + '/'
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(sample)) out[k] = typeof v === 'string' && v.startsWith(from) ? to + v.slice(from.length) : v
  return { ...out, siteUrl: live.siteUrl, siteName: live.siteName, logoUrl: live.logoUrl } as T
}

/** app_settings key: the PNG copy of the store logo, written when the logo is saved. */
export const EMAIL_LOGO_KEY = 'STORE_LOGO_EMAIL_URL'

/** The logo a mail falls back to: the PNG in /public. */
export const DEFAULT_EMAIL_LOGO = '/logo.png'

/** A logo the server can copy: an uploaded WebP of ours. Nothing else is read from disk. */
const LOCAL_WEBP = /^\/uploads\/images\/[A-Za-z0-9][A-Za-z0-9._-]*\.webp$/i

export function isLocalWebp(logo: string | null | undefined): boolean {
  const s = (logo ?? '').trim()
  return LOCAL_WEBP.test(s) && !s.includes('..')
}

/** Where the PNG copy of an uploaded WebP logo goes: next to it, same name. Null for any other logo. */
export function pngCopyPath(logo: string | null | undefined): string | null {
  return isLocalWebp(logo) ? (logo as string).trim().replace(/\.webp$/i, '.png') : null
}

/**
 * The logo a mail shows. The PNG copy only while it is the copy of the logo set now (a logo
 * changed some other way never leaves a mail on the old one), else the logo itself, WebP or not,
 * else /logo.png. A WebP with no copy still shows in Gmail, Apple Mail and Outlook on the web and
 * phones; only Outlook on the desktop misses it, which beats every client showing /logo.png (an
 * old, 1.7 MB mark) until a copy exists. No copy is made for a WebP given as a full address, even
 * one on this site: only an uploaded /uploads/images/*.webp is read from disk, so such a logo is
 * mailed as it is.
 */
export function pickEmailLogo(logo: string | null | undefined, pngCopy: string | null | undefined): string {
  const l = (logo ?? '').trim()
  const copy = pngCopyPath(l)
  if (copy && (pngCopy ?? '').trim() === copy) return copy
  return l || DEFAULT_EMAIL_LOGO
}
