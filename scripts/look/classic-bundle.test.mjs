import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

// What Classic visitors download: a server component that chooses between the shells may not
// import a Marketplace client module statically. Next puts every client module a server file
// imports into that route's JavaScript, rendered or not, so the import goes through a client
// module that loads it with next/dynamic.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const read = rel => readFileSync(path.join(root, rel), 'utf8')

function fileOf(spec) {
  const base = path.join(root, 'src', spec.slice(2))
  for (const ext of ['.tsx', '.ts']) if (existsSync(base + ext)) return base + ext
  return null
}

/** The '@/components/market/...' modules a file imports for their values (not `import type`). */
function marketValueImports(source) {
  const out = []
  for (const m of source.matchAll(/^import\s+(type\s+)?[^;]*?from\s+'(@\/components\/market\/[^']+)'/gms)) {
    if (!m[1]) out.push(m[2])
  }
  return out
}

const isClient = file => /^\s*['"]use client['"]/.test(readFileSync(file, 'utf8'))

test('the results page imports no Marketplace client module statically', () => {
  const src = read('src/components/shop/ProductsListing.tsx')
  // ResultsLeaves is the lazy wrapper itself: a few lines that only call next/dynamic.
  const leaks = marketValueImports(src)
    .filter(spec => spec !== '@/components/market/ResultsLeaves')
    .filter(spec => { const f = fileOf(spec); return f && isClient(f) })
  assert.deepEqual(leaks, [])
})

test('the results page reaches the filter tools through the lazy wrapper', () => {
  const src = read('src/components/shop/ProductsListing.tsx')
  assert.match(src, /from '@\/components\/market\/ResultsLeaves'/)
  const wrapper = read('src/components/market/ResultsLeaves.tsx')
  assert.match(wrapper, /^'use client'/)
  for (const name of ['ResultsTools', 'ResultsFilters']) {
    assert.match(wrapper, new RegExp(`dynamic\\(\\(\\) => import\\('@/components/market/${name}'\\)`))
  }
  assert.doesNotMatch(wrapper, /^import\s+(?!type\b|dynamic\b)[^;]*from\s+'@\/components\/market\/Results(Tools|Filters)'/m)
})
