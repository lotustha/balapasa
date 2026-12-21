import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

// Reads source, like pages-source.test.mjs.

const root = fileURLToPath(new URL('../../../', import.meta.url))
const src = path => readFileSync(root + path, 'utf8').replace(/\r\n/g, '\n')
/** Source with comments removed, so a comment never satisfies a check. */
const code = path => src(path).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

function filesUnder(dir) {
  const out = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...filesUnder(full))
    else out.push(full)
  }
  return out
}

test('context.ts exports requireShopFeature', () => {
  assert.match(code('src/lib/vendor/context.ts'), /export async function requireShopFeature\(/)
})

test('features-store.ts plans with planChange and writes inside prisma.$transaction', () => {
  const store = code('src/lib/vendor/features-store.ts')
  assert.match(store, /\bplanChange\(/)
  assert.match(store, /prisma\.\$transaction\(/)
  const tx = store.slice(store.indexOf('prisma.$transaction('))
  assert.match(tx, /\bplanChange\(/, 'the plan is made inside the transaction')
  assert.match(tx, /shopFeature\.upsert\(/)
  assert.match(tx, /shopFeatureChange\.create\(/)
})

test('no route under src/app/api/vendor/ imports setShopFeature', () => {
  const dir = root + 'src/app/api/vendor'
  for (const file of filesUnder(dir)) {
    if (!/\.(ts|tsx|mjs|js)$/.test(file)) continue
    assert.equal(/\bsetShopFeature\b/.test(readFileSync(file, 'utf8')), false, `${file} uses setShopFeature`)
  }
})
