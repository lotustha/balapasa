// Emails the vendor side sends: application received / decided, team invites, Daraz re-authorize.
// Plain, one layout, no admin-selectable variants: these are operational notices, not marketing.
// Never throws: a mail that cannot be sent must not fail the action that triggered it.
import 'server-only'
import { emailLayout, escapeAttr, escapeHtml } from '@/lib/emails/layout'
import { sendEmailLogged } from '@/lib/email'
import { getSetting } from '@/lib/appSettings'
import { getSiteSettings } from '@/lib/site-settings'
import { createVerifyEmailToken, verifyEmailUrl } from '@/lib/magic-link'
import { blacklistEmail, reviewAnswerEmail, reviewRequestEmail, type BlacklistKind } from '@/lib/catalog/blacklist'

interface Notice { event: string; to: string | null | undefined; subject: string; lines: string[]; cta?: { label: string; path: string } }

const p = (text: string) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#334155;">${escapeHtml(text)}</p>`

async function send({ event, to, subject, lines, cta }: Notice): Promise<void> {
  if (!to) return
  // Addresses that can never be delivered are dropped by the mailer itself, after it has had the
  // chance to capture them (src/lib/emails/guard.ts), so a test run records a shop's notice.
  try {
    const settings = await getSiteSettings()
    const href = cta ? (/^https?:/.test(cta.path) ? cta.path : `${settings.storeUrl.replace(/\/+$/, '')}${cta.path}`) : null
    const button = cta && href
      ? `<p style="margin:22px 0 6px;"><a href="${escapeAttr(href)}" style="display:inline-block;background:#16A34A;color:#FFFFFF;font-weight:700;font-size:15px;text-decoration:none;padding:12px 22px;border-radius:12px;">${escapeHtml(cta.label)}</a></p>`
      : ''
    const html = emailLayout({
      title: subject, preheader: lines[0], siteUrl: settings.storeUrl, siteName: settings.siteName, logoUrl: settings.logoUrl,
      tagline: settings.seo.description,
      body: `<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;color:#0F172A;">${escapeHtml(subject)}</h1>${lines.map(p).join('')}${button}`,
    })
    await sendEmailLogged(event, { to, subject, html })
  } catch (e) {
    console.warn(`[email:${event}] failed (non-fatal):`, e)
  }
}

/** "Confirm your email" for a seller whose application is waiting on it. */
export async function sendApplicationVerification(email: string, businessName: string): Promise<void> {
  const settings = await getSiteSettings()
  const url = verifyEmailUrl(await createVerifyEmailToken(email), settings.storeUrl)
  await send({
    event: 'vendor-verify-email', to: email, subject: 'Confirm your email to submit your application',
    lines: [`Your application to sell as ${businessName} is saved.`, 'Confirm this email address and it goes to our team for review. The link works for 24 hours.'],
    cta: { label: 'Confirm email', path: url },
  })
}

/** Tells the platform owner a seller is waiting for review. Goes to the order-notification address. */
export async function notifyAdminsOfApplication(vendor: { id: string; name: string; contactName: string; phone: string }): Promise<void> {
  const to = (await getSetting('ORDER_NOTIFICATION_EMAIL').catch(() => null))?.trim()
  await send({
    event: 'vendor-application', to, subject: `New seller application: ${vendor.name}`,
    lines: [`${vendor.contactName} (${vendor.phone}) applied to sell as ${vendor.name}.`, 'Review the application and approve or reject it.'],
    cta: { label: 'Review application', path: `/admin/vendors/${vendor.id}` },
  })
}

export async function sendDecisionEmail(vendor: { name: string; email: string }, approved: boolean, note: string | null): Promise<void> {
  await send({
    event: 'vendor-decision', to: vendor.email,
    subject: approved ? `${vendor.name} is approved to sell` : `About your application for ${vendor.name}`,
    lines: approved
      ? ['Your seller account is approved.', 'Sign in, add your first shop and connect it to your Daraz seller account.', ...(note ? [note] : [])]
      : ['We could not approve your application this time.', ...(note ? [note] : [])],
    cta: approved ? { label: 'Open your seller panel', path: '/vendor' } : undefined,
  })
}

