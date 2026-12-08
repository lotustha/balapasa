import { prisma } from '@/lib/prisma'
import { waAbandonedCart } from '@/lib/whatsapp'
import { sendEmailLogged } from '@/lib/email'
import { render as renderEmail } from '@/lib/emails/registry'
import { getSiteSettings } from '@/lib/site-settings'
import { getShopScope, visibleWhere } from '@/lib/catalog/scope'
import { parseCartItems, remindableLines, cartDecision, cartSavedAt, orderableIds, waitingIds } from '@/lib/abandoned-cart-lines'
import { blockFor } from '@/lib/catalog/shop-state'
import { effectiveSiteMode } from '@/lib/site-mode'

interface RecoveryResult { total: number; whatsapp: number; email: number; skipped?: 'orders-blocked' }

// Send recovery reminders for every cart left unpaid past its reminder window.
// WhatsApp goes to the captured phone; the email channel is best-effort — it
// only fires when the phone maps to a registered Profile with an email. Each
// cart is marked `reminded` exactly once so reminders never repeat. Idempotent
// and safe to re-run (the `reminded:false` filter drops already-nudged carts).
//
// While the store takes no orders (closed, ordering paused, or a holiday that pauses orders) it
// sends nothing and marks nothing: the carts are reminded on the first run after ordering reopens.
export async function runAbandonedCartRecovery(): Promise<RecoveryResult> {
  const settings = await getSiteSettings()
  if (effectiveSiteMode(settings.maintenance, new Date()).ordersBlocked) {
    return { total: 0, whatsapp: 0, email: 0, skipped: 'orders-blocked' }
  }

  const eligible = await prisma.cartAbandonment.findMany({
    where: { reminded: false, expiresAt: { lt: new Date() } },
  })
  if (eligible.length === 0) return { total: 0, whatsapp: 0, email: 0 }

  const cartUrl  = settings.storeUrl + '/cart'

  // A reminder names only products a shopper can still see and order: a product the admin has
  // blocked, or one of a banned or hidden shop, is left out, and so is one whose shop takes no
  // orders now (blockFor). One read for every cart.
  const lines = new Map(eligible.map(cart => [cart.id, parseCartItems(cart.cartJson)]))
  const ids = [...new Set([...lines.values()].flat().map(l => l.id).filter((id): id is string => id !== null))]
  const scope = await getShopScope()
  const products = ids.length
    ? await prisma.product.findMany({ where: { id: { in: ids }, AND: visibleWhere(scope) }, select: { id: true, shopId: true } })
    : []
  const visible = orderableIds(products, shopId => blockFor(scope, shopId))
  // Products of a shop that is only closed for now: their carts wait, unmarked, for it to reopen.
  const waiting = waitingIds(products, shopId => blockFor(scope, shopId))

  let whatsapp = 0
  let email = 0
  let waited = 0

  for (const cart of eligible) {
    // A line with no product id (a cart stored before the checkout sent one) is kept, as before.
    const items = remindableLines(lines.get(cart.id) ?? [], visible)
    const { mark } = cartDecision(lines.get(cart.id) ?? [], visible, waiting, { savedAt: cartSavedAt(cart.expiresAt), now: new Date() })
    // Nothing to name now, and a line's shop is only closed for now: keep the cart for a later run.
    if (!mark) { waited++; continue }
    // Every line's product known and gone for good: no reminder on either channel, but the cart is still marked.
    if (items.length > 0) {
      // WhatsApp — the original channel.
      const waId = await waAbandonedCart(cart.phone, cart.name ?? '').catch(() => null)
      if (waId) whatsapp++

      // Email — only if we can resolve a registered customer's address by phone.
      try {
        const profile = await prisma.profile.findFirst({
          where:  { phone: cart.phone },
          select: { email: true, name: true },
        })
        if (profile?.email) {
          const subtotal = items.reduce((s, i) => s + i.price * i.quantity, 0)
          const itemCount = items.reduce((s, i) => s + i.quantity, 0)
          const { subject, html } = await renderEmail('abandoned-cart', {
            recipientName: cart.name ?? profile.name ?? 'there',
            cartUrl,
            items,
            itemCount,
            subtotal,
            siteUrl:  settings.storeUrl,
            siteName: settings.siteName,
            tagline:  settings.seo.description,
          })
          const res = await sendEmailLogged('abandoned-cart', {
            to: profile.email, subject, html, context: { phone: cart.phone },
          })
          if (!res.error) email++
        }
      } catch { /* email is best-effort — never block the WhatsApp send or the mark */ }
    }

    await prisma.cartAbandonment.update({
      where: { id: cart.id },
      data:  { reminded: true },
    })
  }

  console.log(`[abandoned-cart] reminded total=${eligible.length - waited} waiting=${waited} whatsapp=${whatsapp} email=${email}`)
  return { total: eligible.length - waited, whatsapp, email }
}
