import { NextRequest } from 'next/server'
import { revalidatePath } from 'next/cache'
import { prisma }     from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { invalidateEmailConfigCache } from '@/lib/email'
import { invalidateActiveVariantCache } from '@/lib/emails/registry'
import { invalidatePaymentConfigCache } from '@/lib/payment'
import { invalidateEnabledPaymentMethodsCache } from '@/lib/payment-methods-server'
import { invalidateReturnWindowCache } from '@/lib/return-eligibility'
import { invalidateFcmConfigCache } from '@/lib/push'
import { CHECKOUT_KEY, LIVE_KEY, isLiveValue } from '@/lib/catalog/shop-state'
import { isRefusedSettingKey } from '@/lib/vendor-orders/selling-settings'
import { TICK_KEY, TICK_SWITCH_MINUTES, TICK_STALE_TEXT, tickFresh } from '@/lib/vendor-orders/tick-rules'
import { stampPublicSinceQuietly } from '@/lib/catalog/admin'
import { themeKeysIn } from '@/lib/theme/active'
import { parseMaintenance } from '@/lib/site-settings-shared'
import { validateMaintenance } from '@/lib/site-mode'
import { forgetModeBoundaries } from '@/lib/modes-settle'
import { CONTROL_KEY, keepStoredMargin } from '../../../../../scripts/daraz/controls.mjs'
import { writeLogoPng } from '../../../../../scripts/emails/logo-png.mjs'
import { EMAIL_LOGO_KEY } from '@/lib/emails/url'

const SECRET_KEYS = new Set([
  'ANTHROPIC_API_KEY', 'GEMINI_API_KEY',
  'ESEWA_SECRET_KEY', 'KHALTI_SECRET_KEY',
  'WHATSAPP_ACCESS_TOKEN', 'FACEBOOK_PAGE_ACCESS_TOKEN',
  'RESEND_API_KEY',
  'OPENWEATHER_API_KEY',
  'FCM_PRIVATE_KEY',
])

const PUBLIC_SITE_KEYS = new Set([
  'STORE_NAME', 'STORE_LOGO_URL', 'STORE_FAVICON_URL', 'WHATSAPP_NUMBER',
  'STORE_EMAIL', 'STORE_PHONE', 'STORE_ADDRESS', 'FACEBOOK_PAGE_ID',
  'HERO_BADGE_TEXT', 'HERO_HEADLINE_1', 'HERO_HEADLINE_2', 'HERO_ACCENT_WORD',
  'HERO_TAGLINE', 'HERO_SUBHEAD',
  'HERO_CTA_PRIMARY_LABEL', 'HERO_CTA_PRIMARY_URL',
  'HERO_CTA_SECONDARY_LABEL', 'HERO_CTA_SECONDARY_URL',
  'HERO_BADGES_JSON',
  'DELIVERY_MODE',
  // Content tab — legal pages, about, contact extras, FAQ
  'LEGAL_PRIVACY_BODY', 'LEGAL_TERMS_BODY', 'LEGAL_REFUND_BODY', 'LEGAL_SHIPPING_BODY', 'LEGAL_CANCELLATION_BODY',
  'ABOUT_TITLE', 'ABOUT_BODY',
  'CONTACT_INSTAGRAM', 'CONTACT_X', 'CONTACT_YOUTUBE', 'CONTACT_HOURS', 'CONTACT_MAP_EMBED',
  'FAQ_JSON',
  // Store notices — announcement banner + promo popup (JSON blobs)
  'STORE_BANNER_JSON', 'STORE_POPUP_JSON',
  // Maintenance switches change what every storefront page renders
  'MAINTENANCE_JSON',
  // Tracking & Analytics — GA4 ID + custom head snippet (public; G-id is client-exposed)
  'GA_MEASUREMENT_ID', 'CUSTOM_HEAD_CODE',
  // Other sellers' listings on or off: every list, product page and the home page follow
  LIVE_KEY,
  // Selling shops' buy buttons on or off: the product page bakes in whether it has them
  CHECKOUT_KEY,
])

