// Lock files for the product video. Two kinds use this: the lock of one waiting original (so two
// workers never take the same file), and the one lock of the whole machine (so only one ffmpeg
// runs at a time, whichever program started it: either site, the nightly Daraz jobs, a script
// run by hand). Node built-ins only. Whether a lock still has an owner is decided in rules.mjs
// (lockVerdict): by the pid written in it first, by its age only as a last resort.
import { open, readFile, stat, unlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { lockVerdict } from './rules.mjs'

/** The machine-wide lock: one fixed place every program on the server can reach. */
export const machineLockFile = () => process.env.VIDEO_LOCK_FILE || path.join(os.tmpdir(), 'balapasa-video-convert.lock')

/** Whether a process is there. EPERM means it is, under another user. */
export function pidAlive(pid) {
  try { process.kill(pid, 0); return true } catch (err) { return err?.code === 'EPERM' }
}

/** The lock files this process holds now. */
const held = new Set()
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

async function verdictOf(file) {
  const [text, info] = await Promise.all([readFile(file, 'utf8').catch(() => null), stat(file).catch(() => null)])
  if (text === null || !info) return 'gone'
  return lockVerdict({ text, mtimeMs: info.mtimeMs, now: Date.now(), ownPid: process.pid, heldHere: held.has(file), alive: pidAlive })
}

/** Whether a lock file is there but has no owner any more. */
export const lockIsDead = async file => (await verdictOf(file)) === 'stale'

/**
 * Takes the lock if nobody live has it. A lock left by a process that is gone is removed and
 * taken over.
 * @returns {Promise<null | { file: string, note: (childPid: number) => Promise<void>, release: () => Promise<void> }>}
 *   null: somebody live holds it
 */
export async function tryLock(file) {
  const nonce = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`
  for (let attempt = 0; attempt < 2; attempt++) {
    let handle = null
    try {
      // 'wx': made only if it is not there.
      handle = await open(file, 'wx')
      await handle.writeFile(JSON.stringify({ pid: process.pid, nonce, at: Date.now() }))
      await handle.close()
    } catch (err) {
      await handle?.close().catch(() => {})
      if (err?.code !== 'EEXIST') throw err
      if ((await verdictOf(file)) === 'live') return null
      const refused = await unlink(file).then(() => null, e => (e?.code === 'EPERM' || e?.code === 'EACCES' ? e : null))
      if (refused) {
        // A dead lock of another user in a folder that lets only its owner remove it: nobody
        // holds it, and waiting for it would stop every conversion of this program for good.
        console.warn(`[video] ${file} is a dead lock this user may not remove; going on without it. Remove it by hand.`)
        return { file, note: async () => {}, release: async () => {} }
      }
      continue
    }
    // Two programs can both find the same dead lock and both replace it: the one whose words
    // are still in the file a moment later has it.
    await sleep(40)
    const text = await readFile(file, 'utf8').catch(() => '')
    if (!text.includes(nonce)) return null
    held.add(file)
    return {
      file,
      /** Writes the ffmpeg this lock is held for: if this process dies, the lock lives as long as that ffmpeg. */
      note: async childPid => {
        if (held.has(file)) await writeFile(file, JSON.stringify({ pid: process.pid, nonce, child: childPid, at: Date.now() })).catch(() => {})
      },
      release: async () => {
        if (!held.delete(file)) return
        await unlink(file).catch(() => {})
      },
    }
  }
  return null
}

/**
 * Waits for the lock, asking again every few seconds.
 * @param {string} file
 * @param {{ waitMs?: number, everyMs?: number }} [options]
 * @returns {Promise<null | Awaited<ReturnType<typeof tryLock>>>} null: still held when the wait ran out
 */
export async function waitForLock(file, { waitMs = 0, everyMs = 3000 } = {}) {
  const until = Date.now() + waitMs
  for (;;) {
    const lock = await tryLock(file)
    if (lock) return lock
    const left = until - Date.now()
    if (left <= 0) return null
    await sleep(Math.min(everyMs, left))
  }
}
