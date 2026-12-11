import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// The production build must type-check. Skipping it let a broken /api/store-config
// (an undefined variable) deploy on 2026-12-10 without anyone noticing.
test('next.config does not skip the type check or lint during builds', () => {
  const src = readFileSync(new URL('../../next.config.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(src, /ignoreBuildErrors/)
  assert.doesNotMatch(src, /ignoreDuringBuilds/)
})
