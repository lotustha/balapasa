// The rules of a shop's uploaded pictures (logo and cover): what kind of file it is by its first
// bytes, how large and how small it may be, its file name, and which of a shop's old files go.
// Import-free, so it is tested with plain values (shop-image.test.mjs). The work itself, with
// sharp, is in shop-image-store.ts.

export const IMAGE_RULES = {
  logo:   { maxBytes: 2097152, minWidth: 256,  minHeight: 256, width: 512,  height: 512 },
  banner: { maxBytes: 4194304, minWidth: 1200, minHeight: 300, width: 1600, height: 400 },
} as const

export type ImageKind = keyof typeof IMAGE_RULES

/** The largest picture opened at all: 6000 by 4000. */
export const MAX_PIXELS = 24_000_000
/** Uploads a shop may make in an hour, both kinds together, refused ones included. */
export const UPLOADS_PER_HOUR = 20

export const TYPE_REFUSAL = 'Use a JPG, PNG or WebP picture.'
export const UNREADABLE = 'This picture could not be read. Try saving it again as a JPG.'
export const TOO_LARGE = 'This picture is too large. Make it smaller than 6000 by 4000 pixels.'
export const BUSY = 'Another picture is being processed. Try again in a moment.'
export const TOO_MANY = 'Too many uploads for this shop. Try again in an hour.'

const starts = (b: Uint8Array, at: number, sig: readonly number[]) =>
  b.length >= at + sig.length && sig.every((x, i) => b[at + i] === x)
const ascii = (s: string) => [...s].map(c => c.charCodeAt(0))

/** The picture's format from its first bytes; the declared type and the file name are never read. */
export function sniffImage(bytes: Uint8Array): 'jpeg' | 'png' | 'webp' | null {
  if (starts(bytes, 0, [0xFF, 0xD8, 0xFF])) return 'jpeg'
  if (starts(bytes, 0, [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])) return 'png'
  if (starts(bytes, 0, ascii('RIFF')) && starts(bytes, 8, ascii('WEBP'))) return 'webp'
  return null
}

/** Refuses a file by its size alone, before it is opened. */
export function sizeRefusal(kind: ImageKind, byteLength: number): string | null {
  if (!(byteLength > 0)) return TYPE_REFUSAL
  const max = IMAGE_RULES[kind].maxBytes
  return byteLength > max ? `This file is larger than ${max / 1048576} MB.` : null
}

/** Refuses a picture by the size its header states: too many pixels to open, or too small to use. */
export function dimsRefusal(kind: ImageKind, width: number | undefined, height: number | undefined): string | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || !(width! > 0) || !(height! > 0)) return UNREADABLE
  if (width! * height! > MAX_PIXELS) return TOO_LARGE
  const r = IMAGE_RULES[kind]
  if (width! < r.minWidth || height! < r.minHeight) {
    return kind === 'logo'
      ? `This picture is too small. A logo needs at least ${r.minWidth} by ${r.minHeight} pixels.`
      : `This picture is too small. A cover photo needs at least ${r.minWidth} by ${r.minHeight} pixels.`
  }
  return null
}

/** The start of every file name of one shop's pictures of one kind: 'shop-<id>-logo'. */
export function uploadStem(shopId: string, kind: ImageKind): string {
  return `shop-${shopId}-${kind}`
}

const UPLOAD_NAME = /^shop-([a-z0-9]+)-(logo|banner)-[a-z0-9]+\.webp$/
const baseName = (v: string | null) => (v ? v.slice(v.lastIndexOf('/') + 1) : null)

/**
 * Of the files in the uploads folder (bare names), the ones to delete after `newest` was written:
 * every other file of the same shop and kind except the one the shop row points at (`saved`, an
 * address or a bare name). Files of another shop, of the other kind, or not made by the upload
 * route are never returned.
 */
export function staleUploads(v: { files: string[]; saved: string | null; newest: string }): string[] {
  const newest = baseName(v.newest)
  const m = newest ? UPLOAD_NAME.exec(newest) : null
  if (!m) return []
  const prefix = `shop-${m[1]}-${m[2]}-`
  const saved = v.saved && /^\/uploads\/images\/[^/]+$|^[^/]+$/.test(v.saved) ? baseName(v.saved) : null
  return v.files.filter(f => UPLOAD_NAME.test(f) && f.startsWith(prefix) && f !== newest && f !== saved)
}
