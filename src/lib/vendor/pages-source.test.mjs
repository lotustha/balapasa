import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Reads source. A vendor panel page is a server component; what is interactive is a client
// board it renders (CLAUDE.md: pages are Server Components, `searchParams` is awaited).

const root = fileURLToPath(new URL('../../../', import.meta.url))
const src = path => readFileSync(root + path, 'utf8').replace(/\r\n/g, '\n')

test('the vendor Products page is a server component that awaits its address and renders the board', () => {
  const page = src('src/app/(vendor)/vendor/products/page.tsx')
  assert.equal(/^\s*['"]use client['"]/m.test(page), false)
  assert.equal(/\buse\(/.test(page), false)
  assert.match(page, /export default async function ProductsPage\(\{ searchParams \}: \{ searchParams: Promise</)
  assert.match(page, /await searchParams/)
  assert.match(page, /<ProductsBoard initialShopId=\{/)
})

test('the board is the client part and takes the shop from the page, not from the address', () => {
  const board = src('src/components/vendor/ProductsBoard.tsx')
  assert.match(board, /^'use client'\n/)
  assert.match(board, /export default function ProductsBoard\(\{ initialShopId \}: \{ initialShopId: string \}\)/)
  assert.match(board, /useState\(initialShopId\)/)
  assert.equal(board.includes('searchParams'), false)
})
