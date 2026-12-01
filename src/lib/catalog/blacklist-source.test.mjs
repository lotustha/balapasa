import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Reads source. The blacklist is one predicate: a blocked product (products.blocked_at) and a
// banned shop or seller (shops.banned_at, vendors.banned_at) leave the storefront through the
// scope's own filters, so every reader that already takes them gets the blacklist for free.
// This file pins that the filters carry it. The readers outside the scope are pinned below it.

const root = fileURLToPath(new URL('../../../', import.meta.url))

/** Source with `//` lines and `/* *\/` blocks removed, so a comment never satisfies a check. */
function stripComments(text) {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
}
const src = path => stripComments(readFileSync(root + path, 'utf8'))

/** The text of a top-level function, from its `export ... function name` to its closing brace. */
function body(text, name) {
  const start = text.search(new RegExp(`export (async )?function ${name}\\b`))
  assert.ok(start >= 0, `no function ${name}`)
  const end = text.indexOf('\n}', start)
  return text.slice(start, end + 2)
}

/** Every .ts, .tsx and .mjs file under these folders, tests and build output left out. */
function walk(dir, out = []) {
  for (const name of readdirSync(root + dir)) {
    if (name === 'node_modules' || name === '.next' || name.startsWith('.')) continue
    const path = `${dir}/${name}`
    if (statSync(root + path).isDirectory()) walk(path, out)
    else if (/\.(ts|tsx|mjs)$/.test(name) && !name.endsWith('.test.mjs')) out.push(path)
  }
  return out
}

const SCOPE = 'src/lib/catalog/scope.ts'

test('every scope filter excludes blocked products', () => {
  const text = src(SCOPE)
  assert.match(text, /export const NOT_BLOCKED: Prisma\.ProductWhereInput = \{ blockedAt: null \}/)
  for (const name of ['listWhere', 'listShopWhere', 'visibleWhere', 'pageWhere', 'orderableWhere']) {
    assert.match(body(text, name), /\.\.\.NOT_BLOCKED\b/, `${name} does not carry NOT_BLOCKED`)
  }
})

test('the raw list and visible twins exclude blocked products, the staff twins do not', () => {
  const text = src(SCOPE)
  for (const name of ['listSql', 'visibleSql']) {
    assert.match(body(text, name), /notBlockedSql\(alias\)/, `${name} does not call notBlockedSql`)
  }
  // Staff tools must still see a blocked house product; houseSql also runs on price_history.
  for (const name of ['platformSql', 'houseSql', 'platformProductWhere']) {
    assert.doesNotMatch(body(text, name), /notBlockedSql|NOT_BLOCKED|blocked/i, `${name} must not change`)
  }
  // The alias is checked the same way as shopSql's, so nothing but a plain name reaches the SQL.
  assert.match(body(text, 'notBlockedSql'), /\/\^\[A-Za-z_\]\[A-Za-z0-9_\]\*\$\/\.test\(alias\)/)
  assert.match(body(text, 'notBlockedSql'), /\.blocked_at` : 'blocked_at'\)\} IS NULL\)`/)
})

test('every caller of listSql and visibleSql reads products', () => {
  // listSql and visibleSql now name blocked_at, a column only products has. Each call must give
  // the alias of a products table in its own file, so the condition can never land on another table.
  let calls = 0
  for (const file of [...walk('src'), ...walk('scripts')]) {
    if (file === SCOPE) continue
    const text = src(file)
    for (const m of text.matchAll(/\b(listSql|visibleSql)\(([^)]*)\)/g)) {
      calls++
      const alias = /,\s*'([A-Za-z_][A-Za-z0-9_]*)'\s*$/.exec(m[2])?.[1]
      assert.ok(alias, `${file}: ${m[0]} names no table alias`)
      assert.match(text, new RegExp(`\\b(FROM|JOIN) products ${alias}\\b`), `${file}: ${m[0]} has no products table called ${alias}`)
    }
  }
  assert.ok(calls >= 3, 'the walk found the known callers')
})

