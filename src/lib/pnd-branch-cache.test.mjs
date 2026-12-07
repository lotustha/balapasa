import { test } from 'node:test'
import assert from 'node:assert/strict'
import { branchCacheUsable, branchCacheAfterFetch, BRANCH_TTL_MS, BRANCH_RETRY_MS } from './pnd-branch-cache.ts'

const NOW = 1_800_000_000_000
const good = [{ branch_name: 'FAKE VALLEY HUB' }]

test('a good list answers for an hour, then is fetched again', () => {
  const hit = branchCacheAfterFetch(undefined, good, NOW)
  assert.deepEqual(hit, { at: NOW, branches: good })
  assert.equal(branchCacheUsable(hit, NOW + BRANCH_TTL_MS - 1), true)
  assert.equal(branchCacheUsable(hit, NOW + BRANCH_TTL_MS), false)
  assert.equal(branchCacheUsable(undefined, NOW), false)
})

test('an empty or failed answer is never stored as the list: the last good one is kept', () => {
  const hit = branchCacheAfterFetch(undefined, good, NOW)
  const later = NOW + BRANCH_TTL_MS + 5
  for (const bad of [null, []]) {
    const after = branchCacheAfterFetch(hit, bad, later)
    assert.deepEqual(after.branches, good)
    assert.equal(after.at, NOW)
    assert.equal(after.failedAt, later)
  }
})

test('after a failure the next try waits a minute, with or without an older list', () => {
  const none = branchCacheAfterFetch(undefined, null, NOW)
  assert.deepEqual(none.branches, [])
  assert.equal(branchCacheUsable(none, NOW + BRANCH_RETRY_MS - 1), true)
  assert.equal(branchCacheUsable(none, NOW + BRANCH_RETRY_MS), false) // an empty list is never "fresh"

  const stale = branchCacheAfterFetch({ at: NOW - 2 * BRANCH_TTL_MS, branches: good }, null, NOW)
  assert.equal(branchCacheUsable(stale, NOW + 1), true)
  assert.equal(branchCacheUsable(stale, NOW + BRANCH_RETRY_MS), false)
})

test('a good answer after a failure clears it', () => {
  const failed = branchCacheAfterFetch(undefined, null, NOW)
  const ok = branchCacheAfterFetch(failed, good, NOW + 10)
  assert.equal(ok.failedAt, undefined)
  assert.equal(branchCacheUsable(ok, NOW + 20), true)
})