const MAINTENANCE_KEY = 'MAINTENANCE_JSON'
const ADMIN_ONLY_KEYS = [MAINTENANCE_KEY, 'DARAZ_CONTROL_JSON', LIVE_KEY, CHECKOUT_KEY]

/** Writes the PNG copy of an uploaded WebP logo and records it for mails. Never throws. */
async function saveEmailLogo(logo: string): Promise<void> {
  try {
    const png = await writeLogoPng(process.cwd(), logo)
    if (!png) return // not an uploaded WebP: mails use the logo itself (pickEmailLogo)
    await prisma.$executeRaw`
      INSERT INTO app_settings (key, value, updated_at)
      VALUES (${EMAIL_LOGO_KEY}, ${png}, NOW())
      ON CONFLICT (key) DO UPDATE SET value = ${png}, updated_at = NOW()
    `
  } catch (e) {
    console.warn('[settings POST] mail copy of the logo failed (non-fatal):', e)
  }
}

function mask(key: string, value: string) {
  if (!SECRET_KEYS.has(key)) return value
  if (value.length <= 8) return '••••••••'
  return '••••' + value.slice(-4)
}

export async function GET() {
  const guard = await requireRole('MANAGER')
  if ('error' in guard) return guard.error

  try {
    const rows = await prisma.$queryRaw<{ key: string; value: string }[]>`
      SELECT key, value FROM app_settings
    `
    const settings: Record<string, string> = {}
    for (const r of rows) settings[r.key] = mask(r.key, r.value)
    return Response.json({ settings })
  } catch (e) {
    console.error('[settings GET]', e)
    return Response.json({ settings: {}, error: 'DB error' })
  }
}

