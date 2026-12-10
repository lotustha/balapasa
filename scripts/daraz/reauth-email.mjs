// "Reconnect your shop to Daraz": sent once when a seller's refresh token has died, from the token
// code the jobs share (tokens.mjs). The jobs run outside Next.js, so this cannot use the website's
// mailer (src/lib/email.ts is server-only); it talks to Resend over HTTP with the same settings
// (RESEND_API_KEY / RESEND_FROM in app_settings, else the environment).
//
// Once: reauth_emailed_at is claimed in the same statement that checks it, so two jobs hitting the
// dead token together send one email. A seller's reconnect clears it (saveTokens), so a later dead
// token emails again. The platform's own shops are left out: the orders job already fails loudly
// for them every run (reauthReport in orders-lib.mjs).
//
// Never throws: a mail that cannot be sent must not change what the job does next.
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const DEFAULT_FROM = 'Balapasa <noreply@balapasa.com>'
const DEFAULT_STORE_URL = 'https://balapasa.com.np'

/** Claims the one email for this dead token. Returns the shop's facts, or nothing when already sent or a platform shop. */
export const CLAIM_SQL = `
  UPDATE daraz_connections c SET reauth_emailed_at = now()
    FROM shops s JOIN vendors v ON v.id = s.vendor_id
   WHERE c.shop_id = $1 AND s.id = c.shop_id AND c.reauth_emailed_at IS NULL AND NOT v.is_platform
  RETURNING s.id AS shop_id, s.name AS shop_name, s.vendor_id`

/** The vendor's owners; with none yet (registered by the admin, not claimed), the pending owner invite. */
export const RECIPIENTS_SQL = `
  SELECT p.email FROM vendor_members m JOIN profiles p ON p.id = m.profile_id WHERE m.vendor_id = $1 AND m.is_owner
  UNION
  SELECT i.email FROM vendor_invites i
   WHERE i.vendor_id = $1 AND i.as_owner AND i.accepted_at IS NULL AND i.expires_at > now()
     AND NOT EXISTS (SELECT 1 FROM vendor_members m2 WHERE m2.vendor_id = $1 AND m2.is_owner)`

/** Who gets the email: the owners (or pending owner), else the platform's order-notification address. */
export function pickRecipients(emails, adminEmail) {
  const list = [...new Set((emails ?? []).map(e => String(e ?? '').trim().toLowerCase()).filter(Boolean))]
  if (list.length) return list
  const admin = String(adminEmail ?? '').trim()
  return admin ? [admin] : []
}

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** The email itself. Plain words; the link opens the shop's page, where Reconnect is. */
export function reauthMessage({ shopName, shopId, storeUrl }) {
  const base = String(storeUrl || DEFAULT_STORE_URL).replace(/\/+$/, '')
  const link = `${base}/vendor/shops/${encodeURIComponent(shopId)}`
  const subject = `Reconnect ${shopName} to Daraz`
  const lines = [
    `Daraz stopped accepting ${shopName}'s connection, so its Daraz orders are no longer copied to your seller panel.`,
    'Open the shop in your seller panel and choose Reconnect. You sign in to Daraz once and copying starts again.',
  ]
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#F8FAFC;font-family:Arial,sans-serif;">
<div style="max-width:560px;margin:0 auto;background:#FFFFFF;border-radius:16px;padding:28px;">
<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;color:#0F172A;">${esc(subject)}</h1>
${lines.map(l => `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#334155;">${esc(l)}</p>`).join('\n')}
<p style="margin:22px 0 6px;"><a href="${esc(link)}" style="display:inline-block;background:#16A34A;color:#FFFFFF;font-weight:700;font-size:15px;text-decoration:none;padding:12px 22px;border-radius:12px;">Reconnect</a></p>
</div></body></html>`
  return { subject, lines, html, text: `${lines.join('\n\n')}\n\n${link}` }
}

const undeliverable = address => /\.(invalid|test)$/i.test(String(address ?? '').trim())

async function settings(db, keys) {
  const rows = (await db.query('SELECT key, value FROM app_settings WHERE key = ANY($1::text[])', [keys])).rows
  return Object.fromEntries(rows.map(r => [r.key, r.value]))
}

/** Sends through Resend's HTTP API. Off production with EMAIL_CAPTURE_DIR set, writes the message there instead (as src/lib/email.ts does). */
export async function resendSend(db, { to, subject, html, text }, env = process.env) {
  const dir = env.NODE_ENV === 'production' ? '' : String(env.EMAIL_CAPTURE_DIR ?? '').trim()
  if (dir) {
    await writeFile(join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}-daraz-reauth.json`), JSON.stringify({ event: 'daraz-reauth', to, subject, html }, null, 2))
    return
  }
  const recipients = to.filter(r => !undeliverable(r))
  if (!recipients.length) return
  const s = await settings(db, ['RESEND_API_KEY', 'RESEND_FROM', 'RESEND_REPLY_TO'])
  const apiKey = s.RESEND_API_KEY || env.RESEND_API_KEY
  if (!apiKey) { console.warn('[daraz-reauth] RESEND_API_KEY not set: email skipped'); return }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: s.RESEND_FROM || env.RESEND_FROM || DEFAULT_FROM, to: recipients, subject, html, text,
      ...(s.RESEND_REPLY_TO || env.RESEND_REPLY_TO ? { reply_to: s.RESEND_REPLY_TO || env.RESEND_REPLY_TO } : {}),
    }),
    signal: AbortSignal.timeout(15000),
  })
  if (!res.ok) throw new Error(`Resend HTTP ${res.status} ${(await res.text()).slice(0, 120)}`)
}

/** The one re-authorize email for a shop whose refresh token died. Never throws. */
export async function sendReauthEmailOnce(db, shopId, { send = resendSend } = {}) {
  try {
    const shop = (await db.query(CLAIM_SQL, [shopId])).rows[0]
    if (!shop) return false
    const s = await settings(db, ['ORDER_NOTIFICATION_EMAIL', 'STORE_URL'])
    const to = pickRecipients((await db.query(RECIPIENTS_SQL, [shop.vendor_id])).rows.map(r => r.email), s.ORDER_NOTIFICATION_EMAIL)
    if (!to.length) return false
    const storeUrl = s.STORE_URL && !/localhost|127\.0\.0\.1/i.test(s.STORE_URL) ? s.STORE_URL : DEFAULT_STORE_URL
    const m = reauthMessage({ shopName: shop.shop_name, shopId: shop.shop_id, storeUrl })
    await send(db, { to, subject: m.subject, html: m.html, text: m.text })
    console.log(`[daraz-reauth] emailed ${to.length} address${to.length === 1 ? '' : 'es'} about ${shop.shop_name}`)
    return true
  } catch (err) {
    console.error(`[daraz-reauth] email for shop ${shopId} failed (non-fatal): ${err.message}`)
    return false
  }
}