export async function sendInviteEmail(invite: { email: string; vendorName: string; inviterName: string; token: string; roles: string }): Promise<void> {
  await send({
    event: 'vendor-invite', to: invite.email, subject: `Join ${invite.vendorName}`,
    lines: [`${invite.inviterName} invited you to work on ${invite.vendorName}.`, `Your access: ${invite.roles}.`, 'The link works for 7 days and only for this email address.'],
    cta: { label: 'Accept invite', path: `/invite/${invite.token}` },
  })
}

/**
 * A product block, shop ban or seller ban, or its lift, to the vendor owner. The parameters
 * carry the vendor note only: the admin's private note cannot reach a vendor email.
 */
export async function sendBlacklistEmail(to: string, m: { kind: BlacklistKind; names: string[]; reason: string; vendorNote: string | null; lifted: boolean; stillHiddenBecause?: string | null }): Promise<void> {
  const { subject, lines } = blacklistEmail(m)
  await send({ event: m.lifted ? 'vendor-blacklist-lift' : 'vendor-blacklist', to, subject, lines, cta: { label: 'Open your seller panel', path: '/vendor' } })
}

/** "Keep the block": the admin's answer to a review request. */
export async function sendReviewAnswerEmail(to: string, m: { kind: BlacklistKind; names: string[]; answer: string }): Promise<void> {
  const { subject, lines } = reviewAnswerEmail(m)
  await send({ event: 'vendor-blacklist-review-answer', to, subject, lines, cta: { label: 'Open your seller panel', path: '/vendor' } })
}

/** "Ask for a review", one per request, to the order-notification address as applications are. */
export async function notifyAdminsOfReview(m: { kind: BlacklistKind; names: string[]; message: string }): Promise<void> {
  const to = (await getSetting('ORDER_NOTIFICATION_EMAIL').catch(() => null))?.trim()
  const { subject, lines, path } = reviewRequestEmail(m)
  await send({ event: 'vendor-blacklist-review', to, subject, lines, cta: { label: 'Open the blacklist', path } })
}

/**
 * "New website order" to the members who can manage that shop's website orders. The order code
 * and a link to the panel only: never the customer's name, phone or address.
 */
export async function sendNewSiteOrderEmail(to: string, m: { shopName: string; orderCode: string | null }): Promise<void> {
  const code = m.orderCode ? ` ${m.orderCode}` : ''
  await send({
    event: 'vendor-new-site-order', to, subject: `New website order${code} for ${m.shopName}`,
    lines: [
      `${m.shopName} has a new order${code} from the website.`,
      'Open your seller panel to see the items and accept it before the deadline shown there.',
    ],
    cta: { label: 'Open website orders', path: '/vendor/site-orders' },
  })
}

// The shop's notices about a website order that changed. Each carries the order code and a link to
// the panel, never the customer's name, phone or address.
type ShopOrderNotice = { shopName: string; orderCode: string | null }
const codeOf = (m: ShopOrderNotice) => (m.orderCode ? ` ${m.orderCode}` : '')

