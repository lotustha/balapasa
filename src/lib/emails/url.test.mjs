// Addresses inside a mail: every picture absolute, and the logo a mail client can show.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { absoluteUrl, pickEmailLogo, pngCopyPath, isLocalWebp, withLiveBrand, DEFAULT_EMAIL_LOGO } from './url.ts'
import { logoPngPath } from '../../../scripts/emails/logo-png.mjs'

const SITE = 'https://balapasa.com.np'

test('absoluteUrl: a stored path becomes an address on the store', () => {
  assert.equal(absoluteUrl('/uploads/images/earbuds-l8x4.webp', SITE), 'https://balapasa.com.np/uploads/images/earbuds-l8x4.webp')
  assert.equal(absoluteUrl('uploads/images/a.jpg', SITE), 'https://balapasa.com.np/uploads/images/a.jpg')
  assert.equal(absoluteUrl('/logo.png', 'https://balapasa.com.np/'), 'https://balapasa.com.np/logo.png')
  assert.equal(absoluteUrl('///logo.png', 'https://shop.test///'), 'https://shop.test/logo.png')
  assert.equal(absoluteUrl('  /logo.png  ', SITE), 'https://balapasa.com.np/logo.png')
})

test('absoluteUrl: an http(s) address stays as it is', () => {
  assert.equal(absoluteUrl('https://cdn.test/a.png', SITE), 'https://cdn.test/a.png')
  assert.equal(absoluteUrl('HTTP://cdn.test/a.png', SITE), 'HTTP://cdn.test/a.png')
})

test('absoluteUrl: "//host" is not another site, it is read as a path on the store', () => {
  assert.equal(absoluteUrl('//evil.test/a.png', SITE), 'https://balapasa.com.np/evil.test/a.png')
})

test('absoluteUrl: no address gives empty, so a template keeps its "no picture" box', () => {
  for (const v of [undefined, null, '', '   ']) assert.equal(absoluteUrl(v, SITE), '')
})

test('the layout header is unchanged: no logo means /logo.png on the store', () => {
  assert.equal(absoluteUrl(undefined || DEFAULT_EMAIL_LOGO, 'https://shop.example.invalid'), 'https://shop.example.invalid/logo.png')
})

test('only an uploaded WebP of ours has a PNG copy', () => {
  assert.equal(pngCopyPath('/uploads/images/store-logo-mq1.webp'), '/uploads/images/store-logo-mq1.png')
  assert.equal(pngCopyPath('/uploads/images/Logo.WEBP'), '/uploads/images/Logo.png')
  for (const bad of [
    null, '', '/logo.png', '/uploads/images/a.png', 'https://cdn.test/a.webp', '/uploads/videos/a.webp',
    '/uploads/images/../../etc/a.webp', '/uploads/images/sub/a.webp', '/uploads/images/.hidden.webp', '/uploads/images/a..webp',
  ]) {
    assert.equal(pngCopyPath(bad), null, String(bad))
    assert.equal(isLocalWebp(bad), false, String(bad))
  }
})

test('the route and the script derive the same copy path as the site reads', () => {
  for (const v of ['/uploads/images/store-logo-mq1.webp', '/uploads/images/a..webp', '/logo.png', 'https://x.test/a.webp', '', null, ' /uploads/images/b.webp ']) {
    assert.equal(logoPngPath(v), pngCopyPath(v), String(v))
  }
})

test('pickEmailLogo: the PNG copy only while it is the copy of the logo set now', () => {
  const webp = '/uploads/images/store-logo-mq1.webp'
  assert.equal(pickEmailLogo(webp, '/uploads/images/store-logo-mq1.png'), '/uploads/images/store-logo-mq1.png')
  // The logo changed to another WebP and no copy was made: the new logo, never the old copy.
  assert.equal(pickEmailLogo('/uploads/images/new.webp', '/uploads/images/store-logo-mq1.png'), '/uploads/images/new.webp')
})

test('pickEmailLogo: a WebP with no copy is mailed as it is, not swapped for /logo.png', () => {
  // The day this deploys: the logo is a WebP and no copy has been made yet. Mails keep showing it.
  const webp = '/uploads/images/store-logo-mq1.webp'
  assert.equal(pickEmailLogo(webp, null), webp)
  assert.equal(pickEmailLogo(webp, ''), webp)
  // A full address, even on this site, is never copied: mailed as it is.
  assert.equal(pickEmailLogo('https://balapasa.com.np/uploads/images/x.webp', null), 'https://balapasa.com.np/uploads/images/x.webp')
  assert.equal(pickEmailLogo('https://cdn.test/logo.webp?v=2', '/uploads/images/x.png'), 'https://cdn.test/logo.webp?v=2')
  // /logo.png only when no logo is set.
  assert.equal(pickEmailLogo('  ', null), DEFAULT_EMAIL_LOGO)
})

test('pickEmailLogo: a logo that is not a WebP is used as it is, whatever copy was stored', () => {
  assert.equal(pickEmailLogo('/uploads/images/logo.png', '/uploads/images/store-logo-mq1.png'), '/uploads/images/logo.png')
  assert.equal(pickEmailLogo('https://cdn.test/logo.jpg', null), 'https://cdn.test/logo.jpg')
  assert.equal(pickEmailLogo(null, null), DEFAULT_EMAIL_LOGO)
  assert.equal(pickEmailLogo('', '/uploads/images/x.png'), DEFAULT_EMAIL_LOGO)
})

test('withLiveBrand: a sample with brand fields gets the live store, and its links move with it', () => {
  const sample = {
    siteUrl: 'https://balapasa.com', siteName: 'Balapasa', tagline: 'T', logoUrl: '/logo.png',
    orderUrl: 'https://balapasa.com/track-order/X', other: 'https://elsewhere.test/a', items: [{ name: 'a' }],
  }
  const out = withLiveBrand(sample, 'https://balapasa.com', { siteUrl: 'https://balapasa.com.np', siteName: 'Bala Pasa', logoUrl: '/uploads/images/l.png' })
  assert.deepEqual(out, {
    siteUrl: 'https://balapasa.com.np', siteName: 'Bala Pasa', tagline: 'T', logoUrl: '/uploads/images/l.png',
    orderUrl: 'https://balapasa.com.np/track-order/X', other: 'https://elsewhere.test/a', items: [{ name: 'a' }],
  })
  assert.equal(sample.siteUrl, 'https://balapasa.com', 'the shared sample is not changed')
  // "https://balapasa.com.np/x" does not start with "https://balapasa.com/": left alone.
  assert.equal(withLiveBrand({ siteUrl: 'x', u: 'https://balapasa.com.np/x' }, 'https://balapasa.com', { siteUrl: 's', siteName: 'n', logoUrl: 'l' }).u, 'https://balapasa.com.np/x')
})

test('withLiveBrand: a sample without brand fields is copied as it is', () => {
  const sample = { recipientEmail: 'a@b.test' }
  const out = withLiveBrand(sample, 'https://balapasa.com', { siteUrl: 's', siteName: 'n', logoUrl: 'l' })
  assert.deepEqual(out, sample)
  assert.notEqual(out, sample)
})
