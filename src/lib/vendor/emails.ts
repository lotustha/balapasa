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

/** The claim link for a seller account the platform admin registered: whoever opens it with this address becomes its owner. */
export async function sendOwnerInviteEmail(invite: { email: string; vendorName: string; shopName: string; token: string }): Promise<void> {
  const settings = await getSiteSettings()
  await send({
    event: 'vendor-owner-invite', to: invite.email, subject: `Claim your shop on ${settings.siteName}`,
    lines: [
      `We set up a seller account for ${invite.vendorName} on ${settings.siteName}, with the shop ${invite.shopName}.`,
      'Sign in, or create an account, with this email address. Then open the link to become the owner and manage your shop.',
      'The link works for 7 days and only for this email address.',
    ],
    cta: { label: 'Claim your shop', path: `/invite/${invite.token}` },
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

// ── The vendor's answers from the admin (Task 14). To the owners only; amounts, never the slip. ──

/** A top-up was approved (with the amount credited) or rejected (with the admin's note). */
export async function sendTopUpDecided(to: string, m: { approved: boolean; amountPaisa: number; note: string | null }): Promise<void> {
  await send({
    event: m.approved ? 'vendor-topup-approved' : 'vendor-topup-rejected', to,
    subject: m.approved ? `Top-up approved: ${rupees(m.amountPaisa)}` : 'Top-up not approved',
    lines: m.approved
      ? [`${rupees(m.amountPaisa)} was added to your selling credit.`, ...(m.note ? [`Note from Bala Pasa: ${m.note}`] : [])]
      : [`Your top-up of ${rupees(m.amountPaisa)} was not approved.`, ...(m.note ? [`Reason: ${m.note}`] : []), 'If you paid, reply with the payment details and we will look again.'],
    cta: { label: 'Open credit', path: '/vendor/credit' },
  })
}

/** Unused credit was paid back (with the payment reference) or the request was rejected. */
export async function sendWithdrawalDecided(to: string, m: { paid: boolean; amountPaisa: number; reference: string | null; note: string | null }): Promise<void> {
  await send({
    event: m.paid ? 'vendor-withdrawal-paid' : 'vendor-withdrawal-rejected', to,
    subject: m.paid ? `Credit paid back: ${rupees(m.amountPaisa)}` : 'Credit back request not paid',
    lines: m.paid
      ? [`We sent you ${rupees(m.amountPaisa)} of unused credit.`, ...(m.reference ? [`Payment reference: ${m.reference}`] : []), ...(m.note ? [`Note from Bala Pasa: ${m.note}`] : [])]
      : [`Your request for ${rupees(m.amountPaisa)} back was not paid.`, ...(m.note ? [`Reason: ${m.note}`] : []), 'You can ask again from your credit page.'],
    cta: { label: 'Open credit', path: '/vendor/credit' },
  })
}

/** A rate or the credit floor changes. `text` is the one sentence, e.g. "Your commission rate changes from 5% to 6% on 8 December." */
export async function sendRateChange(to: string, m: { text: string }): Promise<void> {
  await send({
    event: 'vendor-rate-change', to, subject: 'A change to your selling terms',
    lines: [m.text, 'Orders placed before the change keep the commission they were placed with.'],
    cta: { label: 'Open credit', path: '/vendor/credit' },
  })
}

// ── The tick (Task 16). Credit notices go to the owners; the daily mail to the order-notification address. ──

/** Available credit fell under the warn level. Once per fall. */
export async function sendLowCredit(to: string, m: { availablePaisa: number; floorPaisa: number }): Promise<void> {
  await send({
    event: 'vendor-low-credit', to, subject: 'Your selling credit is low',
    lines: [
      `You have ${rupees(Math.max(0, m.availablePaisa))} of selling credit available.`,
      `Your shops stop taking website orders when it reaches ${rupees(m.floorPaisa)}. Top up to keep taking orders.`,
    ],
    cta: { label: 'Top up', path: '/vendor/credit' },
  })
}

/** Available credit reached the floor: the vendor's selling shops take no new orders. Once per fall. */
export async function sendShopsStopped(to: string, m: { shopNames: string[]; floorPaisa: number }): Promise<void> {
  const names = m.shopNames.length ? m.shopNames.join(', ') : 'Your shops'
  await send({
    event: 'vendor-shops-stopped', to, subject: 'Your shop has stopped taking orders',
    lines: [
      `${names} ${m.shopNames.length === 1 ? 'has' : 'have'} stopped taking website orders because your available credit is at ${rupees(m.floorPaisa)} or less.`,
      'Orders you already have carry on as usual. Top up and your shops take orders again as soon as the top-up is approved.',
    ],
    cta: { label: 'Top up', path: '/vendor/credit' },
  })
}

/** The daily reconciliation found a vendor whose ledger does not add up. Vendor names and problems only. */
export async function sendLedgerMismatch(m: { vendors: { name: string; problems: string[] }[] }): Promise<void> {
  const to = (await getSetting('ORDER_NOTIFICATION_EMAIL').catch(() => null))?.trim()
  const lines = m.vendors.slice(0, 20).flatMap(v => [`${v.name}: ${v.problems.slice(0, 5).join('; ')}${v.problems.length > 5 ? `; and ${v.problems.length - 5} more` : ''}`])
  await send({
    event: 'vendor-ledger-mismatch', to, subject: `Selling credit does not add up for ${m.vendors.length} ${m.vendors.length === 1 ? 'seller' : 'sellers'}`,
    lines: [
      "Last night's check found credit accounts that do not match their entries or their orders. Nothing was changed.",
      ...lines,
      ...(m.vendors.length > 20 ? [`And ${m.vendors.length - 20} more sellers.`] : []),
    ],
    cta: { label: 'Open credit reports', path: '/admin/vendors/reports' },
  })
}

/** Orders that have waited more than seven days for the admin's decision. Order codes and ages only. */
export async function sendWaitingForDecision(m: { orders: { orderCode: string; days: number; reason: string }[] }): Promise<void> {
  const to = (await getSetting('ORDER_NOTIFICATION_EMAIL').catch(() => null))?.trim()
  await send({
    event: 'vendor-orders-waiting', to, subject: `${m.orders.length} seller ${m.orders.length === 1 ? 'order has' : 'orders have'} waited more than seven days for a decision`,
    lines: [
      'These seller orders are on the "Needs a decision" list. Their commission stays held until you decide.',
      ...m.orders.slice(0, 50).map(o => `${o.orderCode}: ${o.days} days, ${o.reason}`),
      ...(m.orders.length > 50 ? [`And ${m.orders.length - 50} more.`] : []),
    ],
    cta: { label: 'Open seller orders', path: '/admin/vendors/orders' },
  })
}