// The readers of one product by id or slug (public-scope.test.mjs's BY_ID, plus the layout).
const CAN_OPEN_CALLERS = [
  'src/app/api/products/[id]/route.ts',
  'src/app/api/products/slug/[slug]/route.ts',
  'src/app/api/products/cart-flags/route.ts',
  'src/app/api/products/[id]/view/route.ts',
  'src/app/api/products/[id]/questions/route.ts',
  'src/app/api/products/[id]/notify-restock/route.ts',
  'src/app/api/reviews/route.ts',
  'src/app/(shop)/products/[slug]/page.tsx',
  'src/components/shop/ProductView.tsx',
  'src/app/(shop)/products/[slug]/opengraph-image.tsx',
  'src/app/(shop)/products/[slug]/layout.tsx',
]

test('every canOpen caller selects blockedAt', () => {
  for (const file of CAN_OPEN_CALLERS) {
    const text = src(file)
    assert.match(text, /\b(canOpen|callerCanOpen)\(/, `${file} no longer calls canOpen`)
    // The product page's metadata reads through ProductView's readProduct, which selects it.
    const reads = file === 'src/app/(shop)/products/[slug]/page.tsx' ? /await readProduct\(slug\)/ : /blockedAt: true/
    assert.match(text, reads, `${file} does not select blockedAt`)
  }
  assert.match(body(src('src/components/shop/ProductView.tsx').replace('export const readProduct = cache(async', 'export function readProduct'), 'readProduct'), /blockedAt: true/)
  // No other file calls them: a new caller must be added to the list above.
  const callers = [...walk('src')].filter(f => f !== SCOPE && f !== 'src/lib/catalog/shop-state.ts' && /\b(canOpen|callerCanOpen)\(/.test(src(f)))
  assert.deepEqual(callers.sort(), [...CAN_OPEN_CALLERS].sort())
})

test('canOpen refuses a blocked product before any other rule', () => {
  const fn = body(src('src/lib/catalog/shop-state.ts'), 'canOpen')
  assert.match(fn, /blockedAt: Date \| null/)
  assert.match(fn, /\{\n\s*if \(product\.blockedAt\) return false\n/)
  assert.match(body(src(SCOPE), 'callerCanOpen'), /blockedAt: Date \| null/)
})

test('the scope reads the ban', () => {
  const scope = body(src(SCOPE), 'loadShopScope')
  assert.match(scope, /s\.banned_at IS NOT NULL OR v\.banned_at IS NOT NULL\) AS banned/)
  assert.match(scope, /banned: r\.banned/)
  const stamp = body(src('src/lib/catalog/admin.ts'), 'stampPublicSince')
  assert.match(stamp, /s\.banned_at IS NOT NULL OR v\.banned_at IS NOT NULL\) AS banned/)
  assert.match(stamp, /banned: r\.banned/)
  const state = src('src/lib/catalog/shop-state.ts')
  assert.match(body(state, 'shopState'), /\{\n\s*if \(shop\.banned\) return \{ state: 'hidden', reason: null \}\n/)
  assert.match(body(state, 'buildScope'), /!facts\[id\]\.banned/)
})

test('no public select carries blockedAt', () => {
  const text = src('src/lib/catalog/public-product.ts')
  const starts = [...text.matchAll(/export const (PUBLIC_\w+) = /g)]
  assert.ok(starts.length >= 6, 'the public selects were found')
  for (const m of starts) {
    // Each constant runs to the next export.
    const next = text.indexOf('\nexport ', m.index + 1)
    assert.doesNotMatch(text.slice(m.index, next < 0 ? undefined : next), /blockedAt/, `${m[1]} carries blockedAt`)
  }
  // A reader whose row goes into a response or the page's props strips it right after the
  // gate. The metadata and the share card build their answers field by field, so need not.
  for (const file of [
    'src/app/api/products/[id]/route.ts',
    'src/app/api/products/slug/[slug]/route.ts',
    'src/components/shop/ProductView.tsx',
  ]) {
    assert.match(src(file), /const \{ blockedAt: _blocked, \.\.\.shown \} = /, `${file} does not strip blockedAt`)
  }
})
