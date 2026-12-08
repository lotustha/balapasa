// Takes an upload's bytes from the request to a file on the disk, a piece at a time: the file is
// never held in memory, and the size limit is enforced while reading, so it holds for a request
// that states no length (or a wrong one). Node built-ins only.
import { open, unlink } from 'node:fs/promises'

/**
 * @param {ReadableStream<Uint8Array>} stream the request body (or a File's stream)
 * @param {string} file where the bytes go; removed again when the upload is refused or breaks
 * @param {number} maxBytes
 * @returns {Promise<{ ok: true, bytes: number } | { ok: false, reason: 'too-big' | 'empty' | 'failed', error?: string }>}
 */
export async function receiveToFile(stream, file, maxBytes) {
  let handle = null
  let reader = null
  let bytes = 0
  const giveUp = async result => {
    await reader?.cancel().catch(() => {})
    await handle?.close().catch(() => {})
    await unlink(file).catch(() => {})
    return result
  }
  try {
    handle = await open(file, 'w')
    reader = stream.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      // Refused at the first byte over the limit: nothing more is read or written.
      if (bytes > maxBytes) return giveUp({ ok: false, reason: 'too-big' })
      await handle.write(value)
    }
    await handle.close()
    handle = null
  } catch (err) {
    return giveUp({ ok: false, reason: 'failed', error: String(err?.message ?? err) })
  }
  if (bytes === 0) return giveUp({ ok: false, reason: 'empty' })
  return { ok: true, bytes }
}

/**
 * A pass-through that breaks once more than maxBytes went by. Put in front of a reader that
 * collects a whole body in memory (a multipart form), so that body can never be larger.
 * @param {number} maxBytes
 * @param {() => void} [onExceeded] told when the limit is passed (the reader's own error may hide why it broke)
 * @returns {TransformStream<Uint8Array, Uint8Array>}
 */
export function byteCap(maxBytes, onExceeded) {
  let bytes = 0
  return new TransformStream({
    transform(chunk, controller) {
      bytes += chunk.byteLength
      if (bytes > maxBytes) { onExceeded?.(); controller.error(Object.assign(new Error('The request is too large.'), { code: 'TOO_BIG' })) } else controller.enqueue(chunk)
    },
  })
}

/**
 * One thing at a time per key (one video upload per shop): `enter` says whether the key was
 * free and takes it in the same step, so two requests arriving together cannot both pass.
 */
export function oneAtATime() {
  const busy = new Set()
  return {
    enter(key) { if (busy.has(key)) return false; busy.add(key); return true },
    leave(key) { busy.delete(key) },
    get size() { return busy.size },
  }
}
