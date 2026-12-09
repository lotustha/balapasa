/**
 * The PNG copy of the store logo that mails show. Outlook on the desktop shows no WebP, and the
 * logo is uploaded as one, so a mail header would be an empty box there.
 *
 * Shared by the admin settings route (on every save of STORE_LOGO_URL) and the one-off
 * email-logo.mjs (for the logo set before this existed). Only an uploaded WebP of ours,
 * /uploads/images/<name>.webp, is read; the copy goes next to it as <name>.png, small enough for
 * a 40 px header on a sharp screen. src/lib/emails/url.ts derives the same path (pngCopyPath);
 * logo-png.test.mjs holds the two equal.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join, normalize, sep } from 'node:path'

const LOCAL_WEBP = /^\/uploads\/images\/[A-Za-z0-9][A-Za-z0-9._-]*\.webp$/i

/** The copy's path for an uploaded WebP logo, or null for any other logo. Pure. */
export function logoPngPath(logo) {
  const s = typeof logo === 'string' ? logo.trim() : ''
  if (!LOCAL_WEBP.test(s) || s.includes('..')) return null
  return s.replace(/\.webp$/i, '.png')
}

/** Twice the mail header's 40 px height and 200 px width: sharp on a phone, small in the mail. */
export const COPY_BOX = { width: 400, height: 80 }

/**
 * Writes the PNG copy of `logo` under `root` (the app folder, whose uploads/ the site serves) and
 * returns its path, or null when the logo is not an uploaded WebP. Throws when the file cannot be
 * read or decoded: the caller decides whether that matters. Written to a .tmp name first, which
 * the uploads route never serves, so a mail never meets half a file.
 */
export async function writeLogoPng(root, logo) {
  const png = logoPngPath(logo)
  if (!png) return null
  const uploads = join(root, 'uploads')
  const from = normalize(join(root, ...logo.trim().split('/').filter(Boolean)))
  const to = normalize(join(root, ...png.split('/').filter(Boolean)))
  if (!from.startsWith(uploads + sep) || !to.startsWith(uploads + sep)) return null

  const { default: sharp } = await import('sharp')
  const bytes = await sharp(await readFile(from), { failOn: 'error' })
    .resize(COPY_BOX.width, COPY_BOX.height, { fit: 'inside', withoutEnlargement: true })
    .png({ compressionLevel: 9 })
    .toBuffer()
  await mkdir(join(to, '..'), { recursive: true })
  const tmp = `${to}.tmp`
  await writeFile(tmp, bytes)
  await rename(tmp, to)
  return png
}
