import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { downloadDarazVideo } from './download.mjs'
import { REMOTE_MAX_BYTES } from './rules.mjs'

// No network: every test hands in its own fetch and records what was asked for.

const dir = mkdtempSync(path.join(tmpdir(), 'video-download-'))
test.after(() => rmSync(dir, { recursive: true, force: true }))
let n = 0
const target = () => path.join(dir, `d${n++}.download`)

const answer = (body, { status = 200, headers = {} } = {}) => new Response(body, { status, headers })
function fake(answers) {
  const asked = []
  const fetchImpl = async (url, init) => { asked.push({ url, init }); return answers[asked.length - 1] }
  return { asked, fetchImpl }
}

test('a video on a Daraz host is written to the file, byte for byte', async () => {
  const file = target()
  const { asked, fetchImpl } = fake([answer(new Uint8Array([1, 2, 3, 4, 5]), { headers: { 'content-type': 'video/mp4' } })])
  assert.deepEqual(await downloadDarazVideo('https://video.daraz.com.np/a.mp4', file, { fetchImpl }), { ok: true, bytes: 5 })
  assert.deepEqual([...readFileSync(file)], [1, 2, 3, 4, 5])
  assert.equal(asked[0].init.redirect, 'manual', 'a redirect is followed here, one checked step at a time')
  assert.ok(asked[0].init.signal instanceof AbortSignal, 'the download has a time limit')
})

test('any other host is refused before anything is asked for', async () => {
  for (const address of ['https://cdn.example.com/a.mp4', 'http://video.daraz.com.np/a.mp4', 'https://127.0.0.1/a.mp4', 'file:///etc/passwd']) {
    const file = target()
    const { asked, fetchImpl } = fake([])
    const out = await downloadDarazVideo(address, file, { fetchImpl })
    assert.deepEqual(out, { ok: false, error: 'not an address on a Daraz host', permanent: true })
    assert.equal(asked.length, 0)
    assert.equal(existsSync(file), false)
  }
})

test('a redirect is followed to a Daraz host and refused to any other', async () => {
  const hop = to => answer(null, { status: 302, headers: { location: to } })
  const ok = fake([hop('https://np-live.slatic.net/v/1.mp4'), answer(new Uint8Array([9]), { headers: { 'content-type': 'video/mp4' } })])
  assert.deepEqual(await downloadDarazVideo('https://video.daraz.com.np/a.mp4', target(), { fetchImpl: ok.fetchImpl }), { ok: true, bytes: 1 })
  assert.equal(ok.asked[1].url, 'https://np-live.slatic.net/v/1.mp4')

  const away = fake([hop('http://169.254.169.254/latest/meta-data/')])
  const out = await downloadDarazVideo('https://video.daraz.com.np/a.mp4', target(), { fetchImpl: away.fetchImpl })
  assert.deepEqual(out, { ok: false, error: 'not an address on a Daraz host', permanent: true })
  assert.equal(away.asked.length, 1, 'the address it was sent to is never asked')

  const loop = fake(Array.from({ length: 6 }, () => hop('https://video.daraz.com.np/again.mp4')))
  assert.equal((await downloadDarazVideo('https://video.daraz.com.np/a.mp4', target(), { fetchImpl: loop.fetchImpl })).error, 'too many redirects')
})

test('a wrong type, a missing file and a stated size over the limit are refused, and nothing is kept', async () => {
  const cases = [
    [answer('<html>', { headers: { 'content-type': 'text/html' } }), 'not a video (text/html)', true],
    [answer('gone', { status: 404 }), 'HTTP 404', true],
    [answer('busy', { status: 503 }), 'HTTP 503', false],
    [answer(new Uint8Array(4), { headers: { 'content-type': 'video/mp4', 'content-length': String(REMOTE_MAX_BYTES + 1) } }), 'larger than 100 MB', true],
    [answer(new Uint8Array(0), { headers: { 'content-type': 'video/mp4' } }), 'empty file', false],
  ]
  for (const [res, error, permanent] of cases) {
    const file = target()
    const out = await downloadDarazVideo('https://video.daraz.com.np/a.mp4', file, { fetchImpl: fake([res]).fetchImpl })
    assert.deepEqual({ error: out.error, permanent: out.permanent, ok: out.ok }, { error, permanent, ok: false })
    assert.equal(existsSync(file), false, error)
  }
})

test('a body larger than the limit is cut off, whatever length was stated', async () => {
  const chunk = new Uint8Array(8 * 1024 * 1024)
  let sent = 0
  const body = new ReadableStream({
    pull(controller) {
      // Far more than the limit would ever be sent; the reader must stop asking.
      if (sent > REMOTE_MAX_BYTES * 3) { controller.close(); return }
      sent += chunk.byteLength
      controller.enqueue(chunk)
    },
  })
  const file = target()
  const out = await downloadDarazVideo('https://video.daraz.com.np/a.mp4', file, { fetchImpl: fake([answer(body, { headers: { 'content-type': 'video/mp4' } })]).fetchImpl })
  assert.deepEqual(out, { ok: false, error: 'larger than the limit', permanent: true })
  assert.ok(sent <= REMOTE_MAX_BYTES + 3 * chunk.byteLength, 'it stopped reading soon after the limit')
  assert.equal(existsSync(file), false)
})

test('a network failure is something to try again, not a verdict on the video', async () => {
  const fetchImpl = async () => { throw new Error('socket hang up') }
  assert.deepEqual(await downloadDarazVideo('https://video.daraz.com.np/a.mp4', target(), { fetchImpl }),
    { ok: false, error: 'download failed: socket hang up', permanent: false })
})
