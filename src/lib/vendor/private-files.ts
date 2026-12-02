// Files that must never be public: a vendor's payment slips. They live under
// <cwd>/private-uploads/<kind>/, outside the public uploads folder that src/app/uploads serves,
// under a random name with no media gallery row. Only a route that has checked who is asking
// reads them back, through readPrivate.
import 'server-only'
import { randomBytes } from 'crypto'
import { mkdir, readFile, writeFile, unlink } from 'fs/promises'
import { join } from 'path'
import { PROOF_TYPES } from '@/lib/vendor/topup-rules'

export type PrivateKind = 'vendor-topups'

const ROOT = 'private-uploads'
/** A stored name: 32 hex characters and one of the known extensions. Nothing else is ever read. */
const NAME = /^[a-f0-9]{32}\.(jpg|png|webp|pdf)$/
const TYPE_OF: Record<string, string> = Object.fromEntries(Object.entries(PROOF_TYPES).map(([type, ext]) => [ext, type]))

const dirOf = (kind: PrivateKind) => join(process.cwd(), ROOT, kind)

/** Writes the bytes under a random name and returns the name only (never a path or a URL). */
export async function savePrivate(kind: PrivateKind, bytes: Buffer, type: string): Promise<string> {
  const ext = PROOF_TYPES[type]
  if (!ext) throw new Error(`not a private file type: ${type}`)
  const name = `${randomBytes(16).toString('hex')}.${ext}`
  await mkdir(dirOf(kind), { recursive: true })
  await writeFile(join(dirOf(kind), name), bytes, { flag: 'wx' })
  return name
}

/** The file and its type, or null. Refuses any name with a separator, dots beyond its extension, or another shape. */
export async function readPrivate(kind: PrivateKind, name: string): Promise<{ bytes: Buffer; type: string } | null> {
  if (typeof name !== 'string' || !NAME.test(name)) return null
  const type = TYPE_OF[name.split('.')[1]]
  if (!type) return null
  try {
    return { bytes: await readFile(join(dirOf(kind), name)), type }
  } catch {
    return null
  }
}

/** Removes a file written for a request that was then refused. Never throws. */
export async function removePrivate(kind: PrivateKind, name: string): Promise<void> {
  if (!NAME.test(name)) return
  await unlink(join(dirOf(kind), name)).catch(() => {})
}
