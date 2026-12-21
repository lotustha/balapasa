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

const ADMIN_ROUTE = 'src/app/api/admin/shops/[shopId]/features/route.ts'

/** The body of an exported handler: from its declaration to the next export, or the end. */
function handler(route, name) {
  const start = route.indexOf(`export async function ${name}(`)
  assert.notEqual(start, -1, `the route exports ${name}`)
  const open = route.indexOf('{\n', start)
  const next = route.indexOf('\nexport ', open)
  return route.slice(open + 1, next === -1 ? undefined : next)
}

for (const name of ['GET', 'PATCH']) {
  test(`the admin features route: ${name} calls requireRole('ADMIN') before anything else`, () => {
    const lines = handler(code(ADMIN_ROUTE), name).split('\n').map(l => l.trim()).filter(Boolean)
    assert.equal(lines[0], "const guard = await requireRole('ADMIN')")
    assert.equal(lines[1], "if ('error' in guard) return guard.error")
  })
}

test('the admin features route is never cached: dynamic = force-dynamic', () => {
  assert.match(code(ADMIN_ROUTE), /^export const dynamic = 'force-dynamic'$/m)
})

test('the admin features route writes through setShopFeature with the admin as actor', () => {
  const patch = handler(code(ADMIN_ROUTE), 'PATCH')
  assert.match(patch, /setShopFeature\(shopId, [^)]*, guard\.user\.sub\)/)
})