/** One reminder, when a quarter of the accept window is left. */
export async function sendAcceptReminder(to: string, m: ShopOrderNotice & { acceptBy: Date }): Promise<void> {
  const by = m.acceptBy.toLocaleString('en-GB', { timeZone: 'Asia/Kathmandu', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  await send({
    event: 'vendor-accept-reminder', to, subject: `Accept order${codeOf(m)} soon`,
    lines: [
      `Website order${codeOf(m)} for ${m.shopName} is still waiting to be accepted.`,
      `Accept or reject it by ${by}, Nepal time. After that it is cancelled and counts against the shop.`,
    ],
    cta: { label: 'Open website orders', path: '/vendor/site-orders' },
  })
}

/** "Order cancelled: not accepted in time", or not handed over in time. */
export async function sendOrderTimedOut(to: string, m: ShopOrderNotice & { reason: 'ACCEPT_TIMEOUT' | 'HANDOVER_TIMEOUT' }): Promise<void> {
  const why = m.reason === 'ACCEPT_TIMEOUT' ? 'not accepted in time' : 'not handed to the courier in time'
  await send({
    event: 'vendor-order-timed-out', to, subject: `Order${codeOf(m)} cancelled: ${why}`,
    lines: [
      `Website order${codeOf(m)} for ${m.shopName} was cancelled because it was ${why}.`,
      'The commission held for it was released and the stock was put back. Late orders count against the shop.',
    ],
    cta: { label: 'Open website orders', path: '/vendor/site-orders' },
  })
}

/** The customer cancelled before the parcel left. */
export async function sendOrderCancelledByBuyer(to: string, m: ShopOrderNotice): Promise<void> {
  await send({
    event: 'vendor-order-cancelled-by-buyer', to, subject: `Order${codeOf(m)} cancelled by the customer`,
    lines: [
      `The customer cancelled website order${codeOf(m)} for ${m.shopName}. Do not send it.`,
      'The commission held for it was released and the stock was put back.',
    ],
    cta: { label: 'Open website orders', path: '/vendor/site-orders' },
  })
}

/** The courier reported the parcel returned. */
export async function sendOrderReturned(to: string, m: ShopOrderNotice): Promise<void> {
  await send({
    event: 'vendor-order-returned', to, subject: `Order${codeOf(m)} returned`,
    lines: [
      `Website order${codeOf(m)} for ${m.shopName} was returned and is on its way back to you.`,
      'No commission is charged for a returned order.',
    ],
    cta: { label: 'Open website orders', path: '/vendor/site-orders' },
  })
}

// The admin's queue: a vendor sent money, or asks for unused credit back. The vendor's name and
// the amount only: never the slip, its file name, or where the vendor wants the money sent.
const rupees = (paisa: number) => {
  const whole = Math.floor(paisa / 100).toLocaleString('en-IN')
  const rest = paisa % 100
  return `Rs ${whole}${rest ? '.' + String(rest).padStart(2, '0') : ''}`
}

/** A top-up is waiting for the admin's check. Goes to the order-notification address. */
export async function sendTopUpWaiting(m: { vendorName: string; amountPaisa: number }): Promise<void> {
  const to = (await getSetting('ORDER_NOTIFICATION_EMAIL').catch(() => null))?.trim()
  await send({
    event: 'vendor-topup-waiting', to, subject: `Top-up to check: ${m.vendorName}, ${rupees(m.amountPaisa)}`,
    lines: [
      `${m.vendorName} says they paid ${rupees(m.amountPaisa)} for selling credit.`,
      'Check the payment against your statement, then approve or reject the request.',
    ],
    cta: { label: 'Open top-ups', path: '/admin/vendors/top-ups' },
  })
}

/** A vendor asks for unused credit back. Goes to the order-notification address. */
export async function sendWithdrawalWaiting(m: { vendorName: string; amountPaisa: number }): Promise<void> {
  const to = (await getSetting('ORDER_NOTIFICATION_EMAIL').catch(() => null))?.trim()
  await send({
    event: 'vendor-withdrawal-waiting', to, subject: `Credit back requested: ${m.vendorName}, ${rupees(m.amountPaisa)}`,
    lines: [
      `${m.vendorName} asks for ${rupees(m.amountPaisa)} of unused credit back.`,
      'Send the money, then mark the request paid with the payment reference.',
    ],
    cta: { label: 'Open withdrawals', path: '/admin/vendors/top-ups' },
  })
}
