/**
 * Two small rules of the isolation check (isolation-check.mjs), kept apart so they can be tested:
 * what a product in a public list must look like for the customer apps to parse it, and whether
 * the check may place its test orders without anything sending a message. Pure, no imports.
 */

/**
 * Settings that make a placed or confirmed order send something: a WhatsApp message to the
 * order's phone, an email to the shop's own addresses. The check sets them aside (renames the
 * key) while it places orders and puts them back when it ends.
 */
export const PARK_KEYS = ['WHATSAPP_ACCESS_TOKEN', 'ORDER_NOTIFICATION_EMAIL', 'LOW_STOCK_NOTIFICATION_EMAIL']

/** What a set-aside setting's key starts with. */
export const PARKED_PREFIX = 'isocheck-parked:'

const isSet = value => typeof value === 'string' && value.trim() !== '' && !value.trim().startsWith('your-')

/**
 * Why the check must not place test orders here, or null when it may. `settingKeys` are the keys
 * of app_settings as they are now, after the setting aside; `env` is what the app's own
 * environment file holds. Nothing in the environment can be set aside from outside the app, and
 * the push settings are remembered by the app for half a minute, so both refuse.
 */
export function quietRefusal({ env, settingKeys }) {
  const keys = new Set(settingKeys)
  for (const key of PARK_KEYS) {
    if (keys.has(key)) return `${key} is still in app_settings: it was not set aside`
  }
  if (isSet(env.WHATSAPP_ACCESS_TOKEN)) return 'WHATSAPP_ACCESS_TOKEN is set in the environment: an order would message its phone number'
  if (isSet(env.WA_NOTIFY_URL) && isSet(env.WA_NOTIFY_TOKEN)) return 'WA_NOTIFY_URL is set in the environment: an order would alert the WhatsApp bot'
  if (isSet(env.FCM_PRIVATE_KEY) || keys.has('FCM_PRIVATE_KEY')) return 'FCM_PRIVATE_KEY is set: an order would push to staff phones'
  return null
}

const isText = value => typeof value === 'string'
const isWhole = value => typeof value === 'number' && Number.isInteger(value)

/**
 * What is wrong with one product of a public list, or null. A price that is not a number above
 * zero, a stock or review count that is not a whole number, or a null inside `images` or `tags`
 * stops the customer app's whole screen from parsing. `short` is the lookup by slugs, which
 * sends neither stock nor tags.
 */
export function shapeFault(product, { short = false } = {}) {
  if (!product || typeof product !== 'object') return 'not an object'
  const say = what => `${product.id ?? '(no id)'}: ${what}`
  if (typeof product.price !== 'number' || !(product.price > 0)) return say(`price is ${JSON.stringify(product.price)}`)
  if (!isWhole(product.reviewCount)) return say(`reviewCount is ${JSON.stringify(product.reviewCount)}`)
  if (!Array.isArray(product.images) || !product.images.every(isText)) return say('images is not a list of text')
  if (short) return null
  if (!isWhole(product.stock)) return say(`stock is ${JSON.stringify(product.stock)}`)
  if (!Array.isArray(product.tags) || !product.tags.every(isText)) return say('tags is not a list of text')
  return null
}
