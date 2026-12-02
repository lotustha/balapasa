import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'

// The house mails, held byte for byte. Each look of the four per-order templates a seller order
// also uses is rendered with the same invented fixtures and compared with the rendering saved
// before the optional `seller` prop was added (house-render/*.html). Without a seller, nothing
// may change. HOUSE_RENDER_SAVE=1 writes the files; it was run once, before any template edit.

// The templates are app code: 'server-only' and extensionless relative imports. Both resolve here.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'server-only') return { url: 'data:text/javascript,export {}', shortCircuit: true }
    if (specifier.startsWith('.') && !/\.[cm]?[jt]s$/.test(specifier) && context.parentURL?.endsWith('.ts')) {
      return next(`${specifier}.ts`, context)
    }
    return next(specifier, context)
  },
})

const dir = new URL('./house-render/', import.meta.url)
const SAVE = process.env.HOUSE_RENDER_SAVE === '1'

const brand = { siteUrl: 'https://shop.example.invalid', siteName: 'Test Store', tagline: 'Things for the home', logoUrl: '/logo.png' }
const order = { orderId: 'ckhouserender0000000001', orderCode: 'DZ-TEST-0001', recipientName: 'Chartest Buyer <&>' }
const orderUrl = 'https://shop.example.invalid/track-order/DZ-TEST-0001'

const LOOKS = {
  'shipment-update': {
    branded: ['../emails/templates/shipment-update/branded.ts', 'shipmentUpdateBranded'],
    compact: ['../emails/templates/shipment-update/compact.ts', 'shipmentUpdateCompact'],
    minimal: ['../emails/templates/shipment-update/minimal.ts', 'shipmentUpdateMinimal'],
  },
  'delivery-dispatched': {
    branded: ['../emails/templates/delivery-dispatched/branded.ts', 'deliveryDispatchedBranded'],
    compact: ['../emails/templates/delivery-dispatched/compact.ts', 'deliveryDispatchedCompact'],
    minimal: ['../emails/templates/delivery-dispatched/minimal.ts', 'deliveryDispatchedMinimal'],
  },
  'delivery-exception': {
    branded: ['../emails/templates/delivery-exception/branded.ts', 'deliveryExceptionBranded'],
    compact: ['../emails/templates/delivery-exception/compact.ts', 'deliveryExceptionCompact'],
    minimal: ['../emails/templates/delivery-exception/minimal.ts', 'deliveryExceptionMinimal'],
  },
  'customer-order-cancelled': {
    branded: ['../emails/templates/customer-order-cancelled/branded.ts', 'customerOrderCancelledBranded'],
  },
}

// Every case the house sends today, per template.
const CASES = {
  'shipment-update': [
    ['shipped', { orderId: order.orderId, recipientName: order.recipientName, status: 'SHIPPED', trackingUrl: orderUrl, shippingOption: 'Pick & Drop', ...brand }],
    ['delivered', { orderId: order.orderId, recipientName: order.recipientName, status: 'DELIVERED', trackingUrl: null, shippingOption: null, ...brand }],
    ['cancelled', { orderId: order.orderId, recipientName: order.recipientName, status: 'CANCELLED', ...brand }],
  ],
  'delivery-dispatched': [
    ['full', { ...order, courierName: 'Pick & Drop', trackingNumber: 'PND123456', etaText: 'Same day, by 6 PM', orderUrl, ...brand }],
    ['bare', { ...order, orderCode: null, courierName: 'Store Rider', trackingNumber: null, etaText: null, orderUrl, ...brand }],
  ],
  'delivery-exception': ['PICKUP_FAILED', 'DELIVERY_ATTEMPT_FAILED', 'REDELIVERY', 'REATTEMPTS_FAILED', 'CANCELLED'].map((kind, i) => [
    kind.toLowerCase(), { ...order, orderCode: i === 1 ? null : order.orderCode, kind, comment: i % 2 ? null : 'Customer asked to call <later>', orderUrl, ...brand },
  ]),
  'customer-order-cancelled': [
    ['cod', { ...order, total: 1250.5, paymentMethod: 'Cash on Delivery', refundPending: false, orderUrl, ...brand }],
    ['refund', { ...order, orderCode: null, total: 4999, paymentMethod: 'eSewa', refundPending: true, orderUrl, ...brand }],
  ],
}

for (const [template, looks] of Object.entries(LOOKS)) {
  for (const [look, [path, name]] of Object.entries(looks)) {
    test(`the house ${template} mail, ${look} look, renders byte for byte as before`, async () => {
      const variant = (await import(path))[name]
      assert.equal(typeof variant?.render, 'function', `${name} exports a variant`)
      for (const [label, data] of CASES[template]) {
        const out = variant.render(data)
        const text = `${out.subject}\n---\n${out.html}`
        const file = new URL(`${template}.${look}.${label}.html`, dir)
        if (SAVE) {
          mkdirSync(dir, { recursive: true })
          writeFileSync(file, text)
          continue
        }
        assert.ok(existsSync(file), `saved rendering missing: ${file.pathname}`)
        // Line endings only: git may check the saved files out with CRLF.
        const lf = s => s.replace(/\r\n/g, '\n')
        assert.equal(lf(text), lf(readFileSync(file, 'utf8')), `${template} ${look} ${label} changed`)
      }
    })
  }
}

test('with a seller, every look says who sold it, and the cancel mail speaks of nothing charged', async () => {
  const seller = { name: 'SEED Gadget <House>' }
  for (const [template, looks] of Object.entries(LOOKS)) {
    for (const [look, [path, name]] of Object.entries(looks)) {
      const variant = (await import(path))[name]
      for (const [label, data] of CASES[template]) {
        const { html } = variant.render({ ...data, seller })
        assert.ok(html.includes('Sold by <strong style="color:#0F172A;">SEED Gadget &lt;House&gt;</strong>'), `${template} ${look} ${label}`)
        if (template === 'customer-order-cancelled') {
          assert.ok(html.includes('nothing was charged'), label)
          assert.ok(!html.includes('Refund coming') && !html.includes('as you requested'), label)
        }
        if (template === 'delivery-exception' && data.kind === 'CANCELLED') assert.ok(html.includes('nothing was charged'), look)
      }
    }
  }
  const accepted = (await import(LOOKS['shipment-update'].branded[0])).shipmentUpdateBranded
    .render({ ...CASES['shipment-update'][0][1], status: 'ACCEPTED', seller })
  assert.ok(accepted.html.includes('was accepted by SEED Gadget &lt;House&gt;'))
})

test("a seller order's status mail names its order code, never its internal id", async () => {
  const seller = { name: 'SEED Gadget House' }
  for (const [look, [path, name]] of Object.entries(LOOKS['shipment-update'])) {
    const variant = (await import(path))[name]
    for (const status of ['ACCEPTED', 'DELIVERED']) {
      const { subject, html } = variant.render({ orderId: 'vo_0123456789abcdef01234567', orderCode: 'BPSSEED-K7Q4XM', recipientName: 'Chartest Buyer', status, trackingUrl: orderUrl, seller, ...brand })
      assert.ok(subject.includes('BPSSEED-K7Q4XM') && html.includes('BPSSEED-K7Q4XM'), `${look} ${status}`)
      assert.ok(!subject.includes('VO_01234') && !html.includes('VO_01234'), `${look} ${status}`)
    }
  }
})
