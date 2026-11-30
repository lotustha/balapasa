import test from 'node:test'
import assert from 'node:assert/strict'
import { REQUIRED_COLUMNS, missingColumns } from './check-columns-rules.mjs'

test('all three columns present is nothing missing', () => {
  assert.deepEqual(REQUIRED_COLUMNS, ['banner', 'page_template', 'accent'])
  assert.deepEqual(missingColumns(['accent', 'banner', 'page_template']), [])
  assert.deepEqual(missingColumns(['id', 'accent', 'banner', 'page_template', 'logo']), [])
})

test('a missing column is named', () => {
  assert.deepEqual(missingColumns(['banner', 'accent']), ['page_template'])
  assert.deepEqual(missingColumns([]), ['banner', 'page_template', 'accent'])
  assert.deepEqual(missingColumns(['pageTemplate', 'Banner', 'accent']), ['banner', 'page_template'])
})
