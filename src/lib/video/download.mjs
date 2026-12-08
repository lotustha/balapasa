// Downloads one video from Daraz to a file, inside the limits of rules.mjs. Node built-ins only:
// the Daraz copy (scripts/daraz/video-copy-lib.mjs) and "Import from URL" share it.
import { open, unlink } from 'node:fs/promises'
import { REMOTE_MAX_BYTES, REMOTE_MAX_REDIRECTS, REMOTE_TIMEOUT_MS, isDarazMediaUrl, remoteRefusal } from './rules.mjs'

/**
 * @param {string} address an https address on a Daraz host (checked here again, and on every redirect)
 * @param {string} file where the bytes go; removed again when the download fails
 * @param {{ fetchImpl?: typeof fetch }} [options] tests hand in a fetch of their own
 * @returns {Promise<{ ok: true, bytes: number } | { ok: false, error: string, permanent: boolean }>}
 *   permanent: the address itself is the reason (not Daraz's, not a video, too large)
 */
export async function downloadDarazVideo(address, file, { fetchImpl = fetch } = {}) {
  const signal = AbortSignal.timeout(REMOTE_TIMEOUT_MS)
  let url = String(address)
  let res = null
  try {
    for (let hop = 0; ; hop++) {
      if (!isDarazMediaUrl(url)) return { ok: false, error: 'not an address on a Daraz host', permanent: true }
      res = await fetchImpl(url, {
        redirect: 'manual', signal,
        headers: { Referer: 'https://www.daraz.com.np/', 'User-Agent': 'Mozilla/5.0 (compatible; balapasa-video-copy)' },
      })
      const next = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null
      if (!next) break
      await res.body?.cancel().catch(() => {})
      if (hop >= REMOTE_MAX_REDIRECTS) return { ok: false, error: 'too many redirects', permanent: false }
      url = new URL(next, url).toString()
    }
    const refusal = remoteRefusal({ status: res.status, contentType: res.headers.get('content-type'), contentLength: res.headers.get('content-length') })
    if (refusal) {
      await res.body?.cancel().catch(() => {})
      // A missing or forbidden file may be back tomorrow; a wrong type or size will not change.
      return { ok: false, error: refusal, permanent: res.ok || res.status === 404 || res.status === 410 }
    }
    if (!res.body) return { ok: false, error: 'empty answer', permanent: false }
  } catch (err) {
    return { ok: false, error: `download failed: ${err?.message ?? err}`, permanent: false }
  }

  // The stated length can be absent or wrong: the bytes are counted as they arrive. Every write
  // is awaited, so a disk that refuses (no folder, no room) is an answer here, never an
  // exception somewhere else, and nothing is read faster than it is written.
  let handle = null
  let bytes = 0
  let failure = null
  try {
    handle = await open(file, 'w')
    for await (const chunk of res.body) {
      bytes += chunk.byteLength
      if (bytes > REMOTE_MAX_BYTES) { failure = { ok: false, error: 'larger than the limit', permanent: true }; break }
      await handle.write(chunk)
    }
  } catch (err) {
    const disk = typeof err?.code === 'string' && /^E[A-Z]+$/.test(err.code) && err?.syscall
    failure = { ok: false, error: `${disk ? 'could not write the file' : 'download failed'}: ${err?.message ?? err}`, permanent: false }
    await res.body?.cancel?.().catch(() => {})
  }
  await handle?.close().catch(() => {})
  if (!failure && bytes === 0) failure = { ok: false, error: 'empty file', permanent: false }
  if (failure) { await unlink(file).catch(() => {}); return failure }
  return { ok: true, bytes }
}
