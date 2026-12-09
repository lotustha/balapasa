import 'server-only'
import { absoluteUrl, DEFAULT_EMAIL_LOGO } from './url'

interface LayoutArgs {
  preheader?: string
  title:      string
  body:       string
  /** Public canonical URL of the store. Used for header logo + footer links. */
  siteUrl:    string
  /** Brand name shown in the email header. */
  siteName:   string
  /** Short marketing tagline shown in the email footer. */
  tagline?:   string
  /** Store logo — absolute URL, or a path relative to siteUrl. When omitted we
   *  fall back to `${siteUrl}/logo.png`. Resolved to an absolute src so it
   *  renders in mail clients (relative URLs never load in email). */
  logoUrl?:   string
}

// Mail clients require absolute image URLs: every <img> in a template goes through absoluteUrl.
export { absoluteUrl }

// Mail-client-compatible layout (table-based). Inline styles only — many mail
// clients strip <style> tags or do not respect CSS variables.
export function emailLayout({
  preheader, title, body, siteUrl, siteName, tagline, logoUrl,
}: LayoutArgs): string {
  const pre     = preheader ?? ''
  const tag     = tagline   ?? 'Premium electronics, gadgets & beauty · Fast delivery'
  const logoSrc = absoluteUrl(logoUrl || DEFAULT_EMAIL_LOGO, siteUrl)
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background:#F4F6FF;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0F172A;-webkit-font-smoothing:antialiased;">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;color:transparent;">${escapeHtml(pre)}</div>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#F4F6FF;padding:24px 0;">
  <tr>
    <td align="center">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" style="max-width:600px;background:#FFFFFF;border-radius:24px;overflow:hidden;box-shadow:0 8px 28px rgba(15,23,42,0.06);">
        <tr>
          <td style="padding:32px 32px 16px;text-align:left;">
            <a href="${escapeAttr(siteUrl)}" style="text-decoration:none;display:inline-block;">
              <img src="${escapeAttr(logoSrc)}" alt="${escapeAttr(siteName)}" height="40" style="height:40px;width:auto;max-width:200px;display:inline-block;vertical-align:middle;border:0;outline:none;" />
              <span style="vertical-align:middle;margin-left:10px;color:#16A34A;font-weight:800;font-size:20px;letter-spacing:-0.01em;">${escapeHtml(siteName)}</span>
            </a>
          </td>
        </tr>
        <tr>
          <td style="padding:0 32px 24px;">${body}</td>
        </tr>
        <tr>
          <td style="padding:24px 32px;background:#FAFBFF;border-top:1px solid #E2E8F0;font-size:12px;color:#64748B;line-height:1.6;">
            <p style="margin:0 0 6px;font-weight:700;color:#475569;">${escapeHtml(siteName)}</p>
            <p style="margin:0;">${escapeHtml(tag)}</p>
            <p style="margin:12px 0 0;">
              <a href="${escapeAttr(siteUrl)}" style="color:#16A34A;text-decoration:none;font-weight:600;">Visit store</a>
              &nbsp;·&nbsp;
              <a href="${escapeAttr(siteUrl)}/account" style="color:#16A34A;text-decoration:none;font-weight:600;">My account</a>
              &nbsp;·&nbsp;
              <a href="${escapeAttr(siteUrl)}/contact" style="color:#16A34A;text-decoration:none;font-weight:600;">Contact</a>
            </p>
          </td>
        </tr>
      </table>
      <p style="margin:16px 0 0;font-size:11px;color:#94A3B8;max-width:600px;text-align:center;">
        You received this email because you placed an order at ${escapeHtml(siteName)}. If this wasn&rsquo;t you, ignore this message.
      </p>
    </td>
  </tr>
</table>
</body>
</html>`
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function escapeAttr(s: string): string {
  return escapeHtml(s)
}

export function formatNpr(amount: number): string {
  return 'Rs. ' + Math.round(amount).toLocaleString('en-IN')
}

/**
 * "Sold by <shop>" for a seller's order. Empty without a seller, so a house mail renders exactly
 * as it did before the per-order templates gained the optional `seller` prop. The shop's logo
 * shows before its name only as an absolute address (the caller makes it one: a relative one
 * would be a broken picture in every mail client).
 */
export function soldByLine(seller?: EmailSeller | null): string {
  if (!seller) return ''
  const logo = seller.logoUrl && /^https?:\/\//i.test(seller.logoUrl)
    ? `<img src="${escapeAttr(seller.logoUrl)}" width="20" height="20" alt="" style="width:20px;height:20px;border-radius:5px;object-fit:cover;vertical-align:middle;margin-right:6px;border:0;" />`
    : ''
  return `<p style="margin:10px 0 0;font-size:13px;color:#475569;line-height:1.5;">${logo}Sold by <strong style="color:#0F172A;">${escapeHtml(seller.name)}</strong></p>`
}

/** The shop a seller's order mail names. `logoUrl`: absolute, or left out. */
export interface EmailSeller {
  name: string
  logoUrl?: string | null
}

/** The seller wording of a cancelled cash-on-delivery order. */
export const SELLER_NOTHING_CHARGED = 'This order was cash on delivery, so nothing was charged.'
