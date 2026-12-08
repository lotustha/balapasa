// The steps of one conversion, in the order that survives a crash between any two of them. No
// I/O of its own: store.ts hands in the files and the product rows (`io`), the tests hand in a
// recorder. The rule the order keeps: the uploaded original is removed last, only after the
// product row says how it ended. Whatever is interrupted is found again by the next scan, which
// calls this again and ends in the same place.
import { afterFailure } from './rules.mjs'

/**
 * @param {{
 *   hasFailedMarker: () => Promise<boolean>,
 *   copyBytes: () => Promise<number | null>,
 *   optimise: () => Promise<{ ok: true, bytes: number } | { ok: false, error: string, permanent: boolean, busy?: boolean, missing?: boolean }>,
 *   bumpTries: () => Promise<number>,
 *   writeFailed: (error: string) => Promise<void>,
 *   settleRows: () => Promise<void>,
 *   failRows: () => Promise<void>,
 *   record: (bytes: number) => Promise<void>,
 *   removeOriginal: () => Promise<void>,
 *   retryLater: (ms: number) => void | Promise<void>,
 *   log: (line: string) => void,
 * }} io
 *   copyBytes: the size of the web copy when it and its cover are already in place (a run that
 *   died after making them), else null; bumpTries: counts one more failed try and says how many
 * @returns {Promise<'ready' | 'failed' | 'retry' | 'later'>}
 *   retry: it failed for a reason that may pass and is tried again; later: nothing was tried
 *   (another conversion held the machine, or ffmpeg is gone), which is not counted as a try
 */
export async function convertWaiting(io) {
  // A run that marked the file failed and died before it told the product.
  if (await io.hasFailedMarker()) return giveUp(io)

  let bytes = await io.copyBytes()
  if (bytes === null) {
    const done = await io.optimise()
    if (!done.ok) {
      if (done.busy || done.missing) { await io.retryLater(60_000); return 'later' }
      const tries = await io.bumpTries()
      io.log(`${done.error} (try ${tries})`)
      if (afterFailure({ permanent: done.permanent, tries }) === 'retry') { await io.retryLater(tries * 60_000); return 'retry' }
      await io.writeFailed(done.error)
      return giveUp(io)
    }
    bytes = done.bytes
  }
  // The row first. If this throws the original is still there, the copy is in place, and the
  // next scan comes back here through copyBytes without converting again.
  await io.settleRows()
  await io.record(bytes)
  await io.removeOriginal()
  return 'ready'
}

async function giveUp(io) {
  await io.failRows()
  await io.removeOriginal()
  return 'failed'
}
