import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const src = readFileSync(new URL('./DeferOnVisible.tsx', import.meta.url), 'utf8')

// A deferred dynamic() section that suspends with no boundary of its own reaches the route's
// loading.tsx: the whole product page turns into its skeleton and the reader jumps to the top.
test('the deferred children sit in their own Suspense boundary with a sized fallback', () => {
  assert.match(src, /import \{[^}]*\bSuspense\b[^}]*\} from 'react'/)
  assert.match(src, /visible \? <Suspense fallback=\{<div style=\{\{ minHeight \}\} \/>\}>\{children\}<\/Suspense> : null/)
})