export async function POST(req: NextRequest) {
  const guard = await requireRole('MANAGER')
  if ('error' in guard) return guard.error

  try {
    const body = await req.json() as Record<string, string>

    // The storefront theme, layout included, is published only through the theme route, which
    // asks before a layout change and rebuilds every page. Refused here for every role.
    const themeKeys = themeKeysIn(body)
    if (themeKeys.length > 0) {
      return Response.json({ error: `${themeKeys.join(', ')} is saved through /api/admin/theme` }, { status: 400 })
    }

    // The selling settings (commission, credit levels, deadlines, top-up instructions, the
    // tick's stamp) have one writer, the admin-only selling route, which validates them and
    // keeps their history. Refused here for every role, and nothing else in the body is saved.
    if (Object.keys(body).some(isRefusedSettingKey)) {
      return Response.json({ error: 'Change this under Vendors.' }, { status: 400 })
    }

    // Closing the store or pausing orders is an owner decision.
    if (ADMIN_ONLY_KEYS.some(k => k in body) && guard.user.role !== 'ADMIN') {
      return Response.json({ error: 'Forbidden' }, { status: 403 })
    }

    // The live switch has two values. Anything else would read as "off" while looking saved.
    if (LIVE_KEY in body && !isLiveValue(body[LIVE_KEY])) {
      return Response.json({ error: `${LIVE_KEY} must be 'true' or 'false'` }, { status: 400 })
    }
    if (CHECKOUT_KEY in body && !isLiveValue(body[CHECKOUT_KEY])) {
      return Response.json({ error: `${CHECKOUT_KEY} must be 'true' or 'false'` }, { status: 400 })
    }
    // Seller checkout goes on only while the deadline job is running: without it an unanswered
    // seller order would never end. Saving 'false' is never refused.
    if (body[CHECKOUT_KEY] === 'true') {
      const stamp = await prisma.$queryRaw<{ value: string }[]>`SELECT value FROM app_settings WHERE key = ${TICK_KEY}`
      if (!tickFresh(stamp[0]?.value, new Date(), TICK_SWITCH_MINUTES)) {
        return Response.json({ error: TICK_STALE_TEXT }, { status: 409 })
      }
    }

    // The store status (maintenance and holiday) is checked as a whole before anything in this
    // request is written: a refused value saves nothing, and what is stored is the normalized form.
    if (MAINTENANCE_KEY in body) {
      let posted: unknown
      try {
        posted = JSON.parse(String(body[MAINTENANCE_KEY]))
      } catch {
        return Response.json({ error: 'The store status could not be read. Reload the page and try again.' }, { status: 400 })
      }
      const row = await prisma.$queryRaw<{ value: string }[]>`SELECT value FROM app_settings WHERE key = ${MAINTENANCE_KEY}`
      const checked = validateMaintenance(posted, new Date(), parseMaintenance(row[0]?.value))
      if ('error' in checked) return Response.json({ error: checked.error }, { status: 400 })
      body[MAINTENANCE_KEY] = JSON.stringify(checked.value)
    }

    // The mail copy of the logo is the server's to write, from the logo itself (below).
    delete body[EMAIL_LOGO_KEY]

    const entries = Object.entries(body).filter(
      ([, v]) => v !== undefined && v !== '' && !v.startsWith('••'),
    )

    if (entries.length === 0) {
      return Response.json({ success: true, saved: 0, message: 'Nothing to save (no changed values)' })
    }

    // The default margin over Daraz inside the Daraz controls has one writer, /api/admin/daraz/margin, which
    // previews, reprices and records it. Whatever the page sent for the pair, the saved pair stays.
    const controlsAt = entries.findIndex(([k]) => k === CONTROL_KEY)
    if (controlsAt >= 0) {
      const saved = await prisma.$queryRaw<{ value: string }[]>`SELECT value FROM app_settings WHERE key = ${CONTROL_KEY}`
      entries[controlsAt] = [CONTROL_KEY, keepStoredMargin(entries[controlsAt][1], saved[0]?.value ?? null)]
    }

    for (const [key, value] of entries) {
      await prisma.$executeRaw`
        INSERT INTO app_settings (key, value, updated_at)
        VALUES (${key}, ${value}, NOW())
        ON CONFLICT (key) DO UPDATE SET value = ${value}, updated_at = NOW()
      `
    }

    // A new store logo: mails get a PNG copy of it when it is an uploaded WebP (Outlook shows no
    // WebP). The logo is saved by now, so a copy that fails only leaves mails on the WebP
    // itself (no logo in Outlook on the desktop, fine everywhere else).
    const logo = entries.find(([k]) => k === 'STORE_LOGO_URL')
    if (logo) await saveEmailLogo(logo[1])

    // The switch going on makes every listed seller's shop public at this moment: that is
    // the day its new-shop lift starts, not the day the admin listed it. The switch is saved
    // by now, so a stamp that fails must not fail the request or skip the revalidation below.
    if (entries.some(([k]) => k === LIVE_KEY)) {
      await stampPublicSinceQuietly()
    }
    if (entries.some(([k]) => PUBLIC_SITE_KEYS.has(k))) {
      revalidatePath('/', 'layout')
    }
    // New start and end times: the boundary check must not go on using the ones it read before.
    if (entries.some(([k]) => k === MAINTENANCE_KEY)) forgetModeBoundaries()
    if (entries.some(([k]) => k.startsWith('RESEND_'))) {
      invalidateEmailConfigCache()
    }
    if (entries.some(([k]) => k.startsWith('EMAIL_TEMPLATE_'))) {
      invalidateActiveVariantCache()
    }
    if (entries.some(([k]) => k.startsWith('ESEWA_') || k.startsWith('KHALTI_'))) {
      invalidatePaymentConfigCache()
    }
    if (entries.some(([k]) => k === 'PAYMENT_ESEWA_ENABLED' || k === 'PAYMENT_KHALTI_ENABLED')) {
      invalidateEnabledPaymentMethodsCache()
    }
    if (entries.some(([k]) => k === 'RETURN_WINDOW_DAYS')) {
      invalidateReturnWindowCache()
    }
    if (entries.some(([k]) => k.startsWith('FCM_'))) {
      invalidateFcmConfigCache()
    }

    return Response.json({ success: true, saved: entries.length })
  } catch (e) {
    console.error('[settings POST]', e)
    const msg = e instanceof Error ? e.message : String(e)
    return Response.json({ error: msg }, { status: 500 })
  }
}
