import { test } from 'node:test'
import assert from 'node:assert/strict'
import { settingValue } from './setting-value.ts'

test('a saved value wins, trimmed', () => {
  assert.equal(settingValue('  abc  ', 'env'), 'abc')
})

test('an empty, placeholder or masked saved value falls back to the environment', () => {
  for (const db of [null, undefined, '', '   ', 'your-key-here', '••••1234']) {
    assert.equal(settingValue(db, ' from-env '), 'from-env', String(db))
  }
})

test('nothing usable anywhere is null', () => {
  assert.equal(settingValue(null, undefined), null)
  assert.equal(settingValue('', ''), null)
  assert.equal(settingValue('your-x', 'your-y'), null)
  assert.equal(settingValue('  ', '   '), null)
})

test('a masked value in the environment is still used, as before', () => {
  // getSetting only refused "your-" placeholders from the environment.
  assert.equal(settingValue(null, '••x'), '••x')
})
