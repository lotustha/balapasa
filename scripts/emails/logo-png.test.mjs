// The PNG copy of an uploaded WebP logo, written next to it, small, and nothing outside uploads/.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import sharp from 'sharp'
import { logoPngPath, writeLogoPng, COPY_BOX } from './logo-png.mjs'

async function appFolder() {
  const root = await mkdtemp(join(tmpdir(), 'logo-png-'))
  await mkdir(join(root, 'uploads', 'images'), { recursive: true })
  return root
}

test('a WebP logo gets a PNG copy next to it, no larger than the mail header needs', async () => {
  const root = await appFolder()
  try {
    const webp = await sharp({ create: { width: 1200, height: 300, channels: 4, background: { r: 22, g: 163, b: 74, alpha: 1 } } }).webp().toBuffer()
    await writeFile(join(root, 'uploads', 'images', 'store-logo-mq1.webp'), webp)
    const png = await writeLogoPng(root, '/uploads/images/store-logo-mq1.webp')
    assert.equal(png, '/uploads/images/store-logo-mq1.png')
    const meta = await sharp(join(root, 'uploads', 'images', 'store-logo-mq1.png')).metadata()
    assert.equal(meta.format, 'png')
    assert.ok(meta.width <= COPY_BOX.width && meta.height <= COPY_BOX.height, `${meta.width}x${meta.height}`)
    assert.equal(meta.width / meta.height, 4, 'the shape is kept')
    // No half-written file left behind.
    assert.deepEqual((await readdir(join(root, 'uploads', 'images'))).sort(), ['store-logo-mq1.png', 'store-logo-mq1.webp'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a small logo is not blown up', async () => {
  const root = await appFolder()
  try {
    const webp = await sharp({ create: { width: 120, height: 40, channels: 3, background: '#000' } }).webp().toBuffer()
    await writeFile(join(root, 'uploads', 'images', 'small.webp'), webp)
    await writeLogoPng(root, '/uploads/images/small.webp')
    const meta = await sharp(join(root, 'uploads', 'images', 'small.png')).metadata()
    assert.deepEqual([meta.width, meta.height], [120, 40])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('any other logo is left alone and nothing is read', async () => {
  const root = await appFolder()
  try {
    for (const logo of ['/logo.png', 'https://cdn.test/a.webp', '/uploads/images/../../secret.webp', '/uploads/videos/a.webp', '', null]) {
      assert.equal(logoPngPath(logo), null, String(logo))
      assert.equal(await writeLogoPng(root, logo), null, String(logo))
    }
    assert.equal(existsSync(join(root, 'secret.png')), false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a file that is not a picture throws, for the caller to log', async () => {
  const root = await appFolder()
  try {
    await writeFile(join(root, 'uploads', 'images', 'broken.webp'), 'not a picture')
    await assert.rejects(writeLogoPng(root, '/uploads/images/broken.webp'))
    await assert.rejects(writeLogoPng(root, '/uploads/images/missing.webp'))
    assert.equal(existsSync(join(root, 'uploads', 'images', 'broken.png')), false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
