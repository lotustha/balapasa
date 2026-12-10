import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'

// Every picture a mail carries is an absolute address: a stored /uploads path is a broken picture
// in every mail client. Renders the templates with product pictures, and the "Sold by" line.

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

const brand = { siteUrl: 'https://shop.example.invalid/', siteName: 'Test Store', logoUrl: '/uploads/images/logo.png' }
const srcs = html => [...html.matchAll(/<img src="([^"]*)"/g)].map(m => m[1])

test('order confirmation: product pictures and the logo are absolute', async () => {
  const { renderOrderConfirmation } = await import('./order-confirmation.ts')
  const { html } = renderOrderConfirmation({
    orderId: 'ckimagestest00000000001', recipientName: 'A', recipientEmail: 'a@example.invalid', recipientPhone: '1', address: 'x',
    shippingOption: 'Pick &amp; Drop', subtotal: 100, deliveryCharge: 0, total: 100, paymentMethod: 'COD',
    items: [
      { name: 'Stored path', quantity: 1, price: 50, image: '/uploads/images/earbuds.webp' },
      { name: 'Web address', quantity: 1, price: 50, image: 'https://cdn.example.invalid/a.jpg' },
      { name: 'No picture', quantity: 1, price: 0 },
    ],
    ...brand,
  })
  assert.deepEqual(srcs(html), [
    'https://shop.example.invalid/uploads/images/logo.png',
    'https://shop.example.invalid/uploads/images/earbuds.webp',
    'https://cdn.example.invalid/a.jpg',
  ])
})

test('abandoned cart and back in stock: the product picture is absolute', async () => {
  const { abandonedCartBranded } = await import('./templates/abandoned-cart/branded.ts')
  const cart = abandonedCartBranded.render({
    ...brand, recipientName: 'A', cartUrl: 'https://shop.example.invalid/cart', itemCount: 1, subtotal: 10,
    items: [{ name: 'x', quantity: 1, price: 10, image: 'uploads/images/a.webp' }],
  })
  assert.ok(srcs(cart.html).includes('https://shop.example.invalid/uploads/images/a.webp'), srcs(cart.html).join(' '))

  const { backInStockBranded } = await import('./templates/back-in-stock/branded.ts')
  const back = backInStockBranded.render({
    ...brand, recipientName: 'A', productName: 'x', productUrl: 'https://shop.example.invalid/products/x', price: 10,
    imageUrl: '/uploads/images/b.webp', productId: 'p1',
  })
  assert.ok(srcs(back.html).includes('https://shop.example.invalid/uploads/images/b.webp'), srcs(back.html).join(' '))
  const none = backInStockBranded.render({ ...brand, productName: 'x', productUrl: 'u', price: 10, imageUrl: null, productId: 'p1' })
  assert.equal(srcs(none.html).length, 1, 'only the logo')
})

test('"Sold by": the shop logo only as an absolute address; none for the house', async () => {
  const { soldByLine } = await import('./layout.ts')
  assert.equal(soldByLine(undefined), '')
  assert.equal(soldByLine(null), '')
  assert.doesNotMatch(soldByLine({ name: 'Shop' }), /<img/)
  assert.doesNotMatch(soldByLine({ name: 'Shop', logoUrl: '/uploads/images/s.webp' }), /<img/)
  assert.doesNotMatch(soldByLine({ name: 'Shop', logoUrl: null }), /<img/)
  const line = soldByLine({ name: 'Shop <1>', logoUrl: 'https://shop.example.invalid/uploads/images/s.webp?a="b"' })
  assert.deepEqual(srcs(line), ['https://shop.example.invalid/uploads/images/s.webp?a=&quot;b&quot;'])
  assert.match(line, /Sold by <strong[^>]*>Shop &lt;1&gt;<\/strong>/)
})
