import test from 'node:test'
import assert from 'node:assert/strict'
import {
  IMAGE_RULES, MAX_PIXELS, UPLOADS_PER_HOUR, sniffImage, sizeRefusal, dimsRefusal, uploadStem, staleUploads,
  TYPE_REFUSAL, UNREADABLE, BUSY, TOO_MANY,
} from './shop-image.ts'

const bytes = (...parts) => new Uint8Array(parts.flatMap(p => (typeof p === 'string' ? [...p].map(c => c.charCodeAt(0)) : p)))
const ID = 's0dnyzqh34iz3l82pdn90ate'
const OTHER = 'w34fh9f2xhyqu2cpws9l6i02'

test('the limits are the spec\'s', () => {
  assert.deepEqual(IMAGE_RULES, {
    logo: { maxBytes: 2097152, minWidth: 256, minHeight: 256, width: 512, height: 512 },
    banner: { maxBytes: 4194304, minWidth: 1200, minHeight: 300, width: 1600, height: 400 },
  })
  assert.equal(MAX_PIXELS, 24_000_000)
  assert.equal(UPLOADS_PER_HOUR, 20)
  assert.equal(TYPE_REFUSAL, 'Use a JPG, PNG or WebP picture.')
  assert.equal(UNREADABLE, 'This picture could not be read. Try saving it again as a JPG.')
  assert.equal(BUSY, 'Another picture is being processed. Try again in a moment.')
  assert.equal(TOO_MANY, 'Too many uploads for this shop. Try again in an hour.')
})

test('a JPEG, a PNG and a WebP are known by their first bytes', () => {
  assert.equal(sniffImage(bytes([0xFF, 0xD8, 0xFF, 0xE0, 0, 0x10])), 'jpeg')
  assert.equal(sniffImage(bytes([0x89], 'PNG', [0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0x0D])), 'png')
  assert.equal(sniffImage(bytes('RIFF', [0x24, 0, 0, 0], 'WEBPVP8 ')), 'webp')
})

test('an SVG, a GIF, an HTML page, a PDF and an empty file are not', () => {
  for (const b of [
    bytes('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
    bytes('<?xml version="1.0"?><svg/>'),
    bytes('GIF89a', [1, 0, 1, 0]),
    bytes('<!doctype html><html>'),
    bytes('%PDF-1.7'),
    new Uint8Array(0),
    bytes([0xFF, 0xD8]),           // too short to be a JPEG
    bytes([0x89], 'PNG'),         // a PNG signature cut short
  ]) assert.equal(sniffImage(b), null)
})

test('RIFF that is not WEBP is not', () => {
  assert.equal(sniffImage(bytes('RIFF', [0x24, 0, 0, 0], 'WAVEfmt ')), null)
  assert.equal(sniffImage(bytes('RIFF', [0x24, 0, 0, 0], 'AVI LIST')), null)
  assert.equal(sniffImage(bytes('RIFF', [0, 0, 0, 0], 'WEB')), null)
})

test('a logo over 2 MB and a cover over 4 MB are refused with their sentence', () => {
  assert.equal(sizeRefusal('logo', 2097152), null)
  assert.equal(sizeRefusal('logo', 2097153), 'This file is larger than 2 MB.')
  assert.equal(sizeRefusal('banner', 4194304), null)
  assert.equal(sizeRefusal('banner', 4194305), 'This file is larger than 4 MB.')
  assert.equal(sizeRefusal('logo', 0), TYPE_REFUSAL)
})

test('a logo under 256 on either side and a cover under 1200 by 300 are refused', () => {
  const logo = 'This picture is too small. A logo needs at least 256 by 256 pixels.'
  const cover = 'This picture is too small. A cover photo needs at least 1200 by 300 pixels.'
  assert.equal(dimsRefusal('logo', 256, 256), null)
  assert.equal(dimsRefusal('logo', 255, 4000), logo)
  assert.equal(dimsRefusal('logo', 4000, 255), logo)
  assert.equal(dimsRefusal('logo', 100, 100), logo)
  assert.equal(dimsRefusal('banner', 1200, 300), null)
  assert.equal(dimsRefusal('banner', 1199, 300), cover)
  assert.equal(dimsRefusal('banner', 4000, 299), cover)
  for (const [w, h] of [[undefined, 300], [NaN, 400], [0, 0], [-1, 500]]) assert.equal(dimsRefusal('logo', w, h), UNREADABLE)
})

test('a picture over 24 million pixels is refused with the too-large sentence', () => {
  const large = 'This picture is too large. Make it smaller than 6000 by 4000 pixels.'
  assert.equal(dimsRefusal('logo', 6000, 4000), null)
  assert.equal(dimsRefusal('logo', 6000, 5000), large)
  assert.equal(dimsRefusal('banner', 40000, 40000), large)
  assert.equal(dimsRefusal('banner', 100000, 300), large)
})

test('the stem names the shop and the kind', () => {
  assert.equal(uploadStem(ID, 'logo'), `shop-${ID}-logo`)
  assert.equal(uploadStem(ID, 'banner'), `shop-${ID}-banner`)
})

test('of a shop\'s files, all but the saved one and the newest are stale', () => {
  const files = [
    `shop-${ID}-logo-a1.webp`, `shop-${ID}-logo-b2.webp`, `shop-${ID}-logo-c3.webp`, `shop-${ID}-logo-d4.webp`,
  ]
  assert.deepEqual(
    staleUploads({ files, saved: `/uploads/images/shop-${ID}-logo-b2.webp`, newest: `shop-${ID}-logo-d4.webp` }),
    [`shop-${ID}-logo-a1.webp`, `shop-${ID}-logo-c3.webp`],
  )
  // The saved address may be given as a bare file name too.
  assert.deepEqual(
    staleUploads({ files, saved: `shop-${ID}-logo-b2.webp`, newest: `shop-${ID}-logo-d4.webp` }),
    [`shop-${ID}-logo-a1.webp`, `shop-${ID}-logo-c3.webp`],
  )
})

test('with nothing saved, only the newest is kept', () => {
  const files = [`shop-${ID}-logo-a1.webp`, `shop-${ID}-logo-b2.webp`]
  assert.deepEqual(staleUploads({ files, saved: null, newest: `shop-${ID}-logo-b2.webp` }), [`shop-${ID}-logo-a1.webp`])
  // An outside logo on the row is not a file here and protects nothing.
  assert.deepEqual(staleUploads({ files, saved: 'https://img.example/x.webp', newest: `shop-${ID}-logo-b2.webp` }), [`shop-${ID}-logo-a1.webp`])
})

test('another shop\'s files and the other kind are never stale', () => {
  const files = [
    `shop-${ID}-logo-a1.webp`, `shop-${ID}-logo-b2.webp`,
    `shop-${ID}-banner-a1.webp`, `shop-${OTHER}-logo-a1.webp`, `shop-${ID}x-logo-a1.webp`,
    `wireless-earbuds-a1.jpg`, `shop-${ID}-logo-a1.png`, `shop-${ID}-logo-a1.webp.bak`,
  ]
  assert.deepEqual(staleUploads({ files, saved: null, newest: `shop-${ID}-logo-b2.webp` }), [`shop-${ID}-logo-a1.webp`])
  // A newest name that is not a shop upload deletes nothing.
  assert.deepEqual(staleUploads({ files, saved: null, newest: 'wireless-earbuds-a1.jpg' }), [])
})
