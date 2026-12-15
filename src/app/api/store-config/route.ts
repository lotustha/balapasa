import { after } from 'next/server'
import { prisma } from '@/lib/prisma'
import { settleModeBoundaries } from '@/lib/modes-settle'
import { settleHappyHour } from '@/lib/happy-hour-settle'
import { getEnabledPaymentMethods } from '@/lib/payment-methods-server'
import { parseMaintenance, parseBanner, MAINTENANCE_FALLBACK_TITLE } from '@/lib/site-settings-shared'
import { legacyMaintenance, storeConfigMode } from '@/lib/site-mode'
import { getSiteSettings } from '@/lib/site-settings'
import { getShopScope } from '@/lib/catalog/scope'
import { toCard } from '@/lib/catalog/public-product'
import { dealOfDay, homeSpotlight } from '@/lib/catalog/home-market'
import { appSpotlightSlides, type AppSpotlightSlide } from '@/lib/catalog/app-spotlight'
import { parseBotSettings } from '@/lib/chat-bot/settings'

/** The home banner's slides for the app, as the web home shows them; none when they cannot be read. */
type Scope = Awaited<ReturnType<typeof getShopScope>> | null

async function readSpotlight(now: Date, scope: Scope): Promise<AppSpotlightSlide[]> {
  try {
    const settings = await getSiteSettings()
    const deal = scope ? await dealOfDay(scope).catch(() => null) : null
    const marketplace = scope?.marketplace === true
    const slides = await homeSpotlight(settings.spotlight, scope, {
      now,
      excludeId: deal && deal.salePrice !== null ? deal.id : null,
      card: row => toCard(row, {
        marketplace, tracked: true, platformShopIds: scope?.platformShopIds, orderableShopIds: scope?.sellingShopIds, saleWindow: true, now,
      }),
    })
    return appSpotlightSlides(slides)
  } catch {
    return []
  }
}

// Public store settings — safe to expose to customers
const PUBLIC_KEYS = [
  'FREE_DELIVERY_THRESHOLD',
  'STORE_NAME',
  'STORE_PHONE',
  'STORE_EMAIL',
  'STORE_ADDRESS',
  'STORE_LOGO_URL',
  'STORE_THEME',
  'FACEBOOK_PIXEL_ID',
  'FACEBOOK_PAGE_ID',
  'WHATSAPP_NUMBER',
  'CONTACT_INSTAGRAM',
  'CONTACT_X',
  'CONTACT_YOUTUBE',
  'DELIVERY_MODE',
  'DELIVERY_ENABLED',
  // Read by the mobile app: it has no storefront page to show the maintenance screen or banner on.
  'MAINTENANCE_JSON',
  'STORE_BANNER_JSON',
  // The website chat bubble: on or off, and what it is called and says first. No other bot setting.
  'CHATBOT_WEB',
  'CHATBOT_NAME',
  'CHATBOT_GREETING',
]

/** The chat bubble's values when nothing can be read: off, with the default name and greeting. */
const CHAT_OFF = parseBotSettings({})

export async function GET() {
  // Cached pages catch up at a mode's start or end; after the response, never in its way.
  after(() => settleModeBoundaries(new Date()))
  after(() => settleHappyHour(new Date()))
  try {
    const now = new Date()
    // Read once: the banner and the app's house-shop list both need it. A failure here must not take
    // the whole config down to its fallback, so it degrades to no scope.
    const scope: Scope = await getShopScope().catch(() => null)
    const [settings, enabledPaymentMethods, spotlight] = await Promise.all([
      prisma.appSetting.findMany({ where: { key: { in: PUBLIC_KEYS } } }),
      getEnabledPaymentMethods(),
      readSpotlight(now, scope),
    ])
    const config: Record<string, string> = {}
    for (const s of settings) config[s.key] = s.value
    const maintenance = parseMaintenance(config.MAINTENANCE_JSON)
    const banner = parseBanner(config.STORE_BANNER_JSON)
    const bot = parseBotSettings({ CHATBOT_WEB: config.CHATBOT_WEB, CHATBOT_NAME: config.CHATBOT_NAME, CHATBOT_GREETING: config.CHATBOT_GREETING })
    return Response.json({
      FREE_DELIVERY_THRESHOLD: parseInt(config.FREE_DELIVERY_THRESHOLD ?? '5000', 10),
      enabledPaymentMethods,
      STORE_NAME:      config.STORE_NAME      ?? process.env.NEXT_PUBLIC_STORE_NAME ?? 'Balapasa',
      STORE_PHONE:     config.STORE_PHONE     ?? '',
      STORE_EMAIL:     config.STORE_EMAIL     ?? '',
      STORE_ADDRESS:   config.STORE_ADDRESS   ?? 'Kathmandu, Nepal',
      STORE_LOGO_URL:  config.STORE_LOGO_URL  ?? '',
      STORE_THEME:     config.STORE_THEME     ?? 'emerald',
      FACEBOOK_PIXEL_ID: config.FACEBOOK_PIXEL_ID ?? '',
      FACEBOOK_PAGE_ID:    config.FACEBOOK_PAGE_ID    ?? '',
      WHATSAPP_NUMBER:     config.WHATSAPP_NUMBER     ?? '',
      CONTACT_INSTAGRAM:   config.CONTACT_INSTAGRAM   ?? '',
      CONTACT_X:           config.CONTACT_X           ?? '',
      CONTACT_YOUTUBE:     config.CONTACT_YOUTUBE     ?? '',
      DELIVERY_MODE:    (config.DELIVERY_MODE === 'FREE' ? 'FREE' : 'PAID') as 'FREE' | 'PAID',
      DELIVERY_ENABLED: config.DELIVERY_ENABLED !== 'false',
      CHATBOT_WEB:      bot.web,
      CHATBOT_NAME:     bot.name,
      CHATBOT_GREETING: bot.greeting,
      // The old object the apps in the stores read. Its keys and meaning stay; its values are what
      // is in effect now, so a paused holiday pauses those apps and a closing set for next week
      // does not close them today.
      maintenance: legacyMaintenance(maintenance, now),
      banner: banner.enabled && banner.message ? { message: banner.message, linkLabel: banner.linkLabel, linkUrl: banner.linkUrl } : null,
      // The same, in full: kind, the strip sentence, the holiday and the next change (ISO times).
      mode: storeConfigMode(maintenance, now),
      // The home banner's slides (picture slides, then products), for apps that show them; [] when none.
      spotlight,
      // Bala Pasa's own shops: a cart line whose product's shop is one of these (or has none) is
      // Bala Pasa's, the lines automatic discounts and checkout's house package are measured on.
      platformShopIds: scope?.platformShopIds ?? [],
    }, { headers: { 'Cache-Control': 'public, max-age=60' } })
  } catch {
    return Response.json({ FREE_DELIVERY_THRESHOLD: 5000, STORE_NAME: process.env.NEXT_PUBLIC_STORE_NAME ?? 'Balapasa', STORE_PHONE: '', STORE_EMAIL: '', STORE_ADDRESS: '', STORE_LOGO_URL: '', WHATSAPP_NUMBER: '', CHATBOT_WEB: CHAT_OFF.web, CHATBOT_NAME: CHAT_OFF.name, CHATBOT_GREETING: CHAT_OFF.greeting, DELIVERY_MODE: 'PAID' as const, DELIVERY_ENABLED: true, enabledPaymentMethods: ['COD', 'ESEWA', 'KHALTI'], maintenance: { closed: false, ordersPaused: false, title: MAINTENANCE_FALLBACK_TITLE, message: '', backBy: null }, mode: null, spotlight: [] })
  }
}
