import { test } from 'node:test'
import assert from 'node:assert/strict'
import { localOnlyRefusal, databaseUrl } from './local-only.mjs'

const LOCAL = 'postgresql://user:secret@localhost:5432/shop'
const DEV = 'D:\\work\\shop'
const OPT_IN = { ALLOW_SEED_DB: '1' }

test('without the opt-in it refuses, whatever the host', () => {
  assert.equal(localOnlyRefusal({ env: {}, cwd: DEV, url: LOCAL }), 'set ALLOW_SEED_DB=1 in .env.local on a developer machine')
  assert.equal(localOnlyRefusal({ env: { ALLOW_SEED_DB: 'true' }, cwd: DEV, url: LOCAL }), 'set ALLOW_SEED_DB=1 in .env.local on a developer machine')
  assert.equal(
    localOnlyRefusal({ env: {}, cwd: DEV, url: 'postgresql://user:secret@db.example.invalid:5432/shop' }),
    'set ALLOW_SEED_DB=1 in .env.local on a developer machine',
  )
})

test('with the opt-in and a local database on a developer path it passes', () => {
  assert.equal(localOnlyRefusal({ env: OPT_IN, cwd: DEV, url: LOCAL }), null)
  assert.equal(localOnlyRefusal({ env: OPT_IN, cwd: '/home/dev/shop', url: 'postgresql://user:secret@127.0.0.1/shop' }), null)
  assert.equal(localOnlyRefusal({ env: { ...OPT_IN, NODE_ENV: 'development' }, cwd: DEV, url: LOCAL }), null)
})

test('NODE_ENV=production refuses even with the opt-in and a localhost database', () => {
  assert.equal(localOnlyRefusal({ env: { ...OPT_IN, NODE_ENV: 'production' }, cwd: DEV, url: LOCAL }), 'NODE_ENV is production')
})

test('a checkout under /www/wwwroot refuses even with the opt-in and a localhost database', () => {
  assert.equal(localOnlyRefusal({ env: OPT_IN, cwd: '/www/wwwroot/shop', url: LOCAL }), 'this checkout is under /www/')
  assert.equal(localOnlyRefusal({ env: OPT_IN, cwd: '\\www\\wwwroot\\shop', url: LOCAL }), 'this checkout is under /www/')
})

test('a remote host refuses', () => {
  assert.equal(localOnlyRefusal({ env: OPT_IN, cwd: DEV, url: 'postgresql://user:secret@db.example.invalid:5432/shop' }), 'the database is not local')
  assert.equal(localOnlyRefusal({ env: OPT_IN, cwd: DEV, url: 'postgresql://user:secret@localhost.example.invalid/shop' }), 'the database is not local')
  assert.equal(localOnlyRefusal({ env: OPT_IN, cwd: DEV, url: '' }), 'the database is not local')
})

test('the database string is DIRECT_URL when both are set', () => {
  assert.equal(databaseUrl({ DIRECT_URL: 'a', DATABASE_URL: 'b' }), 'a')
  assert.equal(databaseUrl({ DATABASE_URL: 'b?sslmode=require' }), 'b')
  assert.equal(databaseUrl({}), '')
})
