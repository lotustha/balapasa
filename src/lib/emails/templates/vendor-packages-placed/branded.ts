import 'server-only'
import type { EmailVariant } from '../../registry'
import type { BrandFields } from '../../types'
import { emailLayout, escapeHtml, escapeAttr, formatNpr } from '../../layout'

// The customer's mail for the seller packages of one checkout: each package with its seller, its
// items, its delivery charge and the cash due, the fact that each arrives on its own, and who
// handles returns. A house package of the same checkout has its own, unchanged confirmation.

export interface VendorPackagesPlacedData extends BrandFields {
  recipientName: string
  packages: {
    packageNo:      number
    packageCount:   number
    shopName:       string
    orderCode:      string | null
    items:          { name: string; quantity: number; price: number }[]
    subtotal:       number
    deliveryCharge: number
    total:          number
    returnsLine:    string
  }[]
  /** The site's own tracking page. */
  trackUrl:     string
  /** A guest who ticked "Save my info": the sign-in link, as the house confirmation carries it. */
  magicLinkUrl?: string | null
}

const muted = 'margin:0;font-size:13px;color:#64748B;line-height:1.55;'

function packageCard(p: VendorPackagesPlacedData['packages'][number]): string {
  const rows = p.items.map(it => `
        <tr>
          <td style="padding:6px 0;font-size:14px;color:#0F172A;">${escapeHtml(it.name)} <span style="color:#64748B;">x ${it.quantity}</span></td>
          <td style="padding:6px 0;font-size:14px;color:#0F172A;text-align:right;white-space:nowrap;">${formatNpr(it.price * it.quantity)}</td>
        </tr>`).join('')
  return `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#FAFBFF;border:1px solid #E2E8F0;border-radius:14px;margin-top:14px;">
      <tr><td style="padding:16px 18px;">
        <p style="margin:0 0 2px;font-size:12px;letter-spacing:0.06em;text-transform:uppercase;color:#94A3B8;font-weight:700;">Package ${p.packageNo} of ${p.packageCount}</p>
        <p style="margin:0 0 2px;font-size:16px;font-weight:800;color:#0F172A;">Sold by ${escapeHtml(p.shopName)}</p>
        ${p.orderCode ? `<p style="${muted}">Order ${escapeHtml(p.orderCode)}</p>` : ''}
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-top:10px;border-top:1px solid #E2E8F0;">
          ${rows}
          <tr>
            <td style="padding:6px 0;font-size:13px;color:#64748B;">Delivery</td>
            <td style="padding:6px 0;font-size:13px;color:#64748B;text-align:right;">${p.deliveryCharge > 0 ? formatNpr(p.deliveryCharge) : 'Free'}</td>
          </tr>
          <tr>
            <td style="padding:8px 0 0;font-size:15px;font-weight:800;color:#0F172A;border-top:1px solid #E2E8F0;">Cash due on delivery</td>
            <td style="padding:8px 0 0;font-size:15px;font-weight:800;color:#0F172A;text-align:right;border-top:1px solid #E2E8F0;">${formatNpr(p.total)}</td>
          </tr>
        </table>
        <p style="margin:12px 0 0;font-size:12px;color:#64748B;line-height:1.55;">${escapeHtml(p.returnsLine)}</p>
      </td></tr>
    </table>`
}

function render(data: VendorPackagesPlacedData): { subject: string; html: string } {
  const n = data.packages.length
  const subject = n === 1
    ? `Your order from ${data.packages[0].shopName} is placed`
    : `Your ${n} orders from other sellers are placed`
  const body = `
    <h1 style="margin:0 0 8px;font-size:22px;line-height:1.3;color:#0F172A;font-weight:800;">${escapeHtml(subject)}</h1>
    <p style="${muted}">Thank you, ${escapeHtml(data.recipientName || 'there')}. ${n === 1
      ? 'This package comes from a seller on our marketplace and arrives on its own.'
      : 'Each package below comes from a different seller and arrives separately.'} Pay for each package in cash when it arrives.</p>
    ${data.packages.map(packageCard).join('')}
    <div style="text-align:center;margin-top:22px;">
      <a href="${escapeAttr(data.trackUrl)}" style="display:inline-block;padding:13px 26px;background:#16A34A;color:#FFFFFF;text-decoration:none;border-radius:14px;font-weight:700;font-size:14px;">Track your order</a>
    </div>
    ${data.magicLinkUrl ? `
    <p style="margin:18px 0 0;font-size:13px;color:#64748B;text-align:center;line-height:1.55;">
      <a href="${escapeAttr(data.magicLinkUrl)}" style="color:#16A34A;font-weight:700;text-decoration:none;">Set up your account</a> to see these orders and check out faster next time.
    </p>` : ''}
  `
  return {
    subject,
    html: emailLayout({
      preheader: subject,
      title:     subject,
      body,
      siteUrl:   data.siteUrl,
      siteName:  data.siteName,
      tagline:   data.tagline,
      logoUrl:   data.logoUrl,
    }),
  }
}

export const vendorPackagesPlacedBranded: EmailVariant<VendorPackagesPlacedData> = {
  id:          'branded',
  name:        'Branded',
  description: 'One card per seller package: seller, items, delivery, cash due and who handles returns.',
  accent:      '#16A34A',
  render,
}
