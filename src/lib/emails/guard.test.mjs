import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { captureDir, captureName, undeliverable } from './guard.ts'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')

test('an address ending .invalid or .test is undeliverable, whatever its case or spaces', () => {
  for (const a of ['chartest-1@example.invalid', 'A@B.INVALID', '  shop@seed.test  ', 'x@y.Test\n']) {
    assert.equal(undeliverable(a), true, a)
  }
})

test('example.com and a real domain are deliverable', () => {
  for (const a of ['someone@example.com', 'owner@balapasa.com', 'a@invalid.com', 'a@test.com.np', 'a@b.testing']) {
    assert.equal(undeliverable(a), false, a)
  }
})

test('no capture directory in production even when the variable is set', () => {
  assert.equal(captureDir({ NODE_ENV: 'production', EMAIL_CAPTURE_DIR: 'D:/mail' }), null)
})

test('no capture directory when the variable is unset or blank', () => {
  assert.equal(captureDir({ NODE_ENV: 'development' }), null)
  assert.equal(captureDir({ NODE_ENV: 'development', EMAIL_CAPTURE_DIR: '' }), null)
  assert.equal(captureDir({ NODE_ENV: 'development', EMAIL_CAPTURE_DIR: '   ' }), null)
})

test('the capture directory is the variable outside production', () => {
  assert.equal(captureDir({ NODE_ENV: 'development', EMAIL_CAPTURE_DIR: ' D:/mail ' }), 'D:/mail')
  assert.equal(captureDir({ EMAIL_CAPTURE_DIR: '/tmp/mail' }), '/tmp/mail')
  assert.equal(captureDir({ NODE_ENV: 'test', EMAIL_CAPTURE_DIR: '/tmp/mail' }), '/tmp/mail')
})

test('a capture file name is the time with no colon or dot, then the number', () => {
  assert.equal(captureName(new Date('2026-12-02T10:11:12.345Z'), 7), '2026-12-02T10-11-12-345Z-7.json')
})

test('an .invalid address is captured when a capture directory is set and dropped when it is not', () => {
  const src = read('../email.ts')
  const body = src.slice(src.indexOf('export async function sendEmail('), src.indexOf('function stripHtml('))
  const capture = body.indexOf('captureDir(process.env)')
  const filter = body.indexOf('undeliverable(')
  const client = body.indexOf('getClient()')
  assert.ok(capture > 0, 'sendEmail asks for the capture directory')
  assert.ok(filter > capture, 'the undeliverable filter comes after the capture branch')
  assert.ok(client > filter, 'the mail client is created only after both')
  // The capture writes the recipients as given, before anything is dropped.
  const branch = body.slice(capture, filter)
  assert.match(branch, /to:\s*recipients/)
  assert.match(branch, /return \{ id: 'captured', error: null \}/)
  // A failed write is an error, never a fall-through to sending.
  assert.match(branch, /catch[\s\S]*return \{ id: null, error:/)
  assert.match(src, /event\?:\s*string/)
  assert.match(src, /sendEmail\(\{ \.\.\.sendArgs, event: eventId \}\)/)
})

test('the vendor mail helper has no .invalid return of its own', () => {
  const src = read('../vendor/emails.ts')
  assert.doesNotMatch(src, /invalid\|test/)
  assert.doesNotMatch(src, /\.invalid/)
})
