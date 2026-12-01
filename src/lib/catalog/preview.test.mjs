import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  PREVIEW_BASE, PREVIEW_BAND_TEXT, PREVIEW_LEGACY_TEXT,
  isPreviewPath, mayPreview, previewLoginHref, previewProductHref, previewStoreHref,
} from './preview.ts'

// The admin preview: who may open it, where everyone else is sent, and, read from source,
// that its pages build their own scope and never touch what the public pages cache.

const root = fileURLToPath(new URL('../../../', import.meta.url))
const src = path => readFileSync(root + path, 'utf8').replace(/\r\n/g, '\n')

const PAGES = {
  shop: 'src/app/(preview)/preview/shop/[slug]/page.tsx',
  listing: 'src/app/(preview)/preview/products/page.tsx',
  product: 'src/app/(preview)/preview/products/[slug]/page.tsx',
}

test('only an admin may open the preview', () => {
  assert.equal(mayPreview('ADMIN'), true)
  for (const role of ['MANAGER', 'STAFF', 'CUSTOMER', 'admin', '', null, undefined]) {
    assert.equal(mayPreview(role), false, String(role))
  }
})

test('a preview path is /preview or anything under it, and nothing that only starts alike', () => {
  assert.equal(isPreviewPath('/preview'), true)
  assert.equal(isPreviewPath('/preview/products'), true)
  assert.equal(isPreviewPath('/preview/shop/some-shop'), true)
  assert.equal(isPreviewPath('/previews'), false)
  assert.equal(isPreviewPath('/preview-me'), false)
  assert.equal(isPreviewPath('/products/preview'), false)
  assert.equal(isPreviewPath('/'), false)
})

test('everyone else is sent to sign in, to come back to the same preview page', () => {
  assert.equal(previewLoginHref('/preview/products'), '/login?returnTo=%2Fpreview%2Fproducts')
  assert.equal(previewLoginHref('/preview/shop/a b'), '/login?returnTo=%2Fpreview%2Fshop%2Fa%20b')
})

test('the links the admin screens use point inside the preview', () => {
  assert.equal(PREVIEW_BASE, '/preview')
  assert.equal(previewStoreHref('seed-gadget-house'), '/preview/shop/seed-gadget-house')
  assert.equal(previewProductHref('seed-lamp-9920000001'), '/preview/products/seed-lamp-9920000001')
  // A slug is one path segment whatever it holds.
  assert.equal(previewStoreHref('a/b?c'), '/preview/shop/a%2Fb%3Fc')
})

test('the two sentences are the plan\'s', () => {
  assert.equal(PREVIEW_BAND_TEXT, 'Preview. Customers cannot see this yet.')
  assert.equal(PREVIEW_LEGACY_TEXT, 'Run the backfill first.')
})

test('every preview page is rendered per request, kept from robots and checks the admin itself', () => {
  for (const [name, path] of Object.entries(PAGES)) {
    const text = src(path)
    assert.match(text, /export const dynamic = 'force-dynamic'/, name)
    assert.match(text, /robots: \{ index: false, follow: false \}/, name)
    assert.match(text, /getCurrentUser\(\)/, name)
    assert.match(text, /mayPreview\(/, name)
    assert.match(text, /redirect\(previewLoginHref\(/, name)
  }
})

test('every preview page builds its own forced scope and never the public, request-cached one', () => {
  for (const [name, path] of Object.entries(PAGES)) {
    const text = src(path)
    assert.match(text, /loadShopScope\(\{ forceLive: true/, name)
    assert.equal(/getShopScope/.test(text), false, name)
    assert.match(text, /scope\.legacy/, name)
    assert.match(text, /linkBase=\{PREVIEW_BASE\}/, name)
  }
  // The shop preview may open a shop that is not listed; so may the page of one of its products.
  assert.match(src(PAGES.shop), /alsoVisible: \[shop\.id\]/)
  assert.match(src(PAGES.product), /alsoVisible/)
  // Nothing can be bought or followed from the two pages that have such buttons.
  assert.match(src(PAGES.shop), /<ShopView[^>]*\bpreview\b/s)
  assert.match(src(PAGES.product), /<ProductView[^>]*\bpreview\b/s)
})

test('nothing in the preview rebuilds or writes what the public pages cache', () => {
  const all = [...Object.values(PAGES), 'src/app/(preview)/layout.tsx', 'src/components/shop/PreviewBand.tsx']
  for (const path of all) {
    const text = src(path)
    for (const forbidden of ['revalidatePath', 'revalidateTag', 'unstable_cache', 'generateStaticParams', 'export const revalidate']) {
      assert.equal(text.includes(forbidden), false, `${path}: ${forbidden}`)
    }
  }
})

test('the band says the plan\'s sentence and the layout shows it around every preview page', () => {
  assert.match(src('src/components/shop/PreviewBand.tsx'), /PREVIEW_BAND_TEXT/)
  const layout = src('src/app/(preview)/layout.tsx')
  assert.match(layout, /<PreviewBand/)
  assert.match(layout, /<ThemeProvider theme=\{[^}]*published\}/)
})

test('the middleware guards the preview for admins only, and robots keep out', () => {
  const text = src('src/middleware.ts')
  assert.match(text, /'\/preview\/:path\*'/)
  assert.match(text, /isPreviewPath\(pathname\)/)
  assert.match(text, /mayPreview\(/)
  assert.match(src('src/app/robots.ts'), /'\/preview\/'/)
})

test('a product page in the preview counts no view and no live viewer', () => {
  // The page's logic lives in useProductDetail since the product page was split into blocks.
  const text = src('src/components/product/useProductDetail.ts')
  // The three effects that tell the server or this browser "a shopper looked at this".
  const guarded = [...text.matchAll(/if \(preview\) return/g)].length
  assert.equal(guarded >= 3, true, `guards found: ${guarded}`)
})

test('the listing\'s filters stay inside the preview', () => {
  assert.match(src('src/components/shop/ProductsListing.tsx'), /<ProductSidebar[^>]*linkBase/s)
  const sidebar = src('src/components/ui/ProductSidebar.tsx')
  assert.equal(/router\.push\(`\/products/.test(sidebar), false)
  assert.equal(/: '\/products'/.test(sidebar), false)
})
